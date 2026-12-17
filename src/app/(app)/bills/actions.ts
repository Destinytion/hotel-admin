"use server";

import { refresh } from "next/cache";
import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { inr, round2, todayISO } from "@/lib/format";
import { isUuid, run, text, UserError } from "@/lib/result";
import { logActivity } from "@/server/activity";
import { billOutstanding, issueReceiptNumber, justRecorded, receiptSnapshot } from "@/server/receipts";
import { assertBookingFits, bookingPayments, documentReceived, successorOf } from "@/server/bookings";
import { checkPaidOn } from "@/server/paid-on";
import { quotationNote } from "@/lib/doc-styles";
import { asLayout, hasField, readSchedule, type Layout, type ScheduleRow } from "@/lib/bill-document";
import { cleanSchedule } from "@/server/schedule";

/** A bill's layout as issued (from its frozen copy), else its format's today. */
async function issuedLayout(ex: Pick<typeof db, "select">, bill: typeof schema.bills.$inferSelect) {
  const frozen = (bill.snapshot as { format?: { layout?: string } } | null)?.format?.layout;
  if (frozen) return asLayout(frozen);
  const [format] = await ex.select({ layout: schema.formats.layout }).from(schema.formats).where(eq(schema.formats.id, bill.formatId));
  return asLayout(format?.layout);
}

/** A payment plan must cover the whole total: nothing left out, nothing extra. */
function checkPlanTotal(schedule: ScheduleRow[], total: number) {
  const planned = round2(schedule.reduce((sum, r) => sum + r.amount, 0));
  if (Math.abs(planned - total) > 0.004) {
    throw new UserError(`The plan adds up to ${inr(planned)}. It should be the total, ${inr(total)}.`);
  }
}

/** The note a format starts with, from the user's own formats; a quotation's letter depends on the company's style. */
const starterNote = (layout: Layout, docStyle: string) => (layout === "quotation" ? quotationNote(docStyle) : "");

/*
  Records money received, with its own receipt number. On an invoice it is a
  payment on that invoice. On a quotation or proforma it is the advance or an
  instalment: kept as an advance tied to the document (it confirms the
  booking), and used on the invoice made from it when that is issued.
*/
export async function recordPayment(input: {
  billId: string;
  amount: number;
  mode: string;
  paidOn: string;
  reference: string;
  notes?: string;
  /** A quotation without a plan: the payment plan agreed with this payment, saved with it. */
  schedule?: ScheduleRow[];
}) {
  return run(async () => {
    const plan = cleanSchedule(input.schedule);
    const user = await requireUser();
    if (!isUuid(input.billId)) throw new UserError("That bill could not be found.");
    const amount = round2(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw new UserError("Enter the amount received.");
    checkPaidOn(input.paidOn, "Pick the date the payment was received.");

    const saved = await db.transaction(async (tx) => {
      const [bill] = await tx
        .select()
        .from(schema.bills)
        .where(eq(schema.bills.id, input.billId))
        .for("update");
      if (!bill) throw new UserError("That bill could not be found.");
      if (bill.status !== "final") {
        throw new UserError("Payments can only be recorded once it is issued.");
      }
      const onDocument = !bill.isSale;
      // On a quotation or proforma: which confirmation a payment makes (by date, so a late entry for an earlier date takes its place), and what was in by then.
      const confirmationOf = async (paymentId: string) => {
        if (!onDocument) return null;
        const taken = await bookingPayments(tx, bill.id);
        const at = taken.findIndex((p) => p.id === paymentId);
        return { no: at + 1, received: round2(taken.slice(0, at + 1).reduce((sum, p) => sum + Number(p.amount), 0)) };
      };
      // Save pressed twice: the second is answered with the payment the first one made.
      // (The bill's row is locked above, so the two take turns and the second sees the first.)
      const twin = await justRecorded(tx, {
        userId: user.id,
        companyId: bill.companyId,
        clientId: bill.clientId,
        billId: onDocument ? null : bill.id,
        forBillId: onDocument ? bill.id : null,
        kind: onDocument ? "advance" : "payment",
        amount,
        mode: text(input.mode, 40),
        reference: text(input.reference, 200),
        notes: text(input.notes ?? "", 500),
        paidOn: input.paidOn,
      });
      if (twin) return { id: twin.id, receiptNumber: twin.receiptNumber, confirmation: await confirmationOf(twin.id) };
      if (onDocument) {
        // A newer document has taken its place (the proforma or the bill made from it):
        // money now goes on that one, so one booking's payments are never split or taken twice.
        const made = await successorOf(tx, bill.id);
        if (made) throw new UserError(`This was converted to ${made.number}. Record the payment there.`);
        // This payment confirms the booking, which then holds its rooms: they must still be free.
        try {
          await assertBookingFits(tx, bill.id);
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
          throw new UserError(
            `${error.message} Free the rooms first, then record the payment.`,
          );
        }
      }
      const outstanding = onDocument
        ? round2(Number(bill.total) - (await documentReceived(tx, bill.id)))
        : await billOutstanding(tx, bill);
      if (amount > outstanding + 0.004) {
        throw new UserError(`Only ${inr(Math.max(outstanding, 0))} is still to be received on this.`);
      }
      // The plan agreed with this payment: on a quotation that has none yet.
      if (plan.length) {
        if (!onDocument || (await issuedLayout(tx, bill)) !== "quotation") throw new UserError("A payment plan goes on a quotation.");
        if (readSchedule(bill.data).some((r) => r.amount > 0)) {
          throw new UserError("This booking already has a payment plan. Change it from the bill page.");
        }
        checkPlanTotal(plan, Number(bill.total));
        await tx
          .update(schema.bills)
          .set({ data: { ...((bill.data ?? {}) as Record<string, unknown>), schedule: plan }, updatedBy: user.id })
          .where(eq(schema.bills.id, bill.id));
        await logActivity(tx, {
          userId: user.id,
          action: "updated",
          entity: "bill",
          entityId: bill.id,
          summary: `the payment plan on ${bill.number}: ${plan.map((r) => `${r.label || "Instalment"} ${inr(r.amount)}`).join(", ")}`,
        });
      }
      const [[company], [client]] = await Promise.all([
        tx.select().from(schema.companies).where(eq(schema.companies.id, bill.companyId)),
        tx.select().from(schema.clients).where(eq(schema.clients.id, bill.clientId)),
      ]);
      // Numbered in the year the receipt is issued, whatever the date the money came in.
      const receiptNumber = await issueReceiptNumber(tx, company, todayISO());
      const [payment] = await tx
        .insert(schema.payments)
        .values({
          companyId: bill.companyId,
          clientId: bill.clientId,
          // On a quotation or proforma: an advance tied to it, used on its invoice later.
          billId: onDocument ? null : bill.id,
          forBillId: onDocument ? bill.id : null,
          kind: onDocument ? "advance" : "payment",
          amount: amount.toFixed(2),
          mode: text(input.mode, 40),
          reference: text(input.reference, 200),
          notes: text(input.notes ?? "", 500),
          paidOn: input.paidOn,
          receiptNumber,
          snapshot: receiptSnapshot(company, client),
          createdBy: user.id,
        })
        .returning({ id: schema.payments.id });
      await logActivity(tx, {
        userId: user.id,
        action: "recorded",
        entity: "payment",
        entityId: payment.id,
        summary: `a payment of ${inr(amount)} on ${bill.number}${input.notes ? ` (${text(input.notes, 100)})` : ""}, receipt ${receiptNumber}`,
        detail: { billId: bill.id, amount, ...(onDocument ? { advance: true } : {}) },
      });
      return { id: payment.id, receiptNumber, confirmation: await confirmationOf(payment.id) };
    });

    refresh();
    return saved;
  });
}

/*
  The payment plan of a confirmed booking: a quotation is issued without one,
  and once the advance is in, a plan can be added (or changed, or cleared) for
  the rest. Every booking confirmation prints it from then on, each instalment
  marked against the money received up to that confirmation. Nothing else on
  the quotation changes.
*/
export async function savePaymentPlan(input: { billId: string; schedule: ScheduleRow[] }) {
  return run(async () => {
    const user = await requireUser();
    if (!isUuid(input.billId)) throw new UserError("That booking could not be found.");
    const schedule = cleanSchedule(input.schedule);
    await db.transaction(async (tx) => {
      const [bill] = await tx.select().from(schema.bills).where(eq(schema.bills.id, input.billId)).for("update");
      if (!bill) throw new UserError("That booking could not be found.");
      if (bill.isSale || (await issuedLayout(tx, bill)) !== "quotation") throw new UserError("A payment plan goes on a booking (a paid quotation).");
      if (bill.status !== "final") throw new UserError("This is no longer active.");
      if ((await documentReceived(tx, bill.id)) <= 0.004) {
        throw new UserError("Record the advance first. The plan is for the rest.");
      }
      // Removing the plan is an empty list; otherwise it covers the whole total.
      if (schedule.length) checkPlanTotal(schedule, Number(bill.total));
      const data = (bill.data ?? {}) as Record<string, unknown>;
      await tx
        .update(schema.bills)
        .set({ data: { ...data, schedule }, updatedBy: user.id })
        .where(eq(schema.bills.id, bill.id));
      await logActivity(tx, {
        userId: user.id,
        action: "updated",
        entity: "bill",
        entityId: bill.id,
        summary: schedule.length
          ? `the payment plan on ${bill.number}: ${schedule.map((r) => `${r.label || "Instalment"} ${inr(r.amount)}`).join(", ")}`
          : `the payment plan on ${bill.number}: removed`,
      });
    });
    refresh();
    return { count: schedule.length };
  });
}

/*
  Cancelling keeps the bill and its number on record and puts its rooms back
  on sale. Advances used on it are freed to use on another bill; payments made
  on it stay on record and count as the client's credit.
*/
export async function cancelBill(id: string) {
  return run(async () => {
    const user = await requireUser();
    if (!isUuid(id)) throw new UserError("That bill could not be found.");
    await db.transaction(async (tx) => {
      const cancelled = await tx
        .update(schema.bills)
        .set({ status: "cancelled", cancelledAt: new Date(), updatedBy: user.id })
        .where(and(eq(schema.bills.id, id), eq(schema.bills.status, "final")))
        .returning({ id: schema.bills.id, number: schema.bills.number, isSale: schema.bills.isSale });
      if (!cancelled.length) {
        throw new UserError("Only a finalised bill can be cancelled. Someone may have cancelled it already.");
      }
      const freed = await tx.delete(schema.advanceUses).where(eq(schema.advanceUses.billId, id)).returning();
      const freedTotal = round2(freed.reduce((sum, u) => sum + Number(u.amount), 0));
      await logActivity(tx, {
        userId: user.id,
        // A quotation or proforma the client did not take is declined, not cancelled.
        action: cancelled[0].isSale ? "cancelled" : "marked as declined",
        entity: "bill",
        entityId: id,
        summary: `${cancelled[0].number}` + (freed.length ? `, freeing ${inr(freedTotal)} of advances` : ""),
      });
    });
    refresh();
    return null;
  });
}

/*
  Starts a new draft with the same client, booking and items, in the format
  asked for: a quotation becomes a proforma or a bill in one click. Without a
  format, a sale is copied as it is and a quotation or proforma becomes the
  company's first format that counts as a sale.
*/
export async function copyToDraft(id: string, toFormatId?: string) {
  return run(() => makeDraft(id, toFormatId, false));
}

/*
  A new version of a quotation or proforma, for when the client asks for
  changes: a draft in the same format with everything filled in. When it is
  issued, the old one is marked "Revised" (see saveBill).
*/
export async function reviseDocument(id: string) {
  return run(async () => {
    if (!isUuid(id)) throw new UserError("That document could not be found.");
    const [bill] = await db
      .select({ formatId: schema.bills.formatId, isSale: schema.bills.isSale, status: schema.bills.status })
      .from(schema.bills)
      .where(eq(schema.bills.id, id));
    if (!bill) throw new UserError("That document could not be found.");
    if (bill.isSale) throw new UserError("A bill is not revised. Cancel it and make a new one.");
    if (bill.status !== "final") throw new UserError("Only an issued quotation or proforma can be revised.");
    return makeDraft(id, bill.formatId, true);
  });
}

async function makeDraft(id: string, toFormatId: string | undefined, revise: boolean) {
  const user = await requireUser();
  if (!isUuid(id)) throw new UserError("That bill could not be found.");
  if (toFormatId !== undefined && !isUuid(toFormatId)) throw new UserError("Pick the format to make.");

  const [bill] = await db.select().from(schema.bills).where(eq(schema.bills.id, id));
  if (!bill) throw new UserError("That bill could not be found.");
  const [lines, [fromFormat], [company]] = await Promise.all([
    db.select().from(schema.billLines).where(eq(schema.billLines.billId, id)).orderBy(asc(schema.billLines.position)),
    db.select({ layout: schema.formats.layout }).from(schema.formats).where(eq(schema.formats.id, bill.formatId)),
    db.select({ phone: schema.companies.phone, docStyle: schema.companies.docStyle }).from(schema.companies).where(eq(schema.companies.id, bill.companyId)),
  ]);

  let formatId = bill.formatId;
  let isSale = bill.isSale;
  let toLayout = asLayout(fromFormat?.layout);
  if (toFormatId) {
    const [target] = await db
      .select()
      .from(schema.formats)
      .where(
        and(
          eq(schema.formats.id, toFormatId),
          eq(schema.formats.companyId, bill.companyId),
          eq(schema.formats.active, true),
        ),
      );
    if (!target) throw new UserError("That format is not available for this company.");
    formatId = target.id;
    isSale = target.countsAsSale;
    toLayout = asLayout(target.layout);
  } else if (!bill.isSale) {
    const [sale] = await db
      .select({ id: schema.formats.id, layout: schema.formats.layout })
      .from(schema.formats)
      .where(
        and(
          eq(schema.formats.companyId, bill.companyId),
          eq(schema.formats.countsAsSale, true),
          eq(schema.formats.active, true),
        ),
      )
      .orderBy(asc(schema.formats.createdAt), asc(schema.formats.name))
      .limit(1);
    if (!sale) throw new UserError("This company has no format to bill with.");
    formatId = sale.id;
    isSale = true;
    toLayout = asLayout(sale.layout);
  }

  // One booking has one next document. Asked for again once it exists, the answer is where it is.
  if (bill.status !== "draft" && (revise || formatId !== bill.formatId)) {
    const next = await successorOf(db, bill.id);
    if (next) {
      throw new UserError(
        next.isSale ? `${bill.number} is already billed as ${next.number}.` : `${bill.number} was already made into ${next.number}. Continue from that one.`,
      );
    }
  }

  /*
    What changes with the format. A quotation's letter and a proforma's
    payment note belong to that document, so the new one starts with its own
    note instead; a bill's note is kept. A quotation is signed by whoever
    makes it, and has no payment plan.
  */
  const fromLayout = asLayout(fromFormat?.layout);
  const old = (bill.data ?? {}) as Record<string, unknown>;
  // Which document a revision replaces is its own; a copy never carries it on.
  const { revises: _revises, revisedBy: _revisedBy, replaces: _replaces, replacedBy: _replacedBy, remakes: _remakes, ...kept } = old;
  void _revises;
  void _revisedBy;
  void _replaces;
  void _replacedBy;
  void _remakes;
  // An issued bill made again in another bill format (Non-GST to GST, say) is
  // the same booking billed differently: issuing the new one cancels this one.
  const replacing = !revise && bill.isSale && bill.status === "final" && isSale && formatId !== bill.formatId;
  // A plain copy (the same format again, for another booking) starts fresh: it is
  // not "made from" this one, so it never takes over its payments or its rooms.
  const plainCopy = !revise && formatId === bill.formatId;
  // A cancelled bill made again (to correct it, say) is the same booking: the
  // payments left on the cancelled one are used on the new one when it is issued.
  const remaking = plainCopy && bill.isSale && bill.status === "cancelled";
  const data: Record<string, unknown> = {
    ...kept,
    ...(revise ? { revises: bill.id } : {}),
    ...(replacing ? { replaces: bill.id } : {}),
    ...(remaking ? { remakes: bill.id } : {}),
  };
  if (toLayout !== fromLayout) {
    const notes = typeof old.notes === "string" ? old.notes.trim() : "";
    if (!notes || fromLayout === "proforma" || fromLayout === "quotation") data.notes = starterNote(toLayout, company?.docStyle ?? "classic");
    if (toLayout === "quotation") {
      const details = (old.details && typeof old.details === "object" ? old.details : {}) as Record<string, unknown>;
      data.details = {
        ...details,
        signName: details.signName || user.name,
        signPhone: details.signPhone || company?.phone || "",
      };
    }
    // A plan carries over to a document that has instalments of its own (a proforma), to be checked there.
    if (!hasField(toLayout, "schedule")) data.schedule = [];
  }

  // A second click while the first draft was still opening used to make a second
  // draft. The same person asking again within the minute gets the one just made.
  const [justMade] = await db
    .select({ id: schema.bills.id })
    .from(schema.bills)
    .where(
      and(
        eq(schema.bills.status, "draft"),
        eq(schema.bills.createdBy, user.id),
        eq(schema.bills.formatId, formatId),
        sql`${schema.bills.data}->>'madeFrom' = ${bill.id}`,
        sql`${schema.bills.createdAt} > now() - interval '1 minute'`,
        sql`${schema.bills.version} = 1`,
      ),
    )
    .limit(1);
  if (justMade) return { id: justMade.id };
  data.madeFrom = bill.id;

  const newId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(schema.bills)
      .values({
        companyId: bill.companyId,
        formatId,
        clientId: bill.clientId,
        isSale,
        billDate: todayISO(),
        data,
        subtotal: bill.subtotal,
        taxTotal: bill.taxTotal,
        total: bill.total,
        sourceBillId: plainCopy ? null : bill.id,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning({ id: schema.bills.id });
    if (lines.length) {
      await tx.insert(schema.billLines).values(
        lines.map((l) => ({
          billId: created.id,
          position: l.position,
          kind: l.kind,
          roomTypeId: l.roomTypeId,
          description: l.description,
          checkIn: l.checkIn,
          nights: l.nights,
          quantity: l.quantity,
          rate: l.rate,
          discountedRate: l.discountedRate,
          amount: l.amount,
        })),
      );
    }
    await logActivity(tx, {
      userId: user.id,
      action: revise ? "started a revision of" : "started a draft from",
      entity: "bill",
      entityId: created.id,
      summary: `${bill.number}`,
      detail: { copiedFrom: bill.id },
    });
    return created.id;
  });

  refresh();
  return { id: newId };
}

import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { schema } from "@/db";
import { inr, round2, todayISO } from "@/lib/format";
import { isUuid } from "@/lib/result";
import { assertRoomsLeft, bookingReceived, holdsRooms, keptForBooking, type Executor } from "./availability";
import { logActivity } from "./activity";
import { advanceLeft, billOutstanding } from "./receipts";

/*
  Payments taken on a quotation or proforma. The client pays the advance and
  the instalments before any invoice exists, so each is kept as an advance
  with its own receipt, tied to the document (payments.for_bill_id). When an
  invoice made from that document is issued, what is left of them is used on
  it, so the invoice shows only the balance.

  A booking is the whole chain of documents (a quotation, its revision, the
  proforma made from it), so its money is counted across the chain: a revised
  quotation, or a proforma made from a paid quotation, starts with what the
  client has already paid. See bookingReceived in availability.ts.
*/

/** What a quotation or proforma's booking has received (on it, or on what it was made from) and not yet put on a bill. */
export async function documentReceived(ex: Executor, billId: string) {
  const result = await ex.execute<{ received: number }>(
    sql`select ${bookingReceived(sql.raw("b"))}::float8 as received from bills b where b.id = ${billId}`,
  );
  return round2(result.rows[0]?.received ?? 0);
}

/** A document and the documents it was made from, nearest first. */
export async function bookingDocs(ex: Executor, billId: string) {
  const [row] = await ex.select({ source: schema.bills.sourceBillId }).from(schema.bills).where(eq(schema.bills.id, billId));
  return [billId, ...(await madeFrom(ex, row?.source ?? null))];
}

/** The payments taken on a booking, oldest first: each is one booking confirmation. Cancelled ones are left out unless asked for. */
export async function bookingPayments(ex: Executor, billId: string, options: { cancelled?: boolean } = {}) {
  const docs = await bookingDocs(ex, billId);
  return ex
    .select()
    .from(schema.payments)
    .where(and(inArray(schema.payments.forBillId, docs), options.cancelled ? undefined : eq(schema.payments.status, "active")))
    .orderBy(asc(schema.payments.paidOn), asc(schema.payments.createdAt));
}

/**
 * The newer document that has taken this one's place, if any: the revision,
 * proforma or bill made from it (or from one of those). Payments and changes
 * go on that one from then on.
 */
export async function successorOf(ex: Executor, billId: string, except?: string) {
  const result = await ex.execute<{ id: string; number: string | null; is_sale: boolean }>(sql`
    with recursive down(id, status, number, is_sale, depth) as (
      select ch.id, ch.status, ch.number, ch.is_sale, 1 from bills ch where ch.source_bill_id = ${billId}
      union all
      select ch.id, ch.status, ch.number, ch.is_sale, down.depth + 1 from bills ch join down on ch.source_bill_id = down.id where down.depth < 6
    )
    select id, number, is_sale from down
    where status = 'final' ${except ? sql`and id <> ${except}` : sql``}
    order by depth limit 1
  `);
  const row = result.rows[0];
  return row ? { id: row.id, number: row.number ?? "", isSale: row.is_sale } : null;
}

/** The live booking an advance is kept for, if it is: its number. Null when the money is free to use on any bill. */
export async function keptFor(ex: Executor, paymentId: string) {
  const result = await ex.execute<{ kept: boolean; number: string | null }>(sql`
    select ${keptForBooking(sql.raw("p"))} as kept, d.number
    from payments p left join bills d on d.id = p.for_bill_id
    where p.id = ${paymentId}
  `);
  const row = result.rows[0];
  return row?.kept ? (row.number ?? "a booking") : null;
}

/** The documents a bill was made from, nearest first: a GST bill made from a proforma made from a quotation. */
export async function madeFrom(ex: Executor, sourceBillId: string | null) {
  const ids: string[] = [];
  let next = sourceBillId;
  while (next && ids.length < 6 && !ids.includes(next)) {
    ids.push(next);
    const [row] = await ex.select({ source: schema.bills.sourceBillId }).from(schema.bills).where(eq(schema.bills.id, next));
    next = row?.source ?? null;
  }
  return ids;
}

/**
 * The documents a draft stands in for: the booking it was made from, and the
 * bill it replaces. The rooms they hold are its own, so they are not counted
 * against it.
 */
export async function ownHolds(ex: Executor, draftId: string | undefined) {
  if (!draftId || !isUuid(draftId)) return [];
  const [draft] = await ex
    .select({ sourceBillId: schema.bills.sourceBillId, data: schema.bills.data })
    .from(schema.bills)
    .where(eq(schema.bills.id, draftId));
  if (!draft) return [];
  const replaces = (draft.data as { replaces?: unknown } | null)?.replaces;
  const ids = await madeFrom(ex, draft.sourceBillId);
  if (typeof replaces === "string" && isUuid(replaces)) ids.push(...(await madeFrom(ex, replaces)));
  return [...new Set(ids)];
}

/**
 * The first payment on a quotation or proforma confirms the booking, and from
 * then on it holds its rooms. So before that payment is saved, the rooms must
 * still be there. Does nothing when the booking holds its rooms already.
 * Call inside the payment's transaction.
 */
export async function assertBookingFits(tx: Executor, billId: string) {
  const held = await tx.execute<{ holds: boolean }>(
    sql`select ${holdsRooms(sql.raw("b"))} as holds from bills b where b.id = ${billId}`,
  );
  if (held.rows[0]?.holds) return;
  const lines = await tx
    .select({
      kind: schema.billLines.kind,
      roomTypeId: schema.billLines.roomTypeId,
      checkIn: schema.billLines.checkIn,
      nights: schema.billLines.nights,
      quantity: schema.billLines.quantity,
      description: schema.billLines.description,
    })
    .from(schema.billLines)
    .where(eq(schema.billLines.billId, billId));
  const label = new Map(lines.map((l) => [l.roomTypeId ?? "", l.description.split("\n")[0]]));
  await assertRoomsLeft(
    tx,
    lines.map((l) => ({ ...l, quantity: Number(l.quantity) })),
    (id) => label.get(id) ?? "this room",
  );
}

/**
 * On issuing an invoice: puts the booking's money on it, oldest first, up to
 * what the invoice owes. The booking's money is
 *
 * - the payments taken on the quotation or proforma it was made from, and
 * - payments made on an earlier bill for the same booking that has since been
 *   cancelled: one made from the same quotation, or one this bill is made
 *   again from (`standsInFor`). Those stay on record on the cancelled bill;
 *   the part that fits is used here, the rest is the client's credit.
 *
 * The money follows the booking: when the bill is to a different client than
 * the quotation was (a corrected name, or the college instead of the team),
 * the payments move to that client with it, so the bill and the client's
 * balance agree. Each receipt still prints the name it was issued to.
 *
 * Call inside the transaction that finalises the bill.
 */
export async function useDocumentPayments(
  tx: Executor,
  bill: { id: string; number: string; total: string; companyId: string; clientId: string; sourceBillId: string | null },
  userId: string,
  standsInFor: string[] = [],
) {
  const from = await madeFrom(tx, bill.sourceBillId);
  if (!from.length && !standsInFor.length) return 0;
  const advances = from.length
    ? await tx
        .select()
        .from(schema.payments)
        .where(
          and(
            inArray(schema.payments.forBillId, from),
            eq(schema.payments.kind, "advance"),
            eq(schema.payments.status, "active"),
            eq(schema.payments.companyId, bill.companyId),
          ),
        )
        .orderBy(schema.payments.paidOn, schema.payments.createdAt)
        .for("update")
    : [];
  // Cancelled bills of this same booking, and the payments left on them.
  const sameBooking = [...new Set([...from, ...standsInFor])];
  const dead = await tx
    .select({ id: schema.bills.id })
    .from(schema.bills)
    .where(
      and(
        eq(schema.bills.status, "cancelled"),
        eq(schema.bills.isSale, true),
        eq(schema.bills.companyId, bill.companyId),
        ne(schema.bills.id, bill.id),
        or(inArray(schema.bills.id, sameBooking), from.length ? inArray(schema.bills.sourceBillId, from) : undefined),
      ),
    );
  const stranded = dead.length
    ? await tx
        .select()
        .from(schema.payments)
        .where(
          and(
            inArray(schema.payments.billId, dead.map((d) => d.id)),
            eq(schema.payments.kind, "payment"),
            eq(schema.payments.status, "active"),
          ),
        )
        .orderBy(schema.payments.paidOn, schema.payments.createdAt)
        .for("update")
    : [];

  // The money goes with the booking to whoever the bill is for.
  const money = [...advances, ...stranded];
  const moving = money.filter((p) => p.clientId !== bill.clientId);
  if (moving.length) {
    const [[to], names] = await Promise.all([
      tx.select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, bill.clientId)),
      tx.select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(inArray(schema.clients.id, moving.map((p) => p.clientId))),
    ]);
    for (const payment of moving) {
      await tx.update(schema.payments).set({ clientId: bill.clientId }).where(eq(schema.payments.id, payment.id));
      await logActivity(tx, {
        userId,
        action: "moved",
        entity: "payment",
        entityId: payment.id,
        summary: `receipt ${payment.receiptNumber} of ${inr(Number(payment.amount))} from ${names.find((n) => n.id === payment.clientId)?.name ?? "a client"} to ${to?.name ?? "the client"}, with ${bill.number}`,
        detail: { billId: bill.id, fromClient: payment.clientId, toClient: bill.clientId },
      });
    }
  }

  let used = 0;
  for (const advance of money) {
    const outstanding = await billOutstanding(tx, bill);
    if (outstanding <= 0.004) break;
    const left = await advanceLeft(tx, advance);
    const amount = round2(Math.min(left, outstanding));
    if (amount <= 0.004) continue;
    await tx.insert(schema.advanceUses).values({
      advanceId: advance.id,
      billId: bill.id,
      amount: amount.toFixed(2),
      usedOn: todayISO(),
      createdBy: userId,
    });
    await tx.update(schema.payments).set({ appliedAt: new Date() }).where(eq(schema.payments.id, advance.id));
    await logActivity(tx, {
      userId,
      action: "applied",
      entity: "payment",
      entityId: advance.id,
      summary:
        advance.kind === "payment"
          ? `${inr(amount)} paid on a cancelled bill (receipt ${advance.receiptNumber}) to ${bill.number}`
          : `${inr(amount)} received earlier (receipt ${advance.receiptNumber}) to ${bill.number}`,
      detail: { billId: bill.id, amount },
    });
    used = round2(used + amount);
  }
  return used;
}

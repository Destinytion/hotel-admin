import { and, eq, inArray, sql } from "drizzle-orm";
import { schema } from "@/db";
import { inr, round2, todayISO } from "@/lib/format";
import { isUuid } from "@/lib/result";
import { assertRoomsLeft, holdsRooms, type Executor } from "./availability";
import { logActivity } from "./activity";
import { advanceLeft, billOutstanding } from "./receipts";

/*
  Payments taken on a quotation or proforma. The client pays the advance and
  the instalments before any invoice exists, so each is kept as an advance
  with its own receipt, tied to the document (payments.for_bill_id). When an
  invoice made from that document is issued, what is left of them is used on
  it, so the invoice shows only the balance.
*/

/** What has been received on a quotation or proforma, cancelled payments left out. */
export async function documentReceived(ex: Executor, billId: string) {
  const [row] = await ex
    .select({ total: sql<number>`coalesce(sum(${schema.payments.amount}), 0)::float8` })
    .from(schema.payments)
    .where(and(eq(schema.payments.forBillId, billId), eq(schema.payments.status, "active")));
  return round2(row?.total ?? 0);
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
 * On issuing an invoice: uses the payments taken on the quotation or proforma
 * it was made from, oldest first, up to what the invoice still owes. Call
 * inside the transaction that finalises the bill.
 */
export async function useDocumentPayments(
  tx: Executor,
  bill: { id: string; number: string; total: string; companyId: string; clientId: string; sourceBillId: string | null },
  userId: string,
) {
  const from = await madeFrom(tx, bill.sourceBillId);
  if (!from.length) return 0;
  const advances = await tx
    .select()
    .from(schema.payments)
    .where(
      and(
        inArray(schema.payments.forBillId, from),
        eq(schema.payments.kind, "advance"),
        eq(schema.payments.status, "active"),
        eq(schema.payments.companyId, bill.companyId),
        eq(schema.payments.clientId, bill.clientId),
      ),
    )
    .orderBy(schema.payments.paidOn, schema.payments.createdAt)
    .for("update");

  let used = 0;
  for (const advance of advances) {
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
      summary: `${inr(amount)} received earlier (receipt ${advance.receiptNumber}) to ${bill.number}`,
      detail: { billId: bill.id, amount },
    });
    used = round2(used + amount);
  }
  return used;
}

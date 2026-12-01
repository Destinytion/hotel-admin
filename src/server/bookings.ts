import { and, eq, inArray, sql } from "drizzle-orm";
import { schema } from "@/db";
import { inr, round2, todayISO } from "@/lib/format";
import type { Executor } from "./availability";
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

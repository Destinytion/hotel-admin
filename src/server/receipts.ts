import { and, eq, isNull, sql } from "drizzle-orm";
import { schema } from "@/db";
import { fiscalYear, round2 } from "@/lib/format";
import type { Executor } from "./availability";

/**
 * What is still unpaid on a bill: its total less its own payments and any
 * advances used on it. Cancelled payments and advances do not count.
 */
export async function billOutstanding(ex: Executor, bill: { id: string; total: string }) {
  const result = await ex.execute<{ paid: number }>(
    sql`select coalesce(sum(amount), 0)::float8 as paid from bill_receipts where bill_id = ${bill.id}`,
  );
  return round2(Number(bill.total) - (result.rows[0]?.paid ?? 0));
}

/** How much of an advance is still free to use: its amount less every use. */
export async function advanceLeft(ex: Executor, advance: { id: string; amount: string }) {
  const [used] = await ex
    .select({ total: sql<number>`coalesce(sum(${schema.advanceUses.amount}), 0)::float8` })
    .from(schema.advanceUses)
    .where(eq(schema.advanceUses.advanceId, advance.id));
  return round2(Number(advance.amount) - used.total);
}

/**
 * The same payment saved a moment ago by the same person: what a double tap
 * on Save sends again. The second save is answered with the first, so there
 * is one payment and one receipt. Everything must match (who, where, amount,
 * date, mode, reference and note), and only for a few seconds: a second
 * instalment of the same amount, typed in again, is a payment of its own.
 * Call inside the transaction, after taking the lock that makes two saves of
 * the same payment take turns.
 */
export async function justRecorded(
  ex: Executor,
  p: {
    userId: string;
    companyId: string;
    clientId: string;
    billId: string | null;
    forBillId: string | null;
    kind: "payment" | "advance";
    amount: number;
    mode: string;
    reference: string;
    notes: string;
    paidOn: string;
  },
) {
  const [row] = await ex
    .select({ id: schema.payments.id, receiptNumber: schema.payments.receiptNumber })
    .from(schema.payments)
    .where(
      and(
        eq(schema.payments.createdBy, p.userId),
        eq(schema.payments.status, "active"),
        eq(schema.payments.kind, p.kind),
        eq(schema.payments.companyId, p.companyId),
        eq(schema.payments.clientId, p.clientId),
        p.billId ? eq(schema.payments.billId, p.billId) : isNull(schema.payments.billId),
        p.forBillId ? eq(schema.payments.forBillId, p.forBillId) : isNull(schema.payments.forBillId),
        eq(schema.payments.amount, p.amount.toFixed(2)),
        eq(schema.payments.mode, p.mode),
        eq(schema.payments.reference, p.reference),
        eq(schema.payments.notes, p.notes),
        eq(schema.payments.paidOn, p.paidOn),
        sql`${schema.payments.createdAt} > now() - interval '10 seconds'`,
      ),
    )
    .limit(1);
  return row?.receiptNumber ? { id: row.id, receiptNumber: row.receiptNumber } : null;
}

export type ReceiptSnapshot = {
  company: {
    name: string;
    initials: string;
    color: string;
    address: string;
    registration: string;
    bankDetails: string;
    terms: string;
  };
  client: { name: string; address: string; registration: string };
};

type Company = typeof schema.companies.$inferSelect;
type Client = typeof schema.clients.$inferSelect;

/**
 * The next receipt number for a company in the financial year of the payment,
 * for example SR/R/26-27/0004. Call inside the transaction that saves the
 * payment: the counter row is locked until it commits, so two people recording
 * payments at once never get the same number and no number is skipped.
 */
export async function issueReceiptNumber(ex: Executor, company: Company, paidOn: string) {
  const year = fiscalYear(paidOn);
  const [series] = await ex
    .insert(schema.receiptSeries)
    .values({ companyId: company.id, fiscalYear: year, nextNumber: 2 })
    .onConflictDoUpdate({
      target: [schema.receiptSeries.companyId, schema.receiptSeries.fiscalYear],
      set: { nextNumber: sql`${schema.receiptSeries.nextNumber} + 1` },
    })
    .returning({ next: schema.receiptSeries.nextNumber });
  return `${company.initials}/R/${year}/${String(series.next - 1).padStart(4, "0")}`;
}

/** Company and client details as they are now, kept on the payment for its receipt. */
export function receiptSnapshot(company: Company, client: Client): ReceiptSnapshot {
  return {
    company: {
      name: company.name,
      initials: company.initials,
      color: company.color,
      address: company.address,
      registration: company.registration,
      bankDetails: company.bankDetails,
      terms: company.terms,
    },
    client: { name: client.name, address: client.address, registration: client.registration },
  };
}

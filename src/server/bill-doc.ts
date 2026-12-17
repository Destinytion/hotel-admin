import { asc, desc, eq, sql } from "drizzle-orm";
import { schema } from "@/db";
import { asLayout, readDetails, readSchedule, type BillDoc, type DocClient, type DocCompany, type DocPayment } from "@/lib/bill-document";
import { round2, todayISO } from "@/lib/format";
import type { Executor } from "./availability";
import { bookingPayments } from "./bookings";

type Snapshot = {
  company?: Partial<DocCompany>;
  client?: Partial<DocClient>;
  format?: { title?: string; hasTaxLine?: boolean; layout?: string };
  stayTimes?: boolean;
} | null;

/** Where the company's logo and stamp can be fetched, with a version so a new upload shows at once. */
export async function pictureUrls(ex: Executor, companyId: string) {
  const rows = await ex
    .select({ kind: schema.companyImages.kind, updatedAt: schema.companyImages.updatedAt })
    .from(schema.companyImages)
    .where(eq(schema.companyImages.companyId, companyId));
  const url = (kind: string) => {
    const row = rows.find((r) => r.kind === kind);
    return row ? `/api/company-images/${companyId}/${kind}?v=${row.updatedAt.getTime()}` : null;
  };
  return { logoUrl: url("logo"), stampUrl: url("stamp") };
}

/*
  A saved bill as a BillDoc, ready for the screen, PDF or Word. A finalised
  bill uses the company and client details frozen when it was finalised;
  details added to the app later (email, phone, layout) fall back to today's.

  A quotation paid on is the client's booking confirmation, one for each
  payment: Confirmation 1 for the first, 2 for the second. `payment` picks
  which: the quotation with the payments up to and including that one, so an
  earlier confirmation reads the same after later payments. Without it, the
  latest (every payment so far). Nothing is stored for a confirmation; a
  cancelled payment drops out and the later ones move up. The payments are the
  booking's: a revised quotation carries on from the payments made on the
  version before it, so its first new payment is the next confirmation. Null
  when the bill, or that payment on it, is not found.
*/
export async function loadBillDoc(
  ex: Executor,
  billId: string,
  options: { payment?: string; /** The bill's row when the caller already has it: saves reading it again. */ bill?: typeof schema.bills.$inferSelect } = {},
) {
  const [bill] = options.bill?.id === billId ? [options.bill] : await ex.select().from(schema.bills).where(eq(schema.bills.id, billId));
  if (!bill) return null;
  const [[format], [company], [client], lines, contact, paidRow] = await Promise.all([
    ex.select().from(schema.formats).where(eq(schema.formats.id, bill.formatId)),
    ex.select().from(schema.companies).where(eq(schema.companies.id, bill.companyId)),
    ex.select().from(schema.clients).where(eq(schema.clients.id, bill.clientId)),
    ex.select().from(schema.billLines).where(eq(schema.billLines.billId, bill.id)).orderBy(asc(schema.billLines.position)),
    ex
      .select({ name: schema.clientContacts.name, phone: schema.clientContacts.phone })
      .from(schema.clientContacts)
      .where(eq(schema.clientContacts.clientId, bill.clientId))
      .orderBy(desc(schema.clientContacts.isPrimary), asc(schema.clientContacts.createdAt))
      .limit(1),
    // An invoice: its payments and advances used on it. A quotation or proforma: the payments taken on it, oldest first.
    bill.isSale
      ? ex.execute<{ paid: number }>(sql`select coalesce(sum(amount), 0)::float8 as paid from bill_receipts where bill_id = ${bill.id}`)
      : bookingPayments(ex, bill.id),
  ]);
  // A quotation or proforma: the payments up to the confirmation asked for.
  let taken = Array.isArray(paidRow) ? paidRow : [];
  if (options.payment) {
    const at = taken.findIndex((p) => p.id === options.payment);
    if (at < 0) return null;
    taken = taken.slice(0, at + 1);
  }
  const payments: DocPayment[] = taken.map((p) => ({ paidOn: p.paidOn, mode: p.mode, reference: p.reference, amount: Number(p.amount) }));
  const data = (bill.data ?? {}) as { taxPercent?: number; notes?: string; discount?: number; discountPercent?: number | null; discountFirst?: boolean; roundOff?: number; billTo?: Partial<DocClient>; showGstin?: boolean; revisedBy?: string; transportOnly?: boolean };
  // A finalised bill has its snapshot; a draft has the client as typed on it.
  const snap = (bill.snapshot ?? (data.billTo?.name ? { client: data.billTo } : null)) as Snapshot;

  const docCompany: DocCompany = {
    name: snap?.company?.name ?? company.name,
    initials: snap?.company?.initials ?? company.initials,
    color: snap?.company?.color ?? company.color,
    docStyle: snap?.company?.docStyle ?? company.docStyle,
    address: snap?.company?.address ?? company.address,
    registration: snap?.company?.registration ?? company.registration,
    email: snap?.company?.email ?? company.email,
    phone: snap?.company?.phone ?? company.phone,
    bankDetails: snap?.company?.bankDetails ?? company.bankDetails,
    terms: snap?.company?.terms ?? company.terms,
  };
  const docClient: DocClient = {
    name: snap?.client?.name ?? client.name,
    address: snap?.client?.address ?? client.address,
    registration: snap?.client?.registration ?? client.registration,
    contact: snap?.client?.contact ?? contact[0]?.name ?? "",
    phone: snap?.client?.phone ?? contact[0]?.phone ?? "",
  };

  const layout = asLayout(snap?.format?.layout ?? format.layout);
  const paid =
    bill.status === "draft"
      ? null
      : Array.isArray(paidRow)
        ? round2(payments.reduce((sum, p) => sum + p.amount, 0))
        : (paidRow.rows[0]?.paid ?? 0);
  // Once the client has paid on a quotation, the same document is their booking confirmation.
  const confirmed = layout === "quotation" && bill.status === "final" && (paid ?? 0) > 0.004;
  const doc: BillDoc = {
    layout,
    title: confirmed ? "Booking Confirmation" : (snap?.format?.title ?? format.title),
    number: bill.number,
    billDate: bill.billDate,
    company: docCompany,
    client: docClient,
    details: readDetails(bill.data),
    lines: lines.map((l) => ({
      key: l.id,
      kind: l.kind,
      description: l.description,
      checkIn: l.checkIn ?? "",
      nights: l.nights ?? 1,
      quantity: Number(l.quantity),
      rate: Number(l.rate),
      discountedRate: l.discountedRate === null ? null : Number(l.discountedRate),
      amount: Number(l.amount),
    })),
    subtotal: Number(bill.subtotal),
    taxPercent: Number(data.taxPercent ?? 0),
    tax: Number(bill.taxTotal),
    discount: Number(data.discount ?? 0),
    discountPercent: data.discountPercent ?? null,
    discountFirst: Boolean(data.discountFirst),
    roundOff: Number(data.roundOff ?? 0),
    showGstin: Boolean(data.showGstin),
    transportOnly: Boolean(data.transportOnly),
    total: Number(bill.total),
    // The letter's "Below is the Quotation…" reads "Below is the confirmation…" once the booking is confirmed.
    notes: confirmed ? (data.notes ?? "").replace(/\bthe quotation\b/gi, "the confirmation") : (data.notes ?? ""),
    cancelled: bill.status === "cancelled",
    // A quotation or proforma is declined or replaced by a revision, not cancelled like a bill.
    cancelledLabel: bill.isSale ? "Cancelled" : data.revisedBy ? "Revised" : "Declined",
    paid,
    schedule: readSchedule(bill.data),
    today: todayISO(),
    // A draft shows the notes it will be issued with; an issued document keeps the ones it was issued with.
    stayTimes: bill.status === "draft" || Boolean((bill.snapshot as Snapshot)?.stayTimes),
    ...(confirmed
      ? { payments, confirmationNo: payments.length, confirmedOn: payments[payments.length - 1]?.paidOn ?? "" }
      : {}),
  };
  return { bill, doc, companyId: company.id };
}

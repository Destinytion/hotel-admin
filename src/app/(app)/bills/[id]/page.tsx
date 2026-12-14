import { billFileName } from "@/lib/bill-filename";
import Link from "@/components/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { billState } from "@/lib/bill-state";
import { fmtDate, fmtDateLong, inr, round2, todayISO } from "@/lib/format";
import { isUuid } from "@/lib/result";
import { ArrowLeft, CaretDown, Check, WhatsappLogo } from "@phosphor-icons/react/dist/ssr";
import { PageHeader, StatusBadge, cx } from "@/components/ui";
import { BillPaper, type PaperData } from "@/components/bill-paper";
import { loadBillDoc, pictureUrls } from "@/server/bill-doc";
import { bookingDocs, documentReceived, successorOf } from "@/server/bookings";
import { keptForBooking } from "@/server/availability";
import { asLayout, convertsTo, planSummary } from "@/lib/bill-document";
import { BillActions } from "./bill-actions";
import { BillPayments } from "./bill-payments";
import { BillViewer } from "./bill-viewer";
import { BookingConfirmations, PaymentPlan, type Confirmation } from "./bill-booking";

export const metadata = { title: "Bill | Hotel Admin" };

type Params = Promise<{ id: string }>;

/** WhatsApp link, with India's 91 in front of a 10-digit number. */
function whatsapp(phone: string, text: string) {
  const digits = phone.replace(/\D/g, "");
  const number = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${number.length >= 8 ? number : ""}?text=${encodeURIComponent(text)}`;
}

type Snapshot = {
  company: PaperData["company"];
  client: NonNullable<PaperData["client"]>;
  format: { title: string; hasTaxLine: boolean };
};

async function BillContent({ params }: { params: Params }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  // The sign-in check and the bill together: nothing is shown until both are back.
  const [, [bill]] = await Promise.all([requireUser(), db.select().from(schema.bills).where(eq(schema.bills.id, id))]);
  if (!bill) notFound();
  if (bill.status === "draft") redirect(`/bill-generator?bill=${bill.id}`);

  // Everything anyone did to this bill, oldest first.
  // Everything below needs only the bill, so it is all asked for at once.
  const historyQuery = db.execute<{ id: string; who: string; action: string; summary: string; at: string }>(sql`
    select a.id, coalesce(u.name, 'Someone') as who, a.action, a.summary,
      to_char(a.created_at at time zone 'Asia/Kolkata', 'DD Mon, HH12:MI am') as at
    from audit_log a
    left join users u on u.id = a.user_id
    where (a.entity = 'bill' and a.entity_id = ${id})
       or (a.entity = 'payment' and a.detail->>'billId' = ${id})
    order by a.created_at
  `);

  // A booking's money is counted across its versions: a revised quotation, or a proforma
  // made from a paid quotation, shows what was paid on the document before it too.
  const docs = bill.isSale ? [bill.id] : await bookingDocs(db, bill.id);
  const [history, payments, uses, advances, contact, formats, loaded, pictures, bookingGot, successor] = await Promise.all([
    historyQuery,
    // An invoice's payments; on a quotation or proforma, the advance and instalments taken on the booking.
    db
      .select()
      .from(schema.payments)
      .where(bill.isSale ? eq(schema.payments.billId, bill.id) : inArray(schema.payments.forBillId, docs))
      .orderBy(desc(schema.payments.paidOn), desc(schema.payments.createdAt)),
    // Parts of advances used on this bill.
    db
      .select({
        id: schema.advanceUses.id,
        advanceId: schema.advanceUses.advanceId,
        amount: schema.advanceUses.amount,
        usedOn: schema.advanceUses.usedOn,
        receiptNumber: schema.payments.receiptNumber,
        mode: schema.payments.mode,
        status: schema.payments.status,
      })
      .from(schema.advanceUses)
      .innerJoin(schema.payments, eq(schema.payments.id, schema.advanceUses.advanceId))
      .where(eq(schema.advanceUses.billId, bill.id))
      .orderBy(desc(schema.advanceUses.usedOn), desc(schema.advanceUses.createdAt)),
    // This client's credit with this company that is free to use: advances with something
    // left (not one kept for a live booking: that goes on the booking's own bill), and
    // payments made on a bill that was cancelled afterwards.
    db.execute<{ id: string; paid_on: string; amount: number; left: number; receipt_number: string | null; notes: string }>(sql`
      select p.id, p.paid_on::text as paid_on, p.amount::float8 as amount, p.receipt_number,
        case
          when p.kind = 'payment' then 'Paid on ' || coalesce(cb.number, 'a bill') || ', since cancelled'
          when fd.number is not null and p.notes = '' then 'Paid on ' || fd.number
          else p.notes
        end as notes,
        (p.amount - coalesce((select sum(u.amount) from advance_uses u where u.advance_id = p.id), 0))::float8 as left
      from payments p
      left join bills cb on cb.id = p.bill_id
      left join bills fd on fd.id = p.for_bill_id
      where p.client_id = ${bill.clientId} and p.company_id = ${bill.companyId}
        and p.status = 'active'
        and ((p.kind = 'advance' and not ${keptForBooking(sql.raw("p"))}) or (p.kind = 'payment' and cb.status = 'cancelled'))
        and p.amount > coalesce((select sum(u.amount) from advance_uses u where u.advance_id = p.id), 0)
      order by p.paid_on, p.created_at
    `),
    // The client's main phone today, for sharing on WhatsApp.
    db
      .select({ phone: schema.clientContacts.phone })
      .from(schema.clientContacts)
      .where(eq(schema.clientContacts.clientId, bill.clientId))
      .orderBy(desc(schema.clientContacts.isPrimary), asc(schema.clientContacts.createdAt))
      .limit(1),
    // The company's formats, for "Make ... from this".
    db
      .select({ id: schema.formats.id, name: schema.formats.name, layout: schema.formats.layout })
      .from(schema.formats)
      .where(and(eq(schema.formats.companyId, bill.companyId), eq(schema.formats.active, true)))
      .orderBy(asc(schema.formats.createdAt), asc(schema.formats.name)),
    // The bill as printed, the same as its PDF and Word downloads, and its logo and stamp.
    loadBillDoc(db, bill.id, { bill }),
    pictureUrls(db, bill.companyId),
    // What the booking has received and not yet put on a bill.
    bill.isSale ? 0 : documentReceived(db, bill.id),
    // The newer document that took this one's place: its revision, or the proforma or bill made from it.
    bill.isSale ? null : successorOf(db, bill.id),
  ]);
  // Once a proforma or bill is made from it, the booking carries on there: payments, changes and the next step.
  const convertedTo = bill.status === "final" ? successor : null;
  const formatLayout = asLayout(formats.find((f) => f.id === bill.formatId)?.layout);
  const target = convertsTo(formatLayout);
  const convertFormat = target ? formats.find((f) => f.layout === target) ?? null : null;

  // A finalised bill shows the details frozen when it was finalised.
  const snapshot = bill.snapshot as Snapshot;
  const total = Number(bill.total);
  const paid = round2(
    payments.filter((p) => p.status === "active").reduce((sum, p) => sum + Number(p.amount), 0) +
      uses.filter((u) => u.status === "active").reduce((sum, u) => sum + Number(u.amount), 0),
  );
  // A quotation or proforma owes its total less what the booking has in hand.
  const outstanding = bill.isSale || convertedTo || bill.status !== "final" ? round2(total - paid) : round2(total - bookingGot);
  // The newer version that replaced this quotation or proforma, if any. Shown only here, never printed.
  const revisedBy = (bill.data as { revisedBy?: string } | null)?.revisedBy ?? null;
  // The bill issued in place of this one (a GST bill instead of the Non-GST one, say).
  const replacedBy = (bill.data as { replacedBy?: string } | null)?.replacedBy ?? null;
  const state = billState({
    status: bill.status,
    isSale: bill.isSale,
    total,
    paid,
    revised: Boolean(revisedBy),
    converted: Boolean(convertedTo),
    // Money taken on a quotation or proforma confirms the booking.
    confirmed: !bill.isSale && paid > 0.004,
  });
  // On a quotation or proforma, payments stop once an invoice is made from it: they go on the invoice.
  const canPay = bill.status === "final" && outstanding > 0.004 && (bill.isSale || !convertedTo);

  // A quotation the client has paid on goes out as their booking confirmation (the PDF carries that title too).
  const confirmedBooking = formatLayout === "quotation" && bill.status === "final" && paid > 0.004;
  const docTitle = confirmedBooking ? "Booking Confirmation" : snapshot.format.title;

  // For WhatsApp: the number on the bill, or the client's main number today.
  const phone = snapshot.client.phone || contact[0]?.phone || "";
  const greeting = snapshot.client.contact ? `Dear ${snapshot.client.contact.split(" ")[0]},` : `Dear ${snapshot.client.name},`;
  const billMessage = [
    greeting,
    "",
    confirmedBooking
      ? `Your booking is confirmed. Please find the booking confirmation ${bill.number} for ${inr(total)} attached.`
      : `${snapshot.format.title} ${bill.number ?? ""} dated ${fmtDateLong(bill.billDate)} for ${inr(total)}.`.replace("  ", " "),
    bill.status === "final" && outstanding > 0 && paid > 0
      ? `Received so far ${inr(paid)}. Balance due ${inr(outstanding)}.`
      : "",
    bill.isSale && bill.status === "final" && outstanding > 0 && snapshot.company.bankDetails
      ? `\nBank details:\n${snapshot.company.bankDetails}`
      : "",
    "",
    snapshot.company.name,
  ]
    .filter((line, i, all) => line !== "" || (all[i - 1] ?? "") !== "")
    .join("\n");

  const paper: PaperData = { ...loaded!.doc, ...pictures };
  // The instalments still to be paid, to pick from when recording a payment on a quotation.
  const instalments = bill.isSale
    ? []
    : planSummary(loaded!.doc)
        .rows.filter((r) => r.state !== "received" && r.amount > 0)
        .map((r) => ({ label: r.label || "Installment", remaining: round2(r.amount - r.received) }));

  // ---- Phone: the next step, where the bill stands, and the instalment to chase ----
  const today = todayISO();
  const details = loaded!.doc.details;
  const stayOver = Boolean(details.checkOut) && today >= details.checkOut;
  const tail = bill.number?.split("/").pop() ?? "";
  // The two bills are named apart: each has its own numbers, so both can be 0005.
  const kindWord = confirmedBooking
    ? "Booking"
    : formatLayout === "quotation"
      ? "Quotation"
      : formatLayout === "proforma"
        ? "Proforma"
        : formatLayout === "gst"
          ? "GST bill"
          : "Non-GST bill";
  const stay = details.checkIn && details.checkOut ? `${fmtDate(details.checkIn)}–${fmtDate(details.checkOut)}` : details.checkIn ? fmtDate(details.checkIn) : "";
  const meta = [details.bookingRef, details.eventName, stay].map((v) => v.trim()).filter(Boolean).join(" · ");
  const fullyPaid = outstanding <= 0.004 && (bill.isSale || paid > 0.004);
  // Quotation → Confirmed → Invoiced → Paid. A bill made straight away, with nothing before it, has only the last two.
  const stepNames = bill.isSale && !bill.sourceBillId ? ["Invoiced", "Paid"] : [formatLayout === "proforma" ? "Proforma" : "Quotation", "Confirmed", "Invoiced", "Paid"];
  const at = bill.isSale ? (fullyPaid ? stepNames.length : stepNames.length - 2) : convertedTo?.isSale ? 2 : paid > 0.004 ? 1 : 0;
  const showSteps = bill.status === "final" && !revisedBy && !replacedBy;
  const nextRow = bill.isSale ? undefined : planSummary(loaded!.doc).rows.find((r) => r.state !== "received" && r.amount > 0);
  const dear = snapshot.client.contact ? snapshot.client.contact.split(" ")[0] : snapshot.client.name;
  let next: { title: string; sub: string; done: boolean; remind?: string } | null = null;
  if (bill.status === "final" && !convertedTo) {
    if (fullyPaid) next = { title: "Fully paid", sub: "Nothing left to collect", done: true };
    else if (canPay && !bill.isSale && stayOver)
      next = {
        title: `Stay ended ${fmtDate(details.checkOut)}`,
        sub: `Make the invoice; ${inr(outstanding)} is still due`,
        done: false,
        remind: whatsapp(phone, `Dear ${dear},\n\nA gentle reminder that ${inr(outstanding)} is still due for your booking ${bill.number}.\n\n${snapshot.company.name}`),
      };
    else if (canPay && nextRow) {
      const left = round2(nextRow.amount - nextRow.received);
      next = {
        title: `${nextRow.label || "Next instalment"} ${inr(left)}`,
        sub: nextRow.dueOn ? `${nextRow.state === "overdue" ? "Was due" : "Due"} ${fmtDateLong(nextRow.dueOn)}` : nextRow.due || "",
        done: false,
        remind: whatsapp(
          phone,
          `Dear ${dear},\n\nA gentle reminder that the ${nextRow.label || "next instalment"} of ${inr(left)} for your booking ${bill.number} is due${nextRow.dueOn ? ` by ${fmtDateLong(nextRow.dueOn)}` : ""}.\n\n${snapshot.company.name}`,
        ),
      };
    } else if (canPay)
      next = {
        title: `${inr(outstanding)} still due`,
        sub: bill.isSale ? `Billed ${fmtDateLong(bill.billDate)}` : "No payment plan on it",
        done: false,
        remind: whatsapp(phone, `Dear ${dear},\n\nA gentle reminder that ${inr(outstanding)} is still due on ${docTitle} ${bill.number} dated ${fmtDateLong(bill.billDate)}.\n\n${snapshot.company.name}`),
      };
  }
  // A quotation paid on: a booking confirmation for each payment, oldest first, with what was in by then.
  const bookingFile = { layout: paper.layout, number: paper.number, details: { bookingRef: details.bookingRef } };
  let runningTotal = 0;
  const confirmations: Confirmation[] =
    formatLayout === "quotation" && !bill.isSale && bill.status === "final"
      ? payments
          .filter((p) => p.status === "active")
          .sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.createdAt.getTime() - b.createdAt.getTime())
          .map((p, i) => {
            runningTotal = round2(runningTotal + Number(p.amount));
            return {
              paymentId: p.id,
              no: i + 1,
              paidOn: p.paidOn,
              amount: Number(p.amount),
              mode: p.mode,
              received: runningTotal,
              balance: Math.max(round2(total - runningTotal), 0),
            };
          })
          .reverse()
      : [];
  const actionProps = {
    billId: bill.id,
    canPay,
    instalments,
    canCancel: bill.status === "final",
    formats: convertFormat ? [convertFormat, ...formats.filter((f) => f.id !== convertFormat.id)] : formats,
    formatId: bill.formatId,
    isSale: bill.isSale,
    // A paid quotation can be revised too: its payments and confirmations carry over to the new version.
    canRevise: !bill.isSale && bill.status === "final" && !convertedTo,
    convert:
      !bill.isSale && bill.status === "final" && !convertedTo && convertFormat
        ? { formatId: convertFormat.id, label: convertFormat.layout === "gst" ? "Convert to GST Invoice" : "Convert to Non-GST Invoice" }
        : null,
    outstanding,
    today,
    phone,
    message: billMessage,
    pdfName: billFileName(paper, "pdf"),
    confirmation: formatLayout === "quotation",
    client: snapshot.client.name,
    company: snapshot.company.name,
    booking: formatLayout === "quotation" ? { file: bookingFile, greeting, number: bill.number ?? "", total } : undefined,
    // A quotation with no plan yet: the plan can be agreed and saved with the payment.
    canAddPlan: formatLayout === "quotation" && bill.status === "final" && !convertedTo && planSummary(loaded!.doc).rows.length === 0,
  };

  return (
    // Positioned, so the phone's "•••" (in the phone actions further down) can sit in the phone's top bar.
    <div className="relative">
      {/* Phone: a short top bar, with "•••" placed over its right end. */}
      <header className="flex items-center gap-1 border-b border-line bg-surface py-1.5 pr-14 pl-1.5 md:hidden print:hidden">
        <Link href="/bills" aria-label="Back to Bills" className="grid size-11 shrink-0 place-items-center rounded-lg text-fg-2 active:bg-sunken">
          <ArrowLeft size={20} />
        </Link>
        <div className="min-w-0">
          {/* A heading for screen readers; the page's h1 stays the full bill number (in the computer's header). */}
          <p role="heading" aria-level={1} className="truncate text-[17px] font-semibold text-fg">
            {tail ? `${kindWord} ${tail}` : kindWord}
          </p>
          <p className="truncate text-ui text-fg-3">{[state.label, bill.number].filter(Boolean).join(" · ")}</p>
        </div>
      </header>

      <div className="print:hidden max-md:hidden">
        <PageHeader
          back={
            <Link href="/bills" aria-label="Back to Bills" className="grid size-11 place-items-center rounded-lg text-fg-2 active:bg-sunken">
              <ArrowLeft size={20} />
            </Link>
          }
          title={bill.number ?? "Bill"}
          description={`${snapshot.format.title} for ${snapshot.client.name}, ${fmtDateLong(bill.billDate)}`}
          actions={<BillActions {...actionProps} />}
        />
      </div>

      <div className="grid lg:grid-cols-[320px_minmax(0,1fr)] print:block">
        <div className="min-w-0 border-line p-4 max-md:bg-canvas md:p-6 lg:border-r print:hidden">
          <p className="mb-3 max-md:hidden">
            <Link href="/bills" className="text-ui text-accent hover:underline">
              All bills
            </Link>
          </p>
          {/* Phone: who it is for, and where it stands. */}
          <div className="md:hidden">
            <p className="text-[21px] font-semibold leading-tight tracking-tight text-fg">{snapshot.client.name}</p>
            {meta ? <p className="mt-0.5 text-body text-fg-2">{meta}</p> : null}
          </div>
          {showSteps ? (
            <ol aria-label="Where this booking stands" className="mt-4 flex md:hidden">
              {stepNames.map((name, i) => {
                const done = i < at;
                const now = i === at;
                return (
                  <li
                    key={name}
                    aria-current={now ? "step" : undefined}
                    className={cx("relative flex flex-1 flex-col items-center gap-1 text-center text-[11.5px]", now ? "font-semibold text-fg" : done ? "text-fg-2" : "text-fg-3")}
                  >
                    {i > 0 ? <span aria-hidden className={cx("absolute top-2 right-1/2 left-[-50%] h-0.5", done || now ? "bg-ok" : "bg-line-strong")} /> : null}
                    <span
                      aria-hidden
                      className={cx(
                        "relative z-[1] grid size-[18px] place-items-center rounded-full",
                        done ? "bg-ok text-on-ink" : now ? "border-[5px] border-ink bg-surface" : "border-2 border-line-strong bg-surface",
                      )}
                    >
                      {done ? <Check size={11} weight="bold" /> : null}
                    </span>
                    {name}
                  </li>
                );
              })}
            </ol>
          ) : null}
          <dl className="grid grid-cols-2 gap-y-2 text-body tabular-nums max-md:mt-4 max-md:rounded-[12px] max-md:border max-md:border-line max-md:bg-surface max-md:p-3.5 max-md:text-[15px]">
            <dt className={cx("text-fg-2", showSteps && "max-md:hidden")}>Status</dt>
            <dd className={cx("text-right", showSteps && "max-md:hidden")}>
              <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
            </dd>
            {revisedBy || replacedBy ? (
              <>
                <dt className="text-fg-2">Replaced by</dt>
                <dd className="text-right text-fg">{revisedBy ?? replacedBy}</dd>
              </>
            ) : null}
            {convertedTo ? (
              <>
                <dt className="text-fg-2">Converted to</dt>
                <dd className="text-right">
                  <Link href={`/bills/${convertedTo.id}`} className="text-accent hover:underline">
                    {convertedTo.number}
                  </Link>
                </dd>
              </>
            ) : null}
            <dt className="text-fg-2">Total</dt>
            <dd className="text-right font-medium text-fg">{inr(total)}</dd>
            {bill.isSale || paid > 0.004 || canPay ? (
              <>
                <dt className="text-fg-2">Received</dt>
                <dd className="text-right text-fg">{inr(paid)}</dd>
                {/* Phone: how much of it is in. */}
                <dd aria-hidden className="col-span-2 mb-1 h-1.5 overflow-hidden rounded-full bg-sunken md:hidden">
                  <span className="block h-full rounded-full bg-ok" style={{ width: `${total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0}%` }} />
                </dd>
                <dt className="border-t border-line pt-2 font-medium text-fg max-md:flex max-md:items-center">{bill.isSale ? "Outstanding" : "Balance"}</dt>
                <dd className="border-t border-line pt-2 text-right font-semibold text-fg max-md:text-[22px] max-md:leading-7">
                  {bill.status === "cancelled" ? "Cancelled" : convertedTo ? (convertedTo.isSale ? "On the invoice" : "On the proforma") : inr(outstanding)}
                </dd>
              </>
            ) : null}
          </dl>

          {/* Phone: the instalment to chase next (or that it is all paid), then the one next step. */}
          {next ? (
            <div className={cx("mt-3 flex items-center gap-3 rounded-[12px] px-3.5 py-3 md:hidden", next.done ? "bg-ok-soft" : "bg-warn-soft")} data-next-step>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-fg">{next.title}</p>
                {next.sub ? <p className="text-body text-fg-2">{next.sub}</p> : null}
              </div>
              {next.remind ? (
                <a
                  href={next.remind}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3.5 text-ui font-semibold text-ok"
                >
                  <WhatsappLogo size={16} />
                  Remind
                </a>
              ) : null}
            </div>
          ) : null}
          <div className="mt-3 md:hidden">
            <BillActions
              {...actionProps}
              layout="phone"
              stayOver={stayOver}
              viewer={
                <BillViewer title={tail ? `${kindWord} ${tail}` : kindWord} pdf={`/api/bills/${bill.id}?as=pdf`} filename={actionProps.pdfName}>
                  <BillPaper data={paper} />
                </BillViewer>
              }
            />
          </div>

          {/* A booking: its payment plan (added after the advance, if wanted) and a confirmation for each payment. */}
          {confirmedBooking ? (
            <PaymentPlan
              billId={bill.id}
              rows={planSummary(loaded!.doc).rows}
              total={total}
              received={paid}
              canEdit={!convertedTo}
            />
          ) : null}
          <BookingConfirmations
            billId={bill.id}
            items={confirmations}
            file={bookingFile}
            total={total}
            share={{ phone, greeting, company: snapshot.company.name, number: bill.number ?? "" }}
          />

          {bill.isSale || payments.length || canPay ? (
            <BillPayments
              billId={bill.id}
              share={{ phone, client: snapshot.client.name, company: snapshot.company.name }}
              canApply={bill.isSale && bill.status === "final"}
              outstanding={outstanding}
              payments={[
                ...payments.map((p) => ({
                  id: p.id,
                  paymentId: p.id,
                  useId: null,
                  paidOn: p.paidOn,
                  amount: Number(p.amount),
                  mode: p.mode,
                  // On a quotation or proforma: which instalment it was.
                  reference: bill.isSale ? p.reference : [p.notes, p.reference].filter(Boolean).join(", "),
                  receiptNumber: p.receiptNumber,
                  advance: bill.isSale && p.kind === "advance",
                  cancelled: p.status === "cancelled",
                })),
                ...uses.map((u) => ({
                  id: u.id,
                  paymentId: u.advanceId,
                  useId: u.id,
                  paidOn: u.usedOn,
                  amount: Number(u.amount),
                  mode: u.mode,
                  reference: "",
                  receiptNumber: u.receiptNumber,
                  advance: true,
                  cancelled: u.status === "cancelled",
                })),
              ].sort((a, b) => b.paidOn.localeCompare(a.paidOn))}
              advances={advances.rows.map((a) => ({
                id: a.id,
                paidOn: a.paid_on,
                amount: a.amount,
                left: a.left,
                receiptNumber: a.receipt_number,
                notes: a.notes,
              }))}
            />
          ) : null}
          {bill.isSale ? null : (
            <p className="mt-4 text-ui text-fg-2 max-md:hidden">
              The first payment confirms the booking. After the stay, convert it to an invoice.
            </p>
          )}

          {/* Phone: the history folded into one line. */}
          <details className="group mt-4 rounded-[12px] border border-line bg-surface md:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between px-3.5 py-3 text-[15px] font-medium text-fg [&::-webkit-details-marker]:hidden">
              History
              <span className="flex items-center gap-1 text-body font-normal text-fg-3">
                {history.rows.length} {history.rows.length === 1 ? "entry" : "entries"}
                <CaretDown size={14} className="transition-transform duration-150 group-open:rotate-180" />
              </span>
            </summary>
            <ol className="divide-y divide-line border-t border-line px-3.5">
              {history.rows.map((h) => (
                <li key={h.id} className="py-2.5">
                  <p className="text-body text-fg">
                    <span className="font-medium">{h.who}</span> {h.action} {h.summary}
                  </p>
                  <p className="text-ui text-fg-3 tabular-nums">{h.at}</p>
                </li>
              ))}
            </ol>
          </details>

          <h2 className="mt-6 text-ui font-medium text-fg-3 max-md:hidden">History</h2>
          <ol data-history className="mt-1 divide-y divide-line max-md:hidden">
            {history.rows.map((h) => (
              <li key={h.id} className="py-2">
                <p className="text-body text-fg">
                  <span className="font-medium">{h.who}</span> {h.action} {h.summary}
                </p>
                <p className="text-ui text-fg-3 tabular-nums">{h.at}</p>
              </li>
            ))}
          </ol>
        </div>

        {/* On a phone the full page is too narrow to read here; View PDF shows it full screen (BillViewer). */}
        <div className="hidden bg-canvas p-4 md:block md:p-6 print:block print:bg-paper print:p-0">
          <BillPaper data={paper} />
        </div>
      </div>
    </div>
  );
}

export default function BillPage({ params }: { params: Params }) {
  return (
    <BillContent params={params} />
  );
}

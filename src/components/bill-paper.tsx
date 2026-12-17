import { CompanyChip, cx } from "@/components/ui";

import type { CSSProperties } from "react";
import { billPalette } from "@/lib/bill-palette";
import styles from "./bill-paper.module.css";
import {
  detailRows,
  fixedNotes,
  fixedNotesInline,
  gstTable,
  gstinLine,
  showsClientGstin,
  showsCompanyGstin,
  itemColumns,
  isBookingConfirmation,
  layoutWords,
  daysShown,
  chargeLines,
  confirmationLine,
  detailsHeading,
  printsCharges,
  TRANSPORT_HEADING,
  transportColumns,
  transportLines,
  discountColumn,
  discountedRateOf,
  paymentsReceived,
  planSummary,
  printsSchedule,
  planWords,
  rateFirst,
  scheduleShown,
  signOffLines,
  splitDescription,
  totalRows,
  type BillDoc,
  teamAboveClient,
} from "@/lib/bill-document";
import { fmtDateLong, inr } from "@/lib/format";
import { amountInWords } from "@/lib/words";
import { usesBand } from "@/lib/doc-styles";
import { BandPaper } from "./bill-paper-band";

export type PaperData = BillDoc & {
  /** Where the company's logo and stamp are served from, if it has them. */
  logoUrl?: string | null;
  stampUrl?: string | null;
};

const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));

/*
  The bill on screen and on paper, in the user's own formats: the GST bill,
  the Non-GST bill, the Proforma Invoice and the Quotation. The PDF and Word
  downloads are drawn from the same BillDoc and follow the same order.
*/
export function BillPaper({ data }: { data: PaperData }) {
  // Every document of a company with its own look (AN Tours) is drawn by its own file.
  if (usesBand(data)) return <BandPaper data={data} />;
  const { company, client, details, layout } = data;
  const accent = billPalette.deep;
  const cols = itemColumns(layout);
  const words = layoutWords(layout, isBookingConfirmation(data));
  const fixed = fixedNotes(data);
  // The fixed notes sit in the last block, beside the stamp, in slightly smaller text, as in the PDF.
  const notesBlock =
    fixed && !fixedNotesInline(fixed) ? (
      <section data-fixed-notes className="text-[10px]">
        <h3 className="mb-1 text-[11px] font-semibold" style={{ color: accent }}>
          {fixed.heading}
        </h3>
        {fixed.points.length ? (
          <ul className="list-disc pl-4">
            {fixed.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        ) : null}
        {fixed.lines.map((line) => (
          <p key={line} className={fixed.points.length ? "mt-1" : undefined}>
            {line}
          </p>
        ))}
        {fixed.closing ? <p className="mt-1.5">{fixed.closing}</p> : null}
      </section>
    ) : null;
  const rows = detailRows(data);
  const wideBooking = rows.some(([, value]) => value.length > 110);
  const quote = layout === "quotation";
  const rateCol = rateFirst(layout);
  const schedule = printsSchedule(data.layout) ? scheduleShown(data.schedule) : [];
  const plan = planSummary(data);
  const received = paymentsReceived(data);
  const confirmation = confirmationLine(data);
  // A room discount adds a column after the rate: "Discount for <event>".
  const discCol = discountColumn(data);
  const discHead = discCol ? <th data-discount-column className="w-20 px-1.5 py-2 text-right font-semibold">{`${discCol} (₹)`}</th> : null;
  const discCell = (l: BillDoc["lines"][number]) =>
    discCol ? <td className="px-1.5 py-2 text-right font-semibold">{discountedRateOf(l) === null ? "–" : inr(discountedRateOf(l)!)}</td> : null;

  const itemsTable = (
    heading: string,
    head: ReturnType<typeof itemColumns>,
    items: BillDoc["lines"],
    disc: string | null,
    name: string,
  ) => {
    const dh = disc ? discHead : null;
    const dc = (l: BillDoc["lines"][number]) => (disc ? discCell(l) : null);
    return (
      <section className="mt-4" data-items={name}>
        <h3 className="mb-1.5 text-[11px] font-semibold" style={{ color: accent }}>
          {heading}
        </h3>
        <table className={`${styles.charges} w-full border-collapse tabular-nums`}>
          <thead>
            <tr data-bill-on-dark className="bg-paper-ink text-left text-[9.5px]">
              {rateCol ? null : <th className="w-8 px-1.5 py-2 font-semibold">S. No</th>}
              <th className="px-1.5 py-2 font-semibold">{head.item}</th>
              {rateCol ? <th className="w-16 px-1.5 py-2 text-right font-semibold">{head.rate}</th> : null}
              {rateCol ? dh : null}
              <th className="w-12 px-1.5 py-2 text-right font-semibold">{head.qty}</th>
              <th className="w-12 px-1.5 py-2 text-right font-semibold">{head.days}</th>
              {rateCol ? null : <th className="w-16 px-1.5 py-2 text-right font-semibold">{head.rate}</th>}
              {rateCol ? null : dh}
              <th className="w-20 px-1.5 py-2 text-right font-semibold">{head.amount}</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={disc ? 7 : 6} className="border-b border-paper-line px-1.5 py-3 text-paper-muted">
                  No items yet
                </td>
              </tr>
            ) : (
              items.map((l, i) => {
                const d = splitDescription(l);
                return (
                  <tr key={l.key} className="break-inside-avoid border-b border-paper-line align-top even:bg-(--bill-stripe)">
                    {rateCol ? null : <td className="px-1.5 py-2 text-paper-muted">{i + 1}</td>}
                    <td className="px-1.5 py-2">
                      <p className="font-medium">{d.name}</p>
                      {d.details ? <p className="whitespace-pre-line text-paper-muted">{d.details}</p> : null}
                      {d.stay ? <p className="text-paper-muted">{d.stay}</p> : null}
                    </td>
                    {rateCol ? <td className="px-1.5 py-2 text-right">{inr(l.rate)}</td> : null}
                    {rateCol ? dc(l) : null}
                    <td className="px-1.5 py-2 text-right">{l.quantity}</td>
                    <td className="px-1.5 py-2 text-right">{daysShown(l)}</td>
                    {rateCol ? null : <td className="px-1.5 py-2 text-right">{inr(l.rate)}</td>}
                    {rateCol ? null : dc(l)}
                    <td className="px-1.5 py-2 text-right font-medium">{inr(l.amount)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>
    );
  };

  const meta: [string, string][] = rateCol
    ? [
        [words.number, data.number ?? "On finalising"],
        [words.date, fmtDateLong(data.billDate)],
        ...(confirmation ? [["Confirmation", confirmation] as [string, string]] : []),
      ]
    : [
        [words.number, data.number ?? "On finalising"],
        [words.date, fmtDateLong(data.billDate)],
        ["Place of Supply", details.placeOfSupply],
        ["Booking Ref", details.bookingRef],
      ];

  return (
    <article
      aria-label="Bill preview"
      data-layout={layout}
      style={{
        "--paper": billPalette.white,
        "--paper-ink": billPalette.ink,
        "--paper-muted": billPalette.muted,
        "--paper-line": billPalette.line,
        "--bill-accent": billPalette.accent,
        "--bill-deep": billPalette.deep,
        "--bill-panel": billPalette.panel,
        "--bill-stripe": billPalette.stripe,
      } as CSSProperties}
      className={`${styles.paper} relative mx-auto w-full max-w-[794px] border border-paper-line bg-paper p-5 text-[11px] leading-[1.45] text-paper-ink sm:p-9 a4:p-9`}
    >
      {data.cancelled ? (
        <p className="absolute right-6 top-28 rotate-[-8deg] border-2 border-bad px-3 py-1 text-[18px] font-semibold uppercase tracking-[0.12em] text-bad sm:right-8 a4:right-8">
          {data.cancelledLabel ?? "Cancelled"}
        </p>
      ) : null}

      {/* Letterhead */}
      <header className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3 border-b border-paper-line pb-4">
        <div className="flex min-w-0 flex-[2_1_250px] items-start gap-3">
          {data.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.logoUrl} alt="" className="h-16 w-20 shrink-0 object-contain sm:h-20 a4:h-20 sm:w-24 a4:w-24" />
          ) : (
            <CompanyChip initials={company.initials} color={accent} size={40} />
          )}
          <div className="min-w-0">
            <p className="mb-1 text-[16px] font-bold leading-tight">{company.name}</p>
            {company.address ? <p className="whitespace-pre-line text-paper-muted">{company.address}</p> : null}
            {showsCompanyGstin(data) && company.registration ? (
              <p className="text-paper-muted">{gstinLine(company.registration)}</p>
            ) : null}
            {company.email || company.phone ? (
              <p className="text-paper-muted">{[company.email, company.phone].filter(Boolean).join("  |  ")}</p>
            ) : null}
          </div>
        </div>
        <p className="ml-auto max-w-full pt-1 text-right text-[20px] font-bold uppercase leading-tight tracking-[0.035em]" style={{ color: accent }}>
          {data.title}
        </p>
      </header>

      {/* Number, date, place of supply, booking ref */}
      <dl
        className={`mt-4 grid gap-px overflow-hidden rounded-md border border-paper-line bg-paper-line ${meta.length === 2 ? "grid-cols-2" : meta.length === 3 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4 a4:grid-cols-4"}`}
      >
        {meta.map(([label, value]) => (
          <div key={label} className="bg-(--bill-panel) px-3 py-2.5">
            <dt className="text-[9px] uppercase tracking-[0.04em] text-paper-muted">{label}</dt>
            <dd className="mt-0.5 font-semibold tabular-nums">{value || "-"}</dd>
          </div>
        ))}
      </dl>

      {/* Billed by and to. A quotation is a letter: only who it is to, the letterhead says who from. */}
      <section className={`mt-4 grid gap-4 rounded-md border border-paper-line p-3 ${quote ? "grid-cols-1" : "grid-cols-2"}`}>
        {quote ? null : (
          <div>
            <p className="mb-0.5 text-[9px] font-semibold uppercase tracking-[0.06em]" style={{ color: accent }}>
              {words.by}
            </p>
            <p className="font-semibold">{company.name}</p>
            {company.address ? <p className="whitespace-pre-line text-paper-muted">{company.address}</p> : null}
            {showsCompanyGstin(data) && company.registration ? <p className="text-paper-muted">{gstinLine(company.registration)}</p> : null}
          </div>
        )}
        <div>
          <p className="mb-0.5 text-[9px] font-semibold uppercase tracking-[0.06em]" style={{ color: accent }}>
            {words.to}
          </p>
          {client ? (
            <>
              {teamAboveClient(layout, details) ? <p className="font-semibold">{details.bookingRef}</p> : null}
              <p className={teamAboveClient(layout, details) ? "" : "font-semibold"}>{client.name}</p>
              {client.address ? <p className="whitespace-pre-line text-paper-muted">{client.address}</p> : null}
              {showsClientGstin(data) && client.registration ? (
                <p className="text-paper-muted">{gstinLine(client.registration)}</p>
              ) : null}
            </>
          ) : (
            <p className="text-paper-muted">The client&rsquo;s name appears here</p>
          )}
        </div>
      </section>

      {/* The quotation's letter, as typed. */}
      {quote && data.notes ? <p className="mt-3 whitespace-pre-wrap">{data.notes}</p> : null}

      {/* Booking details */}
      {rows.length || (quote && details.eventName) ? (
        <section className="mt-4">
          <h3 className="mb-1.5 text-[11px] font-semibold" style={{ color: accent }}>
            {detailsHeading(data)}
          </h3>
          <dl className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 rounded-md border border-paper-line bg-(--bill-panel) px-3 py-2.5 ${wideBooking ? "" : "sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] a4:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]"}`}>
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-paper-muted">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {/* Items: rooms and anything else, then transport in its own table */}
      {printsCharges(data) ? itemsTable(words.charges, cols, chargeLines(data), discCol, "charges") : null}
      {transportLines(data).length ? itemsTable(TRANSPORT_HEADING, transportColumns(layout), transportLines(data), null, "transport") : null}

      {/* GST table and totals */}
      <section className="mt-4 grid break-inside-avoid gap-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] a4:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] sm:items-start a4:items-start">
        {layout === "gst" ? (
          <div className="min-w-0">
            <h3 className="mb-1 text-[11px] font-semibold" style={{ color: accent }}>
              GST Calculation
            </h3>
            <table className="w-full border-collapse tabular-nums">
              <thead>
                <tr className="border-y border-paper-line text-left text-[9.5px] text-paper-muted">
                  <th className="px-1.5 py-1 font-medium">Tax Type</th>
                  <th className="px-1.5 py-1 text-right font-medium">Rate (%)</th>
                  <th className="px-1.5 py-1 text-right font-medium">Taxable (₹)</th>
                  <th className="px-1.5 py-1 text-right font-medium">GST (₹)</th>
                </tr>
              </thead>
              <tbody>
                {gstTable(data).map((g) => (
                  <tr key={g.type} className={g.taxable === null ? "font-semibold" : "border-b border-paper-line"}>
                    <td className="px-1.5 py-1">{g.type}</td>
                    <td className="px-1.5 py-1 text-right">{g.rate}</td>
                    <td className="px-1.5 py-1 text-right">{g.taxable === null ? "" : inr(g.taxable)}</td>
                    <td className="px-1.5 py-1 text-right">{inr(g.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <span className="hidden sm:block a4:block" />
        )}
        <dl className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] tabular-nums sm:col-start-2 a4:col-start-2">
          {totalRows(data).map((r) =>
            r.strong ? (
              <div key={r.label} className="contents">
                <dt data-bill-on-dark className="mt-1 rounded-l bg-(--bill-deep) px-3 py-2 text-[12px] font-bold">{r.label}</dt>
                <dd data-total data-bill-on-dark className="mt-1 rounded-r bg-(--bill-deep) px-3 py-2 text-right text-[12px] font-bold">
                  {money(r.value)}
                </dd>
              </div>
            ) : (
              <div key={r.label} className="contents">
                <dt className="border-b border-paper-line px-3 py-1 text-paper-muted">{r.label}</dt>
                <dd className="border-b border-paper-line px-3 py-1 text-right">{money(r.value)}</dd>
              </div>
            ),
          )}
        </dl>
      </section>

      <p className="mt-3 border-t border-paper-line pt-2">
        <span className="text-paper-muted">Total in words: </span>
        <span className="font-medium">{amountInWords(Math.max(data.total, 0))}</span>
      </p>

      {/* Quotation: when each part of the total is to be paid. */}
      {schedule.length ? (
        <section className="mt-4 break-inside-avoid">
          <h3 className="mb-1.5 text-[11px] font-semibold" style={{ color: accent }}>
            Payment Schedule
          </h3>
          {plan.line ? <p data-plan-line className="mb-1.5 font-semibold">{plan.line}</p> : null}
          <table data-schedule className="w-full border-collapse tabular-nums">
            <thead>
              <tr data-bill-on-dark className="bg-paper-ink text-left text-[9.5px]">
                <th className="px-1.5 py-1.5 font-semibold">Installment</th>
                <th className="w-24 px-1.5 py-1.5 text-right font-semibold">Amount (₹)</th>
                <th className="px-1.5 py-1.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {plan.rows.map((r, i) => (
                <tr key={i} data-plan-state={r.state} className="border-b border-paper-line">
                  <td className="px-1.5 py-1.5 font-medium">{r.label}</td>
                  <td className="px-1.5 py-1.5 text-right">{r.amount > 0 ? inr(r.amount) : "-"}</td>
                  <td className={cx("px-1.5 py-1.5", r.state === "received" && "font-semibold", r.state === "overdue" && "font-semibold text-[#ad2a21]")}>
                    {r.state === "received" ? "✓ " : ""}
                    {planWords(r)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {/* Booking confirmation: the payments received up to this one, and what is left. */}
      {received ? (
        <section data-payments-received className="mt-4 break-inside-avoid">
          <h3 className="mb-1.5 text-[11px] font-semibold" style={{ color: accent }}>
            Payments Received
          </h3>
          <table className="w-full border-collapse tabular-nums">
            <thead>
              <tr data-bill-on-dark className="bg-paper-ink text-left text-[9.5px]">
                <th className="w-8 px-1.5 py-1.5 font-semibold">#</th>
                <th className="px-1.5 py-1.5 font-semibold">Date</th>
                <th className="px-1.5 py-1.5 font-semibold">Paid by</th>
                <th className="w-24 px-1.5 py-1.5 text-right font-semibold">Amount (₹)</th>
              </tr>
            </thead>
            <tbody>
              {received.rows.map((r) => (
                <tr key={r.no} className="border-b border-paper-line">
                  <td className="px-1.5 py-1.5">{r.no}</td>
                  <td className="px-1.5 py-1.5 whitespace-nowrap">{r.date}</td>
                  <td className="px-1.5 py-1.5">{r.by || "-"}</td>
                  <td className="px-1.5 py-1.5 text-right">{inr(r.amount)}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={3} className="px-1.5 py-1 text-right">Total received</td>
                <td data-total-received className="px-1.5 py-1 text-right font-semibold">{inr(received.received)}</td>
              </tr>
              <tr className="border-t border-paper-ink">
                <td colSpan={3} className="px-1.5 py-1.5 text-right font-semibold">{received.balanceLabel}</td>
                <td data-balance-due className="px-1.5 py-1.5 text-right text-[12px] font-semibold">{inr(received.balance)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      ) : null}

      {/* How to pay and notes on the left (a quotation's sign-off instead), the stamp on the right. */}
      <div className="mt-4 flex break-inside-avoid items-end gap-4 border-t border-paper-line pt-3">
      <div className="min-w-0 flex-1">
      {quote ? (
        <>
        {notesBlock}
        <section data-sign-off className={notesBlock ? "mt-3" : undefined}>
          {signOffLines(data).map((line, i) => (
            <p key={i} className={i === 0 ? "" : "font-medium"}>
              {line}
            </p>
          ))}
        </section>
        </>
      ) : layout === "proforma" ? (
        <>
        <section className="rounded-md border border-paper-line bg-(--bill-panel) p-3">
          {/*
            The notes, as typed, then the account to pay into. No paid or
            not-paid label: payments are recorded on the bill, not the
            proforma, so such a label would never change.
          */}
          {data.notes ? <p className="mb-2 whitespace-pre-wrap font-medium">{data.notes}</p> : null}
          {company.bankDetails ? (
            <p className="whitespace-pre-line text-paper-ink">{company.bankDetails}</p>
          ) : (
            <p className="text-paper-muted">Add the bank details to this company in Settings.</p>
          )}
        </section>
        {notesBlock ? <div className="mt-3">{notesBlock}</div> : null}
        </>
      ) : company.bankDetails ? (
        <section className="rounded-md border border-paper-line bg-(--bill-panel) p-3">
          <p className="whitespace-pre-line">{company.bankDetails}</p>
        </section>
      ) : null}
      {fixed && fixedNotesInline(fixed) ? (
        <p data-fixed-notes className="mt-2">
          <span className="font-semibold">{fixed.heading}: </span>
          {fixed.lines.join(" ")}
        </p>
      ) : null}
      {!rateCol && data.notes ? <p className="mt-3 whitespace-pre-wrap text-paper-muted">{data.notes}</p> : null}
      {company.terms ? <p className="mt-2 whitespace-pre-wrap text-paper-muted">{company.terms}</p> : null}
      </div>
        <div className="flex w-28 shrink-0 justify-center">
          {data.stampUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.stampUrl} alt="Company stamp" className="size-24 object-contain" />
          ) : (
            <p className="text-center text-paper-muted">For {company.name}</p>
          )}
        </div>
      </div>

      <footer className="mt-6 break-inside-avoid border-t border-paper-line pt-3">
        <p className="text-center text-[9px] font-semibold text-paper-muted">
          This is an electronically generated document; no signature is required.
        </p>
      </footer>
    </article>
  );
}

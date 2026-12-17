import type { CSSProperties } from "react";
import localFont from "next/font/local";
import {
  chargeLines,
  printsCharges,
  transportLines,
  daysShown,
  gstTable,
  gstinLine,
  isBookingConfirmation,
  discountColumn,
  discountedRateOf,
  confirmationLine,
  paymentsReceived,
  planSummary,
  printsSchedule,
  planWords,
  rateFirst,
  scheduleShown,
  showsClientGstin,
  showsCompanyGstin,
  splitDescription,
  teamAboveClient,
  totalRows,
} from "@/lib/bill-document";
import {
  bandColumns,
  bandDetailRows,
  bandInstalment,
  bandMeta,
  bandNotes,
  bandPalette,
  bandSignOff,
  bandStayHeading,
  bandTransportColumns,
  bandToLabel,
  bandTotalLabel,
  styleWords,
} from "@/lib/doc-styles";
import { fmtDateLong, inr } from "@/lib/format";
import { amountInWords } from "@/lib/words";
import type { PaperData } from "./bill-paper";
import styles from "./bill-paper-band.module.css";

const plex = localFont({
  src: [
    { path: "../../public/fonts/IBMPlexSans-Regular.ttf", weight: "400" },
    { path: "../../public/fonts/IBMPlexSans-SemiBold.ttf", weight: "600" },
  ],
  display: "swap",
});

const P = bandPalette;
const W = styleWords("band");
const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));
const plain = (n: number) => inr(n).replace("₹", "");

function Heading({ children }: { children: string }) {
  return (
    <h3 className="mt-5 mb-2 flex items-center gap-2.5 text-[9.5px] font-semibold uppercase tracking-[0.16em]" style={{ color: P.char }}>
      {children}
      <span aria-hidden className="h-px flex-1" style={{ background: P.line }} />
    </h3>
  );
}

/*
  Every AN Tours document on screen, as in its PDF (server/bill-pdf-band.tsx):
  the logo on white over an amber line, charcoal table headings, IBM Plex Sans.
*/
export function BandPaper({ data }: { data: PaperData }) {
  const { company, client, details, layout } = data;
  const quote = layout === "quotation";
  const proforma = layout === "proforma";
  const confirmed = isBookingConfirmation(data);
  const rows = bandDetailRows(data);
  const meta = bandMeta(data);
  const notes = bandNotes(data);
  const schedule = printsSchedule(data.layout) ? scheduleShown(data.schedule) : [];
  const plan = planSummary(data);
  const received = paymentsReceived(data);
  const cols = bandColumns(layout, discountColumn(data));
  const contact = [company.address, company.phone, company.email].filter((v) => v.trim()).join("  ·  ");
  const th = "px-2 py-1.5 text-[9.5px] font-semibold";
  const kicker = "mb-1 text-[9px] font-semibold uppercase tracking-[0.14em]";
  const team = teamAboveClient(layout, details);

  // The charges table, drawn once for rooms and items and once for transport.
  const itemsTable = (heading: string, columns: typeof cols, items: typeof data.lines, name: string) => (
    <div data-items={name}>
      <Heading>{heading}</Heading>
      <div className="overflow-x-auto">
        <table className={`${styles.charges} w-full border-collapse`}>
          <thead>
            <tr style={{ background: P.char, color: P.white }}>
              {columns.map((c) => (
                <th key={c.key} className={`${th} ${c.right ? "text-right" : "text-left"}`}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.length ? (
              items.map((l, i) => {
                const d = splitDescription(l);
                const value = { sno: String(i + 1), rate: plain(l.rate), disc: discountedRateOf(l) === null ? "–" : plain(discountedRateOf(l)!), qty: String(l.quantity), days: daysShown(l), amount: plain(l.amount) };
                return (
                  <tr key={l.key} className="border-b align-top" style={{ borderColor: P.line }}>
                    {columns.map((c) =>
                      c.key === "item" ? (
                        <td key={c.key} className="px-2 py-1.5">
                          <p>{d.name}</p>
                          {d.details ? (
                            <p className="text-[10px]" style={{ color: P.muted }}>
                              {d.details}
                            </p>
                          ) : null}
                          {d.stay ? (
                            <p className="text-[10px]" style={{ color: P.muted }}>
                              {d.stay}
                            </p>
                          ) : null}
                        </td>
                      ) : (
                        <td key={c.key} className={`px-2 py-1.5 tabular-nums ${c.right ? "text-right" : ""}`} style={c.right ? undefined : { color: P.muted }}>
                          {value[c.key]}
                        </td>
                      ),
                    )}
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={columns.length} className="px-2 py-3" style={{ color: P.muted }}>
                  Charges appear here as they are added.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <article
      aria-label="Bill preview"
      data-layout={layout}
      data-style="band"
      style={{ "--paper": P.white, color: P.ink } as CSSProperties}
      className={`${styles.paper} ${plex.className} relative mx-auto w-full max-w-[794px] overflow-hidden border border-paper-line bg-paper text-[11px] leading-[1.45]`}
    >
      {data.cancelled ? (
        <p className="absolute right-6 top-36 rotate-[-8deg] border-2 border-bad px-3 py-1 text-[18px] font-semibold uppercase tracking-[0.12em] text-bad sm:right-10 a4:right-10">
          {data.cancelledLabel ?? "Cancelled"}
        </p>
      ) : null}

      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b-[3px] px-5 pt-5 pb-4 sm:px-10 a4:px-10" style={{ borderColor: P.amber }}>
        <div className="flex min-w-0 flex-[2_1_250px] items-center gap-3">
          {data.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.logoUrl} alt="" className="h-[92px] w-[104px] shrink-0 object-contain" />
          ) : (
            <span className="grid size-14 shrink-0 place-items-center text-[18px] font-semibold tracking-[0.04em] text-white" style={{ background: P.char }}>
              {company.initials}
            </span>
          )}
          <div className="min-w-0">
            <p className="text-[18px] font-semibold leading-tight" style={{ color: P.char }}>
              {company.name}
            </p>
            {contact ? (
              <p className="mt-0.5 text-[10px]" style={{ color: P.muted }}>
                {contact}
              </p>
            ) : null}
            {showsCompanyGstin(data) && company.registration ? (
              <p className="text-[10px]" style={{ color: P.muted }}>
                {gstinLine(company.registration)}
              </p>
            ) : null}
          </div>
        </div>
        <div className="ml-auto text-right">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.18em]" style={{ color: P.muted }}>
            {data.title}
          </p>
          <p className="mt-1 text-[16px] font-semibold tabular-nums" style={{ color: P.char }}>
            {data.number ?? "On finalising"}
          </p>
          <p className="mt-0.5 text-[10px]" style={{ color: P.muted }}>
            {W.issued} {fmtDateLong(data.billDate)}
          </p>
          {confirmationLine(data) ? (
            <p data-confirmation-no className="mt-0.5 text-[10.5px] font-semibold" style={{ color: P.char }}>
              Confirmation {confirmationLine(data)}
            </p>
          ) : null}
        </div>
      </header>

      <div className="px-5 pt-5 pb-6 sm:px-10 a4:px-10">
        <section className="grid gap-4 sm:grid-cols-[44fr_56fr] a4:grid-cols-[44fr_56fr]">
          <div>
            <p className={kicker} style={{ color: P.muted }}>
              {bandToLabel(layout)}
            </p>
            {client ? (
              <>
                {team ? <p className="text-[13px] font-semibold">{details.bookingRef}</p> : null}
                <p className={team ? "" : "text-[13px] font-semibold"}>{client.name}</p>
                {client.address ? (
                  <p className="whitespace-pre-line" style={{ color: P.muted }}>
                    {client.address}
                  </p>
                ) : null}
                {showsClientGstin(data) && client.registration ? <p style={{ color: P.muted }}>{gstinLine(client.registration)}</p> : null}
              </>
            ) : (
              <p style={{ color: P.muted }}>The client&rsquo;s name appears here</p>
            )}
            {meta.length ? (
              <div className="mt-1.5">
                {meta.map(([label, value]) => (
                  <p key={label}>
                    <span style={{ color: P.muted }}>{label}: </span>
                    {value}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
          {rows.length || (quote && details.eventName) ? (
            <div className="border-l-2 pl-3.5" style={{ borderColor: P.line }}>
              <p className={kicker} style={{ color: P.muted }}>
                {quote && details.eventName ? `${bandStayHeading(data)} · ${details.eventName}` : bandStayHeading(data)}
              </p>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5">
                {rows.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt style={{ color: P.muted }}>{label}</dt>
                    <dd className="text-right">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
        </section>

        {quote && data.notes ? <p className="mt-4 whitespace-pre-wrap">{data.notes}</p> : null}

        {printsCharges(data) ? itemsTable(W.charges, cols, chargeLines(data), "charges") : null}
        {transportLines(data).length ? itemsTable("Transport", bandTransportColumns(layout), transportLines(data), "transport") : null}


        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          {layout === "gst" ? (
            <table className="w-full max-w-[340px] border-collapse">
              <thead>
                <tr style={{ background: P.sand, color: P.char }}>
                  {["Tax", "Rate", "Taxable (₹)", "GST (₹)"].map((h, i) => (
                    <th key={h} className={`${th} ${i ? "text-right" : "text-left"}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {gstTable(data).map((g) => (
                  <tr key={g.type} className={g.taxable === null ? "font-semibold" : "border-b"} style={{ borderColor: P.line }}>
                    <td className="px-2 py-1">{g.type}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{g.rate}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{g.taxable === null ? "" : plain(g.taxable)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{plain(g.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <span />
          )}
          <dl className="ml-auto w-full max-w-[260px]">
            {totalRows(data).map((r) =>
              r.strong ? (
                <div key={r.label} className="mt-1 flex justify-between gap-3 border-t-2 px-2 pt-1.5 text-[14px] font-semibold" style={{ borderColor: P.char, color: P.char }}>
                  <dt>{bandTotalLabel(layout, r.label)}</dt>
                  <dd className="tabular-nums">{money(r.value)}</dd>
                </div>
              ) : (
                <div key={r.label} className="flex justify-between px-2 py-0.5">
                  <dt style={{ color: P.muted }}>{r.label}</dt>
                  <dd className="tabular-nums">{money(r.value)}</dd>
                </div>
              ),
            )}
          </dl>
        </div>
        <p className="mt-2" style={{ color: P.muted }}>
          {W.inWords}: <span style={{ color: P.ink }}>{amountInWords(Math.max(data.total, 0))}</span>
        </p>

        {schedule.length ? (
          <section>
            <Heading>{W.schedule}</Heading>
            {plan.line ? <p className="mb-1.5">{plan.line}</p> : null}
            <table className="w-full border-collapse">
              <thead>
                <tr style={{ background: P.char, color: P.white }}>
                  <th className={`${th} w-[22%] text-left`}>{W.scheduleCols[0]}</th>
                  <th className={`${th} w-[20%] text-right`}>{W.scheduleCols[1]}</th>
                  <th className={`${th} pl-4 text-left`}>{W.scheduleCols[2]}</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r, i) => (
                  <tr key={i} className="border-b align-top" style={{ borderColor: P.line }}>
                    <td className="px-2 py-1.5 font-semibold">{bandInstalment(r.label)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{r.amount > 0 ? plain(r.amount) : "-"}</td>
                    <td className={`px-2 py-1.5 pl-4 ${r.state === "overdue" ? "font-semibold text-bad" : ""}`}>
                      {r.state === "received" ? "✓ " : ""}
                      {planWords(r)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}

        {/* A booking confirmation: the payments received up to this one, and what is left. */}
        {received ? (
          <section data-payments-received>
            <Heading>{W.received}</Heading>
            <table className="w-full border-collapse tabular-nums">
              <thead>
                <tr style={{ background: P.char, color: P.white }}>
                  <th className={`${th} w-8 text-left`}>#</th>
                  <th className={`${th} text-left`}>Date</th>
                  <th className={`${th} text-left`}>Paid by</th>
                  <th className={`${th} w-[20%] text-right`}>Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                {received.rows.map((r) => (
                  <tr key={r.no} className="border-b align-top" style={{ borderColor: P.line }}>
                    <td className="px-2 py-1.5">{r.no}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{r.date}</td>
                    <td className="px-2 py-1.5">{r.by || "-"}</td>
                    <td className="px-2 py-1.5 text-right">{plain(r.amount)}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={3} className="px-2 py-1 text-right">Total received</td>
                  <td data-total-received className="px-2 py-1 text-right font-semibold">{plain(received.received)}</td>
                </tr>
                <tr className="border-t-[1.5px]" style={{ borderColor: P.char }}>
                  <td colSpan={3} className="px-2 py-1.5 text-right font-semibold">{received.balanceLabel}</td>
                  <td data-balance-due className="px-2 py-1.5 text-right text-[12px] font-semibold">{inr(received.balance)}</td>
                </tr>
              </tbody>
            </table>
          </section>
        ) : null}

        {notes ? (
          <section data-fixed-notes>
            <Heading>{W.notesHeading}</Heading>
            {notes.points.length > 1 ? (
              <ol className="list-decimal pl-4">
                {notes.points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ol>
            ) : (
              <p>{notes.points[0]}</p>
            )}
          </section>
        ) : null}
        {company.terms ? (
          <p className="mt-1.5 whitespace-pre-line" style={{ color: P.muted }}>
            {company.terms}
          </p>
        ) : null}

        <div className="mt-4 flex items-end justify-between gap-4">
          <div className="min-w-0 flex-1">
            {quote ? (
              <>
                {confirmed && notes?.closing ? <p className="mb-2.5">{notes.closing}</p> : null}
                {bandSignOff(data).map((line, i) => (
                  <p key={i} className={i === 1 ? "font-semibold" : undefined} style={i === 2 ? { color: P.muted } : undefined}>
                    {line}
                  </p>
                ))}
              </>
            ) : (
              <>
                {notes?.closing ? <p className="mb-2.5">{notes.closing}</p> : null}
                {(proforma && data.notes) || company.bankDetails ? (
                  <div className="px-3 py-2" style={{ background: P.sand }}>
                    {proforma && data.notes ? <p className="mb-1.5 whitespace-pre-wrap font-semibold">{data.notes}</p> : null}
                    {company.bankDetails ? <p className="whitespace-pre-line">{company.bankDetails}</p> : null}
                  </div>
                ) : null}
                {!rateFirst(layout) && data.notes ? (
                  <p className="mt-2 whitespace-pre-wrap" style={{ color: P.muted }}>
                    {data.notes}
                  </p>
                ) : null}
              </>
            )}
          </div>
          {data.stampUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.stampUrl} alt="" className={`${quote ? "size-20" : "size-24"} shrink-0 object-contain`} />
          ) : quote ? null : (
            <p className="w-24 shrink-0 text-center" style={{ color: P.muted }}>
              For {company.name}
            </p>
          )}
        </div>

        <p className="mt-6 border-t pt-2 text-[9px]" style={{ borderColor: P.line, color: P.muted }}>
          {W.footer}
        </p>
      </div>
    </article>
  );
}

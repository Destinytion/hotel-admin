"use client";

import { useMemo, useState } from "react";
import Link from "@/components/link";
import { CompanyChip, EmptyState, Input, PageHeader, StatusBadge, cx } from "@/components/ui";
import { billState } from "@/lib/bill-state";
import { fmtDate, fmtDateLong, inr } from "@/lib/format";
import { DownloadSimple, MagnifyingGlass } from "@phosphor-icons/react";

export type BillRow = {
  id: string;
  number: string | null;
  status: "draft" | "final" | "cancelled";
  isSale: boolean;
  /** A quotation or proforma replaced by a revised one. */
  revised: boolean;
  /** A quotation or proforma an invoice has been made from. */
  converted: boolean;
  /** A quotation or proforma with money received on it. */
  confirmed: boolean;
  billDate: string;
  total: number;
  paid: number;
  /** Money taken on a quotation or proforma itself. */
  received: number;
  title: string;
  /** Which of the four formats: gst, non-gst, proforma or quotation. */
  layout: string;
  clientId: string;
  client: string;
  /** The team this is for: one client, say a college, can send several. */
  team: string;
  /** A quotation's event name. */
  event: string;
  company: string;
  initials: string;
  color: string;
  /** Who started this bill. */
  madeBy: string;
};

const FILTERS = ["all", "draft", "final", "cancelled"] as const;
const FILTER_LABEL = { all: "All", draft: "Drafts", final: "Finalised", cancelled: "Cancelled or declined" };

const hrefFor = (row: BillRow) =>
  row.status === "draft" ? `/bill-generator?bill=${row.id}` : `/bills/${row.id}`;

const newBillLink =
  "inline-flex h-11 items-center rounded-md bg-ink px-3 text-body font-medium text-on-ink transition-colors duration-150 hover:bg-ink-hover md:h-9";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-11" → "November 2026" */
const monthLabel = (ym: string) => `${MONTH_NAMES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** Lower case, with anything that is not a letter or digit as a space: "DHE/N/26-27/0042" becomes "dhe n 26 27 0042". */
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** What a bill is still owed, counting a confirmed booking (money taken on its quotation) too. */
const stillDue = (r: BillRow) => {
  if (r.status !== "final") return 0;
  if (r.isSale) return Math.max(r.total - r.paid, 0);
  return r.confirmed && !r.converted ? Math.max(r.total - r.received, 0) : 0;
};

type TeamGroup = { name: string; rows: BillRow[] };
type CollegeGroup = { id: string; name: string; teams: TeamGroup[]; named: number; count: number; billed: number; due: number };

/** The bills found, client by client, and within a client team by team. */
function byCollege(rows: BillRow[]): CollegeGroup[] {
  const colleges = new Map<string, { name: string; teams: Map<string, TeamGroup> }>();
  for (const r of rows) {
    let college = colleges.get(r.clientId);
    if (!college) colleges.set(r.clientId, (college = { name: r.client, teams: new Map() }));
    // A quotation made before teams were typed is filed under its event.
    const name = r.team || r.event;
    const key = words(name);
    let team = college.teams.get(key);
    if (!team) college.teams.set(key, (team = { name, rows: [] }));
    team.rows.push(r);
  }
  return [...colleges].map(([id, c]) => {
    const teams = [...c.teams.values()];
    const all = teams.flatMap((t) => t.rows);
    return {
      id,
      name: c.name,
      teams,
      named: teams.filter((t) => t.name).length,
      count: all.length,
      billed: all.filter((r) => r.isSale && r.status === "final").reduce((sum, r) => sum + r.total, 0),
      due: all.reduce((sum, r) => sum + stillDue(r), 0),
    };
  });
}

/*
  Phone. Each row says what the document is in words ("Invoice 0007"), the
  rows sit under date headings, and the chips are what people look for: live
  bills, drafts, money to collect, paid, and the closed ones (declined,
  revised, converted, cancelled) kept out of the way.
*/
const PHONE_FILTERS = ["all", "drafts", "collect", "paid", "closed"] as const;
type PhoneFilter = (typeof PHONE_FILTERS)[number];
const PHONE_LABEL: Record<PhoneFilter, string> = { all: "All", drafts: "Drafts", collect: "To collect", paid: "Paid", closed: "Closed" };
const closed = (r: BillRow) => r.status === "cancelled" || (r.status === "final" && !r.isSale && r.converted);
const PHONE_TEST: Record<PhoneFilter, (r: BillRow) => boolean> = {
  all: (r) => !closed(r),
  drafts: (r) => r.status === "draft",
  collect: (r) => stillDue(r) > 0.004,
  paid: (r) => r.status === "final" && r.isSale && r.paid >= r.total,
  closed,
};

/*
  "GST bill 0005", "Non-GST bill 0005", "Booking 0012", "Quotation draft". The
  two bills are named apart: each has its own numbers, so both can be 0005.
*/
function shortName(r: BillRow) {
  const kind =
    r.layout === "quotation"
      ? r.confirmed && r.status === "final"
        ? "Booking"
        : "Quotation"
      : r.layout === "proforma"
        ? "Proforma"
        : r.layout === "gst"
          ? "GST bill"
          : "Non-GST bill";
  const tail = r.number?.split("/").pop();
  return tail ? `${kind} ${tail}` : `${kind} draft`;
}

/** The heading a bill's date falls under: Today, This week, Earlier in December, November, November 2025. */
function dateHeading(date: string, today: string) {
  const days = Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days < 7) return "This week";
  const month = MONTH_NAMES[Number(date.slice(5, 7)) - 1];
  if (date.slice(0, 7) === today.slice(0, 7)) return `Earlier in ${month}`;
  return date.slice(0, 4) === today.slice(0, 4) ? month : `${month} ${date.slice(0, 4)}`;
}

/** "10,000 received" on a bill part paid, or on a booking with an advance on it. */
const receivedNote = (r: BillRow) => {
  if (r.status !== "final") return "";
  const got = r.isSale ? (r.paid < r.total ? r.paid : 0) : r.converted ? 0 : r.received;
  return got > 0 ? `${inr(got)} received` : "";
};

function DownloadPdf({ row }: { row: BillRow }) {
  // The PDF in one click, without opening the bill. Drafts have no number yet.
  if (row.status === "draft") return null;
  return (
    <a
      href={`/api/bills/${row.id}?as=pdf`}
      download
      aria-label={`Download ${row.number ?? "bill"} as PDF`}
      title="Download PDF"
      className="inline-flex size-8 items-center justify-center rounded-md text-fg-2 transition-colors duration-150 hover:bg-line hover:text-fg"
    >
      <DownloadSimple size={16} />
    </a>
  );
}

/** What a search finds: each client once, its teams under it, each team's documents beside its name. */
function FoundByCollege({ rows }: { rows: BillRow[] }) {
  return (
    <div data-found>
      {byCollege(rows).map((c) => (
        <section key={c.id} data-college aria-label={c.name}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-y border-line bg-canvas px-4 py-2 md:px-6">
            <h2 className="text-body font-semibold text-fg">{c.name}</h2>
            <p className="text-ui text-fg-3 tabular-nums">
              {[
                c.named ? (c.named === 1 ? "1 team" : `${c.named} teams`) : c.count === 1 ? "1 bill" : `${c.count} bills`,
                c.billed > 0 ? `Billed ${inr(c.billed)}` : "",
                c.due > 0.004 ? `To collect ${inr(c.due)}` : c.billed > 0 ? "Nothing to collect" : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          {c.teams.map((t) => (
            <div key={t.name} data-team className="border-b border-line md:grid md:grid-cols-[13rem_minmax(0,1fr)]">
              <div className="px-4 pt-3 md:px-6 md:pb-2 md:pt-3.5">
                <p className={cx("text-body font-medium", t.name ? "text-fg" : "text-fg-3")}>{t.name || "No team name"}</p>
              </div>
              <ul className="md:py-1">
                {t.rows.map((r) => {
                  const state = billState(r);
                  const note = receivedNote(r);
                  return (
                    <li key={r.id} className="flex items-center gap-3 px-4 py-2 transition-colors duration-150 hover:bg-sunken md:h-10 md:py-0 md:pl-0 md:pr-6">
                      <div className="min-w-0 flex-1 md:flex md:items-center md:gap-3">
                        <Link href={hrefFor(r)} className="flex items-center gap-2 text-body font-medium text-fg hover:underline md:w-56 md:shrink-0">
                          <CompanyChip initials={r.initials} color={r.color} />
                          <span className="truncate tabular-nums">{r.number ?? "Draft"}</span>
                        </Link>
                        <p className="truncate text-ui text-fg-3 md:w-40 md:shrink-0 md:text-body md:text-fg-2">{r.title}</p>
                        <p className="hidden truncate text-body text-fg-2 tabular-nums md:block md:w-36 md:shrink-0">{fmtDateLong(r.billDate)}</p>
                        <p className="hidden min-w-0 flex-1 truncate text-ui text-fg-3 tabular-nums md:block">{note}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5 md:flex-row md:items-center md:gap-3">
                        <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
                        <p className={cx("text-body font-medium tabular-nums md:w-28 md:text-right", r.status === "cancelled" ? "text-fg-3 line-through" : "text-fg")}>
                          {inr(r.total)}
                        </p>
                        {note ? <p className="text-ui text-fg-3 tabular-nums md:hidden">{note}</p> : null}
                      </div>
                      <div className="hidden w-8 shrink-0 md:block">
                        <DownloadPdf row={r} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function BillsClient({ rows, today }: { rows: BillRow[]; today: string }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  // Phone: its own chips, and a company chip once there is more than one company.
  const [phoneFilter, setPhoneFilter] = useState<PhoneFilter>("all");
  const [phoneCompany, setPhoneCompany] = useState("");
  const [month, setMonth] = useState("");
  const [query, setQuery] = useState("");
  // The months that have bills, newest first.
  const months = [...new Set(rows.map((r) => r.billDate.slice(0, 7)))].sort().reverse();
  const inView = rows.filter((r) => (filter === "all" || r.status === filter) && (!month || r.billDate.startsWith(month)));
  // What a search looks through: the number, the client, the team and the event.
  const searchable = useMemo(() => new Map(rows.map((r) => [r.id, ` ${words([r.number ?? "", r.client, r.team, r.event].join(" "))} `])), [rows]);
  const asked = words(query);
  // Every word typed has to be there; "0042" finds DHE/N/26-27/0042, and so does the whole number.
  const visible = asked ? inView.filter((r) => asked.split(" ").every((w) => searchable.get(r.id)?.includes(w))) : inView;
  // Drafts have no number yet, so they never go in a download. The ZIP is the whole month, whatever is searched.
  const downloadable = inView.filter((r) => r.status !== "draft").length;
  // Phone: the companies these bills are from; with two or more, each row is tagged and there are company chips.
  const companies = [...new Map(rows.map((r) => [r.company, { name: r.company, initials: r.initials, color: r.color }])).values()];
  const twoCompanies = companies.length > 1;
  const phoneRows = (asked ? rows.filter((r) => asked.split(" ").every((w) => searchable.get(r.id)?.includes(w))) : rows)
    .filter(PHONE_TEST[phoneFilter])
    .filter((r) => !phoneCompany || r.company === phoneCompany);
  const phoneGroups: { heading: string; rows: BillRow[] }[] = [];
  for (const r of phoneRows) {
    const heading = dateHeading(r.billDate, today);
    const last = phoneGroups[phoneGroups.length - 1];
    if (last && last.heading === heading) last.rows.push(r);
    else phoneGroups.push({ heading, rows: [r] });
  }
  const chip = (on: boolean) =>
    cx(
      "inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-body font-medium",
      on ? "border-ink bg-ink text-on-ink" : "border-line bg-surface text-fg-2",
    );
  const downloadHref =
    month && filter !== "draft"
      ? `/api/bills/month?month=${month}${filter === "final" || filter === "cancelled" ? `&status=${filter}` : ""}`
      : null;

  return (
    <>
      <PageHeader
        title="Bills"
        description={rows.length === 1 ? "1 bill" : `${rows.length} bills`}
        actions={
          // On a phone the + in the bottom bar does this.
          <Link href="/bill-generator" className={cx(newBillLink, "max-md:hidden")}>
            New bill
          </Link>
        }
      />

      {rows.length === 0 ? (
        <EmptyState
          title="No bills yet"
          action={
            <Link href="/bill-generator" className={newBillLink}>
              New bill
            </Link>
          }
        >
          Drafts, finalised bills and quotations from all your companies are listed here.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-6">
            <div className="relative w-full sm:w-72">
              <MagnifyingGlass size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-3" />
              <Input
                type="search"
                data-bill-search
                aria-label="Search bills"
                placeholder="Bill number, client or team"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-8"
              />
            </div>
            {/* On a phone the status and the month are one row of chips that slides sideways. */}
            {/* Phone: its own chips. */}
            <div data-phone-chips className="-mx-4 flex w-screen gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:hidden">
              {PHONE_FILTERS.map((f) => (
                <button key={f} type="button" aria-pressed={phoneFilter === f} onClick={() => setPhoneFilter(f)} className={chip(phoneFilter === f)}>
                  {PHONE_LABEL[f]}
                </button>
              ))}
            </div>
            {twoCompanies ? (
              <div data-company-chips className="-mx-4 -mt-1 flex w-screen gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:hidden">
                <button type="button" aria-pressed={!phoneCompany} onClick={() => setPhoneCompany("")} className={cx(chip(!phoneCompany), "h-9 text-ui")}>
                  All companies
                </button>
                {companies.map((c) => (
                  <button key={c.name} type="button" aria-pressed={phoneCompany === c.name} onClick={() => setPhoneCompany(c.name)} className={cx(chip(phoneCompany === c.name), "h-9 text-ui")}>
                    <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: c.color }} />
                    {c.name}
                  </button>
                ))}
              </div>
            ) : null}
            <div data-filter-chips className="contents max-md:hidden">
            {/* Month: shows that month's bills, and lets them all be downloaded at once. */}
            <label className="relative flex items-center gap-2 text-ui text-fg-2 max-md:order-last max-md:shrink-0">
              <span className="sr-only">Month</span>
              <select
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="h-11 rounded-md border border-line bg-surface px-2.5 text-body text-fg max-md:h-10 max-md:rounded-full max-md:px-3.5 md:h-9"
              >
                <option value="">All months</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </label>
            <div role="group" aria-label="Status" className="inline-flex rounded-md border border-line p-0.5 max-md:shrink-0 max-md:gap-2 max-md:border-0 max-md:p-0">
              {FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={cx(
                    "h-10 rounded-md px-2.5 text-ui font-medium whitespace-nowrap transition-colors duration-150 max-md:min-w-12 max-md:rounded-full max-md:border max-md:px-3.5 max-md:text-body md:h-8",
                    filter === f ? "bg-sunken text-fg max-md:border-ink max-md:bg-ink max-md:text-on-ink" : "text-fg-3 hover:text-fg max-md:border-line max-md:bg-surface max-md:text-fg-2",
                  )}
                >
                  {FILTER_LABEL[f]}
                </button>
              ))}
            </div>
            </div>
            {downloadHref && downloadable > 0 ? (
              <a
                href={downloadHref}
                download
                data-download-month
                className="inline-flex h-11 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-body font-medium text-fg transition-colors duration-150 hover:bg-sunken md:ml-auto md:h-9"
              >
                <DownloadSimple size={16} />
                Download {downloadable} as ZIP
              </a>
            ) : (
              <p className="text-ui text-fg-3 max-md:hidden md:ml-auto">
                {month ? (filter === "draft" ? "Drafts are not downloaded: they have no number yet." : "") : "Pick a month to download all its bills as a ZIP."}
              </p>
            )}
          </div>

          {visible.length === 0 ? (
            asked ? (
              <EmptyState title={`Nothing found for "${query.trim()}"`}>
                Try the bill number, the client&apos;s name or the team&apos;s name.
                {month || filter !== "all" ? " The month and status above also narrow the search." : ""}
              </EmptyState>
            ) : (
              <EmptyState title={month ? `Nothing like this in ${monthLabel(month)}` : "Nothing with this status"}>
                Pick another month or status above.
              </EmptyState>
            )
          ) : asked ? (
            <FoundByCollege rows={visible} />
          ) : (
            <>
              <table className="hidden w-full border-collapse md:table">
                <thead>
                  <tr className="border-y border-line bg-canvas text-left text-ui text-fg-3">
                    <th className="px-6 py-2 font-medium">Number</th>
                    <th className="px-3 py-2 font-medium">Client</th>
                    <th className="px-3 py-2 font-medium">Format</th>
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Made by</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 text-right font-medium">Total</th>
                    <th className="w-14 px-6 py-2">
                      <span className="sr-only">Download</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => {
                    const state = billState(r);
                    return (
                      <tr key={r.id} className="h-10 border-b border-line text-body transition-colors duration-150 hover:bg-sunken">
                        <td className="px-6">
                          <Link href={hrefFor(r)} className="flex items-center gap-2 font-medium text-fg hover:underline">
                            <CompanyChip initials={r.initials} color={r.color} />
                            <span className="tabular-nums">{r.number ?? "Draft"}</span>
                          </Link>
                        </td>
                        <td className="px-3 text-fg-2">
                          {r.client}
                          {r.team ? <span className="text-fg-3"> · {r.team}</span> : null}
                        </td>
                        <td className="px-3 text-fg-2">{r.title}</td>
                        <td className="px-3 text-fg-2 tabular-nums">{fmtDateLong(r.billDate)}</td>
                        <td className="px-3 text-fg-2">{r.madeBy}</td>
                        <td className="px-3">
                          <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
                        </td>
                        <td className={cx("px-3 text-right font-medium tabular-nums", r.status === "cancelled" ? "text-fg-3 line-through" : "text-fg")}>
                          {inr(r.total)}
                        </td>
                        <td className="px-6 text-right">
                          <DownloadPdf row={r} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Phone: under date headings, each row saying what it is. */}
              <div data-phone-bills className="pb-4 md:hidden">
                {phoneGroups.length === 0 ? (
                  <p className="px-4 py-8 text-center text-body text-fg-2">Nothing here.</p>
                ) : (
                  phoneGroups.map((g) => (
                    <section key={g.heading} className="px-3 pt-3">
                      <h2 className="mb-1.5 px-1 text-ui font-semibold uppercase tracking-[0.06em] text-fg-3">{g.heading}</h2>
                      <ul className="divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-surface">
                        {g.rows.map((r) => {
                          const state = billState(r);
                          return (
                            <li key={r.id}>
                              <Link href={hrefFor(r)} className="flex items-center gap-3 px-3.5 py-3 active:bg-sunken">
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[15px] font-semibold text-fg">
                                    {r.client}
                                    {r.team ? <span className="font-normal text-fg-3"> · {r.team}</span> : null}
                                  </p>
                                  <p className="flex min-w-0 items-center gap-1.5 text-body text-fg-2">
                                    <span className="truncate">
                                      {shortName(r)} · {fmtDate(r.billDate)}
                                    </span>
                                    {twoCompanies ? (
                                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sunken px-1.5 text-[11.5px] font-semibold tracking-[0.03em] text-fg-2">
                                        <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: r.color }} />
                                        {r.initials}
                                      </span>
                                    ) : null}
                                  </p>
                                </div>
                                <div className="flex shrink-0 flex-col items-end gap-1">
                                  <p className={cx("text-[15px] font-semibold tabular-nums", r.status === "cancelled" ? "text-fg-3 line-through" : "text-fg")}>{inr(r.total)}</p>
                                  <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
                                </div>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))
                )}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

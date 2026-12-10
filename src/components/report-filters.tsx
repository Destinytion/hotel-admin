"use client";

import { DateInput } from "@/components/date-input";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CaretDown } from "@phosphor-icons/react";
import { Button, Select, cx } from "@/components/ui";
import { fmtDate, shortCompanyName } from "@/lib/format";
import { PRESETS, type Range } from "@/lib/ranges";

type Filters = { path: string; range: Range; companies: { id: string; name: string }[]; companyId: string };

/** Moves to the same list with other dates or another company; both live in the address. */
function useFilterNav({ path, range, companyId }: Filters) {
  const router = useRouter();
  const go = (next: { range?: string; from?: string; to?: string; company?: string }) => {
    const params = new URLSearchParams();
    if (next.from && next.to) {
      params.set("from", next.from);
      params.set("to", next.to);
    } else {
      params.set("range", next.range ?? range.key);
    }
    const company = next.company ?? companyId;
    if (company) params.set("company", company);
    router.push(`${path}?${params}`);
  };
  // Keeps the current dates when only the company changes.
  const current = range.key === "custom" ? { from: range.from, to: range.to } : { range: range.key };
  return { go, current };
}

/*
  The date range and company a report or list covers. Both live in the address,
  so a report can be bookmarked or sent to someone and opens the same way.
  Wide screens get labelled boxes; a phone gets one row of small pills
  (PhoneFilters), unless the screen puts that row in itself (phone={false}).
*/
export function ReportFilters({ phone = true, ...filters }: Filters & { phone?: boolean }) {
  const { range, companies, companyId } = filters;
  const { go, current } = useFilterNav(filters);
  const [custom, setCustom] = useState(range.key === "custom");
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);

  return (
    <>
      {phone ? (
        <div className="px-4 py-3 md:hidden">
          <PhoneFilters {...filters} />
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-3 px-4 py-3 max-md:hidden md:px-6">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rf-range" className="text-ui font-medium text-fg-2">
            Dates
          </label>
          <Select
            id="rf-range"
            value={custom ? "custom" : range.key}
            onChange={(e) => {
              if (e.target.value === "custom") return setCustom(true);
              setCustom(false);
              go({ range: e.target.value });
            }}
            className="sm:w-56"
          >
            {PRESETS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
            <option value="custom">Pick dates</option>
          </Select>
        </div>

        {custom ? (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (from && to) go({ from, to });
            }}
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor="rf-from" className="text-ui font-medium text-fg-2">
                From
              </label>
              <DateInput id="rf-from" clearLabel="Clear start date" value={from} onValueChange={(value) => setFrom(value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="rf-to" className="text-ui font-medium text-fg-2">
                To
              </label>
              <DateInput id="rf-to" clearLabel="Clear end date" value={to} onValueChange={(value) => setTo(value)} />
            </div>
            <Button type="submit" disabled={!from || !to}>
              Show
            </Button>
          </form>
        ) : null}

        {companies.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="rf-company" className="text-ui font-medium text-fg-2">
              Company
            </label>
            <Select id="rf-company" value={companyId} onChange={(e) => go({ ...current, company: e.target.value })} className="sm:w-64">
              <option value="">All companies</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>
    </>
  );
}

/**
 * A filter as a small pill showing what is picked; a tap opens the phone's own
 * list to pick from. `set` outlines it when it narrows the list.
 */
export function PillSelect({
  name,
  label,
  value,
  options,
  onChange,
  set = false,
}: {
  name: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  set?: boolean;
}) {
  return (
    <label
      className={cx(
        "relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full border bg-surface pr-2.5 pl-3 text-ui font-medium has-[select:focus-visible]:outline-2 has-[select:focus-visible]:outline-accent",
        set ? "border-ink text-fg" : "border-line-strong text-fg-2",
      )}
    >
      <span className="max-w-44 truncate">{label}</span>
      <CaretDown size={12} weight="bold" aria-hidden className="shrink-0 text-fg-3" />
      <select aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer appearance-none opacity-0">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/*
  Phone: the dates and the company as pills in one row that slides sideways,
  followed by the screen's own filters (children). Picking "Pick dates" shows
  the two dates under the row.
*/
export function PhoneFilters({ children, ...filters }: Filters & { children?: ReactNode }) {
  const { range, companies, companyId } = filters;
  const { go, current } = useFilterNav(filters);
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const company = companies.find((c) => c.id === companyId);

  return (
    <div data-phone-filters>
      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
        <PillSelect
          name="Dates"
          label={range.key === "custom" ? `${fmtDate(range.from)} – ${fmtDate(range.to)}` : range.label}
          value={custom ? "custom" : range.key}
          set
          options={[...PRESETS.map((p) => ({ value: p.key, label: p.label })), { value: "custom", label: "Pick dates" }]}
          onChange={(value) => {
            if (value === "custom") return setCustom(true);
            setCustom(false);
            go({ range: value });
          }}
        />
        {companies.length > 1 ? (
          <PillSelect
            name="Company"
            label={company ? shortCompanyName(company.name) : "All companies"}
            value={companyId}
            set={Boolean(company)}
            options={[{ value: "", label: "All companies" }, ...companies.map((c) => ({ value: c.id, label: c.name }))]}
            onChange={(value) => go({ ...current, company: value })}
          />
        ) : null}
        {children}
      </div>
      {custom || range.key === "custom" ? (
        <form
          className="mt-2 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (from && to) go({ from, to });
          }}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor="pf-from" className="text-ui font-medium text-fg-2">
              From
            </label>
            <DateInput id="pf-from" clearLabel="Clear start date" value={from} onValueChange={(value) => setFrom(value)} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor="pf-to" className="text-ui font-medium text-fg-2">
              To
            </label>
            <DateInput id="pf-to" clearLabel="Clear end date" value={to} onValueChange={(value) => setTo(value)} />
          </div>
          <Button type="submit" disabled={!from || !to}>
            Show
          </Button>
        </form>
      ) : null}
    </div>
  );
}

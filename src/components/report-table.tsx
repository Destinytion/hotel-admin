"use client";

import type { ReactNode } from "react";
import { CaretDown, DownloadSimple } from "@phosphor-icons/react";
import { Button, cx } from "@/components/ui";
import { downloadCsv, toCsv, type CsvValue } from "@/lib/csv";
import { inr } from "@/lib/format";

export type Column<T> = {
  label: string;
  /** The raw value: shown on screen and written to the download. */
  value: (row: T) => CsvValue;
  /** Money and counts line up on the right. */
  kind?: "text" | "money" | "count" | "percent";
  /** What to show on screen instead of the raw value, such as a link. */
  display?: (row: T) => ReactNode;
  /** The figure for the totals row. Leave out for no total in this column. */
  total?: CsvValue;
};

function show(value: CsvValue, kind: Column<unknown>["kind"]) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value !== "number") return value;
  if (kind === "money") return inr(value);
  if (kind === "percent") return `${Math.round(value)}%`;
  return value.toLocaleString("en-IN");
}

/** A report table with a totals row and a Download for Excel button. */
export function ReportTable<T>({
  id,
  title,
  note,
  rows,
  columns,
  rowKey,
  filename,
  empty,
  card,
  cardLine,
  phone,
}: {
  /** On a phone, this instead of the table's own lines and header; the Excel download goes under it. */
  phone?: ReactNode;
  /**
   * On a phone a wide table runs off the screen, so each row is shown as a
   * card there: its first column as the name, the others as "label, value"
   * lines. Give this to lay the card out another way.
   */
  card?: (row: T) => ReactNode;
  /** On a phone each row is one short line that opens on a tap. Give this to say what that line reads. */
  cardLine?: (row: T) => { title: ReactNode; sub?: ReactNode; right: ReactNode };
  id: string;
  title: string;
  note?: ReactNode;
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  filename: string;
  empty: string;
}) {
  const hasTotals = columns.some((c) => c.total !== undefined);
  const right = (c: Column<T>) => c.kind && c.kind !== "text";

  function download() {
    const body = rows.map((r) => columns.map((c) => c.value(r)));
    if (hasTotals) body.push(columns.map((c, i) => (i === 0 ? "Total" : (c.total ?? ""))));
    downloadCsv(filename, toCsv(columns.map((c) => c.label), body));
  }

  return (
    <section data-report={id} className={cx("min-w-0 rounded-lg border border-line", phone !== undefined && "max-md:border-0")}>
      <div className={cx("flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5", phone !== undefined && "max-md:hidden")}>
        <div className="min-w-0 flex-1">
          <h2 className="text-body font-semibold text-fg">{title}</h2>
          {note ? <p className="text-ui text-fg-3">{note}</p> : null}
        </div>
        <Button variant="ghost" onClick={download} disabled={rows.length === 0} aria-label={`Download ${title} for Excel`}>
          <DownloadSimple size={16} />
          Excel
        </Button>
      </div>

      {phone !== undefined ? (
        <div data-phone-report className="md:hidden">
          {phone}
          {rows.length ? (
            <button type="button" onClick={download} className="mx-auto mt-3 flex h-11 items-center gap-1.5 px-3 text-body text-fg-2 active:text-fg">
              <DownloadSimple size={16} />
              Download for Excel
            </button>
          ) : null}
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p className={cx("px-4 py-4 text-body text-fg-2", phone !== undefined && "max-md:hidden")}>{empty}</p>
      ) : (
        <>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-body">
            <thead>
              <tr className="bg-canvas text-left text-ui text-fg-3">
                {columns.map((c) => (
                  <th
                    key={c.label}
                    className={cx("whitespace-nowrap px-4 py-2 font-medium", right(c) && "text-right")}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={rowKey(row)} className="border-t border-line">
                  {columns.map((c, i) => (
                    <td
                      key={c.label}
                      className={cx(
                        "px-4 py-2",
                        right(c) ? "whitespace-nowrap text-right tabular-nums" : "",
                        i === 0 ? "font-medium text-fg" : "text-fg-2",
                      )}
                    >
                      {c.display ? c.display(row) : show(c.value(row), c.kind)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {hasTotals ? (
              <tfoot>
                <tr className="border-t border-line-strong bg-canvas font-semibold text-fg">
                  {columns.map((c, i) => (
                    <td
                      key={c.label}
                      className={cx("px-4 py-2", right(c) && "whitespace-nowrap text-right tabular-nums")}
                    >
                      {i === 0 ? "Total" : show(c.total, c.kind)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
        <div className={cx("md:hidden", phone !== undefined && "hidden")} data-cards>
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={rowKey(row)}>
                {/*
                  One short line for each row: its name and the figure the table is about.
                  Tapping it opens the rest. A table's own card, if it has one, is what opens.
                */}
                <details className="group">
                  <summary className="flex min-h-13 cursor-pointer list-none items-center gap-3 px-4 py-2.5 active:bg-sunken [&::-webkit-details-marker]:hidden">
                    {(() => {
                      const line = cardLine?.(row);
                      const last = columns[columns.length - 1];
                      return (
                        <>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[15px] font-medium text-fg [overflow-wrap:anywhere]">
                              {line ? line.title : columns[0].display ? columns[0].display(row) : show(columns[0].value(row), columns[0].kind)}
                            </span>
                            {line?.sub ? <span className="block text-ui text-fg-3">{line.sub}</span> : null}
                          </span>
                          <span className="shrink-0 text-[15px] font-semibold text-fg tabular-nums">
                            {line ? line.right : last.display ? last.display(row) : show(last.value(row), last.kind)}
                          </span>
                        </>
                      );
                    })()}
                    <CaretDown size={14} weight="bold" aria-hidden className="shrink-0 text-fg-3 transition-transform duration-150 group-open:rotate-180" />
                  </summary>
                  <div className="px-4 pb-3">
                {card ? (
                  card(row)
                ) : (
                    <dl className="space-y-0.5 text-ui">
                      {columns.slice(1).map((c, i, rest) => {
                        const value = c.value(row);
                        // Empty and zero figures are left out, except the last one, which is the figure the table is about.
                        if (i < rest.length - 1 && (value === null || value === undefined || value === "" || value === 0)) return null;
                        return (
                          <div key={c.label} className="flex items-baseline justify-between gap-4">
                            <dt className="text-fg-3">{c.label}</dt>
                            <dd className={cx("text-right text-fg", right(c) && "tabular-nums", i === rest.length - 1 && "font-medium")}>
                              {c.display ? c.display(row) : show(value, c.kind)}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
          {hasTotals ? (
            <dl className="space-y-0.5 border-t border-line-strong bg-canvas px-4 py-2 text-ui">
              <dt className="text-body font-semibold text-fg">Total</dt>
              {columns
                .filter((c) => c.total !== undefined && c.total !== "")
                .map((c) => (
                  <div key={c.label} className="flex items-baseline justify-between gap-4">
                    <dt className="text-fg-3">{c.label}</dt>
                    <dd className="text-right font-medium text-fg tabular-nums">{show(c.total, c.kind)}</dd>
                  </div>
                ))}
            </dl>
          ) : null}
        </div>
        </>
      )}
    </section>
  );
}

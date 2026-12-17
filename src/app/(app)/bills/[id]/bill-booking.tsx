"use client";

import { billFileName, type BillFileInfo } from "@/lib/bill-filename";
import { useState } from "react";
import { DownloadSimple, FileDoc, Plus, Trash } from "@phosphor-icons/react";
import { DateInput } from "@/components/date-input";
import { SidePanel } from "@/components/side-panel";
import { ShareFile, confirmationMessage } from "@/components/share";
import { Button, ErrorText, Field, Input, cx } from "@/components/ui";
import { instalmentName, planWords, type PlanRow, type ScheduleRow } from "@/lib/bill-document";
import { fmtDate, inr, round2 } from "@/lib/format";
import { savePaymentPlan } from "../actions";

const heading =
  "mt-6 flex items-baseline justify-between text-ui font-medium text-fg-3 max-md:mb-1.5 max-md:px-1 max-md:text-[12px] max-md:font-semibold max-md:tracking-[0.06em] max-md:uppercase";
const small =
  "inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface text-body font-medium text-fg hover:bg-sunken md:h-9";

export type Confirmation = {
  paymentId: string;
  /** 1 for the first payment, 2 for the second... */
  no: number;
  paidOn: string;
  amount: number;
  mode: string;
  /** Received up to and including this payment. */
  received: number;
  balance: number;
};

/*
  A booking confirmation for every payment on the quotation, newest first:
  each one the quotation with the payments up to it and the balance then, to
  download or send. An earlier one reads the same after later payments.
*/
export function BookingConfirmations({
  billId,
  items,
  file,
  total,
  share,
}: {
  billId: string;
  items: Confirmation[];
  file: BillFileInfo;
  total: number;
  share: { phone: string; greeting: string; company: string; number: string };
}) {
  if (!items.length) return null;
  return (
    <section data-confirmations>
      <h2 className={heading}>
        Confirmations
        <span className="font-medium tracking-normal tabular-nums">{items.length}</span>
      </h2>
      <ul className="mt-1 divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-surface">
        {items.map((c) => {
          const pdf = `/api/bills/${billId}?as=pdf&payment=${c.paymentId}`;
          return (
            <li key={c.paymentId} data-confirmation={c.no} className="p-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[15px] font-semibold text-fg md:text-body">Confirmation {c.no}</p>
                <p className="text-[15px] font-semibold text-fg tabular-nums md:text-body">{inr(c.amount)}</p>
              </div>
              <p className="text-ui text-fg-2 tabular-nums">
                {[fmtDate(c.paidOn), c.mode].filter(Boolean).join(" · ")} ·{" "}
                {c.balance > 0.004 ? (
                  <>
                    balance <span className="font-semibold text-warn">{inr(c.balance)}</span>
                  </>
                ) : (
                  <span className="font-semibold text-ok">fully paid</span>
                )}
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                <a href={pdf} download className={small} aria-label={`Download Confirmation ${c.no} as PDF`}>
                  <DownloadSimple size={16} />
                  PDF
                </a>
                <a href={`/api/bills/${billId}?as=docx&payment=${c.paymentId}`} download className={small} aria-label={`Download Confirmation ${c.no} as Word`}>
                  <FileDoc size={16} />
                  Word
                </a>
                <ShareFile
                  url={pdf}
                  filename={billFileName({ ...file, confirmationNo: c.no }, "pdf")}
                  phone={share.phone}
                  text={confirmationMessage({ ...share, no: c.no, amount: c.amount, received: c.received, total })}
                  label="Send"
                  className="h-10 justify-center rounded-[10px] md:h-9"
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/*
  The booking's payment plan. A quotation goes out without one; once the
  advance is in, a plan can be added for the rest, and every confirmation
  prints it from then on. Without one, confirmations show the balance only.
*/
export function PaymentPlan({
  billId,
  rows,
  total,
  received,
  canEdit,
}: {
  billId: string;
  /** The plan as it stands today, each instalment marked against what has been received. */
  rows: PlanRow[];
  total: number;
  received: number;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState<ScheduleRow[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  if (!rows.length && !canEdit) return null;

  function open() {
    setError("");
    setEditing(
      rows.length
        ? rows.map(({ label, amount, due, dueOn }) => ({ label, amount, due, dueOn }))
        : // The advance already in, then the rest as one instalment to split as agreed.
          [
            { label: instalmentName(0), amount: received, due: "", dueOn: "" },
            { label: instalmentName(1), amount: Math.max(round2(total - received), 0), due: "", dueOn: "" },
          ],
    );
  }

  async function save(schedule: ScheduleRow[]) {
    setPending(true);
    setError("");
    const result = await savePaymentPlan({ billId, schedule });
    setPending(false);
    if (!result.ok) return setError(result.error);
    setEditing(null);
  }

  const planned = round2((editing ?? []).reduce((sum, r) => sum + (r.amount || 0), 0));
  const setRow = (i: number, patch: Partial<ScheduleRow>) => setEditing((all) => (all ?? []).map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <section data-payment-plan>
      <h2 className={heading}>
        Payment plan
        {rows.length && canEdit ? (
          <button type="button" onClick={open} className="text-ui font-medium tracking-normal text-accent normal-case hover:underline pointer-coarse:min-h-10">
            Edit
          </button>
        ) : null}
      </h2>
      {rows.length ? (
        <ul className="mt-1 divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-surface">
          {rows.map((r, i) => (
            <li key={i} data-plan-state={r.state} className="flex items-baseline justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-body font-medium text-fg">{r.label || "Instalment"}</p>
                <p className={cx("text-ui", r.state === "received" ? "font-semibold text-ok" : r.state === "overdue" ? "font-semibold text-bad" : r.state === "part" ? "text-warn" : "text-fg-2")}>
                  {r.state === "received" ? "✓ " : ""}
                  {planWords(r)}
                </p>
              </div>
              <p className="text-body font-medium text-fg tabular-nums">{r.amount > 0 ? inr(r.amount) : "-"}</p>
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-1 rounded-[14px] border border-dashed border-line-strong p-3 text-center">
          <p className="text-ui text-fg-2">No plan: confirmations show the balance only.</p>
          <Button onClick={open} className="mt-2 w-full text-accent">
            <Plus size={16} weight="bold" />
            Add payment plan
          </Button>
        </div>
      )}
      {!editing ? <ErrorText>{error}</ErrorText> : null}

      {editing ? (
        <SidePanel
          title="Payment plan"
          subtitle={`${inr(planned)} of ${inr(total)} planned`}
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button variant="primary" onClick={() => save(editing)} disabled={pending}>
                {pending ? "Saving" : "Save plan"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4 p-4 md:p-5">
            <p className="text-ui text-fg-2">
              Money received counts against the instalments in order. A date makes Home remind you before it is due.
            </p>
            {editing.map((r, i) => (
              <div key={i} data-plan-row className="flex flex-col gap-3 rounded-[12px] border border-line p-3">
                <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2">
                  <Field label="Instalment">
                    <p data-plan-name className="flex h-10 items-center text-body font-medium text-fg">
                      {instalmentName(i)}
                    </p>
                  </Field>
                  <Field label="Amount" htmlFor={`plan-${i}-amount`}>
                    <Input
                      id={`plan-${i}-amount`}
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      value={r.amount || ""}
                      placeholder="0"
                      onChange={(e) => setRow(i, { amount: Number(e.target.value) || 0 })}
                      className="tabular-nums"
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Due date" htmlFor={`plan-${i}-date`}>
                    <DateInput id={`plan-${i}-date`} clearLabel="Clear due date" value={r.dueOn} onValueChange={(value) => setRow(i, { dueOn: value })} />
                  </Field>
                  <Field label="Or in words" htmlFor={`plan-${i}-due`}>
                    <Input id={`plan-${i}-due`} placeholder="At check-in" value={r.due} onChange={(e) => setRow(i, { due: e.target.value })} />
                  </Field>
                </div>
                <Button variant="ghost" className="self-start text-fg-3" onClick={() => setEditing((all) => (all ?? []).filter((_, j) => j !== i))}>
                  <Trash size={16} />
                  Remove
                </Button>
              </div>
            ))}
            <Button onClick={() => setEditing((all) => [...(all ?? []), { label: instalmentName(all?.length ?? 0), amount: 0, due: "", dueOn: "" }])}>
              <Plus size={16} weight="bold" />
              Add instalment
            </Button>
            {planned > 0 && Math.abs(planned - total) > 0.004 ? (
              <p data-plan-warning className="text-ui font-medium text-bad">
                Instalments add up to {inr(planned)}, not {inr(total)}.
              </p>
            ) : null}
            {rows.length ? (
              <Button variant="ghost" className="self-start text-bad!" onClick={() => save([])} disabled={pending}>
                Remove the plan
              </Button>
            ) : null}
            <ErrorText>{error}</ErrorText>
          </div>
        </SidePanel>
      ) : null}
    </section>
  );
}

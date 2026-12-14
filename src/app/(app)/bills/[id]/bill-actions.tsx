"use client";

import { billFileName, type BillFileInfo } from "@/lib/bill-filename";
import { DateInput } from "@/components/date-input";
import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input, Select, cx } from "@/components/ui";
import { Menu, menuItem } from "@/components/menu";
import { SidePanel } from "@/components/side-panel";
import { ShareFile, confirmationMessage, receiptMessage, whatsappUrl } from "@/components/share";
import { DownloadSimple, Eye, FileDoc, Plus, Printer, ShareNetwork, Trash, WhatsappLogo } from "@phosphor-icons/react";
import type { ScheduleRow } from "@/lib/bill-document";
import { inr, round2 } from "@/lib/format";
import { cancelBill, copyToDraft, recordPayment, reviseDocument } from "../actions";

const MODES = ["Bank transfer", "UPI", "Cash", "Card", "Cheque"];

/** "2nd", "3rd", "4th"... for naming instalments. */
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

export function BillActions({
  billId,
  canPay,
  canCancel,
  outstanding,
  today,
  phone,
  message,
  pdfName,
  formats,
  formatId,
  isSale,
  canRevise,
  convert,
  instalments,
  confirmation,
  client,
  company,
  booking,
  canAddPlan = false,
  layout = "header",
  stayOver = false,
  viewer,
}: {
  /** Phone: the button that shows the bill inside the app (in place of opening the PDF). */
  viewer?: ReactNode;
  /*
    "header": the buttons in the page's header, on a computer. "phone": one
    dark button for the next step, Send and View PDF under it, and the rest
    in a "•••" list placed in the phone's top bar (positioned from the page).
  */
  layout?: "header" | "phone";
  /** The stay is over: on a phone, converting to the invoice becomes the next step. */
  stayOver?: boolean;
  billId: string;
  /** A quotation: once paid on, the same document goes to the client as their booking confirmation. */
  confirmation: boolean;
  /** Names for the receipt's message. */
  client: string;
  company: string;
  /** A quotation: for sending the confirmation a payment makes. */
  booking?: { file: BillFileInfo; greeting: string; number: string; total: number };
  /** A quotation with no payment plan yet: Record payment offers to add one with the payment. */
  canAddPlan?: boolean;
  /** Quotation: instalments still to be paid, to pick from; picking one fills in its amount. */
  instalments: { label: string; remaining: number }[];
  /** A proforma becomes a GST invoice and a quotation a Non-GST invoice, in one click. */
  convert: { formatId: string; label: string } | null;
  /** A bill (a sale) is cancelled; a quotation or proforma is declined or revised. */
  isSale: boolean;
  /** An issued quotation or proforma: a new version can replace it. */
  canRevise: boolean;
  /** The company's formats, to make the next document from this one. */
  formats: { id: string; name: string }[];
  /** This bill's own format. */
  formatId: string;
  canPay: boolean;
  canCancel: boolean;
  outstanding: number;
  today: string;
  /** The client's phone for WhatsApp, if known. */
  phone: string;
  /** The WhatsApp message about this bill. */
  message: string;
  /** File name of the bill's PDF, for sending it. */
  pdfName: string;
}) {
  const router = useRouter();
  const [paying, setPaying] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [amount, setAmount] = useState(String(outstanding));
  const [mode, setMode] = useState(MODES[0]);
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState("");
  // Which instalment this is, on a quotation; printed on the receipt.
  const [instalment, setInstalment] = useState(instalments[0]?.label ?? "");
  // The payment plan agreed with this payment (a quotation without one): the rows after the first.
  // The first row is the money in so far, this payment included, and is not typed.
  const [withPlan, setWithPlan] = useState(false);
  const [planRows, setPlanRows] = useState<ScheduleRow[]>([]);
  // Until the 2nd instalment's amount is typed, it follows the balance as the amount received changes.
  const [restTyped, setRestTyped] = useState(false);
  const total = booking?.total ?? 0;
  const before = round2(total - outstanding);
  const firstRow: ScheduleRow = { label: "Advance", amount: round2(before + (Number(amount) || 0)), due: "", dueOn: paidOn };
  const planned = round2(firstRow.amount + planRows.reduce((sum, r) => sum + (r.amount || 0), 0));
  const planGap = round2(total - planned);
  const showPlan = canAddPlan && Boolean(booking) && !instalments.length;
  function setPlanRow(i: number, patch: Partial<ScheduleRow>) {
    if (i === 0 && "amount" in patch) setRestTyped(true);
    setPlanRows((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }
  function changeAmount(value: string) {
    setAmount(value);
    // The 2nd instalment keeps taking the rest, until it is typed over.
    if (withPlan && !restTyped && planRows.length === 1) {
      setPlanRows((rows) => [{ ...rows[0], amount: Math.max(round2(total - before - (Number(value) || 0)), 0) }]);
    }
  }
  function togglePlan(on: boolean) {
    setWithPlan(on);
    if (on && !planRows.length) {
      setRestTyped(false);
      setPlanRows([{ label: "2nd Installment", amount: Math.max(round2(total - before - (Number(amount) || 0)), 0), due: "", dueOn: "" }]);
    }
  }
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  // The payment just saved: the panel then offers to send its receipt (and the booking confirmation).
  const [saved, setSaved] = useState<{
    id: string;
    receiptNumber: string;
    amount: number;
    paidOn: string;
    confirmation: { no: number; received: number } | null;
  } | null>(null);

  // Set at once, before the screen redraws: a second tap in the same instant finds it set.
  const saving = useRef(false);
  async function pay(event: React.FormEvent) {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError("");
    const plan = showPlan && withPlan ? [firstRow, ...planRows] : undefined;
    const result = await recordPayment({
      billId,
      amount: Number(amount),
      mode,
      paidOn,
      reference,
      notes: instalments.length ? instalment : plan ? "Advance" : "",
      schedule: plan,
    });
    saving.current = false;
    setPending(false);
    if (!result.ok) return setError(result.error);
    setSaved({ id: result.data.id, receiptNumber: result.data.receiptNumber, amount: Number(amount), paidOn, confirmation: result.data.confirmation });
    setReference("");
  }
  function closePayment() {
    setPaying(false);
    setSaved(null);
  }
  function openPayment() {
    setError("");
    setSaved(null);
    // On a quotation, the next instalment and its amount; otherwise what is outstanding.
    setInstalment(instalments[0]?.label ?? "");
    setAmount(String(instalments[0]?.remaining ?? outstanding));
    setWithPlan(false);
    setPlanRows([]);
    setRestTyped(false);
    setPaying(true);
  }

  async function cancel() {
    setPending(true);
    setError("");
    const result = await cancelBill(billId);
    setPending(false);
    setConfirmCancel(false);
    if (!result.ok) setError(result.error);
  }

  async function revise() {
    setPending(true);
    setError("");
    const result = await reviseDocument(billId);
    if (!result.ok) {
      setPending(false);
      return setError(result.error);
    }
    // Stays busy until the draft opens: a second click while it loads made a second draft.
    router.push(`/bill-generator?bill=${result.data.id}`);
  }

  async function copy(toFormatId: string) {
    setPending(true);
    setError("");
    const result = await copyToDraft(billId, toFormatId);
    if (!result.ok) {
      setPending(false);
      return setError(result.error);
    }
    // Stays busy until the draft opens: a second click while it loads made a second draft.
    router.push(`/bill-generator?bill=${result.data.id}`);
  }

  // The payment panel, then what to do with the receipt. The same in either layout.
  const panels =
paying && saved ? (
    <SidePanel
      title="Payment saved"
      subtitle={`Receipt ${saved.receiptNumber}`}
      onClose={closePayment}
      footer={
        <Button variant="primary" onClick={closePayment}>
          Done
        </Button>
      }
    >
      <div data-payment-saved className="flex flex-col gap-3 p-4 md:p-5">
        <p className="text-body text-fg">
          {inr(saved.amount)} received.
          {confirmation && booking && saved.confirmation ? (
            <>
              {" "}
              {round2(booking.total - saved.confirmation.received) > 0.004 ? (
                <>
                  Balance now <span className="font-semibold text-warn">{inr(round2(booking.total - saved.confirmation.received))}</span>.
                </>
              ) : (
                "Fully paid."
              )}{" "}
              Confirmation {saved.confirmation.no} is ready.
            </>
          ) : null}
        </p>
        {confirmation && booking && saved.confirmation ? (
          <>
            <ShareFile
              url={`/api/bills/${billId}?as=pdf&payment=${saved.id}`}
              filename={billFileName({ ...booking.file, confirmationNo: saved.confirmation.no }, "pdf")}
              phone={phone}
              text={confirmationMessage({
                greeting: booking.greeting,
                company,
                number: booking.number,
                no: saved.confirmation.no,
                amount: saved.amount,
                received: saved.confirmation.received,
                total: booking.total,
              })}
              label={`Send Confirmation ${saved.confirmation.no}`}
              className="w-full border-ok! bg-ok! text-on-ink!"
            />
            <div className="grid grid-cols-2 gap-2">
              <a href={`/api/bills/${billId}?as=pdf&payment=${saved.id}`} download className="inline-flex h-11 items-center justify-center gap-1.5 rounded-md border border-line bg-surface text-body font-medium text-fg hover:bg-sunken md:h-9">
                <DownloadSimple size={16} />
                PDF
              </a>
              <a href={`/api/bills/${billId}?as=docx&payment=${saved.id}`} download className="inline-flex h-11 items-center justify-center gap-1.5 rounded-md border border-line bg-surface text-body font-medium text-fg hover:bg-sunken md:h-9">
                <FileDoc size={16} />
                Word
              </a>
            </div>
          </>
        ) : null}
        <ShareFile
          url={`/api/receipts/${saved.id}`}
          filename={`Receipt ${saved.receiptNumber.replace(/\//g, "-")}.pdf`}
          phone={phone}
          text={receiptMessage({ client, company }, saved)}
          label="Send receipt"
          className="w-full"
        />
      </div>
    </SidePanel>
  ) : paying ? (
    <SidePanel
      title="Record payment"
      subtitle={`${inr(outstanding)} outstanding`}
      onClose={closePayment}
      footer={
        <>
          <Button onClick={closePayment}>Cancel</Button>
          <Button variant="primary" type="submit" form="payment-form" disabled={pending || (showPlan && withPlan && Math.abs(planGap) > 0.004)}>
            {pending ? "Saving" : showPlan && withPlan ? "Save payment and plan" : "Save payment"}
          </Button>
        </>
      }
    >
      <form id="payment-form" onSubmit={pay} className="flex flex-col gap-4 p-4 md:p-5">
        {instalments.length ? (
          <Field label="Which instalment" htmlFor="pay-instalment">
            <Select
              id="pay-instalment"
              value={instalment}
              onChange={(e) => {
                setInstalment(e.target.value);
                const picked = instalments.find((i) => i.label === e.target.value);
                if (picked) setAmount(String(picked.remaining));
              }}
            >
              {instalments.map((i) => (
                <option key={i.label} value={i.label}>
                  {i.label}, {inr(i.remaining)}
                </option>
              ))}
              <option value="Payment">Other amount</option>
            </Select>
          </Field>
        ) : null}
        <Field label="Amount received" htmlFor="pay-amount">
          <Input
            id="pay-amount"
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={amount}
            autoFocus
            onChange={(e) => changeAmount(e.target.value)}
            className="tabular-nums"
          />
        </Field>
        <Field label="How it was paid" htmlFor="pay-mode">
          <Select id="pay-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
            {MODES.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
        <Field label="Date received" htmlFor="pay-date">
          <DateInput id="pay-date" clearLabel="Clear date received" max={today} value={paidOn} onValueChange={(value) => setPaidOn(value)} />
        </Field>
        <Field label="Reference" htmlFor="pay-ref" hint="Optional. UTR, cheque number or similar.">
          <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        {showPlan ? (
          <div data-plan-offer className="flex flex-col gap-3">
            <label
              className={cx(
                "flex cursor-pointer items-start gap-3 rounded-[12px] border bg-surface p-3",
                withPlan ? "border-accent" : "border-line",
              )}
            >
              <input
                type="checkbox"
                id="pay-with-plan"
                checked={withPlan}
                onChange={(e) => togglePlan(e.target.checked)}
                className="mt-0.5 size-4 accent-ink"
              />
              <span>
                <span className="block text-body font-medium text-fg">Add payment plan</span>
                <span className="block text-ui text-fg-3">
                  Split the remaining {inr(Math.max(round2(total - firstRow.amount), 0))} into instalments
                </span>
              </span>
            </label>
            {withPlan ? (
              <div className="flex flex-col gap-3">
                {/* This payment (and anything in before it): filled in, not typed. */}
                <div
                  data-pay-plan-first
                  className="flex items-center justify-between rounded-[12px] border border-line bg-sunken px-3 py-2.5 text-body"
                >
                  <span className="text-fg-2">Advance · {inr(firstRow.amount)}</span>
                  <span className="rounded-full bg-ok-soft px-2 py-0.5 text-ui font-semibold text-ok">Received</span>
                </div>
                {planRows.map((r, i) => (
                  <div key={i} data-pay-plan-row className="flex flex-col gap-3 rounded-[12px] border border-line p-3">
                    <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2">
                      <Field label="Instalment" htmlFor={`pay-plan-${i}-label`}>
                        <Input id={`pay-plan-${i}-label`} value={r.label} onChange={(e) => setPlanRow(i, { label: e.target.value })} />
                      </Field>
                      <Field label="Amount" htmlFor={`pay-plan-${i}-amount`}>
                        <Input
                          id={`pay-plan-${i}-amount`}
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          value={r.amount || ""}
                          placeholder="0"
                          onChange={(e) => setPlanRow(i, { amount: Number(e.target.value) || 0 })}
                          className="tabular-nums"
                        />
                      </Field>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Due date" htmlFor={`pay-plan-${i}-date`}>
                        <DateInput
                          id={`pay-plan-${i}-date`}
                          clearLabel="Clear due date"
                          value={r.dueOn}
                          onValueChange={(value) => setPlanRow(i, { dueOn: value })}
                        />
                      </Field>
                      <Field label="Or in words" htmlFor={`pay-plan-${i}-due`}>
                        <Input id={`pay-plan-${i}-due`} placeholder="At check-in" value={r.due} onChange={(e) => setPlanRow(i, { due: e.target.value })} />
                      </Field>
                    </div>
                    {planRows.length > 1 ? (
                      <Button
                        variant="ghost"
                        className="self-start text-fg-3"
                        onClick={() => {
                          setRestTyped(true);
                          setPlanRows((rows) => rows.filter((_, j) => j !== i));
                        }}
                      >
                        <Trash size={16} />
                        Remove
                      </Button>
                    ) : null}
                  </div>
                ))}
                <Button
                  onClick={() => {
                    setRestTyped(true);
                    // A new instalment starts with whatever is still not planned.
                    setPlanRows((rows) => [
                      ...rows,
                      { label: `${ordinal(rows.length + 2)} Installment`, amount: Math.max(planGap, 0), due: "", dueOn: "" },
                    ]);
                  }}
                >
                  <Plus size={16} weight="bold" />
                  Add instalment
                </Button>
                <p data-pay-plan-total className="flex justify-between gap-2 text-ui text-fg-2">
                  <span>
                    Plan total {inr(planned)} of {inr(total)}
                  </span>
                  {Math.abs(planGap) <= 0.004 ? (
                    <span className="font-semibold text-ok">Matches</span>
                  ) : planGap > 0 ? (
                    <span className="font-semibold text-bad">{inr(planGap)} not planned</span>
                  ) : (
                    <span className="font-semibold text-bad">{inr(-planGap)} too much</span>
                  )}
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
        <ErrorText>{error}</ErrorText>
      </form>
    </SidePanel>
  ) : null;

  if (confirmCancel) {
    return (
      <>
        <span className="text-ui text-fg-2">
          {isSale ? "Cancel this bill?" : "Mark as declined?"}
        </span>
        <Button onClick={() => setConfirmCancel(false)} disabled={pending}>
          Keep
        </Button>
        <Button variant="primary" onClick={cancel} disabled={pending}>
          {pending ? "Saving" : isSale ? "Yes, cancel it" : "Yes, declined"}
        </Button>
      </>
    );
  }

  if (layout === "phone") {
    // The one next step is the dark button: converting after the stay (or once nothing is left to pay), else recording a payment, else sending it.
    const main = convert && (stayOver || !canPay) ? "convert" : canPay ? "pay" : "send";
    const pdf = `/api/bills/${billId}?as=pdf`;
    const big = "h-12 w-full rounded-[12px] text-[16px]";
    return (
      <>
        {/* Placed by the page in its top bar. */}
        <div data-phone-more className="absolute top-1.5 right-1.5">
          <Menu label="More actions" compact>
            {canPay && main !== "pay" ? (
              <button type="button" role="menuitem" onClick={openPayment} className={menuItem}>
                Record payment
              </button>
            ) : null}
            {convert && main !== "convert" ? (
              <button type="button" role="menuitem" onClick={() => copy(convert.formatId)} disabled={pending} className={menuItem}>
                {convert.label}
              </button>
            ) : null}
            {canRevise ? (
              <button type="button" role="menuitem" onClick={revise} disabled={pending} className={menuItem}>
                Revise
              </button>
            ) : null}
            {formats.map((f) => (
              <button key={f.id} type="button" role="menuitem" onClick={() => copy(f.id)} disabled={pending} className={menuItem}>
                {f.id === formatId ? "Copy to new draft" : `Make ${f.name} from this`}
              </button>
            ))}
            <a href={whatsappUrl(phone, message)} target="_blank" rel="noreferrer" role="menuitem" className={menuItem}>
              <WhatsappLogo size={16} />
              WhatsApp message only
            </a>
            <a href={pdf} download role="menuitem" className={menuItem}>
              <DownloadSimple size={16} />
              Download PDF
            </a>
            <a href={`/api/bills/${billId}?as=docx`} download role="menuitem" className={menuItem}>
              <FileDoc size={16} />
              Download Word
            </a>
            {canCancel ? (
              <button type="button" role="menuitem" onClick={() => setConfirmCancel(true)} disabled={pending} className={cx(menuItem, "text-bad!")}>
                {isSale ? "Cancel bill" : "Mark as declined"}
              </button>
            ) : null}
          </Menu>
        </div>
        <ErrorText>{paying ? "" : error}</ErrorText>
        <div className="flex flex-col gap-2">
          {main === "pay" ? (
            <Button variant="primary" data-phone-main onClick={openPayment} className={big}>
              Record payment
            </Button>
          ) : main === "convert" && convert ? (
            <Button variant="primary" data-phone-main onClick={() => copy(convert.formatId)} disabled={pending} className={big}>
              {pending ? "Opening" : "Convert to invoice"}
            </Button>
          ) : null}
          <div className={main === "send" ? "flex flex-col gap-2" : "grid grid-cols-2 gap-2"}>
            <ShareFile
              url={pdf}
              filename={pdfName}
              phone={phone}
              text={message}
              label="Send"
              // When nothing is left to do but send it, Send is the dark button.
              className={cx("h-12 justify-center rounded-[12px] text-[16px]", main === "send" && "border-ink! bg-ink! text-on-ink!")}
            />
            {viewer ?? (
              <a
                href={`${pdf}&inline=1`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-12 items-center justify-center gap-1.5 rounded-[12px] border border-line bg-surface text-[16px] font-medium text-fg active:bg-sunken"
              >
                <Eye size={18} />
                View PDF
              </a>
            )}
          </div>
        </div>
        {panels}
      </>
    );
  }

  return (
    <>
      <ErrorText>{paying ? "" : error}</ErrorText>
      {/* Everything that sends the bill out, in one place. */}
      <Menu label="Share" icon={<ShareNetwork size={16} />}>
        <ShareFile
          url={`/api/bills/${billId}?as=pdf`}
          filename={pdfName}
          phone={phone}
          text={message}
          variant="menu"
          label="Send PDF on WhatsApp"
        />
        <a href={whatsappUrl(phone, message)} target="_blank" rel="noreferrer" data-whatsapp role="menuitem" className={menuItem}>
          <WhatsappLogo size={16} />
          WhatsApp message only
        </a>
        <a href={`/api/bills/${billId}?as=pdf`} download data-download="pdf" role="menuitem" className={menuItem}>
          <DownloadSimple size={16} />
          Download PDF
        </a>
        <a href={`/api/bills/${billId}?as=docx`} download data-download="docx" role="menuitem" className={menuItem}>
          <FileDoc size={16} />
          Download Word
        </a>
        <button type="button" role="menuitem" onClick={() => window.print()} className={menuItem}>
          <Printer size={16} />
          Print
        </button>
      </Menu>
      <Menu label="More">
        {/* The next step in one click: a quotation becomes a proforma or a bill, everything filled in. */}
        {formats.map((f) => (
          <button
            key={f.id}
            type="button"
            role="menuitem"
            data-make-format={f.id}
            onClick={() => copy(f.id)}
            disabled={pending}
            className={menuItem}
          >
            {f.id === formatId ? "Copy to new draft" : `Make ${f.name} from this`}
          </button>
        ))}
        {canCancel ? (
          <button type="button" role="menuitem" onClick={() => setConfirmCancel(true)} disabled={pending} className={cx(menuItem, "text-bad")}>
            {isSale ? "Cancel bill" : "Mark as declined"}
          </button>
        ) : null}
      </Menu>
      {/* The client asked for changes: a new version, and this one is marked Revised once it is issued. */}
      {canRevise ? (
        <Button onClick={revise} disabled={pending}>
          Revise
        </Button>
      ) : null}
      {/* The next step on this document's track; it opens as a draft, so prices can still change before issuing. */}
      {convert ? (
        // On a phone it is outlined: Record payment, done first, is the one dark button there. Converting comes after the stay.
        <Button
          variant="primary"
          onClick={() => copy(convert.formatId)}
          disabled={pending}
          className="max-md:border max-md:border-line max-md:bg-surface max-md:text-fg max-md:hover:bg-sunken"
        >
          {pending ? "Opening" : convert.label}
        </Button>
      ) : null}
      {canPay ? (
        <Button
          variant="primary"
          data-phone-wide
          className="max-md:order-first max-md:h-12 max-md:basis-full max-md:text-[16px]"
          onClick={openPayment}
        >
          Record payment
        </Button>
      ) : null}

      {panels}
    </>
  );
}

"use client";

import { DateInput } from "@/components/date-input";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input, Select, cx } from "@/components/ui";
import { Menu, menuItem } from "@/components/menu";
import { SidePanel } from "@/components/side-panel";
import { ShareFile, receiptMessage, whatsappUrl } from "@/components/share";
import { DownloadSimple, Eye, FileDoc, Printer, ShareNetwork, WhatsappLogo } from "@phosphor-icons/react";
import { inr } from "@/lib/format";
import { cancelBill, copyToDraft, recordPayment, reviseDocument } from "../actions";

const MODES = ["Bank transfer", "UPI", "Cash", "Card", "Cheque"];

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
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  // The payment just saved: the panel then offers to send its receipt (and the booking confirmation).
  const [saved, setSaved] = useState<{ id: string; receiptNumber: string; amount: number; paidOn: string } | null>(null);

  async function pay(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    const result = await recordPayment({ billId, amount: Number(amount), mode, paidOn, reference, notes: instalments.length ? instalment : "" });
    setPending(false);
    if (!result.ok) return setError(result.error);
    setSaved({ id: result.data.id, receiptNumber: result.data.receiptNumber, amount: Number(amount), paidOn });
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
          {inr(saved.amount)} received.{confirmation ? " Booking confirmed." : ""}
        </p>
        {confirmation ? (
          <ShareFile
            url={`/api/bills/${billId}?as=pdf`}
            filename={pdfName}
            phone={phone}
            text={message}
            label="Send confirmation"
            className="w-full"
          />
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
          <Button variant="primary" type="submit" form="payment-form" disabled={pending}>
            {pending ? "Saving" : "Save payment"}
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
            onChange={(e) => setAmount(e.target.value)}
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

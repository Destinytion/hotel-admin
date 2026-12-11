"use client";

import { useState } from "react";
import { ShareNetwork, WhatsappLogo } from "@phosphor-icons/react";
import { cx } from "@/components/ui";
import { fmtDateLong, inr, round2 } from "@/lib/format";

/** Digits only, with India's 91 in front of a 10-digit number, as WhatsApp needs. */
export function waNumber(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

/**
 * A WhatsApp link that opens a chat with the message typed in. Without a
 * number, WhatsApp asks who to send it to.
 */
export function whatsappUrl(phone: string, text: string) {
  const number = waNumber(phone);
  return `https://wa.me/${number.length >= 8 ? number : ""}?text=${encodeURIComponent(text)}`;
}

/** The message sent with a receipt. */
export function receiptMessage(
  who: { client: string; company: string },
  payment: { amount: number; paidOn: string; receiptNumber: string | null },
) {
  return [
    `Dear ${who.client},`,
    "",
    `Thank you. We have received ${inr(payment.amount)} on ${fmtDateLong(payment.paidOn)}.` +
      (payment.receiptNumber ? ` Receipt ${payment.receiptNumber} is attached.` : ""),
    "",
    who.company,
  ].join("\n");
}

/** The message sent with a booking confirmation: what came in with its payment, and what is left. */
export function confirmationMessage(m: {
  greeting: string;
  company: string;
  /** The booking's number. */
  number: string;
  /** Which confirmation: 1, 2... */
  no: number;
  amount: number;
  /** Received up to and including this payment. */
  received: number;
  total: number;
}) {
  const balance = Math.max(round2(m.total - m.received), 0);
  return [
    m.greeting,
    "",
    `Thank you. We have received ${inr(m.amount)}` + (m.received > m.amount + 0.004 ? ` (${inr(m.received)} of ${inr(m.total)} so far).` : "."),
    balance > 0.004 ? `Balance due: ${inr(balance)}.` : "Your booking is fully paid.",
    `Please find booking confirmation ${m.no} for ${m.number} attached.`,
    "",
    m.company,
  ].join("\n");
}

const buttonClass =
  "inline-flex h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-line bg-surface px-3 text-body font-medium text-fg transition-colors duration-150 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:h-9";

/** Opens WhatsApp with a message ready to send. */
export function WhatsAppButton({
  phone,
  text,
  label = "WhatsApp",
  className,
}: {
  phone: string;
  text: string;
  label?: string;
  className?: string;
}) {
  return (
    <a
      href={whatsappUrl(phone, text)}
      target="_blank"
      rel="noreferrer"
      data-whatsapp
      className={cx(buttonClass, className)}
      title={phone ? `Send on WhatsApp to ${phone}` : "Send on WhatsApp"}
    >
      <WhatsappLogo size={16} />
      {label}
    </a>
  );
}

/*
  Sends a receipt PDF. On a phone this opens the share sheet with the PDF
  attached, so it can go to WhatsApp, email or anything else. Where a browser
  cannot share files (most computers), it downloads the PDF and opens
  WhatsApp with the message, ready for the file to be attached.
*/
export function ShareReceipt({
  paymentId,
  receiptNumber,
  phone,
  text,
  className,
}: {
  paymentId: string;
  receiptNumber: string | null;
  phone: string;
  text: string;
  className?: string;
}) {
  return (
    <ShareFile
      url={`/api/receipts/${paymentId}`}
      filename={`Receipt ${(receiptNumber ?? "").replace(/\//g, "-")}.pdf`}
      phone={phone}
      text={text}
      variant="link"
      label="Send"
      marker={paymentId}
      className={className}
    />
  );
}

/** Sends any PDF the app makes: the share sheet on a phone, a download plus WhatsApp elsewhere. */
export function ShareFile({
  url,
  filename,
  phone,
  text,
  variant = "button",
  label = "Send PDF",
  marker,
  className,
}: {
  url: string;
  filename: string;
  phone: string;
  text: string;
  variant?: "button" | "link" | "menu";
  label?: string;
  /** Set as data-share-receipt, for receipts. */
  marker?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);

  async function share() {
    setBusy(true);
    const name = filename;
    try {
      if (typeof navigator.canShare === "function") {
        const blob = await (await fetch(url)).blob();
        const file = new File([blob], name, { type: "application/pdf" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], text });
          return;
        }
      }
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      window.open(whatsappUrl(phone, text), "_blank", "noopener");
    } catch {
      // The person closed the share sheet. Nothing to do.
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={share}
      disabled={busy}
      data-share-receipt={marker}
      data-share-file={url}
      role={variant === "menu" ? "menuitem" : undefined}
      className={cx(
        variant === "link"
          ? "inline-flex items-center gap-1 text-accent hover:underline disabled:opacity-60 pointer-coarse:min-h-10"
          : variant === "menu"
            ? "flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-body text-fg transition-colors duration-150 hover:bg-sunken disabled:opacity-60"
            : cx(buttonClass, "disabled:opacity-60"),
        className,
      )}
      title="Send the PDF, for example on WhatsApp"
    >
      {variant === "menu" ? <WhatsappLogo size={16} /> : <ShareNetwork size={variant === "link" ? 14 : 16} />}
      {label}
    </button>
  );
}

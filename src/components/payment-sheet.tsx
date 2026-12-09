"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CaretRight, Check, FileText, X, XCircle } from "@phosphor-icons/react";
import { useBackCloses } from "@/components/back-closes";
import { ShareFile } from "@/components/share";
import { cx } from "@/components/ui";

/*
  Phone. One payment as one line; a tap opens a sheet from the bottom with
  what can be done with it: its receipt, sending the receipt, and cancelling
  it (which asks first). Used on a bill's page and on the Payments list, so a
  payment behaves the same wherever it is found.
*/
export function PaymentLine({
  paymentId,
  receiptNumber,
  title,
  sub,
  right,
  cancelled,
  heading,
  detail,
  phone,
  text,
  cancelLabel = "Cancel payment",
  confirmQuestion = "Cancel this payment?",
  confirmYes = "Yes, cancel it",
  onCancel,
  children,
}: {
  paymentId: string;
  receiptNumber: string | null;
  /** The line's first row, in bold. */
  title: ReactNode;
  sub: ReactNode;
  /** An amount at the right, if the title is not the amount. */
  right?: ReactNode;
  cancelled: boolean;
  /** The sheet's heading and the line under it. */
  heading: string;
  detail: ReactNode;
  /** Where the receipt is sent, and the message with it. */
  phone: string;
  text: string;
  cancelLabel?: string;
  confirmQuestion?: string;
  confirmYes?: string;
  /** Leave out where the payment cannot be cancelled from here. */
  onCancel?: () => Promise<{ ok: true } | { ok: false; error: string }>;
  /** More in the sheet, above the receipt: a link to the bill, say. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  function close() {
    setOpen(false);
    setConfirming(false);
    setError("");
  }

  // Back closes the sheet; the page behind it stays put; Escape closes it too.
  useBackCloses(open, close);
  useEffect(() => {
    if (!open) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = before;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const action = "flex min-h-13 w-full items-center gap-3 border-t border-line text-left text-[16px] font-medium active:bg-sunken";

  return (
    <>
      <button
        type="button"
        data-phone-payment={paymentId}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-sunken"
      >
        <span
          aria-hidden
          className={cx("grid size-9 shrink-0 place-items-center rounded-[10px]", cancelled ? "bg-sunken text-fg-3" : "bg-ok-soft text-ok")}
        >
          {cancelled ? <X size={16} weight="bold" /> : <Check size={16} weight="bold" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cx("block truncate text-[15px] font-semibold", cancelled ? "text-fg-3" : "text-fg")}>{title}</span>
          {/* Wraps to a second line rather than cut off what the money was for. */}
          <span className="line-clamp-2 block text-body text-fg-2">{sub}</span>
        </span>
        {/* An amount at the right is enough to show the line opens; without one, an arrow. */}
        {right ? (
          <span className={cx("shrink-0 text-[15px] font-semibold tabular-nums", cancelled ? "text-fg-3 line-through" : "text-ok")}>{right}</span>
        ) : (
          <CaretRight size={16} weight="bold" aria-hidden className="shrink-0 text-fg-3" />
        )}
      </button>

      {open
        ? createPortal(
            // Drawn at the end of the page, so nothing on it (the bottom bar, say) can sit on top.
            <div className="md:hidden print:hidden">
              <button type="button" aria-label="Close" onClick={close} className="fixed inset-0 z-[70] bg-[rgb(0_0_0/0.45)]" />
              <div
                role="dialog"
                aria-modal="true"
                aria-label={heading}
                data-payment-sheet={paymentId}
                className="fixed inset-x-0 bottom-0 z-[71] max-h-[90dvh] overflow-y-auto rounded-t-[18px] bg-surface px-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg"
              >
                <div aria-hidden className="mx-auto mt-2 h-1 w-9 rounded-full bg-line-strong" />
                <div className="flex items-start gap-2 pt-2">
                  <div className="min-w-0 flex-1">
                    <p className={cx("text-[20px] font-semibold tabular-nums", cancelled ? "text-fg-3 line-through" : "text-fg")}>{heading}</p>
                    <p className="text-body text-fg-2">{detail}</p>
                  </div>
                  <button type="button" aria-label="Close" onClick={close} className="-mr-2 grid size-11 shrink-0 place-items-center rounded-lg text-fg-2 active:bg-sunken">
                    <X size={18} />
                  </button>
                </div>
                <div className="mt-3">
                  {children}
                  <a href={`/api/receipts/${paymentId}`} download data-receipt={paymentId} className={cx(action, "text-fg")}>
                    <FileText size={20} aria-hidden className="shrink-0 text-fg-2" />
                    <span className="min-w-0 flex-1 truncate">
                      Receipt <span className="tabular-nums">{receiptNumber ?? ""}</span>
                    </span>
                    <span className="shrink-0 text-ui text-fg-3">Download</span>
                  </a>
                  {cancelled ? (
                    <p className="border-t border-line py-3.5 text-body text-fg-3">This payment was cancelled.</p>
                  ) : (
                    <>
                      <ShareFile
                        url={`/api/receipts/${paymentId}`}
                        filename={`Receipt ${(receiptNumber ?? "").replace(/\//g, "-")}.pdf`}
                        phone={phone}
                        text={text}
                        variant="menu"
                        label="Send receipt"
                        marker={paymentId}
                        className={cx(action, "rounded-none px-0! py-0! text-ok hover:bg-transparent [&>svg]:size-5")}
                      />
                      {onCancel ? (
                        confirming ? (
                          <div className="border-t border-line py-3">
                            <p className="text-body font-medium text-fg">{confirmQuestion}</p>
                            <div className="mt-2 flex gap-2">
                              <button type="button" onClick={() => setConfirming(false)} disabled={pending} className="h-12 flex-1 rounded-lg border border-line-strong text-[16px] font-semibold text-fg active:bg-sunken">
                                Keep
                              </button>
                              <button
                                type="button"
                                disabled={pending}
                                onClick={async () => {
                                  setPending(true);
                                  setError("");
                                  const result = await onCancel();
                                  setPending(false);
                                  if (result.ok) close();
                                  else {
                                    setConfirming(false);
                                    setError(result.error);
                                  }
                                }}
                                className="h-12 flex-1 rounded-lg bg-bad text-[16px] font-semibold text-white active:opacity-85 disabled:opacity-60"
                              >
                                {pending ? "One moment" : confirmYes}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button type="button" onClick={() => setConfirming(true)} className={cx(action, "text-bad")}>
                            <XCircle size={20} aria-hidden className="shrink-0" />
                            {cancelLabel}
                          </button>
                        )
                      ) : null}
                    </>
                  )}
                  {error ? (
                    <p role="alert" className="pt-1 text-body text-bad">
                      {error}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { DownloadSimple, Eye, X } from "@phosphor-icons/react";
import { useBackCloses } from "@/components/back-closes";
import { A4Fit, PreviewSwitch, type PreviewMode } from "@/components/a4-fit";

/*
  Phone: "View PDF" shows the bill inside the app, full screen, instead of
  handing the PDF to the phone. A phone cannot show a PDF in the browser, so
  it used to leave for a PDF viewer, and Back from there could close the app
  as well. Here Back (or the X) just closes the bill. It opens as the A4 page
  the client gets; "Easy read" is a tap away, and Download saves the PDF.
*/
export function BillViewer({ title, pdf, filename, children }: { title: string; pdf: string; filename: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PreviewMode>("page");

  useBackCloses(open, () => setOpen(false));
  // The page behind stays put while the bill is open; Escape closes it.
  useEffect(() => {
    if (!open) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = before;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        data-view-bill
        onClick={() => setOpen(true)}
        className="inline-flex h-12 items-center justify-center gap-1.5 rounded-[12px] border border-line bg-surface text-[16px] font-medium text-fg active:bg-sunken"
      >
        <Eye size={18} />
        View PDF
      </button>
      {open
        ? createPortal(
            <div role="dialog" aria-modal="true" aria-label={title} data-bill-viewer className="fixed inset-x-0 top-0 z-[70] flex h-dvh flex-col bg-canvas md:hidden print:hidden">
              <div className="flex h-14 shrink-0 items-center gap-1 border-b border-line bg-surface px-1.5 pt-[env(safe-area-inset-top)]">
                <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="grid size-11 place-items-center rounded-lg text-fg active:bg-sunken">
                  <X size={20} />
                </button>
                <p className="min-w-0 flex-1 truncate text-[17px] font-semibold text-fg">{title}</p>
                <a href={pdf} download={filename} data-download="pdf" className="inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-body font-semibold text-accent active:bg-sunken">
                  <DownloadSimple size={18} />
                  Download
                </a>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
                <A4Fit mode={mode}>{children}</A4Fit>
              </div>
              <div className="flex shrink-0 justify-center border-t border-line bg-surface px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
                <PreviewSwitch mode={mode} onChange={setMode} />
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

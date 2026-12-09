"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { DownloadSimple, MagnifyingGlassMinus, MagnifyingGlassPlus } from "@phosphor-icons/react";

/** A4 is 210 mm wide: this many pixels on a screen. The bill is drawn for this width. */
const A4_WIDTH = 794;
/** Where the preview is a tab of its own (below this it is not beside the form). */
const NARROW = "(max-width: 1023.98px)";
const watchNarrow = (notify: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};

/*
  The preview on a phone, two ways. The switch between them (PreviewSwitch)
  sits in the bar at the foot of the preview, so it is in reach however far
  down the bill has been scrolled:

  It opens in "Easy read" (the bill form starts it there).

  "A4 page" is the sheet the client gets, drawn at its real A4 width and
  shrunk to fit the screen: the same columns and line breaks, in miniature.
  "Zoom in" shows it full size, to slide around; pinching works as well.

  "Easy read" lays the same bill out for the narrow screen, with text large
  enough to read and check. It is not how the page looks: the PDF is always
  the A4 page, and the line under the switch says so.

  Inside `data-a4` the bill uses its wide-screen layout whatever the width of
  the screen (the `a4:` variant in globals.css). On a wide screen, where the
  preview sits beside the form, nothing here applies.
*/
export type PreviewMode = "page" | "read";

/** "A4 page" or "Easy read": which way the preview is shown on a phone. */
export function PreviewSwitch({ mode, onChange }: { mode: PreviewMode; onChange: (mode: PreviewMode) => void }) {
  const side = (on: boolean) => `h-10 rounded-md px-3 text-body font-medium whitespace-nowrap ${on ? "bg-surface text-fg shadow-[0_0_0_1px_var(--line)]" : "text-fg-2"}`;
  return (
    <div role="group" aria-label="How to show the preview" className="inline-flex shrink-0 gap-0.5 rounded-lg bg-sunken p-0.5">
      <button type="button" data-preview-mode="page" aria-pressed={mode === "page"} onClick={() => onChange("page")} className={side(mode === "page")}>
        A4 page
      </button>
      <button type="button" data-preview-mode="read" aria-pressed={mode === "read"} onClick={() => onChange("read")} className={side(mode === "read")}>
        Easy read
      </button>
    </div>
  );
}

export function A4Fit({
  mode,
  pdfUrl,
  children,
}: {
  mode: PreviewMode;
  /** The saved draft as a PDF, once there is one. */
  pdfUrl?: string | null;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  // False while the page is first drawn on the server, so a wide screen never sees the shrunk page.
  const narrow = useSyncExternalStore(watchNarrow, () => window.matchMedia(NARROW).matches, () => false);
  const [fit, setFit] = useState<{ scale: number; height: number } | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const asPage = mode === "page";

  useEffect(() => {
    if (!narrow || !asPage) return;
    const measure = () => {
      const width = frame.current?.clientWidth ?? 0;
      const height = page.current?.offsetHeight ?? 0;
      // Nothing to measure while the preview is not on screen (the Edit tab is showing).
      if (!(width > 0 && height > 0)) return;
      const scale = Math.min(width / A4_WIDTH, 1);
      // The same answer again changes nothing, so measuring cannot set itself off.
      setFit((old) => (old && old.scale === scale && old.height === height ? old : { scale, height }));
    };
    // Watching starts with a first report, so the page is measured as soon as it is on screen.
    const watch = new ResizeObserver(measure);
    if (frame.current) watch.observe(frame.current);
    if (page.current) watch.observe(page.current);
    return () => watch.disconnect();
  }, [narrow, asPage]);

  if (!narrow) return <>{children}</>;

  const shrunk = asPage && !zoomed && fit;
  const link = "inline-flex h-10 items-center gap-1 rounded-md px-2 font-medium text-accent active:bg-sunken";
  return (
    <div data-a4-preview={asPage ? (zoomed ? "full" : "fit") : "read"}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 text-ui text-fg-2">
        <p>{asPage ? "The whole A4 page, as the client gets it." : "Larger text, for reading. The PDF is always the A4 page."}</p>
        <div className="flex items-center">
          {pdfUrl ? (
            // Saved, not opened: a phone cannot show a PDF in the app, and the viewer it opens instead can take Back with it.
            <a href={pdfUrl} download data-open-pdf className={link}>
              <DownloadSimple size={16} />
              Download PDF
            </a>
          ) : null}
          {asPage ? (
            <button type="button" data-a4-zoom onClick={() => setZoomed((z) => !z)} className={link}>
              {zoomed ? <MagnifyingGlassMinus size={16} /> : <MagnifyingGlassPlus size={16} />}
              {zoomed ? "Fit to screen" : "Zoom in"}
            </button>
          ) : null}
        </div>
      </div>
      {/* A4 page, shrunk: the frame is as tall as the shrunk page. Full size: the frame slides sideways. Easy read: the bill fills the frame. */}
      <div
        ref={frame}
        className={asPage ? `[contain:inline-size] ${zoomed ? "overflow-x-auto" : "overflow-hidden"}` : undefined}
        style={shrunk ? { height: Math.ceil(fit.height * fit.scale) } : undefined}
      >
        <div
          ref={page}
          data-a4={asPage ? "" : undefined}
          style={
            asPage
              ? {
                  width: A4_WIDTH,
                  transformOrigin: "top left",
                  transform: shrunk ? `scale(${fit.scale})` : undefined,
                  // Not shown at full width for the instant before it is measured.
                  visibility: !zoomed && !fit ? "hidden" : undefined,
                }
              : undefined
          }
        >
          {children}
        </div>
      </div>
    </div>
  );
}

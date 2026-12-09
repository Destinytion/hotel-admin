"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { WarningCircle, X } from "@phosphor-icons/react";
import { useBackCloses } from "@/components/back-closes";
import { Button } from "@/components/ui";

/** Panel that slides over the right edge. Full screen on a phone. */
export function SidePanel({
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  // On a phone the panel fills the screen: Back closes it instead of leaving the page under it.
  useBackCloses(true, onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  /*
    A mistake found on Save is written where it belongs in the form, often
    below the part on screen, so Save seemed to do nothing. When that happens
    it is also shown in a small note just above the buttons for a few seconds;
    tapping it goes to the mistake. Nothing is shown when the mistake is
    already in sight.
  */
  const body = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    let last = "";
    let timer: number | undefined;
    const check = () => {
      const alert = element.querySelector<HTMLElement>('[role="alert"]');
      const text = alert?.innerText.trim() ?? "";
      if (text === last) return;
      last = text;
      window.clearTimeout(timer);
      if (!alert || !text) return setNote(null);
      const shown = element.getBoundingClientRect();
      const at = alert.getBoundingClientRect();
      if (at.top >= shown.top && at.bottom <= shown.bottom) return setNote(null);
      setNote(text);
      timer = window.setTimeout(() => setNote(null), 6000);
    };
    const watch = new MutationObserver(check);
    watch.observe(element, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  function goToMistake() {
    setNote(null);
    body.current?.querySelector<HTMLElement>('[role="alert"]')?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  return (
    <aside
      aria-label={title}
      data-panel
      className="fixed inset-0 z-30 flex flex-col bg-surface lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[420px] lg:border-l lg:border-line print:hidden"
    >
      <div className="flex items-start gap-3 border-b border-line px-4 py-4 md:px-5">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold tracking-tight text-fg">{title}</h2>
          {subtitle ? <p className="text-ui text-fg-2">{subtitle}</p> : null}
        </div>
        <Button variant="ghost" onClick={onClose} aria-label="Close" className="w-11 px-0 md:w-9">
          <X size={18} />
        </Button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={body} className="h-full overflow-auto">
          {children}
        </div>
        {note ? (
          <button
            type="button"
            data-panel-note
            onClick={goToMistake}
            className="absolute inset-x-4 bottom-3 flex items-start gap-2 rounded-lg border border-line bg-bad-soft px-3 py-2.5 text-left text-body font-medium text-bad shadow-md md:inset-x-5"
          >
            <WarningCircle size={18} weight="fill" className="mt-0.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">{note}</span>
          </button>
        ) : null}
      </div>
      {footer ? (
        <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3 md:px-5">
          {footer}
        </div>
      ) : null}
    </aside>
  );
}

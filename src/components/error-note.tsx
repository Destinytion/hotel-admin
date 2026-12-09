"use client";

import { useEffect, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";

/*
  A mistake is written where it belongs on the page, which can be below the
  part on screen, so pressing a button seemed to do nothing. When a message
  appears out of sight, it is also shown in a small note near the bottom of
  the screen for a few seconds; tapping it goes to the message. Nothing is
  shown when the message is already in sight.

  This watches every page, so any form, now or later, gets it without being
  wired up. Messages are the ones marked role="alert" (ErrorText and the
  like). Side panels have their own note, placed above their buttons (see
  side-panel.tsx), so messages inside a panel are left to it.
*/

/** Bars fixed to the foot of the screen (the phone's menu, a form's Save bar) cover about this much. */
const COVERED_AT_FOOT = 90;

export function ErrorNote() {
  const [note, setNote] = useState<{ text: string; target: HTMLElement } | null>(null);

  useEffect(() => {
    // What each message said when last looked at, so only a new or changed one is noted.
    const seen = new WeakMap<Element, string>();
    let frame = 0;
    let timer: number | undefined;

    const look = () => {
      frame = 0;
      for (const alert of document.querySelectorAll<HTMLElement>('[role="alert"]')) {
        if (alert.closest("[data-panel]") || alert.closest("[data-error-note]")) continue;
        const text = alert.innerText.trim();
        if (seen.get(alert) === text) continue;
        seen.set(alert, text);
        // Empty, or not on the page at all (hidden at this screen size).
        if (!text || alert.getClientRects().length === 0) continue;
        const at = alert.getBoundingClientRect();
        if (at.top >= 0 && at.bottom <= window.innerHeight - COVERED_AT_FOOT) continue;
        window.clearTimeout(timer);
        setNote({ text, target: alert });
        timer = window.setTimeout(() => setNote(null), 6000);
      }
    };
    const watch = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(look);
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);

  if (!note) return null;
  return (
    <button
      type="button"
      data-error-note
      onClick={() => {
        if (note.target.isConnected) note.target.scrollIntoView({ block: "center", behavior: "smooth" });
        setNote(null);
      }}
      className="fixed inset-x-4 bottom-[calc(var(--tabbar-h)+12px)] z-[70] flex items-start gap-2 rounded-lg border border-line bg-bad-soft px-3 py-2.5 text-left text-body font-medium text-bad shadow-md md:inset-x-auto md:right-6 md:bottom-6 md:max-w-sm print:hidden"
    >
      <WarningCircle size={18} weight="fill" className="mt-0.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{note.text}</span>
    </button>
  );
}

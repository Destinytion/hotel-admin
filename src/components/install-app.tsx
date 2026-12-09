"use client";

import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { DeviceMobile, Export, X } from "@phosphor-icons/react";

/*
  "Install app" in the phone's More list: puts the app on the home screen.
  Android (Chrome, Edge, Samsung Internet) offers it through a prompt the
  page is handed; it is caught here as soon as it comes, even before the More
  list is opened. An iPhone has no prompt: Safari's Share button has "Add to
  Home Screen", so the steps are shown instead. Once the app runs from the
  home screen, the item is not shown.
*/

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let waiting: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    // Kept for the More list instead of the browser's own banner.
    event.preventDefault();
    waiting = event as InstallPrompt;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    waiting = null;
    changed();
  });
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

const isIPhone = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const fromHomeScreen = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

type How = "prompt" | "steps" | "none";

/** What can be offered: the Android prompt, the iPhone steps, or nothing. */
function useInstall(): How {
  return useSyncExternalStore(
    subscribe,
    // An iPhone never offers the prompt, so it always gets the steps.
    (): How => (fromHomeScreen() ? "none" : isIPhone() ? "steps" : waiting ? "prompt" : "none"),
    (): How => "none",
  );
}

const step = "grid size-7 shrink-0 place-items-center rounded-full bg-sunken text-body font-semibold";

export function InstallAppItem({ onDone }: { onDone: () => void }) {
  const how = useInstall();
  const [steps, setSteps] = useState(false);
  if (how === "none") return null;
  return (
    <>
      <li>
        <button
          type="button"
          data-install-app
          onClick={async () => {
            if (how === "steps") return setSteps(true);
            const prompt = waiting;
            if (!prompt) return;
            await prompt.prompt();
            await prompt.userChoice.catch(() => null);
            // A prompt can be shown only once.
            waiting = null;
            changed();
            onDone();
          }}
          className="flex h-13 w-full items-center gap-3 px-5 text-left text-[16px] text-fg"
        >
          <DeviceMobile size={20} className="text-fg-2" />
          Install app
        </button>
      </li>
      {/* Drawn at the top of the page, so the menu bar below does not cover it. */}
      {steps ? createPortal(
        <div className="fixed inset-0 z-[70] flex items-end bg-[rgb(0_0_0/0.45)]" onClick={() => setSteps(false)}>
          <div
            data-install-steps
            role="dialog"
            aria-label="Add to Home Screen"
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-[18px] bg-surface px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between">
              <p className="text-[17px] font-semibold text-fg">Add to Home Screen</p>
              <button type="button" aria-label="Close" onClick={() => setSteps(false)} className="grid size-11 place-items-center rounded-lg text-fg-2">
                <X size={18} />
              </button>
            </div>
            <ol className="mt-2 space-y-3 text-[16px] text-fg">
              <li className="flex items-center gap-3">
                <span className={step}>1</span>
                <span>
                  Tap the Share button <Export size={18} className="inline align-[-3px] text-accent" /> in Safari&rsquo;s bar
                </span>
              </li>
              <li className="flex items-center gap-3">
                <span className={step}>2</span>
                <span>Choose &ldquo;Add to Home Screen&rdquo;</span>
              </li>
              <li className="flex items-center gap-3">
                <span className={step}>3</span>
                <span>Tap &ldquo;Add&rdquo;</span>
              </li>
            </ol>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}

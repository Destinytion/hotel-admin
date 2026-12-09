"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/*
  A thin line across the top of the screen from the moment a link to another
  screen is tapped until that screen is showing, so a tap never looks like it
  did nothing (on a slow phone connection the wait can be a second or two).
*/
function Progress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [phase, setPhase] = useState<"idle" | "loading" | "done">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // A tap on a link to somewhere else in the app starts the line.
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const to = new URL(link.href, location.href);
      if (to.origin !== location.origin || to.pathname.startsWith("/api/")) return;
      if (to.pathname === location.pathname && to.search === location.search) return;
      clearTimeout(timer.current);
      setPhase("loading");
      // Never left running if the screen does not change after all.
      timer.current = setTimeout(() => setPhase("idle"), 15000);
    }
    // Caught on the way down: the app's links stop the browser's own page load, which would hide the tap from a listener on the way up.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // The new screen is showing: the line runs to the end and fades.
  const where = `${pathname}?${search}`;
  const [shown, setShown] = useState(where);
  if (shown !== where) {
    setShown(where);
    if (phase === "loading") setPhase("done");
  }
  useEffect(() => {
    if (phase !== "done") return;
    clearTimeout(timer.current);
    const fade = setTimeout(() => setPhase("idle"), 450);
    return () => clearTimeout(fade);
  }, [phase]);

  return (
    <div
      aria-hidden
      data-nav-progress={phase}
      className="pointer-events-none fixed inset-x-0 top-0 z-[80] h-[3px] print:hidden"
    >
      <div
        className="h-full bg-accent"
        style={{
          width: phase === "idle" ? "0%" : phase === "loading" ? "80%" : "100%",
          opacity: phase === "loading" ? 1 : 0,
          transition:
            phase === "loading"
              ? "width 2.5s cubic-bezier(0.1, 0.7, 0.2, 1), opacity 0s"
              : phase === "done"
                ? "width 0.2s ease-out, opacity 0.25s ease 0.15s"
                : "none",
        }}
      />
    </div>
  );
}

export function NavProgress() {
  return (
    <Suspense fallback={null}>
      <Progress />
    </Suspense>
  );
}

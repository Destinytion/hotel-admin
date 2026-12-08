"use client";

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { CaretRight, X } from "@phosphor-icons/react";
import { PHONE, useBackCloses } from "@/components/back-closes";
import { cx } from "@/components/ui";

/** Opens the sheet that holds this box, if it is in one, so the box can be shown and focused. */
export function openSheetOf(element: Element | null) {
  element?.closest("[data-phone-sheet]")?.dispatchEvent(new CustomEvent("phone-sheet:open"));
}

/** A group of lines on a phone: one card with a rule between lines. From tablet width up, only `className`. */
export const phoneCard = "max-md:overflow-hidden max-md:rounded-[12px] max-md:border max-md:border-line max-md:bg-surface";
export const phoneLines = cx(phoneCard, "max-md:space-y-0 max-md:divide-y max-md:divide-line");

/*
  On a phone a long form is a short list of lines. Each line shows what was
  typed; tapping it slides its boxes up from the bottom, with Done to close.
  From tablet width up there is no line and no sheet: the boxes sit in the
  page as they always did. The boxes are in the page once either way, so
  their ids stay unique and nothing is typed twice.

  Nothing above this in the page may be a container-query container, or have
  a transform, on a phone: either would trap the sheet inside it.
*/
export function PhoneSheet({
  as = "div",
  title,
  line,
  sub,
  right,
  empty = false,
  bad = false,
  card = false,
  startOpen = false,
  onRemove,
  removeLabel = "Remove",
  className,
  bodyClassName,
  children,
  ...rest
}: {
  as?: "div" | "li";
  /** The heading of the sheet. */
  title: string;
  /** The line shown on a phone: what was typed, or what to add. */
  line: ReactNode;
  sub?: ReactNode;
  /** An amount at the right of the line. */
  right?: ReactNode;
  /** Nothing typed yet: the line reads as a prompt. */
  empty?: boolean;
  /** Something in it needs fixing: the second line is red. */
  bad?: boolean;
  /** A line on its own gets its own card. Lines in a list share one (see `phoneLines`). */
  card?: boolean;
  /** Open at once, for a line just added. */
  startOpen?: boolean;
  /** Shows Remove beside Done. */
  onRemove?: () => void;
  removeLabel?: string;
  bodyClassName?: string;
  children: ReactNode;
} & Omit<ComponentProps<"div">, "title" | "children">) {
  const [open, setOpen] = useState(startOpen);
  // A div or an li: they take the same props, so one type covers both.
  const Tag = as as "div";
  const root = useRef<HTMLDivElement>(null);

  // A mistake found in a box inside a closed sheet opens it.
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const onOpen = () => setOpen(true);
    element.addEventListener("phone-sheet:open", onOpen);
    return () => element.removeEventListener("phone-sheet:open", onOpen);
  }, []);

  // On a phone, Back closes the sheet instead of leaving the form.
  useBackCloses(open, () => setOpen(false));

  // While a sheet is open on a phone the page behind it stays put, and Escape closes it.
  useEffect(() => {
    if (!open || !window.matchMedia(PHONE).matches) return;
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
    <Tag ref={root} data-phone-sheet className={cx(card && phoneCard, className)} {...rest}>
      <button
        type="button"
        data-phone-line
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex min-h-15 w-full items-center gap-2.5 px-3.5 py-2.5 text-left active:bg-sunken md:hidden"
      >
        <span className="min-w-0 flex-1">
          <span className={cx("block text-[16px] leading-[22px] font-semibold [overflow-wrap:anywhere]", empty ? "text-accent" : "text-fg")}>{line}</span>
          {sub ? <span className={cx("block text-body [overflow-wrap:anywhere]", bad ? "font-medium text-bad" : "text-fg-2")}>{sub}</span> : null}
        </span>
        {right ? <span className="shrink-0 text-[16px] font-semibold text-fg tabular-nums">{right}</span> : null}
        <CaretRight size={16} weight="bold" aria-hidden className="shrink-0 text-fg-3" />
      </button>

      {open ? <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="fixed inset-0 z-40 bg-[rgb(0_0_0/0.45)] md:hidden print:hidden" /> : null}

      <div
        data-phone-sheet-panel={open ? "open" : "closed"}
        className={cx(
          "md:contents",
          open
            ? "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:flex max-md:max-h-[90dvh] max-md:flex-col max-md:rounded-t-[18px] max-md:bg-surface max-md:shadow-lg"
            : "max-md:hidden",
        )}
      >
        <div className="md:hidden">
          <div aria-hidden className="mx-auto mt-2 h-1 w-9 rounded-full bg-line-strong" />
          <div className="flex items-center gap-2 pl-4 pr-1.5">
            <p className="min-w-0 flex-1 truncate text-[17px] font-semibold text-fg">{title}</p>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="grid size-11 shrink-0 place-items-center rounded-lg text-fg-2 active:bg-sunken">
              <X size={18} />
            </button>
          </div>
        </div>
        <div className={cx("max-md:min-h-0 max-md:flex-1 max-md:overflow-y-auto max-md:overscroll-contain max-md:px-4 max-md:pt-1 max-md:pb-4", bodyClassName ?? "md:contents")}>
          {children}
        </div>
        <div className="flex items-center gap-2 border-t border-line px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
          {onRemove ? (
            <button
              type="button"
              data-phone-remove
              onClick={() => {
                setOpen(false);
                onRemove();
              }}
              className="h-12 rounded-lg px-3 text-body font-semibold text-bad active:bg-sunken"
            >
              {removeLabel}
            </button>
          ) : null}
          <button type="button" data-phone-done onClick={() => setOpen(false)} className="h-12 flex-1 rounded-lg bg-ink text-[16px] font-semibold text-on-ink active:opacity-85">
            Done
          </button>
        </div>
      </div>
    </Tag>
  );
}

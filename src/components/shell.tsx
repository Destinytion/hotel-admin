"use client";

import { useEffect, useState } from "react";
import Link from "@/components/link";
import { usePathname } from "next/navigation";
import {
  Bed,
  Buildings,
  ChartBar,
  CircleHalf,
  ClockCounterClockwise,
  DotsThreeOutline,
  Files,
  GearSix,
  House,
  Plus,
  Receipt,
  UploadSimple,
  UsersThree,
  Wallet,
} from "@phosphor-icons/react";
import { leaveByLink, useBackCloses } from "@/components/back-closes";
import { InstallAppItem } from "@/components/install-app";
import { myDrafts, type MyDraft } from "@/app/(app)/drafts-actions";
import { inr } from "@/lib/format";
import { cx } from "@/components/ui";
import { SearchButton } from "@/components/command-palette";

const NAV = [
  { href: "/", label: "Home", short: "Home", icon: House, built: true, tab: true },
  { href: "/bill-generator", label: "New bill", short: "New bill", icon: Receipt, built: true, tab: false },
  { href: "/bills", label: "Bills", short: "Bills", icon: Files, built: true, tab: true },
  { href: "/clients", label: "Clients", short: "Clients", icon: UsersThree, built: true, tab: false },
  { href: "/inventory", label: "Inventory", short: "Inventory", icon: Bed, built: true, tab: false },
  { href: "/payments", label: "Payments", short: "Payments", icon: Wallet, built: true, tab: true },
  { href: "/reports", label: "Reports", short: "Reports", icon: ChartBar, built: true, tab: false },
  { href: "/activity", label: "Activity", short: "Activity", icon: ClockCounterClockwise, built: true, tab: false },
  { href: "/settings", label: "Settings", short: "Settings", icon: GearSix, built: true, tab: false },
];

function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch {
    // Private windows can refuse storage; the theme still switches for this visit.
  }
}

const isActive = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : pathname.startsWith(href);

/** What the round New button on a phone offers: a document in each format, or money taken before there is a bill. */
const NEW = [
  { href: "/bill-generator?format=quotation", label: "Quotation", hint: "A price for the client to accept" },
  { href: "/bill-generator?format=proforma", label: "Proforma invoice", hint: "Ask for payment before the stay" },
  { href: "/bill-generator?format=gst", label: "GST invoice", hint: "The final bill, with GSTINs" },
  { href: "/bill-generator?format=non-gst", label: "Non-GST bill", hint: "For a client without GST" },
  // Opens Payments with the advance form ready.
  { href: "/payments?advance=new", label: "Advance payment", hint: "Money received before there is a bill" },
];

/** On a phone the bottom bar holds Home, Bills, New and Payments; the rest open from "More". */
const MORE = [
  { href: "/clients", label: "Clients", icon: UsersThree },
  { href: "/payments/hotels", label: "Payments to hotels", icon: Buildings },
  { href: "/inventory", label: "Inventory", icon: Bed },
  { href: "/reports", label: "Reports", icon: ChartBar },
  { href: "/import", label: "Import", icon: UploadSimple },
  { href: "/activity", label: "Activity", icon: ClockCounterClockwise },
  { href: "/settings", label: "Settings", icon: GearSix },
];

export function Sidebar({
  userSlot,
  brandSlot,
  inventory = false,
}: {
  userSlot?: React.ReactNode;
  brandSlot?: React.ReactNode;
  /** Whether the Inventory screen is shown in the menu. */
  inventory?: boolean;
}) {
  const pathname = usePathname();
  return (
    <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col border-r border-line bg-canvas md:flex print:hidden">
      {/* The name at the top goes Home, as on most sites. */}
      <Link
        href="/"
        aria-label="Go to Home"
        className="mx-2 mt-2 flex h-12 items-center gap-2 rounded-md px-2 transition-colors duration-150 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-accent"
      >
        {brandSlot}
      </Link>

      <div className="px-2 pt-2">
        <SearchButton />
      </div>

      <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 px-2 py-2">
        {NAV.filter((item) => inventory || item.href !== "/inventory").map((item) => {
          const Icon = item.icon;
          if (!item.built) {
            return (
              <span
                key={item.href}
                aria-disabled="true"
                title="Not built yet"
                className="flex h-8 items-center gap-2.5 rounded-md px-2 text-body text-fg-3"
              >
                <Icon size={18} weight="regular" />
                {item.label}
                <span className="ml-auto text-ui">Later</span>
              </span>
            );
          }
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cx(
                "flex h-8 items-center gap-2.5 rounded-md px-2 text-body transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent",
                active
                  ? "bg-sunken font-medium text-fg"
                  : "text-fg-2 hover:bg-sunken hover:text-fg",
              )}
            >
              <Icon size={18} weight={active ? "fill" : "regular"} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-line px-2 py-2">
        <button
          type="button"
          onClick={toggleTheme}
          className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-body text-fg-2 transition-colors duration-150 hover:bg-sunken hover:text-fg focus-visible:outline-2 focus-visible:outline-accent"
        >
          <CircleHalf size={18} />
          Switch theme
        </button>
      </div>
      {userSlot ? <div className="border-t border-line px-2 py-2">{userSlot}</div> : null}
    </aside>
  );
}

export function MobileTabs({ inventory = false }: { inventory?: boolean }) {
  const pathname = usePathname();
  // Inventory and what hotels are owed (worked out from it) are hidden together.
  const more = MORE.filter((item) => inventory || (item.href !== "/inventory" && item.href !== "/payments/hotels"));
  const tabs = NAV.filter((item) => item.tab);
  // Which list is open above the bar: the other screens, or what to make.
  const [open, setOpen] = useState<"more" | "new" | null>(null);
  // This person's unfinished drafts, asked for each time the New list opens and offered at the top of it.
  const [drafts, setDrafts] = useState<MyDraft[]>([]);
  const openNew = () => {
    setOpen((o) => (o === "new" ? null : "new"));
    void myDrafts().then((result) => {
      if (result.ok) setDrafts(result.data);
    });
  };
  // The screen from the More list that is open, if any: it lights up More. The longest
  // match wins, so "Payments" does not light up on "Payments to hotels".
  const current = [...more]
    .sort((x, y) => y.href.length - x.href.length)
    .find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))?.href;
  const inMore = Boolean(current);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // iPhone Safari (iOS 26) can leave fixed bars a little out of place after the keyboard closes,
  // until the page is scrolled again. A zero-distance scroll once typing ends puts them back.
  useEffect(() => {
    const settle = () => requestAnimationFrame(() => window.scrollTo(window.scrollX, window.scrollY));
    document.addEventListener("focusout", settle);
    return () => document.removeEventListener("focusout", settle);
  }, []);

  // Back closes the list that is open, instead of leaving the screen under it.
  useBackCloses(open !== null, () => setOpen(null));
  // A link in an open list takes the list's place in the history, so Back from the new screen returns here.
  const go = () => {
    if (open) leaveByLink();
    setOpen(null);
  };

  // While a bill is being made the bar is away: the form has its own bar, with the total and Submit.
  if (pathname.startsWith("/bill-generator")) return null;

  const tabClass = (active: boolean) =>
    cx("flex flex-col items-center justify-center gap-0.5 text-ui", active ? "font-medium text-fg" : "text-fg-3");

  return (
    <>
      {open === "new" ? (
        <div className="md:hidden print:hidden">
          {/* Runs on below the screen: when a phone browser hides its address bar the screen grows, and the shade still has to reach the bar. */}
          <button type="button" aria-label="Close" onClick={() => setOpen(null)} className="fixed inset-x-0 top-0 -bottom-40 z-20 bg-[rgb(0_0_0/0.45)]" />
          <nav
            id="new-menu"
            aria-label="New"
            // Pinned to the screen itself, like the bar, so it sits right on top of the bar whatever the address bar is doing.
            className="fixed inset-x-0 bottom-(--tabbar-h) z-20 max-h-[70dvh] overflow-auto rounded-t-[18px] border-t border-line bg-surface pb-2 shadow-lg"
          >
            {/* The list opens upward from the bar, so these arriving a moment later do not move the rows under them. */}
            {drafts.length ? (
              <div data-continue>
                <p className="px-5 pt-4 pb-2 text-[17px] font-semibold text-fg">Continue a draft</p>
                <ul className="divide-y divide-line border-b border-line">
                  {drafts.map((d) => (
                    <li key={d.id}>
                      <Link href={`/bill-generator?bill=${d.id}`} replace onClick={go} className="flex min-h-15 flex-col justify-center px-5 py-2.5 active:bg-sunken">
                        <span className="text-[16px] font-semibold text-accent [overflow-wrap:anywhere]">{d.client}</span>
                        <span className="text-body text-fg-2">
                          {d.format} draft, {inr(d.total)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="px-5 pt-4 pb-2 text-[17px] font-semibold text-fg">What do you want to add?</p>
            <ul className="divide-y divide-line">
              {NEW.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} replace onClick={go} className="flex min-h-15 flex-col justify-center px-5 py-2.5 active:bg-sunken">
                    <span className="text-[16px] font-semibold text-fg">{item.label}</span>
                    <span className="text-body text-fg-2">{item.hint}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      ) : null}
      {open === "more" ? (
        <div className="md:hidden print:hidden">
          {/* Runs on below the screen: when a phone browser hides its address bar the screen grows, and the shade still has to reach the bar. */}
          <button type="button" aria-label="Close" onClick={() => setOpen(null)} className="fixed inset-x-0 top-0 -bottom-40 z-20 bg-[rgb(0_0_0/0.45)]" />
          <nav
            id="more-menu"
            aria-label="More"
            // Pinned to the screen itself, like the bar, so it sits right on top of the bar whatever the address bar is doing.
            className="fixed inset-x-0 bottom-(--tabbar-h) z-20 max-h-[70dvh] overflow-auto rounded-t-[18px] border-t border-line bg-surface pb-2 shadow-lg"
          >
            <ul className="divide-y divide-line">
              {more.map((item) => {
                const Icon = item.icon;
                const active = item.href === current;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      replace
                      onClick={go}
                      aria-current={active ? "page" : undefined}
                      className={cx("flex h-13 items-center gap-3 px-5 text-[16px]", active ? "font-medium text-fg" : "text-fg")}
                    >
                      <Icon size={20} weight={active ? "fill" : "regular"} className={active ? "text-fg" : "text-fg-2"} />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
              <li>
                <button
                  type="button"
                  onClick={() => {
                    toggleTheme();
                    setOpen(null);
                  }}
                  className="flex h-13 w-full items-center gap-3 px-5 text-left text-[16px] text-fg"
                >
                  <CircleHalf size={20} className="text-fg-2" />
                  Light or dark
                </button>
              </li>
              <InstallAppItem onDone={() => setOpen(null)} />
            </ul>
          </nav>
        </div>
      ) : null}
      <nav
        aria-label="Main"
        // The after: strip carries the bar's colour on below it. iPhone Safari (iOS 26) lifts fixed
        // bars while its address bar shrinks during a scroll; the strip keeps the page from showing under it.
        className="fixed inset-x-0 bottom-0 z-20 grid h-(--tabbar-h) grid-cols-5 border-t border-line bg-canvas pb-[env(safe-area-inset-bottom)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-40 after:bg-canvas after:content-[''] md:hidden print:hidden"
      >
        {tabs.map((item, i) => {
          const Icon = item.icon;
          // A screen in the More list lights up More, not a tab ("Payments to hotels" is not Payments).
          const active = !open && !inMore && isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              replace={open !== null}
              onClick={go}
              aria-current={active ? "page" : undefined}
              // Home and Bills, then New in the middle, then Payments.
              className={cx(tabClass(active), "row-start-1", i >= 2 && "col-start-4")}
            >
              <Icon size={22} weight={active ? "fill" : "regular"} />
              {item.short}
            </Link>
          );
        })}
        <button
          type="button"
          data-new-tab
          aria-label="New bill or quotation"
          aria-expanded={open === "new"}
          aria-controls="new-menu"
          onClick={openNew}
          className="col-start-3 row-start-1 flex items-center justify-center"
        >
          <span className="grid size-11 place-items-center rounded-full bg-ink text-on-ink">
            <Plus size={22} weight="bold" />
          </span>
        </button>
        <button
          type="button"
          data-more-tab
          aria-expanded={open === "more"}
          aria-controls="more-menu"
          onClick={() => setOpen((o) => (o === "more" ? null : "more"))}
          className={cx(tabClass(open === "more" || (!open && inMore)), "col-start-5 row-start-1")}
        >
          <DotsThreeOutline size={22} weight={open === "more" || (!open && inMore) ? "fill" : "regular"} />
          More
        </button>
      </nav>
    </>
  );
}

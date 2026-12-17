"use client";

import { DateInput } from "@/components/date-input";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Plus, Trash, X } from "@phosphor-icons/react";
import {
  Button,
  CompanyChip,
  ErrorText,
  Field,
  Input,
  PageHeader,
  Select,
  Textarea,
  cx,
} from "@/components/ui";
import { A4Fit, PreviewSwitch, type PreviewMode } from "@/components/a4-fit";
import { BillPaper, type PaperData } from "@/components/bill-paper";
import { ConflictNotice, useEvery } from "@/components/live";
import { PHONE } from "@/components/back-closes";
import { PhoneSheet, openSheetOf, phoneCard, phoneLines } from "@/components/phone-sheet";
import {
  GSTIN_HELP,
  PHONE_HELP,
  OLD_QUOTATION_NOTE,
  QUOTATION_NOTE,
  billTotals,
  chargeSplit,
  cleanMembers,
  cleanRegistration,
  emptyDetails,
  gstinOptional,
  hasField,
  instalmentName,
  stayDays,
  validPhone,
  whenDue,
  type BookingDetails,
  type DocClient,
  type FormatField,
  type Layout,
  type ScheduleRow,
} from "@/lib/bill-document";
import { fmtDate, inr, isISODate, round2, shortCompanyName } from "@/lib/format";
import { roomCheckOut, roomDateBounds, roomDateProblem, roomDates, usesCustomDates } from "@/lib/room-dates";
import { BAND_QUOTATION_NOTE, quotationNote } from "@/lib/doc-styles";
import type { StayAvailability } from "@/server/availability";
import { checkAvailability, deleteDraft, saveBill } from "./actions";
import { CityPicker, placeForCity } from "./city-picker";

export type Options = {
  companies: {
    id: string;
    name: string;
    initials: string;
    color: string;
    docStyle: string;
    address: string;
    registration: string;
    email: string;
    phone: string;
    bankDetails: string;
    terms: string;
    logoUrl: string | null;
    stampUrl: string | null;
    formats: { id: string; name: string; title: string; hasTaxLine: boolean; countsAsSale: boolean; layout: Layout }[];
  }[];
  clients: { id: string; name: string; address: string; registration: string; contact: string; phone: string }[];
  /** The team names already used on each client's bills, by client id. */
  teams: Record<string, string[]>;
  rooms: { id: string; label: string; room: string; hotel: string; city: string }[];
  services: { id: string; name: string; details: string; rate: number }[];
  /** Whoever is signed in: a new quotation is signed in their name. */
  myName: string;
};

type Line = {
  id: number;
  /** "other" is any item or service. "room" is a room, from stock or typed by hand. "transport" is a vehicle for the trip. */
  kind: "room" | "other" | "transport";
  /** A room typed by hand: it has no room type and never touches inventory. */
  manual: boolean;
  roomTypeId: string;
  description: string;
  /** Room: sharing, meals and the like, printed under the room. Transport: the trip ("Airport pick-up and drop"). */
  extra: string;
  checkIn: string;
  nights: number;
  pendingCheckOut?: string;
  customDates?: boolean;
  quantity: number;
  rate: number;
  /** Room: the rate after the event's discount ("Disc. rate"), 0 when there is none. The amount uses it when set. */
  discountedRate: number;
};

/** A line's description as saved and printed: its name, then for a room the sharing and meals on the next line. */
/** What a room typed by hand prints as when no room type is typed: the room type is optional. */
const ROOM_WITHOUT_TYPE = "Room";

const savedDescription = (l: Pick<Line, "kind" | "manual" | "description" | "extra">, roomLabel = "") => {
  // A vehicle, then its trip on the next line.
  if (l.kind === "transport") return [l.description.trim(), l.extra.trim()].filter(Boolean).join("\n");
  if (l.kind !== "room") return l.description;
  const name = l.manual ? l.description.trim() || ROOM_WITHOUT_TYPE : roomLabel;
  return [name, l.extra.trim()].filter(Boolean).join("\n");
};

export type Draft = {
  id: string;
  /** Goes up on every save; used to notice someone else's change. */
  version: number;
  changedBy: string;
  companyId: string;
  formatId: string;
  billTo: DocClient;
  billDate: string;
  taxPercent: number;
  discount: number;
  /** Whether `discount` is rupees or a percentage of the subtotal. */
  discountMode: "amount" | "percent";
  /** Non-GST bill: print the GSTINs anyway. */
  showGstin: boolean;
  notes: string;
  details: BookingDetails;
  /** Quotation: the payment schedule. */
  schedule: ScheduleRow[];
  /** A bill for transport alone: no rooms or hotel. */
  transportOnly?: boolean;
  /** The number of the issued bill this draft replaces: finalising cancels that one. */
  replacesNumber?: string | null;
  lines: Line[];
  availability: Record<number, StayAvailability>;
};

const EMPTY_CLIENT: DocClient = { name: "", address: "", registration: "", contact: "", phone: "" };

const noSubscribe = () => () => {};

/** The GST rate a new bill starts with. */
const DEFAULT_GST = 5;

/** How many single-letter edits turn one word into another. */
function editDistance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

/** Two names that are probably the same client: one inside the other, or a typo or two apart. */
function looksAlike(saved: string, typed: string) {
  const a = saved.toLowerCase().replace(/[^a-z0-9]/g, "");
  const b = typed.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (a.length < 3 || b.length < 3) return false;
  if (a.includes(b) || b.includes(a)) return true;
  return editDistance(a, b) <= (Math.max(a.length, b.length) > 8 ? 2 : 1);
}

/** A saved client's details, as they go on a bill. */
const clientDetails = (c: Options["clients"][number]): DocClient => ({
  name: c.name,
  address: c.address,
  registration: c.registration,
  contact: c.contact,
  phone: c.phone,
});

/** Rooms: nights x rooms x rate. Any other item: quantity x days x rate. */
/** The rate a line is charged at: a room's discounted rate when it has one, else its rate. */
const chargedRate = (l: Pick<Line, "kind" | "rate" | "discountedRate">) => (l.kind === "room" && l.discountedRate > 0 ? l.discountedRate : l.rate);
const lineAmount = (l: Line) => {
  if (l.kind === "room" && !(l.nights > 0 && l.checkIn)) return 0;
  return round2(Math.max(l.nights, 1) * l.quantity * chargedRate(l));
};

const toNumber = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** A percentage typed in a box: never more than 100. */
const toPercent = (v: string) => Math.min(toNumber(v), 100);

/** A rate far from the room's usual price is most often a slip of the keyboard: 10 times more, or a tenth. */
const oddRate = (rate: number, usual: number | null | undefined) =>
  Boolean(usual && usual > 0 && rate > 0 && (rate >= usual * 10 || rate <= usual / 10));

type Props = {
  options: Options;
  draft: Draft | null;
  today: string;
  initialClientId: string;
  /** A new bill can start in a given format, for example from Home's "New quotation". */
  initialLayout?: Layout | null;
  /** The company a new bill starts for, when one was picked before coming here. */
  initialCompanyId?: string;
  /** The team a new bill starts for, from a client's Teams list. */
  initialTeam?: string;
  description: string;
};

/*
  The form keeps its own copy of the bill while it is edited. "Load their
  version" throws that copy away and starts again from the database, which is
  what changing the key does.
*/
export function GeneratorClient(props: Props) {
  const [round, setRound] = useState(0);
  /*
    Which bill the page is showing: a draft, or a new one. When that changes
    the form starts again from what the page sends. One change is not a new
    bill: a new form that saved itself as a draft is still the same form, with
    what is being typed in it, so it carries on (it "adopted" that draft).
  */
  const identity = props.draft?.id ?? `new-${props.initialClientId}-${props.initialLayout ?? ""}-${props.initialCompanyId ?? ""}-${props.initialTeam ?? ""}`;
  const [shown, setShown] = useState(identity);
  const [adopted, setAdopted] = useState("");
  if (identity !== shown) {
    setShown(identity);
    if (identity !== adopted) {
      setAdopted("");
      setRound((n) => n + 1);
    }
  }
  return <GeneratorForm key={round} {...props} onAdopt={setAdopted} onLoadLatest={() => setRound((n) => n + 1)} />;
}

function GeneratorForm({
  options,
  draft,
  today,
  initialClientId,
  initialLayout,
  initialCompanyId,
  initialTeam,
  description,
  onLoadLatest,
  onAdopt,
}: Props & { onLoadLatest: () => void; onAdopt: (billId: string) => void }) {
  const router = useRouter();
  const nextId = useRef((draft?.lines.length ?? 0) + 1);
  const requestNo = useRef<Record<number, number>>({});
  const wantPrice = useRef<Record<number, boolean>>({});

  const firstCompany =
    options.companies.find((c) => c.id === (draft?.companyId ?? initialCompanyId)) ?? options.companies[0];
  const [view, setView] = useState<"edit" | "preview">("edit");
  // On a phone a charge or instalment just added opens at once, ready to fill in.
  const [freshLine, setFreshLine] = useState<number | null>(null);
  const [freshRow, setFreshRow] = useState(-1);
  // Where the form was scrolled to when Preview was pressed in the bottom bar, to come back to the same place.
  // On a phone the preview is the whole A4 page, or the same bill laid out to read; the switch is in the preview's bottom bar.
  // Easy read first, at the user's request; the switch shows the whole A4 page.
  const [previewMode, setPreviewMode] = useState<PreviewMode>("read");
  const editScroll = useRef(0);
  function showPreview() {
    editScroll.current = window.scrollY;
    setView("preview");
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
  }
  function backToEdit() {
    setView("edit");
    requestAnimationFrame(() => window.scrollTo({ top: editScroll.current }));
  }
  const [billId, setBillId] = useState(draft?.id);
  const [version, setVersion] = useState(draft?.version);
  const [companyId, setCompanyId] = useState(firstCompany.id);
  // A new quotation (from Home) starts with the quotation's letter and signer, as switching to it would.
  const startFormat = initialLayout ? firstCompany.formats.find((f) => f.layout === initialLayout) : undefined;
  const startsAsQuote = !draft && startFormat?.layout === "quotation";
  const [formatId, setFormatId] = useState(draft?.formatId ?? startFormat?.id ?? firstCompany.formats[0]?.id ?? "");
  // Whoever the bill is to, typed. A saved client fills it in; a new name becomes a client on saving.
  const [billTo, setBillTo] = useState<DocClient>(() => {
    if (draft) return draft.billTo;
    const start = options.clients.find((c) => c.id === initialClientId);
    return start ? clientDetails(start) : { ...EMPTY_CLIENT };
  });
  const [billDate, setBillDate] = useState(draft?.billDate ?? today);
  // A new bill starts at the usual 5% GST; it can be changed on each bill.
  const [taxPercent, setTaxPercent] = useState(draft?.taxPercent ?? DEFAULT_GST);
  const [discount, setDiscount] = useState(draft?.discount ?? 0);
  // A discount is usually a percentage; ₹ is one click away.
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">(draft?.discountMode ?? "percent");
  const [showGstin, setShowGstin] = useState(draft?.showGstin ?? false);
  const [details, setDetails] = useState<BookingDetails>(
    draft?.details ??
      ({
        ...emptyDetails(),
        ...(startsAsQuote ? { signName: options.myName, signPhone: firstCompany.phone } : {}),
        ...(initialTeam ? { bookingRef: initialTeam } : {}),
      }),
  );
  const [notes, setNotes] = useState(draft?.notes ?? (startsAsQuote ? quotationNote(firstCompany.docStyle) : ""));
  const [schedule, setSchedule] = useState<ScheduleRow[]>(draft?.schedule ?? []);
  // A bill for transport alone: rooms and the hotel are put away, the dates are the trip's.
  const [transportOnly, setTransportOnly] = useState(draft?.transportOnly ?? false);
  const [lines, setLines] = useState<Line[]>(draft?.lines ?? []);
  const [availability, setAvailability] = useState<Record<number, StayAvailability | undefined>>(
    draft?.availability ?? {},
  );
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const company = options.companies.find((c) => c.id === companyId) ?? firstCompany;
  const format = company.formats.find((f) => f.id === formatId) ?? company.formats[0];
  const matched = options.clients.find((c) => c.name.trim().toLowerCase() === billTo.name.trim().toLowerCase()) ?? null;

  function changeBillToName(name: string) {
    touch();
    const saved = options.clients.find((c) => c.name.trim().toLowerCase() === name.trim().toLowerCase());
    // Picking a saved client fills in their details, replacing those of whoever was there before.
    setBillTo((b) => (saved && saved.id !== matched?.id ? clientDetails(saved) : { ...b, name }));
  }
  const setBillToField = (patch: Partial<DocClient>) => {
    touch();
    setBillTo((b) => ({ ...b, ...patch }));
  };

  const layout: Layout = format?.layout ?? "gst";
  /** Whether the chosen format asks for this field. */
  const has = (field: FormatField) => hasField(layout, field);
  const [noteOpen, setNoteOpen] = useState(false);
  const amounts = useMemo(() => lines.map((l) => ({ amount: lineAmount(l) })), [lines]);
  const { subtotal, tax, discount: discountShown, roundOff, total } = billTotals(
    amounts,
    layout,
    Boolean(format?.hasTaxLine),
    taxPercent,
    discount,
    discountMode === "percent" ? discount : null,
  );

  const stay = stayDays(details.checkIn, details.checkOut);
  const quote = layout === "quotation";
  /** What this document is called on its buttons: "Create bill", "Create quotation". */
  const docWord = quote ? "quotation" : layout === "proforma" ? "proforma" : "bill";
  const scheduled = round2(schedule.reduce((sum, r) => sum + (r.amount || 0), 0));

  // The instalments as they are saved and printed: named by their place.
  const namedSchedule = useMemo(() => schedule.map((r, i) => ({ ...r, label: instalmentName(i) })), [schedule]);
  function setScheduleRow(index: number, patch: Partial<ScheduleRow>) {
    touch();
    setSchedule((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  /*
    Switching format brings in what the user's own format starts with: the
    quotation's letter and sign-off.
    Leaving it takes back only what was never edited.
  */
  /** The letter has not been typed in: empty, or one of the letters a quotation starts with. */
  const letterUntouched = (text: string) =>
    !text.trim() || text === QUOTATION_NOTE || text === BAND_QUOTATION_NOTE || text === OLD_QUOTATION_NOTE;

  function changeFormat(id: string) {
    touch();
    setFormatId(id);
    const next = company.formats.find((f) => f.id === id)?.layout;
    if (letterUntouched(notes)) setNotes(next === "quotation" ? quotationNote(company.docStyle) : "");
    if (next === "quotation") {
      setDetails((d) => ({
        ...d,
        signName: d.signName || options.myName,
        signPhone: d.signPhone || company.phone,
      }));
    }
  }

  function setDetail(patch: Partial<BookingDetails>) {
    touch();
    const next = { ...details, ...patch };
    setDetails(next);
    if (!("checkIn" in patch) && !("checkOut" in patch)) return;
    for (const line of lines) {
      if (line.kind !== "room") continue;
      // Keep independent stays intact, including when the new bounds cross them.
      const customDates = usesCustomDates(details, line);
      const dates = customDates ? {} : roomDates(next.checkIn, next.checkOut);
      void changeLine(line, { ...dates, customDates }, !customDates && line.rate === 0, next);
    }
  }

  const [dirty, setDirty] = useState(false);
  const touch = () => {
    setSaved("");
    setError("");
    setConfirming(false);
    setDirty(true);
  };

  function changeCompany(id: string) {
    touch();
    const next = options.companies.find((c) => c.id === id);
    if (!next) return;
    setCompanyId(id);
    // Keep the same kind of format when switching company, by name.
    const same = next.formats.find((f) => f.name === format?.name);
    setFormatId((same ?? next.formats[0])?.id ?? "");
    // Each company's quotation starts with its own letter, unless one was typed.
    const nextLayout = (same ?? next.formats[0])?.layout;
    if (nextLayout === "quotation" && letterUntouched(notes)) setNotes(quotationNote(next.docStyle));
  }

  const patchLine = (id: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  /** Updates a line and, for rooms, asks the server what is left for those nights. */
  async function changeLine(line: Line, patch: Partial<Line>, takePrice = false, booking = details) {
    touch();
    const next = { ...line, ...patch };
    patchLine(line.id, patch);
    if (next.kind !== "room" || next.manual) return;
    // Sharing and meals do not change what is available.
    if (Object.keys(patch).every((k) => k === "extra")) return;
    // The room picked names the hotel in the booking details, unless a different name was typed there.
    // Picking a room at another hotel changes it too, so the two never disagree.
    if (patch.roomTypeId) {
      const hotelOf = (id: string) => {
        const r = options.rooms.find((x) => x.id === id);
        return r ? [r.hotel, r.city].filter(Boolean).join(", ") : "";
      };
      const room = options.rooms.find((r) => r.id === patch.roomTypeId);
      const before = hotelOf(line.roomTypeId);
      if (room) {
        // The stay is where the hotel is: that is the place of supply, when the format has one.
        const place = has("placeOfSupply") ? placeForCity(room.city) || room.city.trim() : "";
        setDetails((d) => ({
          ...d,
          hotelName: !d.hotelName || d.hotelName === before ? hotelOf(room.id) : d.hotelName,
          placeOfSupply: d.placeOfSupply || place,
        }));
      }
    }

    // Picking a room or date asks for the inventory price. The request stays
    // open until an answer fills it in, even if other fields change meanwhile.
    // Typing a rate by hand cancels it.
    if ("rate" in patch) wantPrice.current[line.id] = false;
    if (takePrice) wantPrice.current[line.id] = true;

    const request = (requestNo.current[line.id] = (requestNo.current[line.id] ?? 0) + 1);
    if (!next.roomTypeId || roomDateProblem(booking, next)) {
      setAvailability((a) => ({ ...a, [line.id]: undefined }));
      return;
    }
    if ("checkIn" in patch || "roomTypeId" in patch) setAvailability((a) => ({ ...a, [line.id]: undefined }));
    const result = await checkAvailability(next.roomTypeId, next.checkIn, next.nights, billId);
    if (requestNo.current[line.id] !== request || !result.ok) return;
    setAvailability((a) => ({ ...a, [line.id]: result.data }));
    if (wantPrice.current[line.id] && result.data.price !== null) {
      wantPrice.current[line.id] = false;
      patchLine(line.id, { rate: result.data.price });
    }
  }

  function addLine(kind: Line["kind"], manual = false) {
    touch();
    // Taken here, not inside the update below: React may run that twice, which skipped numbers.
    const id = nextId.current++;
    setFreshLine(id);
    setLines((prev) => [
      ...prev,
      {
        id,
        kind,
        manual: kind === "room" && manual,
        roomTypeId: "",
        description: "",
        extra: "",
        // A room starts on the booking's dates, if they are typed.
        // A vehicle starts on as many days as the booking has nights, when its dates are typed.
        ...(kind === "room"
          ? { ...roomDates(details.checkIn, details.checkOut), customDates: false }
          : { checkIn: "", nights: kind === "transport" ? stayDays(details.checkIn, details.checkOut) || 1 : 1 }),
        quantity: 1,
        rate: 0,
        discountedRate: 0,
      },
    ]);
  }

  function removeLine(id: number) {
    touch();
    setLines((prev) => prev.filter((l) => l.id !== id));
  }

  // Room counts on screen are re-checked while the bill is open, because other
  // people may be selling the same rooms. Finalising checks again regardless.
  const recheck = useCallback(() => {
    for (const line of lines) {
      if (line.kind !== "room" || line.manual || !line.roomTypeId || roomDateProblem(details, line)) continue;
      const request = (requestNo.current[line.id] = (requestNo.current[line.id] ?? 0) + 1);
      void checkAvailability(line.roomTypeId, line.checkIn, line.nights, billId).then((result) => {
        if (requestNo.current[line.id] !== request || !result.ok) return;
        setAvailability((a) => ({ ...a, [line.id]: result.data }));
      });
    }
  }, [lines, billId, details]);
  useEvery(15, recheck);

  // Someone else saved this same draft after it was opened here.
  const stale = Boolean(draft && billId === draft.id && !pending && (version === undefined || draft.version > version));

  /** A charge that is not filled in enough to save: no item named yet, no room picked from inventory, or no number or nights. */
  const unfinished = (l: Line) =>
    (transportOnly && l.kind === "room") ||
    (l.kind === "room" && !l.manual && !l.roomTypeId) ||
    (l.kind !== "room" && !l.description.trim()) ||
    !(l.quantity > 0) ||
    !(l.nights >= 1);

  /*
    What is saved. A save the form makes by itself leaves out charges not
    filled in yet, so one "Add room" tapped and not typed does not stop the rest
    being saved; they are saved once they are filled in. Save draft and Submit
    send everything and say what is missing.
  */
  const payload = (skipUnfinished = false) => ({
    id: billId,
    version,
    companyId,
    formatId: format?.id ?? "",
    clientId: matched?.id ?? "",
    billTo,
    billDate,
    taxPercent,
    discount: discountMode === "amount" ? discount : 0,
    discountPercent: discountMode === "percent" ? discount : null,
    notes,
    // A proforma's 2nd instalment date comes from its instalments now, not from a date of its own.
    details: has("schedule") ? { ...details, payBy: "" } : details,
    showGstin,
    schedule: has("schedule") ? namedSchedule : [],
    transportOnly,
    lines: (skipUnfinished ? lines.filter((l) => !unfinished(l)) : lines).map((l) => ({
      kind: l.kind,
      manual: l.manual,
      customDates: l.kind === "room" && usesCustomDates(details, l),
      roomTypeId: l.roomTypeId,
      // A room from inventory sends only its sharing and meals; its name comes from the inventory.
      description: l.kind === "room" && !l.manual ? l.extra.trim() : savedDescription(l),
      checkIn: l.checkIn,
      nights: l.nights,
      quantity: l.quantity,
      rate: l.rate,
      discountedRate: l.kind === "room" && l.discountedRate > 0 ? l.discountedRate : null,
    })),
  });

  /** What stops this bill being finalised, with the box to fix it in. Checked before the "Yes, finalise" question. */
  function firstProblem(): { message: string; field: string } | null {
    if (!billTo.name.trim()) return { message: "Type who the bill is to.", field: "client" };
    if (!validPhone(billTo.phone)) return { message: PHONE_HELP, field: "bt-phone" };
    const gstinShown = has("clientGstin") || (gstinOptional(layout) && showGstin);
    if (gstinShown && billTo.registration.trim() && cleanRegistration(billTo.registration) === null) {
      return { message: `"${billTo.registration.trim()}" ${GSTIN_HELP}`, field: "bt-gstin" };
    }
    if (!isISODate(billDate)) return { message: "Pick the bill date.", field: "billDate" };
    if (layout === "gst" && !details.placeOfSupply.trim()) {
      return { message: "Pick the city.", field: "d-city" };
    }
    if (transportOnly && details.checkIn && details.checkOut && details.checkOut < details.checkIn) {
      return { message: "To must be on or after From.", field: "d-out" };
    }
    if (!transportOnly && details.checkIn && details.checkOut && details.checkOut <= details.checkIn) {
      return { message: "Check-out must be after check-in.", field: "d-out" };
    }
    if (transportOnly && lines.some((l) => l.kind === "room")) {
      return { message: "A transport-only bill has no rooms. Remove the rooms, or turn off Transport only.", field: "transport-only" };
    }
    if (cleanMembers(details.members) === null) return { message: "Members must be a whole number, 1 or more.", field: "d-members" };
    if (!lines.length) return { message: "Add at least one item.", field: "" };
    for (const [i, l] of lines.entries()) {
      const where = `Item ${i + 1}`;
      const box = `line-${l.id}`;
      if (l.kind === "room" && !l.manual && !l.roomTypeId) return { message: `${where}: pick a room.`, field: `${box}-room` };
      if (l.kind === "transport" && !l.description.trim()) return { message: `${where}: type the vehicle.`, field: `${box}-desc` };
      if (l.kind !== "room" && !l.description.trim()) return { message: `${where}: describe what this item is.`, field: `${box}-desc` };
      if (!(l.quantity > 0)) {
        return { message: `${where}: enter ${l.kind === "room" ? "how many rooms" : l.kind === "transport" ? "how many vehicles" : "a quantity"}, 1 or more.`, field: `${box}-qty` };
      }
      if (l.kind === "room") {
        const problem = roomDateProblem(details, l);
        if (problem) return {
          message: `${where}: ${problem.message}`,
          field: problem.field.startsWith("d-") ? problem.field : `${box}-${problem.field}`,
        };
      } else if (!(l.nights >= 1)) {
        return { message: `${where}: days must be 1 or more.`, field: `${box}-days` };
      }
    }
    if (has("schedule") && scheduled > total + 0.004) {
      return {
        message: `Instalments (${inr(scheduled)}) are more than the total (${inr(total)}).`,
        field: "sch-0-amount",
      };
    }
    return null;
  }

  function askToFinalise() {
    const problem = firstProblem();
    if (!problem) return setConfirming(true);
    setError(problem.message);
    setView("edit");
    // After the form is back on screen (on a phone it may have been showing the preview).
    requestAnimationFrame(() => {
      const box = problem.field ? document.getElementById(problem.field) : null;
      // On a phone the box may be in a sheet that is closed: open it, then go to the box.
      openSheetOf(box);
      requestAnimationFrame(() => {
        box?.scrollIntoView({ block: "center", behavior: "smooth" });
        box?.focus({ preventScroll: true });
      });
    });
  }

  // Rooms whose rate is far from the price in the inventory: asked about before finalising.
  const oddRates = lines.filter((l) => l.kind === "room" && !l.manual && oddRate(l.rate, availability[l.id]?.price));

  async function save(finalise: boolean) {
    setPending(true);
    setError("");
    setSaved("");
    const result = await saveBill(payload(), finalise);
    setConfirming(false);
    if (!result.ok) {
      setPending(false);
      // On a conflict, fetch the other person's version so the choice can be offered.
      if (result.conflict) router.refresh();
      // A refusal is often about rooms just sold by someone else: show the new counts now.
      recheck();
      return setError(result.error);
    }
    setVersion(result.data.version);
    clearAutosave();
    setDirty(false);

    if (finalise) {
      // Clear the form so coming back here starts a new bill.
      setBillId(undefined);
      setLines([]);
      setNotes("");
      setDetails(emptyDetails());
      setDiscount(0);
      setAvailability({});
      // Stays busy until the bill's page opens, so a second click cannot start anything.
      router.push(`/bills/${result.data.id}`);
      return;
    }
    setPending(false);
    setSaved("Draft saved.");
    if (!billId) becomeDraft(result.data.id);
  }

  /** A new bill has just been saved as a draft: the form carries on as that draft, and the address says so. */
  function becomeDraft(id: string) {
    setBillId(id);
    onAdopt(id);
    window.history.replaceState(null, "", `/bill-generator?bill=${id}`);
  }

  /*
    Start fresh: everything typed is cleared, the draft it was saved as (if
    any) is deleted, and a blank form opens in the same format.
  */
  const [confirmFresh, setConfirmFresh] = useState(false);
  async function startFresh() {
    setPending(true);
    if (billId) {
      const result = await deleteDraft(billId);
      if (!result.ok) {
        setPending(false);
        setConfirmFresh(false);
        return setError(result.error);
      }
    }
    clearAutosave();
    try {
      localStorage.removeItem("bill-autosave:new");
    } catch {}
    // A blank form in the same format. Stays busy until it opens.
    router.replace(`/bill-generator?format=${layout}`);
    // The page was not showing a saved draft, so it has nothing new to send: the form is started again here.
    if (!draft) onLoadLatest();
  }

  /*
    Autosave. Everything typed is kept in this browser until the bill is
    saved, so leaving the page by mistake loses nothing. Coming back offers it
    again. Nothing is written until something is typed, so an old unsaved
    bill is not overwritten by an empty form.
  */
  const autosaveKey = `bill-autosave:${draft?.id ?? "new"}`;
  const snapshotJson = JSON.stringify({ companyId, formatId, billTo, billDate, taxPercent, discount, discountMode, showGstin, details, notes, schedule, transportOnly, lines });
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(autosaveKey, snapshotJson);
      } catch {
        // Storage can be off in private windows; the form still works.
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [dirty, autosaveKey, snapshotJson]);
  const stored = useSyncExternalStore(
    noSubscribe,
    () => {
      try {
        return localStorage.getItem(autosaveKey);
      } catch {
        return null;
      }
    },
    () => null,
  );
  /*
    Saving by itself. Once the bill has a client's name, it is saved as a
    draft a moment after the typing stops (charges can come later), and again after each change, so it
    is there for the team and on any other device. It waits while the client's
    name is being typed (a half-typed name would be saved as a new client) and,
    on a phone, while a sheet is open. A save that is refused (a phone number
    half typed, say) is not shown as a mistake and not tried again until
    something changes; Save draft says what is wrong.
  */
  const [auto, setAuto] = useState<"idle" | "saving" | "failed">("idle");
  const [autoRetry, setAutoRetry] = useState(0);
  const refused = useRef("");
  const latest = useRef(snapshotJson);
  useEffect(() => {
    latest.current = snapshotJson;
  }, [snapshotJson]);
  // Not while Start fresh is asking whether to clear it.
  // A quiet save replaces all saved lines. Never drop a room while its dates are being edited.
  const dateConflict = lines.some((l) => l.kind === "room" && roomDateProblem(details, l));
  const canAutosave = !dateConflict && dirty && !pending && !confirming && !confirmFresh && !stale && auto !== "saving" && billTo.name.trim() !== "";
  const saveQuietly = useEffectEvent(async () => {
    const typingName = document.activeElement instanceof HTMLElement && document.activeElement.id === "client";
    // Sheets exist only on a phone; on a wide screen a line just added counts as "open" but nothing is covering the form.
    const sheetOpen = window.matchMedia(PHONE).matches && Boolean(document.querySelector("[data-phone-sheet-panel=open]"));
    if (typingName || sheetOpen) return setAutoRetry((n) => n + 1);
    const sent = snapshotJson;
    if (refused.current === sent) return;
    setAuto("saving");
    const result = await saveBill(payload(true), false, true);
    if (!result.ok) {
      refused.current = sent;
      setAuto("failed");
      // Someone else changed this draft: fetch theirs so the choice can be offered.
      if (result.conflict) router.refresh();
      return;
    }
    refused.current = "";
    setVersion(result.data.version);
    setAuto("idle");
    // Typed more while it was saving: that is saved next, so the form is still unsaved for now.
    if (latest.current === sent) {
      clearAutosave();
      setDirty(false);
      setSaved("Draft saved.");
    }
    if (!billId) becomeDraft(result.data.id);
  });
  useEffect(() => {
    if (!canAutosave) return;
    const timer = setTimeout(() => void saveQuietly(), 2500);
    return () => clearTimeout(timer);
  }, [canAutosave, snapshotJson, autoRetry]);
  const busy = pending || auto === "saving";

  const [restoreDismissed, setRestoreDismissed] = useState(false);
  const offerRestore = !dirty && !restoreDismissed && stored !== null && stored !== snapshotJson;
  const clearAutosave = () => {
    try {
      localStorage.removeItem(autosaveKey);
    } catch {}
  };
  function restoreAutosave() {
    try {
      const s = JSON.parse(stored ?? "{}");
      if (s.companyId && options.companies.some((c) => c.id === s.companyId)) setCompanyId(s.companyId);
      if (s.formatId) setFormatId(s.formatId);
      if (s.billTo) setBillTo(s.billTo);
      if (typeof s.billDate === "string") setBillDate(s.billDate);
      setTaxPercent(Number(s.taxPercent ?? 0));
      setDiscount(Number(s.discount ?? 0));
      setDiscountMode(s.discountMode === "amount" ? "amount" : "percent");
      setShowGstin(Boolean(s.showGstin));
      setTransportOnly(Boolean(s.transportOnly));
      if (s.details) setDetails({ ...emptyDetails(), ...s.details });
      setNotes(String(s.notes ?? ""));
      setSchedule(Array.isArray(s.schedule) ? s.schedule.map((r: ScheduleRow) => ({ ...r, dueOn: r.dueOn ?? "" })) : []);
      const restored: Line[] = Array.isArray(s.lines) ? s.lines.map((l: Line) => ({ ...l, extra: l.extra ?? "", discountedRate: l.discountedRate ?? 0 })) : [];
      setLines(restored);
      nextId.current = Math.max(0, ...restored.map((l) => l.id)) + 1;
      setDirty(true);
    } catch {
      setRestoreDismissed(true);
    }
  }
  function discardAutosave() {
    clearAutosave();
    setRestoreDismissed(true);
  }

  /** Saved clients whose names look like what was typed, to catch a typo before it becomes a new client. */
  const suggestions =
    matched || billTo.name.trim().length < 3
      ? []
      : options.clients.filter((c) => looksAlike(c.name, billTo.name)).slice(0, 3);

  const paper: PaperData = {
    layout,
    company,
    client: billTo.name.trim() ? billTo : null,
    details,
    logoUrl: company.logoUrl,
    stampUrl: company.stampUrl,
    title: format?.title ?? "",
    number: null,
    billDate,
    lines: lines.map((l) => ({
      key: l.id,
      kind: l.kind,
      description: savedDescription(l, options.rooms.find((r) => r.id === l.roomTypeId)?.label ?? ""),
      checkIn: l.checkIn,
      nights: l.nights,
      quantity: l.quantity,
      rate: l.rate,
      discountedRate: l.kind === "room" && l.discountedRate > 0 ? l.discountedRate : null,
      amount: lineAmount(l),
    })),
    subtotal,
    taxPercent: format?.hasTaxLine ? taxPercent : 0,
    tax,
    discount: discountShown,
    discountPercent: discountMode === "percent" && discount > 0 ? discount : null,
    discountFirst: true,
    roundOff,
    showGstin,
    total,
    notes,
    paid: null,
    stayTimes: true,
    schedule: namedSchedule,
    transportOnly,
  };
  // The charges, grouped: rooms and items, then transport.
  const otherLines = lines.filter((l) => l.kind !== "transport");
  const vehicleLines = lines.filter((l) => l.kind === "transport");
  const hasRooms = lines.some((l) => l.kind === "room");
  const split = chargeSplit(lines.map((l) => ({ kind: l.kind, amount: lineAmount(l) })));

  return (
    // The bottom bar is away on this screen (see MobileTabs), so the room kept for it is taken back.
    <div className="flex min-h-dvh flex-col max-md:-mb-(--tabbar-h)">
      {/* On a phone a mistake is said at the top, above any open sheet. */}
      {error ? (
        <p role="alert" data-phone-error className="fixed inset-x-3 top-3 z-[60] rounded-lg bg-bad px-3 py-2.5 text-body font-medium text-on-ink shadow-lg md:hidden">
          {error}
        </p>
      ) : null}
      <PageHeader
        title={billId ? "Edit draft" : "New bill"}
        description={description}
        back={
          <Link href="/bills" aria-label="Back to Bills" className="grid size-11 place-items-center rounded-lg text-fg-2 active:bg-sunken">
            <ArrowLeft size={20} />
          </Link>
        }
        actions={
          confirmFresh ? (
            <>
              <span className="text-ui text-fg-2">{billId ? "Delete this draft and start again?" : "Clear everything typed?"}</span>
              <Button onClick={() => setConfirmFresh(false)} disabled={busy}>
                Keep
              </Button>
              <Button variant="primary" data-start-fresh-yes onClick={startFresh} disabled={busy}>
                {pending ? "Clearing" : "Yes, start fresh"}
              </Button>
            </>
          ) : billId || dirty ? (
            <>
              {/* Clears the bill, and deletes the draft it was saved as. */}
              <Button variant="ghost" data-start-fresh onClick={() => setConfirmFresh(true)} disabled={busy}>
                Start fresh
              </Button>
              {billId ? (
                <Link
                  href="/bill-generator"
                  className="inline-flex h-11 items-center rounded-md border border-line bg-surface px-3 text-body font-medium text-fg transition-colors duration-150 hover:bg-sunken md:h-9"
                >
                  Start a new bill
                </Link>
              ) : null}
            </>
          ) : null
        }
      />

      {/* Phone: switch between the form and the preview. */}
      <div className="grid grid-cols-2 border-b border-line lg:hidden" role="tablist">
        {(["edit", "preview"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={cx(
              "h-11 border-b-2 text-body font-medium capitalize transition-colors duration-150",
              view === v ? "border-ink text-fg" : "border-transparent text-fg-3",
            )}
          >
            {v}
          </button>
        ))}
      </div>

      <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* ---------- form ---------- */}
        <div className={cx("flex flex-col", view === "preview" && "hidden lg:flex")}>
          <div className="flex-1 space-y-7 p-4 max-md:space-y-5 max-md:bg-canvas max-md:px-3 md:p-6">
            {stale && draft ? (
              <ConflictNotice
                who={draft.changedBy}
                thing="draft"
                onLoadLatest={onLoadLatest}
                onKeepMine={() => {
                  setError("");
                  setVersion(draft.version);
                }}
              />
            ) : null}
            {offerRestore ? (
              <div role="status" data-autosave className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-sunken px-3 py-2">
                <p className="mr-auto text-body text-fg">Unsaved bill found.</p>
                <Button onClick={restoreAutosave}>Restore</Button>
                <Button variant="ghost" onClick={discardAutosave}>
                  Discard
                </Button>
              </div>
            ) : null}

            {/* 1. Which bill */}
            {/* With more than one company, the card says which one the bill is from, so an AN Tours quotation is never mistaken for a Destinytion one. */}
            <PhoneSheet
              card
              title={options.companies.length > 1 ? "Company, format and date" : "Format and date"}
              line={format?.name ?? "Pick a format"}
              sub={[options.companies.length > 1 ? shortCompanyName(company.name) : "", isISODate(billDate) ? `Dated ${fmtDate(billDate)}` : "No date"].filter(Boolean).join(" · ")}
              bodyClassName="md:contents"
            >
            <div className="grid gap-4 sm:grid-cols-3">
              {options.companies.length > 1 ? (
                <Field label="Bill from" htmlFor="company" className="sm:col-span-3">
                  <div className="flex items-center gap-2">
                    <CompanyChip initials={company.initials} color={company.color} size={28} />
                    <Select id="company" value={companyId} onChange={(e) => changeCompany(e.target.value)}>
                      {options.companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                </Field>
              ) : null}
              <Field label="Format" htmlFor="format" className="sm:col-span-2">
                <Select id="format" value={format?.id ?? ""} onChange={(e) => changeFormat(e.target.value)}>
                  {company.formats.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={quote ? "Date" : "Bill date"} htmlFor="billDate">
                <DateInput
                  id="billDate"
                  clearLabel="Clear bill date"
                  value={billDate}
                  onValueChange={(value) => {
                    touch();
                    setBillDate(value);
                  }}
                />
              </Field>
            </div>
            </PhoneSheet>

            {/* 2. Who it is to */}
            <section aria-labelledby="billto-heading" className="space-y-3">
              <h2 id="billto-heading" className="text-body font-semibold text-fg">
                {quote ? "To" : "Billed to"}
              </h2>
              <PhoneSheet
                card
                title={quote ? "To" : "Billed to"}
                line={billTo.name.trim() || "Add the client"}
                empty={!billTo.name.trim()}
                sub={[billTo.phone.trim(), billTo.name.trim() && !matched ? "New client" : ""].filter(Boolean).join(" · ")}
              >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Name" htmlFor="client" className="sm:col-span-2">
                  <Input
                    id="client"
                    list="client-names"
                    autoComplete="off"
                    value={billTo.name}
                    onChange={(e) => changeBillToName(e.target.value)}
                    placeholder="College, company or person"
                  />
                  <datalist id="client-names">
                    {options.clients.map((c) => (
                      <option key={c.id} value={c.name} />
                    ))}
                  </datalist>
                  {suggestions.length ? (
                    <p data-did-you-mean className="text-ui text-fg-2">
                      Did you mean{" "}
                      {suggestions.map((c, i) => (
                        <span key={c.id}>
                          {i ? " or " : ""}
                          <button type="button" onClick={() => changeBillToName(c.name)} className="font-medium text-accent hover:underline">
                            {c.name}
                          </button>
                        </span>
                      ))}
                      ?
                    </p>
                  ) : billTo.name.trim() && !matched ? (
                    <p className="text-ui text-fg-3">New client</p>
                  ) : null}
                </Field>
                <Field label="Address" htmlFor="bt-address" className="sm:col-span-2">
                  <Textarea id="bt-address" rows={2} value={billTo.address} onChange={(e) => setBillToField({ address: e.target.value })} />
                </Field>
                {gstinOptional(layout) ? (
                  <label className="flex items-center gap-2 text-body text-fg sm:col-span-2">
                    <input
                      type="checkbox"
                      id="show-gstin"
                      checked={showGstin}
                      onChange={(e) => {
                        touch();
                        setShowGstin(e.target.checked);
                      }}
                      className="size-4 accent-ink"
                    />
                    Show GSTIN on this {quote ? "quotation" : "bill"}
                  </label>
                ) : null}
                {has("clientGstin") || (gstinOptional(layout) && showGstin) ? (
                  <Field label="GSTIN" htmlFor="bt-gstin">
                    <Input id="bt-gstin" value={billTo.registration} placeholder="If they have one" onChange={(e) => setBillToField({ registration: e.target.value })} />
                  </Field>
                ) : null}
                <Field label="WhatsApp number" htmlFor="bt-phone">
                  <Input
                    id="bt-phone"
                    type="tel"
                    inputMode="tel"
                    placeholder="Not printed"
                    value={billTo.phone}
                    onChange={(e) => setBillToField({ phone: e.target.value })}
                  />
                </Field>
              </div>
              </PhoneSheet>
            </section>

            {/* 3. The booking: typed once, rooms below follow its dates */}
            <section aria-labelledby="details-heading" className="space-y-3">
              <h2 id="details-heading" className="text-body font-semibold text-fg">
                Booking
              </h2>
              <PhoneSheet
                card
                title="Booking"
                line={(transportOnly ? "" : details.hotelName.trim()) || details.bookingRef.trim() || (transportOnly ? "Add the trip" : "Add the booking")}
                empty={(transportOnly || !details.hotelName.trim()) && !details.bookingRef.trim()}
                sub={[
                  !transportOnly && details.hotelName.trim() ? details.bookingRef.trim() : "",
                  isISODate(details.checkIn) && isISODate(details.checkOut) ? `${fmtDate(details.checkIn)} to ${fmtDate(details.checkOut)}` : "",
                  stay && !transportOnly ? `${stay} night${stay === 1 ? "" : "s"}` : "",
                  (has("members") || transportOnly) && details.members.trim() ? `${details.members.trim()} members` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              >
              <div className="grid gap-4 sm:grid-cols-2">
                {has("eventName") ? (
                  <Field label="Event name" htmlFor="d-event" className="sm:col-span-2">
                    <Input id="d-event" value={details.eventName} placeholder="What the enquiry is for" onChange={(e) => setDetail({ eventName: e.target.value })} />
                  </Field>
                ) : null}
                {/* The team: a college sends several, and its bills are listed team by team. Names this client already has are offered, so one team is not typed two ways. */}
                {has("bookingRef") ? (
                  <Field label="Team name" htmlFor="d-ref">
                    <Input
                      id="d-ref"
                      list="team-names"
                      autoComplete="off"
                      value={details.bookingRef}
                      placeholder={layout === "gst" ? "Team or reference" : "Team or person"}
                      onChange={(e) => setDetail({ bookingRef: e.target.value })}
                    />
                    <datalist id="team-names">
                      {(matched ? (options.teams[matched.id] ?? []) : []).map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  </Field>
                ) : null}
                {has("placeOfSupply") ? (
                  <CityPicker value={details.placeOfSupply} onChange={(placeOfSupply) => setDetail({ placeOfSupply })} />
                ) : null}
                {/* A transport-only bill: the trip's dates. */}
                <Field label={transportOnly ? "From" : "Check-in Date"} htmlFor="d-in" className="min-w-0">
                  <DateInput id="d-in" clearLabel="Clear check-in date" className="min-w-0" value={details.checkIn} onValueChange={(value) => setDetail({ checkIn: value })} />
                </Field>
                <Field label={transportOnly ? "To" : "Check-out Date"} htmlFor="d-out" className="min-w-0" hint={stay && !transportOnly ? `${stay} night${stay === 1 ? "" : "s"}` : undefined}>
                  <DateInput id="d-out" clearLabel="Clear check-out date" className="min-w-0" value={details.checkOut} onValueChange={(value) => setDetail({ checkOut: value })} />
                </Field>
                {transportOnly ? null : (
                  <Field label="Hotel Name" htmlFor="d-hotel">
                    <Input id="d-hotel" value={details.hotelName} onChange={(e) => setDetail({ hotelName: e.target.value })} />
                  </Field>
                )}
                {/*
                  No room, meal or transport fields here: they are typed once, as
                  charges below, and the bill's Booking Details are filled in from those.
                */}
                {has("hotelAddress") && !transportOnly ? (
                  <Field label="Hotel address" htmlFor="d-haddr">
                    <Input id="d-haddr" value={details.hotelAddress} onChange={(e) => setDetail({ hotelAddress: e.target.value })} />
                  </Field>
                ) : null}
                {has("members") || transportOnly ? (
                  <Field label="Members" htmlFor="d-members">
                    <Input id="d-members" value={details.members} onChange={(e) => setDetail({ members: e.target.value })} />
                  </Field>
                ) : null}
                {/*
                  The blanks of the fixed notes that have no field of their own. The hotel
                  comes from Hotel Name; the 2nd instalment's date from the payment schedule.
                */}
                {(layout === "proforma" || quote) && !transportOnly ? (
                  <Field label="Occupancy" htmlFor="d-occupancy" hint={quote ? "Prints in the confirmation notes" : "Prints in the notes"}>
                    <Input id="d-occupancy" value={details.rateOccupancy} placeholder="Double" onChange={(e) => setDetail({ rateOccupancy: e.target.value })} />
                  </Field>
                ) : null}
              </div>
              </PhoneSheet>
            </section>

            {/* 4. What is charged */}
            <section aria-labelledby="lines-heading" className="space-y-3">
              <h2 id="lines-heading" className="text-body font-semibold text-fg">
                Charges
              </h2>
              {/* A bill for transport alone: no rooms, and the booking box asks for the trip's dates. Turned on only with no rooms on the bill. */}
              <button
                type="button"
                role="switch"
                id="transport-only"
                aria-checked={transportOnly}
                disabled={!transportOnly && hasRooms}
                onClick={() => {
                  touch();
                  setTransportOnly((on) => !on);
                }}
                className="flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3.5 py-3 text-left max-md:rounded-[12px] disabled:cursor-not-allowed"
              >
                <span className="min-w-0">
                  <span className={cx("block text-body font-semibold", !transportOnly && hasRooms ? "text-fg-3" : "text-fg")}>Transport only</span>
                  <span className="block text-ui text-fg-3">
                    {!transportOnly && hasRooms ? "Remove the rooms to make a transport-only bill." : "A bill for transport alone, no rooms"}
                  </span>
                </span>
                <span
                  aria-hidden
                  className={cx(
                    "relative h-6 w-10 shrink-0 rounded-full transition-colors duration-150",
                    transportOnly ? "bg-ink" : "bg-line-strong",
                    !transportOnly && hasRooms && "opacity-50",
                  )}
                >
                  <span
                    className={cx(
                      "absolute top-0.5 left-0.5 size-5 rounded-full bg-surface shadow-sm transition-transform duration-150",
                      transportOnly && "translate-x-4",
                    )}
                  />
                </span>
              </button>
              {lines.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line-strong px-4 py-5 text-center text-body text-fg-2">
                  {transportOnly ? "Add the vehicles, and anything else you charge for." : "Add rooms, food, transport or anything else you charge for."}
                </p>
              ) : null}
              {otherLines.length ? (
                <ul className={cx("space-y-3", phoneLines)}>
                  {otherLines.map((line) => (
                    <LineEditor
                      key={line.id}
                      line={line}
                      startOpen={line.id === freshLine}
                      rooms={options.rooms}
                      services={options.services}
                      availability={availability[line.id]}
                      booking={details}
                      onChange={(patch, takePrice) => changeLine(line, patch, takePrice)}
                      onRemove={() => removeLine(line.id)}
                    />
                  ))}
                </ul>
              ) : null}
              {vehicleLines.length ? (
                <div data-transport-lines className="space-y-2">
                  {otherLines.length ? <h3 className="text-ui font-semibold text-fg-2 max-md:px-1">Transport</h3> : null}
                  <ul className={cx("space-y-3", phoneLines)}>
                    {vehicleLines.map((line) => (
                      <LineEditor
                        key={line.id}
                        line={line}
                        startOpen={line.id === freshLine}
                        rooms={options.rooms}
                        services={options.services}
                        availability={undefined}
                        booking={details}
                        onChange={(patch, takePrice) => changeLine(line, patch, takePrice)}
                        onRemove={() => removeLine(line.id)}
                      />
                    ))}
                  </ul>
                </div>
              ) : null}
              {/* Rooms are what is billed most, so Add room comes first and stands out; Add transport and Add item are beside it. */}
              <div className="flex flex-wrap gap-2">
                {options.rooms.length && !transportOnly ? (
                  <Button onClick={() => addLine("room")}>
                    <Plus size={16} weight="bold" />
                    Add room
                  </Button>
                ) : null}
                {transportOnly ? null : (
                  <Button variant={options.rooms.length ? "ghost" : "secondary"} onClick={() => addLine("room", true)}>
                    <Plus size={16} weight="bold" />
                    {options.rooms.length ? "Other room" : "Add room"}
                  </Button>
                )}
                <Button variant={transportOnly ? "secondary" : "ghost"} data-add-transport onClick={() => addLine("transport")}>
                  <Plus size={16} weight="bold" />
                  Add transport
                </Button>
                <Button variant="ghost" onClick={() => addLine("other")}>
                  <Plus size={16} weight="bold" />
                  Add item
                </Button>
              </div>
              {/* Phone: the sums, under the charges. On a wide screen the preview beside the form shows them. */}
              {lines.length ? (
                <dl data-phone-sums className={cx("space-y-1.5 px-3.5 py-3 text-body tabular-nums md:hidden", phoneCard)}>
                  {/* Rooms and transport, each, when the bill has both. */}
                  {(split ?? [{ label: "Amount", value: subtotal }]).map((r) => (
                    <div key={r.label} className="flex justify-between gap-3 text-fg-2">
                      <dt>{r.label}</dt>
                      <dd>{inr(r.value)}</dd>
                    </div>
                  ))}
                  {tax > 0 ? (
                    <div className="flex justify-between gap-3 text-fg-2">
                      <dt>GST {taxPercent}%</dt>
                      <dd>{inr(tax)}</dd>
                    </div>
                  ) : null}
                  {discountShown > 0 ? (
                    <div className="flex justify-between gap-3 text-fg-2">
                      <dt>Discount</dt>
                      <dd>- {inr(discountShown)}</dd>
                    </div>
                  ) : null}
                  {roundOff ? (
                    <div data-round-off className="flex justify-between gap-3 text-fg-2">
                      <dt>Round off</dt>
                      <dd>{roundOff < 0 ? `- ${inr(-roundOff)}` : inr(roundOff)}</dd>
                    </div>
                  ) : null}
                  <div className="flex justify-between gap-3 text-[16px] font-semibold text-fg">
                    <dt>Total</dt>
                    <dd>{inr(total)}</dd>
                  </div>
                </dl>
              ) : null}
            </section>

            {/* 5. Tax, discount and note, next to the total */}
            {has("tax") || has("discount") || has("notes") || notes || noteOpen ? (
              <section aria-label="Tax and notes" className={cx("grid gap-4 max-md:gap-0 md:grid-cols-2", phoneLines)}>
                <PhoneSheet
                  className="md:contents"
                  title="GST and discount"
                  line="GST and discount"
                  sub={`GST ${taxPercent || 0}%, ${discountShown > 0 ? `discount ${inr(discountShown)}` : "no discount"}`}
                >
                {has("tax") ? (
                  <Field label="GST %" htmlFor="tax">
                    <Input
                      id="tax"
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      inputMode="decimal"
                      value={taxPercent || ""}
                      placeholder="0"
                      onChange={(e) => {
                        touch();
                        setTaxPercent(toPercent(e.target.value));
                      }}
                      className="tabular-nums"
                    />
                  </Field>
                ) : null}
                {has("discount") ? (
                  <Field
                    label="Discount"
                    htmlFor="discount"
                    hint={
                      discountMode === "percent" && discountShown > 0
                        ? `${inr(discountShown)} off the subtotal`
                        : discountMode === "amount" && discount > subtotal + tax
                          ? "More than the bill. Type a smaller amount."
                          : undefined
                    }
                  >
                    <div className="flex gap-2">
                      <Input
                        id="discount"
                        type="number"
                        min={0}
                        max={discountMode === "percent" ? 100 : undefined}
                        step={discountMode === "percent" ? "0.5" : "0.01"}
                        inputMode="decimal"
                        value={discount || ""}
                        placeholder="0"
                        onChange={(e) => {
                          touch();
                          setDiscount(discountMode === "percent" ? toPercent(e.target.value) : round2(toNumber(e.target.value)));
                        }}
                        className="tabular-nums"
                      />
                      {/* Rupees or a percentage of the subtotal. */}
                      <div role="group" aria-label="Discount in" className="flex shrink-0 rounded-md border border-line p-0.5">
                        {(["amount", "percent"] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            aria-pressed={discountMode === m}
                            data-discount-mode={m}
                            onClick={() => {
                              touch();
                              setDiscountMode(m);
                              // 250 rupees does not become 250%.
                              if (m === "percent") setDiscount((d) => Math.min(d, 100));
                            }}
                            className={cx(
                              "h-10 w-10 rounded text-body font-medium transition-colors duration-150 md:h-8",
                              discountMode === m ? "bg-sunken text-fg" : "text-fg-3 hover:text-fg",
                            )}
                          >
                            {m === "amount" ? "₹" : "%"}
                          </button>
                        ))}
                      </div>
                    </div>
                  </Field>
                ) : null}
                </PhoneSheet>
                {has("notes") || notes || noteOpen ? (
                  <PhoneSheet
                    className="md:contents"
                    title={quote ? "Letter" : layout === "proforma" ? "Payment note" : "Note"}
                    line={notes.trim() ? (quote ? "Letter" : "Note") : quote ? "Add the letter" : "Add a note"}
                    empty={!notes.trim()}
                    sub={notes.trim().replace(/\s+/g, " ").slice(0, 70)}
                  >
                  <Field
                    label={
                      quote ? "Letter" : layout === "proforma" ? "Payment note" : "Note"
                    }
                    htmlFor="notes"
                    className="md:col-span-2"
                  >
                    <Textarea
                      id="notes"
                      rows={quote ? 4 : layout === "proforma" ? 3 : 2}
                      value={notes}
                      onChange={(e) => {
                        touch();
                        setNotes(e.target.value);
                      }}
                    />
                  </Field>
                  </PhoneSheet>
                ) : null}
              </section>
            ) : null}
            {has("notes") || notes || noteOpen ? null : (
              <button type="button" onClick={() => setNoteOpen(true)} className="text-ui text-accent hover:underline">
                Add a note
              </button>
            )}

            {/* 6. Proforma: when each part is paid. Quotation: who signs it */}
            {has("schedule") ? (
              <section aria-labelledby="schedule-heading" className="space-y-3 md:@container">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="schedule-heading" className="text-body font-semibold text-fg">
                    Payment schedule
                  </h2>
                  <p data-schedule-sum className={cx("text-ui tabular-nums", scheduled > 0 && Math.abs(scheduled - total) > 0.004 ? "font-medium text-bad" : "text-fg-3")}>
                    {scheduled > 0 ? `${inr(scheduled)} of ${inr(total)}` : ""}
                  </p>
                </div>
                <ul className={cx("space-y-2 max-md:space-y-0", phoneCard)}>
                  {schedule.map((r, i) => (
                    <PhoneSheet
                      as="li"
                      key={i}
                      data-schedule-row
                      title={instalmentName(i)}
                      line={instalmentName(i)}
                      sub={whenDue(r) || "No due date yet"}
                      right={inr(r.amount)}
                      startOpen={i === freshRow}
                      onRemove={() => {
                        touch();
                        setSchedule((rows) => rows.filter((_, j) => j !== i));
                      }}
                      className="border-b border-line pb-3 last:border-0 max-md:block max-md:pb-0 @2xl:border-0 @2xl:pb-0 grid grid-cols-[minmax(0,1fr)_110px_36px] gap-2 @2xl:grid-cols-[minmax(0,1fr)_110px_180px_minmax(0,1.2fr)_36px] @2xl:items-end"
                      bodyClassName="max-md:space-y-4 md:contents"
                    >
                      {/* On a phone every box has its label; on a wide screen the first row's labels head the columns. */}
                      {/* The name is its place, not typed. On a phone the row's heading already says it. */}
                      <Field label="Instalment" labelClassName={i === 0 ? undefined : "md:hidden"} className="max-md:hidden">
                        <p data-schedule-name className="flex h-10 items-center text-body font-medium text-fg">
                          {instalmentName(i)}
                        </p>
                      </Field>
                      <Field label="Amount" labelClassName={i === 0 ? undefined : "md:hidden"} htmlFor={`sch-${i}-amount`}>
                        <Input
                          id={`sch-${i}-amount`}
                          aria-label="Amount"
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          value={r.amount || ""}
                          placeholder="0"
                          onChange={(e) => setScheduleRow(i, { amount: toNumber(e.target.value) })}
                          className="tabular-nums"
                        />
                      </Field>
                      {/* A date makes Home remind you before it is due; words cover "at check-in". */}
                      <Field label="Due date" labelClassName={i === 0 ? undefined : "md:hidden"} htmlFor={`sch-${i}-date`} className="col-span-full row-start-2 @2xl:col-span-1 @2xl:row-start-auto">
                        <DateInput id={`sch-${i}-date`} aria-label="Due date" clearLabel="Clear installment due date" value={r.dueOn} onValueChange={(value) => setScheduleRow(i, { dueOn: value })} />
                      </Field>
                      <Field label="Or in words" labelClassName={i === 0 ? undefined : "md:hidden"} htmlFor={`sch-${i}-due`} className="col-span-full row-start-3 @2xl:col-span-1 @2xl:row-start-auto">
                        <div className="flex min-w-0 items-center gap-1">
                          <Input id={`sch-${i}-due`} aria-label="When, in words" placeholder="At check-in" className="min-w-0 flex-1" value={r.due} onChange={(e) => setScheduleRow(i, { due: e.target.value })} />
                          {r.due ? (
                            <Button
                              variant="ghost"
                              aria-label={`Clear installment ${i + 1} description`}
                              aria-controls={`sch-${i}-due`}
                              className="w-11 px-0 md:w-9 pointer-coarse:h-11 pointer-coarse:w-11"
                              onClick={(event) => {
                                setScheduleRow(i, { due: "" });
                                if (event.detail === 0) document.getElementById(`sch-${i}-due`)?.focus();
                              }}
                            >
                              <X size={16} aria-hidden="true" />
                            </Button>
                          ) : null}
                        </div>
                      </Field>
                      <Button
                        variant="ghost"
                        aria-label="Remove this instalment"
                        className="px-0 max-md:hidden @2xl:w-9"
                        onClick={() => {
                          touch();
                          setSchedule((rows) => rows.filter((_, j) => j !== i));
                        }}
                      >
                        <Trash size={16} />
                      </Button>
                    </PhoneSheet>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2">
                  <Button
                    onClick={() => {
                      touch();
                      setFreshRow(schedule.length);
                      setSchedule((rows) => [...rows, { label: instalmentName(rows.length), amount: 0, due: "", dueOn: "" }]);
                    }}
                  >
                    <Plus size={16} weight="bold" />
                    Add instalment
                  </Button>
                  {schedule.length && total > 0 ? (
                    <Button
                      variant="ghost"
                      onClick={() => {
                        touch();
                        // Equal parts of the total; the last one takes the paise left over.
                        const part = Math.floor((total / schedule.length) * 100) / 100;
                        setSchedule((rows) =>
                          rows.map((r, i) => ({ ...r, amount: i === rows.length - 1 ? round2(total - part * (rows.length - 1)) : part })),
                        );
                      }}
                    >
                      Split equally
                    </Button>
                  ) : null}
                </div>
              </section>
            ) : null}
            {has("signatory") ? (
              <section aria-labelledby="sign-heading" className="space-y-3">
                <h2 id="sign-heading" className="text-body font-semibold text-fg">
                  Signed by
                </h2>
                <PhoneSheet
                  card
                  title="Signed by"
                  line={details.signName.trim() || "Add who signs it"}
                  empty={!details.signName.trim()}
                  sub={details.signPhone.trim() ? `Mob: ${details.signPhone.trim()}` : ""}
                >
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Booking manager" htmlFor="d-sign-name">
                    <Input id="d-sign-name" value={details.signName} onChange={(e) => setDetail({ signName: e.target.value })} />
                  </Field>
                  <Field label="Mobile" htmlFor="d-sign-phone">
                    <Input id="d-sign-phone" type="tel" inputMode="tel" value={details.signPhone} onChange={(e) => setDetail({ signPhone: e.target.value })} />
                  </Field>
                </div>
                </PhoneSheet>
              </section>
            ) : null}
          </div>

          <div className="sticky bottom-0 z-10 border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-3">
            {error ? (
              <div className="mb-2 max-md:hidden">
                <ErrorText>{error}</ErrorText>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-3 max-md:gap-2">
              <div className="mr-auto min-w-0">
                <p data-save-state className="text-ui text-fg-3">
                  {auto === "saving" ? "Saving" : (auto === "failed" || dateConflict) && dirty ? "Not saved yet" : saved || "Total"}
                </p>
                <p className="text-title font-semibold tracking-tight text-fg tabular-nums">{inr(total)}</p>
              </div>
              {confirming ? (
                <>
                  <p className="basis-full text-ui text-fg-2 sm:basis-auto">
                    {total === 0 ? (
                      <span className="font-medium text-bad">Total is ₹0. </span>
                    ) : null}
                    {layout === "gst" && taxPercent === 0 ? (
                      <span data-gst-warning className="font-medium text-bad">GST is 0%. </span>
                    ) : null}
                    {oddRates.length ? (
                      <span data-rate-warning className="font-medium text-bad">
                        A room rate looks wrong.{" "}
                      </span>
                    ) : null}
                    {has("schedule") && scheduled > 0 && scheduled < total - 0.004 ? (
                      <span data-schedule-warning className="font-medium text-bad">
                        Instalments add up to {inr(scheduled)}, not {inr(total)}.{" "}
                      </span>
                    ) : null}
                    {draft?.replacesNumber && billId === draft.id && format?.countsAsSale ? (
                      <span data-replaces className="font-medium text-fg">
                        Replaces {draft.replacesNumber}, which will be cancelled.{" "}
                      </span>
                    ) : null}
                    It gets a number and can&rsquo;t be edited after.
                  </p>
                  <Button onClick={() => setConfirming(false)} disabled={busy}>
                    Back
                  </Button>
                  <Button variant="primary" data-create onClick={() => save(true)} disabled={busy}>
                    {pending ? "Creating" : `Create ${docWord}`}
                  </Button>
                </>
              ) : (
                <>
                  {/* Where the preview is not beside the form: one tap from the bar, without going up to the tabs. */}
                  <button type="button" data-preview-link onClick={showPreview} className="inline-flex h-11 items-center rounded-md px-2 text-body font-medium text-accent active:bg-sunken lg:hidden">
                    Preview
                  </button>
                  <Button onClick={() => save(false)} disabled={busy}>
                    {pending ? "Saving" : "Save draft"}
                  </Button>
                  <Button variant="primary" data-submit onClick={askToFinalise} disabled={busy}>
                    Submit
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* ---------- preview ---------- */}
        <div className={cx("min-w-0 border-line bg-canvas lg:border-l", view === "edit" && "hidden lg:block")}>
          <div className="p-4 md:p-6 lg:sticky lg:top-0 lg:max-h-dvh lg:overflow-auto">
            {/* Where the preview is a tab of its own, the A4 page is shown whole, shrunk to fit. The PDF link is for a draft with nothing unsaved. */}
            <A4Fit mode={previewMode} pdfUrl={billId && !dirty && auto !== "saving" ? `/api/bills/${billId}?as=pdf&inline=1` : null}>
              <BillPaper data={paper} />
            </A4Fit>
          </div>
          {/* Phone: back to the form from the foot of the preview, at the place it was left. */}
          <div className="sticky bottom-0 flex items-center gap-2 border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
            <PreviewSwitch mode={previewMode} onChange={setPreviewMode} />
            <Button data-back-to-edit className="min-w-0 flex-1" onClick={backToEdit}>
              Back to edit
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function LineEditor({
  line,
  rooms,
  services,
  availability,
  booking,
  onChange,
  onRemove,
  startOpen = false,
}: {
  /** On a phone: open its sheet at once, for a line just added. */
  startOpen?: boolean;
  line: Line;
  rooms: Options["rooms"];
  services: Options["services"];
  availability: StayAvailability | undefined;
  booking: Pick<BookingDetails, "checkIn" | "checkOut">;
  onChange: (patch: Partial<Line>, takePrice?: boolean) => void;
  onRemove: () => void;
}) {
  const p = `line-${line.id}`;
  const room = line.kind === "room";
  const vehicle = line.kind === "transport";
  const stockRoom = room && !line.manual;
  const bookingDates = roomDates(booking.checkIn, booking.checkOut);
  const custom = room && usesCustomDates(booking, line);
  const problem = room ? roomDateProblem(booking, line) : null;
  const checkOut = roomCheckOut(line);
  const bounds = room ? roomDateBounds(booking, line.checkIn) : null;
  const showDates = custom || (bounds && Boolean(problem));
  const amount = room && !line.nights ? "—" : inr(lineAmount(line));
  const changeDates = (start: string, end: string) =>
    onChange({ ...roomDates(start, end), customDates: true }, start !== line.checkIn || line.rate === 0);

  let note: { text: string; bad: boolean } | null = null;
  if (line.kind === "room" && line.manual) {
    note = { text: "Not from inventory", bad: false };
  } else if (line.kind === "room" && availability) {
    if (availability.left === null) {
      note = { text: "No rooms are held for these nights.", bad: true };
    } else if (availability.stopped) {
      note = { text: "On stop sale for these nights.", bad: true };
    } else if (availability.left < line.quantity) {
      note = {
        text: availability.left <= 0 ? "Sold out for these nights." : `Only ${availability.left} left for these nights.`,
        bad: true,
      };
    } else {
      note = { text: `${availability.left} of ${availability.held} left for these nights.`, bad: false };
    }
  }

  // What the line reads as on a phone, before it is opened.
  const named =
    (stockRoom ? rooms.find((r) => r.id === line.roomTypeId)?.label : line.description.split("\n")[0])?.trim() ||
    // A room typed by hand needs no type: it prints as "Room".
    (room && line.manual ? ROOM_WITHOUT_TYPE : "");
  const counted = room
    ? `${line.quantity || 0} room${line.quantity === 1 ? "" : "s"} × ${line.nights || 0} night${line.nights === 1 ? "" : "s"} × ${inr(chargedRate(line))}${line.discountedRate > 0 ? " (disc.)" : ""}`
    : vehicle
      ? [
          line.extra.trim(),
          `${line.quantity || 0} vehicle${line.quantity === 1 ? "" : "s"} × ${line.nights || 0} day${line.nights === 1 ? "" : "s"} × ${inr(line.rate)}`,
        ].filter(Boolean).join(" · ")
      : `${line.quantity || 0} × ${inr(line.rate)}${line.nights > 1 ? ` × ${line.nights} days` : ""}`;

  return (
    <PhoneSheet
      as="li"
      data-line-kind={room ? (line.manual ? "typed-room" : "room") : vehicle ? "transport" : "item"}
      title={room ? "Room" : vehicle ? "Transport" : "Item"}
      line={named || (room ? "Add the room" : vehicle ? "Add the vehicle" : "Add the item")}
      empty={!named}
      sub={problem?.message ?? (note?.bad ? note.text : counted)}
      bad={Boolean(problem || note?.bad)}
      right={amount}
      startOpen={startOpen}
      onRemove={onRemove}
      className="md:@container md:rounded-lg md:border md:border-line md:p-3"
    >
      {/* Laid out by the width of this card, not of the screen: beside the preview the form is narrow even on a wide screen. */}
      <div
        className={cx(
          "grid grid-cols-2 gap-3 @xl:items-end",
          room
            ? "@xl:grid-cols-[110px_minmax(0,1fr)_minmax(0,1fr)_36px]"
            : "grid-cols-3 @xl:grid-cols-[90px_90px_140px_minmax(0,1fr)_36px]",
        )}
      >
        {stockRoom ? (
          <Field label="Room" htmlFor={`${p}-room`} className="col-span-full">
            <Select
              id={`${p}-room`}
              value={line.roomTypeId}
              onChange={(e) => onChange({ roomTypeId: e.target.value }, true)}
            >
              <option value="">{rooms.length ? "Pick a room" : "No rooms in inventory yet"}</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        {room && line.manual ? (
          <Field label="Room type (optional)" htmlFor={`${p}-desc`} className="col-span-full">
            <Input
              id={`${p}-desc`}
              value={line.description}
              onChange={(e) => onChange({ description: e.target.value })}
              placeholder="Deluxe Room"
            />
          </Field>
        ) : null}

        {room ? (
          <Field label="Sharing and meals" htmlFor={`${p}-extra`} className="col-span-full">
            <Input
              id={`${p}-extra`}
              value={line.extra}
              onChange={(e) => onChange({ extra: e.target.value })}
              placeholder="Triple sharing, breakfast"
            />
          </Field>
        ) : null}

        {vehicle ? (
          <>
            <Field label="Vehicle" htmlFor={`${p}-desc`} className="col-span-full">
              <Input
                id={`${p}-desc`}
                value={line.description}
                onChange={(e) => onChange({ description: e.target.value })}
                placeholder="Innova Crysta"
              />
            </Field>
            <Field label="Trip (optional)" htmlFor={`${p}-trip`} className="col-span-full">
              <Input
                id={`${p}-trip`}
                value={line.extra}
                onChange={(e) => onChange({ extra: e.target.value })}
                placeholder="Airport pick-up and drop"
              />
            </Field>
          </>
        ) : null}

        {!room && !vehicle ? (
          <>
            {services.length ? (
              <Field label="Saved service" htmlFor={`${p}-service`} className="col-span-full">
                <Select
                  id={`${p}-service`}
                  value=""
                  onChange={(e) => {
                    const s = services.find((x) => x.id === e.target.value);
                    if (!s) return;
                    onChange({
                      description: s.details ? `${s.name}\n${s.details}` : s.name,
                      rate: s.rate || line.rate,
                    });
                  }}
                >
                  <option value="">Pick a saved service</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.rate ? `${s.name}, ${inr(s.rate)}` : s.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label="Item" htmlFor={`${p}-desc`} className="col-span-full">
              <Textarea
                id={`${p}-desc`}
                rows={Math.min(Math.max(line.description.split("\n").length, 2), 8)}
                value={line.description}
                onChange={(e) => onChange({ description: e.target.value })}
                placeholder="For example: Airport transfer"
              />
            </Field>
          </>
        ) : null}

        {showDates ? (
          <div className="col-span-full grid grid-cols-2 gap-x-2 gap-y-1">
            <Field label="Check-in" htmlFor={`${p}-in`} className="min-w-0">
              <DateInput
                id={`${p}-in`}
                clearLabel="Clear room check-in date"
                value={line.checkIn}
                disabled={!bounds}
                min={bounds?.first}
                max={bounds?.last}
                aria-invalid={problem?.field === "in"}
                aria-describedby={problem?.field === "in" ? `${p}-date-error` : undefined}
                onValueChange={(value) => changeDates(value, checkOut)}
              />
            </Field>
            <Field label="Check-out" htmlFor={`${p}-out`} className="min-w-0">
              <DateInput
                id={`${p}-out`}
                clearLabel="Clear room check-out date"
                value={checkOut}
                disabled={!bounds}
                min={bounds?.earliestEnd}
                max={bounds?.latestEnd}
                aria-invalid={problem?.field === "out"}
                aria-describedby={problem?.field === "out" ? `${p}-date-error` : undefined}
                onValueChange={(value) => changeDates(line.checkIn, value)}
              />
            </Field>
            <output id={`${p}-nights`} htmlFor={`${p}-in ${p}-out`} className="col-span-full text-ui text-fg-3">
              {line.nights ? `${line.nights} night${line.nights === 1 ? "" : "s"}` : "Nights —"}
            </output>
          </div>
        ) : null}

        <Field label={room ? "Rooms" : vehicle ? "Vehicles" : "Qty"} htmlFor={`${p}-qty`}>
          <Input
            id={`${p}-qty`}
            type="number"
            min={1}
            inputMode="numeric"
            value={line.quantity || ""}
            onChange={(e) =>
              onChange({
                quantity: room || vehicle ? Math.floor(toNumber(e.target.value)) : toNumber(e.target.value),
              })
            }
            className="tabular-nums"
          />
        </Field>

        {!room ? (
          <Field label="Days" htmlFor={`${p}-days`}>
            <Input
              id={`${p}-days`}
              type="number"
              min={1}
              inputMode="numeric"
              value={line.nights || ""}
              onChange={(e) => onChange({ nights: Math.max(Math.floor(toNumber(e.target.value)), 0) })}
              className="tabular-nums"
            />
          </Field>
        ) : null}

        <Field label={vehicle ? "Rate per day" : "Rate"} htmlFor={`${p}-rate`}>
          <Input
            id={`${p}-rate`}
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={line.rate || ""}
            placeholder="0"
            onChange={(e) => onChange({ rate: round2(toNumber(e.target.value)) })}
            className="tabular-nums"
          />
        </Field>

        {/* A room's rate after the event's discount. Optional: when set, the amount uses it; the bill prints both. */}
        {room ? (
          <Field label="Disc. rate" htmlFor={`${p}-disc`}>
            <Input
              id={`${p}-disc`}
              type="number"
              min={0}
              step="0.01"
              inputMode="decimal"
              value={line.discountedRate || ""}
              placeholder="Optional"
              onChange={(e) => onChange({ discountedRate: round2(toNumber(e.target.value)) })}
              className="tabular-nums"
            />
          </Field>
        ) : null}

        {/* Keeps Remove at the far right on wide screens. */}
        {!room ? <span aria-hidden className="hidden @xl:block" /> : null}

        <Button
          variant="ghost"
          onClick={onRemove}
          aria-label="Remove this line"
          className="col-span-full px-0 max-md:hidden @xl:col-span-1 @xl:w-9"
        >
          <Trash size={16} />
          <span className="@xl:hidden">Remove</span>
        </Button>
      </div>

      {problem ? (
        <p id={`${p}-date-error`} className="mt-2 text-ui font-medium text-bad" aria-live="polite">
          {problem.message}
        </p>
      ) : null}
      {bounds ? (
        <p data-room-dates className="mt-2 text-ui text-fg-3">
          {custom ? (
            <>
              Its own dates.{" "}
              <button
                type="button"
                onClick={() => onChange({ ...bookingDates, customDates: false }, line.rate === 0)}
                className="font-medium text-accent hover:underline"
              >
                Use the booking dates
              </button>
            </>
          ) : (
            <>
              {fmtDate(booking.checkIn)} to {fmtDate(booking.checkOut)}, {bookingDates.nights} night
              {bookingDates.nights > 1 ? "s" : ""}, as booked.{" "}
              {showDates ? null : (
                <button type="button" onClick={() => onChange({ customDates: true })} className="inline-flex items-center font-medium text-accent hover:underline pointer-coarse:min-h-10">
                  Different dates?
                </button>
              )}
            </>
          )}
        </p>
      ) : null}

      {stockRoom && oddRate(line.rate, availability?.price) ? (
        <p data-odd-rate className="mt-2 text-ui font-medium text-bad">
          Usual rate {inr(availability?.price ?? 0)}. Check this.
        </p>
      ) : null}
      <div className="mt-2 flex items-baseline justify-between gap-3 text-ui">
        <span className={note?.bad ? "font-medium text-bad" : "text-fg-3"}>{note?.text ?? ""}</span>
        <span className="text-fg-2 tabular-nums">
          Amount <span className="font-medium text-fg">{amount}</span>
        </span>
      </div>
    </PhoneSheet>
  );
}

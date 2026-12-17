import { addDays, fmtDateLong, inr, isISODate, round2 } from "./format";

/*
  One description of a bill, made the same way for the screen, the PDF and the
  Word file, so all three always agree. The layouts follow the user's own
  formats: the GST bill (with CGST and SGST), the Non-GST bill, the Proforma
  Invoice and the Quotation. GST and Non-GST bills are both titled "Invoice".
*/

export type Layout = "gst" | "non-gst" | "proforma" | "quotation";

export const LAYOUTS: { key: Layout; label: string }[] = [
  { key: "gst", label: "GST bill" },
  { key: "non-gst", label: "Non-GST bill" },
  { key: "proforma", label: "Proforma Invoice" },
  { key: "quotation", label: "Quotation" },
];

/** The letter on the user's own Quotation, put in the notes of a new quotation to edit as needed. Proofread at the user's request. */
export const QUOTATION_NOTE =
  "Greetings!\n\nDear Team,\nThis is with reference to your enquiry. Below is the quotation for your accommodation arrangements.";

/** The letter as it was before it was proofread: drafts started then still carry it, and it counts as not typed. */
export const OLD_QUOTATION_NOTE =
  "Greetings!!!\n\nDear Team,\nThis is with reference to your enquiry. Below is the Quotation for your accommodation arrangements.";

export const asLayout = (value: unknown): Layout =>
  value === "non-gst" || value === "proforma" || value === "quotation" ? value : "gst";

/** Layouts whose items table puts the rate before the number and days, as on the user's proforma and quotation. */
export const rateFirst = (layout: Layout) => layout === "proforma" || layout === "quotation";

/**
 * One instalment of a quotation's payment schedule: a name, an amount, and
 * when it is due, as a date (`dueOn`) or in words (`due`, "At check-in").
 */
export type ScheduleRow = { label: string; amount: number; due: string; dueOn: string };

/** The schedule on the user's own Quotation; amounts and dates are filled in on each quotation. */
export const defaultSchedule = (): ScheduleRow[] => [
  { label: "1st Installment", amount: 0, due: "For the confirmation of your booking", dueOn: "" },
  { label: "2nd Installment", amount: 0, due: "1 month before check-in", dueOn: "" },
  { label: "3rd Installment", amount: 0, due: "At the time of check-in", dueOn: "" },
];

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/**
 * What an instalment is called: by its place, "1st Installment", "2nd
 * Installment", "3rd Installment". It is never typed, at the user's request,
 * so every document and screen words it the same way. (Plans saved before
 * this keep the names they were given.)
 */
export const instalmentName = (index: number) => `${ordinal(index + 1)} Installment`;

/** When an instalment is due, in words: "by 3 Dec 2026", or what was typed. */
export const whenDue = (r: Pick<ScheduleRow, "due" | "dueOn">) => (isoDate(r.dueOn) ? `by ${fmtDateLong(r.dueOn)}` : r.due);

const isoDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export type PlanRow = ScheduleRow & {
  /** What has come in against this instalment. */
  received: number;
  state: "received" | "part" | "due" | "overdue";
};

/**
 * The payment plan against what has been received: money received is counted
 * against the instalments in order, so the 1st is paid first. An unpaid
 * instalment whose date has passed is overdue.
 */
export function planStatus(schedule: ScheduleRow[], received: number, today: string): PlanRow[] {
  let left = Math.max(round2(received), 0);
  return schedule.map((r) => {
    const got = round2(Math.min(left, Math.max(r.amount, 0)));
    left = round2(left - got);
    const full = r.amount > 0 && got >= r.amount - 0.004;
    const state: PlanRow["state"] = full
      ? "received"
      : got > 0
        ? "part"
        : isoDate(r.dueOn) && r.dueOn < today
          ? "overdue"
          : "due";
    return { ...r, received: got, state };
  });
}

/**
 * A quotation's payment plan as printed: each instalment with its status, and
 * one line above it. Before any payment: the advance needed to confirm. After:
 * what has been received and the balance.
 */
export function planSummary(doc: Pick<BillDoc, "schedule" | "paid" | "today" | "total" | "payments">) {
  const paid = doc.paid ?? 0;
  const rows = planStatus(scheduleShown(doc.schedule), paid, doc.today ?? "");
  // A booking confirmation lists its payments, with the totals, under the plan: no need to say it twice.
  const line = doc.payments?.length
    ? null
    : paid > 0.004
      ? `Received so far ${inr(paid)} of ${inr(doc.total)}. Balance ${inr(Math.max(round2(doc.total - paid), 0))}.`
      : rows[0]?.amount > 0
        ? `Advance needed to confirm your booking: ${inr(rows[0].amount)} (${rows[0].label || "1st Installment"}).`
        : null;
  return { rows, line };
}

/** An instalment's status in words, for the documents: "Received", "Due by 3 Dec 2026", "Overdue (was due 3 Dec 2026)". */
export function planWords(r: PlanRow) {
  if (r.state === "received") return "Received";
  if (r.state === "part") {
    const rest = `${inr(r.received)} received, ${inr(round2(r.amount - r.received))} due`;
    return isoDate(r.dueOn) ? `${rest} by ${fmtDateLong(r.dueOn)}` : r.due ? `${rest} (${r.due})` : rest;
  }
  if (r.state === "overdue") return `Overdue (was due ${fmtDateLong(r.dueOn)})`;
  const when = whenDue(r);
  return when ? (isoDate(r.dueOn) ? `Due ${when}` : when) : "Due";
}

/** A schedule from a bill's stored data, with anything malformed dropped. */
export function readSchedule(data: unknown): ScheduleRow[] {
  const raw = data && typeof data === "object" ? (data as Record<string, unknown>).schedule : null;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object")
    .map((r) => ({
      label: typeof r.label === "string" ? r.label : "",
      amount: Number.isFinite(Number(r.amount)) ? Number(r.amount) : 0,
      due: typeof r.due === "string" ? r.due : "",
      dueOn: isoDate(r.dueOn) ? r.dueOn : "",
    }));
}

/** The schedule rows worth printing: those with a name, an amount or a due note. */
export const scheduleShown = (rows: ScheduleRow[] | undefined) =>
  (rows ?? []).filter((r) => r.label.trim() || r.due.trim() || r.dueOn || r.amount > 0);

/*
  What each of the user's formats asks for, taken from the Word files. The
  Bill Generator shows only these fields for the chosen format, and the bill
  prints only these.
*/
export type FormatField =
  | "bookingRef"
  | "placeOfSupply"
  | "clientGstin"
  | "hotelName"
  | "hotelAddress"
  | "checkIn"
  | "checkOut"
  | "members"
  | "rooms"
  | "occupancy"
  | "mealPlan"
  | "transport"
  | "tax"
  | "discount"
  | "notes"
  /** Quotation: the event the enquiry is for. */
  | "eventName"
  /** Proforma: instalments, each with an amount and when it is due, typed while it is made. */
  | "schedule"
  /** Quotation: the booking manager signing it, with a mobile number. */
  | "signatory";

/*
  Rooms, sharing, food and transport are not asked for here: they are typed
  once, as charges, and the printed Booking Details box is filled in from
  those (see stayFromLines). The "rooms", "occupancy", "mealPlan" and
  "transport" fields stay only so bills saved before this still print.
*/
const FORMAT_FIELDS: Record<Layout, FormatField[]> = {
  // Discount is on every format at the user's request; it prints only when one is given.
  gst: ["bookingRef", "placeOfSupply", "clientGstin", "hotelName", "checkIn", "checkOut", "tax", "discount"],
  // GST is on the Non-GST bill too, at the user's request: a GST line prints only when a rate is given.
  "non-gst": ["bookingRef", "placeOfSupply", "hotelName", "checkIn", "checkOut", "members", "tax", "discount"],
  // Instalments are typed on the proforma while it is made, at the user's request.
  proforma: ["bookingRef", "clientGstin", "hotelName", "hotelAddress", "checkIn", "checkOut", "members", "tax", "discount", "notes", "schedule"],
  // No payment plan on a quotation's form, at the user's request: one is agreed after the advance. Ones issued with a plan still print it.
  quotation: ["bookingRef", "eventName", "hotelName", "checkIn", "checkOut", "members", "tax", "discount", "notes", "signatory"],
};

/*
  The team: one college (the client) often sends several teams, each with its
  own documents. The team's name is typed as the booking reference on every
  format, so a college's bills can be listed team by team. The GST bill prints
  it as "Booking Ref"; the others print it above the client's name.
*/
export const teamAboveClient = (layout: Layout, details: BookingDetails) => layout !== "gst" && Boolean(details.bookingRef.trim());

/** Whether a format has this field. */
export const hasField = (layout: Layout, field: FormatField) => FORMAT_FIELDS[layout].includes(field);

/** Layouts that print a payment schedule when they have one: a quotation (its plan) and a proforma (its instalments). */
export const printsSchedule = (layout: Layout) => layout === "quotation" || layout === "proforma";

/*
  The user runs two tracks: GST clients get a Proforma then a GST bill, both
  showing the GSTINs; other clients get a Quotation then a Non-GST bill, where
  the GSTIN is left off unless ticked to show.
*/
/** Formats that leave the GSTIN off unless "Show GSTIN" is ticked. */
export const gstinOptional = (layout: Layout) => layout === "non-gst" || layout === "quotation";

/** Whether the company's GSTIN prints: always on the GST track, only when ticked on the other. */
export const showsCompanyGstin = (doc: { layout: Layout; showGstin?: boolean }) => !gstinOptional(doc.layout) || Boolean(doc.showGstin);

/** Whether the client's GSTIN prints: where the format asks for it, or when ticked to show on the other track. */
export const showsClientGstin = (doc: { layout: Layout; showGstin?: boolean }) =>
  hasField(doc.layout, "clientGstin") || (gstinOptional(doc.layout) && Boolean(doc.showGstin));

/** The bill each document becomes on its track: a proforma a GST bill, a quotation a Non-GST bill. */
export const convertsTo = (layout: Layout): Layout | null =>
  layout === "proforma" ? "gst" : layout === "quotation" ? "non-gst" : null;

/** The booking a bill is for, as typed on the Bill Generator. Every field may be empty. */
export type BookingDetails = {
  /** Team or person the booking is for, printed as Booking Ref. */
  bookingRef: string;
  /** State, for the GST bill. */
  placeOfSupply: string;
  hotelName: string;
  hotelAddress: string;
  checkIn: string;
  checkOut: string;
  members: string;
  rooms: string;
  occupancy: string;
  /** Food facility or meal plan. */
  mealPlan: string;
  transport: string;
  /** Proforma: the 2nd instalment is due by this date, for its fixed notes. A quotation takes it from its schedule. */
  payBy: string;
  /** Proforma and quotation: the occupancy the rates are for ("Double"), for the fixed notes. */
  rateOccupancy: string;
  /** Quotation: the event the enquiry is for. */
  eventName: string;
  /** Quotation: who signs it, and their mobile. */
  signName: string;
  signPhone: string;
};

export const emptyDetails = (): BookingDetails => ({
  bookingRef: "",
  placeOfSupply: "",
  hotelName: "",
  hotelAddress: "",
  checkIn: "",
  checkOut: "",
  members: "",
  rooms: "",
  occupancy: "",
  mealPlan: "",
  transport: "",
  payBy: "",
  rateOccupancy: "",
  eventName: "",
  signName: "",
  signPhone: "",
});

/** Reads booking details from a bill's stored data, whatever is missing left empty. */
export function readDetails(data: unknown): BookingDetails {
  const d = (data && typeof data === "object" ? (data as Record<string, unknown>).details : null) ?? {};
  const out = emptyDetails();
  for (const key of Object.keys(out) as (keyof BookingDetails)[]) {
    const v = (d as Record<string, unknown>)[key];
    if (typeof v === "string") out[key] = v;
  }
  return out;
}

export type DocCompany = {
  name: string;
  initials: string;
  color: string;
  /** How a quotation or booking confirmation looks: "classic" or "band". Older snapshots have none: classic. */
  docStyle?: string;
  address: string;
  registration: string;
  email: string;
  phone: string;
  bankDetails: string;
  terms: string;
};

export type DocClient = {
  name: string;
  address: string;
  registration: string;
  contact: string;
  phone: string;
};

export type DocLine = {
  key: string | number;
  /** "transport" is a vehicle hired for the trip: it prints in its own Transportation Charges table. */
  kind: "room" | "other" | "transport";
  description: string;
  checkIn: string;
  /** Nights for a room, days for any other item. */
  nights: number;
  quantity: number;
  rate: number;
  /** Room: the rate after the event's discount, when it has one; the amount was worked out from it. */
  discountedRate?: number | null;
  amount: number;
};

export type BillDoc = {
  layout: Layout;
  title: string;
  number: string | null;
  billDate: string;
  company: DocCompany;
  client: DocClient | null;
  details: BookingDetails;
  lines: DocLine[];
  subtotal: number;
  taxPercent: number;
  tax: number;
  /** The discount in rupees. */
  discount: number;
  /** Non-GST bill only: print the GSTINs (company's and client's) anyway, when ticked. */
  showGstin?: boolean;
  /** When the discount was given as a percentage, that percentage, for the printed label. */
  discountPercent?: number | null;
  /** The discount came off before GST (every bill made now); unset on bills issued before, which took it off after. */
  discountFirst?: boolean;
  total: number;
  notes: string;
  cancelled?: boolean;
  /** What a cancelled document is stamped with: "Cancelled", or "Declined" / "Revised" for a quotation or proforma. */
  cancelledLabel?: string;
  /**
   * What has been received on it. Null on a draft. On a quotation or proforma,
   * the payments recorded against it: once there is one, the booking is confirmed.
   */
  paid?: number | null;
  /** Quotation: the payment schedule. */
  schedule?: ScheduleRow[];
  /**
   * What rounding the total to the nearest rupee added (0.50) or took off
   * (-0.30). Set on bills made since totals are rounded; older ones have none
   * and print their total as it was.
   */
  roundOff?: number;
  /** Today, in India, to tell which instalments are overdue. */
  today?: string;
  /**
   * Print the standard check-in and check-out times in the notes. On for a
   * draft and for every document issued since the line was added; a document
   * issued before that keeps the notes it was issued with.
   */
  stayTimes?: boolean;
  /**
   * A booking confirmation: the payments received on the quotation, oldest
   * first, up to the one this confirmation is for. `paid` is their sum.
   */
  payments?: DocPayment[];
  /** Which confirmation this is: 1 for the first payment, 2 for the second, and so on. */
  confirmationNo?: number | null;
  /** The date of the payment this confirmation is for. */
  confirmedOn?: string;
  /**
   * A bill for transport alone: no rooms and no hotel. Its booking details
   * are the trip's (From, To, Members). It keeps its normal number and title.
   */
  transportOnly?: boolean;
};

/*
  Transport. Vehicles hired for the trip are typed as their own charges (the
  vehicle, the trip, how many vehicles, days and the rate per day) and print in
  a table of their own, "Transportation Charges", under the rooms. One GST
  rate covers the whole bill, as before.
*/
export const TRANSPORT_HEADING = "Transportation Charges";

export const isTransport = (l: Pick<DocLine, "kind">) => l.kind === "transport";

/** The lines of the main charges table: rooms and other items, not transport. */
export const chargeLines = (doc: Pick<BillDoc, "lines">) => doc.lines.filter((l) => !isTransport(l));

/** The lines of the Transportation Charges table. */
export const transportLines = (doc: Pick<BillDoc, "lines">) => doc.lines.filter(isTransport);

/** Whether the main charges table prints: when it has lines, or when there is no transport either (it then says "No items yet"). */
export const printsCharges = (doc: Pick<BillDoc, "lines">) => chargeLines(doc).length > 0 || transportLines(doc).length === 0;

/** Column headings of the Transportation Charges table, in the same order as the layout's own table. */
export function transportColumns(layout: Layout) {
  return { item: "Vehicle / Trip", qty: "Vehicles", days: "No. of Days", rate: rateFirst(layout) ? "Rate per Day (₹)" : "Rate/Day (₹)", amount: layout === "proforma" ? "Total (₹)" : "Amount (₹)" };
}

/**
 * The two parts of the subtotal, when a bill has both rooms (or items) and
 * transport: "Accommodation" and "Transportation", printed above it. Null
 * when it has only one of them.
 */
export function chargeSplit(lines: Pick<DocLine, "kind" | "amount">[]) {
  const transport = lines.filter(isTransport);
  const rest = lines.filter((l) => !isTransport(l));
  if (!transport.length || !rest.length) return null;
  const sum = (ls: typeof lines) => round2(ls.reduce((s, l) => s + l.amount, 0));
  return [
    { label: rest.some((l) => l.kind === "room") ? "Accommodation" : "Other charges", value: sum(rest) },
    { label: "Transportation", value: sum(transport) },
  ];
}

/** The heading of the booking details box: a transport-only bill has a trip, not a stay. */
export function detailsHeading(doc: Pick<BillDoc, "layout" | "details" | "transportOnly">) {
  const head = doc.transportOnly ? "Trip Details" : "Booking Details";
  const event = doc.details.eventName.trim();
  return doc.layout === "quotation" && event ? `${head} – ${event}` : head;
}

/**
 * The heading of the discounted-rate column, in full: "Discount for Baja 2027"
 * from the event name, or "Discounted rate" without one. Null when no room on
 * the bill has a discounted rate: the table is then as it always was.
 */
export function discountColumn(doc: Pick<BillDoc, "lines" | "details">) {
  if (!doc.lines.some((l) => l.kind === "room" && (l.discountedRate ?? 0) > 0)) return null;
  const event = doc.details.eventName.trim();
  return event ? `Discount for ${event}` : "Discounted rate";
}

/** A line's discounted rate for that column, or null ("–") when it has none. */
export const discountedRateOf = (l: DocLine) => (l.kind === "room" && (l.discountedRate ?? 0) > 0 ? l.discountedRate! : null);

/** A payment received on a quotation, as printed on its booking confirmation. */
export type DocPayment = { paidOn: string; mode: string; reference: string; amount: number };

/**
 * The "Payments received" block of a booking confirmation: each payment up to
 * this confirmation, what has been received in all and the balance. Null when
 * it has none (a quotation not yet paid on, any other document).
 */
export function paymentsReceived(doc: Pick<BillDoc, "layout" | "paid" | "cancelled" | "payments" | "total">) {
  if (!isBookingConfirmation(doc) || !doc.payments?.length) return null;
  const rows = doc.payments.map((p, i) => ({
    no: i + 1,
    date: fmtDateLong(p.paidOn),
    by: [p.mode, p.reference].map((v) => v.trim()).filter(Boolean).join(" · "),
    amount: p.amount,
  }));
  const received = round2(doc.payments.reduce((sum, p) => sum + p.amount, 0));
  const balance = Math.max(round2(doc.total - received), 0);
  return { rows, received, balance, balanceLabel: balance > 0.004 ? "Balance due" : "Fully paid" };
}

/** "2 · 20 Dec 2026": which confirmation this is and the date of its payment, printed by the booking number. */
export function confirmationLine(doc: Pick<BillDoc, "confirmationNo" | "confirmedOn">) {
  if (!doc.confirmationNo) return null;
  return doc.confirmedOn ? `${doc.confirmationNo} · ${fmtDateLong(doc.confirmedOn)}` : String(doc.confirmationNo);
}

/** Days between check-in and check-out, or 0 when either is missing. */
export function stayDays(checkIn: string, checkOut: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) return 0;
  const days = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000);
  return days > 0 ? days : 0;
}

/** CGST and SGST are each half of the tax, as on the GST bill. */
export function gstSplit(tax: number, taxPercent: number) {
  const cgst = round2(tax / 2);
  return { rate: round2(taxPercent / 2), cgst, sgst: round2(tax - cgst) };
}

/** The GST bill's tax table: CGST and SGST on the subtotal, then their total. */
export function gstTable(doc: BillDoc) {
  const g = gstSplit(doc.tax, doc.taxPercent);
  return [
    { type: "CGST", rate: `${g.rate}%`, taxable: taxableAmount(doc), amount: g.cgst },
    { type: "SGST", rate: `${g.rate}%`, taxable: taxableAmount(doc), amount: g.sgst },
    { type: "Total GST", rate: `${round2(doc.taxPercent)}%`, taxable: null as number | null, amount: doc.tax },
  ];
}

/** Each room prints its own stay below its name and description. */
export function splitDescription(line: DocLine) {
  const [first, ...rest] = line.description.split("\n");
  const details = rest.join("\n").trim();
  const { checkIn, nights } = line;
  let stay = "";
  if (line.kind === "room" && isISODate(checkIn) && Number.isInteger(nights) && nights > 0 && nights <= stayDays(checkIn, "9999-12-31")) {
    // Reject impossible calendar dates that JavaScript rolls into the following month.
    const out = addDays(checkIn, nights);
    if (addDays(checkIn, 0) === checkIn) stay = `${fmtDateLong(checkIn)} to ${fmtDateLong(out)}`;
  }
  return { name: first || "New item", details, stay };
}

/** Days to print for a line: always for a room; for anything else only when it is charged per day. */
export const daysShown = (line: DocLine) => (line.nights > 1 || (line.kind !== "other" && line.nights === 1) ? String(line.nights) : "-");

/** "GSTIN: 23AERPU4151P1ZR", unless the number is already written with its label. */
export function gstinLine(value: string) {
  const v = value.trim();
  if (!v) return "";
  return /^(gst|gstin|pan|reg)/i.test(v) ? v : `GSTIN: ${v}`;
}

/** Booking Details shows the room count and the names of other charges. */
export function stayFromLines(lines: DocLine[]) {
  // A line with nothing typed or picked yet says nothing about the stay.
  const named = lines.filter((l) => l.description.split("\n")[0].trim());
  const rooms = named
    .filter((l) => l.kind === "room" && Number.isInteger(l.quantity) && l.quantity > 0)
    .reduce((sum, l) => sum + l.quantity, 0);
  const extras = named.filter((l) => l.kind === "other").map((l) => splitDescription(l).name);
  return { rooms: rooms ? String(rooms) : "", extras: extras.join(", ") };
}

/** The booking details worth printing, in the order the formats list them. */
export function detailRows(doc: BillDoc): [string, string][] {
  const d = doc.details;
  const days = stayDays(d.checkIn, d.checkOut);
  const has = (f: FormatField) => hasField(doc.layout, f);
  const quote = doc.layout === "quotation";
  // Bills saved before rooms and facilities came from the charges keep what was typed for them.
  const typed = Boolean(d.rooms.trim() || d.occupancy.trim() || d.mealPlan.trim() || d.transport.trim());
  const fromLines = stayFromLines(doc.lines);
  if (doc.transportOnly) {
    const trip: [string, string][] = [
      ["From", d.checkIn ? fmtDateLong(d.checkIn) : ""],
      ["To", d.checkOut ? fmtDateLong(d.checkOut) : ""],
      ["Members", d.members],
      ["Includes", fromLines.extras],
    ];
    return trip.filter(([, v]) => v.trim() !== "");
  }
  const rows: [string, string, boolean][] = [
    ["Hotel name", d.hotelName, has("hotelName")],
    ["Hotel address", d.hotelAddress, has("hotelAddress")],
    [quote ? "Check-in" : "Check-in date", d.checkIn ? fmtDateLong(d.checkIn) : "", has("checkIn")],
    [quote ? "Check-out" : "Check-out date", d.checkOut ? fmtDateLong(d.checkOut) : "", has("checkOut")],
    [quote ? "Total nights" : "No. of days", days ? String(days) : "", has("checkIn")],
    ["Members", d.members, has("members")],
    // Prefer the structured count, falling back to the original text on older bills.
    [fromLines.rooms || quote ? "Rooms" : "No. of rooms", fromLines.rooms || d.rooms, true],
    [quote ? "Occupancy type" : doc.layout === "proforma" ? "Occupancy" : "Room & occupancy", d.occupancy, typed],
    [doc.layout === "proforma" ? "Meal plan" : "Food facility", d.mealPlan, typed],
    ["Transport facility", d.transport, typed],
    ["Includes", fromLines.extras, !typed],
  ];
  return rows.filter(([, v, shown]) => shown && v.trim() !== "").map(([label, v]) => [label, v]);
}

/** The amount figures, in the order they are printed under the items. */
export function totalRows(doc: BillDoc): { label: string; value: number; strong?: boolean }[] {
  const quote = doc.layout === "quotation";
  // The quotation's cost summary words it as the user's format does.
  const rows: { label: string; value: number; strong?: boolean }[] = [
    ...(chargeSplit(doc.lines) ?? []),
    { label: quote ? "Amount" : "Subtotal", value: doc.subtotal },
  ];
  const discountRow = { label: doc.discountPercent ? `Discount (${doc.discountPercent}%)` : "Discount", value: -doc.discount };
  // Taken off before GST: the discount, then what GST is charged on.
  const taxed = doc.layout === "gst" || doc.taxPercent > 0;
  if (doc.discountFirst && doc.discount > 0) {
    rows.push(discountRow);
    if (taxed) rows.push({ label: "Amount after discount", value: taxableAmount(doc) });
  }
  if (doc.layout === "gst") {
    // CGST and SGST are set out in their own table; here only their sum.
    rows.push({ label: "Total GST", value: doc.tax });
  } else if (doc.taxPercent > 0) {
    rows.push({ label: quote ? `GST (${doc.taxPercent}%)` : `GST @ ${doc.taxPercent}%`, value: doc.tax });
  }
  if (!doc.discountFirst && doc.discount > 0) rows.push(discountRow);
  if (doc.roundOff) rows.push({ label: "Round off", value: doc.roundOff });
  rows.push({
    label: doc.layout === "gst" ? "Grand Total (incl. GST)" : rateFirst(doc.layout) ? "Total Amount" : "Grand Total",
    value: doc.total,
    strong: true,
  });
  return rows;
}

/** Column headings of the items table, per layout, as in the formats. */
export function itemColumns(layout: Layout) {
  if (layout === "quotation") {
    return { item: "Accommodation Charges", qty: "Rooms / Persons", days: "Nights", rate: "Per Person/Room Charges (₹)", amount: "Amount (₹)" };
  }
  return layout === "proforma"
    ? { item: "Description", qty: "Total Number", days: "Total Days of Stay", rate: "Amount per Day (₹)", amount: "Total (₹)" }
    : { item: "Room Category / Item", qty: "Total Number", days: "No. of Days", rate: "Room Rate/Night (₹)", amount: "Amount (₹)" };
}

/** Headings and wording that differ between layouts, shared by the screen, PDF and Word. */
export function layoutWords(layout: Layout, bookingConfirmed = false) {
  // A quotation the client has paid on is their booking confirmation, numbered the same.
  if (layout === "quotation" && bookingConfirmed) {
    return { number: "Booking No.", date: "Date", by: "From", to: "To", charges: "Cost Summary" };
  }
  switch (layout) {
    case "proforma":
      return { number: "Proforma No.", date: "Date", by: "Invoice By", to: "Invoice To", charges: "Charges" };
    case "quotation":
      return { number: "Quotation No.", date: "Date", by: "From", to: "To", charges: "Cost Summary" };
    default:
      return { number: "Invoice No.", date: "Invoice Date", by: "Billed By", to: "Billed To", charges: "Accommodation & Charges" };
  }
}

/** Whether this quotation has become a booking confirmation: issued, and money received on it. */
export const isBookingConfirmation = (doc: Pick<BillDoc, "layout" | "paid" | "cancelled">) =>
  doc.layout === "quotation" && !doc.cancelled && (doc.paid ?? 0) > 0.004;

/*
  The fixed notes printed on each document, in the user's own words, proofread
  at their request (spelling, capitals and a missing "the"). They are not typed
  on the bill. Only three blanks change, each from a field: when the
  2nd instalment is due, the occupancy the rates are for, and the hotel. A
  point whose blank is empty is left out.
*/
export const DISPUTES_NOTE = "All disputes are subject to Indore jurisdiction only.";
/** Also the one note on every payment receipt. */
export const REFUND_NOTE = "Refund only in case of event cancellation. No refund for self-cancellation.";
/** The hotel's standard timings, in the user's words. On documents issued since it was added (see BillDoc.stayTimes). */
export const STAY_TIMES_NOTE = "Standard check-in time is 12:00 PM & check-out time is 11:00 AM.";

export type FixedNotes = { heading: string; points: string[]; lines: string[]; closing: string };

type NotedDoc = Pick<BillDoc, "layout" | "details" | "schedule" | "paid" | "cancelled" | "stayTimes" | "transportOnly">;

/**
 * When the 2nd instalment is due: from the payment schedule. A proforma made
 * before it had instalments has none, and takes it from its own date.
 */
function secondDue(doc: NotedDoc) {
  const payBy = isoDate(doc.details.payBy) ? `by ${fmtDateLong(doc.details.payBy)}` : "";
  if (doc.layout !== "quotation" && !scheduleShown(doc.schedule).length) return payBy;
  const second = scheduleShown(doc.schedule)[1];
  const when = second ? whenDue(second).trim() : "";
  // "At the time of check-in" reads on in the sentence as "at the time of check-in".
  return /^[A-Z][a-z]/.test(when) ? when.charAt(0).toLowerCase() + when.slice(1) : when;
}

/** Fixed notes of one line and nothing else: short enough to print beside the stamp instead of in a section of their own. */
export const fixedNotesInline = (fixed: FixedNotes) => !fixed.points.length && !fixed.closing;

/** The fixed notes for this document, or null when it has none (a Non-GST bill, a quotation not yet paid on). */
export function fixedNotes(doc: NotedDoc): FixedNotes | null {
  const heading = "Important Notes";
  if (doc.layout === "gst") return { heading, points: [], lines: [DISPUTES_NOTE], closing: "" };
  const proforma = doc.layout === "proforma";
  // A quotation carries them once it is paid on: it is then the booking confirmation.
  if (!proforma && !isBookingConfirmation(doc)) return null;
  const due = secondDue(doc);
  // "Double Occupancy" typed in full is not printed as "Double Occupancy Occupancy".
  // A transport-only document has no rooms, hotel or check-in: those points are left out.
  const trip = Boolean(doc.transportOnly);
  const occupancy = trip ? "" : doc.details.rateOccupancy.trim().replace(/\s*occupancy$/i, "");
  const hotel = trip ? "" : doc.details.hotelName.trim();
  return {
    heading,
    points: [
      due ? `2nd Installment should be paid ${due} or else the booking will be placed on hold.` : "",
      trip ? "Full payment should be paid before the trip starts." : "Full payment should be paid at the time of check-in.",
      occupancy ? `The rates are per room, on ${occupancy} occupancy.` : "",
      doc.stayTimes && !trip ? STAY_TIMES_NOTE : "",
      REFUND_NOTE,
    ].filter(Boolean),
    lines: proforma ? [DISPUTES_NOTE] : [],
    closing: `Looking forward to hosting your team${hotel ? ` at ${hotel}` : ""}. For any queries, feel free to contact us.`,
  };
}

/** The quotation's sign-off: "Warm regards," then the booking manager, their mobile and the company. */
export function signOffLines(doc: BillDoc) {
  const d = doc.details;
  return ["Warm regards,", d.signName.trim(), d.signPhone.trim() ? `Mob: ${d.signPhone.trim()}` : "", doc.company.name].filter(Boolean);
}

/** Totals worked out the same way on the screen and on the server. */
export function billTotals(
  lines: { amount: number }[],
  layout: Layout,
  hasTaxLine: boolean,
  taxPercent: number,
  discount: number,
  /** Set when the discount is a percentage of the subtotal; then `discount` is ignored. */
  discountPercent: number | null = null,
  /**
   * The discount comes off the rates before GST, and GST is charged on what is
   * left (true, every bill made now). Bills issued before this was so took it
   * off after GST; their saved figures are never worked out again.
   */
  discountFirst = true,
) {
  const subtotal = round2(lines.reduce((sum, l) => sum + l.amount, 0));
  const off =
    discountPercent !== null
        ? round2((subtotal * Math.min(Math.max(discountPercent, 0), 100)) / 100)
        : round2(Math.max(discount, 0));
  const taxable = discountFirst ? Math.max(round2(subtotal - off), 0) : subtotal;
  const tax = hasTaxLine ? round2((taxable * taxPercent) / 100) : 0;
  // The total is rounded to the nearest rupee (50 paise and over go up), as the
  // user asked: 83,632.50 is billed as 83,633. What was added or taken off to
  // get there is kept as `roundOff` and printed as its own line, so the figures
  // above the total still add up to it.
  const exact = round2(subtotal + tax - off);
  const total = Math.round(exact);
  return { subtotal, tax, discount: off, roundOff: round2(total - exact), total };
}

/** What GST is charged on: the amount after the discount on a bill that takes it off first, else the whole amount. */
export const taxableAmount = (doc: Pick<BillDoc, "subtotal" | "discount" | "discountFirst">) =>
  doc.discountFirst ? Math.max(round2(doc.subtotal - doc.discount), 0) : doc.subtotal;

/**
 * A GSTIN as it should be: 15 characters (state code, PAN, entity, Z, check
 * character) with the right check character, so a typo is caught. Returns it
 * in capitals without spaces, or null when it is not a valid GSTIN.
 */
export function cleanGstin(value: string): string | null {
  const g = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return null;
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = chars.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return chars[(36 - (sum % 36)) % 36] === g[14] ? g : null;
}

/**
 * The GSTIN box as typed. People also write "GSTIN: ..." in it, or a PAN with
 * its label ("PAN ABCDE1234F"), which is kept as typed. Returns what to store,
 * or null when it is neither.
 */
export function cleanRegistration(value: string): string | null {
  const v = value.trim();
  if (!v) return "";
  if (/^(pan|reg)/i.test(v)) return v;
  return cleanGstin(v.replace(/^gst(in)?\s*(no\.?|number)?\s*[:\-]*\s*/i, ""));
}

/** What to tell someone whose GSTIN did not pass. */
export const GSTIN_HELP = "is not a valid GSTIN.";

/** A phone number good enough to call or WhatsApp: 7 to 15 digits, with spaces, +, - or brackets allowed. */
export function validPhone(value: string) {
  const v = value.trim();
  if (!v) return true;
  const digits = v.replace(/\D/g, "");
  return /^[0-9+\-\s()./,]+$/.test(v) && digits.length >= 7 && digits.length <= 15;
}

export const PHONE_HELP = "Check the phone number.";

/** Members is usually a number. Words such as "38 students, 2 teachers" are fine; "-3" or "2.5" is a slip. Null when it is a slip. */
export function cleanMembers(value: string): string | null {
  const v = value.trim();
  if (!v || !/^[-+]?[\d.,\s]+$/.test(v)) return v;
  const count = Number(v.replace(/[,\s]/g, ""));
  return Number.isInteger(count) && count >= 1 ? String(count) : null;
}

/**
 * A best guess at what kind of client a typed name is: a travel agent, an
 * organisation (anything with a GSTIN, or a name like a college or company),
 * or else a person. It can be changed on the Clients screen.
 */
export function guessClientType(name: string, gstin: string): "agent" | "company" | "individual" {
  if (/travel|tour|holiday|trip|dmc|journey|vacation|yatra/i.test(name)) return "agent";
  if (gstin.trim()) return "company";
  if (/college|universit|school|institut|academy|vidyalaya|ltd|limited|pvt|private|llp|inc\b|company|corp|foundation|trust|society|association|hospital|hotel|bank|club|group|enterprise|industr|solution|technolog|services|events|team|department|ministry|council|church|temple|mission/i.test(name)) {
    return "company";
  }
  return "individual";
}

export const INDIAN_STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh",
  "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
  "West Bengal",
];

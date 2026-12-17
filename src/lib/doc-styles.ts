import { billPalette } from "@/lib/bill-palette";
import { QUOTATION_NOTE, REFUND_NOTE, detailRows, fixedNotes, layoutWords, rateFirst, type BillDoc, type Layout } from "@/lib/bill-document";

/*
  How a company's documents look. Two companies run by the same people can
  pick different styles, so a client who deals with both never sees the same
  paper twice. "classic" is Destinytion's teal letterhead; "band" (AN Tours)
  is set in the colours of its logo: the logo on white over an amber line,
  charcoal table headings, another typeface and its own wording. No text is
  amber; it is only the line.

  Only the look and the fixed wording change. Every figure, field and rule
  is the same in both: they are drawn from the same bill.
*/
export type DocStyle = "classic" | "band";
export const asDocStyle = (value: unknown): DocStyle => (value === "band" ? "band" : "classic");

export const bandPalette = {
  ink: "#1f2328",
  muted: "#646b75",
  /** Table headings, section headings and the total line: the logo's charcoal. */
  char: "#23272e",
  /** The line under the top of the page: the logo's amber. Never used for text. */
  amber: "#f2a900",
  line: "#e3e1dc",
  /** The bank details and the GST table's heading row. */
  sand: "#f5f4f1",
  white: "#ffffff",
} as const;

export { billPalette };

/** The typeface each style is set in (embedded in the PDF; named in Word). */
export const styleFont = (style: DocStyle) => (style === "band" ? "IBM Plex Sans" : "Inter");

/** The fixed words that differ between the styles. */
export const styleWords = (style: DocStyle) =>
  style === "band"
    ? {
        to: "Prepared for",
        stay: "Your stay",
        charges: "Charges",
        schedule: "Payment plan",
        scheduleCols: ["Instalment", "Amount (₹)", "When"] as const,
        received: "Payments received",
        notesHeading: "Terms",
        numbered: true,
        regards: "Thanks & regards,",
        signedFor: (company: string) => `For ${company}`,
        inWords: "In words",
        footer: "Computer-generated document. No signature needed.",
        issued: "Issued",
      }
    : {
        to: "To",
        stay: "Booking Details",
        charges: "Cost Summary",
        schedule: "Payment Schedule",
        scheduleCols: ["Installment", "Amount (₹)", "Status"] as const,
        received: "Payments Received",
        notesHeading: "Important Notes",
        numbered: false,
        regards: "Warm regards,",
        signedFor: (company: string) => company,
        inWords: "Total in words",
        footer: "This is an electronically generated document; no signature is required.",
        issued: "Date",
      };

/*
  The letter a new quotation starts with, by style. Destinytion's is
  QUOTATION_NOTE (bill-document.ts); the band style has its own, so the two
  companies' letters do not read alike either.
*/
export const BAND_QUOTATION_NOTE =
  "Dear Sir/Madam,\n\nThank you for your enquiry. We are pleased to share the quotation for your accommodation below.";

/** The letter a new quotation from a company with this style starts with. */
export const quotationNote = (style: unknown) => (asDocStyle(style) === "band" ? BAND_QUOTATION_NOTE : QUOTATION_NOTE);

/*
  The band style's own wording for what the classic style prints in the
  user's words. The meaning of every note is the same; only the phrasing
  differs, so the two companies' confirmations do not read alike.
*/
type BillDocLike = Parameters<typeof fixedNotes>[0] & Pick<BillDoc, "details" | "company">;

/** The fixed notes, reworded, listed under "Terms". Null when there are none (a Non-GST bill, an unpaid quotation). */
export function bandNotes(doc: BillDocLike) {
  const fixed = fixedNotes(doc);
  if (!fixed) return null;
  const reword = (point: string) => {
    const due = point.match(/^2nd Installment should be paid (.+) or else the booking will be placed on hold\.$/);
    if (due) return `The 2nd instalment is due ${due[1]}; otherwise the booking is put on hold.`;
    if (point === "Full payment should be paid at the time of check-in.") return "The full amount is payable at check-in.";
    if (point === "Full payment should be paid before the trip starts.") return "The full amount is payable before the trip.";
    const rate = point.match(/^The rates are per room, on (.+) occupancy\.$/);
    if (rate) return `Rates are per room, on ${rate[1]} occupancy.`;
    if (point === REFUND_NOTE) return "Refunds only if the event is cancelled; none for self-cancellation.";
    return point;
  };
  const hotel = doc.details.hotelName.trim();
  return {
    heading: "Terms",
    points: [...fixed.points, ...fixed.lines].map(reword),
    // A GST invoice has only its one line and no closing.
    closing: fixed.closing
      ? `We look forward to your ${doc.transportOnly ? "trip" : `stay${hotel ? ` at ${hotel}` : ""}`}. For any questions, please call or write to us.`
      : "",
  };
}

/** The stay's details with the band style's labels. */
export function bandDetailRows(doc: BillDoc): [string, string][] {
  const names: Record<string, string> = { "Hotel name": "Hotel", "Total nights": "Nights", Members: "Guests", "Occupancy type": "Occupancy", "Food facility": "Meals", "Transport facility": "Transport" };
  return detailRows(doc).map(([label, value]) => [names[label] ?? label, value]);
}

/** "Thanks & regards," then the person, their mobile, and "For <company>". */
export function bandSignOff(doc: BillDoc) {
  const d = doc.details;
  return ["Thanks & regards,", `For ${doc.company.name}`, [d.signName.trim(), d.signPhone.trim()].filter(Boolean).join(" · ")].filter(Boolean);
}

/** "1st Installment" as "1st", so the plan's first column is short. */
export const bandInstalment = (label: string) => label.replace(/\s*instal+ment$/i, "").trim() || label;

/** The band style is used for this document: any document of a company set to it. */
export const usesBand = (doc: Pick<BillDoc, "company">) => asDocStyle(doc.company.docStyle) === "band";

export type BandColumn = { key: "sno" | "item" | "rate" | "disc" | "qty" | "days" | "amount"; label: string; width: number; right: boolean };

/** The charges table in the band style: short headings, in each layout's own order (rate first on a quotation or proforma). */
export function bandColumns(layout: Layout, discount: string | null = null): BandColumn[] {
  const days = layout === "quotation" ? "Nights" : "Days";
  // A room discount: its column ("Discount for <event>") comes after the rate.
  if (discount) {
    const disc: BandColumn = { key: "disc", label: `${discount} (₹)`, width: 14, right: true };
    return rateFirst(layout)
      ? [
          { key: "item", label: "Item", width: 32, right: false },
          { key: "rate", label: "Rate (₹)", width: 14, right: true },
          disc,
          { key: "qty", label: "Qty", width: 10, right: true },
          { key: "days", label: days, width: 11, right: true },
          { key: "amount", label: "Amount (₹)", width: 19, right: true },
        ]
      : [
          { key: "sno", label: "#", width: 5, right: false },
          { key: "item", label: "Item", width: 29, right: false },
          { key: "qty", label: "Qty", width: 10, right: true },
          { key: "days", label: days, width: 10, right: true },
          { key: "rate", label: "Rate (₹)", width: 14, right: true },
          disc,
          { key: "amount", label: "Amount (₹)", width: 18, right: true },
        ];
  }
  return rateFirst(layout)
    ? [
        { key: "item", label: "Item", width: 42, right: false },
        { key: "rate", label: "Rate (₹)", width: 16, right: true },
        { key: "qty", label: "Qty", width: 12, right: true },
        { key: "days", label: days, width: 12, right: true },
        { key: "amount", label: "Amount (₹)", width: 18, right: true },
      ]
    : [
        { key: "sno", label: "#", width: 6, right: false },
        { key: "item", label: "Item", width: 38, right: false },
        { key: "qty", label: "Qty", width: 11, right: true },
        { key: "days", label: days, width: 11, right: true },
        { key: "rate", label: "Rate (₹)", width: 16, right: true },
        { key: "amount", label: "Amount (₹)", width: 18, right: true },
      ];
}

/** The transport table in the band style: as the charges table, worded for vehicles. */
export function bandTransportColumns(layout: Layout): BandColumn[] {
  const names: Partial<Record<BandColumn["key"], string>> = { item: "Vehicle / Trip", qty: "Vehicles", days: "Days", rate: "Rate/day (₹)" };
  return bandColumns(layout).map((c) => ({ ...c, label: names[c.key] ?? c.label }));
}

/** The heading over the stay's details: "Your trip" on a transport-only document. */
export const bandStayHeading = (doc: Pick<BillDoc, "transportOnly">) => (doc.transportOnly ? "Your trip" : styleWords("band").stay);

/** Who the document is for: "Prepared for" on a quotation, the format's own words ("Billed to") on the others. */
export function bandToLabel(layout: Layout) {
  if (layout === "quotation") return "Prepared for";
  const to = layoutWords(layout).to;
  return to.charAt(0) + to.slice(1).toLowerCase();
}

/** What an invoice also prints under who it is for, as the formats do: place of supply and booking reference. */
export function bandMeta(doc: BillDoc): [string, string][] {
  if (rateFirst(doc.layout)) return [];
  const rows: [string, string][] = [
    ["Place of supply", doc.details.placeOfSupply],
    ["Booking ref", doc.details.bookingRef],
  ];
  return rows.filter(([, v]) => v.trim() !== "");
}

/** The total's label: "Total" on a quotation, the format's own words on the others. */
export const bandTotalLabel = (layout: Layout, label: string) => (layout === "quotation" ? "Total" : label);

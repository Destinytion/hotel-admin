import { billPalette } from "@/lib/bill-palette";
import { QUOTATION_NOTE, REFUND_NOTE, detailRows, fixedNotes, type BillDoc } from "@/lib/bill-document";

/*
  How a company's documents look. Two companies run by the same people can
  pick different styles, so a client who deals with both never sees the same
  paper twice. "classic" is Destinytion's teal letterhead; "band" puts a navy
  band across the top, in another typeface, with its own wording.

  Only the look and the fixed wording change. Every figure, field and rule
  is the same in both: they are drawn from the same bill.
*/
export type DocStyle = "classic" | "band";
export const asDocStyle = (value: unknown): DocStyle => (value === "band" ? "band" : "classic");

export const bandPalette = {
  ink: "#1d232b",
  muted: "#5f6772",
  /** The band, headings and the total. */
  navy: "#1d3456",
  /** Small labels and the monogram's frame. */
  gold: "#a8844f",
  line: "#ddd6ca",
  /** Table headings. */
  sand: "#f3f0ea",
  /** Light text on the band. */
  onBand: "#c9d3e2",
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

/** The booking confirmation's notes, reworded, numbered under "Terms". Null when there are none. */
export function bandNotes(doc: BillDocLike) {
  const fixed = fixedNotes(doc);
  if (!fixed) return null;
  const reword = (point: string) => {
    const due = point.match(/^2nd Installment should be paid (.+) or else the booking will be placed on hold\.$/);
    if (due) return `The 2nd instalment is due ${due[1]}; otherwise the booking is put on hold.`;
    if (point === "Full payment should be paid at the time of check-in.") return "The full amount is payable at check-in.";
    const rate = point.match(/^The rates are per room, on (.+) occupancy\.$/);
    if (rate) return `Rates are per room, on ${rate[1]} occupancy.`;
    if (point === REFUND_NOTE) return "Refunds only if the event is cancelled; none for self-cancellation.";
    return point;
  };
  const hotel = doc.details.hotelName.trim();
  return {
    heading: "Terms",
    points: [...fixed.points, ...fixed.lines].map(reword),
    closing: `We look forward to your stay${hotel ? ` at ${hotel}` : ""}. For any questions, please call or write to us.`,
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

/** The band style is used for this document: a quotation (or booking confirmation) of a company set to it. */
export const usesBand = (doc: Pick<BillDoc, "layout" | "company">) => doc.layout === "quotation" && asDocStyle(doc.company.docStyle) === "band";

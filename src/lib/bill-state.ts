import type { Tone } from "@/components/ui";

/** The one-word status shown for a bill, and its colour. */
export function billState(row: {
  status: "draft" | "final" | "cancelled";
  isSale: boolean;
  total: number;
  paid: number;
  /** A quotation or proforma replaced by a revised one. */
  revised?: boolean;
  /** A quotation or proforma an invoice has been made from. */
  converted?: boolean;
  /** A quotation or proforma with money received on it: the booking is confirmed. */
  confirmed?: boolean;
}): { label: string; tone: Tone } {
  if (row.status === "draft") return { label: "Draft", tone: "muted" };
  if (row.status === "cancelled") {
    // A quotation or proforma is not cancelled like a bill: it was declined, or replaced by a revised one.
    if (!row.isSale) return { label: row.revised ? "Revised" : "Declined", tone: "muted" };
    return { label: "Cancelled", tone: "bad" };
  }
  if (!row.isSale) {
    if (row.converted) return { label: "Converted", tone: "ok" };
    return row.confirmed ? { label: "Confirmed", tone: "ok" } : { label: "Issued", tone: "muted" };
  }
  if (row.paid >= row.total) return { label: "Paid", tone: "ok" };
  if (row.paid > 0) return { label: "Part paid", tone: "warn" };
  return { label: "Unpaid", tone: "warn" };
}

/*
  What a document is called in a short line: "GST bill 0005", "Non-GST bill
  0005", "Booking 0012", "Quotation draft". The two bills are named apart:
  each has its own numbers, so both can be 0005.
*/
export function docName(layout: string, number: string | null, booking = false) {
  const kind =
    layout === "quotation"
      ? booking
        ? "Booking"
        : "Quotation"
      : layout === "proforma"
        ? "Proforma"
        : layout === "gst"
          ? "GST bill"
          : "Non-GST bill";
  const tail = number?.split("/").pop();
  return tail ? `${kind} ${tail}` : `${kind} draft`;
}

/** What a bill is still owed, counting a confirmed booking (money taken on its quotation) too. */
export function stillDue(row: {
  status: "draft" | "final" | "cancelled";
  isSale: boolean;
  total: number;
  paid: number;
  /** Money taken on a quotation or proforma itself. */
  received: number;
  converted?: boolean;
  confirmed?: boolean;
}) {
  if (row.status !== "final") return 0;
  if (row.isSale) return Math.max(row.total - row.paid, 0);
  return row.confirmed && !row.converted ? Math.max(row.total - row.received, 0) : 0;
}

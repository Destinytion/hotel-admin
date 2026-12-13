import type { BillDoc, Layout } from "./bill-document";

const labels: Record<Layout, string> = {
  gst: "GST Invoice",
  "non-gst": "Non-GST Invoice",
  proforma: "Proforma Invoice",
  quotation: "Quotation",
};

export type BillFileInfo = Pick<BillDoc, "layout" | "number" | "confirmationNo"> & {
  details: { bookingRef: string };
};

const clean = (value: string) => value.trim().replace(/[\\/:*?"<>|\p{Cc}\p{Cs}]+/gu, "-");

/** Only the filename uses C. The printed and stored quotation number stays unchanged. */
export function billFileName(doc: BillFileInfo, extension: "pdf" | "docx") {
  const confirmation = doc.layout === "quotation" && doc.confirmationNo;
  const label = confirmation ? "Confirmation" : labels[doc.layout];
  const number = clean(doc.number || "draft");
  const reference = confirmation ? number.replace(/^(.*)-Q-/, "$1-C-") : number;
  const suffix = `${label} ${reference}${confirmation ? ` (${confirmation})` : ""}.${extension}`;

  // Keep the reference and extension intact within a 255-byte filename, even for Unicode teams.
  const encoder = new TextEncoder();
  let remaining = 255 - encoder.encode(" - " + suffix).length;
  let team = "";
  for (const char of clean(doc.details.bookingRef)) {
    remaining -= encoder.encode(char).length;
    if (remaining < 0) break;
    team += char;
  }
  return team ? `${team.trimEnd()} - ${suffix}` : suffix;
}

/** ASCII fallback for older clients and the full UTF-8 filename for modern downloads. */
export function billDisposition(name: string, inline: boolean) {
  const fallback = name.replace(/[^ -~]|["\\%]/gu, "-");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

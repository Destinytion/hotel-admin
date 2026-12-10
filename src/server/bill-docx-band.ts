import { AlignmentType, Document, Footer, Header, Packer, PageNumber, Paragraph, TextRun, type Table } from "docx";
import {
  daysShown,
  isBookingConfirmation,
  planSummary,
  planWords,
  scheduleShown,
  splitDescription,
  teamAboveClient,
  totalRows,
  type BillDoc,
} from "@/lib/bill-document";
import { bandDetailRows, bandInstalment, bandNotes, bandPalette, bandSignOff, styleWords } from "@/lib/doc-styles";
import { fmtDateLong, inr } from "@/lib/format";
import { amountInWords } from "@/lib/words";
import type { CompanyPictures } from "./doc-assets";
import { CONTENT, FONT, PAGE, cell, hex, para, picture, run, table } from "./docx-kit";

/*
  AN Tours' quotation and booking confirmation as a Word file, in the order
  and look of its PDF (bill-pdf-band.tsx): a navy band, the client beside the
  stay, light table headings, a plain total line, numbered terms.
*/
const navy = hex(bandPalette.navy);
const gold = hex(bandPalette.gold);
const ink = hex(bandPalette.ink);
const muted = hex(bandPalette.muted);
const line = hex(bandPalette.line);
const sand = hex(bandPalette.sand);
const onBand = hex(bandPalette.onBand);
const white = hex(bandPalette.white);
const W = styleWords("band");

const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));
const plain = (n: number) => inr(n).replace("₹", "");
const heading = (text: string) => para(text, { bold: true, size: 8, color: navy, caps: true, before: 220, after: 90, borderBottom: { color: line, size: 4 } });

export function renderBandBillDocx(doc: BillDoc, pictures: CompanyPictures) {
  const { company, client, details } = doc;
  const confirmed = isBookingConfirmation(doc);
  const blocks: (Paragraph | Table)[] = [];
  const contact = [company.address, company.phone, company.email].filter((v) => v.trim()).join("  ·  ");

  // The band.
  const logoW = 1750;
  const rightW = 3600;
  const midW = CONTENT - logoW - rightW;
  const band = { shade: navy, padding: 200, middle: true };
  blocks.push(
    table(
      [logoW, midW, rightW],
      [[
        cell([pictures.logo ? new Paragraph({ children: [picture(pictures.logo, 92, 82)] }) : para(company.initials, { bold: true, size: 16, color: white })], logoW, band),
        cell(
          [
            para(company.name, { bold: true, size: 15, color: white }),
            ...(contact ? [para(contact, { size: 8, color: onBand, before: 30 })] : []),
            ...(doc.showGstin && company.registration ? [para(`GSTIN ${company.registration}`, { size: 8, color: onBand })] : []),
          ],
          midW,
          band,
        ),
        cell(
          [
            para(doc.title, { bold: true, size: 8, color: gold, caps: true, align: "right" }),
            para(doc.number ?? "Draft", { bold: true, size: 13, color: white, align: "right", before: 60 }),
            para(`${W.issued} ${fmtDateLong(doc.billDate)}`, { size: 8, color: onBand, align: "right", before: 40 }),
          ],
          rightW,
          band,
        ),
      ]],
    ),
    para("", { after: 240 }),
  );

  // Who it is for, beside the stay.
  const leftW = Math.round(CONTENT * 0.44);
  const stayW = CONTENT - leftW;
  const team = teamAboveClient(doc.layout, details);
  const forLines = client
    ? [
        ...(team ? [para(details.bookingRef, { bold: true, size: 10.5 })] : []),
        para(client.name, { bold: !team, size: team ? 9 : 10.5 }),
        ...(client.address ? [para(client.address, { color: muted })] : []),
        ...(doc.showGstin && client.registration ? [para(`GSTIN ${client.registration}`, { color: muted })] : []),
      ]
    : [para("")];
  const rows = bandDetailRows(doc);
  const stayLines =
    rows.length || details.eventName
      ? [
          para(details.eventName ? `${W.stay} · ${details.eventName}` : W.stay, { bold: true, size: 7, color: gold, caps: true, after: 50 }),
          table(
            [1400, stayW - 1400 - 260],
            rows.map(([label, value]) => [cell([para(label, { color: muted })], 1400, { padding: 15 }), cell([para(value, { align: "right" })], stayW - 1400 - 260, { padding: 15 })]),
          ),
        ]
      : [para("")];
  blocks.push(
    table(
      [leftW, stayW],
      [[
        cell([para(W.to, { bold: true, size: 7, color: gold, caps: true, after: 50 }), ...forLines], leftW, { padding: 0 }),
        cell(stayLines, stayW, { padding: 0 }),
      ]],
    ),
  );

  if (doc.notes) blocks.push(para(doc.notes, { before: 240 }));

  // Charges.
  blocks.push(heading(W.charges));
  const widths = [4300, 1600, 1300, 1300, CONTENT - 8500];
  const head = ["Item", "Rate (₹)", "Qty", "Nights", "Amount (₹)"].map((h, i) =>
    cell([para(h, { bold: true, size: 8, color: navy, align: i ? "right" : "left" })], widths[i], { shade: sand, padding: 90 }),
  );
  const itemRows = doc.lines.map((l) => {
    const d = splitDescription(l, details);
    const item = [para(d.name), ...(d.details ? [para(d.details, { color: muted, size: 8 })] : []), ...(d.stay ? [para(d.stay, { color: muted, size: 8 })] : [])];
    const num = (v: string) => [para(v, { align: "right" })];
    return [item, num(plain(l.rate)), num(String(l.quantity)), num(daysShown(l)), num(plain(l.amount))].map((c, j) =>
      cell(c, widths[j], { borders: "bottom", borderColor: line, padding: 90 }),
    );
  });
  blocks.push(table(widths, [head, ...itemRows], { header: true }), para("", { after: 120 }));

  // Totals: a navy line above the total, no fill.
  const tw = [2600, 1900];
  const totals = totalRows(doc);
  blocks.push(
    table(
      tw,
      totals.map((r, i) => {
        // The row above the total carries the navy line under it.
        const above = totals[i + 1]?.strong ? ({ borders: "bottom", borderColor: navy } as const) : {};
        return r.strong
          ? [
              cell([para("Total", { bold: true, size: 11, color: navy })], tw[0], { padding: 80, borders: "none" }),
              cell([para(money(r.value), { bold: true, size: 11, color: navy, align: "right" })], tw[1], { padding: 80, borders: "none" }),
            ]
          : [cell([para(r.label, { color: muted })], tw[0], { padding: 30, ...above }), cell([para(money(r.value), { align: "right" })], tw[1], { padding: 30, ...above })];
      }),
      { align: "right" },
    ),
  );
  blocks.push(para([run(`${W.inWords}: `, { color: muted }), run(amountInWords(Math.max(doc.total, 0)))], { before: 160 }));

  // Payment plan.
  const plan = planSummary(doc);
  if (scheduleShown(doc.schedule).length) {
    blocks.push(heading(W.schedule));
    if (plan.line) blocks.push(para(plan.line, { after: 80 }));
    const sw = [2200, 1900, CONTENT - 4100];
    blocks.push(
      table(sw, [
        W.scheduleCols.map((h, i) => cell([para(h, { bold: true, size: 8, color: navy, align: i === 1 ? "right" : "left" })], sw[i], { shade: sand, padding: 90 })),
        ...plan.rows.map((r) => [
          cell([para(bandInstalment(r.label), { bold: true })], sw[0], { borders: "bottom", borderColor: line }),
          cell([para(r.amount > 0 ? plain(r.amount) : "-", { align: "right" })], sw[1], { borders: "bottom", borderColor: line }),
          cell(
            [para(`${r.state === "received" ? "✓ " : ""}${planWords(r)}`, { bold: r.state === "overdue", color: r.state === "overdue" ? "AD2A21" : undefined })],
            sw[2],
            { borders: "bottom", borderColor: line },
          ),
        ]),
      ]),
    );
  }

  // Terms, numbered.
  const notes = bandNotes(doc);
  if (notes) {
    blocks.push(heading(W.notesHeading), ...notes.points.map((point, i) => para(`${i + 1}.  ${point}`, { after: 30 })));
  }
  if (company.terms) blocks.push(para(company.terms, { color: muted, before: 80 }));

  // Sign-off, and the stamp on the right.
  const left = [
    ...(confirmed && notes ? [para(notes.closing, { after: 160 })] : []),
    ...bandSignOff(doc).map((l, i) => para(l, { bold: i === 1, color: i === 2 ? muted : undefined })),
  ];
  const stampW = 2000;
  blocks.push(
    para("", { after: 200 }),
    table(
      [CONTENT - stampW, stampW],
      [[
        cell(left, CONTENT - stampW, { padding: 0 }),
        cell([pictures.stamp ? new Paragraph({ alignment: "center", children: [picture(pictures.stamp, 90, 90)] }) : para("")], stampW, { middle: true }),
      ]],
    ),
  );

  if (doc.cancelled) blocks.unshift(para((doc.cancelledLabel ?? "Cancelled").toUpperCase(), { bold: true, size: 16, color: "AD2A21", align: "right", after: 120 }));

  const file = new Document({
    creator: company.name,
    lastModifiedBy: company.name,
    title: `${doc.title} ${doc.number ?? ""}`.trim(),
    styles: { default: { document: { run: { font: FONT, size: 18, color: ink } } } },
    sections: [
      {
        properties: {
          titlePage: true,
          page: { size: { width: PAGE.width, height: PAGE.height }, margin: { top: 600, bottom: 720, left: PAGE.margin, right: PAGE.margin, header: 300, footer: 360 } },
        },
        headers: {
          first: new Header({ children: [para("")] }),
          default: new Header({ children: [para(`${company.name} · ${doc.title} ${doc.number ?? ""}`.trim(), { size: 7, color: muted, borderBottom: { color: navy, size: 12 } })] }),
        },
        footers: { first: footer(), default: footer() },
        children: blocks,
      },
    ],
  });
  return Packer.toBuffer(file);
}

/** The closing line on the left, "2 / 3" on the right. */
function footer() {
  return new Footer({
    children: [
      new Paragraph({
        border: { top: { style: "single", size: 4, color: line, space: 4 } },
        tabStops: [{ type: "right", position: CONTENT }],
        children: [
          new TextRun({ text: W.footer, font: FONT, size: 14, color: muted }),
          new TextRun({ children: ["\t", PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES], font: FONT, size: 14, color: muted }),
        ],
        alignment: AlignmentType.LEFT,
      }),
    ],
  });
}

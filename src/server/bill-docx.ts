import { AlignmentType, Document, Footer, Header, Packer, PageNumber, Paragraph, TextRun, type Table } from "docx";
import {
  detailRows,
  gstTable,
  gstinLine,
  showsClientGstin,
  showsCompanyGstin,
  itemColumns,
  isBookingConfirmation,
  layoutWords,
  daysShown,
  planSummary,
  planWords,
  rateFirst,
  scheduleShown,
  signOffLines,
  splitDescription,
  totalRows,
  type BillDoc,
} from "@/lib/bill-document";
import { fmtDateLong, inr } from "@/lib/format";
import { amountInWords } from "@/lib/words";
import type { CompanyPictures } from "./doc-assets";
import { CONTENT, FONT, MUTED, PAGE, SOFT, cell, para, picture, run, table } from "./docx-kit";

const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));

/*
  The bill as an editable Word file, in the same order as the PDF: letterhead,
  number and date, billed by and to, booking details, items, GST, totals,
  amount in words, payment details, stamp.
*/
export function renderBillDocx(doc: BillDoc, pictures: CompanyPictures) {
  const { company, client, details, layout } = doc;
  // Bills are kept plain: black and grey only, whatever the company's app colour.
  const accent = "1A1C20";
  const proforma = layout === "proforma";
  const quote = layout === "quotation";
  // Proforma and quotation put the rate before the number and days.
  const rateCol = rateFirst(layout);
  const words = layoutWords(layout, isBookingConfirmation(doc));
  const cols = itemColumns(layout);
  const blocks: (Paragraph | Table)[] = [];
  const gap = (twips = 200) => new Paragraph({ spacing: { before: 0, after: twips }, children: [] });

  // Letterhead: logo, company, title.
  const companyLines = [
    para(company.name, { bold: true, size: 13 }),
    ...(company.address ? [para(company.address, { color: MUTED })] : []),
    ...(showsCompanyGstin(doc) && company.registration ? [para(gstinLine(company.registration), { color: MUTED })] : []),
    ...(company.email || company.phone ? [para([company.email, company.phone].filter(Boolean).join("  |  "), { color: MUTED })] : []),
  ];
  blocks.push(
    table(
      [1700, CONTENT - 1700 - 3800, 3800],
      [[
        cell([pictures.logo ? new Paragraph({ children: [picture(pictures.logo, 112, 100)] }) : para(company.initials, { bold: true, size: 16, color: accent })], 1700),
        cell(companyLines, CONTENT - 1700 - 3800),
        cell([para(doc.title, { bold: true, size: 14, color: accent, caps: true, align: "right" })], 3800),
      ]],
    ),
    para("", { borderBottom: { color: accent, size: 6 }, after: 160 }),
  );

  // Number, date, place of supply, booking ref.
  const meta: [string, string][] = rateCol
    ? [[words.number, doc.number ?? "Draft"], [words.date, fmtDateLong(doc.billDate)]]
    : [[words.number, doc.number ?? "Draft"], [words.date, fmtDateLong(doc.billDate)], ["Place of Supply", details.placeOfSupply], ["Booking Ref", details.bookingRef]];
  const quarter = Math.floor(CONTENT / meta.length);
  blocks.push(
    table(
      meta.map(() => quarter),
      [meta.map(([label, value]) => cell([para(label, { size: 7, color: MUTED, caps: true }), para(value || "-", { bold: true })], quarter, { borders: "all" }))],
    ),
    gap(),
  );

  // Billed by and to.
  const half = CONTENT / 2;
  const toLines = client
    ? [
        ...(layout === "non-gst" && details.bookingRef ? [para(details.bookingRef, { bold: true })] : []),
        para(client.name, { bold: !(layout === "non-gst" && details.bookingRef) }),
        ...(client.address ? [para(client.address, { color: MUTED })] : []),
        ...(showsClientGstin(doc) && client.registration ? [para(gstinLine(client.registration), { color: MUTED })] : []),
      ]
    : [para("")];
  const toCell = [para(words.to, { bold: true, size: 7.5, color: accent, caps: true }), ...toLines];
  if (quote) {
    // A quotation is a letter: only who it is to, then the letter as typed.
    blocks.push(...toCell, gap(120));
    if (doc.notes) blocks.push(para(doc.notes, { after: 200 }));
  } else {
    blocks.push(
      table(
        [half, half],
        [[
          cell(
            [
              para(words.by, { bold: true, size: 7.5, color: accent, caps: true }),
              para(company.name, { bold: true }),
              ...(company.address ? [para(company.address, { color: MUTED })] : []),
              ...(showsCompanyGstin(doc) && company.registration ? [para(gstinLine(company.registration), { color: MUTED })] : []),
            ],
            half,
          ),
          cell(toCell, half),
        ]],
      ),
      gap(),
    );
  }

  // Booking details, two pairs a row.
  const rows = detailRows(doc);
  if (rows.length || (quote && details.eventName)) {
    blocks.push(
      para(quote && details.eventName ? `Booking Details – ${details.eventName}` : "Booking Details", { bold: true, size: 10, color: accent, after: 80 }),
    );
  }
  if (rows.length) {
    const w = [1700, half - 1700, 1700, half - 1700];
    const pairs: [string, string][][] = [];
    for (let i = 0; i < rows.length; i += 2) pairs.push(rows.slice(i, i + 2));
    blocks.push(
      table(
        w,
        pairs.map((pair) => [
          cell([para(pair[0][0], { color: MUTED })], w[0], { shade: SOFT, padding: 40 }),
          cell([para(pair[0][1], { bold: true })], w[1], { shade: SOFT, padding: 40 }),
          cell([para(pair[1]?.[0] ?? "", { color: MUTED })], w[2], { shade: SOFT, padding: 40 }),
          cell([para(pair[1]?.[1] ?? "", { bold: true })], w[3], { shade: SOFT, padding: 40 }),
        ]),
      ),
      gap(),
    );
  }

  // Items.
  blocks.push(para(words.charges, { bold: true, size: 10, color: accent, after: 80 }));
  const widths = rateCol ? [4100, 1720, 1320, 1320, 1718] : [700, 3500, 1300, 1300, 1660, 1718];
  const head = rateCol ? [cols.item, cols.rate, cols.qty, cols.days, cols.amount] : ["S. No", cols.item, cols.qty, cols.days, cols.rate, cols.amount];
  const headerRow = head.map((h, i) =>
    cell([para(h, { bold: true, size: 8, color: accent, align: i >= (rateCol ? 1 : 2) ? "right" : "left" })], widths[i], { shade: "F1F2F4", borders: "bottom", borderColor: accent }),
  );
  const itemRows = doc.lines.map((l, i) => {
    const d = splitDescription(l, details);
    const item = [para(d.name, { bold: true }), ...(d.details ? [para(d.details, { color: MUTED })] : []), ...(d.stay ? [para(d.stay, { color: MUTED })] : [])];
    const num = (v: string, bold = false) => [para(v, { align: "right", bold })];
    const cells = rateCol
      ? [item, num(inr(l.rate)), num(String(l.quantity)), num(daysShown(l)), num(inr(l.amount), true)]
      : [[para(String(i + 1), { color: MUTED })], item, num(String(l.quantity)), num(daysShown(l)), num(inr(l.rate)), num(inr(l.amount), true)];
    return cells.map((c, j) => cell(c, widths[j], { borders: "bottom" }));
  });
  blocks.push(table(widths, [headerRow, ...itemRows], { header: true }), gap(160));

  // GST table on the GST bill.
  if (layout === "gst") {
    blocks.push(para("GST Calculation", { bold: true, size: 10, color: accent, after: 80 }));
    const gw = [1500, 1300, 1700, 1500];
    blocks.push(
      table(gw, [
        ["Tax Type", "Rate (%)", "Taxable (₹)", "GST (₹)"].map((h, i) => cell([para(h, { color: MUTED, size: 8, align: i ? "right" : "left" })], gw[i], { borders: "bottom" })),
        ...gstTable(doc).map((g) =>
          [g.type, g.rate, g.taxable === null ? "" : inr(g.taxable), inr(g.amount)].map((v, i) =>
            cell([para(v, { bold: g.taxable === null, align: i ? "right" : "left" })], gw[i], { borders: g.taxable === null ? "none" : "bottom" }),
          ),
        ),
      ]),
      gap(120),
    );
  }

  // Totals, on the right.
  const tw = [2900, 1800];
  blocks.push(
    table(
      tw,
      totalRows(doc).map((r) =>
        r.strong
          ? [
              cell([para(r.label, { bold: true, size: 10.5 })], tw[0], { borders: "bottom", borderColor: accent }),
              cell([para(money(r.value), { bold: true, size: 10.5, align: "right" })], tw[1], { borders: "bottom", borderColor: accent }),
            ]
          : [cell([para(r.label, { color: MUTED })], tw[0], { padding: 30 }), cell([para(money(r.value), { align: "right" })], tw[1], { padding: 30 })],
      ),
      { align: "right" },
    ),
    para([run("Total in words: ", { color: MUTED }), run(amountInWords(Math.max(doc.total, 0)), { bold: true })], {
      before: 200,
      after: 200,
    }),
  );

  // Quotation: when each part of the total is to be paid.
  const schedule = quote ? scheduleShown(doc.schedule) : [];
  const plan = planSummary(doc);
  if (schedule.length) {
    blocks.push(para("Payment Schedule", { bold: true, size: 10, color: accent, after: 80 }));
    if (plan.line) blocks.push(para(plan.line, { bold: true, after: 80 }));
    const sw = [3000, 1900, CONTENT - 4900];
    blocks.push(
      table(sw, [
        ["Installment", "Amount (₹)", "Status"].map((h, i) =>
          cell([para(h, { bold: true, size: 8, color: accent, align: i === 1 ? "right" : "left" })], sw[i], { shade: "F1F2F4", borders: "bottom", borderColor: accent }),
        ),
        ...plan.rows.map((r) => [
          cell([para(r.label, { bold: true })], sw[0], { borders: "bottom" }),
          cell([para(r.amount > 0 ? inr(r.amount) : "-", { align: "right" })], sw[1], { borders: "bottom" }),
          // Black and grey; red only for an instalment that is overdue.
          cell(
            [para(`${r.state === "received" ? "✓ " : ""}${planWords(r)}`, { bold: r.state === "received" || r.state === "overdue", color: r.state === "overdue" ? "AD2A21" : undefined })],
            sw[2],
            { borders: "bottom" },
          ),
        ]),
      ]),
      gap(160),
    );
  }

  // How to pay on the left (a quotation's sign-off instead), the stamp on the right.
  const left: Paragraph[] = [];
  if (quote) {
    left.push(...signOffLines(doc).map((line, i) => para(line, { bold: i > 0 })));
  } else if (proforma) {
    // The notes, as typed, then the account to pay into. No paid label: payments are recorded on the bill.
    left.push(
      ...(doc.notes ? [para(doc.notes, { bold: true })] : []),
      ...(company.bankDetails ? [para(company.bankDetails, { before: 100 })] : []),
    );
  } else if (company.bankDetails) {
    left.push(para(company.bankDetails));
  }
  const stampWidth = 2200;
  const stamp = pictures.stamp
    ? new Paragraph({ alignment: "center", children: [picture(pictures.stamp, 105, 105)] })
    : para(`For ${company.name}`, { align: "center", color: MUTED });
  blocks.push(
    table(
      [CONTENT - stampWidth, stampWidth],
      [[
        cell(left.length ? left : [para("")], CONTENT - stampWidth, { borders: proforma ? "all" : "none", padding: proforma ? 140 : 0 }),
        cell([stamp], stampWidth, { middle: true }),
      ]],
    ),
    gap(120),
  );
  if (!rateCol && doc.notes) blocks.push(para(doc.notes, { color: MUTED, after: 120 }));
  if (company.terms) blocks.push(para(company.terms, { color: MUTED, after: 120 }));

  if (doc.cancelled) blocks.unshift(para((doc.cancelledLabel ?? "Cancelled").toUpperCase(), { bold: true, size: 16, color: "AD2A21", align: "right", after: 120 }));

  const file = new Document({
    creator: company.name,
    title: `${doc.title} ${doc.number ?? ""}`.trim(),
    styles: { default: { document: { run: { font: FONT, size: 18 } } } },
    sections: [
      {
        // The first page has no running header; later pages say which bill they belong to.
        properties: {
          titlePage: true,
          page: { size: { width: PAGE.width, height: PAGE.height }, margin: { top: 720, bottom: 720, left: PAGE.margin, right: PAGE.margin, header: 360, footer: 360 } },
        },
        headers: {
          first: new Header({ children: [] }),
          default: new Header({
            children: [para(`${doc.title} ${doc.number ?? ""}${client ? ` · ${client.name}` : ""} · continued`.replace("  ", " "), { size: 7, color: MUTED })],
          }),
        },
        // Every page ends with the closing line and its page number.
        footers: { first: closingFooter(), default: closingFooter() },
        children: blocks,
      },
    ],
  });
  return Packer.toBuffer(file);
}

/** The closing line, and "Page 2 of 3" to the right. */
function closingFooter() {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({ text: "This is an electronically generated document; no signature is required.", font: FONT, size: 14, bold: true, color: MUTED }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        children: [
          new TextRun({ children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES], font: FONT, size: 14, color: MUTED }),
        ],
      }),
    ],
  });
}
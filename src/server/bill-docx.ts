import { AlignmentType, Document, Footer, Header, Packer, PageNumber, Paragraph, TextRun, type Table } from "docx";
import {
  detailRows,
  fixedNotes,
  fixedNotesInline,
  gstTable,
  gstinLine,
  showsClientGstin,
  showsCompanyGstin,
  itemColumns,
  isBookingConfirmation,
  layoutWords,
  daysShown,
  chargeLines,
  confirmationLine,
  detailsHeading,
  printsCharges,
  TRANSPORT_HEADING,
  transportColumns,
  transportLines,
  discountColumn,
  discountedRateOf,
  paymentsReceived,
  planSummary,
  printsSchedule,
  planWords,
  rateFirst,
  scheduleShown,
  signOffLines,
  splitDescription,
  totalRows,
  type BillDoc,
  teamAboveClient,
} from "@/lib/bill-document";
import { billPalette } from "@/lib/bill-palette";
import { fmtDateLong, inr } from "@/lib/format";
import { amountInWords } from "@/lib/words";
import type { CompanyPictures } from "./doc-assets";
import { CONTENT, FONT, PAGE, cell, hex, para, picture, run, table } from "./docx-kit";
import { usesBand } from "@/lib/doc-styles";
import { renderBandBillDocx } from "./bill-docx-band";

const accent = hex(billPalette.deep);
const ink = hex(billPalette.ink);
const muted = hex(billPalette.muted);
const line = hex(billPalette.line);
const panel = hex(billPalette.panel);
const stripe = hex(billPalette.stripe);
const white = hex(billPalette.white);

const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));

/*
  The bill as an editable Word file, in the same order as the PDF: letterhead,
  number and date, billed by and to, booking details, items, GST, totals,
  amount in words, payment details, stamp.
*/
export function renderBillDocx(doc: BillDoc, pictures: CompanyPictures) {
  // Every document of a company with its own look (AN Tours) is drawn by its own file.
  if (usesBand(doc)) return renderBandBillDocx(doc, pictures);
  const { company, client, details, layout } = doc;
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
    para(company.name, { bold: true, size: 14, color: ink, after: 35 }),
    ...(company.address ? [para(company.address, { color: muted })] : []),
    ...(showsCompanyGstin(doc) && company.registration ? [para(gstinLine(company.registration), { color: muted })] : []),
    ...(company.email || company.phone ? [para([company.email, company.phone].filter(Boolean).join("  |  "), { color: muted })] : []),
  ];
  blocks.push(
    table(
      [1550, CONTENT - 1550 - 3400, 3400],
      [[
        cell([pictures.logo ? new Paragraph({ children: [picture(pictures.logo, 90, 78)] }) : para(company.initials, { bold: true, size: 16, color: accent })], 1550),
        cell(companyLines, CONTENT - 1550 - 3400),
        cell([para(doc.title, { bold: true, size: 16, color: accent, caps: true, align: "right" })], 3400),
      ]],
    ),
    para("", { borderBottom: { color: line, size: 4 }, after: 160 }),
  );

  // Number, date, place of supply, booking ref.
  const meta: [string, string][] = rateCol
    ? [
        [words.number, doc.number ?? "Draft"],
        [words.date, fmtDateLong(doc.billDate)],
        // A booking confirmation: which one, and the date of its payment.
        ...(confirmationLine(doc) ? [["Confirmation", confirmationLine(doc)!] as [string, string]] : []),
      ]
    : [[words.number, doc.number ?? "Draft"], [words.date, fmtDateLong(doc.billDate)], ["Place of Supply", details.placeOfSupply], ["Booking Ref", details.bookingRef]];
  const quarter = Math.floor(CONTENT / meta.length);
  blocks.push(
    table(
      meta.map(() => quarter),
      [meta.map(([label, value]) => cell([para(label, { size: 7, color: muted, caps: true }), para(value || "-", { bold: true })], quarter, { borders: "all", borderColor: line, shade: panel, padding: 120 }))],
    ),
    gap(),
  );

  // Billed by and to.
  const half = CONTENT / 2;
  const toLines = client
    ? [
        ...(teamAboveClient(layout, details) ? [para(details.bookingRef, { bold: true })] : []),
        para(client.name, { bold: !(teamAboveClient(layout, details)) }),
        ...(client.address ? [para(client.address, { color: muted })] : []),
        ...(showsClientGstin(doc) && client.registration ? [para(gstinLine(client.registration), { color: muted })] : []),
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
              ...(company.address ? [para(company.address, { color: muted })] : []),
              ...(showsCompanyGstin(doc) && company.registration ? [para(gstinLine(company.registration), { color: muted })] : []),
            ],
            half,
            { borders: "all", borderColor: line, padding: 120 },
          ),
          cell(toCell, half, { borders: "all", borderColor: line, padding: 120 }),
        ]],
      ),
      gap(),
    );
  }

  // Booking details, two pairs a row.
  const rows = detailRows(doc);
  if (rows.length || (quote && details.eventName)) {
    blocks.push(
      para(detailsHeading(doc), { bold: true, size: 10, color: accent, after: 80 }),
    );
  }
  if (rows.some(([, value]) => value.length > 110)) {
    blocks.push(
      ...rows.flatMap(([label, value]) => [para(label, { color: muted }), para(value, { bold: true, after: 55 })]),
      gap(),
    );
  } else if (rows.length) {
    const w = [1700, half - 1700, 1700, half - 1700];
    const pairs: [string, string][][] = [];
    for (let i = 0; i < rows.length; i += 2) pairs.push(rows.slice(i, i + 2));
    blocks.push(
      table(
        w,
        pairs.map((pair) => [
          cell([para(pair[0][0], { color: muted })], w[0], { shade: panel, padding: 40 }),
          cell([para(pair[0][1], { bold: true })], w[1], { shade: panel, padding: 40 }),
          cell([para(pair[1]?.[0] ?? "", { color: muted })], w[2], { shade: panel, padding: 40 }),
          cell([para(pair[1]?.[1] ?? "", { bold: true })], w[3], { shade: panel, padding: 40 }),
        ]),
      ),
      gap(),
    );
  }

  // Items: rooms and anything else, then transport in a table of its own.
  const itemsTable = (heading: string, columns: ReturnType<typeof itemColumns>, items: BillDoc["lines"], withDisc: boolean) => {
  blocks.push(para(heading, { bold: true, size: 10, color: accent, after: 80 }));
  // A room discount adds a column after the rate: "Discount for <event>".
  const discCol = withDisc ? discountColumn(doc) : null;
  const discHead = discCol ? [`${discCol} (₹)`] : [];
  const widths = discCol
    ? rateCol
      ? [3000, 1500, 1500, 1200, 1200, 1778]
      : [600, 2700, 1100, 1100, 1500, 1500, 1678]
    : rateCol
      ? [4100, 1720, 1320, 1320, 1718]
      : [700, 3500, 1300, 1300, 1660, 1718];
  const head = rateCol
    ? [columns.item, columns.rate, ...discHead, columns.qty, columns.days, columns.amount]
    : ["S. No", columns.item, columns.qty, columns.days, columns.rate, ...discHead, columns.amount];
  const headerRow = head.map((h, i) =>
    cell([para(h, { bold: true, size: 8, color: white, align: i >= (rateCol ? 1 : 2) ? "right" : "left" })], widths[i], { shade: ink, padding: 100 }),
  );
  const itemRows = items.map((l, i) => {
    const d = splitDescription(l);
    const item = [para(d.name, { bold: true }), ...(d.details ? [para(d.details, { color: muted })] : []), ...(d.stay ? [para(d.stay, { color: muted })] : [])];
    const num = (v: string, bold = false) => [para(v, { align: "right", bold })];
    const disc = discCol ? [num(discountedRateOf(l) === null ? "–" : inr(discountedRateOf(l)!), true)] : [];
    const cells = rateCol
      ? [item, num(inr(l.rate)), ...disc, num(String(l.quantity)), num(daysShown(l)), num(inr(l.amount), true)]
      : [[para(String(i + 1), { color: muted })], item, num(String(l.quantity)), num(daysShown(l)), num(inr(l.rate)), ...disc, num(inr(l.amount), true)];
    return cells.map((c, j) => cell(c, widths[j], { borders: "bottom", borderColor: line, shade: i % 2 ? stripe : undefined, padding: 95 }));
  });
  blocks.push(table(widths, [headerRow, ...itemRows], { header: true }), gap(160));
  };
  if (printsCharges(doc)) itemsTable(words.charges, cols, chargeLines(doc), true);
  if (transportLines(doc).length) itemsTable(TRANSPORT_HEADING, transportColumns(layout), transportLines(doc), false);

  // GST table on the GST bill.
  if (layout === "gst") {
    blocks.push(para("GST Calculation", { bold: true, size: 10, color: accent, after: 80 }));
    const gw = [1500, 1300, 1700, 1500];
    blocks.push(
      table(gw, [
        ["Tax Type", "Rate (%)", "Taxable (₹)", "GST (₹)"].map((h, i) => cell([para(h, { color: muted, size: 8, align: i ? "right" : "left" })], gw[i], { borders: "bottom" })),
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
  const tw = [2900, 2000];
  blocks.push(
    table(
      tw,
      totalRows(doc).map((r) =>
        r.strong
          ? [
              cell([para(r.label, { bold: true, size: 10.5, color: white })], tw[0], { shade: accent, padding: 100 }),
              cell([para(money(r.value), { bold: true, size: 10.5, color: white, align: "right" })], tw[1], { shade: accent, padding: 100 }),
            ]
          : [cell([para(r.label, { color: muted })], tw[0], { borders: "bottom", borderColor: line, padding: 55 }), cell([para(money(r.value), { align: "right" })], tw[1], { borders: "bottom", borderColor: line, padding: 55 })],
      ),
      { align: "right" },
    ),
    para([run("Total in words: ", { color: muted }), run(amountInWords(Math.max(doc.total, 0)), { bold: true })], {
      before: 200,
      after: 200,
    }),
  );

  // Quotation: when each part of the total is to be paid.
  const schedule = printsSchedule(doc.layout) ? scheduleShown(doc.schedule) : [];
  const plan = planSummary(doc);
  if (schedule.length) {
    blocks.push(para("Payment Schedule", { bold: true, size: 10, color: accent, after: 80 }));
    if (plan.line) blocks.push(para(plan.line, { bold: true, after: 80 }));
    const sw = [3000, 1900, CONTENT - 4900];
    blocks.push(
      table(sw, [
        ["Installment", "Amount (₹)", "Status"].map((h, i) =>
          cell([para(h, { bold: true, size: 8, color: white, align: i === 1 ? "right" : "left" })], sw[i], { shade: ink, padding: 100 }),
        ),
        ...plan.rows.map((r) => [
          cell([para(r.label, { bold: true })], sw[0], { borders: "bottom" }),
          cell([para(r.amount > 0 ? inr(r.amount) : "-", { align: "right" })], sw[1], { borders: "bottom" }),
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

  // Booking confirmation: the payments received up to this one, and what is left.
  const received = paymentsReceived(doc);
  if (received) {
    blocks.push(para("Payments Received", { bold: true, size: 10, color: accent, after: 80 }));
    const pw = [600, 1900, CONTENT - 4400, 1900];
    blocks.push(
      table(pw, [
        ["#", "Date", "Paid by", "Amount (₹)"].map((h, i) =>
          cell([para(h, { bold: true, size: 8, color: white, align: i === 3 ? "right" : "left" })], pw[i], { shade: ink, padding: 100 }),
        ),
        ...received.rows.map((r) => [
          cell([para(String(r.no))], pw[0], { borders: "bottom" }),
          cell([para(r.date)], pw[1], { borders: "bottom" }),
          cell([para(r.by || "-")], pw[2], { borders: "bottom" }),
          cell([para(inr(r.amount), { align: "right" })], pw[3], { borders: "bottom" }),
        ]),
        [
          cell([para("")], pw[0]),
          cell([para("")], pw[1]),
          cell([para("Total received", { align: "right" })], pw[2]),
          cell([para(inr(received.received), { bold: true, align: "right" })], pw[3]),
        ],
        [
          cell([para("")], pw[0]),
          cell([para("")], pw[1]),
          cell([para(received.balanceLabel, { bold: true, align: "right" })], pw[2]),
          cell([para(inr(received.balance), { bold: true, size: 10, align: "right" })], pw[3]),
        ],
      ]),
      gap(160),
    );
  }

  // The fixed notes for this kind of document; only their blanks follow the bill.
  const fixed = fixedNotes(doc);
  const notesBlock =
    fixed && !fixedNotesInline(fixed)
      ? [
          para(fixed.heading, { bold: true, size: 10, color: accent, after: 80 }),
          ...fixed.points.map((point) => para(`•  ${point}`, { after: 30 })),
          ...fixed.lines.map((line) => para(line, { before: fixed.points.length ? 60 : 0 })),
          ...(fixed.closing ? [para(fixed.closing, { before: 120 })] : []),
          gap(160),
        ]
      : [];
  // In the order of the PDF: a confirmation's notes come before its sign-off, a proforma's after its bank details.
  if (!proforma) blocks.push(...notesBlock);

  // How to pay on the left (a quotation's sign-off instead), the stamp on the right.
  const left: Paragraph[] = [];
  if (quote) {
    left.push(...signOffLines(doc).map((line, i) => para(line, { bold: i > 0 })));
  } else if (proforma) {
    // The notes, as typed, then the account to pay into. No paid label: payments are recorded on the bill.
    left.push(
      ...(doc.notes ? [para(doc.notes, { bold: true })] : []),
      ...(company.bankDetails ? [para(company.bankDetails, { before: doc.notes ? 100 : 0 })] : []),
    );
  } else if (company.bankDetails) {
    left.push(para(company.bankDetails));
  }
  const stampWidth = 2200;
  const stamp = pictures.stamp
    ? new Paragraph({ alignment: "center", children: [picture(pictures.stamp, 105, 105)] })
    : para(`For ${company.name}`, { align: "center", color: muted });
  blocks.push(
    para("", { borderBottom: { color: line, size: 4 }, after: 100 }),
    table(
      [CONTENT - stampWidth, stampWidth],
      [[
        cell(left.length ? left : [para("")], CONTENT - stampWidth, { shade: !quote && left.length ? panel : undefined, padding: !quote && left.length ? 120 : 0 }),
        cell([stamp], stampWidth, { middle: true }),
      ]],
    ),
    gap(120),
  );
  if (proforma) blocks.push(...notesBlock);
  if (fixed && fixedNotesInline(fixed)) blocks.push(para([run(`${fixed.heading}: `, { bold: true }), run(fixed.lines.join(" "))], { after: 120 }));
  if (!rateCol && doc.notes) blocks.push(para(doc.notes, { color: muted, after: 120 }));
  if (company.terms) blocks.push(para(company.terms, { color: muted, after: 120 }));

  if (doc.cancelled) blocks.unshift(para((doc.cancelledLabel ?? "Cancelled").toUpperCase(), { bold: true, size: 16, color: "AD2A21", align: "right", after: 120 }));

  const file = new Document({
    creator: company.name,
    title: `${doc.title} ${doc.number ?? ""}`.trim(),
    styles: { default: { document: { run: { font: FONT, size: 18, color: ink } } } },
    sections: [
      {
        // The first page has no running header; later pages say which bill they belong to.
        properties: {
          titlePage: true,
          page: { size: { width: PAGE.width, height: PAGE.height }, margin: { top: 720, bottom: 720, left: PAGE.margin, right: PAGE.margin, header: 360, footer: 360 } },
        },
        headers: {
          first: new Header({ children: [para("", { size: 4, borderBottom: { color: hex(billPalette.accent), size: 22 } })] }),
          default: new Header({
            children: [para(`${doc.title} ${doc.number ?? ""}${client ? ` · ${client.name}` : ""} · continued`.replace("  ", " "), { size: 7, color: muted })],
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
          new TextRun({ text: "This is an electronically generated document; no signature is required.", font: FONT, size: 14, bold: true, color: muted }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        children: [
          new TextRun({ children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES], font: FONT, size: 14, color: muted }),
        ],
      }),
    ],
  });
}
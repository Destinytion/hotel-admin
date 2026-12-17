import { AlignmentType, Document, Footer, Header, Packer, PageNumber, Paragraph, TextRun, type Table } from "docx";
import {
  daysShown,
  gstTable,
  gstinLine,
  isBookingConfirmation,
  discountColumn,
  discountedRateOf,
  confirmationLine,
  paymentsReceived,
  planSummary,
  printsSchedule,
  planWords,
  rateFirst,
  scheduleShown,
  showsClientGstin,
  showsCompanyGstin,
  splitDescription,
  chargeLines,
  printsCharges,
  transportLines,
  teamAboveClient,
  totalRows,
  type BillDoc,
} from "@/lib/bill-document";
import {
  bandColumns,
  bandStayHeading,
  bandTransportColumns,
  bandDetailRows,
  bandInstalment,
  bandMeta,
  bandNotes,
  bandPalette,
  bandSignOff,
  bandToLabel,
  bandTotalLabel,
  styleWords,
} from "@/lib/doc-styles";
import { fmtDateLong, inr } from "@/lib/format";
import { amountInWords } from "@/lib/words";
import type { CompanyPictures } from "./doc-assets";
import { CONTENT, FONT, PAGE, cell, hex, para, picture, run, table } from "./docx-kit";

/*
  Every AN Tours document as a Word file, in the order and look of its PDF
  (bill-pdf-band.tsx): the logo on white over an amber line, the client
  beside the stay, charcoal table headings, a plain total line.
*/
const char = hex(bandPalette.char);
const amber = hex(bandPalette.amber);
const ink = hex(bandPalette.ink);
const muted = hex(bandPalette.muted);
const line = hex(bandPalette.line);
const sand = hex(bandPalette.sand);
const white = hex(bandPalette.white);
const W = styleWords("band");

const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));
const plain = (n: number) => inr(n).replace("₹", "");
const heading = (text: string) => para(text, { bold: true, size: 8, color: char, caps: true, before: 220, after: 90, borderBottom: { color: line, size: 4 } });
const kicker = (text: string) => para(text, { bold: true, size: 7, color: muted, caps: true, after: 50 });

export function renderBandBillDocx(doc: BillDoc, pictures: CompanyPictures) {
  const { company, client, details, layout } = doc;
  const quote = layout === "quotation";
  const proforma = layout === "proforma";
  const confirmed = isBookingConfirmation(doc);
  const blocks: (Paragraph | Table)[] = [];
  const contact = [company.address, company.phone, company.email].filter((v) => v.trim()).join("  ·  ");

  // The top, on white, over an amber line.
  const logoW = 1750;
  const rightW = 3400;
  const midW = CONTENT - logoW - rightW;
  const top = { padding: 40, middle: true };
  blocks.push(
    table(
      [logoW, midW, rightW],
      [[
        cell(
          [pictures.logo ? new Paragraph({ children: [picture(pictures.logo, 96, 85)] }) : para(company.initials, { bold: true, size: 16, color: char })],
          logoW,
          top,
        ),
        cell(
          [
            para(company.name, { bold: true, size: 15, color: char }),
            ...(contact ? [para(contact, { size: 8, color: muted, before: 30 })] : []),
            ...(showsCompanyGstin(doc) && company.registration ? [para(gstinLine(company.registration), { size: 8, color: muted })] : []),
          ],
          midW,
          top,
        ),
        cell(
          [
            para(doc.title, { bold: true, size: 7.5, color: muted, caps: true, align: "right" }),
            para(doc.number ?? "Draft", { bold: true, size: 13, color: char, align: "right", before: 60 }),
            para(`${W.issued} ${fmtDateLong(doc.billDate)}`, { size: 8, color: muted, align: "right", before: 40 }),
            ...(confirmationLine(doc) ? [para(`Confirmation ${confirmationLine(doc)}`, { size: 8.5, bold: true, align: "right", before: 20 })] : []),
          ],
          rightW,
          top,
        ),
      ]],
    ),
    para("", { after: 0, borderBottom: { color: amber, size: 24 } }),
    para("", { after: 200 }),
  );

  // Who it is for, beside the stay.
  const leftW = Math.round(CONTENT * 0.44);
  const stayW = CONTENT - leftW;
  const team = teamAboveClient(layout, details);
  const forLines = [
    ...(client
      ? [
          ...(team ? [para(details.bookingRef, { bold: true, size: 10.5 })] : []),
          para(client.name, { bold: !team, size: team ? 9 : 10.5 }),
          ...(client.address ? [para(client.address, { color: muted })] : []),
          ...(showsClientGstin(doc) && client.registration ? [para(gstinLine(client.registration), { color: muted })] : []),
        ]
      : [para("")]),
    ...bandMeta(doc).map(([label, value], i) => para([run(`${label}: `, { color: muted }), run(value)], { before: i ? 0 : 100 })),
  ];
  const rows = bandDetailRows(doc);
  const stayLines =
    rows.length || (quote && details.eventName)
      ? [
          kicker(quote && details.eventName ? `${bandStayHeading(doc)} · ${details.eventName}` : bandStayHeading(doc)),
          table(
            [1400, stayW - 1400 - 260],
            rows.map(([label, value]) => [cell([para(label, { color: muted })], 1400, { padding: 15 }), cell([para(value, { align: "right" })], stayW - 1400 - 260, { padding: 15 })]),
          ),
        ]
      : [para("")];
  blocks.push(
    table(
      [leftW, stayW],
      [[cell([kicker(bandToLabel(layout)), ...forLines], leftW, { padding: 0 }), cell(stayLines, stayW, { padding: 0 })]],
    ),
  );

  if (quote && doc.notes) blocks.push(para(doc.notes, { before: 240 }));

  // Charges: rooms and anything else, then transport in a table of its own.
  const itemsTable = (title: string, cols: ReturnType<typeof bandColumns>, items: BillDoc["lines"]) => {
  blocks.push(heading(title));
  const widths = cols.map((c) => Math.round((CONTENT * c.width) / 100));
  widths[widths.length - 1] = CONTENT - widths.slice(0, -1).reduce((a, b) => a + b, 0);
  const head = cols.map((c, i) => cell([para(c.label, { bold: true, size: 8, color: white, align: c.right ? "right" : "left" })], widths[i], { shade: char, padding: 90 }));
  const itemRows = items.map((l, n) => {
    const d = splitDescription(l);
    const value = { sno: String(n + 1), rate: plain(l.rate), disc: discountedRateOf(l) === null ? "–" : plain(discountedRateOf(l)!), qty: String(l.quantity), days: daysShown(l), amount: plain(l.amount) };
    return cols.map((c, j) =>
      cell(
        c.key === "item"
          ? [para(d.name), ...(d.details ? [para(d.details, { color: muted, size: 8 })] : []), ...(d.stay ? [para(d.stay, { color: muted, size: 8 })] : [])]
          : [para(value[c.key], { align: c.right ? "right" : "left", color: c.right ? undefined : muted })],
        widths[j],
        { borders: "bottom", borderColor: line, padding: 90 },
      ),
    );
  });
  blocks.push(table(widths, [head, ...itemRows], { header: true }), para("", { after: 120 }));
  };
  if (printsCharges(doc)) itemsTable(W.charges, bandColumns(layout, discountColumn(doc)), chargeLines(doc));
  if (transportLines(doc).length) itemsTable("Transport", bandTransportColumns(layout), transportLines(doc));

  // GST table (a GST invoice), then the totals: a charcoal line above the total, no fill.
  if (layout === "gst") {
    const gw = [1300, 1000, 1500, 1500];
    blocks.push(
      table(gw, [
        ["Tax", "Rate", "Taxable (₹)", "GST (₹)"].map((h, i) => cell([para(h, { bold: true, size: 8, color: char, align: i ? "right" : "left" })], gw[i], { shade: sand, padding: 60 })),
        ...gstTable(doc).map((g) => {
          const o = g.taxable === null ? { padding: 40 } : ({ padding: 40, borders: "bottom", borderColor: line } as const);
          const bold = g.taxable === null;
          return [
            cell([para(g.type, { bold })], gw[0], o),
            cell([para(g.rate, { bold, align: "right" })], gw[1], o),
            cell([para(g.taxable === null ? "" : plain(g.taxable), { bold, align: "right" })], gw[2], o),
            cell([para(plain(g.amount), { bold, align: "right" })], gw[3], o),
          ];
        }),
      ]),
      para("", { after: 120 }),
    );
  }
  const tw = [2800, 1900];
  const totals = totalRows(doc);
  blocks.push(
    table(
      tw,
      totals.map((r, i) => {
        // The row above the total carries the charcoal line under it.
        const above = totals[i + 1]?.strong ? ({ borders: "bottom", borderColor: char } as const) : {};
        return r.strong
          ? [
              cell([para(bandTotalLabel(layout, r.label), { bold: true, size: 11, color: char })], tw[0], { padding: 80, borders: "none" }),
              cell([para(money(r.value), { bold: true, size: 11, color: char, align: "right" })], tw[1], { padding: 80, borders: "none" }),
            ]
          : [cell([para(r.label, { color: muted })], tw[0], { padding: 30, ...above }), cell([para(money(r.value), { align: "right" })], tw[1], { padding: 30, ...above })];
      }),
      { align: "right" },
    ),
  );
  blocks.push(para([run(`${W.inWords}: `, { color: muted }), run(amountInWords(Math.max(doc.total, 0)))], { before: 160 }));

  // A quotation's payment plan.
  const plan = planSummary(doc);
  if (printsSchedule(doc.layout) && scheduleShown(doc.schedule).length) {
    blocks.push(heading(W.schedule));
    if (plan.line) blocks.push(para(plan.line, { after: 80 }));
    const sw = [2200, 1900, CONTENT - 4100];
    blocks.push(
      table(sw, [
        W.scheduleCols.map((h, i) => cell([para(h, { bold: true, size: 8, color: white, align: i === 1 ? "right" : "left" })], sw[i], { shade: char, padding: 90 })),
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

  // A booking confirmation: the payments received up to this one, and what is left.
  const received = paymentsReceived(doc);
  if (received) {
    blocks.push(heading(W.received));
    const pw = [600, 1900, CONTENT - 4400, 1900];
    const blank = (w: number) => cell([para("")], w);
    blocks.push(
      table(pw, [
        ["#", "Date", "Paid by", "Amount (₹)"].map((h, i) => cell([para(h, { bold: true, size: 8, color: white, align: i === 3 ? "right" : "left" })], pw[i], { shade: char, padding: 90 })),
        ...received.rows.map((r) => [
          cell([para(String(r.no))], pw[0], { borders: "bottom", borderColor: line }),
          cell([para(r.date)], pw[1], { borders: "bottom", borderColor: line }),
          cell([para(r.by || "-")], pw[2], { borders: "bottom", borderColor: line }),
          cell([para(plain(r.amount), { align: "right" })], pw[3], { borders: "bottom", borderColor: line }),
        ]),
        [blank(pw[0]), blank(pw[1]), cell([para("Total received", { align: "right" })], pw[2]), cell([para(plain(received.received), { bold: true, align: "right" })], pw[3])],
        [blank(pw[0]), blank(pw[1]), cell([para(received.balanceLabel, { bold: true, align: "right" })], pw[2]), cell([para(inr(received.balance), { bold: true, size: 10, align: "right" })], pw[3])],
      ]),
    );
  }

  // Terms, numbered when there is more than one.
  const notes = bandNotes(doc);
  if (notes) {
    const many = notes.points.length > 1;
    blocks.push(heading(W.notesHeading), ...notes.points.map((point, i) => para(many ? `${i + 1}.  ${point}` : point, { after: 30 })));
  }
  if (company.terms) blocks.push(para(company.terms, { color: muted, before: 80 }));

  // The sign-off (a quotation) or how to pay (the others), and the stamp on the right.
  const left = quote
    ? [
        ...(confirmed && notes?.closing ? [para(notes.closing, { after: 160 })] : []),
        ...bandSignOff(doc).map((l, i) => para(l, { bold: i === 1, color: i === 2 ? muted : undefined })),
      ]
    : [
        ...(notes?.closing ? [para(notes.closing, { after: 160 })] : []),
        ...((proforma && doc.notes) || company.bankDetails
          ? [
              table(
                [CONTENT - 2200],
                [[
                  cell(
                    [
                      ...(proforma && doc.notes ? [para(doc.notes, { bold: true, after: company.bankDetails ? 80 : 0 })] : []),
                      ...(company.bankDetails ? [para(company.bankDetails)] : []),
                    ],
                    CONTENT - 2200,
                    { shade: sand, padding: 110 },
                  ),
                ]],
              ),
            ]
          : []),
        ...(!rateFirst(layout) && doc.notes ? [para(doc.notes, { color: muted, before: 100 })] : []),
      ];
  const stampW = 2000;
  const stamp = pictures.stamp
    ? new Paragraph({ alignment: "center", children: [picture(pictures.stamp, quote ? 90 : 110, quote ? 90 : 110)] })
    : para(quote ? "" : `For ${company.name}`, { color: muted, align: "center" });
  blocks.push(
    para("", { after: 200 }),
    table(
      [CONTENT - stampW, stampW],
      [[cell(left.length ? left : [para("")], CONTENT - stampW, { padding: 0 }), cell([stamp], stampW, { middle: true })]],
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
          default: new Header({ children: [para(`${company.name} · ${doc.title} ${doc.number ?? ""}`.trim(), { size: 7, color: muted, borderBottom: { color: amber, size: 12 } })] }),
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

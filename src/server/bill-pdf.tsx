import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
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
import { pdfImage, registerPdfFonts, type CompanyPictures } from "./doc-assets";
import { usesBand } from "@/lib/doc-styles";
import { BandBillDocument } from "./bill-pdf-band";

const { ink: INK, muted: MUTED, line: LINE, panel: SOFT, accent, deep, stripe, white } = billPalette;
// The foot line of an A4 page, measured from the top: with the page's line height set, react-pdf drops a numbered line placed from the bottom.
const FOOT = 815;

const s = StyleSheet.create({
  page: { paddingTop: 37, paddingBottom: 42, backgroundColor: white, paddingHorizontal: 36, fontFamily: "Inter", fontSize: 9, color: INK, lineHeight: 1.4 },
  row: { flexDirection: "row" },
  muted: { color: MUTED },
  strong: { fontWeight: 600 },
  label: { fontSize: 7, color: MUTED, textTransform: "uppercase" },
  section: { marginTop: 12 },
  heading: { fontSize: 9.5, fontWeight: 600, marginBottom: 5 },
  cell: { paddingVertical: 5, paddingHorizontal: 5 },
  right: { textAlign: "right" },
});

const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));

function BillDocument({ doc, pictures, pages }: { doc: BillDoc; pictures: CompanyPictures; pages: number }) {
  const { company, client, details, layout } = doc;
  const cols = itemColumns(layout);
  const rows = detailRows(doc);
  const wideBooking = rows.some(([, value]) => value.length > 110);
  const proforma = layout === "proforma";
  const quote = layout === "quotation";
  // Proforma and quotation put the rate before the number and days.
  const rateCol = rateFirst(layout);
  const section = quote ? { marginTop: 8 } : s.section;
  const cell = quote ? { paddingVertical: 3.5, paddingHorizontal: 5 } : s.cell;
  const words = layoutWords(layout, isBookingConfirmation(doc));
  const fixed = fixedNotes(doc);
  /*
    The fixed notes sit in the last block, beside the stamp, in slightly
    smaller text. As a section of their own above it they pushed the stamp
    onto a second page by itself. The block is never split: when it does not
    fit, the notes, the bank details or sign-off and the stamp move on together.
  */
  const notesBlock =
    fixed && !fixedNotesInline(fixed) ? (
      <View style={{ fontSize: 8, lineHeight: 1.3 }}>
        <Text style={[s.strong, { color: accent, fontSize: 9, marginBottom: 2 }]}>{fixed.heading}</Text>
        {fixed.points.map((point) => (
          <View key={point} style={s.row}>
            <Text style={{ width: 8 }}>•</Text>
            <Text style={{ flex: 1 }}>{point}</Text>
          </View>
        ))}
        {fixed.lines.map((line) => (
          <Text key={line} style={{ marginTop: fixed.points.length ? 2 : 0 }}>
            {line}
          </Text>
        ))}
        {fixed.closing ? <Text style={{ marginTop: 4 }}>{fixed.closing}</Text> : null}
      </View>
    ) : null;
  const schedule = printsSchedule(doc.layout) ? scheduleShown(doc.schedule) : [];
  const plan = planSummary(doc);
  const received = paymentsReceived(doc);
  const confirmation = confirmationLine(doc);
  const meta: [string, string][] = rateCol
    ? [
        [words.number, doc.number ?? "Draft"],
        [words.date, fmtDateLong(doc.billDate)],
        ...(confirmation ? [["Confirmation", confirmation] as [string, string]] : []),
      ]
    : [
        [words.number, doc.number ?? "Draft"],
        [words.date, fmtDateLong(doc.billDate)],
        ["Place of Supply", details.placeOfSupply],
        ["Booking Ref", details.bookingRef],
      ];
  // Column widths of the items table, out of 100.
  // A room discount adds a column after the rate: "Discount for <event>".
  const discCol = discountColumn(doc);
  const widths = discCol
    ? rateCol
      ? { sno: 0, item: 32, rate: 14, disc: 14, qty: 12, days: 11, amount: 17 }
      : { sno: 6, item: 30, rate: 14, disc: 14, qty: 10, days: 10, amount: 16 }
    : rateCol
      ? { sno: 0, item: 40, rate: 17, disc: 0, qty: 13, days: 13, amount: 17 }
      : { sno: 7, item: 36, rate: 16, disc: 0, qty: 12, days: 12, amount: 17 };
  const discHead = discCol ? <Text style={[cell, s.right, { width: `${widths.disc}%` }]}>{`${discCol} (₹)`}</Text> : null;
  const discCell = (l: BillDoc["lines"][number]) =>
    discCol ? <Text style={[cell, s.right, s.strong, { width: `${widths.disc}%` }]}>{discountedRateOf(l) === null ? "–" : inr(discountedRateOf(l)!)}</Text> : null;

  // The items table, drawn for the charges and again for transport. The transport table never has the discount column.
  const plainWidths = rateCol
    ? { sno: 0, item: 40, rate: 17, disc: 0, qty: 13, days: 13, amount: 17 }
    : { sno: 7, item: 36, rate: 16, disc: 0, qty: 12, days: 12, amount: 17 };
  const itemsTable = (heading: string, head: ReturnType<typeof itemColumns>, items: BillDoc["lines"], withDisc: boolean) => {
    const w = withDisc ? widths : plainWidths;
    const dh = withDisc ? discHead : null;
    const dc = (l: BillDoc["lines"][number]) => (withDisc ? discCell(l) : null);
    return (
      <View style={section}>
        <Text style={[s.heading, { color: accent }]} minPresenceAhead={withDisc ? undefined : 40}>{heading}</Text>
        {/* fixed: the column headings repeat on every page the table runs onto. */}
        <View fixed style={[s.row, { backgroundColor: INK, color: white, fontWeight: 600, fontSize: 8 }]}>
          {rateCol ? null : <Text style={[cell, { width: `${w.sno}%` }]}>S. No</Text>}
          <Text style={[cell, { width: `${w.item}%` }]}>{head.item}</Text>
          {rateCol ? <Text style={[cell, s.right, { width: `${w.rate}%` }]}>{head.rate}</Text> : null}
          {rateCol ? dh : null}
          <Text style={[cell, s.right, { width: `${w.qty}%` }]}>{head.qty}</Text>
          <Text style={[cell, s.right, { width: `${w.days}%` }]}>{head.days}</Text>
          {rateCol ? null : <Text style={[cell, s.right, { width: `${w.rate}%` }]}>{head.rate}</Text>}
          {rateCol ? null : dh}
          <Text style={[cell, s.right, { width: `${w.amount}%` }]}>{head.amount}</Text>
        </View>
        {items.map((l, i) => {
          const d = splitDescription(l);
          return (
            <View key={l.key} style={[s.row, { borderBottomWidth: 1, borderBottomColor: LINE, backgroundColor: i % 2 ? stripe : white }]} wrap={false}>
              {rateCol ? null : <Text style={[cell, s.muted, { width: `${w.sno}%` }]}>{i + 1}</Text>}
              <View style={[cell, { width: `${w.item}%` }]}>
                <Text style={s.strong}>{d.name}</Text>
                {d.details ? <Text style={s.muted}>{d.details}</Text> : null}
                {d.stay ? <Text style={s.muted}>{d.stay}</Text> : null}
              </View>
              {rateCol ? <Text style={[cell, s.right, { width: `${w.rate}%` }]}>{inr(l.rate)}</Text> : null}
              {rateCol ? dc(l) : null}
              <Text style={[cell, s.right, { width: `${w.qty}%` }]}>{String(l.quantity)}</Text>
              <Text style={[cell, s.right, { width: `${w.days}%` }]}>{daysShown(l)}</Text>
              {rateCol ? null : <Text style={[cell, s.right, { width: `${w.rate}%` }]}>{inr(l.rate)}</Text>}
              {rateCol ? null : dc(l)}
              <Text style={[cell, s.right, s.strong, { width: `${w.amount}%` }]}>{inr(l.amount)}</Text>
            </View>
          );
        })}
      </View>
    );
  };

  return (
    <Document title={`${doc.title} ${doc.number ?? ""}`.trim()} author={company.name} creator="Hotel Admin">
      <Page size="A4" style={[s.page, quote ? { paddingTop: 32, fontSize: 8.5, lineHeight: 1.32 } : {}]}>
        <View fixed style={{ position: "absolute", top: 0, left: 0, right: 0, height: 6, backgroundColor: accent }} />
        {doc.cancelled ? (
          <Text
            style={{ position: "absolute", zIndex: 1, top: 150, right: 40, borderWidth: 2, borderColor: "#ad2a21", color: "#ad2a21", paddingVertical: 4, paddingHorizontal: 10, fontSize: 18, fontWeight: 600, transform: "rotate(-8deg)" }}
          >
            {(doc.cancelledLabel ?? "Cancelled").toUpperCase()}
          </Text>
        ) : null}

        {/* Letterhead */}
        <View style={[s.row, { justifyContent: "space-between", paddingBottom: quote ? 8 : 10 }]}>
          <View style={[s.row, { width: "65%" }]}>
            {pictures.logo ? (
              // eslint-disable-next-line jsx-a11y/alt-text
              <Image src={pdfImage(pictures.logo)} style={{ width: 77, height: quote ? 54 : 62, flexShrink: 0, objectFit: "contain", marginRight: 12 }} />
            ) : (
              <View style={{ width: 34, height: 34, borderRadius: 4, backgroundColor: accent, alignItems: "center", justifyContent: "center", marginRight: 10 }}>
                <Text style={{ color: "#fefefe", fontWeight: 600, fontSize: 12 }}>{company.initials}</Text>
              </View>
            )}
            <View style={{ flexShrink: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.25, marginBottom: 2 }}>{company.name}</Text>
              {company.address ? <Text style={s.muted}>{company.address}</Text> : null}
              {showsCompanyGstin(doc) && company.registration ? <Text style={s.muted}>{gstinLine(company.registration)}</Text> : null}
              {company.email || company.phone ? (
                <Text style={s.muted}>{[company.email, company.phone].filter(Boolean).join("  |  ")}</Text>
              ) : null}
            </View>
          </View>
          <Text style={{ width: "34%", textAlign: "right", fontSize: 16, lineHeight: 1.15, fontWeight: 600, color: deep, textTransform: "uppercase", paddingTop: 2 }}>{doc.title}</Text>
        </View>
        <View style={{ height: 1, backgroundColor: LINE }} />

        {/* Number, date, place of supply, booking ref */}
        <View style={[s.row, { marginTop: 10, backgroundColor: SOFT, borderWidth: 1, borderColor: LINE, borderRadius: 4 }]}>
          {meta.map(([label, value], i) => (
            <View key={label} style={{ flex: 1, paddingVertical: quote ? 5 : 7, paddingHorizontal: 8, borderLeftWidth: i ? 1 : 0, borderLeftColor: LINE }}>
              <Text style={s.label}>{label}</Text>
              <Text style={s.strong}>{value || "-"}</Text>
            </View>
          ))}
        </View>

        {/* Billed by and to */}
        <View style={[s.row, section, { borderWidth: 1, borderColor: LINE, borderRadius: 4, padding: quote ? 6 : 8 }]} wrap={false}>
          {/* A quotation is a letter: only who it is to, the letterhead says who from. */}
          {quote ? null : (
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[s.label, { color: accent, fontWeight: 600, marginBottom: 2 }]}>{words.by}</Text>
              <Text style={s.strong}>{company.name}</Text>
              {company.address ? <Text style={s.muted}>{company.address}</Text> : null}
              {showsCompanyGstin(doc) && company.registration ? <Text style={s.muted}>{gstinLine(company.registration)}</Text> : null}
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={[s.label, { color: accent, fontWeight: 600, marginBottom: 2 }]}>{words.to}</Text>
            {client ? (
              <>
                {teamAboveClient(layout, details) ? <Text style={s.strong}>{details.bookingRef}</Text> : null}
                <Text style={teamAboveClient(layout, details) ? {} : s.strong}>{client.name}</Text>
                {client.address ? <Text style={s.muted}>{client.address}</Text> : null}
                {showsClientGstin(doc) && client.registration ? <Text style={s.muted}>{gstinLine(client.registration)}</Text> : null}
              </>
            ) : null}
          </View>
        </View>

        {/* The quotation's letter, as typed. */}
        {quote && doc.notes ? <Text style={{ marginTop: 8 }}>{doc.notes}</Text> : null}

        {/* Booking details */}
        {rows.length || (quote && details.eventName) ? (
          <View style={section}>
            <Text style={[s.heading, { color: accent }]} minPresenceAhead={24}>
              {detailsHeading(doc)}
            </Text>
            <View style={{ backgroundColor: SOFT, borderRadius: 4, paddingVertical: 6, paddingHorizontal: 8 }}>
              {wideBooking ? rows.map(([label, value]) => (
                <Text key={label} style={{ paddingVertical: 1.5 }}>
                  <Text style={s.muted}>{label}{"  "}</Text>
                  <Text style={s.strong}>{value}</Text>
                </Text>
              )) : (
                <View style={{ flexDirection: "row", flexWrap: "wrap" }} wrap={false}>
                  {rows.map(([label, value]) => (
                    <View key={label} style={[s.row, { width: "50%", paddingVertical: 1.5 }]}>
                      <Text style={[s.muted, { width: 82 }]}>{label}</Text>
                      <Text style={[s.strong, { flex: 1, paddingRight: 6 }]}>{value}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </View>
        ) : null}

        {/* Items: rooms and anything else, then transport in a table of its own */}
        {printsCharges(doc) ? itemsTable(words.charges, cols, chargeLines(doc), true) : null}
        {transportLines(doc).length ? itemsTable(TRANSPORT_HEADING, transportColumns(layout), transportLines(doc), false) : null}

        {/* The totals and the amount in words stay together; if they do not fit, they move to the next page as one. */}
        <View wrap={false}>
        {/* GST table and totals */}
        <View style={[s.row, { marginTop: 10, justifyContent: "space-between", alignItems: "flex-start" }]}>
          {layout === "gst" ? (
            <View style={{ width: "54%" }}>
              <Text style={[s.heading, { color: accent }]}>GST Calculation</Text>
              <View style={[s.row, { borderTopWidth: 1, borderBottomWidth: 1, borderColor: LINE }]}>
                {["Tax Type", "Rate (%)", "Taxable (₹)", "GST (₹)"].map((h, i) => (
                  <Text key={h} style={[cell, s.muted, { width: "25%", fontSize: 7.5 }, i ? s.right : {}]}>
                    {h}
                  </Text>
                ))}
              </View>
              {gstTable(doc).map((g) => (
                <View key={g.type} style={[s.row, g.taxable === null ? { fontWeight: 600 } : { borderBottomWidth: 1, borderBottomColor: LINE }]}>
                  <Text style={[cell, { width: "25%" }]}>{g.type}</Text>
                  <Text style={[cell, s.right, { width: "25%" }]}>{g.rate}</Text>
                  <Text style={[cell, s.right, { width: "25%" }]}>{g.taxable === null ? "" : inr(g.taxable)}</Text>
                  <Text style={[cell, s.right, { width: "25%" }]}>{inr(g.amount)}</Text>
                </View>
              ))}
            </View>
          ) : (
            <View />
          )}
          <View style={{ width: 190 }}>
            {totalRows(doc).map((r) =>
              r.strong ? (
                <View key={r.label} style={[s.row, { backgroundColor: deep, color: white, borderRadius: 3, paddingVertical: 7, paddingHorizontal: 7, marginTop: 4 }]}>
                  <Text style={{ flex: 1, fontWeight: 600, fontSize: 10 }}>{r.label}</Text>
                  <Text style={{ fontWeight: 600, fontSize: 10 }}>{money(r.value)}</Text>
                </View>
              ) : (
                <View key={r.label} style={[s.row, { paddingVertical: 3, paddingHorizontal: 7, borderBottomWidth: 1, borderBottomColor: LINE }]}>
                  <Text style={[s.muted, { flex: 1 }]}>{r.label}</Text>
                  <Text>{money(r.value)}</Text>
                </View>
              ),
            )}
          </View>
        </View>

        <View style={[s.row, { marginTop: 10, borderTopWidth: 1, borderTopColor: LINE, paddingTop: 6 }]}>
          <Text style={s.muted}>Total in words: </Text>
          <Text style={[s.strong, { flex: 1 }]}>{amountInWords(Math.max(doc.total, 0))}</Text>
        </View>

        </View>

        {/* Quotation: when each part of the total is to be paid. */}
        {schedule.length ? (
          <View style={section} wrap={false}>
            <Text style={[s.heading, { color: accent }]}>Payment Schedule</Text>
            {plan.line ? <Text style={[s.strong, { marginBottom: 4 }]}>{plan.line}</Text> : null}
            <View style={[s.row, { backgroundColor: INK, color: white, fontWeight: 600, fontSize: 8 }]}>
              <Text style={[cell, { width: "30%" }]}>Installment</Text>
              <Text style={[cell, s.right, { width: "20%" }]}>Amount (₹)</Text>
              <Text style={[cell, { width: "50%", paddingLeft: 12 }]}>Status</Text>
            </View>
            {plan.rows.map((r, i) => (
              <View key={i} style={[s.row, { borderBottomWidth: 1, borderBottomColor: LINE }]}>
                <Text style={[cell, s.strong, { width: "30%" }]}>{r.label}</Text>
                <Text style={[cell, s.right, { width: "20%" }]}>{r.amount > 0 ? inr(r.amount) : "-"}</Text>
                <Text style={[cell, { width: "50%", paddingLeft: 12 }, r.state === "received" || r.state === "overdue" ? s.strong : {}, r.state === "overdue" ? { color: "#ad2a21" } : {}]}>
                  {r.state === "received" ? "✓ " : ""}
                  {planWords(r)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Booking confirmation: the payments received up to this one, and what is left. */}
        {received ? (
          <View style={section} wrap={false}>
            <Text style={[s.heading, { color: accent }]}>Payments Received</Text>
            <View style={[s.row, { backgroundColor: INK, color: white, fontWeight: 600, fontSize: 8 }]}>
              <Text style={[cell, { width: "8%" }]}>#</Text>
              <Text style={[cell, { width: "22%" }]}>Date</Text>
              <Text style={[cell, { width: "50%" }]}>Paid by</Text>
              <Text style={[cell, s.right, { width: "20%" }]}>Amount (₹)</Text>
            </View>
            {received.rows.map((r) => (
              <View key={r.no} style={[s.row, { borderBottomWidth: 1, borderBottomColor: LINE }]}>
                <Text style={[cell, { width: "8%" }]}>{r.no}</Text>
                <Text style={[cell, { width: "22%" }]}>{r.date}</Text>
                <Text style={[cell, { width: "50%" }]}>{r.by || "-"}</Text>
                <Text style={[cell, s.right, { width: "20%" }]}>{inr(r.amount)}</Text>
              </View>
            ))}
            <View style={s.row}>
              <Text style={[cell, s.right, { width: "80%" }]}>Total received</Text>
              <Text style={[cell, s.right, s.strong, { width: "20%" }]}>{inr(received.received)}</Text>
            </View>
            <View style={[s.row, { borderTopWidth: 1, borderTopColor: INK }]}>
              <Text style={[cell, s.right, s.strong, { width: "80%" }]}>{received.balanceLabel}</Text>
              <Text style={[cell, s.right, s.strong, { width: "20%", fontSize: 10 }]}>{inr(received.balance)}</Text>
            </View>
          </View>
        ) : null}

        {/* How to pay and notes on the left (a quotation's sign-off instead), the stamp on the right, also kept together. */}
        <View wrap={false}>
        {/* A quotation's schedule takes room, so its sign-off sits closer and its stamp is a little smaller, to stay on one page. */}
        <View style={[s.row, { marginTop: quote || notesBlock ? 8 : 12, alignItems: "flex-end", borderTopWidth: 1, borderTopColor: LINE, paddingTop: notesBlock ? 6 : 8 }]}>
          <View style={{ flex: 1, paddingRight: 16 }}>
            {quote ? (
              <View>
                {/* A booking confirmation: its notes, then the sign-off. */}
                {notesBlock}
                <View style={{ marginTop: notesBlock ? 8 : 0 }}>
                  {signOffLines(doc).map((line, i) => (
                    <Text key={i} style={i === 0 ? {} : s.strong}>
                      {line}
                    </Text>
                  ))}
                </View>
              </View>
            ) : proforma ? (
              <View>
                <View style={{ backgroundColor: SOFT, borderWidth: 1, borderColor: LINE, borderRadius: 4, paddingVertical: 6, paddingHorizontal: 8 }}>
                  {/* The notes, as typed, then the account to pay into. No paid label: payments are recorded on the bill. */}
                  {doc.notes ? <Text style={[s.strong, { marginBottom: 5 }]}>{doc.notes}</Text> : null}
                  {company.bankDetails ? <Text>{company.bankDetails}</Text> : null}
                </View>
                {notesBlock ? <View style={{ marginTop: 6 }}>{notesBlock}</View> : null}
              </View>
            ) : company.bankDetails ? (
              <View style={{ backgroundColor: SOFT, borderRadius: 4, padding: 9 }}>
                <Text>{company.bankDetails}</Text>
              </View>
            ) : null}
            {fixed && fixedNotesInline(fixed) ? (
              <Text style={{ marginTop: 5 }}>
                <Text style={s.strong}>{fixed.heading}: </Text>
                {fixed.lines.join(" ")}
              </Text>
            ) : null}
            {!rateCol && doc.notes ? <Text style={[s.muted, { marginTop: 6 }]}>{doc.notes}</Text> : null}
            {company.terms ? <Text style={[s.muted, { marginTop: 4 }]}>{company.terms}</Text> : null}
          </View>
          <View style={{ width: 92, alignItems: "center" }}>
            {pictures.stamp ? (
              // eslint-disable-next-line jsx-a11y/alt-text
              <Image src={pdfImage(pictures.stamp)} style={{ width: quote ? 56 : 80, height: quote ? 56 : 80, objectFit: "contain" }} />
            ) : (
              <Text style={[s.muted, { textAlign: "center" }]}>For {company.name}</Text>
            )}
          </View>
        </View>
        </View>

        {/* On every page after the first: which bill this is, above the margin. */}
        <Text
          fixed
          style={{ position: "absolute", top: 18, left: 36, right: 36, fontSize: 7, color: MUTED }}
          render={({ pageNumber }) =>
            pageNumber > 1
              ? `${doc.title} ${doc.number ?? ""}${client ? ` · ${client.name}` : ""} · continued`.replace("  ", " ")
              : ""
          }
        />

        {/* At the foot of every page: the closing line, and page numbers when there is more than one page. */}
        <View fixed style={{ position: "absolute", top: FOOT - 6, left: 36, right: 36, height: 1, backgroundColor: LINE }} />
        <Text fixed style={{ position: "absolute", top: FOOT, left: 36, right: 36, textAlign: "center", fontSize: 7, fontWeight: 600, color: MUTED }}>
          This is an electronically generated document; no signature is required.
        </Text>
        <Text
          fixed
          style={{ position: "absolute", top: FOOT, left: 36, right: 36, textAlign: "right", fontSize: 7, color: MUTED }}
          // react-pdf loses the page count when the page sets a line height, so the count comes from a first pass.
          render={({ pageNumber }) => (pages > 1 ? `Page ${pageNumber} of ${pages}` : "")}
        />
      </Page>
    </Document>
  );
}

/** How many pages a PDF made by react-pdf has. */
const pageCount = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?!s)/g) ?? []).length;

/*
  Made once to count the pages; a bill of more than one page is made again
  with "Page 1 of 3" at the foot of each page.
*/
export async function renderBillPdf(doc: BillDoc, pictures: CompanyPictures) {
  registerPdfFonts();
  // Every document of a company with its own look (AN Tours) is drawn by its own file; Destinytion's as before.
  const Drawn = usesBand(doc) ? BandBillDocument : BillDocument;
  const first = await renderToBuffer(<Drawn doc={doc} pictures={pictures} pages={1} />);
  const pages = pageCount(first);
  return pages > 1 ? renderToBuffer(<Drawn doc={doc} pictures={pictures} pages={pages} />) : first;
}

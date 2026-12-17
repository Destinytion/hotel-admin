import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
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
import { pdfImage, type CompanyPictures } from "./doc-assets";

/*
  Every AN Tours document (quotation, booking confirmation, proforma, GST
  invoice, Non-GST bill) in the colours of its logo: the logo on white over
  an amber line, charcoal table headings, IBM Plex Sans. The figures and
  fields are each format's own (bill-pdf.tsx); only the look and the fixed
  wording differ, so the two companies' papers do not look alike.
*/
const { ink: INK, muted: MUTED, char: CHAR, amber: AMBER, line: LINE, sand: SAND, white: WHITE } = bandPalette;
const W = styleWords("band");
const FOOT = 815;
const PAD = 38;

const s = StyleSheet.create({
  page: { paddingTop: 34, paddingBottom: 44, paddingHorizontal: PAD, backgroundColor: WHITE, fontFamily: "IBM Plex Sans", fontSize: 9, color: INK, lineHeight: 1.4 },
  row: { flexDirection: "row" },
  muted: { color: MUTED },
  strong: { fontWeight: 600 },
  kicker: { fontSize: 7, letterSpacing: 1.2, textTransform: "uppercase", color: MUTED, fontWeight: 600, marginBottom: 3 },
  cell: { paddingVertical: 4.5, paddingHorizontal: 6 },
  right: { textAlign: "right" },
  th: { backgroundColor: CHAR, color: WHITE, fontWeight: 600, fontSize: 7.5 },
});

const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));
const plain = (n: number) => inr(n).replace("₹", "");

/** A section heading: small charcoal capitals with a rule running to the right. */
function Heading({ children }: { children: string }) {
  return (
    <View style={[s.row, { alignItems: "center", marginTop: 12, marginBottom: 5 }]} minPresenceAhead={30}>
      <Text style={{ fontSize: 7.5, letterSpacing: 1.3, textTransform: "uppercase", color: CHAR, fontWeight: 600, marginRight: 8 }}>{children}</Text>
      <View style={{ flex: 1, height: 1, backgroundColor: LINE }} />
    </View>
  );
}

export function BandBillDocument({ doc, pictures, pages }: { doc: BillDoc; pictures: CompanyPictures; pages: number }) {
  const { company, client, details, layout } = doc;
  const quote = layout === "quotation";
  const proforma = layout === "proforma";
  const confirmed = isBookingConfirmation(doc);
  const rows = bandDetailRows(doc);
  const meta = bandMeta(doc);
  const notes = bandNotes(doc);
  const schedule = printsSchedule(doc.layout) ? scheduleShown(doc.schedule) : [];
  const plan = planSummary(doc);
  const received = paymentsReceived(doc);
  const confirmation = confirmationLine(doc);
  const cols = bandColumns(layout, discountColumn(doc));
  const contact = [company.address, company.phone, company.email].filter((v) => v.trim()).join("  ·  ");
  const team = teamAboveClient(layout, details);

  const itemsTable = (heading: string, columns: typeof cols, items: BillDoc["lines"]) => (
    <>
      <Heading>{heading}</Heading>
      {/* The headings repeat only on the pages the table runs onto, not on a later page of notes. */}
      <View>
        <View fixed style={[s.row, s.th]}>
          {columns.map((c) => (
            <Text key={c.key} style={[s.cell, { width: `${c.width}%` }, c.right ? s.right : {}]}>
              {c.label}
            </Text>
          ))}
        </View>
        {items.map((l, i) => {
          const d = splitDescription(l);
          const value = { sno: String(i + 1), rate: plain(l.rate), disc: discountedRateOf(l) === null ? "–" : plain(discountedRateOf(l)!), qty: String(l.quantity), days: daysShown(l), amount: plain(l.amount) };
          return (
            <View key={l.key} style={[s.row, { borderBottomWidth: 1, borderBottomColor: LINE }]} wrap={false}>
              {columns.map((c) =>
                c.key === "item" ? (
                  <View key={c.key} style={[s.cell, { width: `${c.width}%` }]}>
                    <Text>{d.name}</Text>
                    {d.details ? <Text style={[s.muted, { fontSize: 8 }]}>{d.details}</Text> : null}
                    {d.stay ? <Text style={[s.muted, { fontSize: 8 }]}>{d.stay}</Text> : null}
                  </View>
                ) : (
                  <Text key={c.key} style={[s.cell, { width: `${c.width}%` }, c.right ? s.right : s.muted]}>
                    {value[c.key]}
                  </Text>
                ),
              )}
            </View>
          );
        })}
      </View>
    </>
  );

  return (
    <Document title={`${doc.title} ${doc.number ?? ""}`.trim()} author={company.name} creator={company.name} producer={company.name}>
      <Page size="A4" style={s.page}>
        {doc.cancelled ? (
          <Text style={{ position: "absolute", zIndex: 1, top: 150, right: 44, borderWidth: 2, borderColor: "#ad2a21", color: "#ad2a21", paddingVertical: 4, paddingHorizontal: 10, fontSize: 18, fontWeight: 600, transform: "rotate(-8deg)" }}>
            {(doc.cancelledLabel ?? "Cancelled").toUpperCase()}
          </Text>
        ) : null}

        {/* The top, on white: who it is from on the left, what it is on the right, over an amber line. First page only. */}
        <View style={[s.row, { marginTop: -12, marginHorizontal: -PAD, paddingHorizontal: PAD, paddingBottom: 12, borderBottomWidth: 3, borderBottomColor: AMBER, justifyContent: "space-between", alignItems: "center" }]}>
          <View style={[s.row, { width: "62%", alignItems: "center" }]}>
            {pictures.logo ? (
              // eslint-disable-next-line jsx-a11y/alt-text
              <Image src={pdfImage(pictures.logo)} style={{ width: 84, height: 74, objectFit: "contain", marginRight: 12, flexShrink: 0 }} />
            ) : (
              <View style={{ width: 46, height: 46, backgroundColor: CHAR, alignItems: "center", justifyContent: "center", marginRight: 12, flexShrink: 0 }}>
                <Text style={{ color: WHITE, fontWeight: 600, fontSize: 15, letterSpacing: 0.6 }}>{company.initials}</Text>
              </View>
            )}
            <View style={{ flexShrink: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.2, color: CHAR }}>{company.name}</Text>
              {contact ? <Text style={[s.muted, { fontSize: 8, marginTop: 2 }]}>{contact}</Text> : null}
              {showsCompanyGstin(doc) && company.registration ? <Text style={[s.muted, { fontSize: 8 }]}>{gstinLine(company.registration)}</Text> : null}
            </View>
          </View>
          <View style={{ width: "36%", alignItems: "flex-end" }}>
            <Text style={{ fontSize: 7.5, letterSpacing: 1.6, color: MUTED, fontWeight: 600, textTransform: "uppercase", textAlign: "right" }}>{doc.title}</Text>
            <Text style={{ fontSize: 13, fontWeight: 600, marginTop: 4, color: CHAR }}>{doc.number ?? "Draft"}</Text>
            <Text style={[s.muted, { fontSize: 8, marginTop: 3 }]}>
              {W.issued} {fmtDateLong(doc.billDate)}
            </Text>
            {confirmation ? <Text style={[s.strong, { fontSize: 8.5, marginTop: 2, color: CHAR }]}>Confirmation {confirmation}</Text> : null}
          </View>
        </View>

        {/* Who it is for, beside the stay. */}
        <View style={[s.row, { marginTop: 16 }]} wrap={false}>
          <View style={{ width: "44%", paddingRight: 14 }}>
            <Text style={s.kicker}>{bandToLabel(layout)}</Text>
            {client ? (
              <>
                {team ? <Text style={[s.strong, { fontSize: 10.5 }]}>{details.bookingRef}</Text> : null}
                <Text style={team ? {} : [s.strong, { fontSize: 10.5 }]}>{client.name}</Text>
                {client.address ? <Text style={s.muted}>{client.address}</Text> : null}
                {showsClientGstin(doc) && client.registration ? <Text style={s.muted}>{gstinLine(client.registration)}</Text> : null}
              </>
            ) : null}
            {meta.length ? (
              <View style={{ marginTop: 6 }}>
                {meta.map(([label, value]) => (
                  <Text key={label}>
                    <Text style={s.muted}>{label}: </Text>
                    {value}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
          {rows.length || (quote && details.eventName) ? (
            <View style={{ flex: 1, borderLeftWidth: 2, borderLeftColor: LINE, paddingLeft: 12 }}>
              <Text style={s.kicker}>{quote && details.eventName ? `${bandStayHeading(doc)} · ${details.eventName}` : bandStayHeading(doc)}</Text>
              {rows.map(([label, value]) => (
                <View key={label} style={[s.row, { paddingVertical: 1 }]}>
                  <Text style={[s.muted, { width: 70 }]}>{label}</Text>
                  <Text style={{ flex: 1, textAlign: "right" }}>{value}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {/* A quotation's letter, as typed. */}
        {quote && doc.notes ? <Text style={{ marginTop: 12 }}>{doc.notes}</Text> : null}

        {/* Charges: rooms and anything else, then transport in a table of its own */}
        {printsCharges(doc) ? itemsTable(W.charges, cols, chargeLines(doc)) : null}
        {transportLines(doc).length ? itemsTable("Transport", bandTransportColumns(layout), transportLines(doc)) : null}

        {/* GST table, totals and the amount in words, kept together. */}
        <View wrap={false}>
          <View style={[s.row, { justifyContent: "space-between", alignItems: "flex-start", marginTop: 8 }]}>
            {layout === "gst" ? (
              <View style={{ width: "52%" }}>
                <View style={[s.row, { backgroundColor: SAND, color: CHAR, fontWeight: 600, fontSize: 7.5 }]}>
                  {["Tax", "Rate", "Taxable (₹)", "GST (₹)"].map((h, i) => (
                    <Text key={h} style={[s.cell, { width: "25%" }, i ? s.right : {}]}>
                      {h}
                    </Text>
                  ))}
                </View>
                {gstTable(doc).map((g) => (
                  <View key={g.type} style={[s.row, g.taxable === null ? { fontWeight: 600 } : { borderBottomWidth: 1, borderBottomColor: LINE }]}>
                    <Text style={[s.cell, { width: "25%" }]}>{g.type}</Text>
                    <Text style={[s.cell, s.right, { width: "25%" }]}>{g.rate}</Text>
                    <Text style={[s.cell, s.right, { width: "25%" }]}>{g.taxable === null ? "" : plain(g.taxable)}</Text>
                    <Text style={[s.cell, s.right, { width: "25%" }]}>{plain(g.amount)}</Text>
                  </View>
                ))}
              </View>
            ) : (
              <View />
            )}
            <View style={{ width: 210 }}>
              {totalRows(doc).map((r) =>
                r.strong ? (
                  <View key={r.label} style={[s.row, { borderTopWidth: 2, borderTopColor: CHAR, marginTop: 3, paddingTop: 5, paddingHorizontal: 6 }]}>
                    <Text style={{ flex: 1, fontWeight: 600, fontSize: 11, color: CHAR }}>{bandTotalLabel(layout, r.label)}</Text>
                    <Text style={{ fontWeight: 600, fontSize: 11, color: CHAR }}>{money(r.value)}</Text>
                  </View>
                ) : (
                  <View key={r.label} style={[s.row, { paddingVertical: 2, paddingHorizontal: 6 }]}>
                    <Text style={[s.muted, { flex: 1 }]}>{r.label}</Text>
                    <Text>{money(r.value)}</Text>
                  </View>
                ),
              )}
            </View>
          </View>
          <Text style={[s.muted, { marginTop: 6 }]}>
            {W.inWords}: <Text style={{ color: INK }}>{amountInWords(Math.max(doc.total, 0))}</Text>
          </Text>
        </View>

        {/* A quotation: when each part is to be paid. */}
        {schedule.length ? (
          <View wrap={false}>
            <Heading>{W.schedule}</Heading>
            {plan.line ? <Text style={{ marginBottom: 4 }}>{plan.line}</Text> : null}
            <View style={[s.row, s.th]}>
              <Text style={[s.cell, { width: "22%" }]}>{W.scheduleCols[0]}</Text>
              <Text style={[s.cell, s.right, { width: "20%" }]}>{W.scheduleCols[1]}</Text>
              <Text style={[s.cell, { width: "58%", paddingLeft: 14 }]}>{W.scheduleCols[2]}</Text>
            </View>
            {plan.rows.map((r, i) => (
              <View key={i} style={[s.row, { borderBottomWidth: 1, borderBottomColor: LINE }]}>
                <Text style={[s.cell, s.strong, { width: "22%" }]}>{bandInstalment(r.label)}</Text>
                <Text style={[s.cell, s.right, { width: "20%" }]}>{r.amount > 0 ? plain(r.amount) : "-"}</Text>
                <Text style={[s.cell, { width: "58%", paddingLeft: 14 }, r.state === "overdue" ? { color: "#ad2a21", fontWeight: 600 } : {}]}>
                  {r.state === "received" ? "✓ " : ""}
                  {planWords(r)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* A booking confirmation: the payments received up to this one, and what is left. */}
        {received ? (
          <View wrap={false}>
            <Heading>{W.received}</Heading>
            <View style={[s.row, s.th]}>
              <Text style={[s.cell, { width: "8%" }]}>#</Text>
              <Text style={[s.cell, { width: "22%" }]}>Date</Text>
              <Text style={[s.cell, { width: "50%" }]}>Paid by</Text>
              <Text style={[s.cell, s.right, { width: "20%" }]}>Amount (₹)</Text>
            </View>
            {received.rows.map((r) => (
              <View key={r.no} style={[s.row, { borderBottomWidth: 1, borderBottomColor: LINE }]}>
                <Text style={[s.cell, { width: "8%" }]}>{r.no}</Text>
                <Text style={[s.cell, { width: "22%" }]}>{r.date}</Text>
                <Text style={[s.cell, { width: "50%" }]}>{r.by || "-"}</Text>
                <Text style={[s.cell, s.right, { width: "20%" }]}>{plain(r.amount)}</Text>
              </View>
            ))}
            <View style={s.row}>
              <Text style={[s.cell, s.right, { width: "80%" }]}>Total received</Text>
              <Text style={[s.cell, s.right, s.strong, { width: "20%" }]}>{plain(received.received)}</Text>
            </View>
            <View style={[s.row, { borderTopWidth: 1.5, borderTopColor: CHAR }]}>
              <Text style={[s.cell, s.right, s.strong, { width: "80%" }]}>{received.balanceLabel}</Text>
              <Text style={[s.cell, s.right, s.strong, { width: "20%", fontSize: 10 }]}>{inr(received.balance)}</Text>
            </View>
          </View>
        ) : null}

        {/* Terms, then how to pay or the sign-off, and the stamp: never split. */}
        <View wrap={false}>
          {notes ? (
            <View>
              <Heading>{W.notesHeading}</Heading>
              {notes.points.map((point, i) => (
                <View key={point} style={s.row}>
                  {notes.points.length > 1 ? <Text style={{ width: 12 }}>{i + 1}.</Text> : null}
                  <Text style={{ flex: 1 }}>{point}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {company.terms ? <Text style={[s.muted, { marginTop: 4 }]}>{company.terms}</Text> : null}
          <View style={[s.row, { marginTop: 12, alignItems: "flex-end", justifyContent: "space-between" }]}>
            <View style={{ flex: 1, paddingRight: 16 }}>
              {quote ? (
                <>
                  {confirmed && notes?.closing ? <Text style={{ marginBottom: 8 }}>{notes.closing}</Text> : null}
                  {bandSignOff(doc).map((line, i) => (
                    <Text key={i} style={i === 1 ? s.strong : i === 2 ? s.muted : {}}>
                      {line}
                    </Text>
                  ))}
                </>
              ) : (
                <>
                  {notes?.closing ? <Text style={{ marginBottom: 8 }}>{notes.closing}</Text> : null}
                  {/* A proforma's notes, as typed, sit with the account to pay into; an invoice's under it. */}
                  {(proforma && doc.notes) || company.bankDetails ? (
                    <View style={{ backgroundColor: SAND, paddingVertical: 7, paddingHorizontal: 9 }}>
                      {proforma && doc.notes ? <Text style={[s.strong, { marginBottom: company.bankDetails ? 5 : 0 }]}>{doc.notes}</Text> : null}
                      {company.bankDetails ? <Text>{company.bankDetails}</Text> : null}
                    </View>
                  ) : null}
                  {!rateFirst(layout) && doc.notes ? <Text style={[s.muted, { marginTop: 6 }]}>{doc.notes}</Text> : null}
                </>
              )}
            </View>
            <View style={{ width: 92, alignItems: "center" }}>
              {pictures.stamp ? (
                // eslint-disable-next-line jsx-a11y/alt-text
                <Image src={pdfImage(pictures.stamp)} style={{ width: quote ? 62 : 80, height: quote ? 62 : 80, objectFit: "contain" }} />
              ) : quote ? null : (
                <Text style={[s.muted, { textAlign: "center" }]}>For {company.name}</Text>
              )}
            </View>
          </View>
        </View>

        {/* Later pages: a thin amber line and which document this is. */}
        <View fixed style={{ position: "absolute", top: 0, left: 0, right: 0 }} render={({ pageNumber }) => (pageNumber > 1 ? <View style={{ height: 3, backgroundColor: AMBER }} /> : null)} />
        <Text
          fixed
          style={{ position: "absolute", top: 16, left: PAD, right: PAD, fontSize: 7, color: MUTED }}
          render={({ pageNumber }) => (pageNumber > 1 ? `${company.name} · ${doc.title} ${doc.number ?? ""}`.trim() : "")}
        />

        {/* Foot of every page. */}
        <View fixed style={{ position: "absolute", top: FOOT - 6, left: PAD, right: PAD, height: 1, backgroundColor: LINE }} />
        <Text fixed style={{ position: "absolute", top: FOOT, left: PAD, right: PAD, fontSize: 7, color: MUTED }}>
          {W.footer}
        </Text>
        <Text
          fixed
          style={{ position: "absolute", top: FOOT, left: PAD, right: PAD, textAlign: "right", fontSize: 7, color: MUTED }}
          render={({ pageNumber }) => `${pageNumber} / ${pages}`}
        />
      </Page>
    </Document>
  );
}

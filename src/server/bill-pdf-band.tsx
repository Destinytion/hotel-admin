import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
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
import { pdfImage, type CompanyPictures } from "./doc-assets";

/*
  AN Tours' quotation and booking confirmation: a navy band across the top,
  IBM Plex Sans, light table headings, a plain total line. The figures and
  fields are the classic quotation's (bill-pdf.tsx); only the look and the
  fixed wording differ, so the two companies' papers do not look alike.
*/
const { ink: INK, muted: MUTED, navy: NAVY, gold: GOLD, line: LINE, sand: SAND, onBand: ON_BAND, white: WHITE } = bandPalette;
const W = styleWords("band");
const FOOT = 815;
const PAD = 38;

const s = StyleSheet.create({
  page: { paddingTop: 34, paddingBottom: 44, paddingHorizontal: PAD, backgroundColor: WHITE, fontFamily: "IBM Plex Sans", fontSize: 9, color: INK, lineHeight: 1.4 },
  row: { flexDirection: "row" },
  muted: { color: MUTED },
  strong: { fontWeight: 600 },
  kicker: { fontSize: 7, letterSpacing: 1.2, textTransform: "uppercase", color: GOLD, fontWeight: 600, marginBottom: 3 },
  cell: { paddingVertical: 4.5, paddingHorizontal: 6 },
  right: { textAlign: "right" },
  th: { backgroundColor: SAND, color: NAVY, fontWeight: 600, fontSize: 7.5 },
});

const money = (n: number) => (n < 0 ? `- ${inr(-n)}` : inr(n));

/** A section heading: small navy capitals with a rule running to the right. */
function Heading({ children }: { children: string }) {
  return (
    <View style={[s.row, { alignItems: "center", marginTop: 12, marginBottom: 5 }]} minPresenceAhead={30}>
      <Text style={{ fontSize: 7.5, letterSpacing: 1.3, textTransform: "uppercase", color: NAVY, fontWeight: 600, marginRight: 8 }}>{children}</Text>
      <View style={{ flex: 1, height: 1, backgroundColor: LINE }} />
    </View>
  );
}

export function BandBillDocument({ doc, pictures, pages }: { doc: BillDoc; pictures: CompanyPictures; pages: number }) {
  const { company, client, details } = doc;
  const confirmed = isBookingConfirmation(doc);
  const rows = bandDetailRows(doc);
  const notes = bandNotes(doc);
  const schedule = scheduleShown(doc.schedule);
  const plan = planSummary(doc);
  const contact = [company.address, company.phone, company.email].filter((v) => v.trim()).join("  ·  ");
  const widths = { item: 42, rate: 16, qty: 12, days: 12, amount: 18 };

  return (
    <Document title={`${doc.title} ${doc.number ?? ""}`.trim()} author={company.name} creator={company.name} producer={company.name}>
      <Page size="A4" style={s.page}>
        {doc.cancelled ? (
          <Text style={{ position: "absolute", zIndex: 1, top: 150, right: 44, borderWidth: 2, borderColor: "#ad2a21", color: "#ad2a21", paddingVertical: 4, paddingHorizontal: 10, fontSize: 18, fontWeight: 600, transform: "rotate(-8deg)" }}>
            {(doc.cancelledLabel ?? "Cancelled").toUpperCase()}
          </Text>
        ) : null}

        {/* The band: who it is from on the left, what it is on the right. First page only. */}
        <View style={[s.row, { marginTop: -34, marginHorizontal: -PAD, paddingHorizontal: PAD, paddingTop: 22, paddingBottom: 18, backgroundColor: NAVY, color: WHITE, justifyContent: "space-between" }]}>
          <View style={[s.row, { width: "62%", alignItems: "center" }]}>
            {pictures.logo ? (
              <View style={{ width: 76, height: 68, backgroundColor: WHITE, borderRadius: 4, padding: 4, marginRight: 14, flexShrink: 0 }}>
                {/* eslint-disable-next-line jsx-a11y/alt-text */}
                <Image src={pdfImage(pictures.logo)} style={{ width: 68, height: 60, objectFit: "contain" }} />
              </View>
            ) : (
              <View style={{ width: 46, height: 46, borderWidth: 1.5, borderColor: GOLD, alignItems: "center", justifyContent: "center", marginRight: 12, flexShrink: 0 }}>
                <Text style={{ color: WHITE, fontWeight: 600, fontSize: 15, letterSpacing: 0.6 }}>{company.initials}</Text>
              </View>
            )}
            <View style={{ flexShrink: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.2 }}>{company.name}</Text>
              {contact ? <Text style={{ fontSize: 8, color: ON_BAND, marginTop: 2 }}>{contact}</Text> : null}
              {doc.showGstin && company.registration ? <Text style={{ fontSize: 8, color: ON_BAND }}>GSTIN {company.registration}</Text> : null}
            </View>
          </View>
          <View style={{ width: "36%", alignItems: "flex-end" }}>
            <Text style={{ fontSize: 8, letterSpacing: 1.8, color: GOLD, fontWeight: 600, textTransform: "uppercase", textAlign: "right" }}>{doc.title}</Text>
            <Text style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>{doc.number ?? "Draft"}</Text>
            <Text style={{ fontSize: 8, color: ON_BAND, marginTop: 4 }}>
              {W.issued} {fmtDateLong(doc.billDate)}
            </Text>
          </View>
        </View>

        {/* Who it is for, beside the stay. */}
        <View style={[s.row, { marginTop: 16 }]} wrap={false}>
          <View style={{ width: "44%", paddingRight: 14 }}>
            <Text style={s.kicker}>{W.to}</Text>
            {client ? (
              <>
                {teamAboveClient(doc.layout, details) ? <Text style={[s.strong, { fontSize: 10.5 }]}>{details.bookingRef}</Text> : null}
                <Text style={teamAboveClient(doc.layout, details) ? {} : [s.strong, { fontSize: 10.5 }]}>{client.name}</Text>
                {client.address ? <Text style={s.muted}>{client.address}</Text> : null}
                {doc.showGstin && client.registration ? <Text style={s.muted}>GSTIN {client.registration}</Text> : null}
              </>
            ) : null}
          </View>
          {rows.length || details.eventName ? (
            <View style={{ flex: 1, borderLeftWidth: 2, borderLeftColor: LINE, paddingLeft: 12 }}>
              <Text style={s.kicker}>{details.eventName ? `${W.stay} · ${details.eventName}` : W.stay}</Text>
              {rows.map(([label, value]) => (
                <View key={label} style={[s.row, { paddingVertical: 1 }]}>
                  <Text style={[s.muted, { width: 70 }]}>{label}</Text>
                  <Text style={{ flex: 1, textAlign: "right" }}>{value}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {/* The letter, as typed. */}
        {doc.notes ? <Text style={{ marginTop: 12 }}>{doc.notes}</Text> : null}

        {/* Charges */}
        <Heading>{W.charges}</Heading>
        <View fixed style={[s.row, s.th]}>
          <Text style={[s.cell, { width: `${widths.item}%` }]}>Item</Text>
          <Text style={[s.cell, s.right, { width: `${widths.rate}%` }]}>Rate (₹)</Text>
          <Text style={[s.cell, s.right, { width: `${widths.qty}%` }]}>Qty</Text>
          <Text style={[s.cell, s.right, { width: `${widths.days}%` }]}>Nights</Text>
          <Text style={[s.cell, s.right, { width: `${widths.amount}%` }]}>Amount (₹)</Text>
        </View>
        {doc.lines.map((l) => {
          const d = splitDescription(l, details);
          return (
            <View key={l.key} style={[s.row, { borderBottomWidth: 1, borderBottomColor: LINE }]} wrap={false}>
              <View style={[s.cell, { width: `${widths.item}%` }]}>
                <Text>{d.name}</Text>
                {d.details ? <Text style={[s.muted, { fontSize: 8 }]}>{d.details}</Text> : null}
                {d.stay ? <Text style={[s.muted, { fontSize: 8 }]}>{d.stay}</Text> : null}
              </View>
              <Text style={[s.cell, s.right, { width: `${widths.rate}%` }]}>{inr(l.rate).replace("₹", "")}</Text>
              <Text style={[s.cell, s.right, { width: `${widths.qty}%` }]}>{String(l.quantity)}</Text>
              <Text style={[s.cell, s.right, { width: `${widths.days}%` }]}>{daysShown(l)}</Text>
              <Text style={[s.cell, s.right, { width: `${widths.amount}%` }]}>{inr(l.amount).replace("₹", "")}</Text>
            </View>
          );
        })}

        {/* Totals and the amount in words, kept together. */}
        <View wrap={false}>
          <View style={[s.row, { justifyContent: "flex-end", marginTop: 8 }]}>
            <View style={{ width: 200 }}>
              {totalRows(doc).map((r) =>
                r.strong ? (
                  <View key={r.label} style={[s.row, { borderTopWidth: 2, borderTopColor: NAVY, marginTop: 3, paddingTop: 5, paddingHorizontal: 6 }]}>
                    <Text style={{ flex: 1, fontWeight: 600, fontSize: 11, color: NAVY }}>Total</Text>
                    <Text style={{ fontWeight: 600, fontSize: 11, color: NAVY }}>{money(r.value)}</Text>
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

        {/* When each part is to be paid. */}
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
                <Text style={[s.cell, s.right, { width: "20%" }]}>{r.amount > 0 ? inr(r.amount).replace("₹", "") : "-"}</Text>
                <Text style={[s.cell, { width: "58%", paddingLeft: 14 }, r.state === "overdue" ? { color: "#ad2a21", fontWeight: 600 } : {}]}>
                  {r.state === "received" ? "✓ " : ""}
                  {planWords(r)}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Terms, sign-off and stamp, never split. */}
        <View wrap={false}>
          {notes ? (
            <View>
              <Heading>{W.notesHeading}</Heading>
              {notes.points.map((point, i) => (
                <View key={point} style={s.row}>
                  <Text style={{ width: 12 }}>{i + 1}.</Text>
                  <Text style={{ flex: 1 }}>{point}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {company.terms ? <Text style={[s.muted, { marginTop: 4 }]}>{company.terms}</Text> : null}
          <View style={[s.row, { marginTop: 12, alignItems: "flex-end", justifyContent: "space-between" }]}>
            <View style={{ flex: 1, paddingRight: 16 }}>
              {confirmed && notes ? <Text style={{ marginBottom: 8 }}>{notes.closing}</Text> : null}
              {bandSignOff(doc).map((line, i) => (
                <Text key={i} style={i === 1 ? s.strong : i === 2 ? s.muted : {}}>
                  {line}
                </Text>
              ))}
            </View>
            <View style={{ width: 80, alignItems: "center" }}>
              {pictures.stamp ? (
                // eslint-disable-next-line jsx-a11y/alt-text
                <Image src={pdfImage(pictures.stamp)} style={{ width: 62, height: 62, objectFit: "contain" }} />
              ) : null}
            </View>
          </View>
        </View>

        {/* Later pages: a thin navy line and which document this is. */}
        <View fixed style={{ position: "absolute", top: 0, left: 0, right: 0 }} render={({ pageNumber }) => (pageNumber > 1 ? <View style={{ height: 4, backgroundColor: NAVY }} /> : null)} />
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

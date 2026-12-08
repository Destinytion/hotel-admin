// A dry run of the whole booking flow, driven in a real (headless) browser
// against a running copy of the app, the way a person would use it:
//
//   Non-GST track: quotation → advance (booking confirmation + receipt) →
//   2nd instalment → Home reminders → convert to Non-GST invoice (payments
//   carried over) → final payment → paid.
//   GST track: proforma → advance → convert to GST invoice.
//   Also: revise a quotation, mark one as declined, the Bills list with its
//   month filter, row download and the month ZIP, and one college with
//   several teams found by searching the Bills list.
//
// Everything it makes is for clients named "Dry Run ...", so it is easy to
// find and remove. Run it against a laptop or test database, never the live one:
//   node scripts/flow-dry-run.mjs <edge.exe> <out-dir> <base-url> <email> <password>
// with DATABASE_URL set to the same database the app uses.

import { mkdirSync } from "node:fs";
import pg from "pg";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { Browser } from "./lib/browser.mjs";
import { PICK_CITY } from "./lib/pick-city.mjs";

const [EDGE, OUT, BASE, EMAIL, PASSWORD] = process.argv.slice(2);
if (/supabase|neon|amazonaws/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run against a hosted database. Use the laptop or a test database.");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const one = async (text, params = []) => (await db.query(text, params)).rows[0];

const results = [];
const record = (step, ok, detail = "") => {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail !== "" ? `  (${detail})` : ""}`);
};
const section = (t) => console.log(`\n--- ${t} ---`);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const inr = (n) => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
async function pdfText(bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(" "));
  return pages.join(" ").replace(/\s+/g, " ");
}

const company = await one("select id, name from companies where active order by name limit 1");
const FMT = Object.fromEntries((await db.query("select id, layout from formats where company_id = $1 and active", [company.id])).rows.map((r) => [r.layout, r.id]));
const RUN = Date.now().toString(36).slice(-4).toUpperCase();
const me = new Browser({ edge: EDGE, out: OUT, base: BASE, name: "dryrun", port: 9431 });

/** The id prefix of the newest charge line ("line-3"): line numbers are not always 1, 2, 3. */
async function lastLine() {
  await me.waitFor("document.querySelectorAll('li[data-line-kind]').length > 0");
  await new Promise((r) => setTimeout(r, 300));
  return me.eval("[...document.querySelectorAll('li[data-line-kind]')].pop().querySelector('[id$=-qty]').id.replace(/-qty$/, '')");
}

/** Fills in a new document on the Invoice Generator and issues it; returns its id. */
async function makeDocument({ layout, client, phone, event, team, total: wantRooms = 10, schedule }) {
  await me.goto(layout === "quotation" ? "/bill-generator?format=quotation" : "/bill-generator");
  if (layout !== "quotation") await me.setValue("#format", FMT[layout]);
  await me.setValue("#client", client);
  await me.setValue("#bt-phone", phone);
  if (event) await me.setValue("#d-event", event);
  if (team) await me.setValue("#d-ref", team);
  await me.setValue("#d-hotel", "Hotel RS Inn, Indore");
  // A GST bill needs its place of supply; formats without the box answer "none".
  await me.eval(PICK_CITY);
  await me.setValue("#d-in", addDays(today, 20));
  await me.setValue("#d-out", addDays(today, 23));
  if (await me.eval("Boolean(document.querySelector('#d-members'))")) await me.setValue("#d-members", "34");
  const typedRoom = "[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Other room')";
  await me.click((await me.eval(typedRoom)) ? "Other room" : "Add room");
  const room = await lastLine();
  await me.setValue(`#${room}-desc`, "Deluxe Room");
  await me.setValue(`#${room}-extra`, "triple sharing, breakfast and dinner");
  await me.setValue(`#${room}-qty`, wantRooms);
  await me.setValue(`#${room}-rate`, 2000);
  await me.click("Add item");
  const item = await lastLine();
  await me.setValue(`#${item}-desc`, "Airport transfer\nTempo Traveller, both ways");
  await me.setValue(`#${item}-qty`, 2);
  await me.setValue(`#${item}-rate`, 4500);
  if (schedule) {
    for (const [i, row] of schedule.entries()) {
      if (row.amount !== undefined) await me.setValue(`#sch-${i}-amount`, row.amount);
      if (row.dueOn) await me.setValue(`#sch-${i}-date`, row.dueOn);
    }
  }
  await me.click("Submit");
  await me.clickSel("[data-create]");
  if (!(await me.waitFor("/^\\/bills\\/[0-9a-f-]{36}$/.test(location.pathname)", 40000))) {
    const err = await me.eval("document.querySelector('[role=alert]')?.innerText ?? ''");
    throw new Error(`could not issue the ${layout}: ${err}`);
  }
  await me.sees("History");
  return me.eval("location.pathname.split('/').pop()");
}

/** Records a payment from the bill page; returns the new payment's receipt number. */
async function pay({ amount, mode = "UPI", ref }) {
  await me.click("Record payment");
  await me.ready("#pay-amount");
  if (amount !== undefined) await me.setValue("#pay-amount", amount);
  await me.setValue("#pay-mode", mode);
  if (ref) await me.setValue("#pay-ref", ref);
  await me.submit("payment-form");
  await me.waitFor("!document.getElementById('payment-form')", 30000);
  await new Promise((r) => setTimeout(r, 1500));
  paidPanels.push(await me.eval("document.querySelector('[data-payment-saved]')?.innerText ?? ''"));
}
/** What the panel said after each payment was saved. */
const paidPanels = [];
const docText = async (id) => pdfText((await me.fetchFile(`/api/bills/${id}?as=pdf`)).bytes);
const status = () => me.eval("[...document.querySelectorAll('dl dd')][0]?.innerText ?? ''");

try {
  await me.start();
  await me.signIn(EMAIL, PASSWORD);

  // ======================================================================
  section("1. Quotation (Non-GST track)");
  const Q_CLIENT = `Dry Run Team Phoenix ${RUN}`;
  const qId = await makeDocument({
    layout: "quotation",
    client: Q_CLIENT,
    phone: "98765 43210",
    event: "Baja 2027",
    schedule: [{ amount: 7000 }, { amount: 20000, dueOn: addDays(today, 3) }, {}],
  });
  const q = await one("select number, total::float8 as total, data from bills where id = $1", [qId]);
  // The 3rd instalment takes whatever is left.
  record("quotation issued with a Q number", /\/Q\//.test(q.number), q.number);
  record("status is Issued", (await status()).includes("Issued"));
  let text = await docText(qId);
  record("its PDF says QUOTATION, the event and the advance needed", text.includes("QUOTATION") && text.includes("Baja 2027") && text.includes("Advance needed to confirm your booking: ₹7,000"));
  record("no GSTIN on the quotation", !text.includes("GSTIN"));
  record("Booking Details filled from the charges", text.includes("10 × Deluxe Room (triple sharing") && text.includes("Includes Airport transfer"));
  record("the 2nd instalment shows its due date", text.includes(`Due by`), text.match(/2nd Installment[^3]*/)?.[0]?.slice(0, 60));
  await me.goto("/");
  record("Home lists it under Enquiries", await me.sees(q.number.split("/").pop()) || (await me.eval("document.body.innerText")).includes("Baja 2027"));

  // ======================================================================
  section("2. Advance received: booking confirmed");
  await me.goto(`/bills/${qId}`);
  await pay({ ref: "UTR-ADV-1" });
  const p1 = await one("select receipt_number, amount::float8 as amount, notes, kind, for_bill_id from payments where for_bill_id = $1 order by created_at limit 1", [qId]);
  record("payment recorded on the quotation as the 1st instalment", p1?.amount === 7000 && p1.notes === "1st Installment", `${p1?.amount} ${p1?.notes}`);
  await me.goto(`/bills/${qId}`);
  record("status is now Confirmed", (await status()).includes("Confirmed"));
  text = await docText(qId);
  record("the PDF is now a BOOKING CONFIRMATION", text.includes("BOOKING CONFIRMATION"));
  record("it shows the 1st as received and the balance", text.includes("✓ Received") && text.includes(`Received so far ₹7,000 of ${inr(q.total)}`));
  record("it is numbered as a booking and its letter says confirmation", text.includes("BOOKING NO.") && text.includes("Below is the confirmation"));
  const r1 = await pdfText((await me.fetchFile(`/api/receipts/${(await one("select id from payments where for_bill_id = $1 order by created_at limit 1", [qId])).id}`)).bytes);
  // A receipt says what was received: no bill total and no balance on it.
  record("receipt 1 names the quotation and the instalment, and no balance", r1.includes(q.number) && r1.includes("1st Installment") && !r1.includes(inr(q.total - 7000)), p1.receipt_number);
  record("a receipt is only a receipt: no payment plan on it", !/payment plan/i.test(r1) && !r1.includes("Installment 2") && !r1.includes("2nd Installment"));
  record("WhatsApp message says the booking is confirmed", (await me.eval("decodeURIComponent(document.querySelector('[data-whatsapp]')?.href ?? '')")).includes("Your booking is confirmed"));

  // ======================================================================
  section("3. Home");
  await me.goto("/");
  const home = await me.eval("document.body.innerText");
  record("Today reminds about the 2nd instalment", home.includes("2nd Installment of ₹20,000"));
  record("To collect counts the confirmed booking", home.includes("confirmed booking"));
  record("it is no longer waiting under Enquiries", !home.includes("Baja 2027") || home.indexOf("Baja 2027") < home.indexOf("Enquiries"));

  // ======================================================================
  section("4. 2nd instalment");
  await me.goto(`/bills/${qId}`);
  await pay({ mode: "Bank transfer", ref: "UTR-2ND" });
  record("after a payment on a quotation, the panel offers to send the confirmation and the receipt", /Send confirmation/.test(paidPanels.at(-1) ?? "") && /Send receipt/.test(paidPanels.at(-1) ?? ""), (paidPanels.at(-1) ?? "").replace(/\n+/g, " | "));
  const paidQ = (await one("select coalesce(sum(amount),0)::float8 as s from payments where for_bill_id = $1 and status='active'", [qId])).s;
  record("2nd instalment recorded (₹20,000)", paidQ === 27000, inr(paidQ));
  const p2 = await one("select id from payments where for_bill_id = $1 order by created_at desc limit 1", [qId]);
  const r2 = await pdfText((await me.fetchFile(`/api/receipts/${p2.id}`)).bytes);
  record("receipt 2 is only a receipt: no plan, no totals, no balance", !/payment plan/i.test(r2) && !/balance due/i.test(r2) && !/received so far/i.test(r2) && r2.replace(/\s+/g, "").includes(inr(20000)));

  // ======================================================================
  section("5. Convert to Non-GST invoice");
  await me.goto(`/bills/${qId}`);
  await me.click("Convert to Non-GST Invoice");
  await me.waitFor("location.pathname === '/bill-generator'", 30000);
  await me.ready("#client");
  await me.click("Submit");
  await me.clickSel("[data-create]");
  await me.waitFor("/^\\/bills\\/[0-9a-f-]{36}$/.test(location.pathname)", 40000);
  const invId = await me.eval("location.pathname.split('/').pop()");
  const inv = await one("select number, total::float8 as total, is_sale from bills where id = $1", [invId]);
  const usedOnInv = (await one("select coalesce(sum(amount),0)::float8 as s from advance_uses where bill_id = $1", [invId])).s;
  record("Non-GST invoice issued (N/ number)", inv.is_sale && /\/N\//.test(inv.number), inv.number);
  record("the ₹27,000 received earlier moved onto the invoice", usedOnInv === 27000, inr(usedOnInv));
  await me.goto(`/bills/${invId}`);
  const invPage = await me.eval("document.body.innerText");
  record("invoice shows only the balance outstanding", invPage.includes(inr(inv.total - 27000)));
  await me.goto(`/bills/${qId}`);
  record("the quotation now says Converted", (await status()).includes("Converted"));

  // ======================================================================
  section("6. Final payment on the invoice");
  await me.goto(`/bills/${invId}`);
  await pay({ mode: "Cash" });
  await me.goto(`/bills/${invId}`);
  record("invoice is Paid", (await status()).includes("Paid"));

  // ======================================================================
  section("7. GST track: proforma → advance → GST invoice");
  const pId = await makeDocument({ layout: "proforma", client: `Dry Run Sage University ${RUN}`, phone: "98260 11223", total: 5 });
  record("proforma issued (P/ number)", /\/P\//.test((await one("select number from bills where id=$1", [pId])).number));
  await me.goto(`/bills/${pId}`);
  await pay({ amount: 10000, ref: "UTR-PRO" });
  await me.goto(`/bills/${pId}`);
  record("proforma shows Confirmed after the advance", (await status()).includes("Confirmed"));
  await me.click("Convert to GST Invoice");
  await me.waitFor("location.pathname === '/bill-generator'", 30000);
  await me.ready("#client");
  // The proforma has no city box, so the GST bill made from it asks for one.
  await me.click("Submit");
  record("a GST bill is not finalised without its city", await me.waitFor("document.body.innerText.includes('Pick the city.')"));
  await me.eval(PICK_CITY);
  await me.click("Submit");
  await me.clickSel("[data-create]");
  await me.waitFor("/^\\/bills\\/[0-9a-f-]{36}$/.test(location.pathname)", 40000);
  const gId = await me.eval("location.pathname.split('/').pop()");
  const g = await one("select number from bills where id = $1", [gId]);
  record("GST invoice issued with the advance carried", (await one("select coalesce(sum(amount),0)::float8 as s from advance_uses where bill_id=$1", [gId])).s === 10000, g.number);
  const gText = await docText(gId);
  record("GST invoice PDF shows CGST/SGST and GSTIN", gText.includes("CGST") && gText.includes("GSTIN"));

  // ======================================================================
  section("8. Revise and decline");
  const rId = await makeDocument({ layout: "quotation", client: `Dry Run Revise Team ${RUN}`, phone: "90000 11111", event: "Revise check" });
  await me.goto(`/bills/${rId}`);
  await me.click("Revise");
  await me.waitFor("location.pathname === '/bill-generator'", 30000);
  await me.setValue(`#${await lastLine().then(() => me.eval("[...document.querySelectorAll('li[data-line-kind]')][0].querySelector('[id$=-rate]').id"))}`, 1800);
  await me.click("Submit");
  await me.clickSel("[data-create]");
  await me.waitFor("/^\\/bills\\/[0-9a-f-]{36}$/.test(location.pathname)", 40000);
  await me.goto(`/bills/${rId}`);
  record("the old quotation is marked Revised", (await status()).includes("Revised"));
  const dId = await makeDocument({ layout: "quotation", client: `Dry Run Declined Team ${RUN}`, phone: "90000 22222", event: "Decline check" });
  await me.goto(`/bills/${dId}`);
  await me.click("More");
  await me.click("Mark as declined");
  await me.click("Yes, declined");
  await new Promise((r) => setTimeout(r, 1500));
  await me.goto(`/bills/${dId}`);
  record("a quotation can be marked Declined", (await status()).includes("Declined"));

  // ======================================================================
  section("9. A payment entered by mistake is cancelled");
  const cId = await makeDocument({ layout: "quotation", client: `Dry Run Mistake Team ${RUN}`, phone: "90000 33333", event: "Mistake check", schedule: [{ amount: 5000 }] });
  await me.goto(`/bills/${cId}`);
  await pay({});
  await me.goto(`/bills/${cId}`);
  record("confirmed after the payment", (await status()).includes("Confirmed"));
  await me.click("Cancel payment");
  await me.click("Yes, cancel it");
  await new Promise((r) => setTimeout(r, 1500));
  await me.goto(`/bills/${cId}`);
  record("after cancelling it, back to Issued", (await status()).includes("Issued"));
  record("and its PDF is a QUOTATION again", (await docText(cId)).includes("QUOTATION") && !(await docText(cId)).includes("BOOKING CONFIRMATION"));
  const cp = await one("select id from payments where for_bill_id = $1", [cId]);
  record("the cancelled receipt is stamped CANCELLED", (await pdfText((await me.fetchFile(`/api/receipts/${cp.id}`)).bytes)).includes("CANCELLED"));

  // ======================================================================
  section("10. More than is due is refused");
  await me.goto(`/bills/${cId}`);
  await me.click("Record payment");
  await me.ready("#pay-amount");
  const qTotal = (await one("select total::float8 as t from bills where id = $1", [cId])).t;
  await me.setValue("#pay-amount", qTotal + 1000);
  await me.submit("payment-form");
  record("recording more than the total is refused with a clear message", await me.sees("is still to be received on this", 15000));
  await me.click("Cancel", "(document.getElementById('payment-form').closest('[data-panel]') ?? document)");

  // ======================================================================
  section("11. Declined after paying: the money stays as the client's credit");
  const C2 = `Dry Run Credit Team ${RUN}`;
  const xId = await makeDocument({ layout: "quotation", client: C2, phone: "90000 44444", event: "Credit check", schedule: [{ amount: 6000 }] });
  await me.goto(`/bills/${xId}`);
  await pay({});
  await me.click("More");
  await me.click("Mark as declined");
  await me.click("Yes, declined");
  await new Promise((r) => setTimeout(r, 1500));
  await me.goto(`/bills/${xId}`);
  record("the booking shows Declined", (await status()).includes("Declined"));
  const yId = await makeDocument({ layout: "non-gst", client: C2, phone: "90000 44444" });
  await me.goto(`/bills/${yId}`);
  record("a new invoice for that client offers the ₹6,000 to use", await me.waitFor("document.querySelector('[data-advances]')?.innerText.includes('₹6,000')"));
  await me.click("Use on this bill");
  await new Promise((r) => setTimeout(r, 1500));
  const usedY = (await one("select coalesce(sum(amount),0)::float8 as s from advance_uses where bill_id = $1", [yId])).s;
  record("using it takes ₹6,000 off the new invoice", usedY === 6000, inr(usedY));

  // ======================================================================
  section("12. Converted at a lower price than was paid");
  const lId = await makeDocument({ layout: "quotation", client: `Dry Run Lower Price ${RUN}`, phone: "90000 55555", event: "Lower check", total: 2, schedule: [{ amount: 9000 }] });
  await me.goto(`/bills/${lId}`);
  await pay({});
  await me.goto(`/bills/${lId}`);
  await me.click("Convert to Non-GST Invoice");
  await me.waitFor("location.pathname === '/bill-generator'", 30000);
  await me.ready("#client");
  // The client agreed a smaller booking: one room, no transfer.
  const lines = await me.eval("[...document.querySelectorAll('li[data-line-kind]')].map(li => li.querySelector('[id$=-qty]').id.replace(/-qty$/, ''))");
  await me.setValue(`#${lines[0]}-qty`, 1);
  // 1 room × ₹2,000 × 3 nights + 5% GST = ₹6,300, below the ₹9,000 already paid.
  await me.setValue(`#${lines[0]}-rate`, 2000);
  await me.eval(`document.querySelector('#${lines[1]}-qty').closest('li').querySelector('button[aria-label="Remove this line"]').click()`);
  await me.click("Submit");
  await me.clickSel("[data-create]");
  await me.waitFor("/^\\/bills\\/[0-9a-f-]{36}$/.test(location.pathname)", 40000);
  const lowId = await me.eval("location.pathname.split('/').pop()");
  const low = await one("select total::float8 as total from bills where id = $1", [lowId]);
  const lowUsed = (await one("select coalesce(sum(amount),0)::float8 as s from advance_uses where bill_id = $1", [lowId])).s;
  record("only the invoice total is taken from the ₹9,000 paid", lowUsed === low.total, `${inr(lowUsed)} of ${inr(low.total)}`);
  await me.goto(`/bills/${lowId}`);
  record("that invoice shows Paid", (await status()).includes("Paid"));
  const left = (await one("select (p.amount - coalesce((select sum(u.amount) from advance_uses u where u.advance_id = p.id), 0))::float8 as left from payments p where p.for_bill_id = $1", [lId])).left;
  record("the rest stays as the client's credit", Math.abs(left - (9000 - low.total)) < 0.01, inr(left));

  // ======================================================================
  section("13. Bills list, downloads");
  await me.goto("/bills");
  record("each issued row has a PDF download", await me.waitFor("document.querySelectorAll('a[title=\"Download PDF\"]').length >= 5"));
  const month = today.slice(0, 7);
  await me.setValue("select", month);
  record("month filter shows the ZIP button", await me.waitFor("document.querySelector('[data-download-month]')"));
  const zip = await me.fetchFile(`/api/bills/month?month=${month}`);
  record("month ZIP downloads", zip.status === 200 && zip.bytes.subarray(0, 2).toString() === "PK", `${Math.round(zip.bytes.length / 1024)} KB`);
  const names = zip.bytes.toString("latin1").match(/(GST Bill|Non-GST Bill|Proforma Invoice|Quotation)\/[^\0]*?\.pdf/g) ?? [];
  record("ZIP has folders per format", ["Quotation/", "Non-GST Bill/", "GST Bill/", "Proforma Invoice/"].every((f) => names.some((n) => n.startsWith(f))), `${new Set(names).size} files`);
  await me.goto("/payments");
  record("Payments page lists the receipts", (await me.eval("document.body.innerText")).includes("Dry Run"));
  await me.shot("dry-run-bills", true);

  // ======================================================================
  section("14. One college, several teams: searching the Bills list");
  const COLLEGE = `Dry Run College ${RUN}`;
  const search = async (typed) => {
    await me.setValue("[data-bill-search]", typed);
    await new Promise((r) => setTimeout(r, 400));
  };
  const found = async () =>
    (await me.eval("[...document.querySelectorAll('[data-found] [data-college]')].map((c) => ({ head: c.querySelector('h2').parentElement.innerText, teams: [...c.querySelectorAll('[data-team]')].map((t) => t.querySelector('p').innerText + ': ' + t.querySelectorAll('li').length) }))")).map((c) => ({ ...c, head: c.head.split(/\s+/).join(" ") }));
  // Team Pegasus: a quotation with an advance on it.
  const pegId = await makeDocument({ layout: "quotation", client: COLLEGE, phone: "98111 22334", event: "Baja 2027", team: "Team Pegasus" });
  await pay({ amount: 5000, ref: `UTR-PEG-${RUN}` });
  text = await docText(pegId);
  record("the team's name prints above the college on its document", text.includes("Team Pegasus") && text.includes(COLLEGE));
  // Team Meckartans: an invoice, for the same college.
  const meckId = await makeDocument({ layout: "non-gst", client: COLLEGE, phone: "98111 22334", team: "Team Meckartans" });
  // Starting a third document for the college: the teams it already has are offered.
  await me.goto("/bill-generator");
  await me.setValue("#format", FMT.proforma);
  await me.setValue("#client", COLLEGE.toLowerCase());
  record(
    "the team box offers the college's teams, so one team is not typed two ways",
    await me.waitFor("['Team Pegasus', 'Team Meckartans'].every((t) => [...document.querySelectorAll('#team-names option')].some((o) => o.value === t))"),
    await me.eval("[...document.querySelectorAll('#team-names option')].map((o) => o.value).join(', ')"),
  );
  const alphaId = await makeDocument({ layout: "proforma", client: COLLEGE, phone: "98111 22334", team: "Team Alpha" });
  const college = await one("select count(*)::int as clients from clients where name = $1", [COLLEGE]);
  record("the three documents are for one client, not three", college.clients === 1, `${college.clients} client(s)`);
  const peg = await one("select number, total::float8 as total from bills where id = $1", [pegId]);
  const meck = await one("select number, total::float8 as total from bills where id = $1", [meckId]);

  await me.goto("/bills");
  await me.ready("[data-bill-search]");
  await search(COLLEGE);
  let got = await found();
  record(
    "searching the college shows it once, with its three teams under it",
    got.length === 1 && got[0].teams.length === 3 && ["Team Alpha: 1", "Team Meckartans: 1", "Team Pegasus: 1"].every((t) => got[0].teams.includes(t)),
    JSON.stringify(got),
  );
  // The invoice in full, and the confirmed booking less its advance; the proforma is not owed yet.
  const due = meck.total + peg.total - 5000;
  record("its heading says 3 teams, what is billed and what is to collect", got[0]?.head.includes("3 teams") && got[0]?.head.includes(`Billed ${inr(meck.total)}`) && got[0]?.head.includes(`To collect ${inr(due)}`), got[0]?.head);
  record("the booking with an advance says how much was received", (await me.eval("document.querySelector('[data-found]').innerText")).includes("₹5,000 received"));
  await me.shot("dry-run-search-college", true);
  await search("meckartans");
  got = await found();
  record("searching a team's name shows only that team, under its college", got.length === 1 && got[0].teams.join() === "Team Meckartans: 1" && got[0].head.includes(COLLEGE), JSON.stringify(got));
  await search(peg.number);
  record("searching a bill number finds that bill", (await me.eval("[...document.querySelectorAll('[data-found] li a[href^=\"/bills/\"]')].map((a) => a.getAttribute('href')).join()")) === `/bills/${pegId}`, peg.number);
  await search(peg.number.split("/").pop() + " pegasus");
  record("so do its last digits with the team's name", (await me.eval("document.querySelectorAll('[data-found] li').length")) === 1);
  await search("no such team zzqx");
  record("a search that finds nothing says so", await me.sees("Nothing found for"));
  await search("");
  record("clearing the search brings the full list back", await me.waitFor("!document.querySelector('[data-found]') && document.querySelectorAll('a[title=\"Download PDF\"]').length >= 5"));
  void alphaId;

  // ======================================================================
  section("15. Rooms from inventory: held from the first payment; a replacement bill cancels the old one");
  const STAY_IN = addDays(today, 40);
  const hotel = await one("insert into hotels (name, city) values ($1, 'Indore') returning id", [`Dry Run Hotel ${RUN}`]);
  const roomType = await one("insert into room_types (hotel_id, name) values ($1, $2) returning id", [hotel.id, `Dry Run Deluxe ${RUN}`]);
  await db.query("insert into stock_blocks (room_type_id, first_night, last_night, rooms_held, sell_price) values ($1, $2, $3, 5, 3000)", [
    roomType.id,
    STAY_IN,
    addDays(STAY_IN, 5),
  ]);

  /** Starts a quotation for `rooms` of the held room for two nights and stops before issuing; returns the line's id prefix. */
  async function startStockQuotation(client, rooms) {
    await me.goto("/bill-generator?format=quotation");
    await me.setValue("#client", client);
    await me.setValue("#bt-phone", "90000 22222");
    await me.setValue("#d-event", "Rooms check");
    await me.setValue("#d-in", STAY_IN);
    await me.setValue("#d-out", addDays(STAY_IN, 2));
    await me.click("Add room");
    const line = await lastLine();
    await me.setValue(`#${line}-room`, roomType.id);
    await me.setValue(`#${line}-qty`, rooms);
    await me.waitFor(`Number(document.querySelector('#${line}-rate').value) > 0`);
    return line;
  }
  /** How many of the 5 rooms the bill form says are left for those nights. */
  async function roomsLeft() {
    await startStockQuotation(`Dry Run Looker ${RUN}`, 1);
    await me.waitFor("/left for these nights|Sold out/.test(document.querySelector('li[data-line-kind=room]')?.innerText ?? '')");
    const note = await me.eval("document.querySelector('li[data-line-kind=room]').innerText");
    const m = note.match(/(\d+) of 5 left|Only (\d+) left/);
    return m ? Number(m[1] ?? m[2]) : /Sold out/.test(note) ? 0 : -1;
  }
  async function issue() {
    await me.click("Submit");
    await me.clickSel("[data-create]");
    if (!(await me.waitFor("/^\\/bills\\/[0-9a-f-]{36}$/.test(location.pathname)", 40000))) {
      throw new Error(`could not issue: ${await me.eval("document.querySelector('[role=alert]')?.innerText ?? ''")}`);
    }
    await me.sees("History");
    return me.eval("location.pathname.split('/').pop()");
  }

  const A_CLIENT = `Dry Run Rooms A ${RUN}`;
  await startStockQuotation(A_CLIENT, 3);
  const aId = await issue();
  record("a quotation alone holds no rooms", (await roomsLeft()) === 5);
  await me.goto(`/bills/${aId}`);
  await pay({ amount: 5000, ref: "UTR-ROOMS-A" });
  record("after its first payment the booking holds its 3 rooms: 2 of 5 left", (await roomsLeft()) === 2);

  await startStockQuotation(`Dry Run Rooms B ${RUN}`, 3);
  const bId = await issue();
  await me.goto(`/bills/${bId}`);
  await me.click("Record payment");
  await me.ready("#pay-amount");
  await me.setValue("#pay-amount", 5000);
  await me.submit("payment-form");
  record(
    "a second booking for 3 of the 2 rooms left cannot be confirmed",
    await me.waitFor("/Only 2 left/.test(document.querySelector('[data-panel] [role=alert]')?.innerText ?? '')"),
    await me.eval("document.querySelector('[data-panel] [role=alert]')?.innerText ?? ''"),
  );
  await me.click("Cancel", "(document.getElementById('payment-form').closest('[data-panel]') ?? document)");
  record("and no payment was saved on it", (await one("select count(*)::int as n from payments where for_bill_id = $1", [bId])).n === 0);

  await me.goto(`/bills/${aId}`);
  await me.click("Convert to Non-GST Invoice");
  await me.waitFor("location.pathname === '/bill-generator'", 30000);
  await me.ready("#client");
  const nId = await issue();
  record("the booking's own rooms do not count against its invoice", (await one("select is_sale, status from bills where id = $1", [nId])).status === "final");
  record("still 2 of 5 left: the rooms are counted once, on the invoice", (await roomsLeft()) === 2);

  await me.goto(`/bills/${nId}`);
  await me.click("More");
  await me.clickSel(`[data-make-format="${FMT.gst}"]`);
  await me.waitFor("location.pathname === '/bill-generator'", 30000);
  await me.ready("#client");
  await me.eval(PICK_CITY);
  await me.click("Submit");
  record("before finalising, the form says which bill this replaces", await me.waitFor("document.querySelector('[data-replaces]')"));
  await me.clickSel("[data-create]");
  await me.waitFor("/^\\/bills\\/[0-9a-f-]{36}$/.test(location.pathname)", 40000);
  const gstId = await me.eval("location.pathname.split('/').pop()");
  const oldBill = await one("select status, data->>'replacedBy' as replaced_by from bills where id = $1", [nId]);
  const newBill = await one("select number, status from bills where id = $1", [gstId]);
  record("the old bill is cancelled and points to the new one", oldBill.status === "cancelled" && oldBill.replaced_by === newBill.number, `${oldBill.status}, replaced by ${oldBill.replaced_by}`);
  const live = await one("select count(*)::int as n from bills b join clients c on c.id = b.client_id where c.name = $1 and b.is_sale and b.status = 'final'", [A_CLIENT]);
  record("the booking has one live bill, not two", live.n === 1, `${live.n} live`);
  record("the advance moved to the new bill", (await one("select coalesce(sum(amount),0)::float8 as s from advance_uses where bill_id = $1", [gstId])).s === 5000);
  record("and still 2 of 5 rooms left", (await roomsLeft()) === 2);
} catch (error) {
  record("the run finished without an error", false, error.message);
} finally {
  me.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed. Test clients: "Dry Run ... ${RUN}".`);
  await db.end();
  process.exit(failed.length ? 1 : 0);
}

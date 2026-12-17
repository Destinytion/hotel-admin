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

import { mkdirSync, writeFileSync } from "node:fs";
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

/** Fills in a new document on the New bill screen and issues it; returns its id. */
async function makeDocument({ layout, client, phone, event, team, total: wantRooms = 10 }) {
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
  });
  const q = await one("select number, total::float8 as total, data from bills where id = $1", [qId]);
  record("quotation issued with a Q number", /\/Q\//.test(q.number), q.number);
  record("status is Issued", (await status()).includes("Issued"));
  let text = await docText(qId);
  record("its PDF says QUOTATION and the event", text.includes("QUOTATION") && text.includes("Baja 2027"));
  record("no GSTIN on the quotation", !text.includes("GSTIN"));
  record("Booking Details filled from the charges", /Rooms\s+10\b/.test(text) && !text.includes("10 × Deluxe Room") && text.includes("Includes Airport transfer"));
  record("a quotation has no payment plan", !/Payment Schedule|Advance needed|Installment/i.test(text));
  await me.goto("/bill-generator?format=quotation");
  await me.ready("#client");
  record("and a new quotation's form has no payment plan", !(await me.eval("Boolean(document.getElementById('schedule-heading'))")));
  await me.goto("/");
  record("Home lists it under Enquiries", await me.sees(q.number.split("/").pop()) || (await me.eval("document.body.innerText")).includes("Baja 2027"));

  // ======================================================================
  section("2. Advance received: booking confirmed");
  await me.goto(`/bills/${qId}`);
  await pay({ amount: 7000, ref: "UTR-ADV-1" });
  const p1 = await one("select receipt_number, amount::float8 as amount, notes, kind, for_bill_id from payments where for_bill_id = $1 order by created_at limit 1", [qId]);
  record("payment of ₹7,000 recorded on the quotation", p1?.amount === 7000, `${p1?.amount} ${p1?.notes}`);
  await me.goto(`/bills/${qId}`);
  record("status is now Confirmed", (await status()).includes("Confirmed"));
  text = await docText(qId);
  record("the PDF is now a BOOKING CONFIRMATION", text.includes("BOOKING CONFIRMATION"));
  record("still no payment plan on it", !/Payment Schedule|Installment/i.test(text));
  record("it is numbered as a booking and its letter says confirmation", text.includes("BOOKING NO.") && text.includes("Below is the confirmation"));
  const r1 = await pdfText((await me.fetchFile(`/api/receipts/${(await one("select id from payments where for_bill_id = $1 order by created_at limit 1", [qId])).id}`)).bytes);
  // A receipt says what was received: no bill total and no balance on it.
  record("receipt 1 names the quotation, and no balance", r1.includes(q.number) && !r1.includes(inr(q.total - 7000)), p1.receipt_number);
  record("a receipt is only a receipt: no payment plan on it", !/payment plan/i.test(r1) && !r1.includes("Installment 2") && !r1.includes("2nd Installment"));
  record("WhatsApp message says the booking is confirmed", (await me.eval("decodeURIComponent(document.querySelector('[data-whatsapp]')?.href ?? '')")).includes("Your booking is confirmed"));

  // ======================================================================
  section("3. Home");
  await me.goto("/");
  const home = await me.eval("document.body.innerText");
  record("no instalment reminder without a plan", !home.includes("2nd Installment"));
  record("To collect counts the confirmed booking", home.includes("confirmed booking"));
  record("it is no longer waiting under Enquiries", !home.includes("Baja 2027") || home.indexOf("Baja 2027") < home.indexOf("Enquiries"));

  // ======================================================================
  section("4. 2nd payment");
  await me.goto(`/bills/${qId}`);
  await pay({ amount: 20000, mode: "Bank transfer", ref: "UTR-2ND" });
  record("after a payment on a quotation, the panel offers to send that payment's confirmation and the receipt", /Send Confirmation 2/.test(paidPanels.at(-1) ?? "") && /Send receipt/.test(paidPanels.at(-1) ?? ""), (paidPanels.at(-1) ?? "").replace(/\n+/g, " | "));
  record("and says the balance now", (paidPanels.at(-1) ?? "").includes(`Balance now ${inr(q.total - 27000)}`));
  const paidQ = (await one("select coalesce(sum(amount),0)::float8 as s from payments where for_bill_id = $1 and status='active'", [qId])).s;
  record("2nd payment recorded (₹20,000)", paidQ === 27000, inr(paidQ));
  const p2 = await one("select id from payments where for_bill_id = $1 order by created_at desc limit 1", [qId]);
  const r2 = await pdfText((await me.fetchFile(`/api/receipts/${p2.id}`)).bytes);
  record("receipt 2 is only a receipt: no plan, no totals, no balance", !/payment plan/i.test(r2) && !/balance due/i.test(r2) && !/received so far/i.test(r2) && r2.replace(/\s+/g, "").includes(inr(20000)));

  // ======================================================================
  section("4b. A confirmation for each payment");
  const pay1 = await one("select id from payments where for_bill_id = $1 order by created_at limit 1", [qId]);
  const confText = async (paymentId) => pdfText((await me.fetchFile(`/api/bills/${qId}?as=pdf&payment=${paymentId}`)).bytes);
  const flat = (t) => t.replace(/\s+/g, "");
  let c1 = await confText(pay1.id);
  let c2 = await confText(p2.id);
  record("Confirmation 1: numbered 1, with the advance and the balance then", /Confirmation\s*1\s*·/i.test(c1) && c1.includes("UTR-ADV-1") && !c1.includes("UTR-2ND") && flat(c1).includes(flat(inr(q.total - 7000))), c1.slice(0, 300));
  record("Confirmation 2: both payments, total received and the new balance", /Confirmation\s*2\s*·/i.test(c2) && c2.includes("UTR-ADV-1") && c2.includes("UTR-2ND") && flat(c2).includes(flat(inr(27000).slice(1))) && flat(c2).includes(flat(inr(q.total - 27000))));
  record("each says Payments received and Balance due", /payments received/i.test(c1) && /balance due/i.test(c2));
  record("the plain PDF is the latest confirmation", (await docText(qId)).includes("UTR-2ND"));
  const named = await me.fetchFile(`/api/bills/${qId}?as=docx&payment=${pay1.id}`);
  record("Word download of Confirmation 1, named (1)", named.status === 200 && /\(1\)\.docx/.test(named.disposition ?? ""), named.disposition);
  record("a payment from another bill is not found", (await me.fetchFile(`/api/bills/${qId}?as=pdf&payment=00000000-0000-4000-8000-000000000000`)).status === 404);
  await me.goto(`/bills/${qId}`);
  record("the booking lists 2 confirmations, newest first", (await me.eval("[...document.querySelectorAll('[data-confirmation]')].map((e) => e.dataset.confirmation).join(',')")) === "2,1");

  // A plan added after the advance: every confirmation prints it, marked as of that confirmation.
  record("no payment plan yet: confirmations show the balance only", (await me.eval("document.querySelector('[data-payment-plan]')?.innerText ?? ''")).includes("balance only"));
  await me.click("Add payment plan");
  await me.ready("[data-plan-row]");
  record("the plan starts with what is in, then the rest", (await me.eval("document.getElementById('plan-0-amount').value")) === "27000");
  await me.setValue("#plan-1-due", "At the time of check-in");
  await me.click("Save plan");
  await me.waitFor("!document.querySelector('[data-plan-row]')", 30000);
  const savedPlan = (await one("select data->'schedule' as s from bills where id = $1", [qId])).s;
  record("plan saved on the booking", Array.isArray(savedPlan) && savedPlan.length === 2 && savedPlan[0].amount === 27000, JSON.stringify(savedPlan));
  c1 = await confText(pay1.id);
  c2 = await confText(p2.id);
  record("Confirmation 2 prints the plan with the advance received", /Payment Schedule/i.test(c2) && /✓\s*Received/.test(c2) && c2.includes("At the time of check-in"));
  record("Confirmation 1 marks it as of then: part received", flat(c1).includes(flat(`${inr(7000)} received, ${inr(20000)} due`)));
  record("no Received-so-far line repeating the totals", !/Received so far/i.test(c2));
  // Kept in the output folder to look at: Confirmation 1 and 2 with the plan, PDF and Word, in both looks.
  const keep = async (look) => {
    for (const [n, p] of [[1, pay1.id], [2, p2.id]]) {
      for (const as of ["pdf", "docx"]) {
        writeFileSync(`${OUT}/confirmation-${look}-${n}.${as}`, (await me.fetchFile(`/api/bills/${qId}?as=${as}&payment=${p}`)).bytes);
      }
    }
  };
  await keep("classic");
  await db.query(`update bills set snapshot = jsonb_set(snapshot, '{company,docStyle}', '"band"') where id = $1`, [qId]);
  await keep("band");
  const bandText = await confText(p2.id);
  record("the band look prints the confirmation number and payments too", /Conf(i)?rmation\s*2\s*·/i.test(bandText) && /paymentsreceived/i.test(flat(bandText)) && bandText.includes("UTR-2ND"));
  await db.query(`update bills set snapshot = jsonb_set(snapshot, '{company,docStyle}', '"classic"') where id = $1`, [qId]);
  await me.goto(`/bills/${qId}`);
  record("the booking page shows the plan", (await me.eval("document.querySelector('[data-payment-plan]')?.innerText ?? ''")).includes("At the time of check-in"));
  // Pictures to look at: the booking on a computer, then on a phone (390 × 844) with the plan open.
  await me.shot("booking-desktop", true);
  await me.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await me.goto(`/bills/${qId}`);
  await me.ready("[data-confirmations]");
  await me.shot("booking-phone", true);
  await me.eval("document.querySelector('[data-confirmations]').scrollIntoView({ block: 'start' })");
  await new Promise((r) => setTimeout(r, 400));
  await me.shot("booking-phone-confirmations");
  await me.click("Edit");
  await me.ready("[data-plan-row]");
  await me.shot("booking-phone-plan");
  await me.send("Emulation.clearDeviceMetricsOverride");
  await me.goto(`/bills/${qId}`);

  // A cancelled payment drops out and later confirmations move up. Done in the database here, and put back after.
  const ins = await one(
    "insert into payments (company_id, client_id, for_bill_id, kind, amount, mode, reference, notes, paid_on, status) select company_id, client_id, for_bill_id, kind, 1000, 'Cash', 'UTR-3RD', '', paid_on, 'active' from payments where id = $1 returning id",
    [p2.id],
  );
  await db.query("update payments set status = 'cancelled' where id = $1", [p2.id]);
  const c3 = await confText(ins.id);
  record("with the 2nd cancelled, the 3rd payment becomes Confirmation 2", /Confirmation\s*2\s*·/i.test(c3) && !c3.includes("UTR-2ND") && c3.includes("UTR-3RD"));
  record("a cancelled payment's confirmation is gone", (await me.fetchFile(`/api/bills/${qId}?as=pdf&payment=${p2.id}`)).status === 404);
  await db.query("update payments set status = 'active' where id = $1", [p2.id]);
  await db.query("delete from payments where id = $1", [ins.id]);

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
  const cId = await makeDocument({ layout: "quotation", client: `Dry Run Mistake Team ${RUN}`, phone: "90000 33333", event: "Mistake check" });
  await me.goto(`/bills/${cId}`);
  await pay({ amount: 5000 });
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
  const xId = await makeDocument({ layout: "quotation", client: C2, phone: "90000 44444", event: "Credit check" });
  await me.goto(`/bills/${xId}`);
  await pay({ amount: 6000 });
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
  const lId = await makeDocument({ layout: "quotation", client: `Dry Run Lower Price ${RUN}`, phone: "90000 55555", event: "Lower check", total: 2 });
  await me.goto(`/bills/${lId}`);
  await pay({ amount: 9000 });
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
  await me.setValue("[data-month-picker]", month);
  record("month filter shows the ZIP button", await me.waitFor("document.querySelector('[data-download-month]')"));
  const zip = await me.fetchFile(`/api/bills/month?month=${month}`);
  record("month ZIP downloads", zip.status === 200 && zip.bytes.subarray(0, 2).toString() === "PK", `${Math.round(zip.bytes.length / 1024)} KB`);
  const names = zip.bytes.toString("latin1").match(/(GST Bill|Non-GST Bill|Proforma Invoice|Quotation)\/[^\0]*?\.pdf/g) ?? [];
  // Type: only the Non-GST bills, in the list, the header and the ZIP.
  await me.setValue("[data-type-picker]", "non-gst");
  await new Promise((r) => setTimeout(r, 400));
  const typeCells = await me.eval("[...document.querySelectorAll('table tbody tr')].map((tr) => tr.cells[2].innerText.trim())");
  record("Type: Non-GST bills shows only Non-GST bills", typeCells.length > 0 && typeCells.every((t) => t === "Non-GST bill"), typeCells.join(", "));
  record("the header says so", /Non-GST bills? · /.test(await me.eval("document.querySelector('h1').parentElement.innerText")), await me.eval("document.querySelector('h1').parentElement.innerText"));
  const typeZipHref = await me.eval("document.querySelector('[data-download-month]')?.getAttribute('href') ?? ''");
  const typeZip = await me.fetchFile(typeZipHref);
  const typeNames = typeZip.bytes.toString("latin1").match(/(GST Bill|Non-GST Bill|Proforma Invoice|Quotation)\/[^\0]*?\.pdf/g) ?? [];
  record("its ZIP has only Non-GST bills", typeZipHref.includes("type=non-gst") && typeNames.length > 0 && typeNames.every((n) => n.startsWith("Non-GST Bill/")), `${new Set(typeNames).size} files`);
  await me.shot("bills-type-desktop", true);
  await me.clickSel("[data-clear-filters]");
  record("Clear puts every filter back", await me.waitFor("document.querySelector('[data-type-picker]').value === 'all' && document.querySelector('[data-month-picker]').value === '' && !document.querySelector('[data-clear-filters]')"));
  await me.setValue("[data-month-picker]", month);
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

  // Confirmed: every booking with money received on it (and so a confirmation), in one list.
  const confirmedIds = (await db.query("select b.id from bills b where b.status = 'final' and not b.is_sale and exists (select 1 from payments q where q.for_bill_id = b.id and q.status = 'active')")).rows.map((r) => r.id);
  await me.setValue("[data-status-picker]", "confirmed");
  await new Promise((r) => setTimeout(r, 400));
  const listed = async (rows) =>
    me.eval(`[...document.querySelectorAll(${JSON.stringify(rows)})].filter((r) => r.offsetParent).map((r) => ({ id: (r.querySelector('a[href^="/bills/"]')?.getAttribute('href') ?? '').split('/').pop(), status: (r.cells ? r.cells[5]?.innerText : r.innerText)?.trim() ?? '' }))`);
  let confirmedRows = await listed("table tbody tr");
  record(
    "Confirmed lists every booking with a confirmation, Team Pegasus's among them",
    confirmedRows.length === confirmedIds.length && confirmedIds.every((id) => confirmedRows.some((r) => r.id === id)) && confirmedRows.some((r) => r.id === pegId),
    `${confirmedRows.length} listed, ${confirmedIds.length} expected`,
  );
  record("and nothing else: each says Confirmed or Converted", confirmedRows.every((r) => /Confirmed|Converted/.test(r.status)), JSON.stringify(confirmedRows.map((r) => r.status)));
  await me.shot("bills-confirmed-desktop", true);
  await me.setValue("[data-status-picker]", "all");
  // On a phone: Confirmed in the Filter panel.
  await me.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await me.goto("/bills");
  await me.ready("[data-phone-filter]");
  await me.clickSel("[data-phone-filter]");
  await me.waitFor("document.querySelector('[data-filter-sheet]')");
  await me.eval("[...document.querySelectorAll('[data-filter-sheet] button')].find((b) => b.innerText.trim() === 'Confirmed').click()");
  record("on a phone, the Filter panel has Confirmed and counts them", await me.waitFor(`document.querySelector('[data-filter-done]')?.innerText.trim() === ${JSON.stringify(confirmedIds.length === 1 ? "Show 1 bill" : `Show ${confirmedIds.length} bills`)}`), await me.eval("document.querySelector('[data-filter-done]')?.innerText"));
  await me.shot("bills-filter-sheet-phone");
  await me.clickSel("[data-filter-done]");
  record("and lists them", await me.waitFor(`document.querySelectorAll('[data-phone-bills] li').length === ${confirmedIds.length}`));
  await me.shot("bills-confirmed-phone");
  // The filters are kept on the device: start the next steps from none.
  await me.eval("localStorage.removeItem('bills-filters')");
  await me.send("Emulation.clearDeviceMetricsOverride");

  // The Clients list says how many teams the college has.
  await me.goto("/clients");
  const countIn = (rows) => `[...document.querySelectorAll(${JSON.stringify(rows)})].find((r) => r.innerText.includes(${JSON.stringify(COLLEGE)}) && r.offsetParent)?.querySelector('[data-team-count]')?.innerText.trim() ?? ''`;
  record("the Clients list shows the college has 3 teams", await me.waitFor(`${countIn("tbody tr")} === '3 teams'`), await me.eval(countIn("tbody tr")));
  record("a client with one team shows no count", await me.eval("[...document.querySelectorAll('tbody tr')].filter((r) => r.querySelector('[data-team-count]')).every((r) => parseInt(r.querySelector('[data-team-count]').innerText.trim(), 10) >= 2)"));
  record("the Clients filter has no Agent choice", !(await me.eval("[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Agent' && b.offsetParent)")));
  await me.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await me.goto("/clients");
  record("on a phone too, under the college's name", await me.waitFor(`${countIn("[data-phone-clients] li")} === '3 teams'`), await me.eval(countIn("[data-phone-clients] li")));
  await me.shot("clients-team-count-phone");
  await me.send("Emulation.clearDeviceMetricsOverride");

  // The same college in Clients: its teams inside it, each with its bills.
  const collegeId = (await one("select id from clients where name = $1", [COLLEGE])).id;
  await me.goto(`/clients?open=${collegeId}`);
  await me.waitFor("document.querySelector('[data-client-teams]')");
  const teamsShown = async () =>
    me.eval("[...document.querySelectorAll('[data-client-teams] [data-team]')].map((t) => ({ name: t.dataset.team, counts: t.querySelector('button span span:nth-child(2)')?.innerText ?? '', due: t.querySelector('[data-team-due]')?.innerText ?? '', bills: t.querySelectorAll('a[href^=\"/bills/\"]').length, open: t.querySelector('button').getAttribute('aria-expanded') === 'true' }))");
  let teams = await teamsShown();
  record("the client shows its 3 teams", teams.length === 3 && ["Team Alpha", "Team Meckartans", "Team Pegasus"].every((n) => teams.some((t) => t.name === n)), JSON.stringify(teams));
  const dueOf = { "Team Meckartans": meck.total, "Team Pegasus": peg.total - 5000 };
  const mostDue = Object.entries(dueOf).sort((a, b) => b[1] - a[1])[0][0];
  record("the team owing most comes first, open", teams[0]?.name === mostDue && teams[0]?.open && teams[0]?.bills === 1, JSON.stringify(teams[0]));
  record(
    "each team says what it still owes; the proforma owes nothing yet",
    teams.find((t) => t.name === "Team Meckartans")?.due === `${inr(meck.total)} due` &&
      teams.find((t) => t.name === "Team Pegasus")?.due === `${inr(peg.total - 5000)} due` &&
      teams.find((t) => t.name === "Team Alpha")?.due === "",
    JSON.stringify(teams),
  );
  record("each team says what it has: a bill, a quotation, a proforma", teams.find((t) => t.name === "Team Meckartans")?.counts === "1 bill" && teams.find((t) => t.name === "Team Pegasus")?.counts === "1 quotation" && teams.find((t) => t.name === "Team Alpha")?.counts === "1 proforma", JSON.stringify(teams.map((t) => t.counts)));
  await me.eval("[...document.querySelectorAll('[data-client-teams] [data-team]')].find((t) => t.dataset.team === 'Team Pegasus').querySelector('button').click()");
  record(
    "tapping a team opens its bills, with a link to each",
    await me.waitFor(`(() => { const t = [...document.querySelectorAll('[data-client-teams] [data-team]')].find((t) => t.dataset.team === 'Team Pegasus'); return t && t.querySelector('a[href="/bills/${pegId}"]'); })()`),
  );
  await me.shot("client-teams-desktop", true);
  const newForTeam = await me.eval("[...document.querySelectorAll('[data-client-teams] a')].find((a) => a.innerText.includes('New bill for this team'))?.getAttribute('href') ?? ''");
  record("New bill for this team carries the client and the team", newForTeam === `/bill-generator?client=${collegeId}&team=${encodeURIComponent("Team Pegasus")}`, newForTeam);
  await me.goto(newForTeam);
  record("and the new bill starts with that team filled in", await me.waitFor("document.querySelector('#d-ref')?.value === 'Team Pegasus' && document.querySelector('#client')?.value.length > 0"));
  // On a phone (390 × 844).
  await me.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await me.goto(`/clients?open=${collegeId}`);
  record("on a phone, the client's teams show too", await me.waitFor("document.querySelector('[data-client-teams]')?.offsetParent"));
  await me.shot("client-teams-phone", true);
  await me.send("Emulation.clearDeviceMetricsOverride");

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

  // ======================================================================
  section("16. The payment plan agreed with the advance, in Record payment");
  const planId = await makeDocument({ layout: "quotation", client: `Dry Run Plan Team ${RUN}`, phone: "98765 11111", event: "Plan Cup 2027" });
  const pq = await one("select number, total::float8 as total from bills where id = $1", [planId]);
  // Looked at on a phone (390 × 844).
  await me.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await me.goto(`/bills/${planId}`);
  // The button a person sees: on a phone, the one in the phone layout.
  await me.eval("[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Record payment' && b.offsetParent).click()");
  await me.ready("#pay-amount");
  await me.setValue("#pay-amount", 7000);
  record("Record payment offers Add payment plan on a quotation without one", await me.eval("Boolean(document.getElementById('pay-with-plan'))"));
  await me.clickSel("#pay-with-plan");
  await me.ready("[data-pay-plan-row]");
  record("ticked: the advance is filled in, the 2nd instalment takes the rest", (await me.eval("document.querySelector('[data-pay-plan-first]').innerText")).includes(inr(7000)) && Number(await me.eval("document.getElementById('pay-plan-0-amount').value")) === pq.total - 7000);
  await me.setValue("#pay-plan-0-amount", 20000);
  record("a plan short of the total says so, and cannot be saved", (await me.eval("document.querySelector('[data-pay-plan-total]').innerText")).includes(`${inr(pq.total - 27000)} not planned`) && (await me.eval("[...document.querySelectorAll('button')].find((b) => b.innerText.includes('Save payment and plan'))?.disabled")) === true);
  await me.click("Add instalment");
  await me.ready("#pay-plan-1-amount");
  record("a new instalment takes what is left, named 3rd Installment", Number(await me.eval("document.getElementById('pay-plan-1-amount').value")) === pq.total - 27000 && (await me.eval("document.querySelectorAll('[data-pay-plan-name]')[1].innerText.trim()")) === "3rd Installment" && !(await me.eval("Boolean(document.getElementById('pay-plan-1-label'))")));
  await me.setValue("#pay-plan-1-due", "At the time of check-in");
  record("now it matches the total", (await me.eval("document.querySelector('[data-pay-plan-total]').innerText")).includes("Matches"));
  await me.eval("document.getElementById('pay-with-plan').scrollIntoView({ block: 'start' })");
  await me.shot("plan-in-payment-phone-1");
  await me.eval("document.querySelector('[data-pay-plan-total]').scrollIntoView({ block: 'end' })");
  await me.shot("plan-in-payment-phone-2");
  await me.submit("payment-form");
  await me.waitFor("!document.getElementById('payment-form')", 30000);
  await new Promise((r) => setTimeout(r, 1500));
  const planRow = await one("select data->'schedule' as schedule from bills where id = $1", [planId]);
  const planPaid = await one("select amount::float8 as amount, notes from payments where for_bill_id = $1", [planId]);
  record("one save: the payment and the plan", planPaid?.amount === 7000 && Array.isArray(planRow.schedule) && planRow.schedule.length === 3, JSON.stringify(planRow.schedule));
  record("the plan's first row is this advance, dated the day it came in", planRow.schedule[0].label === "1st Installment" && planRow.schedule[1].label === "2nd Installment" && planRow.schedule[2].label === "3rd Installment" && planRow.schedule[0].amount === 7000 && planRow.schedule[0].dueOn === today && planRow.schedule[2].due === "At the time of check-in");
  const planConf = await docText(planId);
  record("Confirmation 1 already prints the plan, the advance received and the words", /Payment Schedule/i.test(planConf) && /Received/.test(planConf) && planConf.includes("At the time of check-in"));
  await me.goto(`/bills/${planId}`);
  await me.click("Record payment");
  await me.ready("#pay-amount");
  record("with a plan, Record payment asks which instalment, and offers no second plan", (await me.eval("Boolean(document.getElementById('pay-instalment')) && !document.getElementById('pay-with-plan')")) === true);
} catch (error) {
  record("the run finished without an error", false, error.message);
} finally {
  me.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed. Test clients: "Dry Run ... ${RUN}".`);
  await db.end();
  process.exit(failed.length ? 1 : 0);
}

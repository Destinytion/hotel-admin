// Tests that a booking's money is counted once, and stays with the booking:
//
//   1. a payment on a bill that is later cancelled is not lost
//   2. one booking gets one bill
//   3. a proforma made from a paid quotation starts with what was paid
//   4. a revised quotation carries its payments (and its plan) over
//   5. the advance follows the booking when the bill is to another name
//   6. a booking's advance cannot pay a different bill
//   7. Save pressed twice records one payment
//   8. a total with paise is rounded to the nearest rupee
//   9. a proforma is made with instalments, named by their place
//  10. transport: its own table, and a bill for transport alone
//
// No browser: it signs in and sends the same saves the screens send, then reads
// the pages and the database. Run against a throwaway database with the seeded
// company and one login:
//   DATABASE_URL=...hotel_admin_test  node scripts/bookings-test.mjs <edge.exe> <shots-dir> <base-url> <email> <password>

import { readFileSync } from "node:fs";
import pg from "pg";

const [, , BASE, EMAIL, PASSWORD] = process.argv.slice(2);
if (!process.env.DATABASE_URL?.includes("test")) {
  console.error("Refusing to run: DATABASE_URL must point at a test database.");
  process.exit(2);
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const q = async (text, params = []) => (await db.query(text, params)).rows;

// The saves (server actions) of the build being tested, by name.
const manifest = JSON.parse(readFileSync(`${process.env.NEXT_DIST_DIR || ".next-test"}/server/server-reference-manifest.json`, "utf8"));
const actions = {};
for (const [id, v] of Object.entries(manifest.node)) actions[v.exportedName] = { id, pages: Object.keys(v.workers) };

const signedIn = await fetch(`${BASE}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: BASE },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!signedIn.ok) throw new Error(`Could not sign in: ${signedIn.status}`);
const cookie = signedIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

/** Sends a save as the screen would; returns what the screen gets back ({ ok, data } or { ok: false, error }). */
async function call(name, args) {
  const a = actions[name];
  if (!a) throw new Error(`No save called ${name} in this build.`);
  const page = a.pages.find((p) => !p.includes("[id]")) ?? a.pages[0];
  const path = page.replace("app/(app)", "").replace(/\/page$/, "").replace("[id]", "x") || "/";
  const r = await fetch(BASE + path, {
    method: "POST",
    headers: { "Next-Action": a.id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: BASE, Cookie: cookie },
    body: JSON.stringify(args),
    redirect: "manual",
  });
  const body = await r.text();
  const line = body.split("\n").find((l) => /^\d+:\{"ok":/.test(l));
  if (!line) throw new Error(`${name}: no answer (${r.status}) ${body.slice(0, 200)}`);
  return JSON.parse(line.slice(line.indexOf(":") + 1));
}

/** The words a page shows. */
async function page(path) {
  const r = await fetch(BASE + path, { headers: { Cookie: cookie } });
  return (await r.text())
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const [company] = await q("select id from companies order by created_at limit 1");
const fmt = Object.fromEntries((await q("select layout, id from formats where company_id = $1", [company.id])).map((r) => [r.layout, r.id]));
const details = { checkIn: addDays(today, 20), checkOut: addDays(today, 22), placeOfSupply: "Madhya Pradesh", bookingRef: "Team Test" };
const room = (rate = 3000) => ({ kind: "room", manual: true, roomTypeId: "", description: "Deluxe, Hotel X", checkIn: addDays(today, 20), nights: 2, quantity: 5, rate });
const person = (name) => ({ name, address: "", registration: "", contact: "Ravi", phone: "" });

/** Issues a new document of 5 rooms x 2 nights at the rate (30,000 at 3,000); returns its id. */
async function issue(layout, name, rate = 3000) {
  const r = await call("saveBill", [{ companyId: company.id, formatId: fmt[layout], billTo: person(name), billDate: today, taxPercent: 0, notes: "", details, lines: [room(rate)] }, true]);
  if (!r.ok) throw new Error(`issue ${layout}: ${r.error}`);
  return r.data.id;
}
/** Issues a draft as it stands, as the form would, with changes. */
async function issueDraft(id, change = {}) {
  const [b] = await q("select version, company_id, format_id, client_id, data from bills where id = $1", [id]);
  const lines = await q("select kind, description, nights, quantity::float8 as quantity, rate::float8 as rate from bill_lines where bill_id = $1 order by position", [id]);
  const d = b.data ?? {};
  return call("saveBill", [
    {
      id, version: b.version, companyId: b.company_id, formatId: b.format_id, clientId: b.client_id,
      billTo: d.billTo, billDate: today, taxPercent: d.taxPercent ?? 0, discount: d.discount ?? 0, notes: d.notes ?? "", details: d.details, schedule: [], transportOnly: Boolean(d.transportOnly),
      lines: lines.map((l) => ({ kind: l.kind, manual: true, roomTypeId: "", description: l.description, checkIn: addDays(today, 20), nights: l.nights ?? 1, quantity: l.quantity, rate: l.rate })),
      ...change,
    },
    true,
  ]);
}
const pay = (billId, amount) => call("recordPayment", [{ billId, amount, mode: "UPI", paidOn: today, reference: "" }]);
const copy = (id, layout) => call("copyToDraft", layout ? [id, fmt[layout]] : [id]);
const paidOn = async (id) => (await q("select coalesce(sum(amount), 0)::float8 as paid from bill_receipts where bill_id = $1", [id]))[0].paid;
const state = async (id) => ((await page(`/bills/${id}`)).match(/(Draft|Issued|Confirmed|Converted|Declined|Revised|Cancelled|Unpaid|Part paid|Paid)(?= · DHE)/) ?? ["?"])[0];
const money = async (id) => {
  const m = (await page(`/bills/${id}`)).match(/Total (₹[\d,]+) Received (₹[\d,]+) (?:Balance|Outstanding) (₹[\d,]+|On the \w+|Cancelled)/);
  return m ? { total: m[1], received: m[2], balance: m[3] } : {};
};
const toCollect = async () => Number(((await page("/")).match(/To collect from clients[^₹]*₹([\d,]+)/) ?? [0, "0"])[1].replace(/,/g, ""));
const credit = async (id) => ((await page(`/bills/${id}`)).match(/Credit from this client.{0,400}/) ?? [""])[0];
const plan = [
  { label: "Advance", amount: 10000, due: "", dueOn: "" },
  { label: "Balance", amount: 20000, due: "", dueOn: "" },
];
const planOn = async (id) => ((await q("select data->'schedule' as s from bills where id = $1", [id]))[0].s ?? []).length;

let failed = 0;
const record = (step, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${ok || detail === undefined ? "" : `  [${JSON.stringify(detail)}]`}`);
};
const section = (title) => console.log(`\n-- ${title}`);

try {
  section("1. A payment on a bill that is later cancelled");
  {
    const before = await toCollect();
    const a = await issue("non-gst", "Money One College");
    await pay(a, 12000);
    await call("cancelBill", [a]);
    const again = await copy(a);
    const r = await issueDraft(again.data.id);
    record("a cancelled bill made again takes the 12,000 paid on it", r.ok && (await paidOn(again.data.id)) === 12000, r);
    record("Home counts 18,000 to collect for it, not 30,000", (await toCollect()) - before === 18000, (await toCollect()) - before);
    record("Clients agrees: 18,000", /Money One College.{0,80}₹18,000/.test(await page("/clients")));

    const g = await issue("gst", "Money Two College");
    await pay(g, 25000);
    const gd = await copy(g, "non-gst");
    const gr = await issueDraft(gd.data.id, { lines: [room(2000)] });
    record("a GST bill with 25,000 paid, remade as Non-GST for 20,000, is fully paid", gr.ok && (await paidOn(gd.data.id)) === 20000, gr);
    const g2 = await issue("non-gst", "Money Two College", 1000);
    const offered = await credit(g2);
    record("the other 5,000 is offered as credit on the client's next bill", /₹5,000/.test(offered) && /since cancelled/.test(offered), offered.slice(0, 160));
    const [stuck] = await q("select id from payments where bill_id = $1", [g]);
    record("and can be used there", (await call("applyAdvance", [{ paymentId: stuck.id, billId: g2 }])).ok && (await paidOn(g2)) === 5000);
    record("never more than was paid", (await q("select coalesce(sum(amount), 0)::float8 as used from advance_uses where advance_id = $1", [stuck.id]))[0].used === 25000);

    const c = await issue("non-gst", "Money Three College");
    await pay(c, 12000);
    await call("cancelBill", [c]);
    const c2 = await issue("non-gst", "Money Three College");
    record("a fresh bill for the client is offered the 12,000", /₹12,000/.test(await credit(c2)));
    const live = await issue("non-gst", "Money Three College", 500);
    const lp = await pay(live, 1000);
    record("a payment on a live bill cannot pay another bill", /is on DHE/.test((await call("applyAdvance", [{ paymentId: lp.data.id, billId: c2 }])).error ?? ""));
    const [cp] = await q("select id from payments where bill_id = $1", [c]);
    record("using the cancelled bill's payment works", (await call("applyAdvance", [{ paymentId: cp.id, billId: c2 }])).ok && (await paidOn(c2)) === 12000);

    const qj = await issue("quotation", "Money Four College");
    await pay(qj, 10000);
    const j1 = await copy(qj, "non-gst");
    await issueDraft(j1.data.id);
    await pay(j1.data.id, 5000);
    await call("cancelBill", [j1.data.id]);
    record("a booking's bill cancelled: the booking is Confirmed again with its 10,000", (await state(qj)) === "Confirmed" && (await money(qj)).received === "₹10,000", await money(qj));
    const j2 = await copy(qj, "non-gst");
    await issueDraft(j2.data.id);
    record("billed again: the advance and the 5,000 paid on the cancelled bill", (await paidOn(j2.data.id)) === 15000, await paidOn(j2.data.id));
  }

  section("2. One booking, one bill");
  {
    const qb = await issue("quotation", "Once College");
    await pay(qb, 10000);
    const d1 = await copy(qb, "non-gst");
    const d2 = await copy(qb, "gst");
    const i1 = await issueDraft(d1.data.id);
    const i2 = await issueDraft(d2.data.id);
    record("a second bill from the same quotation is refused", i1.ok && !i2.ok && /already billed as DHE\/N\//.test(i2.error), i2);
    const d3 = await copy(qb, "gst");
    record("asking for another says where the bill is", !d3.ok && /already billed as/.test(d3.error), d3);
    await call("cancelBill", [d1.data.id]);
    const i2b = await issueDraft(d2.data.id);
    record("once the first is cancelled, the other can be issued, with the advance", i2b.ok && (await paidOn(d2.data.id)) === 10000, i2b);

    const qp = await issue("quotation", "Once Two College");
    const pd = await copy(qp, "proforma");
    const direct = await copy(qp, "non-gst");
    await issueDraft(pd.data.id);
    const di = await issueDraft(direct.data.id);
    record("a quotation made into a proforma cannot also be billed directly", !di.ok && /was already made into DHE\/P\//.test(di.error), di);
  }

  section("3. A proforma made from a paid quotation");
  {
    const before = await toCollect();
    const qe = await issue("quotation", "Chain College");
    await pay(qe, 10000);
    const pd = await copy(qe, "proforma");
    await issueDraft(pd.data.id);
    const p = pd.data.id;
    const m = await money(p);
    record("the proforma is Confirmed, with 10,000 received and 20,000 balance", (await state(p)) === "Confirmed" && m.received === "₹10,000" && m.balance === "₹20,000", m);
    record("the quotation is Converted, its balance on the proforma", (await state(qe)) === "Converted" && (await money(qe)).balance === "On the proforma", await money(qe));
    record("Home counts the booking once: 20,000", (await toCollect()) - before === 20000, (await toCollect()) - before);
    const over = await pay(p, 30000);
    record("the full 30,000 again is refused", !over.ok && /Only ₹20,000/.test(over.error), over);
    const onQ = await pay(qe, 5000);
    record("a payment on the old quotation is refused, pointing to the proforma", !onQ.ok && /converted to DHE\/P\//.test(onQ.error), onQ);
    const second = await pay(p, 20000);
    record("20,000 on the proforma is Confirmation 2, 30,000 in all", second.ok && second.data.confirmation.no === 2 && second.data.confirmation.received === 30000, second);
    const [firstPayment] = await q("select id from payments where for_bill_id = $1", [qe]);
    const pdf = await fetch(`${BASE}/api/bills/${p}?payment=${firstPayment.id}`, { headers: { Cookie: cookie } });
    record("Confirmation 1 (paid on the quotation) downloads from the proforma", pdf.status === 200 && pdf.headers.get("content-type") === "application/pdf", pdf.status);
    const inv = await copy(p, "gst");
    await issueDraft(inv.data.id);
    record("the bill made from the proforma is fully paid", (await paidOn(inv.data.id)) === 30000);
    record("nothing is left over as an advance", !/Chain College.{0,60}Advance/.test(await page("/clients")));
  }

  section("4. Revising a quotation with money on it");
  {
    const before = await toCollect();
    const qd = await issue("quotation", "Revise College");
    const stale = await call("reviseDocument", [qd]);
    await pay(qd, 10000);
    await call("savePaymentPlan", [{ billId: qd, schedule: plan }]);
    const ri = await issueDraft(stale.data.id, { lines: [room(3500)] });
    const r = stale.data.id;
    const m = await money(r);
    record("a Revise draft started before the payment: the new version is Confirmed with the 10,000", ri.ok && (await state(r)) === "Confirmed" && m.received === "₹10,000" && m.balance === "₹25,000", [ri, m]);
    const old = await fetch(`${BASE}/api/bills/${qd}`, { headers: { Cookie: cookie } });
    record("the old one is kept as Revised, and still downloads", (await state(qd)) === "Revised" && old.status === 200);
    record("Home counts the booking once: 25,000", (await toCollect()) - before === 25000, (await toCollect()) - before);
    const over = await pay(r, 35000);
    record("the full new total again is refused", !over.ok && /Only ₹25,000/.test(over.error), over);
    const next = await pay(r, 5000);
    record("the next payment is Confirmation 2, 15,000 in all", next.ok && next.data.confirmation.no === 2 && next.data.confirmation.received === 15000, next);
    record("its receipt downloads", (await fetch(`${BASE}/api/receipts/${next.data.id}`, { headers: { Cookie: cookie } })).status === 200);
    record("the plan for 30,000 does not fit 35,000, so it is dropped", (await planOn(r)) === 0);

    const q2 = await issue("quotation", "Revise Two College");
    await pay(q2, 10000);
    await call("savePaymentPlan", [{ billId: q2, schedule: plan }]);
    const rv = await call("reviseDocument", [q2]);
    const rvi = await issueDraft(rv.data.id, { notes: "Rooms changed to twin sharing." });
    record("a paid quotation can be revised; its payments and plan carry over", rv.ok && rvi.ok && (await money(rv.data.id)).received === "₹10,000" && (await planOn(rv.data.id)) === 2, [rv, rvi]);
    const inv = await copy(rv.data.id, "non-gst");
    await issueDraft(inv.data.id);
    record("billing the revised version takes the advance paid on the first", (await paidOn(inv.data.id)) === 10000);
  }

  section("5. The name corrected while converting");
  {
    const qf = await issue("quotation", "Speling Colege");
    await pay(qf, 10000);
    const fd = await copy(qf, "non-gst");
    const r = await issueDraft(fd.data.id, { clientId: undefined, billTo: person("Spelling College") });
    record("the bill shows the 10,000 advance", r.ok && (await paidOn(fd.data.id)) === 10000, r);
    const cl = await q("select c.name, (select count(*) from payments p where p.client_id = c.id)::int as payments from clients c where c.name in ('Speling Colege', 'Spelling College') order by c.name");
    record("the payment moved to the client the bill is for", cl.length === 2 && cl[0].payments === 0 && cl[1].payments === 1, cl);
    const pg1 = await page("/clients");
    record("that client owes 20,000; the misspelt one nothing", /Spelling College.{0,80}₹20,000/.test(pg1) && !/Speling Colege.{0,60}(Advance|₹)/.test(pg1));
    const [rc] = await q("select snapshot->'client'->>'name' as printed from payments where for_bill_id = $1", [qf]);
    record("the receipt still prints the name it was issued to", rc.printed === "Speling Colege", rc);
  }

  section("6. A booking's advance stays with the booking");
  {
    const qh = await issue("quotation", "Kept College");
    const ph = await pay(qh, 10000);
    const other = await issue("non-gst", "Kept College", 1000);
    record("the advance is not offered on another bill", !/₹10,000/.test(await credit(other)));
    const use = await call("applyAdvance", [{ paymentId: ph.data.id, billId: other }]);
    record("using it there is refused, saying why", !use.ok && /advance on booking DHE\/Q\//.test(use.error), use);
    const [client] = await q("select id from clients where name = 'Kept College'");
    const loose = await call("recordAdvance", [{ companyId: company.id, clientId: client.id, amount: 3000, mode: "UPI", paidOn: today, reference: "", notes: "On account" }]);
    record("a plain advance is still offered, and usable", loose.ok && /₹3,000/.test(await credit(other)) && (await call("applyAdvance", [{ paymentId: loose.data.id, billId: other }])).ok);
    await call("cancelBill", [qh]);
    record("once the booking is declined, its advance is free credit", /₹10,000/.test(await credit(other)));
    record("and can be used", (await call("applyAdvance", [{ paymentId: ph.data.id, billId: other, amount: 7000 }])).ok && (await paidOn(other)) === 10000);
  }

  section("7. Save pressed twice");
  {
    const b = await issue("non-gst", "Twice College");
    const [one, two] = await Promise.all([pay(b, 5000), pay(b, 5000)]);
    const made = await q("select receipt_number from payments where bill_id = $1", [b]);
    record("the same payment sent twice at once is recorded once", one.ok && two.ok && made.length === 1 && (await paidOn(b)) === 5000, made);
    record("both taps are answered with the same receipt", one.data.receiptNumber === two.data.receiptNumber, [one.data, two.data]);
    const again = await pay(b, 5000);
    record("and once more straight after is still that one payment", again.ok && again.data.id === one.data.id && (await paidOn(b)) === 5000);
    const other = await pay(b, 4000);
    record("a different amount straight after is a payment of its own", other.ok && other.data.id !== one.data.id && (await paidOn(b)) === 9000);
    await q("update payments set created_at = created_at - interval '1 minute' where id = $1", [one.data.id]);
    const later = await pay(b, 5000);
    record("the same amount again a minute later is a payment of its own", later.ok && later.data.id !== one.data.id && (await paidOn(b)) === 14000, later);

    const qd = await issue("quotation", "Twice Two College");
    const [c1, c2] = await Promise.all([pay(qd, 10000), pay(qd, 10000)]);
    record("on a booking too: one advance, one Confirmation 1", c1.ok && c2.ok && c1.data.confirmation.no === 1 && c2.data.confirmation.no === 1 && c2.data.confirmation.received === 10000 && (await q("select 1 from payments where for_bill_id = $1", [qd])).length === 1, [c1, c2]);

    const [client] = await q("select id from clients where name = 'Twice College'");
    const advance = { companyId: company.id, clientId: client.id, amount: 2000, mode: "Cash", paidOn: today, reference: "", notes: "On account" };
    const [a1, a2] = await Promise.all([call("recordAdvance", [advance]), call("recordAdvance", [advance])]);
    record("an advance saved twice at once is one advance", a1.ok && a2.ok && a1.data.receiptNumber === a2.data.receiptNumber && (await q("select 1 from payments where client_id = $1 and kind = 'advance'", [client.id])).length === 1, [a1, a2]);
  }

  section("8. Totals rounded to the nearest rupee");
  {
    // 5 rooms x 2 nights at the rate, + 5% GST.
    const taxed = async (layout, name, rate) => {
      const r = await call("saveBill", [{ companyId: company.id, formatId: fmt[layout], billTo: person(name), billDate: today, taxPercent: 5, notes: "", details, lines: [room(rate)] }, true]);
      if (!r.ok) throw new Error(`issue ${layout}: ${r.error}`);
      const [b] = await q("select subtotal::float8 as subtotal, tax_total::float8 as tax, total::float8 as total, (data->>'roundOff')::float8 as round_off from bills where id = $1", [r.data.id]);
      return { id: r.data.id, ...b };
    };
    const up = await taxed("quotation", "Round College", 3193);
    record("31,930 + GST 1,596.50 = 33,526.50 is billed as 33,527", up.subtotal === 31930 && up.tax === 1596.5 && up.total === 33527 && up.round_off === 0.5, up);
    const shown = await page(`/bills/${up.id}`);
    record("the document shows the 50 paise as Round off, then the total", /GST \(5%\) ₹1,596\.50 Round off ₹0\.50 Total Amount ₹33,527(?!\.)/.test(shown), (shown.match(/GST \(5%\).{0,80}/) ?? [""])[0]);
    record("and says it in words without paise", /Rupees Thirty Three Thousand Five Hundred Twenty Seven Only/.test(shown));
    const full = await pay(up.id, 33527);
    record("33,527 pays it in full", full.ok && (await money(up.id)).balance === "₹0", await money(up.id));
    const inv = await copy(up.id, "non-gst");
    const invoiced = await issueDraft(inv.data.id, { taxPercent: 5, lines: [room(3193)] });
    const [ib] = await q("select total::float8 as total from bills where id = $1", [inv.data.id]);
    record("its bill is 33,527 too, fully paid by the advance", invoiced.ok && ib.total === 33527 && (await paidOn(inv.data.id)) === 33527, [invoiced, ib]);

    const down = await taxed("gst", "Round College", 3192.6);
    record("33,522.30 is billed as 33,522 (under 50 paise goes down)", down.total === 33522 && down.round_off === -0.3, down);
    const whole = await taxed("proforma", "Round College", 3000);
    record("a total with no paise has no Round off line", whole.total === 31500 && whole.round_off === 0 && !/Round off/.test(await page(`/bills/${whole.id}`)), whole);

    // A bill issued before totals were rounded keeps its paise.
    const old = await taxed("non-gst", "Round College", 3193);
    await q("update bills set total = 33526.50, data = data - 'roundOff' where id = $1", [old.id]);
    const oldShown = await page(`/bills/${old.id}`);
    record("a bill issued before this keeps its total with paise", /₹33,526\.50/.test(oldShown) && !/Round off/.test(oldShown));
    const pdf = await fetch(`${BASE}/api/bills/${up.id}`, { headers: { Cookie: cookie } });
    const docx = await fetch(`${BASE}/api/bills/${up.id}?as=docx`, { headers: { Cookie: cookie } });
    record("the rounded document downloads as PDF and Word", pdf.status === 200 && docx.status === 200, [pdf.status, docx.status]);
  }

  section("9. Instalments on a proforma, named by their place");
  {
    const due1 = addDays(today, 5);
    const due2 = addDays(today, 12);
    const make = (layout, name, schedule, finalise = true) =>
      call("saveBill", [{ companyId: company.id, formatId: fmt[layout], billTo: person(name), billDate: today, taxPercent: 0, notes: "", details: { ...details, payBy: addDays(today, 3) }, schedule, lines: [room()] }, finalise]);
    const saved = async (id) => (await q("select data->'schedule' as s, data->'details'->>'payBy' as pay_by from bills where id = $1", [id]))[0];

    // Typed names are ignored; a row with nothing in it is not an instalment.
    const p = await make("proforma", "Instalment College", [
      { label: "Advance", amount: 10000, due: "", dueOn: due1 },
      { label: "whatever", amount: 0, due: "", dueOn: "" },
      { label: "", amount: 12000, due: "", dueOn: due2 },
      { label: "Balance", amount: 8000, due: "At the time of check-in", dueOn: "" },
    ]);
    const ps = p.ok ? await saved(p.data.id) : null;
    record("a proforma is issued with its instalments", p.ok && ps.s.length === 3 && ps.s.reduce((sum, r) => sum + r.amount, 0) === 30000, p);
    record("they are named 1st, 2nd and 3rd Installment, whatever was sent", p.ok && ps.s.map((r) => r.label).join("|") === "1st Installment|2nd Installment|3rd Installment", ps?.s);
    const shown = p.ok ? await page(`/bills/${p.data.id}`) : "";
    record("the proforma prints the Payment Schedule", /Payment Schedule/.test(shown) && /1st Installment/.test(shown) && /3rd Installment/.test(shown), (shown.match(/Payment Schedule.{0,200}/) ?? [""])[0]);
    record("its notes take the 2nd instalment's date from the schedule", /2nd Installment should be paid by /.test(shown) && shown.includes("or else the booking will be placed on hold"), (shown.match(/2nd Installment should.{0,80}/) ?? [""])[0]);
    const pdf = await fetch(`${BASE}/api/bills/${p.data.id}`, { headers: { Cookie: cookie } });
    const docx = await fetch(`${BASE}/api/bills/${p.data.id}?as=docx`, { headers: { Cookie: cookie } });
    record("it downloads as PDF and Word", pdf.status === 200 && docx.status === 200, [pdf.status, docx.status]);

    const over = await make("proforma", "Instalment College", [{ label: "", amount: 31000, due: "", dueOn: "" }]);
    record("instalments above the total are refused", !over.ok && /more than the total/.test(over.error), over);
    const none = await make("proforma", "Instalment College", []);
    record("a proforma without instalments is still fine, and prints no schedule", none.ok && !/Payment Schedule/.test(await page(`/bills/${none.data.id}`)), none);

    const qn = await make("quotation", "Instalment College", [{ label: "x", amount: 10000, due: "", dueOn: "" }]);
    record("a quotation still has no instalments while it is made", qn.ok && (await saved(qn.data.id)).s.length === 0, qn);
    await pay(qn.data.id, 10000);
    await call("savePaymentPlan", [{ billId: qn.data.id, schedule: [{ label: "Advance", amount: 10000, due: "", dueOn: "" }, { label: "Balance", amount: 20000, due: "", dueOn: "" }] }]);
    record("the plan added after its advance is named 1st and 2nd Installment too", (await saved(qn.data.id)).s.map((r) => r.label).join("|") === "1st Installment|2nd Installment", (await saved(qn.data.id)).s);

    // A paid proforma: the instalments show what is in.
    await pay(p.data.id, 10000);
    const paidShown = await page(`/bills/${p.data.id}`);
    record("after 10,000 the 1st instalment reads Received", /1st Installment.{0,60}Received/.test(paidShown), (paidShown.match(/1st Installment.{0,90}/) ?? [""])[0]);
    const inv = await copy(p.data.id, "gst");
    const gi = await issueDraft(inv.data.id);
    record("the GST bill made from it has no instalments, and takes the 10,000", gi.ok && (await saved(inv.data.id)).s.length === 0 && (await paidOn(inv.data.id)) === 10000, gi);
  }

  section("10. Transport: its own table, and a bill for transport alone");
  {
    const trip = { ...details, checkIn: addDays(today, 30), checkOut: addDays(today, 33), members: "31" };
    const innova = { kind: "transport", roomTypeId: "", description: "Innova Crysta\nAirport pick-up and drop", checkIn: "", nights: 3, quantity: 2, rate: 3500 };
    const tempo = { kind: "transport", roomTypeId: "", description: "Tempo Traveller, 17 seater\nLocal sightseeing", checkIn: "", nights: 2, quantity: 1, rate: 6000 };
    const deluxe = { kind: "room", manual: true, roomTypeId: "", description: "Deluxe Room\nTriple sharing", checkIn: trip.checkIn, nights: 3, quantity: 10, rate: 2000 };
    const save = (layout, name, lines, extra = {}, finalise = true) =>
      call("saveBill", [{ companyId: company.id, formatId: fmt[layout], billTo: person(name), billDate: today, taxPercent: 5, notes: "", details: trip, lines, ...extra }, finalise]);
    const raw = async (path) => (await fetch(BASE + path, { headers: { Cookie: cookie } })).text();

    // Rooms and transport on one GST bill.
    const both = await save("gst", "Transport College", [deluxe, innova, tempo]);
    const [bothRow] = both.ok ? await q("select total::float8 as total, subtotal::float8 as subtotal from bills where id = $1", [both.data.id]) : [{}];
    record("a bill with rooms and transport: 60,000 + 33,000 + 5% GST = 97,650", both.ok && bothRow.subtotal === 93000 && bothRow.total === 97650, [both, bothRow]);
    const kinds = both.ok ? await q("select kind, description, nights, quantity::float8 as q, amount::float8 as a from bill_lines where bill_id = $1 order by position", [both.data.id]) : [];
    record("the vehicles are saved as transport, with their trip and days", kinds.map((l) => l.kind).join(",") === "room,transport,transport" && kinds[1].description === "Innova Crysta\nAirport pick-up and drop" && kinds[1].nights === 3 && kinds[1].a === 21000, kinds);
    const shown = both.ok ? await page(`/bills/${both.data.id}`) : "";
    record("the bill prints Transportation Charges in a table of its own", /Accommodation & Charges.{0,400}Deluxe Room/.test(shown) && /Transportation Charges S\. No Vehicle \/ Trip.{0,120}Innova Crysta Airport pick-up and drop 2 3 ₹3,500 ₹21,000/.test(shown), (shown.match(/Transportation Charges.{0,200}/) ?? [""])[0]);
    record("the rooms table no longer lists the vehicles", !/Accommodation & Charges((?!Transportation Charges).)*Innova/.test(shown));
    record("the totals show Accommodation 60,000 and Transportation 33,000", /Accommodation ₹60,000 Transportation ₹33,000 Subtotal ₹93,000/.test(shown), (shown.match(/Accommodation ₹.{0,120}/) ?? [""])[0]);
    record("Booking Details stay as they are, with the hotel's check-in", /Booking Details/.test(shown) && !/Trip Details/.test(shown));
    const pdf = await fetch(`${BASE}/api/bills/${both.data.id}`, { headers: { Cookie: cookie } });
    const docx = await fetch(`${BASE}/api/bills/${both.data.id}?as=docx`, { headers: { Cookie: cookie } });
    record("it downloads as PDF and Word", pdf.status === 200 && docx.status === 200, [pdf.status, docx.status]);

    // Transport alone.
    const only = await save("gst", "Transport College", [innova, tempo], { transportOnly: true });
    const onlyShown = only.ok ? await page(`/bills/${only.data.id}`) : "";
    const [onlyRow] = only.ok ? await q("select number, total::float8 as total, data->>'transportOnly' as t from bills where id = $1", [only.data.id]) : [{}];
    record("a transport-only bill is issued with a normal invoice number", only.ok && /^DHE\//.test(onlyRow.number ?? "") && onlyRow.t === "true" && onlyRow.total === 34650, [only, onlyRow]);
    record("it prints Trip Details (From, To, Members), not the hotel", /Trip Details From .{5,20} To .{5,20} Members 31/.test(onlyShown) && !/Booking Details|Hotel name|Check-in date/.test(onlyShown), (onlyShown.match(/Trip Details.{0,120}/) ?? [""])[0]);
    record("it has only the transport table", /Transportation Charges/.test(onlyShown) && !/Accommodation & Charges|No items yet/.test(onlyShown));
    record("no Accommodation line in its totals", /Subtotal ₹33,000/.test(onlyShown) && !/Accommodation ₹/.test(onlyShown));
    const onlyPdf = await fetch(`${BASE}/api/bills/${only.data.id}`, { headers: { Cookie: cookie } });
    const onlyDocx = await fetch(`${BASE}/api/bills/${only.data.id}?as=docx`, { headers: { Cookie: cookie } });
    record("it downloads as PDF and Word", onlyPdf.status === 200 && onlyDocx.status === 200, [onlyPdf.status, onlyDocx.status]);

    const withRoom = await save("gst", "Transport College", [deluxe, innova], { transportOnly: true });
    record("a transport-only bill with a room is refused", !withRoom.ok && /transport-only bill has no rooms/.test(withRoom.error), withRoom);
    const sameDay = await save("non-gst", "Transport College", [{ ...innova, nights: 1 }], { transportOnly: true, details: { ...trip, checkOut: trip.checkIn } });
    record("a one-day trip (From and To the same day) is fine", sameDay.ok, sameDay);
    const stay = await save("non-gst", "Transport College", [deluxe], { details: { ...trip, checkOut: trip.checkIn } });
    record("a stay still needs check-out after check-in", !stay.ok && /Check-out must be after check-in/.test(stay.error), stay);
    const noVehicle = await save("gst", "Transport College", [{ ...innova, description: "" }]);
    record("a vehicle must be named", !noVehicle.ok && /type the vehicle/.test(noVehicle.error), noVehicle);
    const half = await save("gst", "Transport College", [{ ...innova, quantity: 1.5 }]);
    record("vehicles are whole numbers", !half.ok && /vehicles must be a whole number/.test(half.error), half);

    // A proforma for transport alone, then its GST bill.
    const pf = await save("proforma", "Transport College", [innova], { transportOnly: true, details: { ...trip, rateOccupancy: "Double", hotelName: "Hotel X" } });
    const pfShown = pf.ok ? await page(`/bills/${pf.data.id}`) : "";
    const pfNotes = (pfShown.match(/Important Notes.{0,500}/) ?? [""])[0];
    record("a transport-only proforma's notes say nothing of rooms, the hotel or check-in", pf.ok && /before the trip starts/.test(pfNotes) && !/check-in|occupancy|Hotel X/.test(pfNotes), pfNotes);
    const inv = pf.ok ? await copy(pf.data.id, "gst") : { ok: false };
    const gi = inv.ok ? await issueDraft(inv.data.id) : inv;
    const giRow = gi.ok ? (await q("select data->>'transportOnly' as t, (select count(*)::int from bill_lines where bill_id = $1 and kind = 'transport') as n from bills where id = $1", [inv.data.id]))[0] : {};
    record("the GST bill made from it is transport-only too, with its vehicle", gi.ok && giRow.t === "true" && giRow.n === 1, [gi, giRow]);

    // A draft reopens with its transport.
    const draft = await save("quotation", "Transport College", [innova], { transportOnly: true }, false);
    const form = draft.ok ? await raw(`/bill-generator?bill=${draft.data.id}`) : "";
    record("a transport-only draft reopens with its vehicle and trip, and From and To", /value="Innova Crysta"/.test(form) && /value="Airport pick-up and drop"/.test(form) && /aria-checked="true"/.test(form) && />From</.test(form), form.length);
  }
} catch (error) {
  failed++;
  console.log(`FAIL  the run stopped: ${error.message}`);
} finally {
  await db.end();
}
process.exit(failed ? 1 : 0);

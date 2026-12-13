/*
  On a phone, Back closes what is open over the page (a form sheet, the New
  and More lists, a full-screen panel) and does not leave the page. Closing by
  hand leaves no spare Back press behind. Creates nothing, except one client
  when the database has none (the Record advance form needs a client).

    node scripts/phone-back-test.mjs <edge.exe> <out folder> <base url> <email> <password>
    powershell -File scripts/run-tests.ps1 back
*/
import { mkdirSync } from "node:fs";
import pg from "pg";
import { Browser } from "./lib/browser.mjs";

const [EDGE, OUT, BASE, EMAIL, PASSWORD] = process.argv.slice(2);
if (/supabase|neon|amazonaws|destinytionhospitality/i.test(`${process.env.DATABASE_URL ?? ""} ${BASE}`)) {
  console.error("Refusing to run against the live app or a hosted database.");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const me = new Browser({ edge: EDGE, out: OUT, base: BASE, name: "back", port: 9451 });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function record(name, ok, detail = "") {
  if (ok) passed++;
  else failed++;
  // The test runner counts lines that start with PASS or FAIL.
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${detail})`}`);
}
const openSheets = "document.querySelectorAll('[data-phone-sheet-panel=open]').length";
/** The phone's Back button. */
async function back() {
  await me.eval("history.back()");
  await pause(700);
}
// The screen, not its whole address: a bill that saves itself as a draft changes the address of the form it is on.
const where = () => me.eval("location.pathname");

try {
  // ---- the app can be added to a phone's home screen ----
  const manifest = await fetch(`${BASE}/manifest.webmanifest`, { redirect: "manual" });
  const app = manifest.status === 200 ? await manifest.json() : null;
  record("the app's manifest is served before signing in", app?.display === "standalone" && app?.short_name === "Destinytion", `${manifest.status}`);
  const icons = await Promise.all([...(app?.icons ?? []).map((i) => i.src), "/icons/apple-touch-icon.png"].map((src) => fetch(BASE + src, { redirect: "manual" }).then((r) => `${r.status} ${r.headers.get("content-type")}`)));
  record("its icons load, with the iPhone one", icons.length === 4 && icons.every((x) => x === "200 image/png"), icons.join(", "));

  await me.start();
  await me.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1.5, mobile: true });
  await me.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await me.signIn(EMAIL, PASSWORD);
  await me.sees("To collect");

  // ---- the bill form ----
  await me.goto("/bill-generator?format=quotation");
  await me.ready("#client");
  const form = await where();
  await me.eval("window.__sameLoad = true");
  await me.setValue("#client", "Back Check College");

  await me.clickSel("[data-phone-sheet] [data-phone-line]");
  await pause(500);
  record("a line opens its sheet", (await me.eval(openSheets)) === 1);
  await back();
  record("Back closes the sheet", (await me.eval(openSheets)) === 0);
  record("and stays on the form", (await where()) === form, await where());
  record("without loading the page again", (await me.eval("window.__sameLoad === true")) === true);
  record("what was typed is still there", (await me.eval("document.getElementById('client').value")) === "Back Check College");
  record("the page behind scrolls again", (await me.eval("document.body.style.overflow")) === "");

  // A charge just added opens by itself; Back closes it and the charge stays.
  await me.click("Add room");
  await pause(600);
  record("a room just added opens", (await me.eval(openSheets)) === 1);
  const room = await me.eval("[...document.querySelectorAll('li[data-line-kind]')].pop().querySelector('[id$=-qty]').id.replace(/-qty$/, '')");
  await me.setValue(`#${room}-desc`, "Deluxe Room, Hotel RS Inn");
  await back();
  record("Back closes it and keeps the room", (await me.eval(openSheets)) === 0 && (await me.eval(`document.getElementById('${room}-desc').value`)) === "Deluxe Room, Hotel RS Inn" && (await where()) === form);

  // Done, then another line straight away: the second sheet must stay open.
  await me.clickSel("li[data-line-kind] [data-phone-line]");
  await pause(400);
  await me.eval("document.querySelector('[data-phone-sheet-panel=open] [data-phone-done]').click(); [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Add item').click()");
  await pause(900);
  record("closing one sheet and opening another at once leaves the new one open", (await me.eval(openSheets)) === 1);
  await back();
  record("Back closes that one too, still on the form", (await me.eval(openSheets)) === 0 && (await where()) === form, await where());

  // A mistake opens the sheet it is in; Back closes it.
  await me.clickSel("[data-submit]");
  await pause(900);
  record("Submit with a mistake opens the sheet it is in", (await me.eval(openSheets)) === 1);
  await back();
  record("Back closes it", (await me.eval(openSheets)) === 0 && (await where()) === form);

  // Closed by hand, Back has no spare press: one press leaves the form.
  await me.clickSel("[data-phone-sheet] [data-phone-line]");
  await pause(400);
  await me.clickSel("[data-phone-sheet-panel=open] [data-phone-done]");
  await pause(600);
  await me.clickSel("[data-phone-sheet] [data-phone-line]");
  await pause(400);
  await me.clickSel("[data-phone-sheet-panel=open] [data-phone-done]");
  await pause(600);
  await back();
  record("after sheets closed with Done, one Back leaves the form", (await where()) !== form, await where());

  // ---- the New and More lists ----
  await me.goto("/");
  await me.sees("To collect");
  await me.goto("/bills");
  await me.sees("Bills");
  await me.clickSel("[data-new-tab]");
  await me.waitFor("document.getElementById('new-menu')");
  await back();
  record("Back closes the New list and stays on Bills", !(await me.eval("Boolean(document.getElementById('new-menu'))")) && (await where()) === "/bills", await where());
  await me.clickSel("[data-more-tab]");
  await me.waitFor("document.getElementById('more-menu')");
  await back();
  record("Back closes the More list and stays on Bills", !(await me.eval("Boolean(document.getElementById('more-menu'))")) && (await where()) === "/bills", await where());

  await me.clickSel("[data-more-tab]");
  await me.waitFor("document.getElementById('more-menu')");
  await me.eval("[...document.querySelectorAll('#more-menu a')].find((a) => a.innerText.trim() === 'Reports').click()");
  record("a link in the More list goes there", await me.waitFor("location.pathname === '/reports'"));
  await pause(500);
  await back();
  record("one Back from there returns to Bills", Boolean(await me.waitFor("location.pathname === '/bills'", 6000)), await where());
  await pause(500);
  await back();
  record("and the next Back goes to the screen before Bills", Boolean(await me.waitFor("location.pathname === '/'", 6000)), await where());

  await me.goto("/bills");
  await me.sees("Bills");
  await me.clickSel("[data-new-tab]");
  await me.waitFor("document.getElementById('new-menu')");
  // The link for a new quotation, not "Continue a draft" above it.
  await me.eval("[...document.querySelectorAll('#new-menu a')].find((a) => a.getAttribute('href') === '/bill-generator?format=quotation').click()");
  record("New, then Quotation, opens the form", await me.waitFor("location.pathname === '/bill-generator'"));
  await me.ready("#client");
  await back();
  record("one Back from the form returns to Bills", Boolean(await me.waitFor("location.pathname === '/bills'", 6000)), await where());

  // ---- a full-screen panel ----
  await me.goto("/clients");
  await me.sees("Clients");
  await me.click("Add client");
  await me.waitFor("document.querySelector('[data-panel]')");
  await back();
  record("Back closes the Add client panel and stays on Clients", !(await me.eval("Boolean(document.querySelector('[data-panel]'))")) && (await where()) === "/clients", await where());
  await me.click("Add client");
  await me.waitFor("document.querySelector('[data-panel]')");
  await me.eval("document.querySelector('[data-panel] button[aria-label=Close]').click()");
  await pause(600);
  await me.click("Add client");
  await pause(500);
  record("closed with the cross, it opens again and stays open", (await me.eval("Boolean(document.querySelector('[data-panel]'))")) === true);
  await me.shot("back-panel", false);

  // ---- a mistake below the part on screen is also shown above the buttons ----
  // Record advance shows its form only once there is a client; a fresh test database has none.
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const { rows } = await db.query("select count(*)::int as n from clients");
    if (rows[0].n === 0) await db.query("insert into clients (name) values ('Back Test Client')");
  } finally {
    await db.end();
  }
  await me.goto("/payments?advance=new");
  await me.waitFor("document.querySelector('[data-panel]')");
  await me.eval("document.querySelector('[data-panel] .overflow-auto').scrollTop = 0");
  await me.click("Save and make receipt");
  record("a mistake out of sight shows a note above the buttons", await me.waitFor("document.querySelector('[data-panel-note]')?.innerText.trim().length > 0", 8000), await me.eval("document.querySelector('[data-panel] [role=alert]')?.innerText ?? 'no error'"));
  await me.shot("back-panel-note", false);
  record("a panel's mistake is not noted twice", !(await me.eval("Boolean(document.querySelector('[data-error-note]'))")));
  await me.clickSel("[data-panel-note]");
  await pause(900);
  record("tapping the note in a panel goes to the mistake", await me.eval("(() => { const a = document.querySelector('[data-panel] [role=alert]').getBoundingClientRect(); return a.top >= 0 && a.bottom <= innerHeight; })()") && !(await me.eval("Boolean(document.querySelector('[data-panel-note]'))")));

  // ---- on any page, a message that appears out of sight is noted near the bottom ----
  await me.goto("/clients");
  await me.sees("Clients");
  // Each in its own function: a const at the top level would clash with the next one.
  await me.eval("(() => { window.scrollTo(0, 0); const m = document.createElement('p'); m.setAttribute('role', 'alert'); m.id = 'far-message'; m.style.marginTop = '2000px'; m.textContent = 'A message far down the page.'; document.querySelector('main').append(m); })()");
  record("a message below the screen on a page shows the note", await me.waitFor("document.querySelector('[data-error-note]')?.innerText.includes('A message far down the page.')", 5000));
  await me.shot("page-note", false);
  await me.clickSel("[data-error-note]");
  await pause(900);
  record("tapping it goes to the message", await me.eval("(() => { const r = document.getElementById('far-message').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()") && !(await me.eval("Boolean(document.querySelector('[data-error-note]'))")));
  await me.eval("(() => { window.scrollTo(0, 0); const m = document.createElement('p'); m.setAttribute('role', 'alert'); m.textContent = 'A message in sight.'; document.querySelector('main').prepend(m); })()");
  await pause(600);
  record("a message already in sight gets no note", !(await me.eval("Boolean(document.querySelector('[data-error-note]'))")));

  // ---- on an iPhone, More shows how to add the app to the home screen ----
  await me.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" });
  await me.goto("/bills");
  await me.sees("Bills");
  await me.clickSel("[data-more-tab]");
  record("iPhone: More offers Install app", await me.waitFor("document.querySelector('#more-menu [data-install-app]')", 5000));
  await me.clickSel("#more-menu [data-install-app]");
  record("iPhone: it shows the Add to Home Screen steps", await me.waitFor("document.querySelector('[data-install-steps]')?.innerText.includes('Add to Home Screen')", 5000));
  await me.shot("install-steps", false);
  record("the bill page has its own back arrow on a phone", await (async () => {
    await me.goto("/bills");
    const first = await me.eval("[...document.querySelectorAll('a[href^=\"/bills/\"]')].find((a) => a.getBoundingClientRect().height > 0)?.getAttribute('href') ?? ''");
    if (!first) return true;
    await me.goto(first);
    return me.waitFor("document.querySelector('header a[aria-label=\"Back to Bills\"]')?.getBoundingClientRect().height > 0", 8000);
  })());
} catch (error) {
  failed++;
  console.log(`FAIL  stopped: ${error.message}`);
  await me.shot("back-where-it-stopped", false).catch(() => {});
} finally {
  console.log(`\nphone-back : ${passed} passed, ${failed} failed`);
  await me.stop?.();
  process.exit(failed ? 1 : 0);
}

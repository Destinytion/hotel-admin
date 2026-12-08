/*
  Goes through the app at phone size (390 x 844, touch, a phone's browser
  name) and saves a screenshot of every screen, so the phone layout can be
  looked at. It also reports screens that scroll sideways and things too
  small to tap. It makes one quotation and records one payment on it, so run
  it against the laptop or a test database, never the live one.

    node scripts/phone-shots.mjs <edge.exe> <out folder> <base url> <email> <password> [look]

  With "look" at the end it only looks: the form is filled in but nothing is
  created, and the newest bill is opened instead of a new one.
*/
import { mkdirSync } from "node:fs";
import { Browser } from "./lib/browser.mjs";

const [EDGE, OUT, BASE, EMAIL, PASSWORD, MODE] = process.argv.slice(2);
const LOOK_ONLY = MODE === "look";
if (/supabase|neon|amazonaws|destinytionhospitality/i.test(`${process.env.DATABASE_URL ?? ""} ${BASE}`)) {
  console.error("Refusing to run against the live app or a hosted database.");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const me = new Browser({ edge: EDGE, out: OUT, base: BASE, name: "phone", port: 9447 });
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
let n = 0;

/** Screenshot of the whole page, plus what is wrong with it on a phone. */
async function look(name, { full = true } = {}) {
  await pause(500);
  const file = `${String(++n).padStart(2, "0")}-${name}`;
  await me.shot(file, full);
  const found = await me.eval(`(() => {
    const wide = document.documentElement.scrollWidth - window.innerWidth;
    const small = [...document.querySelectorAll("button, a, input, select, textarea, [role=tab], [role=menuitem]")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") return false;
        if (el.type === "checkbox" || el.type === "radio" || el.type === "hidden") return false;
        // A link inside a sentence is as tall as its line; that is normal.
        if (el.tagName === "A" && style.display === "inline") return false;
        return r.height < 36 || r.width < 36;
      })
      .map((el) => (el.getAttribute("aria-label") || el.innerText || el.placeholder || el.id || el.tagName).trim().slice(0, 30) + " " + Math.round(el.getBoundingClientRect().width) + "x" + Math.round(el.getBoundingClientRect().height));
    return { wide, small: [...new Set(small)].slice(0, 12) };
  })()`);
  const notes = [];
  if (found.wide > 1) notes.push(`scrolls sideways by ${found.wide}px`);
  if (found.small.length) notes.push(`small to tap: ${found.small.join("; ")}`);
  console.log(`${file}${notes.length ? `  !! ${notes.join(" | ")}` : ""}`);
  if (notes.length) problems.push(`${file}: ${notes.join(" | ")}`);
}

try {
  await me.start();
  await me.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1.5, mobile: true });
  await me.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await me.send("Emulation.setUserAgentOverride", {
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  });
  await me.signIn(EMAIL, PASSWORD);
  await me.sees("To collect");
  await look("home");
  await me.clickSel("[data-new-tab]");
  await me.waitFor("document.getElementById('new-menu')");
  await look("new-menu", { full: false });
  await me.clickSel("[data-new-tab]");
  await me.clickSel("[data-more-tab]");
  await me.waitFor("document.getElementById('more-menu')");
  await look("more-menu", { full: false });
  await me.clickSel("[data-more-tab]");

  // ---- a quotation, start to end ----
  await me.goto("/bill-generator?format=quotation");
  await me.ready("#client");
  await look("form-empty");
  const run = Date.now().toString(36).slice(-4).toUpperCase();
  await me.setValue("#client", `Phone Check College ${run}`);
  await me.setValue("#bt-phone", "98260 12345");
  await me.setValue("#d-event", "Annual fest");
  await me.setValue("#d-ref", "Team Falcon");
  await me.setValue("#d-in", addDays(today, 30));
  await me.setValue("#d-out", addDays(today, 33));
  await me.setValue("#d-members", "24");
  const other = await me.eval("[...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Other room')");
  await me.click(other ? "Other room" : "Add room");
  await me.waitFor("document.querySelector('li[data-line-kind]')");
  const room = await me.eval("[...document.querySelectorAll('li[data-line-kind]')].pop().querySelector('[id$=-qty]').id.replace(/-qty$/, '')");
  await me.setValue(`#${room}-desc`, "Deluxe Room, Hotel RS Inn");
  await me.setValue(`#${room}-extra`, "triple sharing, breakfast and dinner");
  await me.setValue(`#${room}-qty`, 8);
  await me.setValue(`#${room}-rate`, 2500);
  // On a phone a line just added opens as a sheet from the bottom.
  await look("form-room-sheet", { full: false });
  await me.clickSel("[data-phone-sheet-panel=open] [data-phone-done]");
  await me.click("Add item");
  await pause(300);
  const item = await me.eval("[...document.querySelectorAll('li[data-line-kind]')].pop().querySelector('[id$=-qty]').id.replace(/-qty$/, '')");
  await me.setValue(`#${item}-desc`, "Airport transfer");
  await me.setValue(`#${item}-rate`, 4500);
  await me.clickSel("[data-phone-sheet-panel=open] [data-phone-done]");
  await me.setValue("#sch-0-amount", 10000);
  await look("form-filled");
  await me.clickSel("li[data-schedule-row]:nth-child(2) [data-phone-line]");
  await look("form-instalment-sheet", { full: false });
  await me.clickSel("[data-phone-sheet-panel=open] [data-phone-done]");
  await me.click("preview");
  await look("form-preview");
  await me.click("edit");
  if (LOOK_ONLY) {
    await me.goto("/bills");
    await me.ready("[data-bill-search]");
    const first = await me.eval("[...document.querySelectorAll('a[href^=\"/bills/\"]')].map((a) => a.getAttribute('href')).find((h) => h.length === 43) ?? ''");
    if (first) {
      await me.goto(first);
      await me.sees("History");
      await look("bill-page");
    }
  } else {
  await me.click("Submit");
  await me.waitFor("document.querySelector('[data-create]')");
  await look("form-confirm", { full: false });
  await me.clickSel("[data-create]");
  if (!(await me.waitFor("/^\\/bills\\/[0-9a-f-]{36}$/.test(location.pathname)", 40000))) {
    throw new Error(`could not create the quotation: ${await me.eval("document.querySelector('[role=alert]')?.innerText ?? ''")}`);
  }
  await me.sees("History");
  const billPath = await me.eval("location.pathname");
  await look("quotation-page");
  await look("quotation-top", { full: false });
  await me.click("More");
  await look("quotation-more-menu", { full: false });
  await me.goto(billPath);
  await me.sees("History");
  await me.click("Record payment");
  await me.ready("#pay-amount");
  await look("payment-form", { full: false });
  await me.submit("payment-form");
  await me.waitFor("document.querySelector('[data-payment-saved]')", 30000);
  await look("payment-saved", { full: false });
  await me.click("Done");
  await me.goto(billPath);
  await me.sees("History");
  await look("booking-confirmation-page");
  }

  // ---- the lists ----
  await me.goto("/bills");
  await me.ready("[data-bill-search]");
  await look("bills");
  await me.setValue("[data-bill-search]", "phone check");
  await me.waitFor("document.querySelector('[data-found]')");
  await look("bills-search");

  for (const [path, name, wait] of [
    ["/clients", "clients", "Clients"],
    ["/inventory", "inventory", "Inventory"],
    ["/payments", "payments", "Payments"],
    ["/payments/hotels", "payments-hotels", "hotel"],
    ["/reports", "reports-sales", "Reports"],
    ["/activity", "activity", "Activity"],
    ["/settings", "settings", "Settings"],
    ["/import", "import", "Import"],
  ]) {
    await me.goto(path);
    await me.sees(wait);
    await look(name);
  }
  await me.goto("/reports");
  await me.sees("Reports");
  for (const tab of ["Owed", "Inventory"]) {
    try {
      await me.click(tab, "document.querySelector('[role=tablist]')");
      await look(`reports-${tab.toLowerCase()}`);
    } catch (error) {
      problems.push(`reports ${tab}: ${error.message}`);
    }
  }
  await me.goto("/clients");
  await me.sees("Clients");
  try {
    await me.click("Add client");
    await look("client-add", { full: false });
  } catch (error) {
    problems.push(`add client: ${error.message}`);
  }
} catch (error) {
  console.log(`STOPPED: ${error.message}`);
  try {
    await look("where-it-stopped", { full: false });
  } catch {}
  problems.push(`stopped: ${error.message}`);
} finally {
  me.stop();
  console.log(`\n${n} screenshots in ${OUT}`);
  console.log(problems.length ? `\nTo look at:\n- ${problems.join("\n- ")}` : "\nNothing scrolls sideways and nothing is too small to tap.");
  process.exit(0);
}

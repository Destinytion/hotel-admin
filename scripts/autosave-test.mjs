/*
  A bill saves itself as a draft a moment after the typing stops, without
  disturbing what is being typed, and Start fresh clears it.

    node scripts/autosave-test.mjs <edge.exe> <out folder> <base url> <email> <password>
    powershell -File scripts/run-tests.ps1 autosave
*/
import { mkdirSync } from "node:fs";
import { Browser } from "./lib/browser.mjs";

const [EDGE, OUT, BASE, EMAIL, PASSWORD] = process.argv.slice(2);
if (/supabase|neon|amazonaws|destinytionhospitality/i.test(`${process.env.DATABASE_URL ?? ""} ${BASE}`)) {
  console.error("Refusing to run against the live app or a hosted database.");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const me = new Browser({ edge: EDGE, out: OUT, base: BASE, name: "autosave", port: 9453 });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
function record(name, ok, detail = "") {
  if (ok) passed++;
  else failed++;
  // The test runner counts lines that start with PASS or FAIL.
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${detail})`}`);
}
const state = () => me.eval("document.querySelector('[data-save-state]')?.innerText ?? ''");
const saved = (ms = 12000) => me.waitFor("document.querySelector('[data-save-state]')?.innerText === 'Draft saved.'", ms);
const lastLine = () => me.eval("[...document.querySelectorAll('li[data-line-kind]')].pop().querySelector('[id$=-qty]').id.replace(/-qty$/, '')");
const run = Date.now().toString(36).slice(-4).toUpperCase();
async function addRoom() {
  await me.setValue("#d-in", "2026-12-12");
  await me.setValue("#d-out", "2026-12-13");
  await me.click("Add room");
}
const NAME = `Autosave College ${run}`;

try {
  await me.start();
  await me.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await me.signIn(EMAIL, PASSWORD);
  await me.sees("To collect");

  // ---- a new bill becomes a draft by itself ----
  await me.goto("/bill-generator?format=quotation");
  await me.ready("#client");
  record("a blank form has no Start fresh yet", !(await me.eval("Boolean(document.querySelector('[data-start-fresh]'))")));
  // While the name box has the cursor nothing is saved: a half-typed name would become a new client.
  await me.eval("document.getElementById('client').focus()");
  await me.setValue("#client", NAME);
  await pause(3500);
  record("nothing is saved while the client's name is being typed", !(await me.eval("location.search.includes('bill=')")) && (await state()) === "Total", await state());
  await me.eval("document.getElementById('client').blur()");
  record("once the name is typed, the bill saves itself as a draft, with no charge yet", (await saved()) && (await me.eval("location.search.includes('bill=')")), await state());
  await addRoom();
  await pause(300);
  let line = await lastLine();
  await me.setValue(`#${line}-desc`, "Deluxe Room, Hotel RS Inn");
  await me.setValue(`#${line}-rate`, 2500);
  await me.click("Different dates?");
  await me.setValue(`#${line}-out`, "");
  await pause(3000);
  record("clearing check-out pauses saving and clears the night count",
    (await state()) === "Not saved yet" && await me.eval(`document.querySelector('#${line}-nights').textContent === 'Nights —'`));
  await me.setValue(`#${line}-out`, "2026-12-13");
  // Something only this form's boxes carry, to tell whether the form was started again.
  await me.eval(`document.getElementById('${line}-rate').focus(); document.getElementById('client').dataset.same = 'yes'`);
  record("a charge added is saved a moment after the typing stops", await saved(), await state());
  record("the address is the draft's", await me.eval("location.pathname === '/bill-generator' && location.search.includes('bill=')"), await me.eval("location.search"));
  const billId = await me.eval("new URLSearchParams(location.search).get('bill')");
  record("the form was not started again: same boxes, same cursor", (await me.eval("document.getElementById('client').dataset.same")) === "yes" && (await me.eval("document.activeElement?.id")) === `${line}-rate`, await me.eval("document.activeElement?.id"));
  record("the heading says it is a draft now", await me.waitFor("document.querySelector('h1')?.innerText === 'Edit draft'"));

  // ---- a change is saved to the same draft ----
  await me.setValue(`#${line}-rate`, 3000);
  record("typing again marks it unsaved, then it saves again", (await state()) !== "Draft saved." && (await saved()), await state());
  record("to the same draft", (await me.eval("new URLSearchParams(location.search).get('bill')")) === billId);

  // The page's own refresh (every 15 seconds when something was saved) must not start the form again either.
  await me.setValue("#d-hotel", "Radisson Blu, Indore");
  await pause(21000);
  record("the background refresh leaves the form alone", (await me.eval("document.getElementById('client').dataset.same")) === "yes" && (await me.eval("document.getElementById('d-hotel').value")) === "Radisson Blu, Indore" && (await me.eval(`document.getElementById('${line}-rate').value`)) === "3000");
  record("no false 'someone else changed this' notice", !(await me.eval("document.body.innerText.includes('Load their version')")));

  // ---- it is in the Bills list as a draft, with the latest figures ----
  await me.goto("/bills");
  await me.sees("Bills");
  const row = await me.eval(`[...document.querySelectorAll('a[href="/bill-generator?bill=${billId}"], a[href*="${billId}"]')].map((a) => a.innerText.replace(/\\s+/g, ' ')).join(' | ')`);
  record("the draft is in the Bills list with the new rate", row.includes(NAME) && row.includes("3,150"), row.slice(0, 160));

  // ---- opening it again and Start fresh ----
  await me.goto(`/bill-generator?bill=${billId}`);
  await me.ready("#client");
  record("the draft opens with what was typed", (await me.eval("document.getElementById('client').value")) === NAME && (await me.eval("document.getElementById('d-hotel').value")) === "Radisson Blu, Indore");
  await me.setValue("#d-out", "2026-12-16");
  record("a custom stay matching the old booking stays independent after reopening",
    await me.eval(`document.querySelector('#${line}-out')?.value === '2026-12-13'`));
  await me.click("Use the booking dates");
  await me.setValue("#d-out", "2026-12-15");
  await me.click("Different dates?");
  record("inherited dates follow the booking until customized",
    await me.eval(`document.querySelector('#${line}-nights').textContent === '3 nights'`));
  await me.setValue("#d-out", "2026-12-14");
  record("shortening the booking flags the conflict without shortening the room",
    await me.eval(`document.querySelector('#${line}-date-error')?.textContent.includes('cannot be after') && document.querySelector('#${line}-out').value === '2026-12-15'`));
  await me.setValue("#d-out", "2026-12-15");
  record("expanding the booking resumes draft saving", await saved());
  await me.clickSel("[data-start-fresh]");
  record("Start fresh asks first", await me.waitFor("document.body.innerText.includes('Delete this draft and start again?')"));
  await me.click("Keep");
  record("Keep leaves everything as it is", (await me.eval("document.getElementById('client').value")) === NAME && (await me.eval("Boolean(document.querySelector('[data-start-fresh]'))")));
  await me.clickSel("[data-start-fresh]");
  await me.clickSel("[data-start-fresh-yes]");
  record("Start fresh opens a blank form in the same format", (await me.waitFor("location.pathname === '/bill-generator' && !location.search.includes('bill=') && document.getElementById('client')?.value === ''")) && (await me.eval("document.querySelectorAll('li[data-line-kind]').length")) === 0 && (await me.eval("document.getElementById('format')?.selectedOptions[0]?.text")) === "Quotation", await me.eval("location.search + ' | ' + document.getElementById('client')?.value"));
  await me.goto("/bills");
  await me.sees("Bills");
  record("and the draft is gone from Bills", !(await me.eval(`document.body.innerText.includes(${JSON.stringify(NAME)})`)));

  // ---- Start fresh on a bill that was never saved ----
  await me.goto("/bill-generator?format=quotation");
  await me.ready("#client");
  await me.setValue("#client", "Typed And Cleared");
  await me.setValue("#d-hotel", "Somewhere");
  record("Start fresh shows once something is typed", await me.waitFor("Boolean(document.querySelector('[data-start-fresh]'))", 4000));
  await me.clickSel("[data-start-fresh]");
  record("it asks whether to clear what was typed", await me.waitFor("document.body.innerText.includes('Clear everything typed?')"));
  await me.clickSel("[data-start-fresh-yes]");
  record("and clears it", await me.waitFor("document.getElementById('client')?.value === '' && document.getElementById('d-hotel')?.value === '' && !document.querySelector('[data-start-fresh]')"));
  await pause(600);
  record("with nothing offered to restore", !(await me.eval("Boolean(document.querySelector('[data-autosave]'))")));

  // ---- Save draft works before there is any charge ----
  await me.setValue("#client", `No Charges ${run}`);
  await me.setValue("#d-hotel", "Somewhere");
  await me.click("Save draft");
  record("Save draft keeps a bill that has a client but no charges yet", (await saved()) && (await me.eval("location.search.includes('bill=')")) && !(await me.eval("Boolean(document.querySelector('[role=alert]')?.innerText)")), await state());
  await me.clickSel("[data-submit]");
  record("Submit still asks for a charge", await me.waitFor("document.body.innerText.includes('Add at least one item.')", 5000));
  await me.clickSel("[data-start-fresh]");
  await me.clickSel("[data-start-fresh-yes]");
  await me.waitFor("!location.search.includes('bill=') && document.getElementById('client')?.value === ''");

  // ---- a charge not filled in yet does not stop the rest being saved ----
  await me.setValue("#client", `Unfinished ${run}`);
  await addRoom();
  record("a room tapped but not typed does not stop the draft saving itself", (await saved()) && (await me.eval("location.search.includes('bill=')")), await state());
  await me.clickSel("[data-submit]");
  // The room type is optional, so Submit goes straight to the question before creating it.
  record("Submit does not ask for a room type", await me.waitFor("document.querySelector('[data-create]')", 5000));
  await me.click("Back");
  await me.clickSel("[data-start-fresh]");
  await me.clickSel("[data-start-fresh-yes]");
  await me.waitFor("!location.search.includes('bill=') && document.getElementById('client')?.value === ''");

  // ---- a save that is refused is quiet ----
  await me.setValue("#client", `Quiet ${run}`);
  await addRoom();
  await pause(300);
  line = await lastLine();
  await me.setValue(`#${line}-desc`, "Deluxe Room");
  await me.setValue("#bt-phone", "12");
  await me.eval("document.getElementById('d-hotel').focus()");
  record("a half-typed phone number is not saved and not shown as a mistake", (await me.waitFor("document.querySelector('[data-save-state]')?.innerText === 'Not saved yet'", 9000)) && !(await me.eval("location.search.includes('bill=')")) && !(await me.eval("Boolean(document.querySelector('[role=alert]')?.innerText)")), await state());
  await me.setValue("#bt-phone", "98260 12345");
  record("once it is right, it saves", await saved(), await state());
  // Tidy up after itself.
  await me.clickSel("[data-start-fresh]");
  await me.clickSel("[data-start-fresh-yes]");
  await me.waitFor("!location.search.includes('bill=') && document.getElementById('client')?.value === ''");

  // ---- on a phone it waits while a sheet is open ----
  await me.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1.5, mobile: true });
  await me.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await me.goto("/bill-generator?format=quotation");
  await me.ready("#client");
  await me.setValue("#client", `Phone ${NAME}`);
  await addRoom();
  await pause(500);
  line = await lastLine();
  await me.setValue(`#${line}-desc`, "Deluxe Room");
  await me.setValue(`#${line}-rate`, 1800);
  await pause(4500);
  record("phone: nothing is saved while the sheet is open", (await me.eval("document.querySelectorAll('[data-phone-sheet-panel=open]').length")) === 1 && !(await me.eval("location.search.includes('bill=')")), await me.eval("location.search"));
  await me.clickSel("[data-phone-sheet-panel=open] [data-phone-done]");
  record("phone: it saves after Done", await saved(), await state());
  await me.eval("history.back()");
  await pause(900);
  record("phone: one Back still leaves the form after it saved itself", (await me.eval("location.pathname")) !== "/bill-generator", await me.eval("location.pathname"));

  // ---- the draft is offered where a new bill is started ----
  await me.goto("/bills");
  await me.sees("Bills");
  await me.clickSel("[data-new-tab]");
  record("phone: the New list offers the unfinished draft", await me.waitFor(`[...document.querySelectorAll('#new-menu [data-continue] a')].some((a) => a.innerText.includes(${JSON.stringify(`Phone ${NAME}`)}))`, 8000));
  record("phone: with what it is and its total", await me.eval("document.querySelector('#new-menu [data-continue] a').innerText.includes('Quotation draft') && document.querySelector('#new-menu [data-continue] a').innerText.includes('1,890')"), await me.eval("document.querySelector('#new-menu [data-continue] a')?.innerText.replace(/\s+/g, ' ')"));
  record("phone: a new bill is still in the list under it", (await me.eval("document.querySelectorAll('#new-menu a').length")) >= 6);
  await me.shot("autosave-continue", false);
  await me.eval("document.querySelector('#new-menu [data-continue] a').click()");
  record("phone: tapping it opens that draft", (await me.waitFor("location.pathname === '/bill-generator' && location.search.includes('bill=')")) && (await me.waitFor(`document.getElementById('client')?.value === ${JSON.stringify(`Phone ${NAME}`)}`)));
  await me.eval("history.back()");
  record("phone: one Back returns to where the list was opened", await me.waitFor("location.pathname === '/bills'", 8000));
  await me.shot("autosave-end", false);
} catch (error) {
  failed++;
  console.log(`FAIL  stopped: ${error.message}`);
  await me.shot("autosave-where-it-stopped", false).catch(() => {});
} finally {
  console.log(`\nautosave : ${passed} passed, ${failed} failed`);
  await me.stop?.();
  process.exit(failed ? 1 : 0);
}

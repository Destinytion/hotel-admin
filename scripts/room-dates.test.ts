// Run with node --import tsx scripts/room-dates.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { daysShown, splitDescription, type DocLine } from "../src/lib/bill-document";
import { roomCheckOut, roomDateBounds, roomDateProblem, roomDates, usesCustomDates } from "../src/lib/room-dates";

const period = { checkIn: "2026-12-12", checkOut: "2026-12-25" };
const full = roomDates(period.checkIn, period.checkOut);
const custom = roomDates("2026-12-18", "2026-12-21");

test("the booking bounds permit independent room stays with gaps", () => {
  assert.equal(full.nights, 13);
  assert.equal(roomDateProblem(period, full), null);
  for (const room of [roomDates(period.checkIn, "2026-12-15"), custom]) {
    assert.equal(roomDateProblem(period, room), null);
    assert.equal(room.nights, 3);
  }
  assert.deepEqual(roomDateBounds(period, custom.checkIn), {
    first: period.checkIn, last: "2026-12-24", earliestEnd: "2026-12-19", latestEnd: period.checkOut,
  });
  assert.equal(roomDateProblem(period, roomDates("2026-12-11", period.checkOut))?.field, "in");
  assert.equal(roomDateProblem(period, roomDates(period.checkIn, "2026-12-26"))?.field, "out");
  assert.equal(roomDateProblem(period, roomDates(period.checkOut, "2026-12-26"))?.field, "in");
});

test("incomplete or reversed selections keep the other date without assuming a night", () => {
  for (const end of ["", "2026-12-18", "2026-12-17"]) {
    const line = roomDates(custom.checkIn, end);
    assert.equal(line.nights, 0);
    assert.equal(roomCheckOut(line), end);
    assert.equal(roomDateProblem(period, line)?.field, "out");
    const preview: DocLine = { ...line, key: 1, kind: "room", description: "Deluxe", quantity: 1, rate: 1000, amount: 0 };
    assert.equal(daysShown(preview), "-");
    assert.equal(splitDescription(preview).stay, "");
  }
  const cleared = roomDates("", "2026-12-21");
  assert.equal(roomDateProblem(period, cleared)?.field, "in");
  assert.deepEqual(roomDates(custom.checkIn, roomCheckOut(cleared)), custom);
  for (const field of ["checkIn", "checkOut"]) {
    assert.match(roomDateProblem({ ...period, [field]: "" }, custom)!.message, /main booking dates/);
  }
});

test("saved stays, including out-of-period legacy dates, reopen without changing their dates", () => {
  assert.equal(usesCustomDates(period, full), false);
  assert.equal(usesCustomDates(period, { ...full, customDates: true }), true);
  assert.equal(usesCustomDates(period, custom), true);
  const saved = { checkIn: "2026-12-25", nights: 19 };
  assert.equal(roomCheckOut(saved), "2027-01-13");
  assert.ok(roomDateProblem(period, saved));
  assert.equal(roomDateProblem({ ...period, checkOut: "2027-01-13" }, saved), null);
  assert.equal(roomDateProblem({ ...period, checkOut: "2027-01-10" }, saved)?.field, "out");
  assert.equal(roomCheckOut(saved), "2027-01-13");
});

test("the 365-night limit applies per room and invalid calendar dates are rejected", () => {
  const long = { ...period, checkOut: "2028-01-01" };
  assert.equal(roomDateBounds(long, long.checkIn)?.latestEnd, "2027-12-12");
  assert.equal(roomDateProblem(long, { checkIn: long.checkIn, nights: 365 }), null);
  for (const nights of [366, 0, -1, NaN, Infinity, 1.5]) {
    assert.ok(roomDateProblem(long, { checkIn: long.checkIn, nights }));
  }
  assert.ok(roomDateProblem(long, { checkIn: "2027-02-29", nights: 2 }));
  assert.equal(roomDates("2028-02-28", "2028-03-01").nights, 2);
});

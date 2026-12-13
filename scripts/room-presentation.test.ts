// Run with node --import tsx scripts/room-presentation.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { detailRows, emptyDetails, splitDescription, stayFromLines, type BillDoc, type DocLine } from "../src/lib/bill-document";

const double: DocLine = {
  key: 1, kind: "room", description: "Deluxe\nDouble", checkIn: "2026-12-12", nights: 19, quantity: 4, rate: 1000, amount: 76000,
};
const triple: DocLine = { ...double, key: 2, description: "Deluxe\nTriple", checkIn: "2026-12-25", quantity: 3, amount: 57000 };
const food: DocLine = { ...double, key: 3, kind: "other", description: "Food\nDinner" };
const transport: DocLine = { ...food, key: 4, description: "Airport transfer" };

test("each room prints its own dates, even across a year boundary", () => {
  assert.deepEqual(splitDescription(double), { name: "Deluxe", details: "Double", stay: "12 Dec 2026 to 31 Dec 2026" });
  assert.deepEqual(splitDescription(triple), { name: "Deluxe", details: "Triple", stay: "25 Dec 2026 to 13 Jan 2027" });
  assert.equal(splitDescription({ ...triple, nights: 7 }).stay, "25 Dec 2026 to 01 Jan 2027");
  for (const item of [food, transport]) assert.equal(splitDescription(item).stay, "");
});

test("incomplete drafts omit unusable ranges", () => {
  for (const checkIn of ["", "2026-12", "2026-02-30", "2026-13-01"]) {
    assert.equal(splitDescription({ ...double, checkIn }).stay, "");
  }
  for (const nights of [0, -1, 1.5, NaN, Infinity]) assert.equal(splitDescription({ ...double, nights }).stay, "");
});

test("adding, editing and removing rooms changes only the room quantity total", () => {
  const lines = [food, transport];
  assert.deepEqual(stayFromLines(lines), { rooms: "", extras: "Food, Airport transfer" });
  lines.push(double);
  assert.equal(stayFromLines(lines).rooms, "4");
  lines.push(triple);
  assert.equal(stayFromLines(lines).rooms, "7");
  lines[3] = { ...triple, quantity: 2, nights: 1 };
  assert.equal(stayFromLines(lines).rooms, "6");
  lines.splice(2, 1);
  assert.equal(stayFromLines(lines).rooms, "2");
  for (const quantity of [0, -1, 0.5, NaN]) assert.equal(stayFromLines([{ ...double, quantity }]).rooms, "");
});

test("booking details use the structured count and preserve legacy text when no count exists", () => {
  const details = { ...emptyDetails(), checkIn: double.checkIn, checkOut: "2026-12-31", members: "17" };
  const rows = (lines: DocLine[], fields = details) =>
    Object.fromEntries(detailRows({ layout: "quotation", details: fields, lines } as BillDoc));
  assert.deepEqual(rows([double, triple]), {
    "Check-in": "12 Dec 2026", "Check-out": "31 Dec 2026", "Total nights": "19", Members: "17", Rooms: "7",
  });
  assert.equal(rows([food]).Rooms, undefined);
  const legacy = { ...details, rooms: "Two suites", occupancy: "Family", mealPlan: "Breakfast" };
  assert.equal(rows([], legacy).Rooms, "Two suites");
  assert.equal(rows([food], legacy)["Food facility"], "Breakfast");
  assert.equal(rows([double, triple], legacy).Rooms, "7");
  assert.equal(rows([double], legacy)["Occupancy type"], "Family");
});

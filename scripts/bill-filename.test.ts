// Run with node --import tsx scripts/bill-filename.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { billDisposition, billFileName, type BillFileInfo } from "../src/lib/bill-filename";

const quote: BillFileInfo = { layout: "quotation", number: "DHE/Q/26-27/9000", details: { bookingRef: "Team SparkX" } };

for (const ext of ["pdf", "docx"] as const) {
  test(`saved numbers and confirmation versions in ${ext}`, () => {
    for (const prefix of ["DHE", "ANT"]) {
      const doc = { ...quote, number: `${prefix}/Q/26-27/9000` };
      assert.equal(billFileName(doc, ext), `Team SparkX - Quotation ${prefix}-Q-26-27-9000.${ext}`);
      for (const confirmationNo of [1, 2]) {
        assert.equal(billFileName({ ...doc, confirmationNo }, ext), `Team SparkX - Confirmation ${prefix}-C-26-27-9000 (${confirmationNo}).${ext}`);
      }
      for (const [layout, label, ref] of [["gst", "GST Invoice", ""], ["non-gst", "Non-GST Invoice", "N/"], ["proforma", "Proforma Invoice", "P/"]] as const) {
        const invoice = { ...doc, layout, number: `${prefix}/${ref}26-27/9001` };
        assert.equal(billFileName(invoice, ext), `Team SparkX - ${label} ${invoice.number.replaceAll("/", "-")}.${ext}`);
      }
    }
  });
}

test("historical bills, blank teams and unnumbered drafts", () => {
  const doc = { ...quote, details: { bookingRef: "   " } };
  assert.equal(billFileName(doc, "pdf"), "Quotation DHE-Q-26-27-9000.pdf");
  assert.equal(billFileName({ ...doc, number: null }, "docx"), "Quotation draft.docx");
  assert.equal(billFileName({ ...doc, number: "QRS/2020/12", confirmationNo: 2 }, "pdf"), "Confirmation QRS-2020-12 (2).pdf");
});

test("safe filenames and Unicode headers preserve team text", () => {
  const details = { bookingRef: "  ऋतु  O'Brien (A&B) /\\:*?\"<>|\r\n🌟  " };
  const name = billFileName({ ...quote, details }, "pdf");
  assert.equal(name, "ऋतु  O'Brien (A&B) -🌟 - Quotation DHE-Q-26-27-9000.pdf");
  for (const inline of [true, false]) {
    const header = billDisposition(name, inline);
    assert.ok(header.startsWith(inline ? "inline;" : "attachment;"));
    assert.match(header, /filename="[ -~]+"; filename\*=UTF-8''[A-Za-z0-9%._-]+$/);
    assert.equal(decodeURIComponent(header.split("UTF-8''")[1]), name);
  }
  const long = billFileName({ ...quote, confirmationNo: 2, details: { bookingRef: "🌟".repeat(100) } }, "docx");
  assert.ok(Buffer.byteLength(long) <= 255);
  assert.ok(long.endsWith(" - Confirmation DHE-C-26-27-9000 (2).docx"));
});

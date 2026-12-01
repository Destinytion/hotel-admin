// Writes a sample receipt for the 1st instalment of a booking, with its
// payment plan, as PDF. Uses the logo and stamp in seed/.
//
//   esbuild scripts/samples/receipt.tsx --bundle --platform=node --format=esm --packages=external --jsx=automatic \
//     --tsconfig=scripts/samples/tsconfig.json --outfile=scripts/samples/.receipt.mjs && node scripts/samples/.receipt.mjs <out folder>

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { planStatus } from "@/lib/bill-document";
import { renderReceiptPdf } from "@/server/receipt-pdf";

const out = process.argv[2] ?? ".";
const picture = (file: string) => ({ data: readFileSync(path.join("seed", file)), mime: "image/png" });

const schedule = [
  { label: "1st Installment", amount: 7000, due: "For the confirmation of your booking", dueOn: "" },
  { label: "2nd Installment", amount: 62920, due: "", dueOn: "2026-12-03" },
  { label: "3rd Installment", amount: 130000, due: "At the time of check-in", dueOn: "" },
];

void (async () => {
  const pdf = await renderReceiptPdf(
    {
      number: "DHE/R/26-27/0001",
      kind: "payment",
      paidOn: "2026-11-25",
      amount: 7000,
      mode: "UPI",
      reference: "UTR 4521 8890",
      notes: "1st Installment",
      cancelledOn: null,
      recordedBy: "Sumit",
      snapshot: {
        company: { name: "Destinytion Hospitality & Events", initials: "DHE", color: "#3f4a5a", address: "Indore, Madhya Pradesh 452009", registration: "", bankDetails: "", terms: "" },
        client: { name: "Team Meckartans", address: "", registration: "" },
      },
      contact: { email: "destinytionhospitalityandevent@gmail.com", phone: "" },
      teamName: "",
      uses: [],
      plan: planStatus(schedule, 7000, "2026-11-25"),
      bill: { title: "Quotation", number: "DHE/Q/26-27/0001", date: "2026-11-20", total: 199920, receivedToDate: 7000 },
    },
    { logo: picture("destinytion-logo.png"), stamp: picture("destinytion-stamp.png") },
  );
  writeFileSync(path.join(out, "sample-receipt.pdf"), pdf);
  console.log(`Wrote sample-receipt.pdf to ${out}`);
})();

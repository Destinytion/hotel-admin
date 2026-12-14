import { billFileName } from "@/lib/bill-filename";
import { Zip, ZipPassThrough } from "fflate";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { isUuid } from "@/lib/result";
import { auth } from "@/lib/auth";
import { loadBillDoc } from "@/server/bill-doc";
import { renderBillPdf } from "@/server/bill-pdf";
import { companyPictures, type CompanyPictures } from "@/server/doc-assets";
import { bookingConfirmed } from "@/server/availability";

/*
  Every bill of one month as PDFs in one ZIP, for the accountant:
  /api/bills/month?month=2026-11. Issued and cancelled documents of every
  format, in a folder per format (GST Bill, Non-GST Bill, Proforma Invoice,
  Quotation); drafts have no number and are left out. &status=final or
  &status=cancelled keeps only those, &status=confirmed only the bookings
  with a confirmation (money received on a quotation or proforma); &company=<id> keeps one company's, &type=gst|non-gst|quotation|proforma one format's.
  Signed-in people only.

  The ZIP is streamed out as each PDF is made: the host refuses a reply over
  4.5 MB unless it is streamed, and one PDF at a time keeps memory low.
*/

// Each PDF takes about half a second to make; a busy month needs time.
export const maxDuration = 300;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Sign in to download bills.", { status: 401 });

  const url = new URL(request.url);
  const month = url.searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response("Pick a month.", { status: 400 });
  const status = url.searchParams.get("status");
  const statuses = status === "final" || status === "confirmed" ? ["final"] : status === "cancelled" ? ["cancelled"] : ["final", "cancelled"];
  const first = `${month}-01`;
  const company = url.searchParams.get("company");
  if (company && !isUuid(company)) return new Response("No such company.", { status: 400 });
  const type = url.searchParams.get("type");
  if (type && !["gst", "non-gst", "quotation", "proforma"].includes(type)) return new Response("No such type.", { status: 400 });

  const rows = await db.execute<{ id: string; format: string; company: string }>(sql`
    select b.id, f.name as format, co.name as company
    from bills b
    join formats f on f.id = b.format_id
    join companies co on co.id = b.company_id
    where b.bill_date >= ${first}::date
      and b.bill_date < (${first}::date + interval '1 month')
      and b.status in (${sql.join(statuses.map((s) => sql`${s}`), sql`, `)})
      ${company ? sql`and b.company_id = ${company}` : sql``}
      ${type ? sql`and f.layout = ${type}` : sql``}
      ${status === "confirmed"
        ? sql`and not b.is_sale
          and ${bookingConfirmed(sql.raw("b"))}`
        : sql``}
    order by f.name, b.bill_date, b.number
  `);
  if (!rows.rows.length) return new Response("No bills in this month.", { status: 404 });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const zip = new Zip((error, chunk, final) => {
        if (error) return controller.error(error);
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      const pictures = new Map<string, CompanyPictures>();
      const used = new Set<string>();
      try {
        for (const row of rows.rows) {
          const loaded = await loadBillDoc(db, row.id);
          if (!loaded) continue;
          if (!pictures.has(loaded.companyId)) pictures.set(loaded.companyId, await companyPictures(db, loaded.companyId));
          const pdf = await renderBillPdf(loaded.doc, pictures.get(loaded.companyId)!);
          const folder = row.format.replace(/[\\/:*?"<>|]+/g, "-");
          const original = `${folder}/${billFileName(loaded.doc, "pdf")}`;
          let name = original;
          // Two companies can issue the same number; keep both files.
          for (let n = 2; used.has(name); n++) name = original.replace(/\.pdf$/, ` (${n}).pdf`);
          used.add(name);
          // PDFs are already compressed, so they are stored as they are.
          const file = new ZipPassThrough(name);
          zip.add(file);
          file.push(new Uint8Array(pdf), true);
        }
        zip.end();
      } catch (error) {
        controller.error(error);
      }
    },
  });

  const [year, mm] = month.split("-");
  // One company's ZIP carries its name: "Bills December 2026 - AN Tours.zip".
  const who = company ? ` - ${rows.rows[0].company.replace(/[\\/:*?"<>|]+/g, "-")}` : "";
  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="Bills ${MONTHS[Number(mm) - 1]} ${year}${who}.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}

import { billDisposition, billFileName } from "@/lib/bill-filename";
import { db } from "@/db";
import { auth } from "@/lib/auth";
import { isUuid } from "@/lib/result";
import { renderBillDocx } from "@/server/bill-docx";
import { loadBillDoc } from "@/server/bill-doc";
import { renderBillPdf } from "@/server/bill-pdf";
import { companyPictures } from "@/server/doc-assets";

/*
  A bill as a file, made fresh from the database each time: ?as=pdf (the
  default) or ?as=docx for Word. Add &inline=1 to open a PDF in the browser
  instead of downloading it. On a quotation paid on, &payment=<id> gives the
  booking confirmation for that payment (Confirmation 1, 2...); without it,
  the latest. Signed-in people only.
*/
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Sign in to see bills.", { status: 401 });
  const { id } = await params;
  if (!isUuid(id)) return new Response("No such bill.", { status: 404 });

  const url = new URL(request.url);
  const payment = url.searchParams.get("payment") ?? "";
  if (payment && !isUuid(payment)) return new Response("No such payment on this bill.", { status: 404 });
  const loaded = await loadBillDoc(db, id, payment ? { payment } : {});
  if (!loaded) return new Response(payment ? "No such payment on this bill." : "No such bill.", { status: 404 });
  const pictures = await companyPictures(db, loaded.companyId);
  const word = url.searchParams.get("as") === "docx";
  const inline = !word && url.searchParams.get("inline") === "1";

  const body = word ? await renderBillDocx(loaded.doc, pictures) : await renderBillPdf(loaded.doc, pictures);
  const name = billFileName(loaded.doc, word ? "docx" : "pdf");
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": word ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf",
      "Content-Disposition": billDisposition(name, inline),
      "Cache-Control": "private, no-store",
    },
  });
}

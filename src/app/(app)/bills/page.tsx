import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireUser } from "@/lib/session";
import { todayISO } from "@/lib/format";
import { bookingConfirmed, bookingReceived, superseded } from "@/server/availability";
import { BillsClient, type BillRow } from "./bills-client";

export const metadata = { title: "Bills | Hotel Admin" };

async function BillsContent() {
  await requireUser();
  const result = await db.execute<{
    id: string;
    number: string | null;
    status: BillRow["status"];
    is_sale: boolean;
    revised: boolean;
    converted: boolean;
    confirmed: boolean;
    bill_date: string;
    total: number;
    paid: number;
    received: number;
    title: string;
    layout: string;
    client_id: string;
    client: string;
    company_id: string;
    team: string;
    event: string;
    company: string;
    initials: string;
    color: string;
    made_by: string;
  }>(sql`
    select
      b.id, b.number, b.status, b.is_sale, (b.data ? 'revisedBy') as revised,
      -- A newer document took its place (its proforma or bill); the booking is counted there.
      ${superseded(sql.raw("b"))} as converted,
      ${bookingConfirmed(sql.raw("b"))} as confirmed,
      b.bill_date::text as bill_date,
      b.total::float8 as total,
      coalesce((select sum(r.amount) from bill_receipts r where r.bill_id = b.id), 0)::float8 as paid,
      -- Money taken on a quotation or proforma's booking (on it, or on what it was made from), before there is an invoice.
      ${bookingReceived(sql.raw("b"))}::float8 as received,
      f.title, f.layout, c.id as client_id, c.name as client, co.id as company_id, co.name as company, co.initials, co.color,
      -- The team (one client, say a college, can send several) and the event, to search and group by.
      btrim(coalesce(b.data->'details'->>'bookingRef', '')) as team,
      btrim(coalesce(b.data->'details'->>'eventName', '')) as event,
      coalesce(u.name, '') as made_by
    from bills b
    left join users u on u.id = b.created_by
    join formats f on f.id = b.format_id
    join clients c on c.id = b.client_id
    join companies co on co.id = b.company_id
    order by b.bill_date desc, b.created_at desc
    limit 500
  `);

  const rows: BillRow[] = result.rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    isSale: r.is_sale,
    revised: r.revised,
    converted: r.converted,
    confirmed: r.confirmed,
    billDate: r.bill_date,
    total: r.total,
    paid: r.paid,
    received: r.received,
    title: r.title,
    layout: r.layout,
    clientId: r.client_id,
    client: r.client,
    team: r.team,
    event: r.event,
    companyId: r.company_id,
    company: r.company,
    initials: r.initials,
    color: r.color,
    madeBy: r.made_by,
  }));

  return <BillsClient rows={rows} today={todayISO()} />;
}

export default function BillsPage() {
  return (
    <BillsContent />
  );
}

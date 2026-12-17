import Link from "@/components/link";
import { redirect } from "next/navigation";
import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { addDays, todayISO } from "@/lib/format";
import { isUuid } from "@/lib/result";
import { roomDateProblem } from "@/lib/room-dates";
import { inventoryInBills } from "@/lib/features";
import { EmptyState, PageHeader } from "@/components/ui";
import { userName } from "@/server/activity";
import { nights, summariseStay, type StayAvailability } from "@/server/availability";
import { pictureUrls } from "@/server/bill-doc";
import { ownHolds } from "@/server/bookings";
import { asLayout, readDetails, readSchedule } from "@/lib/bill-document";
import { GeneratorClient, type Draft, type Options } from "./generator-client";

export const metadata = { title: "New bill | Hotel Admin" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const DESCRIPTION = "";

async function GeneratorContent({ searchParams }: { searchParams: SearchParams }) {
  const me = await requireUser();
  const params = await searchParams;

  // Rooms are typed by hand on bills for now; with the switch on, rooms from Inventory are offered too.
  const fromInventory = inventoryInBills();
  const [companies, formats, clients, allRooms, services, teamRows] = await Promise.all([
    // The first company added (the main one) comes first, so a new bill starts with it.
    db.select().from(schema.companies).where(eq(schema.companies.active, true)).orderBy(asc(schema.companies.createdAt), asc(schema.companies.name)),
    db
      .select()
      .from(schema.formats)
      .where(eq(schema.formats.active, true))
      .orderBy(asc(schema.formats.createdAt), asc(schema.formats.name)),
    db.execute<{
      id: string;
      name: string;
      address: string;
      registration: string;
      contact: string;
      phone: string;
    }>(sql`
      select c.id, c.name, c.address, c.registration,
        coalesce(pc.name, '') as contact, coalesce(pc.phone, '') as phone
      from clients c
      left join lateral (
        select cc.name, cc.phone from client_contacts cc
        where cc.client_id = c.id order by cc.is_primary desc, cc.created_at limit 1
      ) pc on true
      order by lower(c.name)
    `),
    db
      .select({
        id: schema.roomTypes.id,
        name: schema.roomTypes.name,
        hotel: schema.hotels.name,
        city: schema.hotels.city,
      })
      .from(schema.roomTypes)
      .innerJoin(schema.hotels, eq(schema.hotels.id, schema.roomTypes.hotelId))
      .orderBy(asc(schema.hotels.name), asc(schema.roomTypes.name)),
    db.select().from(schema.services).orderBy(asc(sql`lower(${schema.services.name})`)),
    // The team names each client already has, so the same team is picked, not typed again another way.
    db.execute<{ client_id: string; team: string }>(sql`
      select b.client_id, btrim(b.data->'details'->>'bookingRef') as team, max(b.created_at) as latest
      from bills b
      where btrim(coalesce(b.data->'details'->>'bookingRef', '')) <> ''
      group by 1, 2
      order by latest desc
      limit 2000
    `),
  ]);
  const teams: Record<string, string[]> = {};
  for (const row of teamRows.rows) (teams[row.client_id] ??= []).push(row.team);

  if (companies.length === 0) {
    return (
      <>
        <PageHeader title="New bill" description={DESCRIPTION} />
        <EmptyState
          title="Add a company first"
          action={
            <Link
              href="/settings"
              className="inline-flex h-11 items-center rounded-md bg-ink px-3 text-body font-medium text-on-ink transition-colors duration-150 hover:bg-ink-hover md:h-9"
            >
              Open Settings
            </Link>
          }
        >
          A bill is issued from one of your companies. Add at least one in Settings, then come back.
        </EmptyState>
      </>
    );
  }

  const pictures = await Promise.all(companies.map((c) => pictureUrls(db, c.id)));
  const options: Options = {
    companies: companies.map((c, i) => ({
      id: c.id,
      name: c.name,
      initials: c.initials,
      color: c.color,
      docStyle: c.docStyle,
      address: c.address,
      registration: c.registration,
      email: c.email,
      phone: c.phone,
      bankDetails: c.bankDetails,
      terms: c.terms,
      ...pictures[i],
      formats: formats
        .filter((f) => f.companyId === c.id)
        .map((f) => ({
          id: f.id,
          name: f.name,
          title: f.title,
          hasTaxLine: f.hasTaxLine,
          countsAsSale: f.countsAsSale,
          layout: asLayout(f.layout),
        })),
    })),
    clients: clients.rows,
    teams,
    rooms: (fromInventory ? allRooms : []).map((r) => ({
      id: r.id,
      label: [r.name, r.hotel, r.city].filter(Boolean).join(", "),
      room: r.name,
      hotel: r.hotel,
      city: r.city,
    })),
    services: services.map((s) => ({ id: s.id, name: s.name, details: s.details, rate: Number(s.rate) })),
    // A new quotation is signed by whoever makes it, until changed.
    myName: me.name,
  };

  // Continue a saved draft when the address carries ?bill=...
  let draft: Draft | null = null;
  const billId = typeof params.bill === "string" && isUuid(params.bill) ? params.bill : null;
  if (billId) {
    const [bill] = await db.select().from(schema.bills).where(eq(schema.bills.id, billId));
    if (bill && bill.status !== "draft") redirect(`/bills/${bill.id}`);
    if (!bill) {
      // Someone deleted this draft, possibly while it was open here.
      const [gone] = await db
        .select({ userId: schema.auditLog.userId })
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.entity, "bill"),
            eq(schema.auditLog.entityId, billId),
            eq(schema.auditLog.action, "deleted"),
          ),
        )
        .limit(1);
      return (
        <>
          <PageHeader title="New bill" description={DESCRIPTION} />
          <EmptyState
            title="This draft no longer exists"
            action={
              <Link
                href="/bill-generator"
                className="inline-flex h-11 items-center rounded-md bg-ink px-3 text-body font-medium text-on-ink transition-colors duration-150 hover:bg-ink-hover md:h-9"
              >
                Start a new bill
              </Link>
            }
          >
            {gone ? `${await userName(db, gone.userId)} deleted it.` : "It was deleted."}
          </EmptyState>
        </>
      );
    }
    if (bill) {
      const lines = await db
        .select()
        .from(schema.billLines)
        .where(eq(schema.billLines.billId, bill.id))
        .orderBy(asc(schema.billLines.position));
      const data = bill.data as { taxPercent?: number; notes?: string; discount?: number; discountPercent?: number | null; showGstin?: boolean; customRoomPositions?: number[]; transportOnly?: boolean };
      const details = readDetails(bill.data);
      const availability: Record<number, StayAvailability> = {};
      // The booking this was made from holds these same rooms: they are not counted against it.
      const own = await ownHolds(db, bill.id);
      // The bill this one replaces, to say so before finalising.
      const replacesId = (bill.data as { replaces?: string } | null)?.replaces;
      const [replacing] =
        replacesId && isUuid(replacesId)
          ? await db
              .select({ number: schema.bills.number })
              .from(schema.bills)
              .where(and(eq(schema.bills.id, replacesId), eq(schema.bills.status, "final")))
          : [];
      await Promise.all(
        lines.map(async (l, i) => {
          if (fromInventory && l.kind === "room" && l.roomTypeId && l.checkIn && l.nights &&
              !roomDateProblem(details, { checkIn: l.checkIn, nights: l.nights })) {
            availability[i + 1] = summariseStay(
              await nights(db, l.checkIn, addDays(l.checkIn, l.nights - 1), l.roomTypeId, own),
            );
          }
        }),
      );
      draft = {
        id: bill.id,
        version: bill.version,
        changedBy: await userName(db, bill.updatedBy),
        companyId: bill.companyId,
        formatId: bill.formatId,
        // As typed on the draft; drafts saved before typing existed use the client's details.
        billTo: (() => {
          const typed = (bill.data as { billTo?: Draft["billTo"] }).billTo;
          if (typed?.name) return typed;
          const c = options.clients.find((x) => x.id === bill.clientId);
          return { name: c?.name ?? "", address: c?.address ?? "", registration: c?.registration ?? "", contact: c?.contact ?? "", phone: c?.phone ?? "" };
        })(),
        billDate: bill.billDate,
        taxPercent: Number(data.taxPercent ?? 0),
        // A percentage discount reopens as a percentage.
        discount: data.discountPercent ? Number(data.discountPercent) : Number(data.discount ?? 0),
        // A rupee discount reopens in rupees; anything else in %, the usual way.
        discountMode: !data.discountPercent && Number(data.discount ?? 0) > 0 ? "amount" : "percent",
        showGstin: Boolean(data.showGstin),
        notes: data.notes ?? "",
        details,
        schedule: readSchedule(bill.data),
        transportOnly: Boolean(data.transportOnly),
        replacesNumber: replacing?.number ?? null,
        lines: lines.map((l, i) => {
          // A room's first line names it; the lines after are its sharing and meals.
          const [name, ...rest] = l.description.split("\n");
          return {
            id: i + 1,
            kind: l.kind,
            // A room line with no room type was typed by hand, not picked from stock.
            // With inventory off on bills, a room once picked from stock opens as typed, with its name.
            manual: l.kind === "room" && (!l.roomTypeId || !fromInventory),
            roomTypeId: fromInventory ? (l.roomTypeId ?? "") : "",
            // A vehicle's first line is the vehicle; the next is its trip.
            description: l.kind === "other" ? l.description : l.kind === "transport" ? name : l.roomTypeId && fromInventory ? "" : name,
            extra: l.kind === "other" ? "" : rest.join(" ").trim(),
            checkIn: l.checkIn ?? "",
            nights: l.nights ?? (l.kind === "room" ? 0 : 1),
            customDates: data.customRoomPositions?.includes(l.position) || undefined,
            quantity: Number(l.quantity),
            rate: Number(l.rate),
            discountedRate: l.discountedRate ? Number(l.discountedRate) : 0,
          };
        }),
        availability,
      };
    }
  }

  const clientId =
    typeof params.client === "string" && options.clients.some((c) => c.id === params.client)
      ? params.client
      : "";

  // ?format=quotation (Home's "New quotation") starts a new one in that format.
  const initialLayout = !draft && typeof params.format === "string" ? asLayout(params.format) : null;
  // ?company= (the company pill in the phone's New list) starts it for that company.
  const initialCompanyId =
    !draft && typeof params.company === "string" && options.companies.some((c) => c.id === params.company) ? params.company : "";

  // ?team= (a client's Teams list) starts it for that team.
  const initialTeam = !draft && typeof params.team === "string" ? params.team.trim().slice(0, 200) : "";

  return (
    <GeneratorClient
      options={options}
      draft={draft}
      today={todayISO()}
      initialLayout={initialLayout}
      initialCompanyId={initialCompanyId}
      initialClientId={clientId}
      initialTeam={initialTeam}
      description={DESCRIPTION}
    />
  );
}

export default function BillGeneratorPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <GeneratorContent searchParams={searchParams} />
  );
}

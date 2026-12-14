import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { addDays, fmtDate } from "@/lib/format";
import { UserError } from "@/lib/result";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Executor = typeof db | Tx;

export type Night = {
  roomTypeId: string;
  night: string;
  /** Rooms held that night across all blocks. */
  held: number;
  /** Rooms on finalised bills that night. */
  sold: number;
  stopped: boolean;
  price: number | null;
};

/*
  Which documents take their rooms out of inventory. `b` is the alias of a
  bills row in the query this is put into.

  - An issued bill (a sale), until it is cancelled.
  - A confirmed booking: an issued quotation or proforma once money has been
    received on it (or on the quotation it was made from). The rooms are
    promised from the first payment, so they cannot be sold to someone else.
    When the next document is made from it (a proforma, then the invoice),
    that one holds the rooms instead, so they are never counted twice.

  Declining the booking, or cancelling its payments, frees the rooms.
*/
export const holdsRooms = (b: SQL) => sql`(
  ${b}.status = 'final' and (
    ${b}.is_sale
    or (
      not exists (
        select 1 from bills nx
        where nx.source_bill_id = ${b}.id and nx.status = 'final' and nx.format_id <> ${b}.format_id
      )
      and exists (
        with recursive up(id, source_bill_id, depth) as (
          select x.id, x.source_bill_id, 1 from bills x where x.id = ${b}.id
          union all
          select px.id, px.source_bill_id, up.depth + 1 from bills px join up on px.id = up.source_bill_id where up.depth < 6
        )
        select 1 from up join payments q on q.for_bill_id = up.id and q.status = 'active'
      )
    )
  )
)`;

/*
  A booking is one chain of documents: a quotation, the version that revised
  it, the proforma made from it, then the bill. Money is taken on whichever
  document is current at the time, so what a booking has received is counted
  across the whole chain, never per document. The three below are that rule,
  for a bills row aliased `b`.
*/

/** `b` and the documents it was made from. */
const upFrom = (b: SQL) => sql`with recursive up(id, source_bill_id, depth) as (
  select x.id, x.source_bill_id, 1 from bills x where x.id = ${b}.id
  union all
  select px.id, px.source_bill_id, up.depth + 1 from bills px join up on px.id = up.source_bill_id where up.depth < 6
)`;

/** Whether money has been taken on `b`'s booking: on `b`, or on a document it was made from. */
export const bookingConfirmed = (b: SQL) => sql`exists (
  ${upFrom(b)}
  select 1 from up join payments q on q.for_bill_id = up.id and q.status = 'active'
)`;

/** What `b`'s booking has received and not yet put on a bill. */
export const bookingReceived = (b: SQL) => sql`coalesce((
  ${upFrom(b)}
  select sum(q.amount - coalesce((select sum(u.amount) from advance_uses u where u.advance_id = q.id), 0))
  from up join payments q on q.for_bill_id = up.id and q.status = 'active'
), 0)`;

/** Whether a newer document has taken `b`'s place: a revision, the proforma or the bill made from it. */
export const superseded = (b: SQL) => sql`exists (
  with recursive down(id, status, depth) as (
    select ch.id, ch.status, 1 from bills ch where ch.source_bill_id = ${b}.id
    union all
    select ch.id, ch.status, down.depth + 1 from bills ch join down on ch.source_bill_id = down.id where down.depth < 6
  )
  select 1 from down where status = 'final'
)`;

/*
  Whether payment `p` (a payments row) is still kept for its booking. Money
  taken on a quotation or proforma is that booking's: it goes on the booking's
  own bill when that is issued, and cannot pay another bill meanwhile. Once the
  booking is billed, or declined, whatever is left of it is the client's credit.
*/
export const keptForBooking = (p: SQL) => sql`(${p}.for_bill_id is not null and exists (
  with recursive down(id, status, is_sale, depth) as (
    select d.id, d.status, d.is_sale, 0 from bills d where d.id = ${p}.for_bill_id
    union all
    select ch.id, ch.status, ch.is_sale, down.depth + 1 from bills ch join down on ch.source_bill_id = down.id where down.depth < 6
  )
  select 1 from down
  having bool_or(status = 'final' and not is_sale) and not bool_or(status = 'final' and is_sale)
))`;

/** Whether an invoice has been issued from document `b`: directly, or from the proforma made from it. */
export const invoicedFrom = (b: SQL) => sql`exists (
  with recursive down(id, depth) as (
    select ch.id, 1 from bills ch where ch.source_bill_id = ${b}.id and ch.status = 'final'
    union all
    select ch.id, down.depth + 1 from bills ch join down on ch.source_bill_id = down.id
    where ch.status = 'final' and down.depth < 6
  )
  select 1 from down join bills dx on dx.id = down.id where dx.is_sale
)`;

/*
  One row per room type per night. "Sold" is counted here from the documents
  that hold rooms (see holdsRooms); it is never stored. `except` leaves some
  documents out: the booking an invoice is being made from must not count
  against that invoice.
*/
export async function nights(
  ex: Executor,
  firstNight: string,
  lastNight: string,
  roomTypeId?: string,
  except: string[] = [],
): Promise<Night[]> {
  const only = roomTypeId ? sql`where rt.id = ${roomTypeId}` : sql``;
  const notThese = except.length
    ? sql`and bl.id not in (${sql.join(
        except.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  const result = await ex.execute<{
    room_type_id: string;
    night: string;
    held: number;
    sold: number;
    stopped: boolean;
    price: number | null;
  }>(sql`
    select
      rt.id as room_type_id,
      d::date::text as night,
      coalesce(h.held, 0)::int as held,
      coalesce(s.sold, 0)::float8 as sold,
      exists (
        select 1 from stop_sales ss
        where ss.room_type_id = rt.id and d::date between ss.first_night and ss.last_night
      ) as stopped,
      h.price::float8 as price
    from room_types rt
    cross join generate_series(${firstNight}::date, ${lastNight}::date, interval '1 day') d
    left join lateral (
      select sum(b.rooms_held) as held, max(b.sell_price) as price
      from stock_blocks b
      where b.room_type_id = rt.id and d::date between b.first_night and b.last_night
    ) h on true
    left join lateral (
      select sum(l.quantity) as sold
      from bill_lines l
      join bills bl on bl.id = l.bill_id
      where l.room_type_id = rt.id
        and l.kind = 'room'
        and ${holdsRooms(sql.raw("bl"))}
        ${notThese}
        and d::date >= l.check_in
        and d::date < l.check_in + l.nights
    ) s on true
    ${only}
    order by rt.id, d
  `);
  return result.rows.map((r) => ({
    roomTypeId: r.room_type_id,
    night: r.night,
    held: r.held,
    sold: r.sold,
    stopped: r.stopped,
    price: r.price,
  }));
}

export type RoomsWanted = { roomTypeId: string | null; kind: string; checkIn: string | null; nights: number | null; quantity: number };

/**
 * Refuses when these room lines do not fit in what is left. Call inside the
 * transaction that issues the bill or records the booking's first payment:
 * each room type is locked first, so two people cannot take the same last room.
 * Only rooms from inventory are checked; typed rooms and services are not.
 */
export async function assertRoomsLeft(
  tx: Executor,
  lines: RoomsWanted[],
  labelOf: (roomTypeId: string) => string,
  except: string[] = [],
) {
  const wanted = new Map<string, Map<string, number>>();
  for (const l of lines) {
    if (l.kind !== "room" || !l.roomTypeId || !l.checkIn) continue;
    const perNight = wanted.get(l.roomTypeId) ?? new Map<string, number>();
    for (let i = 0; i < (l.nights ?? 1); i++) {
      const night = addDays(l.checkIn, i);
      perNight.set(night, (perNight.get(night) ?? 0) + l.quantity);
    }
    wanted.set(l.roomTypeId, perNight);
  }
  for (const roomTypeId of [...wanted.keys()].sort()) {
    // Without this lock, four people selling at the same instant sold 8 of 5
    // rooms in testing. scripts/multi-user-test.mjs checks it stays in place.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${roomTypeId}))`);
    const perNight = wanted.get(roomTypeId)!;
    const dates = [...perNight.keys()].sort();
    const rows = await nights(tx, dates[0], dates[dates.length - 1], roomTypeId, except);
    const label = labelOf(roomTypeId);
    for (const night of dates) {
      const row = rows.find((r) => r.night === night);
      const on = fmtDate(night);
      if (!row || row.held === 0) throw new UserError(`No rooms are held for ${label} on ${on}.`);
      if (row.stopped) throw new UserError(`${label} is on stop sale on ${on}.`);
      const left = row.held - row.sold;
      if (perNight.get(night)! > left) {
        throw new UserError(left <= 0 ? `${label} is sold out on ${on}.` : `Only ${left} left for ${label} on ${on}.`);
      }
    }
  }
}

export type StayAvailability = {
  /** Fewest rooms left across the stay. Null when no rooms are held on some night. */
  left: number | null;
  held: number;
  stopped: boolean;
  /** Selling price on the first night. */
  price: number | null;
};

export function summariseStay(rows: Night[]): StayAvailability {
  if (!rows.length || rows.some((r) => r.held === 0)) {
    return { left: null, held: 0, stopped: false, price: rows[0]?.price ?? null };
  }
  return {
    left: Math.min(...rows.map((r) => r.held - r.sold)),
    held: Math.min(...rows.map((r) => r.held)),
    stopped: rows.some((r) => r.stopped),
    price: rows[0].price,
  };
}

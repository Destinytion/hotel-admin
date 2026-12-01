"use server";

import { refresh } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { addDays, fiscalYear, fmtDate, inr, isISODate, round2 } from "@/lib/format";
import { isUuid, run, text, UserError } from "@/lib/result";
import { conflict, logActivity, userName } from "@/server/activity";
import { useDocumentPayments } from "@/server/bookings";
import { nights, summariseStay, type StayAvailability } from "@/server/availability";
import { asLayout, billTotals, emptyDetails, guessClientType, hasField, type BookingDetails, type DocClient, type ScheduleRow } from "@/lib/bill-document";

export type BillLineInput = {
  kind: "room" | "other";
  /** A room typed by hand rather than picked from your stock. */
  manual?: boolean;
  roomTypeId: string;
  description: string;
  checkIn: string;
  /** Nights for a room; days for any other item (1 when it is not per day). */
  nights: number;
  quantity: number;
  rate: number;
};

export type BillInput = {
  id?: string;
  /** The version this edit started from. Missing for a new bill. */
  version?: number;
  companyId: string;
  formatId: string;
  /** The saved client the name matched on screen, if any. */
  clientId?: string;
  /** Who the bill is to, as typed. A name not yet saved becomes a new client. */
  billTo: DocClient;
  billDate: string;
  taxPercent: number;
  /** Taken off the total, in rupees. Printed only when given. */
  discount?: number;
  /** A discount given as a percentage of the subtotal instead; `discount` is then worked out from it. */
  discountPercent?: number | null;
  notes: string;
  details?: BookingDetails;
  /** Non-GST bill: print the GSTINs anyway. */
  showGstin?: boolean;
  /** Quotation: the payment schedule. Ignored on other formats. */
  schedule?: ScheduleRow[];
  lines: BillLineInput[];
};

/** A quotation's payment schedule as typed, trimmed, with amounts checked. */
function cleanSchedule(input: ScheduleRow[] | undefined): ScheduleRow[] {
  if (!Array.isArray(input)) return [];
  if (input.length > 12) throw new UserError("A payment schedule can have up to 12 instalments.");
  return input
    .map((r, i) => {
      const amount = Number(r?.amount ?? 0);
      if (!Number.isFinite(amount) || amount < 0) throw new UserError(`Instalment ${i + 1}: the amount must be 0 or more.`);
      const dueOn = String(r?.dueOn ?? "");
      if (dueOn && !isISODate(dueOn)) throw new UserError(`Instalment ${i + 1}: pick a valid due date.`);
      return { label: text(String(r?.label ?? ""), 100), amount: round2(amount), due: text(String(r?.due ?? ""), 200), dueOn };
    })
    .filter((r) => r.label || r.due || r.dueOn || r.amount > 0);
}

/** Booking details as typed, trimmed, with dates checked. */
function cleanDetails(input: BookingDetails | undefined): BookingDetails {
  const out = emptyDetails();
  for (const key of Object.keys(out) as (keyof BookingDetails)[]) {
    out[key] = text(String(input?.[key] ?? ""), key === "hotelAddress" ? 500 : 200);
  }
  for (const key of ["checkIn", "checkOut", "payBy"] as const) {
    if (out[key] && !isISODate(out[key])) throw new UserError("Pick valid dates in the booking details.");
  }
  if (out.checkIn && out.checkOut && out.checkOut <= out.checkIn) {
    throw new UserError("The check-out date must be after the check-in date.");
  }
  return out;
}

export async function checkAvailability(roomTypeId: string, checkIn: string, stayNights: number) {
  return run(async (): Promise<StayAvailability> => {
    await requireUser();
    if (!isUuid(roomTypeId) || !isISODate(checkIn) || !Number.isInteger(stayNights) || stayNights < 1 || stayNights > 365) {
      throw new UserError("Pick a room, a check-in date and the number of nights.");
    }
    return summariseStay(await nights(db, checkIn, addDays(checkIn, stayNights - 1), roomTypeId));
  });
}

/** Saves a draft, or saves and finalises in one step. */
export async function saveBill(input: BillInput, finalise: boolean) {
  return run(async () => {
    const user = await requireUser();

    if (!isUuid(input.companyId)) throw new UserError("Pick the company to bill from.");
    if (!isUuid(input.formatId)) throw new UserError("Pick a format.");
    const billTo: DocClient = {
      name: text(String(input.billTo?.name ?? ""), 200),
      address: text(String(input.billTo?.address ?? "")),
      registration: text(String(input.billTo?.registration ?? ""), 200),
      contact: text(String(input.billTo?.contact ?? ""), 200),
      phone: text(String(input.billTo?.phone ?? ""), 40),
    };
    if (!billTo.name) throw new UserError("Type who the bill is to.");
    if (!isISODate(input.billDate)) throw new UserError("Pick the bill date.");
    if (input.id && !isUuid(input.id)) throw new UserError("That bill could not be found.");
    if (!Array.isArray(input.lines) || input.lines.length === 0) {
      throw new UserError("Add at least one item.");
    }
    if (input.lines.length > 100) throw new UserError("A bill can have up to 100 items.");

    const [[company], [format]] = await Promise.all([
      db.select().from(schema.companies).where(eq(schema.companies.id, input.companyId)),
      db
        .select()
        .from(schema.formats)
        .where(and(eq(schema.formats.id, input.formatId), eq(schema.formats.companyId, input.companyId))),
    ]);
    if (!company) throw new UserError("That company could not be found.");
    if (!format) throw new UserError("That format does not belong to this company. Pick the format again.");

    // Room names come from the database, not from what the screen sent.
    // A room typed by hand (not from your stock) has no room type at all.
    const fromStock = (l: BillLineInput) => l.kind === "room" && !l.manual;
    const roomIds = [...new Set(input.lines.filter(fromStock).map((l) => l.roomTypeId))];
    if (roomIds.some((id) => !isUuid(id))) throw new UserError("Pick a room for every room item.");
    const rooms = roomIds.length
      ? await db
          .select({
            id: schema.roomTypes.id,
            name: schema.roomTypes.name,
            hotel: schema.hotels.name,
            city: schema.hotels.city,
          })
          .from(schema.roomTypes)
          .innerJoin(schema.hotels, eq(schema.hotels.id, schema.roomTypes.hotelId))
          .where(inArray(schema.roomTypes.id, roomIds))
      : [];
    const roomLabel = new Map(rooms.map((r) => [r.id, [r.name, r.hotel, r.city].filter(Boolean).join(", ")]));

    const lines = input.lines.map((line, index) => {
      const quantity = Number(line.quantity);
      const rate = Number(line.rate);
      const where = `Item ${index + 1}`;
      if (!Number.isFinite(rate) || rate < 0) throw new UserError(`${where}: enter a rate.`);
      if (line.kind === "room") {
        // A room from inventory is named by the inventory; what was typed for it is its sharing and meals, on the next line.
        const typed = text(line.description, 500);
        const fromStock = roomLabel.get(line.roomTypeId);
        const label = line.manual ? typed : fromStock && [fromStock, typed].filter(Boolean).join("\n");
        const stayNights = Number(line.nights);
        if (!label) {
          throw new UserError(line.manual ? `${where}: type the room and hotel.` : `${where}: pick a room.`);
        }
        if (!isISODate(line.checkIn)) throw new UserError(`${where}: pick the check-in date.`);
        if (!Number.isInteger(stayNights) || stayNights < 1 || stayNights > 365) {
          throw new UserError(`${where}: nights must be a whole number, 1 or more.`);
        }
        if (!Number.isInteger(quantity) || quantity < 1) {
          throw new UserError(`${where}: rooms must be a whole number, 1 or more.`);
        }
        return {
          position: index,
          kind: "room" as const,
          // Empty for a room typed by hand: it never touches inventory.
          roomTypeId: line.manual ? null : line.roomTypeId,
          description: label,
          checkIn: line.checkIn,
          nights: stayNights,
          quantity,
          rate,
          amount: round2(stayNights * quantity * rate),
        };
      }
      const description = text(line.description, 1000);
      if (!description) throw new UserError(`${where}: describe what this item is.`);
      if (!Number.isFinite(quantity) || quantity <= 0) throw new UserError(`${where}: enter a quantity.`);
      // Days, for things charged per day such as meals or a car. 1 otherwise.
      const days = line.nights === undefined || line.nights === null ? 1 : Number(line.nights);
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        throw new UserError(`${where}: days must be a whole number, 1 or more.`);
      }
      return {
        position: index,
        kind: "other" as const,
        roomTypeId: null,
        description,
        checkIn: null,
        nights: days > 1 ? days : null,
        quantity,
        rate,
        amount: round2(quantity * days * rate),
      };
    });

    const layout = asLayout(format.layout);
    const taxPercent = format.hasTaxLine ? Number(input.taxPercent) : 0;
    if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100) {
      throw new UserError("The tax % must be between 0 and 100.");
    }
    const discountIn = Number(input.discount ?? 0);
    if (!Number.isFinite(discountIn) || discountIn < 0) throw new UserError("The discount must be an amount, 0 or more.");
    const percentIn = input.discountPercent !== null && input.discountPercent !== undefined ? Number(input.discountPercent) : null;
    if (percentIn !== null && (!Number.isFinite(percentIn) || percentIn < 0 || percentIn > 100)) {
      throw new UserError("The discount % must be between 0 and 100.");
    }
    const discountPercent = percentIn ? round2(percentIn) : null;
    const { subtotal, tax: taxTotal, discount, total } = billTotals(lines, layout, format.hasTaxLine, taxPercent, discountIn, discountPercent);
    if (total < 0) throw new UserError("The discount is more than the bill.");
    const details = cleanDetails(input.details);
    const schedule = hasField(layout, "schedule") ? cleanSchedule(input.schedule) : [];

    const saved = await db.transaction(async (tx) => {
      // The client: the saved one picked on screen, else a saved one of that
      // name, else a new client made from what was typed. One at a time, as
      // when saving a client, so two people cannot add the same name at once.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('client-save'))`);
      let client: { id: string; name: string } | undefined;
      if (input.clientId && isUuid(input.clientId)) {
        [client] = await tx
          .select({ id: schema.clients.id, name: schema.clients.name })
          .from(schema.clients)
          .where(eq(schema.clients.id, input.clientId));
        if (client && client.name.trim().toLowerCase() !== billTo.name.toLowerCase()) client = undefined;
      }
      if (!client) {
        [client] = await tx
          .select({ id: schema.clients.id, name: schema.clients.name })
          .from(schema.clients)
          .where(sql`lower(trim(${schema.clients.name})) = ${billTo.name.toLowerCase()}`)
          .limit(1);
      }
      if (!client) {
        [client] = await tx
          .insert(schema.clients)
          .values({
            name: billTo.name,
            type: guessClientType(billTo.name, billTo.registration),
            address: billTo.address,
            registration: billTo.registration,
            createdBy: user.id,
            updatedBy: user.id,
          })
          .returning({ id: schema.clients.id, name: schema.clients.name });
        if (billTo.contact || billTo.phone) {
          await tx
            .insert(schema.clientContacts)
            .values({ clientId: client.id, name: billTo.contact || billTo.name, phone: billTo.phone, isPrimary: true });
        }
        await logActivity(tx, {
          userId: user.id,
          action: "added",
          entity: "client",
          entityId: client.id,
          summary: `client ${billTo.name}, from a bill`,
        });
      }

      const header = {
        companyId: company.id,
        formatId: format.id,
        clientId: client.id,
        billDate: input.billDate,
        isSale: format.countsAsSale,
        // The bill keeps the client's details as typed for it.
        data: { taxPercent, notes: text(input.notes), discount, discountPercent, details, billTo, showGstin: Boolean(input.showGstin), schedule },
        subtotal: subtotal.toFixed(2),
        taxTotal: taxTotal.toFixed(2),
        total: total.toFixed(2),
      };

      let billId = input.id;
      let number: string | null = null;
      // The quotation or proforma this one revises, if it was started with "Revise".
      let revises: string | null = null;
      if (billId) {
        const [existing] = await tx
          .select({
            status: schema.bills.status,
            version: schema.bills.version,
            updatedBy: schema.bills.updatedBy,
            updatedAt: schema.bills.updatedAt,
            data: schema.bills.data,
          })
          .from(schema.bills)
          .where(eq(schema.bills.id, billId))
          .for("update");
        if (!existing) throw new UserError("This draft was deleted by someone else.");
        if (existing.status !== "draft") {
          throw new UserError(
            `${await userName(tx, existing.updatedBy)} already finalised this bill. It can no longer be edited.`,
          );
        }
        // Only saves if nobody else has saved since this draft was opened.
        if (existing.version !== Number(input.version)) throw await conflict(tx, "draft", existing);
        const was = (existing.data ?? {}) as { revises?: unknown };
        revises = typeof was.revises === "string" && isUuid(was.revises) ? was.revises : null;
        await tx
          .update(schema.bills)
          .set({
            ...header,
            data: { ...header.data, ...(revises ? { revises } : {}) },
            version: existing.version + 1,
            updatedBy: user.id,
          })
          .where(eq(schema.bills.id, billId));
        await tx.delete(schema.billLines).where(eq(schema.billLines.billId, billId));
      } else {
        const [created] = await tx
          .insert(schema.bills)
          .values({ ...header, createdBy: user.id, updatedBy: user.id })
          .returning({ id: schema.bills.id });
        billId = created.id;
      }

      await tx.insert(schema.billLines).values(
        lines.map((l) => ({
          billId: billId!,
          position: l.position,
          kind: l.kind,
          roomTypeId: l.roomTypeId,
          description: l.description,
          checkIn: l.checkIn,
          nights: l.nights,
          quantity: String(l.quantity),
          rate: l.rate.toFixed(2),
          amount: l.amount.toFixed(2),
        })),
      );

      if (finalise) {
        // 1. A sale must fit in the rooms that are left. Each room type is
        //    locked first so two people cannot sell the same last room.
        if (format.countsAsSale) {
          const wanted = new Map<string, Map<string, number>>();
          for (const l of lines) {
            // Only rooms from your stock are checked; typed rooms and services are not.
            if (l.kind !== "room" || !l.roomTypeId) continue;
            const perNight = wanted.get(l.roomTypeId) ?? new Map<string, number>();
            for (let i = 0; i < l.nights; i++) {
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
            const rows = await nights(tx, dates[0], dates[dates.length - 1], roomTypeId);
            const label = roomLabel.get(roomTypeId);
            for (const night of dates) {
              const row = rows.find((r) => r.night === night);
              const on = fmtDate(night);
              if (!row || row.held === 0) throw new UserError(`No rooms are held for ${label} on ${on}.`);
              if (row.stopped) throw new UserError(`${label} is on stop sale on ${on}.`);
              const left = row.held - row.sold;
              if (perNight.get(night)! > left) {
                throw new UserError(
                  left <= 0 ? `${label} is sold out on ${on}.` : `Only ${left} left for ${label} on ${on}.`,
                );
              }
            }
          }
        }

        // 2. The next number in this company and format's series for the year.
        const year = fiscalYear(input.billDate);
        const [series] = await tx
          .insert(schema.numberSeries)
          .values({ companyId: company.id, formatId: format.id, fiscalYear: year, nextNumber: 2 })
          .onConflictDoUpdate({
            target: [schema.numberSeries.companyId, schema.numberSeries.formatId, schema.numberSeries.fiscalYear],
            set: { nextNumber: sql`${schema.numberSeries.nextNumber} + 1` },
          })
          .returning({ next: schema.numberSeries.nextNumber });
        number = `${format.numberPrefix}${year}/${String(series.next - 1).padStart(4, "0")}`;

        // 3. Freeze the company's details as they are today, and the client's as typed on the bill.
        await tx
          .update(schema.bills)
          .set({
            status: "final",
            number,
            finalisedAt: new Date(),
            snapshot: {
              company: {
                name: company.name,
                initials: company.initials,
                color: company.color,
                address: company.address,
                registration: company.registration,
                bankDetails: company.bankDetails,
                terms: company.terms,
                email: company.email,
                phone: company.phone,
              },
              client: billTo,
              format: { title: format.title, hasTaxLine: format.hasTaxLine, layout },
            },
          })
          .where(eq(schema.bills.id, billId));

        // 4. An invoice made from a quotation or proforma takes over the payments received on it.
        if (format.countsAsSale) {
          const [me] = await tx.select({ sourceBillId: schema.bills.sourceBillId }).from(schema.bills).where(eq(schema.bills.id, billId));
          await useDocumentPayments(
            tx,
            { id: billId, number, total: total.toFixed(2), companyId: company.id, clientId: client.id, sourceBillId: me?.sourceBillId ?? null },
            user.id,
          );
        }

        // 5. A revision replaces the quotation or proforma it was made from: that one is marked "Revised".
        if (revises) {
          const replaced = await tx
            .update(schema.bills)
            .set({
              status: "cancelled",
              cancelledAt: new Date(),
              updatedBy: user.id,
              data: sql`${schema.bills.data} || ${JSON.stringify({ revisedBy: number })}::jsonb`,
            })
            .where(and(eq(schema.bills.id, revises), eq(schema.bills.status, "final"), eq(schema.bills.isSale, false)))
            .returning({ number: schema.bills.number });
          if (replaced.length) {
            await logActivity(tx, {
              userId: user.id,
              action: "replaced",
              entity: "bill",
              entityId: revises,
              summary: `${replaced[0].number} with the revised ${number}`,
            });
          }
        }
      }

      await logActivity(tx, {
        userId: user.id,
        action: finalise ? "finalised" : "saved a draft of",
        entity: "bill",
        entityId: billId,
        summary: `${format.title} ${number ?? ""}`.trim() + ` for ${client.name}, ${inr(total)}`,
      });
      const [row] = await tx
        .select({ version: schema.bills.version })
        .from(schema.bills)
        .where(eq(schema.bills.id, billId));
      return { id: billId, version: row.version };
    });

    refresh();
    return saved;
  });
}

export async function deleteDraft(id: string) {
  return run(async () => {
    const user = await requireUser();
    if (!isUuid(id)) throw new UserError("That draft could not be found.");
    const [client] = await db
      .select({ name: schema.clients.name })
      .from(schema.bills)
      .innerJoin(schema.clients, eq(schema.clients.id, schema.bills.clientId))
      .where(eq(schema.bills.id, id));
    const gone = await db
      .delete(schema.bills)
      .where(and(eq(schema.bills.id, id), eq(schema.bills.status, "draft")))
      .returning({ id: schema.bills.id });
    if (!gone.length) throw new UserError("Only drafts can be deleted. Cancel a finalised bill instead.");
    await logActivity(db, {
      userId: user.id,
      action: "deleted",
      entity: "bill",
      entityId: id,
      summary: `a draft for ${client?.name ?? "a client"}`,
    });
    refresh();
    return null;
  });
}

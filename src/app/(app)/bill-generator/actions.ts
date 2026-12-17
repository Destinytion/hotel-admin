"use server";

import { MAX_ROOM_NIGHTS, roomDateProblem, validStayDate } from "@/lib/room-dates";
import { refresh } from "next/cache";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/session";
import { addDays, fiscalYear, inr, isISODate, round2, todayISO } from "@/lib/format";
import { isUuid, run, text, UserError } from "@/lib/result";
import { conflict, logActivity, userName } from "@/server/activity";
import { madeFrom, ownHolds, useDocumentPayments } from "@/server/bookings";
import { assertRoomsLeft, nights, summariseStay, type StayAvailability } from "@/server/availability";
import { advanceLeft, billOutstanding } from "@/server/receipts";
import { cleanSchedule } from "@/server/schedule";
import {
  GSTIN_HELP,
  PHONE_HELP,
  asLayout,
  billTotals,
  cleanMembers,
  cleanRegistration,
  emptyDetails,
  gstinOptional,
  guessClientType,
  hasField,
  readSchedule,
  validPhone,
  type BookingDetails,
  type DocClient,
  type ScheduleRow,
} from "@/lib/bill-document";

export type BillLineInput = {
  /** "transport": a vehicle for the trip; its description is the vehicle, then the trip on the next line. */
  kind: "room" | "other" | "transport";
  /** A room typed by hand rather than picked from your stock. */
  manual?: boolean;
  roomTypeId: string;
  description: string;
  checkIn: string;
  customDates?: boolean;
  /** Nights for a room; days for any other item (1 when it is not per day). */
  nights: number;
  quantity: number;
  rate: number;
  /** Room: the rate after the event's discount. When set, the amount is worked out from it. */
  discountedRate?: number | null;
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
  /** A bill for transport alone: no rooms, and From and To instead of check-in and check-out. */
  transportOnly?: boolean;
  lines: BillLineInput[];
};

/** Booking details as typed, trimmed, with dates checked. */
function cleanDetails(input: BookingDetails | undefined, transportOnly = false): BookingDetails {
  const out = emptyDetails();
  for (const key of Object.keys(out) as (keyof BookingDetails)[]) {
    out[key] = text(String(input?.[key] ?? ""), key === "hotelAddress" ? 500 : 200);
  }
  for (const key of ["checkIn", "checkOut", "payBy"] as const) {
    if (out[key] && !(key === "payBy" ? isISODate(out[key]) : validStayDate(out[key]))) throw new UserError("Pick valid dates in the booking details.");
  }
  // A trip can start and end on the same day; a stay is at least a night.
  if (transportOnly && out.checkIn && out.checkOut && out.checkOut < out.checkIn) {
    throw new UserError("To must be on or after From.");
  }
  if (!transportOnly && out.checkIn && out.checkOut && out.checkOut <= out.checkIn) {
    throw new UserError("Check-out must be after check-in.");
  }
  const members = cleanMembers(out.members);
  if (members === null) throw new UserError("Members must be a whole number, 1 or more.");
  out.members = members;
  return out;
}

export async function checkAvailability(roomTypeId: string, checkIn: string, stayNights: number, draftId?: string) {
  return run(async (): Promise<StayAvailability> => {
    await requireUser();
    if (!isUuid(roomTypeId) || !validStayDate(checkIn) || !Number.isInteger(stayNights) || stayNights < 1 || stayNights > MAX_ROOM_NIGHTS) {
      throw new UserError("Pick a room and valid check-in and check-out dates.");
    }
    return summariseStay(
      await nights(db, checkIn, addDays(checkIn, stayNights - 1), roomTypeId, await ownHolds(db, draftId)),
    );
  });
}

/** Saves a draft, or saves and finalises in one step. */
/*
  `quiet` is for the saves the form makes by itself while a draft is being
  typed. The first one, which makes the draft, is recorded in Activity like
  any other; the ones after it are not, or Activity would fill with them.
*/
export async function saveBill(input: BillInput, finalise: boolean, quiet = false) {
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
    if (!validPhone(billTo.phone)) throw new UserError(PHONE_HELP);
    if (!isISODate(input.billDate)) throw new UserError("Pick the bill date.");
    if (input.id && !isUuid(input.id)) throw new UserError("That bill could not be found.");
    if (!Array.isArray(input.lines)) throw new UserError("Add at least one item.");
    // A draft can be saved with no charges yet: a client and a booking are worth keeping. A bill cannot be issued without one.
    if (finalise && input.lines.length === 0) throw new UserError("Add at least one item.");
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

    const transportOnly = Boolean(input.transportOnly);
    if (transportOnly && input.lines.some((l) => l.kind === "room")) {
      throw new UserError("A transport-only bill has no rooms. Remove the rooms, or turn off Transport only.");
    }
    const details = cleanDetails(input.details, transportOnly);
    const lines = input.lines.map((line, index) => {
      const quantity = Number(line.quantity);
      // Rounded to paise first, so the rate printed times the quantity is the amount printed.
      const rate = round2(Number(line.rate));
      const where = `Item ${index + 1}`;
      if (!Number.isFinite(rate) || rate < 0) throw new UserError(`${where}: enter a rate.`);
      if (rate > 10_000_000) throw new UserError(`${where}: the rate of ${inr(rate)} is too large. Check it.`);
      if (line.kind === "room") {
        // A room from inventory is named by the inventory; what was typed for it is its sharing and meals, on the next line.
        const typed = text(line.description, 500);
        const fromStock = roomLabel.get(line.roomTypeId);
        // A room typed by hand needs no type: it prints as "Room".
        const label = line.manual ? typed || "Room" : fromStock && [fromStock, typed].filter(Boolean).join("\n");
        const stayNights = Number(line.nights);
        if (!label) {
          throw new UserError(line.manual ? `${where}: type the room and hotel.` : `${where}: pick a room.`);
        }
        const problem = roomDateProblem(details, { checkIn: line.checkIn, nights: stayNights });
        if (problem) throw new UserError(`${where}: ${problem.message}`);
        if (!Number.isInteger(quantity) || quantity < 1) {
          throw new UserError(`${where}: rooms must be a whole number, 1 or more.`);
        }
        const discounted = line.discountedRate ? round2(Number(line.discountedRate)) : 0;
        if (!Number.isFinite(discounted) || discounted < 0) throw new UserError(`${where}: the disc. rate must be 0 or more.`);
        if (discounted > rate) throw new UserError(`${where}: the disc. rate (${inr(discounted)}) is more than the rate (${inr(rate)}).`);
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
          discountedRate: discounted > 0 ? discounted : null,
          amount: round2(stayNights * quantity * (discounted > 0 ? discounted : rate)),
        };
      }
      if (line.kind === "transport") {
        // The vehicle, then the trip on the next line when one is typed.
        const [vehicle = "", ...trip] = text(line.description, 1000).split("\n");
        if (!vehicle.trim()) throw new UserError(`${where}: type the vehicle.`);
        if (!Number.isInteger(quantity) || quantity < 1) throw new UserError(`${where}: vehicles must be a whole number, 1 or more.`);
        if (quantity > 1000) throw new UserError(`${where}: the number of vehicles is too large. Check it.`);
        const days = Number(line.nights);
        if (!Number.isInteger(days) || days < 1 || days > 365) throw new UserError(`${where}: days must be a whole number, 1 or more.`);
        return {
          position: index,
          kind: "transport" as const,
          roomTypeId: null,
          description: [vehicle.trim(), trip.join(" ").trim()].filter(Boolean).join("\n"),
          checkIn: null,
          nights: days,
          quantity,
          rate,
          discountedRate: null,
          amount: round2(quantity * days * rate),
        };
      }
      const description = text(line.description, 1000);
      if (!description) throw new UserError(`${where}: describe what this item is.`);
      if (!Number.isFinite(quantity) || quantity <= 0) throw new UserError(`${where}: enter a quantity.`);
      if (quantity > 100_000) throw new UserError(`${where}: the quantity is too large. Check it.`);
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
        discountedRate: null,
        amount: round2(quantity * days * rate),
      };
    });

    const layout = asLayout(format.layout);
    // The GSTIN is checked only where this format shows it, so a client's old details cannot block a quotation.
    const gstinShown = hasField(layout, "clientGstin") || (gstinOptional(layout) && Boolean(input.showGstin));
    if (gstinShown && billTo.registration) {
      const gstin = cleanRegistration(billTo.registration);
      if (gstin === null) throw new UserError(`"${billTo.registration}" ${GSTIN_HELP}`);
      billTo.registration = gstin;
    }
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
    const { subtotal, tax: taxTotal, discount, roundOff, total } = billTotals(lines, layout, format.hasTaxLine, taxPercent, discountIn, discountPercent);
    if (total < 0) throw new UserError("The discount is more than the bill.");
    const schedule = hasField(layout, "schedule") ? cleanSchedule(input.schedule) : [];
    if (finalise) {
      const scheduled = round2(schedule.reduce((sum, r) => sum + r.amount, 0));
      if (scheduled > total + 0.004) {
        throw new UserError(
          `Instalments (${inr(scheduled)}) are more than the total (${inr(total)}).`,
        );
      }
      // A GST bill is a tax invoice: it must say where the stay is.
      if (layout === "gst" && !details.placeOfSupply) {
        throw new UserError("Pick the city.");
      }
    }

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
        data: {
          taxPercent, notes: text(input.notes), discount, discountPercent, discountFirst: true, roundOff, details, billTo, showGstin: Boolean(input.showGstin), schedule, transportOnly,
          // Keep the choice on drafts even if a custom stay happens to match the booking.
          customRoomPositions: finalise ? undefined : input.lines.flatMap((l, i) => l.kind === "room" && l.customDates ? [i] : []),
        },
        subtotal: subtotal.toFixed(2),
        taxTotal: taxTotal.toFixed(2),
        total: total.toFixed(2),
      };

      let billId = input.id;
      let number: string | null = null;
      // The quotation or proforma this one revises, if it was started with "Revise".
      let revises: string | null = null;
      // The bill this one replaces, if it was started with "Make ... from this" on an issued bill.
      let replaces: string | null = null;
      // The cancelled bill this one is made again from: the payments left on that one are used here.
      let remakes: string | null = null;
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
        const was = (existing.data ?? {}) as { revises?: unknown; replaces?: unknown; remakes?: unknown };
        revises = typeof was.revises === "string" && isUuid(was.revises) ? was.revises : null;
        replaces = typeof was.replaces === "string" && isUuid(was.replaces) ? was.replaces : null;
        remakes = typeof was.remakes === "string" && isUuid(was.remakes) ? was.remakes : null;
        await tx
          .update(schema.bills)
          .set({
            ...header,
            data: { ...header.data, ...(revises ? { revises } : {}), ...(replaces ? { replaces } : {}), ...(remakes ? { remakes } : {}) },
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

      if (lines.length) await tx.insert(schema.billLines).values(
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
          discountedRate: l.discountedRate === null ? null : l.discountedRate.toFixed(2),
          amount: l.amount.toFixed(2),
        })),
      );

      if (finalise) {
        const [me] = await tx.select({ sourceBillId: schema.bills.sourceBillId }).from(schema.bills).where(eq(schema.bills.id, billId));
        let sourceBillId = me?.sourceBillId ?? null;

        // 0. A bill that replaces another (the client wants a GST bill instead of
        //    the Non-GST one, say): the old bill is cancelled here, so one booking
        //    never has two live bills. Its rooms and the advances used on it are
        //    free again for this one, which takes its place.
        let replaced: { id: string; number: string | null } | null = null;
        let freedUses: (typeof schema.advanceUses.$inferSelect)[] = [];
        if (replaces && format.countsAsSale) {
          const [old] = await tx.select().from(schema.bills).where(eq(schema.bills.id, replaces)).for("update");
          if (old && old.status === "final" && old.isSale && old.companyId === company.id) {
            await tx
              .update(schema.bills)
              .set({ status: "cancelled", cancelledAt: new Date(), updatedBy: user.id })
              .where(eq(schema.bills.id, old.id));
            freedUses = await tx.delete(schema.advanceUses).where(eq(schema.advanceUses.billId, old.id)).returning();
            sourceBillId = old.sourceBillId;
            await tx.update(schema.bills).set({ sourceBillId }).where(eq(schema.bills.id, billId));
            replaced = { id: old.id, number: old.number };
          }
        }

        // 0b. One booking has one next document: a quotation is revised once, made into
        //     one proforma, billed once. A second one would count the booking twice.
        //     (The bill replaced just above is cancelled by now, so it does not count.)
        if (sourceBillId) {
          const [source] = await tx
            .select({ number: schema.bills.number })
            .from(schema.bills)
            .where(eq(schema.bills.id, sourceBillId))
            .for("update");
          const [other] = await tx
            .select({ number: schema.bills.number, isSale: schema.bills.isSale })
            .from(schema.bills)
            .where(and(eq(schema.bills.sourceBillId, sourceBillId), eq(schema.bills.status, "final"), ne(schema.bills.id, billId)))
            .limit(1);
          if (other) {
            throw new UserError(
              other.isSale
                ? `${source?.number ?? "This booking"} is already billed as ${other.number}. Cancel that bill first if it is wrong.`
                : `${source?.number ?? "This booking"} was already made into ${other.number}. Continue from that one.`,
            );
          }
        }

        // 1. The rooms must fit in what is left: for a sale, and for a proforma
        //    made from a booking the client has already paid on. The booking it
        //    was made from holds these same rooms, so that one is not counted.
        const chain = await madeFrom(tx, sourceBillId);
        const chainPaid = chain.length
          ? (
              await tx
                .select({ id: schema.payments.id })
                .from(schema.payments)
                .where(and(inArray(schema.payments.forBillId, chain), eq(schema.payments.status, "active")))
                .limit(1)
            ).length > 0
          : false;
        if (format.countsAsSale || chainPaid) {
          await assertRoomsLeft(tx, lines, (id) => roomLabel.get(id) ?? "this room", chain);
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
                docStyle: company.docStyle,
                address: company.address,
                registration: company.registration,
                bankDetails: company.bankDetails,
                terms: company.terms,
                email: company.email,
                phone: company.phone,
              },
              client: billTo,
              format: { title: format.title, hasTaxLine: format.hasTaxLine, layout },
              // Its notes carry the standard check-in and check-out times (documents issued before this do not).
              stayTimes: true,
            },
          })
          .where(eq(schema.bills.id, billId));

        // 4a. Payments made on the bill this one replaces move here, oldest first. One
        //     that is more than this bill owes stays on the old bill; the part that
        //     fits is used here, and the rest is the client's credit.
        if (replaced) {
          const moving = await tx
            .select()
            .from(schema.payments)
            .where(and(eq(schema.payments.billId, replaced.id), eq(schema.payments.status, "active")))
            .orderBy(schema.payments.paidOn, schema.payments.createdAt)
            .for("update");
          let moved = 0;
          for (const payment of moving) {
            const outstanding = await billOutstanding(tx, { id: billId, total: total.toFixed(2) });
            if (outstanding <= 0.004) break;
            if (Number(payment.amount) <= outstanding + 0.004) {
              await tx.update(schema.payments).set({ billId, clientId: client.id }).where(eq(schema.payments.id, payment.id));
              moved = round2(moved + Number(payment.amount));
              continue;
            }
            const part = round2(Math.min(await advanceLeft(tx, payment), outstanding));
            if (part <= 0.004) continue;
            await tx.insert(schema.advanceUses).values({ advanceId: payment.id, billId, amount: part.toFixed(2), usedOn: todayISO(), createdBy: user.id });
            if (payment.clientId !== client.id) await tx.update(schema.payments).set({ clientId: client.id }).where(eq(schema.payments.id, payment.id));
            moved = round2(moved + part);
          }
          await tx
            .update(schema.bills)
            .set({ data: sql`${schema.bills.data} || ${JSON.stringify({ replacedBy: number })}::jsonb` })
            .where(eq(schema.bills.id, replaced.id));
          await logActivity(tx, {
            userId: user.id,
            action: "replaced",
            entity: "bill",
            entityId: replaced.id,
            summary: `${replaced.number} with ${number}` + (moved > 0 ? `, moving ${inr(moved)} of payments to it` : ""),
          });
        }

        // 4. An invoice made from a quotation or proforma takes over the payments received on it.
        if (format.countsAsSale) {
          // Advances that were used on the bill this one replaces are used here instead, as far as they fit.
          for (const use of freedUses) {
            const [advance] = await tx.select().from(schema.payments).where(eq(schema.payments.id, use.advanceId)).for("update");
            if (!advance || advance.status !== "active") continue;
            const outstanding = await billOutstanding(tx, { id: billId, total: total.toFixed(2) });
            const amount = round2(Math.min(Number(use.amount), outstanding, await advanceLeft(tx, advance)));
            if (amount <= 0.004) continue;
            await tx.insert(schema.advanceUses).values({
              advanceId: advance.id,
              billId,
              amount: amount.toFixed(2),
              usedOn: todayISO(),
              createdBy: user.id,
            });
          }
          await useDocumentPayments(
            tx,
            { id: billId, number, total: total.toFixed(2), companyId: company.id, clientId: client.id, sourceBillId },
            user.id,
            // A bill made again from a cancelled one takes the payments left on that one.
            remakes ? [remakes] : [],
          );
        }

        // 5. A revision replaces the quotation or proforma it was made from: that one is marked "Revised".
        if (revises) {
          const [before] = await tx.select({ data: schema.bills.data }).from(schema.bills).where(eq(schema.bills.id, revises));
          const revised = await tx
            .update(schema.bills)
            .set({
              status: "cancelled",
              cancelledAt: new Date(),
              updatedBy: user.id,
              data: sql`${schema.bills.data} || ${JSON.stringify({ revisedBy: number })}::jsonb`,
            })
            .where(and(eq(schema.bills.id, revises), eq(schema.bills.status, "final"), eq(schema.bills.isSale, false)))
            .returning({ number: schema.bills.number });
          if (revised.length) {
            // The payments made so far carry over by themselves (a booking's money is counted
            // across its versions). The payment plan agreed on the old version carries over
            // too when it still adds up to the new total; otherwise a new one is agreed.
            const plan = readSchedule(before?.data).filter((r) => r.amount > 0);
            if (!hasField(layout, "schedule") && !schedule.length && plan.length && Math.abs(round2(plan.reduce((sum, r) => sum + r.amount, 0)) - total) <= 0.004) {
              await tx
                .update(schema.bills)
                .set({ data: sql`${schema.bills.data} || ${JSON.stringify({ schedule: readSchedule(before?.data) })}::jsonb` })
                .where(eq(schema.bills.id, billId));
            }
            await logActivity(tx, {
              userId: user.id,
              action: "replaced",
              entity: "bill",
              entityId: revises,
              summary: `${revised[0].number} with the revised ${number}`,
            });
          }
        }
      }

      if (finalise || !quiet || !input.id) await logActivity(tx, {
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

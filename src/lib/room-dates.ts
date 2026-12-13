import { stayDays } from "./bill-document";
import { addDays, isISODate } from "./format";

export const MAX_ROOM_NIGHTS = 365;
type Booking = { checkIn: string; checkOut: string };
type Room = { checkIn: string; nights: number; pendingCheckOut?: string; customDates?: boolean };

// Date.parse normalizes some impossible dates (e.g. 30 February).
export function validStayDate(date: string) {
  return isISODate(date) && addDays(date, 0) === date;
}

// A partial or reversed selection cannot be represented by a positive night count.
// Keep the selected end in the form only, until both dates are usable.
export function roomDates(checkIn: string, checkOut: string) {
  const nights = validStayDate(checkIn) && validStayDate(checkOut) ? stayDays(checkIn, checkOut) : 0;
  return { checkIn, nights, pendingCheckOut: nights ? undefined : checkOut };
}

export function roomCheckOut(room: Room) {
  if (room.nights === 0) return room.pendingCheckOut ?? "";
  if (!validStayDate(room.checkIn) || !Number.isInteger(room.nights) || room.nights < 0 ||
      room.nights > stayDays(room.checkIn, "9999-12-31")) return "";
  return addDays(room.checkIn, room.nights);
}

// Older drafts have only check-in and nights. Never assume an existing stay
// with different dates was intended to follow the booking.
export function usesCustomDates(booking: Booking, room: Room) {
  return room.customDates ?? (room.checkIn !== booking.checkIn || roomCheckOut(room) !== booking.checkOut);
}

/** Native date controls enforce the booking bounds where supported. */
export function roomDateBounds(booking: Booking, checkIn: string) {
  if (!roomDates(booking.checkIn, booking.checkOut).nights) return null;
  const start = validStayDate(checkIn) && checkIn >= booking.checkIn && checkIn < booking.checkOut ? checkIn : "";
  return {
    first: booking.checkIn,
    last: addDays(booking.checkOut, -1),
    earliestEnd: addDays(start || booking.checkIn, 1),
    latestEnd: start && stayDays(start, booking.checkOut) > MAX_ROOM_NIGHTS ? addDays(start, MAX_ROOM_NIGHTS) : booking.checkOut,
  };
}

export function roomDateProblem(booking: Booking, room: Room) {
  if (!validStayDate(booking.checkIn) || !validStayDate(booking.checkOut)) {
    return { field: !validStayDate(booking.checkIn) ? "d-in" : "d-out", message: "Please enter the main booking dates first." };
  }
  if (booking.checkOut <= booking.checkIn) return { field: "d-out", message: "Check-out must be after check-in." };
  if (!validStayDate(room.checkIn)) return { field: "in", message: "Please enter the room check-in date." };
  if (room.checkIn < booking.checkIn) return { field: "in", message: "Room check-in cannot be before the main booking check-in date." };
  if (room.checkIn >= booking.checkOut) return { field: "in", message: "Room check-in must be before the main booking check-out date." };
  if (room.nights > MAX_ROOM_NIGHTS) return { field: "out", message: `A room stay cannot exceed ${MAX_ROOM_NIGHTS} nights.` };
  const end = roomCheckOut(room);
  if (!validStayDate(end)) return { field: "out", message: "Please enter the room check-out date." };
  if (end <= room.checkIn || room.nights < 1) return { field: "out", message: "Check-out must be after check-in." };
  if (end > booking.checkOut) return { field: "out", message: "Room check-out cannot be after the main booking check-out date." };
  return null;
}

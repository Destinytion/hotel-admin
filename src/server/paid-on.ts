import { addDays, isISODate, todayISO } from "@/lib/format";
import { UserError } from "@/lib/result";

/**
 * The date money changed hands: a real date, not after today, and not so old
 * that the year is surely a slip of the keyboard. Yesterday's payment entered
 * today is normal; one dated 2030, or 2020, is a mistake.
 */
export function checkPaidOn(value: unknown, missing: string): asserts value is string {
  if (!isISODate(value)) throw new UserError(missing);
  const today = todayISO();
  if (value > today) throw new UserError("The date cannot be after today.");
  if (value < addDays(today, -366)) throw new UserError("That date is more than a year ago. Check the year.");
}

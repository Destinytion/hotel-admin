import type { ScheduleRow } from "@/lib/bill-document";
import { isISODate, round2 } from "@/lib/format";
import { text, UserError } from "@/lib/result";

/** A quotation's payment schedule as typed, trimmed, with amounts checked. */
export function cleanSchedule(input: ScheduleRow[] | undefined): ScheduleRow[] {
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

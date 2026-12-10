const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const withPaise = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹1,25,000 with Indian digit grouping. Paise are shown only when present, and then as two digits: ₹6,303.50. Negative: -₹2,000. */
export const inr = (n: number) => {
  const paise = Math.round(Math.abs(n) * 100);
  const text = (paise % 100 === 0 ? rupees : withPaise).format(paise / 100);
  return n < 0 && paise > 0 ? `-₹${text}` : `₹${text}`;
};

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

export const isISODate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(utc(value).getTime());

export function addDays(iso: string, n: number) {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 07 Dec */
export function fmtDate(iso: string | null | undefined) {
  if (!isISODate(iso)) return "";
  const d = utc(iso);
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]}`;
}

/** 07 Dec 2026 */
export function fmtDateLong(iso: string | null | undefined) {
  if (!isISODate(iso)) return "";
  return `${fmtDate(iso)} ${utc(iso).getUTCFullYear()}`;
}

export const dayName = (iso: string) => DAYS[utc(iso).getUTCDay()];

/** Today's date in India, wherever the server runs. */
export const todayISO = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** A timestamp as a date in India. */
export const toISODate = (value: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(value);

/** April to March, written "26-27". */
export function fiscalYear(iso: string) {
  const d = utc(iso);
  const start = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${String(start % 100).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** Rounds to paise. */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The heading a date falls under in a phone list: Today, This week, Earlier in December, November, November 2025. */
export function dateHeading(date: string, today: string) {
  const days = Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days < 7) return "This week";
  const month = MONTHS_LONG[Number(date.slice(5, 7)) - 1];
  if (date.slice(0, 7) === today.slice(0, 7)) return `Earlier in ${month}`;
  return date.slice(0, 4) === today.slice(0, 4) ? month : `${month} ${date.slice(0, 4)}`;
}

/** Rows already newest first, in runs under their date headings. */
export function byDateHeading<T>(rows: T[], date: (row: T) => string, today: string) {
  const groups: { heading: string; rows: T[] }[] = [];
  for (const row of rows) {
    const heading = dateHeading(date(row), today);
    const last = groups[groups.length - 1];
    if (last && last.heading === heading) last.rows.push(row);
    else groups.push({ heading, rows: [row] });
  }
  return groups;
}

/** A company's name, short enough for a switch or a line on a phone: "Destinytion", "AN Tours". */
export const shortCompanyName = (name: string) => {
  const words = name.split(/\s+/).filter(Boolean);
  return words[0] && words[0].length > 3 ? words[0] : words.slice(0, 2).join(" ");
};

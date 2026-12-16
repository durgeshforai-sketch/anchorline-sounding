/** New York market time, without a date library. Every date key is a "YYYY-MM-DD" New York day. */
export type Day = string;

const CLOSED = new Set([
  "2026-11-26", "2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26",
  "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
const SHORT = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);
const MIN = 60_000;

const nyFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", hourCycle: "h23", weekday: "short",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export function inNewYork(at: number) {
  const p = Object.fromEntries(nyFormat.formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute), weekday: p.weekday! };
}

/** The instant a New York wall-clock time happens. */
export function newYorkTime(day: Day, hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const guess = Date.parse(`${day}T${hhmm.padStart(5, "0")}:00Z`);
  for (const offset of [4, 5]) {
    const t = guess + offset * 60 * MIN;
    const ny = inNewYork(t);
    if (ny.day === day && ny.minute === h * 60 + m) return t;
  }
  return guess + 5 * 60 * MIN;
}

export const shiftDay = (day: Day, by: number): Day =>
  new Date(Date.parse(`${day}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (day: Day) => new Date(`${day}T12:00:00Z`).getUTCDay();
export const isTradingDay = (day: Day) => ![0, 6].includes(weekdayOf(day)) && !CLOSED.has(day);

export function nextTradingDay(day: Day, steps = 1): Day {
  let d = day;
  for (let left = steps; left > 0;) { d = shiftDay(d, 1); if (isTradingDay(d)) left--; }
  return d;
}
export function previousTradingDay(day: Day): Day {
  let d = shiftDay(day, -1);
  while (!isTradingDay(d)) d = shiftDay(d, -1);
  return d;
}
export function tradingDays(from: Day, to: Day): Day[] {
  const out: Day[] = [];
  for (let d = from; d <= to; d = shiftDay(d, 1)) if (isTradingDay(d)) out.push(d);
  return out;
}

export function session(day: Day) {
  if (!isTradingDay(day)) return null;
  return { open: newYorkTime(day, "09:30"), close: newYorkTime(day, SHORT.has(day) ? "13:00" : "16:00") };
}
export function marketOpen(at: number) {
  const s = session(inNewYork(at).day);
  return !!s && at >= s.open && at < s.close;
}

/**
 * Minutes the market has been open since `from`. News that lands overnight has not been
 * traded on yet, so its age only starts counting at the opening bell.
 */
export function tradedMinutes(from: number, to: number): number {
  if (to <= from) return 0;
  let total = 0;
  for (let d = inNewYork(from).day, last = inNewYork(to).day; d <= last; d = shiftDay(d, 1)) {
    const s = session(d);
    if (s) total += Math.max(0, Math.min(to, s.close) - Math.max(from, s.open));
  }
  return total / MIN;
}

/** Minutes before the close when sales that are due begin. Wide enough that a short outage cannot carry a stock past its last day. */
export const SELL_LEAD = 30;
/** Day one is the day of purchase; the sale happens shortly before the close of the last day. */
export function sellBy(boughtAt: number, maxDays: number, notAfter: Day[]): number {
  const bought = inNewYork(boughtAt).day;
  let day = maxDays <= 1 ? bought : nextTradingDay(bought, maxDays - 1);
  for (const limit of notAfter) if (limit < day) day = limit;
  while (!isTradingDay(day)) day = previousTradingDay(day);
  if (day < bought) day = bought;
  return session(day)!.close - SELL_LEAD * MIN;
}

const ist = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...o });
const istStamp = ist({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
const istDayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
export const showIST = (at: number) => istStamp.format(at);
export const istDay = (at: number): Day => istDayKey.format(at);
export const istTime = (day: Day, hhmm: string) => Date.parse(`${day}T${hhmm}:00+05:30`);
export const showDay = (day: Day) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

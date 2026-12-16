import { tradedMinutes } from "./clock.ts";
import { newYorkTime } from "./clock.ts";

export interface Release { title: string; at: number; url: string }
/** Releases known in advance. Statistics agencies turn automated readers away, so these come from the published calendars. */
export const CALENDAR: Release[] = [
  { title: "US retail sales", at: newYorkTime("2026-12-16", "08:30"), url: "https://www.census.gov/retail/release_schedule.html" },
  { title: "US jobless claims and housing starts", at: newYorkTime("2026-12-17", "08:30"), url: "https://www.dol.gov/ui/data.pdf" },
  { title: "US GDP, third estimate", at: newYorkTime("2026-12-23", "08:30"), url: "https://www.bea.gov/news/schedule" },
];
const BIG = /\bFOMC statement\b|minutes of the federal open market committee|\bGDP\b|gross domestic product|personal income and outlays|federal funds rate/i, SMALL = /\b(state|county|counties|discount rate meetings)\b/i;
export const isBig = (title: string) => BIG.test(title) && !SMALL.test(title);
const SETTLE = 60;

/** The release that should make the pilot careful now: one due within the hour, or one the market has traded on for less than an hour. */
export function carefulAbout(list: Release[], now: number): Release | null {
  return list.find((r) => (r.at > now ? r.at - now <= SETTLE * 60_000 : now - r.at < 20 * 3_600_000 && tradedMinutes(r.at, now) < SETTLE)) ?? null;
}

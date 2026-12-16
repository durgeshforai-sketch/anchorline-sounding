import type { Broker } from "../io/broker.ts";
import type { Reader } from "../io/reader.ts";
import type { Mailbox } from "../io/mail.ts";
import type { Store } from "../io/store.ts";
import type { Wire } from "../io/wires.ts";
import type { Release } from "../core/economy.ts";
import type { Sector } from "../core/vocabulary.ts";

/** Everything the engine touches outside itself. Rehearsal swaps in stand-ins for each of these and the clock. */
export interface World {
  now(): number;
  store: Store; broker: Broker; wires: Wire[]; reader: Reader | null; mailbox: Mailbox | null;
  openPage(url: string): Promise<{ ok: boolean; text: string; note: string }>;
  sectorOf(ticker: string): Promise<Sector>;
  halted(): Promise<string[]>; vix(): Promise<{ day: string; value: number }>; rupees(): Promise<{ day: string; value: number }>;
  /** Big economic news: what has come out, and what is on the calendar. */
  economy(): Promise<Release[]>;
  resultsDue(ticker: string, from: string, to: string): Promise<string | null>;
  config: { firstDay: string; karthik: string; owner: string | null; site: string; dailyAiBudget: number; refPrefix: string; rehearsal: boolean; resultsCalendar: boolean };
}

/** Reads a slow-changing figure, refreshing it at most every `minutes`. An old figure beats none. */
export async function cached<T>(w: World, key: string, minutes: number, load: () => Promise<T>): Promise<T | null> {
  const have = await w.store.note<T>(key), now = w.now();
  if (have && now - have.at < minutes * 60_000) return have.value;
  try { const v = await load(); await w.store.setNote(key, v, now); return v; }
  catch (e) { await w.store.setNote(`error:${key}`, (e as Error).message, now); return have?.value ?? null; }
}
/**
 * Questions come from a public page, so they get a small share of their own and can never use up the money for reading news.
 * Karthik's emails may go a little over, because following them matters more than the budget.
 */
export async function aiAllowed(w: World, purpose: "news" | "email" | "question" = "news"): Promise<boolean> {
  if (!w.reader) return false;
  const since = w.now() - 24 * 3_600_000;
  const spent = (await w.store.db.all(`select coalesce(sum(json_extract(data,'$.usd')),0) as usd from journal where kind='spend' and at > ?${purpose === "question" ? " and json_extract(data,'$.purpose')='question'" : ""}`, [since]))[0]!.usd as number;
  return spent < w.config.dailyAiBudget * { news: 1, email: 1.5, question: 0.1 }[purpose];
}
/** Runs jobs a few at a time. One failure does not stop the others; all failures are reported together. */
export async function inGroups<T>(items: T[], size: number, f: (x: T) => Promise<unknown>) {
  const failed: string[] = [];
  for (let i = 0; i < items.length; i += size) for (const r of await Promise.allSettled(items.slice(i, i + size).map(f))) if (r.status === "rejected") failed.push((r.reason as Error).message);
  return failed;
}
export const usd = (n: number, dp = 0) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
export const signedUsd = (n: number, dp = 0) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
export const pct = (n: number, dp = 2) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(dp)}%`;

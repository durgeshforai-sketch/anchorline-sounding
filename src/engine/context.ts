import type { Broker } from "../io/broker.ts";
import type { Reader } from "../io/claude.ts";
import type { Mailbox } from "../io/mail.ts";
import type { Store } from "../io/store.ts";
import type { Wire } from "../io/wires.ts";
import type { Sector } from "../core/vocabulary.ts";

/** Everything the engine touches outside itself. Rehearsal swaps in stand-ins for each of these and the clock. */
export interface World {
  now(): number;
  store: Store; broker: Broker; wires: Wire[]; reader: Reader | null; mailbox: Mailbox | null;
  openPage(url: string): Promise<{ ok: boolean; text: string; note: string }>;
  sectorOf(ticker: string): Promise<Sector>;
  halted(): Promise<string[]>; vix(): Promise<{ day: string; value: number }>; rupees(): Promise<{ day: string; value: number }>;
  resultsDue(ticker: string, from: string, to: string): Promise<string | null>;
  config: { firstDay: string; karthik: string; site: string; dailyAiBudget: number; refPrefix: string; rehearsal: boolean };
}

/** Reads a slow-changing figure, refreshing it at most every `minutes`. An old figure beats none. */
export async function cached<T>(w: World, key: string, minutes: number, load: () => Promise<T>): Promise<T | null> {
  const have = await w.store.note<T>(key), now = w.now();
  if (have && now - have.at < minutes * 60_000) return have.value;
  try { const v = await load(); await w.store.setNote(key, v, now); return v; }
  catch (e) { await w.store.setNote(`error:${key}`, (e as Error).message, now); return have?.value ?? null; }
}
export async function aiAllowed(w: World): Promise<boolean> {
  if (!w.reader) return false;
  const since = w.now() - 24 * 3_600_000;
  const spent = (await w.store.db.all(`select coalesce(sum(json_extract(data,'$.usd')),0) as usd from journal where kind='spend' and at > ?`, [since]))[0]!.usd as number;
  return spent < w.config.dailyAiBudget;
}
export const usd = (n: number, dp = 0) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
export const signedUsd = (n: number, dp = 0) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
export const pct = (n: number, dp = 2) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(dp)}%`;

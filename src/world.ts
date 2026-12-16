import { createHmac, timingSafeEqual } from "node:crypto";
import type { World } from "./engine/context.ts";
import { AlpacaPaper } from "./io/alpaca.ts";
import { Reader } from "./io/reader.ts";
import { Gmail } from "./io/mail.ts";
import { Store } from "./io/store.ts";
import { haltedTickers, latestVix, openPage, publicWires, resultsDue, rupeesPerDollar, sectorOf } from "./io/wires.ts";
import { rehearse } from "./rehearsal/stage.ts";
import { OPENING_RULES } from "./core/rulebook.ts";

const env = process.env;
/** With Alpaca keys the site is live. Without them it shows the rehearsal, and says so on every page. */
export const isLive = () => !!(env.ALPACA_KEY_ID && env.ALPACA_SECRET_KEY);
export const siteUrl = () => env.SITE_URL ?? (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:4180");
export const KARTHIK = () => env.KARTHIK_EMAIL ?? "squad_1@pg27.mesaschool.co";

export interface Setup { name: string; ok: boolean; need: string; why: string }
export const setup = (): Setup[] => [
  { name: "Paper trading account", ok: isLive(), need: "ALPACA_KEY_ID, ALPACA_SECRET_KEY", why: "Without it only the rehearsal is shown." },
  { name: "Permanent storage", ok: !!env.DATABASE_URL, need: "DATABASE_URL, DATABASE_TOKEN", why: "Trades and emails must survive a restart." },
  { name: "Mailbox", ok: !!(env.GMAIL_ADDRESS && env.GMAIL_APP_PASSWORD), need: "GMAIL_ADDRESS, GMAIL_APP_PASSWORD", why: "Sends the evening report and reads Karthik's emails." },
  { name: "Scheduler key", ok: !!env.TICK_SECRET, need: "TICK_SECRET", why: "Lets the minute-by-minute scheduler in and keeps others out." },
  { name: "AI reader", ok: !!(env.OPENROUTER_API_KEY || env.ANTHROPIC_API_KEY), need: "OPENROUTER_API_KEY or ANTHROPIC_API_KEY", why: "Reads articles and emails. Without it, fixed patterns do the reading." },
  { name: "SEC filings", ok: !!env.SEC_CONTACT, need: "SEC_CONTACT", why: "The regulator asks automated readers for a contact address." },
  { name: "Results calendar", ok: !!env.FINNHUB_KEY, need: "FINNHUB_KEY", why: "Avoids holding a stock through its results." },
];

const readerAccess = () => (env.OPENROUTER_API_KEY ? { key: env.OPENROUTER_API_KEY, openRouter: true } : env.ANTHROPIC_API_KEY ? { key: env.ANTHROPIC_API_KEY, openRouter: false } : null);

let made: Promise<World> | null = null;
export function world(): Promise<World> { return (made ??= make().catch((e) => { made = null; throw e; })); }

async function make(): Promise<World> {
  if (!isLive()) return (await rehearse(siteUrl())).world;
  if (env.PILOT_LAST_DAY) OPENING_RULES.lastDay = env.PILOT_LAST_DAY;
  // On Vercel nothing on disk lasts, so running live without a database would forget every trade.
  if (env.VERCEL && !env.DATABASE_URL) throw new Error("DATABASE_URL is missing. The live pilot will not run without permanent storage.");
  const access = readerAccess();
  const store = await Store.open(env.DATABASE_URL ?? "anchorline.db", env.DATABASE_TOKEN);
  return {
    now: () => Date.now(), store, broker: new AlpacaPaper(env.ALPACA_KEY_ID!, env.ALPACA_SECRET_KEY!),
    wires: publicWires(env).filter((x) => !x.needs || env[x.needs]),
    reader: access ? new Reader(access, env.AI_MODEL || (access.openRouter ? "google/gemini-3.5-flash" : "claude-opus-5-5"), async (s) => { await store.add("spend", s, Date.now()); }) : null,
    mailbox: env.GMAIL_ADDRESS && env.GMAIL_APP_PASSWORD ? new Gmail(env.GMAIL_ADDRESS, env.GMAIL_APP_PASSWORD.replace(/\s/g, ""), KARTHIK()) : null,
    openPage: (u) => openPage(u, env), sectorOf, halted: haltedTickers, vix: latestVix, rupees: rupeesPerDollar, resultsDue: (t, a, b) => resultsDue(t, a, b, env.FINNHUB_KEY),
    config: { firstDay: env.PILOT_FIRST_DAY ?? "2026-12-14", karthik: KARTHIK(), site: siteUrl(), dailyAiBudget: Number(env.DAILY_AI_BUDGET ?? 3), refPrefix: "SND", rehearsal: false, resultsCalendar: !!env.FINNHUB_KEY },
  };
}

/** Fourteen families with an invented split, until Anchorline supplies the real one. Adds up to 100. */
const SHARES = [12, 10, 9, 8.5, 8, 7.5, 7, 6.5, 6.5, 6, 5.5, 5, 4.5, 4];
export const FAMILIES = SHARES.map((share, i) => ({ code: `F${String(i + 1).padStart(2, "0")}`, name: `Family ${i + 1}`, share }));
export const familyKey = (code: string) => createHmac("sha256", env.FAMILY_SECRET ?? env.TICK_SECRET ?? "rehearsal").update(code).digest("hex").slice(0, 20);
export function keyMatches(given: string | undefined, want: string | undefined) {
  if (!given || !want) return false; const a = Buffer.from(given), b = Buffer.from(want); return a.length === b.length && timingSafeEqual(a, b);
}
export const REPRESENTATIVE = "F07";

import { marketOpen, sellBy, session, inNewYork } from "./clock.ts";
import type { Rules } from "./rulebook.ts";
import type { EventKind, Sector } from "./vocabulary.ts";

export interface Check { name: string; ok: boolean; note: string }
export interface Holding { ticker: string; sector: Sector; value: number }
export interface Candidate {
  ticker: string; sector: Sector; event: EventKind; source: string; score: number;
  price: number; bid: number; ask: number; dollarVolume: number; tradable: boolean;
  linkOpens: boolean; linkNote?: string; quoteFound: boolean; reason: string; halted: boolean; benched: boolean; earningsSoon: string | null; resultsChecked?: boolean; priceAgeMin?: number;
  /** Today's move against the previous close, in percent. */
  movePct: number;
}
export interface Desk {
  at: number; equity: number; cash: number; dayPct: number; drawdownPct: number; vix: number | null; release?: string | null;
  belowTrend: boolean; firstDay: string; holdings: Holding[]; boughtToday: number; recentTickers: string[];
  /** The S&P 500's move today, in percent. Null when it could not be read. */
  marketPct: number | null;
}

/** On a day the whole market is falling this much, one company's good news rarely holds its share up. */
const MARKET_FALL = 2.5;
/** Outside this range the news is already in the price, the market disbelieves it, or the price itself is wrong (a share split, say). */
const MOVE = { down: 5, up: 25 };

/** Every check runs, even after one fails, so the record shows the whole picture. */
export function checkEntry(c: Candidate, d: Desk, r: Rules): Check[] {
  const day = inNewYork(d.at).day, s = session(day);
  const bySector = d.holdings.filter((h) => h.sector === c.sector && c.sector !== "unknown");
  const sectorPct = (bySector.reduce((n, h) => n + h.value, 0) / d.equity) * 100;
  const spread = c.ask > 0 && c.bid > 0 ? ((c.ask - c.bid) / c.ask) * 100 : 99;
  const hoursLeft = (sellBy(d.at, r.maxHoldDays, [r.lastDay, ...(r.sellAllBy ? [r.sellAllBy] : [])]) - d.at) / 3_600_000, old = c.priceAgeMin ?? 0;
  const t = (name: string, ok: boolean, note: string): Check => ({ name, ok, note });
  return [
    t("Pilot is running", day >= d.firstDay && day <= r.lastDay && (!r.sellAllBy || day < r.sellAllBy), `${d.firstDay} to ${r.lastDay}`),
    t("Market hours", marketOpen(d.at) && !!s && d.at >= s.open + 5 * 60_000 && d.at <= s.close - 45 * 60_000, "buys from 5 minutes after the open to 45 minutes before the close"),
    t("Time for the news to work", hoursLeft >= 2, `${Math.max(0, hoursLeft).toFixed(0)} hours until it would have to be sold, least 2`),
    t("Purchases not paused", !r.paused, r.paused ? "paused by Karthik" : "not paused"),
    t("Day's loss within limit", d.dayPct > -r.dayLossHaltPct, `today ${d.dayPct.toFixed(2)}%, limit −${r.dayLossHaltPct}%`),
    t("Market not in a sharp fall", d.marketPct !== null && d.marketPct > -MARKET_FALL, d.marketPct === null ? "the S&P 500 could not be read" : `S&P 500 ${d.marketPct.toFixed(2)}% today, buying stops at −${MARKET_FALL}%`),
    t("Fall from peak within limit", d.drawdownPct < r.drawdownHaltPct, `${d.drawdownPct.toFixed(2)}% below peak, limit ${r.drawdownHaltPct}%`),
    t("Link opens", c.linkOpens, c.linkNote ?? (c.linkOpens ? "page opened before buying" : "page could not be opened")),
    t("Quote is in the source", c.quoteFound, c.quoteFound ? "words matched to the published text" : "quoted words not found in the text"),
    t("Reason written", c.reason.length >= 80, `${c.reason.length} characters`),
    t("Source allowed", !c.benched && !r.blockedSources.some((b) => c.source.toLowerCase().includes(b.toLowerCase())), c.benched ? `${c.source} was wrong three times running` : c.source),
    t("News type allowed", !r.blockedEvents.includes(c.event), c.event.replaceAll("_", " ")),
    t("Stock allowed", !r.blockedTickers.includes(c.ticker) && (!r.onlyTickers.length || r.onlyTickers.includes(c.ticker)), c.ticker),
    t("Sector allowed", !r.blockedSectors.includes(c.sector) && (!r.onlySectors.length || r.onlySectors.includes(c.sector)) && !(c.sector === "unknown" && r.blockedSectors.length > 0), c.sector.replace("_", " ")),
    t("US-listed and tradable", c.tradable, c.tradable ? "active at the broker" : "not tradable at the broker"),
    t("Share price", c.price >= r.minPrice, `$${c.price.toFixed(2)}, least $${r.minPrice}`),
    t("Easy to sell", c.dollarVolume >= r.minDollarVolume, `$${(c.dollarVolume / 1e6).toFixed(0)}m a day, least $${(r.minDollarVolume / 1e6).toFixed(0)}m`),
    t("Fair price on offer", spread <= 0.8, `buy and sell quotes ${spread.toFixed(2)}% apart, most 0.80%`),
    t("Price is current", old <= 5, `last priced ${Math.round(old)} minutes ago, most 5`),
    t("Move so far is believable", c.movePct > -MOVE.down && c.movePct < MOVE.up, `${c.movePct.toFixed(1)}% since the last close, allowed −${MOVE.down}% to +${MOVE.up}%`),
    t("Not halted", !c.halted, c.halted ? "on the exchange halt list" : "not on the halt list"),
    t("No results due", !c.earningsSoon || c.event === "earnings_beat", c.earningsSoon ? `reports ${c.earningsSoon}` : c.resultsChecked === false ? "not checked, no results calendar is connected" : "none known in the holding period"),
    t("Not already in play", !d.holdings.some((h) => h.ticker === c.ticker) && !d.recentTickers.includes(c.ticker), "one purchase per stock per news event"),
    t("Room for another stock", d.holdings.length < r.maxOpen, `${d.holdings.length} held, most ${r.maxOpen}`),
    t("Purchases left today", d.boughtToday < r.maxNewPerDay, `${d.boughtToday} today, most ${r.maxNewPerDay}`),
    t("Sector not crowded", bySector.length < r.maxPerSector && sectorPct < r.maxSectorPct, `${bySector.length} stocks and ${sectorPct.toFixed(0)}% in this sector`),
  ];
}

export interface Size { qty: number; pct: number; band: "full" | "small" | "none"; note: string }

export function sizeEntry(c: Candidate, d: Desk, r: Rules): Size {
  const band = c.score >= r.fullBar ? "full" : c.score >= r.smallBar ? "small" : "none";
  if (band === "none") return { qty: 0, pct: 0, band, note: `conviction ${c.score} is below ${r.smallBar}` };
  let pct = band === "full" ? r.fullSizePct : r.smallSizePct;
  const notes = [`${band === "full" ? "Full" : "Small"} purchase, ${Number(pct.toFixed(1))}% of the portfolio`];
  if (d.vix === null || d.vix > r.calmVix || d.belowTrend || d.release) { pct /= 2; notes.push(d.vix === null ? "halved because the VIX could not be read" : d.vix > r.calmVix || d.belowTrend ? "halved because markets are nervous" : `halved because the market is still taking in ${d.release}`); }
  const sectorValue = d.holdings.filter((h) => h.sector === c.sector && c.sector !== "unknown").reduce((n, h) => n + h.value, 0);
  const money = Math.min(
    (pct / 100) * d.equity,
    (r.maxPositionPct / 100) * 0.95 * d.equity,
    d.cash - (r.minCashPct / 100) * d.equity,
    c.sector === "unknown" ? Infinity : (r.maxSectorPct / 100) * d.equity - sectorValue,
  );
  const limit = c.ask * 1.002;
  const qty = Math.max(0, Math.floor(money / limit));
  if (qty === 0) notes.push("no room after keeping cash back");
  return { qty, pct: ((qty * limit) / d.equity) * 100, band, note: notes.join(", ") };
}

/** Stop and target from how much the stock normally moves in a day. */
export function brackets(price: number, dailyRangePct: number, r: Rules) {
  const stopPct = Math.min(r.maxStopPct, Math.max(r.minStopPct, dailyRangePct * 1.5));
  return { stopPct, stop: round(price * (1 - stopPct / 100)), target: round(price * (1 + (stopPct * r.targetMultiple) / 100)) };
}
const round = (n: number) => Math.round(n * 100) / 100;

/** Shares to sell so a holding is back inside the limit. Acts at the limit itself, trims to 92% of it. */
export function trimFor(value: number, price: number, qty: number, equity: number, r: Rules): number {
  const limit = (r.maxPositionPct / 100) * equity;
  if (value <= limit * 0.985) return 0;
  return Math.min(qty, Math.ceil((value - limit * 0.92) / price));
}

export interface Stake { id: string; sector: Sector; score: number; qty: number; value: number; price: number; leaving: boolean }

/**
 * What must be sold so the holdings fit a tighter rule from Karthik: fewer stocks, less in one sector, or more cash.
 * The least convincing ideas go first. Only rules he has changed are enforced this way, so ordinary price moves never force a sale.
 */
export function shed(stakes: Stake[], cash: number, equity: number, r: Rules, changed: Set<string>): Map<string, number> {
  const out = new Map<string, number>(), staying = () => stakes.filter((s) => !s.leaving && s.price > 0 && (out.get(s.id) ?? 0) < s.qty).sort((a, b) => a.score - b.score);
  const left = (s: Stake) => s.value - (out.get(s.id) ?? 0) * s.price, sum = (l: Stake[]) => l.reduce((n, s) => n + left(s), 0);
  const raise = (list: Stake[], amount: number) => { for (const s of list) { if (amount <= 0) break; const had = out.get(s.id) ?? 0, qty = Math.min(s.qty - had, Math.ceil(amount / s.price)); out.set(s.id, had + qty); amount -= qty * s.price; } };
  // Zero means "buy nothing more"; selling everything is its own instruction.
  if (changed.has("maxOpen") && r.maxOpen > 0) { const l = staying(); for (const s of l.slice(0, Math.max(0, l.length - r.maxOpen))) out.set(s.id, s.qty); }
  for (const sector of new Set(stakes.map((s) => s.sector))) {
    if (sector === "unknown") continue;
    const here = () => staying().filter((s) => s.sector === sector);
    if (changed.has("maxPerSector")) { const l = here(); for (const s of l.slice(0, Math.max(0, l.length - r.maxPerSector))) out.set(s.id, s.qty); }
    const over = sum(here()) - (r.maxSectorPct / 100) * equity;
    if (changed.has("maxSectorPct") && over > 0.005 * equity) raise(here(), over + 0.005 * equity);
  }
  if (changed.has("minCashPct")) {
    const coming = stakes.reduce((n, s) => n + (s.leaving ? s.value : (out.get(s.id) ?? 0) * s.price), 0), short = (r.minCashPct / 100) * equity - cash - coming;
    if (short > 0.0025 * equity) raise(staying(), short + 0.005 * equity);
  }
  return out;
}

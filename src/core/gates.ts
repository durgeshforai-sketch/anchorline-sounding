import { marketOpen, sellBy, session, inNewYork } from "./clock.ts";
import type { Rules } from "./rulebook.ts";
import type { EventKind, Sector } from "./vocabulary.ts";

export interface Check { name: string; ok: boolean; note: string }
export interface Holding { ticker: string; sector: Sector; value: number }
export interface Candidate {
  ticker: string; sector: Sector; event: EventKind; source: string; score: number;
  price: number; bid: number; ask: number; dollarVolume: number; tradable: boolean;
  linkOpens: boolean; linkNote?: string; quoteFound: boolean; reason: string; halted: boolean; benched: boolean; earningsSoon: string | null; resultsChecked?: boolean; priceAgeMin?: number;
}
export interface Desk {
  at: number; equity: number; cash: number; dayPct: number; drawdownPct: number; vix: number | null;
  belowTrend: boolean; firstDay: string; holdings: Holding[]; boughtToday: number; recentTickers: string[];
}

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
  if (d.vix === null || d.vix > r.calmVix || d.belowTrend) { pct /= 2; notes.push(d.vix === null ? "halved because the VIX could not be read" : "halved because markets are nervous"); }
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

import { z } from "zod";
import { inNewYork, newYorkTime, showIST } from "./clock.ts";
import { EVENTS, SECTORS } from "./vocabulary.ts";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const tickers = z.array(z.string().regex(/^[A-Z][A-Z.]{0,5}$/)).max(200);
const sectors = z.array(z.enum(SECTORS));

/** Bounds here are the outer wall: no email can push a rule past them. */
export const Rules = z.object({
  maxPositionPct: z.number().min(1).max(25),
  minCashPct: z.number().min(1).max(100),
  maxHoldDays: z.number().int().min(1).max(10),
  maxOpen: z.number().int().min(0).max(25),
  maxPerSector: z.number().int().min(1).max(25),
  maxSectorPct: z.number().min(5).max(100),
  maxNewPerDay: z.number().int().min(0).max(25),
  fullSizePct: z.number().min(1).max(25),
  smallSizePct: z.number().min(0.5).max(25),
  fullBar: z.number().min(55).max(95),
  smallBar: z.number().min(55).max(95),
  minStopPct: z.number().min(1).max(15),
  maxStopPct: z.number().min(1).max(15),
  targetMultiple: z.number().min(1).max(5),
  dayLossHaltPct: z.number().min(0.5).max(10),
  drawdownHaltPct: z.number().min(1).max(20),
  calmVix: z.number().min(10).max(80),
  minPrice: z.number().min(1).max(1000),
  minDollarVolume: z.number().min(1e6).max(1e10),
  blockedSectors: sectors, onlySectors: sectors,
  blockedTickers: tickers, onlyTickers: tickers,
  blockedEvents: z.array(z.enum(EVENTS)),
  blockedSources: z.array(z.string().max(80)),
  paused: z.boolean(),
  sellAllBy: day.nullable(),
  lastDay: day,
  reportAt: hhmm,
});
export type Rules = z.infer<typeof Rules>;
export type RulePatch = Partial<Rules>;
export const RulePatch = Rules.partial().strict();

export const OPENING_RULES: Rules = {
  maxPositionPct: 10, minCashPct: 5, maxHoldDays: 3, maxOpen: 14, maxPerSector: 4, maxSectorPct: 35,
  maxNewPerDay: 10, fullSizePct: 8, smallSizePct: 5, fullBar: 72, smallBar: 62,
  minStopPct: 2.5, maxStopPct: 6, targetMultiple: 1.5, dayLossHaltPct: 3, drawdownHaltPct: 6, calmVix: 25,
  minPrice: 5, minDollarVolume: 20_000_000,
  blockedSectors: [], onlySectors: [], blockedTickers: [], onlyTickers: [], blockedEvents: [], blockedSources: [],
  paused: false, sellAllBy: null, lastDay: "2026-12-18", reportAt: "19:15",
};

export interface Amendment { id: string; at: number; from: number; until: number | null; patch: RulePatch; by: string; summary: string; mailId?: string }

/** The rules at a moment are the opening rules with every amendment then in force laid over them, in order. */
export function rulesAt(at: number, amendments: Amendment[], opening: Rules = OPENING_RULES): Rules {
  let rules = { ...opening };
  for (const a of [...amendments].sort((x, y) => x.at - y.at))
    if (a.from <= at && (a.until === null || at < a.until)) rules = { ...rules, ...a.patch };
  return settle(rules);
}

/** Keep dependent figures consistent: a purchase can never be sized above the holding limit. */
function settle(r: Rules): Rules {
  const fullSizePct = Math.min(r.fullSizePct, r.maxPositionPct * 0.9);
  return {
    ...r, fullSizePct, smallSizePct: Math.min(r.smallSizePct, fullSizePct),
    smallBar: Math.min(r.smallBar, r.fullBar), maxStopPct: Math.max(r.minStopPct, r.maxStopPct),
  };
}

export const RULE_LABELS: Record<keyof Rules, string> = {
  maxPositionPct: "Most in any one stock", minCashPct: "Cash always kept back", maxHoldDays: "Longest hold, trading days",
  maxOpen: "Most stocks held at once", maxPerSector: "Most stocks in one sector", maxSectorPct: "Most money in one sector",
  maxNewPerDay: "Most purchases in a day", fullSizePct: "Full-size purchase", smallSizePct: "Small purchase",
  fullBar: "Conviction for a full-size purchase", smallBar: "Conviction for a small purchase",
  minStopPct: "Tightest stop-loss", maxStopPct: "Widest stop-loss", targetMultiple: "Profit target, times the stop",
  dayLossHaltPct: "Stop buying after a day's loss of", drawdownHaltPct: "Stop buying after a fall from the peak of",
  calmVix: "Halve purchases when VIX is above", minPrice: "Cheapest share allowed", minDollarVolume: "Least daily trading in the stock",
  blockedSectors: "Sectors not allowed", onlySectors: "Only these sectors", blockedTickers: "Stocks not allowed",
  onlyTickers: "Only these stocks", blockedEvents: "News types ignored", blockedSources: "Sources ignored",
  paused: "New purchases paused", sellAllBy: "Sell everything by", lastDay: "Last day of the pilot", reportAt: "Report sent at (IST)",
};
const PERCENT = new Set(["maxPositionPct", "minCashPct", "maxSectorPct", "fullSizePct", "smallSizePct", "minStopPct", "maxStopPct", "dayLossHaltPct", "drawdownHaltPct"]);

export function showRule(key: keyof Rules, value: unknown): string {
  if (value === null || (Array.isArray(value) && !value.length)) return "none";
  if (Array.isArray(value)) return value.map((v) => String(v).replaceAll("_", " ")).join(", ");
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (key === "minPrice") return `$${value}`;
  if (key === "minDollarVolume") return `$${(Number(value) / 1e6).toFixed(0)} million`;
  if (PERCENT.has(key)) return `${Number(Number(value).toFixed(1))}%`;
  return String(value);
}

export const describeSpan = (a: Pick<Amendment, "from" | "until">) =>
  `from ${showIST(a.from)} IST${a.until ? ` until ${showIST(a.until)} IST` : ""}`;

/** Lines that say what a patch changes, e.g. "Most in any one stock: 10% to 5%". */
export const describePatch = (before: Rules, patch: RulePatch) =>
  (Object.keys(patch) as (keyof Rules)[]).map((k) => `${RULE_LABELS[k]}: ${showRule(k, before[k])} to ${showRule(k, patch[k])}`);

export const endOfDay = (d: string) => newYorkTime(d, "23:59");
export const todayNY = (at: number) => inNewYork(at).day;

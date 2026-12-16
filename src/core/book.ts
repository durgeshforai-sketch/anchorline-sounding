import { inNewYork, istDay, sellBy, tradingDays, type Day } from "./clock.ts";
import type { Evidence } from "./conviction.ts";
import type { Check } from "./gates.ts";
import { OPENING_RULES, rulesAt, type Amendment, type Rules } from "./rulebook.ts";
import { learn, type Grade, type Outcome, type Trust } from "./trust.ts";
import type { EventKind, Sector } from "./vocabulary.ts";
import type { Entry } from "../io/store.ts";

export interface Plan {
  id: string; ref: string; ticker: string; company: string; sector: Sector; event: EventKind; score: number; evidence: Evidence[]; checks: Check[];
  reason: string; quote: string; title: string; link: string; source: string; grade: Grade; publishedAt: number; storyId: string; readBy: string;
  band: "full" | "small"; sizeNote: string; qty: number; limit: number; stop: number; target: number; stopPct: number; spy: number | null;
}
export type How = "target" | "stop" | "time" | "trim" | "instruction" | "end" | "bad_news";
export interface Sale { at: number; qty: number; price: number; how: How }
export interface Trade extends Plan {
  state: "ordered" | "open" | "closed" | "dropped"; orderedAt: number; boughtAt: number | null; buyPrice: number | null; bought: number; held: number;
  sales: Sale[]; closedAt: number | null; how: How | null; pnl: number | null; pnlPct: number | null; marketPct: number | null; excessPct: number | null; dropped: string | null; sellTries: number;
}
export const HOW_LABELS: Record<How, string> = { target: "Reached its profit target", stop: "Hit its stop-loss", time: "Reached the end of its holding time", trim: "Trimmed to stay inside the limit", bad_news: "Sold because bad news followed", instruction: "Sold on Karthik's instruction", end: "Sold because the pilot was ending" };

export interface MailIn { id: string; at: number; from: string; subject: string; body: string; verified: boolean; proof: string; kind: string; outcome: string; reply: string | null }
export interface MailOut { at: number; kind: "report" | "reply" | "alert"; to: string; subject: string; text: string }
export interface NearMiss { storyId: string; ticker: string; at: number; title: string; link: string; score: number; source: string; returnPct: number; excessPct: number }
export interface HotPick { day: Day; ticker: string; score: number; returnPct: number; title: string }
export interface Book {
  trades: Trade[]; amendments: Amendment[]; trust: Map<string, Trust>; mailIn: MailIn[]; mailOut: MailOut[];
  nearMisses: NearMiss[]; hot: HotPick[]; breaches: { at: number; what: string }[];
  sellOrders: { at: number; all: boolean; tickers: string[]; sectors: Sector[]; because?: string; link?: string; mailId?: string }[];
  costs: Map<Day, { usd: number; calls: number; byPurpose: Record<string, number> }>;
}

export const BOOK_KINDS = ["planned", "bought", "dropped", "selling", "sold", "amended", "sell_order", "withdrawn", "mail_in", "mail_out", "near_miss", "hot_pick", "breach", "spend"];

/** The whole state of the pilot, worked out from the journal. Nothing here is stored anywhere else. */
export function readBook(entries: Entry[]): Book {
  const trades = new Map<string, Trade>();
  const b: Book = { trades: [], amendments: [], trust: new Map(), mailIn: [], mailOut: [], nearMisses: [], hot: [], breaches: [], sellOrders: [], costs: new Map() };
  for (const e of entries) {
    const d = e.data, t = d?.tradeId ? trades.get(d.tradeId) : undefined;
    switch (e.kind) {
      case "planned": trades.set(d.id, { ...(d as Plan), state: "ordered", orderedAt: e.at, boughtAt: null, buyPrice: null, bought: 0, held: 0, sales: [], closedAt: null, how: null, pnl: null, pnlPct: null, marketPct: null, excessPct: null, dropped: null, sellTries: 0 }); break;
      case "bought": if (t) Object.assign(t, { state: "open", dropped: null, boughtAt: d.at, buyPrice: d.price, bought: d.qty, held: d.qty, spy: d.spy ?? t.spy }); break;
      case "dropped": if (t) Object.assign(t, { state: "dropped", dropped: d.why }); break;
      case "selling": if (t) t.sellTries++; break;
      case "sold": if (t) {
        t.sales.push({ at: d.at, qty: d.qty, price: d.price, how: d.how }); t.held = Math.max(0, t.held - d.qty);
        if (t.held === 0) {
          const got = t.sales.reduce((s, x) => s + x.qty * x.price, 0), paid = t.bought * t.buyPrice!;
          t.state = "closed"; t.closedAt = d.at; t.how = d.how; t.pnl = got - paid; t.pnlPct = (got / paid - 1) * 100;
          t.marketPct = t.spy && d.spy ? (d.spy / t.spy - 1) * 100 : null; t.excessPct = t.marketPct === null ? null : t.pnlPct - t.marketPct;
        }
      } break;
      case "amended": b.amendments.push({ ...d, at: e.at }); break;
      case "sell_order": b.sellOrders.push({ ...d, at: e.at }); break;
      // Karthik took back an earlier email. What it changed stops now; the record of it stays.
      case "withdrawn": for (const a of b.amendments) if (a.mailId === d.mailId) a.until = Math.min(a.until ?? Infinity, e.at); b.sellOrders = b.sellOrders.filter((s) => s.mailId !== d.mailId); break;
      case "mail_in": b.mailIn.push(d); break;
      case "mail_out": b.mailOut.push({ ...d, at: e.at }); break;
      case "near_miss": b.nearMisses.push({ ...d, at: e.at }); break;
      case "hot_pick": b.hot.push(d); break;
      case "breach": b.breaches.push({ at: e.at, what: d.what }); break;
      case "spend": { const k = istDay(e.at), c = b.costs.get(k) ?? { usd: 0, calls: 0, byPurpose: {} }; c.usd += d.usd; c.calls++; c.byPurpose[d.purpose] = (c.byPurpose[d.purpose] ?? 0) + d.usd; b.costs.set(k, c); } break;
    }
  }
  b.trades = [...trades.values()];
  const outcomes: Outcome[] = [
    ...b.trades.filter((t) => t.state === "closed").map((t) => ({ source: t.source, grade: t.grade, at: t.closedAt!, excessPct: t.excessPct ?? t.pnlPct!, weight: 1, tradeId: t.id, ticker: t.ticker })),
    ...entries.filter((e) => e.kind === "near_miss").map((e) => ({ source: e.data.source, grade: e.data.grade, at: e.at, excessPct: e.data.excessPct, weight: 0.35, ticker: e.data.ticker })),
  ];
  b.trust = learn(outcomes);
  return b;
}

export const currentRules = (b: Book, at: number, opening: Rules = OPENING_RULES) => rulesAt(at, b.amendments, opening);
export const saleDeadline = (boughtAt: number, r: Rules) => sellBy(boughtAt, r.maxHoldDays, [r.lastDay, ...(r.sellAllBy ? [r.sellAllBy] : [])]);

export interface Mark { at: number; equity: number; cash: number; spy: number | null }
export interface DayLine { day: Day; equity: number | null; change: number | null; changePct: number | null; spyPct: number | null; bought: number; completed: number; costUsd: number }

export function measure(b: Book, marks: Mark[], firstDay: Day, lastDay: Day, now: number, start = 100_000) {
  const inside = marks.filter((m) => inNewYork(m.at).day >= firstDay);
  let peak = start, drawdown = 0;
  for (const m of inside) { peak = Math.max(peak, m.equity); drawdown = Math.max(drawdown, (1 - m.equity / peak) * 100); }
  const last = inside.at(-1) ?? marks.at(-1) ?? null, spy0 = inside.find((m) => m.spy)?.spy ?? null, spy1 = inside.findLast((m) => m.spy)?.spy ?? null;
  const closed = b.trades.filter((t) => t.state === "closed"), today = inNewYork(now).day;
  const days: DayLine[] = []; let prev = start, prevSpy = spy0;
  for (const day of tradingDays(firstDay, lastDay)) {
    const end = inside.findLast((m) => inNewYork(m.at).day === day), equity = end?.equity ?? null, spyEnd = inside.findLast((m) => inNewYork(m.at).day === day && m.spy)?.spy ?? null;
    days.push({ day, equity, change: equity === null ? null : equity - prev, changePct: equity === null ? null : (equity / prev - 1) * 100, spyPct: spyEnd && prevSpy ? (spyEnd / prevSpy - 1) * 100 : null,
      bought: b.trades.filter((t) => t.boughtAt && inNewYork(t.boughtAt).day === day).length, completed: closed.filter((t) => inNewYork(t.closedAt!).day === day).length, costUsd: b.costs.get(day)?.usd ?? 0 });
    if (equity !== null) prev = equity; if (spyEnd) prevSpy = spyEnd;
  }
  const equity = last?.equity ?? start, wins = closed.filter((t) => t.pnl! > 0).length;
  return {
    equity, cash: last?.cash ?? start, asOf: last?.at ?? null, totalPct: (equity / start - 1) * 100, total: equity - start,
    spyPct: spy0 && spy1 ? (spy1 / spy0 - 1) * 100 : null, peak, drawdown, belowPeak: (1 - equity / peak) * 100, days, closed, wins,
    open: b.trades.filter((t) => t.state === "open"), today: days.find((d) => d.day === today) ?? null, costUsd: [...b.costs.values()].reduce((s, c) => s + c.usd, 0), marks: inside, start,
  };
}
export type Measures = ReturnType<typeof measure>;

/** What one finished trade taught, in a sentence or two. Worked out from the result, never written by AI. */
export function lesson(b: Book, t: Trade): string {
  if (t.state !== "closed") return "";
  const x = t.excessPct, beat = (x ?? t.pnlPct!) > 0, by = x === null ? "" : `${Math.abs(x).toFixed(1)} points`;
  const what = beat ? (t.pnl! > 0 ? `The news moved the price${by ? `, beating the S&P 500 by ${by}` : ""}.` : "It lost money, but the market fell further, so the news was not at fault.")
    : t.pnl! > 0 ? `It made money, but the market rose more, so the news added nothing${by ? ` (${by} behind)` : ""}.`
    : t.how === "stop" ? "Buyers did not believe the news, and the stop-loss limited the damage." : t.how === "bad_news" ? "Worse news followed, and selling early limited the damage." : `The news did not lift the price${by ? `; it trailed the S&P 500 by ${by}` : ""}.`;
  const s = b.trust.get(t.source), i = s?.history.findIndex((h) => h.tradeId === t.id) ?? -1; if (!s || i < 0) return what;
  const from = Math.round((i ? s.history[i - 1]!.trust : s.start) * 100), to = Math.round(s.history[i]!.trust * 100);
  return `${what} ${from === to ? `Trust in ${t.source} stays at ${to}.` : `Trust in ${t.source} went from ${from} to ${to}.`}`;
}

export interface Verdict { name: string; ok: boolean | null; note: string }
export function readiness(b: Book, m: Measures): Verdict[] {
  const done = m.closed.length;
  return [
    { name: "20 completed trades", ok: done >= 20, note: `${done} so far` },
    { name: "No rule broken", ok: b.breaches.length === 0, note: b.breaches.length ? `${b.breaches.length} recorded` : "none recorded" },
    { name: "Every trade has its news link and reason", ok: b.trades.every((t) => t.link && t.reason.length >= 80), note: `${b.trades.length} trades checked` },
    { name: "Ahead of the S&P 500", ok: m.spyPct === null || !done ? null : m.totalPct > m.spyPct, note: m.spyPct === null || !done ? "too early to say" : `${(m.totalPct - m.spyPct).toFixed(2)} points` },
    { name: "Never fell more than 5% from its peak", ok: m.drawdown < 5, note: `deepest fall ${m.drawdown.toFixed(2)}%` },
  ];
}

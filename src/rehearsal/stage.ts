import { newYorkTime, session, tradingDays, inNewYork } from "../core/clock.ts";
import { CALENDAR } from "../core/economy.ts";
import { readHeadline } from "../core/headlines.ts";
import type { World } from "../engine/context.ts";
import { tick } from "../engine/tick.ts";
import type { Account, Asset, Bar, Broker, Order, Position, Quote, WireItem } from "../io/broker.ts";
import type { Reader, Spend } from "../io/reader.ts";
import type { Letter, Mailbox, Post } from "../io/mail.ts";
import { Store } from "../io/store.ts";
import { KARTHIK, LETTERS, NOISE, PUBLISHERS, SCRIPT, type Line } from "./script.ts";

const seeded = (text: string) => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; }; };
const ALL = [...SCRIPT, ...NOISE];
const when = (l: { day: string; et: string }) => newYorkTime(l.day, l.et);

/** A made-up market: each share wanders a little, jumps on its news, then drifts the way the script says. */
export class RehearsalBroker implements Broker {
  readonly kind = "rehearsal" as const;
  private cash = 100_000; private held = new Map<string, Position>(); private book: Order[] = []; private seq = 0; private yesterday = 100_000;
  private links = new Map<string, { limit?: number; stop?: number; sibling?: string; parent?: string }>();
  private base = new Map<string, { price: number; close: Map<string, number>; walk: number; rnd: () => number; last: number }>();
  constructor(public clock: { now: number }, private site: string) {}

  private of(t: string) { let b = this.base.get(t); if (!b) { const rnd = seeded(`share:${t}`); b = { price: t === "SPY" ? 682 : 18 + rnd() * 210, close: new Map(), walk: 0, rnd, last: 0 }; this.base.set(t, b); } return b; }
  private priceAt(t: string, at: number): number {
    const b = this.of(t);
    if (at > b.last) { b.walk += (b.rnd() - 0.5) * (t === "SPY" ? 0.11 : 0.42) + (t === "SPY" ? 0.004 : 0); b.last = at; }
    let move = b.walk;
    for (const l of ALL) if (l.ticker === t && at >= when(l)) { const hours = Math.max(0, marketHours(when(l), at)); move += l.gap + l.drift * Math.min(1, hours / 11); }
    return Math.round(b.price * (1 + move / 100) * 100) / 100;
  }
  /** Moves the clock on and fills whatever the new prices trigger. */
  step(at: number) {
    this.clock.now = at; const s = session(inNewYork(at).day);
    if (!s || at < s.open || at >= s.close) return;
    for (const o of this.book.filter((x) => x.status === "new")) {
      const p = this.priceAt(o.ticker, at), k = this.links.get(o.id) ?? {};
      if (k.parent && this.book.find((x) => x.id === k.parent)!.status !== "filled") continue;
      const go = o.type === "market" || (o.type === "limit" && (o.side === "buy" ? p <= k.limit! : p >= k.limit!)) || (o.type === "stop" && p <= k.stop!);
      if (go) this.fill(o, o.type === "limit" && o.side === "buy" ? Math.min(p * 1.0005, k.limit!) : o.type === "limit" ? k.limit! : p * 0.9995, at);
    }
    for (const [t, h] of this.held) { h.price = this.priceAt(t, at); h.value = h.price * h.qty; }
  }
  endOfDay() { for (const t of [...this.base.keys()]) this.of(t).close.set(inNewYork(this.clock.now).day, this.priceAt(t, this.clock.now)); this.yesterday = this.equity(); }
  private equity() { return this.cash + [...this.held.values()].reduce((s, h) => s + h.value, 0); }
  private fill(o: Order, price: number, at: number) {
    price = Math.round(price * 100) / 100; Object.assign(o, { status: "filled", filled: o.qty, avg: price, filledAt: at });
    const h = this.held.get(o.ticker);
    if (o.side === "buy") { this.cash -= price * o.qty; this.held.set(o.ticker, { ticker: o.ticker, qty: o.qty, avg: price, price, value: price * o.qty }); }
    else { this.cash += price * o.qty; if (h) { h.qty -= o.qty; h.value = h.qty * price; if (h.qty <= 0) this.held.delete(o.ticker); } const sib = this.book.find((x) => x.id === this.links.get(o.id)?.sibling); if (sib?.status === "new") sib.status = "canceled"; }
  }
  private place(ref: string, ticker: string, side: "buy" | "sell", type: string, qty: number, link: object = {}): Order {
    const o: Order = { id: `R${++this.seq}`, ref, ticker, side, type, status: "new", qty, filled: 0, avg: null, filledAt: null, createdAt: this.clock.now }; this.book.push(o); this.links.set(o.id, link); return o;
  }
  private pair(ref: string, t: string, qty: number, stop: number, target: number, parent?: string) { const a = this.place(`${ref}-up`, t, "sell", "limit", qty, { limit: target, parent }), b = this.place(`${ref}-down`, t, "sell", "stop", qty, { stop, parent, sibling: a.id }); this.links.get(a.id)!.sibling = b.id; return a; }

  async account(): Promise<Account> { return { number: "REHEARSAL", paper: true, equity: this.equity(), cash: this.cash, yesterday: this.yesterday, shorting: false, margin: 1 }; }
  async positions() { return [...this.held.values()].map((h) => ({ ...h })); }
  async orders(ts: string[], after: number) { return this.book.filter((o) => ts.includes(o.ticker) && o.createdAt >= after - 60_000).map((o) => ({ ...o })); }
  async openOrders() { return this.book.filter((o) => o.status === "new").map((o) => ({ ...o })); }
  async findOrder(ref: string) { return this.book.find((o) => o.ref === ref) ?? null; }
  async asset(t: string): Promise<Asset | null> { const l = ALL.find((x) => x.ticker === t); return l ? { ticker: t, name: l.company, tradable: true, exchange: "REHEARSAL" } : null; }
  async quotes(ts: string[]) { const m = new Map<string, Quote>(), at = this.clock.now; for (const t of ts) { const p = this.priceAt(t, at), prev = [...this.of(t).close].filter(([d]) => d < inNewYork(at).day).at(-1)?.[1] ?? this.of(t).price; m.set(t, { price: p, bid: p * 0.9996, ask: p * 1.0004, previousClose: prev, at }); } return m; }
  async bars(t: string, days: number): Promise<Bar[]> { const p = this.of(t).price; return Array.from({ length: days }, (_, i) => ({ day: `bar${i}`, open: p, high: p * 1.011, low: p * 0.989, close: t === "SPY" ? p * 0.985 : p, volume: 1.4e8 / p })); }
  async news(after: number): Promise<WireItem[]> {
    return ALL.flatMap((l, i) => { const at = when(l); const one = (pub: Line["pub"], t: number, title: string) => (t >= after && t <= this.clock.now ? [{ id: `n${i}${pub}`, title, url: `${this.site}/rehearsal/news/${i}${pub[0]}`, body: l.why, tickers: [l.ticker], published: t, publisher: PUBLISHERS[pub].name }] : []); return [...one(l.pub, at, l.title), ...(l.also ? one(l.also, at + 6 * 60_000, l.title.replace(/^(\S+ ?\S*)/, "$1:")) : [])]; });
  }
  async buy(o: { ref: string; ticker: string; qty: number; limit: number; stop: number; target: number }) { const x = this.place(o.ref, o.ticker, "buy", "limit", o.qty, { limit: o.limit }); this.pair(o.ref, o.ticker, o.qty, o.stop, o.target, x.id); return x; }
  async sell(o: { ref: string; ticker: string; qty: number }) { for (const x of this.book) if (x.ticker === o.ticker && x.side === "sell" && x.status === "new") x.status = "canceled"; return this.place(o.ref, o.ticker, "sell", "market", o.qty); }
  async protect(o: { ref: string; ticker: string; qty: number; stop: number; target: number }) { return this.pair(o.ref, o.ticker, o.qty, o.stop, o.target); }
  async cancel(id: string) { const o = this.book.find((x) => x.id === id); if (o?.status === "new") o.status = "canceled"; }
}
function marketHours(from: number, to: number) { let h = 0; for (const d of tradingDays(inNewYork(from).day, inNewYork(to).day)) { const s = session(d)!; h += Math.max(0, Math.min(to, s.close) - Math.max(from, s.open)); } return h / 3_600_000; }

export interface Stage { world: World; broker: RehearsalBroker; sent: Post[]; ticks: number; failures: string[] }

/** Plays 14 to 18 December through the real engine and stops partway through the last session. */
export async function rehearse(site: string, until = newYorkTime("2026-12-18", "12:40"), trouble?: { prepare?: (w: World, broker: RehearsalBroker) => void; skip?: (at: number) => boolean }): Promise<Stage> {
  const clock = { now: newYorkTime("2026-12-14", "06:30") }, store = await Store.open("memory"), broker = new RehearsalBroker(clock, site), sent: Post[] = [];
  const mailbox: Mailbox = {
    address: "pilot@anchorline.example",
    fetch: async (after) => ({ letters: LETTERS.flatMap((l, i): Letter[] => { const at = when(l); return i + 1 > (after ?? 0) && at <= clock.now ? [{ uid: i + 1, messageId: `letter-${i + 1}`, from: l.from, subject: l.subject, body: l.body, at, verified: l.verified, proof: l.verified ? "sender checked" : "not from Karthik's address", automatic: false }] : []; }), lastUid: LETTERS.filter((l) => when(l) <= clock.now).length }),
    send: async (p) => { sent.push(p); },
  };
  const spend = (s: Omit<Spend, "model">) => store.add("spend", { ...s, model: "simulated" }, clock.now);
  const reader = {
    model: "simulated", name: "Simulated reader",
    story: async (s: { title: string; text: string }) => { const l = ALL.find((x) => s.text.includes(x.title)) ?? ALL.find((x) => s.text.includes(x.why) && x.why)!; const r = readHeadline(l.title); await spend({ purpose: "news", usd: 0.0046, tokensIn: 760, tokensOut: 80 }); return { ...r, why: l.why || r.why, strength: Math.max(r.strength, l.strength ?? 0), quote: l.title, by: "ai" as const, ticker: l.ticker }; },
    letter: async () => { throw new Error("rehearsal reads letters by pattern"); },
    answer: async () => { throw new Error("rehearsal answers from records"); },
  } as unknown as Reader;
  const world: World = {
    now: () => clock.now, store, broker, wires: [], reader, mailbox,
    openPage: async (url) => { const l = ALL[parseInt(url.split("/").at(-1)!)]; return { ok: !!l, text: l ? `${l.title}. ${l.why}` : "", note: l ? "opened" : "missing" }; },
    sectorOf: async (t) => ALL.find((l) => l.ticker === t)?.sector ?? "unknown",
    halted: async () => [], vix: async () => ({ day: "2026-12-11", value: 18.4 }), rupees: async () => ({ day: "2026-12-11", value: 92 }), economy: async () => CALENDAR, resultsDue: async () => null,
    config: { firstDay: "2026-12-14", karthik: KARTHIK, owner: null, site, dailyAiBudget: 3, refPrefix: "REH", rehearsal: true, resultsCalendar: true },
  };
  trouble?.prepare?.(world, broker);
  const stage: Stage = { world, broker, sent, ticks: 0, failures: [] };
  const go = async (at: number) => { if (at > until) return; broker.step(at); if (trouble?.skip?.(at)) return; const r = await tick(world, 1e9); stage.ticks++; if (!r.ok) for (const [k, v] of Object.entries(r.steps)) if ((v as { error?: string }).error && !/rehearsal/.test((v as { error: string }).error)) stage.failures.push(`${new Date(at).toISOString()} ${k}: ${(v as { error: string }).error}`); };
  for (const day of tradingDays("2026-12-14", inNewYork(until).day)) {
    for (const t of ["07:00", "08:47", "09:20"]) await go(newYorkTime(day, t));
    const s = session(day)!;
    // Six-minute steps keep the replay quick. With trouble being tested, the last half hour runs every minute, as it does live.
    for (let at = s.open + 60_000; at < s.close; at += (trouble && s.close - at <= 30 * 60_000 ? 1 : 6) * 60_000) await go(at);
    if (s.close <= until) { broker.endOfDay(); await go(s.close + 20 * 60_000); }
  }
  if (inNewYork(until).day > "2026-12-18") await go(until); // the closing report goes out the evening after
  clock.now = until;
  return stage;
}

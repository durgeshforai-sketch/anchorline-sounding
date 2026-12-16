import type { Account, Broker, Order, Position, Quote } from "../io/broker.ts";
import { marketOpen } from "../core/clock.ts";

/**
 * Real prices and real news, pretend orders. Everything that only reads goes to the real broker; everything that would
 * change the account happens here instead, so the whole engine can be tried on a live market without touching it.
 */
export class ShadowBroker implements Broker {
  readonly kind = "shadow" as const;
  private cash: number; private seq = 0; private book: (Order & { limit?: number; stop?: number; parent?: string; sibling?: string })[] = []; private held = new Map<string, { qty: number; avg: number; price: number }>();
  constructor(private real: Broker, start = 100_000, private now: () => number = Date.now) { this.cash = start; }

  quotes = (t: string[]) => this.real.quotes(t); bars = (t: string, d: number) => this.real.bars(t, d); news = (a: number) => this.real.news(a); asset = (t: string) => this.real.asset(t);

  /** Fills whatever the latest real prices would have filled. */
  private async settle() {
    const live = this.book.filter((o) => o.status === "new"), names = [...new Set([...live.map((o) => o.ticker), ...this.held.keys()])];
    if (!names.length || !marketOpen(this.now())) return;
    const q = await this.real.quotes(names);
    for (const [t, h] of this.held) h.price = q.get(t)?.price ?? h.price;
    for (const o of live) {
      const x = q.get(o.ticker); if (!x || o.status !== "new" || (o.parent && this.book.find((b) => b.id === o.parent)?.status !== "filled")) continue;
      if (o.type === "market" || (o.side === "buy" && x.ask <= o.limit!) || (o.side === "sell" && o.type === "limit" && x.bid >= o.limit!) || (o.type === "stop" && x.price <= o.stop!)) this.fill(o, x);
    }
  }
  private fill(o: (typeof this.book)[number], x: Quote) {
    const price = o.side === "buy" ? x.ask : x.bid; Object.assign(o, { status: "filled", filled: o.qty, avg: price, filledAt: this.now() });
    if (o.side === "buy") { this.cash -= price * o.qty; this.held.set(o.ticker, { qty: o.qty, avg: price, price }); return; }
    this.cash += price * o.qty; const h = this.held.get(o.ticker); if (h && (h.qty -= o.qty) <= 0) this.held.delete(o.ticker);
    const s = this.book.find((b) => b.id === o.sibling); if (s?.status === "new") s.status = "canceled";
  }
  private place(o: Partial<(typeof this.book)[number]> & { ref: string; ticker: string; side: "buy" | "sell"; type: string; qty: number }) {
    const made = { id: `S${++this.seq}`, status: "new", filled: 0, avg: null, filledAt: null, createdAt: this.now(), ...o }; this.book.push(made); return made;
  }
  private pair(o: { ref: string; ticker: string; qty: number; stop: number; target: number }, parent?: string) {
    const a = this.place({ ref: `${o.ref}-up`, ticker: o.ticker, qty: o.qty, side: "sell", type: "limit", limit: o.target, parent }), b = this.place({ ref: `${o.ref}-down`, ticker: o.ticker, qty: o.qty, side: "sell", type: "stop", stop: o.stop, parent, sibling: a.id }); a.sibling = b.id; return a;
  }

  async account(): Promise<Account> {
    await this.settle(); const equity = this.cash + [...this.held.values()].reduce((s, h) => s + h.qty * h.price, 0);
    return { number: "SHADOW", paper: true, equity, cash: this.cash, yesterday: 100_000, shorting: false, margin: 1 };
  }
  async positions(): Promise<Position[]> { return [...this.held].map(([ticker, h]) => ({ ticker, qty: h.qty, avg: h.avg, price: h.price, value: h.qty * h.price })); }
  async orders(t: string[], after: number) { return this.book.filter((o) => t.includes(o.ticker) && o.createdAt >= after - 60_000).map((o) => ({ ...o })); }
  async openOrders() { return this.book.filter((o) => o.status === "new").map((o) => ({ ...o })); }
  async findOrder(ref: string) { return this.book.find((o) => o.ref === ref) ?? null; }
  async buy(o: { ref: string; ticker: string; qty: number; limit: number; stop: number; target: number }) { const x = this.place({ ref: o.ref, ticker: o.ticker, qty: o.qty, side: "buy", type: "limit", limit: o.limit }); this.pair(o, x.id); return x; }
  async sell(o: { ref: string; ticker: string; qty: number }) { for (const x of this.book) if (x.ticker === o.ticker && x.side === "sell" && x.status === "new") x.status = "canceled"; return this.place({ ...o, side: "sell", type: "market" }); }
  async protect(o: { ref: string; ticker: string; qty: number; stop: number; target: number }) { return this.pair(o); }
  async cancel(id: string) { const o = this.book.find((x) => x.id === id); if (o?.status === "new") o.status = "canceled"; }
}

import type { Account, Asset, Bar, Broker, Order, Position, Quote, WireItem } from "./broker.ts";

const TRADING = "https://paper-api.alpaca.markets/v2"; // The live-money address is deliberately absent from this codebase.
const DATA = "https://data.alpaca.markets";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (x: unknown) => Number(x ?? 0);

export class AlpacaPaper implements Broker {
  readonly kind = "alpaca-paper" as const;
  constructor(private key: string, private secret: string) {}

  private async call<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const method = init.method ?? "GET";
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try { res = await fetch(url, {
        method, signal: AbortSignal.timeout(8_000),
        headers: { "APCA-API-KEY-ID": this.key, "APCA-API-SECRET-KEY": this.secret, "content-type": "application/json" },
        body: init.body ? JSON.stringify(init.body) : undefined,
      }); } catch (e) { if (method === "GET" && attempt < 1) { await pause(400); continue; } throw e; } // a dropped connection
      if (res.ok) return (res.status === 204 ? null : await res.json()) as T;
      // Only reads are retried here. Orders are retried by the next tick, which first looks them up by reference.
      if (method === "GET" && attempt < 2 && (res.status === 429 || res.status >= 500)) { await pause(600 * (attempt + 1)); continue; }
      const detail = (await res.text()).slice(0, 200);
      throw Object.assign(new Error(`Alpaca ${method} ${new URL(url).pathname} answered ${res.status}: ${detail}`), { status: res.status });
    }
  }
  private async maybe<T>(p: Promise<T>): Promise<T | null> { try { return await p; } catch (e) { if ((e as { status?: number }).status === 404) return null; throw e; } }

  async account(): Promise<Account> {
    const [a, c] = await Promise.all([this.call<any>(`${TRADING}/account`), this.call<any>(`${TRADING}/account/configurations`)]);
    return { number: a.account_number, paper: String(a.account_number).startsWith("PA"), equity: num(a.equity), cash: num(a.cash), yesterday: num(a.last_equity), shorting: !c.no_shorting, margin: num(c.max_margin_multiplier) };
  }
  /** Turns off borrowing and short selling at the broker itself. */
  async lockDown() { await this.call(`${TRADING}/account/configurations`, { method: "PATCH", body: { no_shorting: true, max_margin_multiplier: "1" } }); }

  async positions(): Promise<Position[]> {
    return (await this.call<any[]>(`${TRADING}/positions`)).map((p) => ({ ticker: p.symbol, qty: num(p.qty), avg: num(p.avg_entry_price), price: num(p.current_price), value: num(p.market_value) }));
  }
  private order = (o: any): Order => ({
    id: o.id, ref: o.client_order_id, ticker: o.symbol, side: o.side, type: o.type, status: o.status, qty: num(o.qty), filled: num(o.filled_qty),
    avg: o.filled_avg_price ? num(o.filled_avg_price) : null, filledAt: o.filled_at ? Date.parse(o.filled_at) : null, createdAt: Date.parse(o.created_at),
  });
  private flatten = (list: any[]): Order[] => list.flatMap((o) => [this.order(o), ...(o.legs ?? []).map(this.order)]);
  async orders(tickers: string[], after: number) {
    if (!tickers.length) return [];
    const q = new URLSearchParams({ status: "all", limit: "500", nested: "true", direction: "asc", after: new Date(after - 60_000).toISOString(), symbols: tickers.join(",") });
    return this.flatten(await this.call<any[]>(`${TRADING}/orders?${q}`));
  }
  /** Asked both ways and merged. A bracket's stop and target can be missing from one form of the list, and a missed one blocks every later sale. */
  async openOrders() {
    const lists = await Promise.all(["true", "false"].map((nested) => this.call<any[]>(`${TRADING}/orders?status=open&limit=500&nested=${nested}`)));
    return [...new Map(lists.flatMap(this.flatten).map((o) => [o.id, o])).values()].filter((o) => !["filled", "canceled", "expired", "rejected", "replaced"].includes(o.status));
  }
  async findOrder(ref: string) { const o = await this.maybe(this.call<any>(`${TRADING}/orders:by_client_order_id?client_order_id=${encodeURIComponent(ref)}`)); return o ? this.order(o) : null; }
  async asset(ticker: string): Promise<Asset | null> {
    const a = await this.maybe(this.call<any>(`${TRADING}/assets/${encodeURIComponent(ticker)}`));
    return a && { ticker: a.symbol, name: a.name, tradable: a.tradable && a.status === "active" && a.class === "us_equity" && a.exchange !== "OTC", exchange: a.exchange };
  }

  async quotes(tickers: string[]) {
    const out = new Map<string, Quote>();
    for (let i = 0; i < tickers.length; i += 100) {
      const r = await this.call<Record<string, any>>(`${DATA}/v2/stocks/snapshots?feed=iex&symbols=${tickers.slice(i, i + 100).join(",")}`);
      for (const [t, s] of Object.entries(r)) {
        if (!s?.latestTrade) continue;
        const price = num(s.latestTrade.p), today = new Date().toISOString().slice(0, 10), bid = num(s.latestQuote?.bp), ask = num(s.latestQuote?.ap);
        // Before the open the "daily" bar is still yesterday's, so yesterday's close is in it.
        const previousClose = s.dailyBar?.t?.slice(0, 10) === today ? num(s.prevDailyBar?.c) : num(s.dailyBar?.c ?? s.prevDailyBar?.c);
        // One exchange's quotes can be wide or missing in quiet stocks; fall back to the last trade.
        const sane = bid > 0 && ask > 0 && (ask - bid) / ask < 0.03;
        out.set(t, { price, bid: sane ? bid : price * 0.9985, ask: sane ? ask : price * 1.0015, previousClose: previousClose || price, at: Math.max(Date.parse(s.latestTrade.t), sane ? Date.parse(s.latestQuote?.t) || 0 : 0) });
      }
    }
    return out;
  }
  async bars(ticker: string, days: number): Promise<Bar[]> {
    // Full-market history is free once it is 15 minutes old.
    const q = new URLSearchParams({ timeframe: "1Day", feed: "sip", adjustment: "split", limit: String(days), sort: "desc", start: new Date(Date.now() - (days * 1.6 + 6) * 86_400_000).toISOString(), end: new Date(Date.now() - 16 * 60_000).toISOString() });
    const r = await this.call<any>(`${DATA}/v2/stocks/${encodeURIComponent(ticker)}/bars?${q}`);
    return (r.bars ?? []).map((b: any) => ({ day: b.t.slice(0, 10), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v })).reverse();
  }
  async news(after: number): Promise<WireItem[]> {
    const out: WireItem[] = []; let page: string | null = null;
    for (let i = 0; i < 4; i++) {
      const q = new URLSearchParams({ limit: "50", sort: "desc", start: new Date(after).toISOString(), ...(page ? { page_token: page } : {}) });
      const r = await this.call<any>(`${DATA}/v1beta1/news?${q}`);
      for (const n of r.news ?? []) out.push({ id: `alpaca-${n.id}`, title: n.headline, url: n.url, body: n.summary ?? "", tickers: n.symbols ?? [], published: Date.parse(n.created_at), publisher: n.source?.toLowerCase() === "benzinga" ? "Benzinga" : n.source ?? "Benzinga" });
      page = r.next_page_token ?? null;
      if (!page) break;
    }
    return out;
  }

  async buy(o: { ref: string; ticker: string; qty: number; limit: number; stop: number; target: number }) {
    return this.order(await this.call(`${TRADING}/orders`, { method: "POST", body: {
      symbol: o.ticker, qty: String(o.qty), side: "buy", type: "limit", limit_price: o.limit.toFixed(2), time_in_force: "gtc", order_class: "bracket", client_order_id: o.ref,
      take_profit: { limit_price: o.target.toFixed(2) }, stop_loss: { stop_price: o.stop.toFixed(2) } } }));
  }
  async sell(o: { ref: string; ticker: string; qty: number }) {
    for (const x of (await this.openOrders()).filter((x) => x.ticker === o.ticker && x.side === "sell")) await this.cancel(x.id);
    for (let i = 0; i < 12; i++) {
      if (!(await this.openOrders()).some((x) => x.ticker === o.ticker && x.side === "sell")) break;
      await pause(350);
    }
    return this.order(await this.call(`${TRADING}/orders`, { method: "POST", body: { symbol: o.ticker, qty: String(o.qty), side: "sell", type: "market", time_in_force: "day", client_order_id: o.ref } }));
  }
  async protect(o: { ref: string; ticker: string; qty: number; stop: number; target: number }) {
    return this.order(await this.call(`${TRADING}/orders`, { method: "POST", body: {
      symbol: o.ticker, qty: String(o.qty), side: "sell", type: "limit", time_in_force: "gtc", order_class: "oco", client_order_id: o.ref,
      take_profit: { limit_price: o.target.toFixed(2) }, stop_loss: { stop_price: o.stop.toFixed(2) } } }));
  }
  async cancel(id: string) { try { await this.call(`${TRADING}/orders/${id}`, { method: "DELETE" }); } catch (e) { if (![404, 422].includes((e as { status?: number }).status ?? 0)) throw e; } }
}

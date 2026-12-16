export interface Account { number: string; paper: boolean; equity: number; cash: number; yesterday: number; shorting: boolean; margin: number }
export interface Position { ticker: string; qty: number; avg: number; price: number; value: number }
export interface Order { id: string; ref: string; ticker: string; side: "buy" | "sell"; type: string; status: string; qty: number; filled: number; avg: number | null; filledAt: number | null; createdAt: number }
export interface Quote { price: number; bid: number; ask: number; previousClose: number; at: number }
export interface Bar { day: string; open: number; high: number; low: number; close: number; volume: number }
export interface Asset { ticker: string; name: string; tradable: boolean; exchange: string }
export interface WireItem { id: string; title: string; url: string; body: string; tickers: string[]; published: number; publisher: string }

export interface Broker {
  readonly kind: "alpaca-paper" | "rehearsal" | "shadow";
  account(): Promise<Account>;
  positions(): Promise<Position[]>;
  orders(tickers: string[], after: number): Promise<Order[]>;
  openOrders(): Promise<Order[]>;
  findOrder(ref: string): Promise<Order | null>;
  asset(ticker: string): Promise<Asset | null>;
  quotes(tickers: string[]): Promise<Map<string, Quote>>;
  bars(ticker: string, days: number): Promise<Bar[]>;
  news(after: number): Promise<WireItem[]>;
  /** Buys with a stop-loss and a profit target held at the broker, so the position is protected even if this system stops. */
  buy(o: { ref: string; ticker: string; qty: number; limit: number; stop: number; target: number }): Promise<Order>;
  /** Cancels whatever is protecting the shares, then sells at market. */
  sell(o: { ref: string; ticker: string; qty: number }): Promise<Order>;
  protect(o: { ref: string; ticker: string; qty: number; stop: number; target: number }): Promise<Order>;
  cancel(id: string): Promise<void>;
}

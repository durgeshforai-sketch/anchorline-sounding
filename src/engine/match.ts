import type { Book } from "../core/book.ts";
import type { World } from "./context.ts";

export interface MatchRow { id: string; ticker: string; state: string; ours: { bought: number; price: number | null; sold: number }; broker: { bought: number; price: number | null; sold: number; found: boolean }; problems: string[] }
export interface Match { at: number; rows: MatchRow[]; strays: string[]; agree: number }

/** Sets our own journal beside the broker's records. It only reads, and it trusts neither side: any difference is shown. */
export async function matchBroker(w: World, book: Book): Promise<Match> {
  const tickers = [...new Set(book.trades.map((t) => t.ticker))], first = Math.min(...book.trades.map((t) => t.orderedAt), w.now());
  const [orders, positions] = await Promise.all([tickers.length ? w.broker.orders(tickers, first) : [], w.broker.positions()]);
  const rows = book.trades.map((t): MatchRow => {
    const o = orders.find((x) => x.ref === t.ref), next = Math.min(...book.trades.filter((x) => x.ticker === t.ticker && x.orderedAt > t.orderedAt).map((x) => x.orderedAt), Infinity);
    const sold = orders.filter((x) => x.ticker === t.ticker && x.side === "sell" && x.filled > 0 && x.createdAt >= t.orderedAt - 60_000 && x.createdAt < next).reduce((n, x) => n + x.filled, 0);
    const ours = { bought: t.bought, price: t.buyPrice, sold: t.sales.reduce((n, x) => n + x.qty, 0) }, broker = { bought: o?.filled ?? 0, price: o?.avg ?? null, sold, found: !!o }, problems: string[] = [];
    if (!o && t.state !== "dropped") problems.push("The broker has no order with this reference.");
    if (o && t.state !== "ordered" && ours.bought !== broker.bought) problems.push(`Bought ${ours.bought} here, ${broker.bought} at the broker.`);
    if (ours.price !== null && broker.price !== null && Math.abs(ours.price - broker.price) > 0.011) problems.push("The purchase prices differ.");
    if (ours.sold !== broker.sold) problems.push(`Sold ${ours.sold} here, ${broker.sold} at the broker.`);
    return { id: t.id, ticker: t.ticker, state: t.state, ours, broker, problems };
  });
  const held = new Map<string, number>(); for (const t of book.trades) if (t.state === "open") held.set(t.ticker, (held.get(t.ticker) ?? 0) + t.held);
  const strays = [...new Set([...held.keys(), ...positions.map((p) => p.ticker)])].flatMap((t) => { const a = held.get(t) ?? 0, b = positions.find((p) => p.ticker === t)?.qty ?? 0; return a === b ? [] : [`${t}: ${a} held here, ${b} at the broker.`]; });
  return { at: w.now(), rows, strays, agree: rows.filter((r) => !r.problems.length).length };
}

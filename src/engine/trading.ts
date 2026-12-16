import { CALENDAR, carefulAbout } from "../core/economy.ts";
import { currentRules, readBook, saleDeadline, BOOK_KINDS, type Book, type How, type Plan, type Trade } from "../core/book.ts";
import { inNewYork, marketOpen, SELL_LEAD, nextTradingDay, session, shiftDay, showDay, showIST, tradedMinutes } from "../core/clock.ts";
import { weigh, type Conviction } from "../core/conviction.ts";
import { brackets, checkEntry, shed, sizeEntry, trimFor, type Candidate, type Check, type Desk } from "../core/gates.ts";
import type { Rules } from "../core/rulebook.ts";
import { openingTrust } from "../core/trust.ts";
import { EVENT_INFO, type EventKind, type Sector } from "../core/vocabulary.ts";
import type { Account, Order, Position } from "../io/broker.ts";
import type { Story } from "../io/store.ts";
import { cached, inGroups, pct, usd, type World } from "./context.ts";
import { otherPublishers } from "./reading.ts";

export const loadBook = async (w: World) => readBook(await w.store.entries(BOOK_KINDS));
const DEAD = ["canceled", "expired", "rejected"], NEVER_ARRIVED = "The order never reached the broker.";
/** Purchases given up on as lost. The broker can still turn out to have them. */
const lost = (t: Trade, now: number) => t.state === "dropped" && t.dropped === NEVER_ARRIVED && now - t.orderedAt < 4 * 86_400_000;
const spyNow = async (w: World) => (await w.broker.quotes(["SPY"])).get("SPY")?.price ?? null;

/** Brings the journal level with the broker. The broker's fills are the truth. */
export async function reconcile(w: World) {
  const book = await loadBook(w), live = book.trades.filter((t) => t.state === "ordered" || t.state === "open" || lost(t, w.now()));
  if (!live.length) return { live: 0 };
  const orders = await w.broker.orders([...new Set(live.map((t) => t.ticker))], Math.min(...live.map((t) => t.orderedAt)) - 60_000);
  const selling = await w.store.entries(["selling"]), spy = await spyNow(w), now = w.now(), rules = currentRules(book, now);
  let fills = 0;
  for (const t of live) {
    if (t.state === "dropped") {
      const o = orders.find((x) => x.ref === t.ref); if (!o) continue;
      if (o.filled > 0 && (o.status === "filled" || DEAD.includes(o.status))) { if (await w.store.add("bought", { tradeId: t.id, at: o.filledAt ?? now, qty: o.filled, price: o.avg, spy }, now, `bought:${t.id}`)) fills++; }
      else if (!DEAD.includes(o.status)) await w.broker.cancel(o.id); // too late to want it
      continue;
    }
    if (t.state === "ordered") {
      const o = orders.find((x) => x.ref === t.ref) ?? (await w.broker.findOrder(t.ref));
      if (!o) { if (now - t.orderedAt > 3 * 60_000) await w.store.add("dropped", { tradeId: t.id, why: NEVER_ARRIVED }, now, `dropped:${t.id}`); continue; }
      const done = o.status === "filled" || (DEAD.includes(o.status) && o.filled > 0);
      if (done) { if (await w.store.add("bought", { tradeId: t.id, at: o.filledAt ?? now, qty: o.filled, price: o.avg, spy }, now, `bought:${t.id}`)) fills++; }
      else if (DEAD.includes(o.status)) await w.store.add("dropped", { tradeId: t.id, why: o.status === "rejected" ? "The broker rejected the order." : "The price moved away before the order filled." }, now, `dropped:${t.id}`);
      else if (now - t.orderedAt > 12 * 60_000 || rules.paused) await w.broker.cancel(o.id); // what did fill, if anything, is picked up next minute
      continue;
    }
    const sells = orders.filter((o) => o.ticker === t.ticker && o.side === "sell" && o.filled > 0 && (o.status === "filled" || DEAD.includes(o.status)) && (o.filledAt ?? o.createdAt) >= t.boughtAt! - 1000);
    for (const o of sells.sort((a, b) => (a.filledAt ?? 0) - (b.filledAt ?? 0))) {
      const mine = selling.find((e) => e.data.ref === o.ref);
      const how: How = mine ? mine.data.how : o.type === "limit" ? "target" : "stop";
      if (await w.store.add("sold", { tradeId: t.id, at: o.filledAt ?? now, qty: o.filled, price: o.avg, how, spy }, now, `sold:${o.id}`)) fills++;
    }
  }
  return { live: live.length, fills };
}

export function holdingsOf(book: Book, positions: Position[]) {
  return book.trades.filter((t) => t.state === "open" || t.state === "ordered").map((t) => ({ ticker: t.ticker, sector: t.sector, value: positions.find((p) => p.ticker === t.ticker)?.value ?? (t.state === "ordered" ? t.qty * t.limit : 0) }));
}

async function sellShares(w: World, t: Trade, qty: number, how: How) {
  const ref = `${t.ref}-X${t.sellTries + 1}`, now = w.now();
  // Written down before acting, so a crash between the two can be traced and the reason is never lost.
  await w.store.add("selling", { tradeId: t.id, ref, qty, how }, now, `selling:${ref}`); t.sellTries++;
  await w.broker.sell({ ref, ticker: t.ticker, qty });
}

/** Shares to sell, by trade, so the holdings fit limits Karthik has tightened. */
export function excess(book: Book, positions: Position[], orders: Order[], acct: Account, rules: Rules, now: number) {
  const changed = new Set(book.amendments.filter((a) => a.from <= now && (a.until === null || now < a.until)).flatMap((a) => Object.keys(a.patch)));
  const stakes = book.trades.filter((t) => t.state === "open" && t.held > 0).flatMap((t) => { const p = positions.find((x) => x.ticker === t.ticker); return p ? [{ id: t.id, sector: t.sector, score: t.score, qty: Math.min(t.held, p.qty), value: p.value, price: p.price, leaving: orders.some((o) => o.ticker === t.ticker && o.side === "sell" && o.type === "market") }] : []; });
  return shed(stakes, acct.cash, acct.equity, rules, changed);
}

/** Sells what is due, trims what is too big, and re-protects anything left without a stop. */
export async function tend(w: World, acct: Account | null) {
  const now = w.now(), book = await loadBook(w), rules = currentRules(book, now), open = book.trades.filter((t) => t.state === "open" && t.held > 0);
  if (!open.length || !marketOpen(now)) return { open: open.length };
  const [positions, orders] = await Promise.all([w.broker.positions(), w.broker.openOrders()]), done: string[] = [], failed: string[] = [];
  const over = acct ? excess(book, positions, orders, acct, rules, now) : new Map<string, number>();
  const one = async (t: Trade) => {
      const p = positions.find((x) => x.ticker === t.ticker); if (!p) return; // sold at the broker; the next reconcile records it
      const mine = orders.filter((o) => o.ticker === t.ticker && o.side === "sell");
      if (mine.some((o) => o.type === "market")) return;
      const deadline = saleDeadline(t.boughtAt!, rules);
      const told = book.sellOrders.find((s) => s.at > t.orderedAt && (s.all || s.tickers.includes(t.ticker) || s.sectors.includes(t.sector)));
      const qty = Math.min(t.held, p.qty);
      if (told) { await sellShares(w, t, qty, told.because ? "bad_news" : "instruction"); done.push(`${t.ticker} sold${told.because ? " after bad news" : " on instruction"}`); return; }
      if (now >= deadline) { await sellShares(w, t, qty, inNewYork(now).day >= rules.lastDay ? "end" : "time"); done.push(`${t.ticker} sold on time`); return; }
      const cut = !acct ? 0 : trimFor(p.value, p.price, qty, acct.equity, rules);
      if (cut > 0) { await sellShares(w, t, cut, "trim"); done.push(`${t.ticker} trimmed by ${cut}`); return; }
      const less = Math.min(qty, over.get(t.id) ?? 0);
      if (less > 0) { await sellShares(w, t, less, less === qty ? "instruction" : "trim"); done.push(`${t.ticker}: ${less} of ${qty} sold to fit the new limit`); return; }
      // With no order at the broker and the price already past a line, a new stop would be refused. Sell instead.
      if (!mine.length && p.price > 0 && (p.price <= t.stop || p.price >= t.target)) { const how: How = p.price <= t.stop ? "stop" : "target"; await sellShares(w, t, qty, how); done.push(`${t.ticker} sold past its ${how}`); return; }
      if (!mine.length) { await w.broker.protect({ ref: `${t.ref}-P${now}`, ticker: t.ticker, qty, stop: t.stop, target: t.target }); done.push(`${t.ticker} protected again`); }
  };
  // Several at once: on a busy last day, one after another could outlast the run.
  failed.push(...await inGroups(open, 4, async (t) => { try { await one(t); } catch (e) { throw new Error(`${t.ticker}: ${(e as Error).message}`); } }));
  if (failed.length) throw new Error(failed.join("; "));
  return { open: open.length, done };
}

export async function watchLimits(w: World, acct: Account) {
  const now = w.now(), day = inNewYork(now).day, book = await loadBook(w), rules = currentRules(book, now), found: string[] = [];
  const changedLately = book.amendments.some((a) => now - Math.max(a.at, a.from) < 24 * 3_600_000 && a.patch.maxPositionPct !== undefined);
  const datesMoved = book.amendments.some((a) => now - Math.max(a.at, a.from) < 24 * 3_600_000 && (a.patch.maxHoldDays !== undefined || a.patch.sellAllBy !== undefined || a.patch.lastDay !== undefined));
  if (acct.cash < 0) found.push(`Cash went below zero (${usd(acct.cash)}).`);
  for (const p of await w.broker.positions()) {
    const share = (p.value / acct.equity) * 100;
    if (share > rules.maxPositionPct && !changedLately) found.push(`${p.ticker} reached ${share.toFixed(1)}% of the portfolio, above ${rules.maxPositionPct}%.`);
    const t = book.trades.find((x) => x.ticker === p.ticker && x.state === "open");
    if (t && !datesMoved && now > saleDeadline(t.boughtAt!, rules) + SELL_LEAD * 60_000) found.push(`${p.ticker} was held longer than the ${rules.maxHoldDays} trading days allowed.`);
    if (p.qty < 0) found.push(`${p.ticker} is a short position.`);
    if (!book.trades.some((t) => t.ticker === p.ticker && (t.state === "open" || t.state === "ordered"))) found.push(`${p.ticker} is held but no recorded trade explains it.`);
  }
  for (const what of found) await w.store.add("breach", { what }, now, `breach:${day}:${what.replace(/[\d.,$−]+/g, "")}`);
  return found;
}

const FINAL_AFTER = 90; // market minutes before a story that has not earned its place is let go

export async function assessAndBuy(w: World, acct: Account, real: number) {
  const now = w.now(), day = inNewYork(now).day, book = await loadBook(w), rules = currentRules(book, now);
  const waiting = await w.store.stories(`state='waiting' order by published desc limit 60`);
  if (!marketOpen(now)) return { waiting: waiting.length, note: "market closed" };
  if (!waiting.length) return { waiting: 0 };
  const quotes = await w.broker.quotes([...new Set(["SPY", ...waiting.map((s) => s.ticker!)])]), spy = quotes.get("SPY");
  const marketMove = spy ? (spy.price / spy.previousClose - 1) * 100 : null;
  const [halts, vix, spyBars, positions, marks, releases] = await Promise.all([
    cached(w, "halts", 2, () => w.halted()), cached(w, "vix", 180, () => w.vix()), cached(w, "spy20", 240, () => w.broker.bars("SPY", 20)), w.broker.positions(), w.store.marks(), cached(w, "economy", 5, () => w.economy())]);
  const mean = spyBars?.length ? spyBars.reduce((s, b) => s + b.close, 0) / spyBars.length : null;
  const peak = Math.max(100_000, ...marks.filter((m) => inNewYork(m.at).day >= w.config.firstDay).map((m) => m.equity));
  const desk: Desk = {
    at: now, equity: acct.equity, cash: acct.cash - book.trades.filter((t) => t.state === "ordered").reduce((s, t) => s + t.qty * t.limit, 0),
    dayPct: (acct.equity / acct.yesterday - 1) * 100, drawdownPct: (1 - acct.equity / peak) * 100, vix: vix?.value ?? null, belowTrend: !!(mean && spy && spy.price < mean), release: carefulAbout(releases ?? CALENDAR, now)?.title ?? null, firstDay: w.config.firstDay,
    holdings: holdingsOf(book, positions), boughtToday: book.trades.filter((t) => t.state !== "dropped" && inNewYork(t.orderedAt).day === day).length,
    recentTickers: book.trades.filter((t) => now - t.orderedAt < 36 * 3_600_000).map((t) => t.ticker), marketPct: marketMove,
  };

  const ranked: { s: Story; c: Conviction; others: string[] }[] = [];
  for (const s of waiting) {
    const q = quotes.get(s.ticker!), r = s.detail.reading, trust = book.trust.get(s.publisher)?.trust ?? openingTrust(s.grade), others = await otherPublishers(w, s);
    const c = weigh({ event: s.event as EventKind, strength: r.strength, trust, sourceName: s.publisher, otherPublishers: others, tradedMinutesOld: tradedMinutes(s.published, now), movePct: q ? (q.price / q.previousClose - 1) * 100 : null, marketMovePct: marketMove, rumour: r.rumour });
    s.score = c.score; s.detail.evidence = c.evidence;
    if (q && !s.detail.first) s.detail.first = { at: now, price: q.price, spy: spy?.price ?? null, score: c.score };
    ranked.push({ s, c, others });
  }
  ranked.sort((a, b) => b.c.score - a.c.score);

  const bought: string[] = [];
  for (const { s, c, others } of ranked) {
    const age = tradedMinutes(s.published, now), q = quotes.get(s.ticker!);
    const letGo = async (why: string, checks?: Check[]) => { s.state = c.score >= rules.smallBar - 10 ? "near_miss" : "set_aside"; s.detail.why = why; s.detail.letGoAt = now; if (checks) s.detail.checks = checks; await w.store.saveStory(s); };
    if (!q) { if (age > 30) await letGo("No price available for this stock."); else await w.store.saveStory(s); continue; }
    if (c.score < rules.smallBar) { if (age >= FINAL_AFTER) await letGo(`Conviction reached ${c.score}, below the ${rules.smallBar} needed.`); else await w.store.saveStory(s); continue; }
    if (Date.now() > real) { await w.store.saveStory(s); continue; }
    const t = s.ticker!, asset = await cached(w, `asset:${t}`, 1440, async () => (await w.broker.asset(t)) ?? { ticker: t, name: t, tradable: false, exchange: "" });
    const sector = (await cached<Sector>(w, `sector:${t}`, 10_080, () => w.sectorOf(t))) ?? "unknown";
    const bars = (await cached(w, `bars:${t}`, 720, () => w.broker.bars(t, 15))) ?? [];
    const dollarVolume = bars.length ? bars.reduce((n, b) => n + b.close * b.volume, 0) / bars.length : 0;
    const range = bars.length ? (bars.reduce((n, b) => n + (b.high - b.low) / b.close, 0) / bars.length) * 100 : 3;
    const due = await cached(w, `results:${t}:${day}`, 1440, () => w.resultsDue(t, day, nextTradingDay(day, rules.maxHoldDays)));
    const reason = `${s.detail.reading.why} ${s.publisher} published it at ${showIST(s.published)} IST${others.length ? `, and ${others.join(" and ")} reported it too` : ""}. ${c.evidence.find((e) => e.name === "Price")!.note}. Conviction is ${c.score} out of 100.`;
    const cand: Candidate = { ticker: t, sector, event: s.event as EventKind, source: s.publisher, score: c.score, price: q.price, bid: q.bid, ask: q.ask, dollarVolume, tradable: !!asset?.tradable, linkOpens: s.detail.linkOk, linkNote: s.detail.linkNote, quoteFound: s.detail.quoteOk, reason, halted: !!halts?.includes(t), benched: !!book.trust.get(s.publisher)?.benched, earningsSoon: due, resultsChecked: w.config.resultsCalendar, priceAgeMin: Math.max(0, (now - q.at) / 60_000), movePct: (q.price / q.previousClose - 1) * 100 };
    const checks = checkEntry(cand, desk, rules), failed = checks.filter((x) => !x.ok), size = sizeEntry(cand, desk, rules);
    if (failed.length) {
      const canClear = failed.every((f) => ["Market hours", "Not halted", "Fair price on offer", "Price is current", "Market not in a sharp fall"].includes(f.name)) && age < FINAL_AFTER;
      if (canClear) { s.detail.checks = checks; await w.store.saveStory(s); } else await letGo(`Stopped by: ${failed.map((f) => `${f.name.toLowerCase()} (${f.note})`).join("; ")}.`, checks);
      continue;
    }
    if (size.qty < 1) { await letGo(size.note, checks); continue; }
    const limit = Math.ceil(q.ask * 1.002 * 100) / 100, b = brackets(q.ask, range, rules);
    const id = `T${String(book.trades.length + bought.length + 1).padStart(3, "0")}`;
    const plan: Plan = { id, ref: `${w.config.refPrefix}-${id}-${t}-${now.toString(36).toUpperCase()}`, ticker: t, company: (asset?.name ?? t).replace(/\s+(Common Stock|Class [A-C].*|Ordinary Shares?.*)$/i, ""), sector, event: s.event as EventKind, score: c.score, evidence: c.evidence, checks, reason, quote: s.detail.reading.quote, title: s.title, link: s.url, source: s.publisher, grade: s.grade, publishedAt: s.published, storyId: s.id, readBy: s.detail.reading.by, band: size.band as "full" | "small", sizeNote: size.note, qty: size.qty, limit, stop: b.stop, target: b.target, stopPct: b.stopPct, spy: spy?.price ?? null };
    if (!(await w.store.add("planned", plan, now, `planned:${id}`))) continue; // another run took this number
    s.state = "bought"; s.detail.tradeId = id; s.detail.checks = checks; await w.store.saveStory(s);
    bought.push(t);
    // Counted before the order is sent. If the broker's answer is lost the order may still be live, and another publisher's
    // version of the same story could be next in line.
    desk.cash -= plan.qty * limit; desk.boughtToday++; desk.recentTickers.push(t); desk.holdings.push({ ticker: t, sector, value: plan.qty * limit });
    try { await w.broker.buy({ ref: plan.ref, ticker: t, qty: plan.qty, limit, stop: plan.stop, target: plan.target }); }
    catch (e) {
      const status = (e as { status?: number }).status;
      // A clear "no" ends it. After a timeout the order may exist, so reconcile looks it up by reference.
      if (status && status < 500) await w.store.add("dropped", { tradeId: id, why: (e as Error).message }, now, `dropped:${id}`);
    }
  }
  return { waiting: waiting.length, bought };
}

/** A day later, checks what near misses went on to do, so the pilot learns from trades it did not make. */
export async function lookBack(w: World) {
  const now = w.now(), day = inNewYork(now).day, s = session(day); if (!marketOpen(now)) return {};
  const due = (await w.store.stories(`state='near_miss' and published > ? limit 400`, [now - 8 * 86_400_000])).filter((x) => x.detail.first && !x.detail.after && tradedMinutes(x.detail.first.at, now) >= 385).slice(0, 40);
  if (due.length) {
    const q = await w.broker.quotes([...new Set(["SPY", ...due.map((x) => x.ticker!)])]), spy = q.get("SPY")?.price;
    for (const x of due) {
      const p = q.get(x.ticker!)?.price, f = x.detail.first; if (!p) { x.detail.after = { missing: true }; await w.store.saveStory(x); continue; }
      const returnPct = (p / f.price - 1) * 100, excessPct = returnPct - (f.spy && spy ? (spy / f.spy - 1) * 100 : 0);
      await w.store.add("near_miss", { storyId: x.id, ticker: x.ticker, title: x.title, link: x.url, score: f.score, source: x.publisher, grade: x.grade, returnPct, excessPct }, now, `near:${x.id}`);
      x.detail.after = { returnPct, excessPct }; await w.store.saveStory(x);
    }
  }
  // Mr Anand's idea, kept on paper: all the money in each day's strongest story, held to the close.
  if (s && now >= s.close - 12 * 60_000 && day >= w.config.firstDay && !(await w.store.has(`hot:${day}`))) {
    const today = (await w.store.stories(`score is not null and seen > ?`, [s.open - 20 * 3_600_000])).filter((x) => x.detail.first && inNewYork(x.detail.first.at).day === day).sort((a, b) => b.detail.first.score - a.detail.first.score)[0];
    const p = today && (await w.broker.quotes([today.ticker!])).get(today.ticker!)?.price;
    if (today && p) await w.store.add("hot_pick", { day, ticker: today.ticker, score: today.detail.first.score, returnPct: (p / today.detail.first.price - 1) * 100, title: today.title }, now, `hot:${day}`);
  }
  return { checked: due.length };
}

export const explainDeadline = (t: Trade, r: Rules) => `${showDay(inNewYork(saleDeadline(t.boughtAt!, r)).day)}`;
export { EVENT_INFO, pct, shiftDay };
export type { Order };

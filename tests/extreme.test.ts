// Conditions that should never happen, and sometimes do.
import test from "node:test";
import assert from "node:assert/strict";
import { BOOK_KINDS, readBook, saleDeadline, currentRules } from "../src/core/book.ts";
import { inNewYork, newYorkTime } from "../src/core/clock.ts";
import { tick } from "../src/engine/tick.ts";
import { assessAndBuy, reconcile, tend, watchLimits } from "../src/engine/trading.ts";
import { correspond } from "../src/engine/letters.ts";
import { rehearse, type Stage } from "../src/rehearsal/stage.ts";

const SITE = "http://t", midweek = () => rehearse(SITE, newYorkTime("2026-12-16", "11:00"));
const bookOf = async (s: Stage) => readBook(await s.world.store.entries(BOOK_KINDS));
const openIn = async (s: Stage) => (await bookOf(s)).trades.filter((t) => t.state === "open");
const write = async (s: Stage, body: string) => {
  const sent: string[] = [], at = s.world.now();
  s.world.now = () => at + 600_000;
  s.world.mailbox = { address: "x", fetch: async () => ({ letters: [{ uid: 901, messageId: `<${Math.random()}@x>`, at, from: s.world.config.karthik, subject: "Pilot", body, verified: true, proof: "t", automatic: false }], lastUid: 901 }), send: async (p) => { sent.push(p.text); } };
  await correspond(s.world); return sent.join("\n");
};

/** A few minutes of work: what was still being bought when the email came in fills first, then gets dealt with too. */
const settleDown = async (s: Stage) => { const at = s.world.now(); for (let m = 1; m <= 4; m++) { s.world.now = () => at + m * 60_000; await reconcile(s.world); await tend(s.world, await s.broker.account()); s.broker.step(at + m * 60_000); } await reconcile(s.world); };

test("a missing price is not read as a price of zero", async () => {
  const s = await midweek(), p = (await s.broker.positions())[0]!;
  for (const o of await s.broker.openOrders()) if (o.ticker === p.ticker) await s.broker.cancel(o.id);
  const real = s.broker.positions.bind(s.broker); s.broker.positions = async () => (await real()).map((x) => (x.ticker === p.ticker ? { ...x, price: 0, value: 0 } : x));
  await tend(s.world, await s.broker.account());
  assert.ok(!(await s.broker.openOrders()).some((o) => o.ticker === p.ticker && o.type === "market"), "must not sell on a blank price");
});

test("a broken account reading stops purchases but not sales", async () => {
  for (const bad of [{ equity: NaN }, { equity: 0 }, { cash: NaN }]) {
    const s = await midweek(), real = s.broker.account.bind(s.broker); let sizes: number[] = [];
    s.broker.account = async () => ({ ...(await real()), ...bad });
    const buy = s.broker.buy.bind(s.broker); s.broker.buy = async (o) => { sizes.push(o.qty); return buy(o); };
    const r = await tick(s.world, 1e9);
    assert.deepEqual(sizes, []); assert.match(JSON.stringify(r.steps.account), /error/); assert.ok(!(r.steps.tend as { error?: string }).error);
    assert.ok((await s.world.store.marks()).every((m) => m.equity > 0), "a nonsense value must not reach the chart");
  }
});

test("an order from before a fresh start is never mistaken for a new one", async () => {
  const a = await midweek(), b = await rehearse(SITE, newYorkTime("2026-12-14", "12:00"));
  const one = (await bookOf(a)).trades[0]!; assert.ok(/-[A-Z0-9]{6,}$/.test(one.ref), `reference ${one.ref} needs a part unique to the moment`);
  void b;
});

test("an order the broker found late is adopted, not left unexplained", async () => {
  const s = await midweek(), t = (await openIn(s))[0]!, w = s.world;
  // The same trade, as it would look if the broker had answered "no such order" for three minutes and then filled it.
  const id = "T900"; await w.store.add("planned", { ...t, id, ref: "LATE-1", ticker: "LATE" }, w.now() - 300_000, `planned:${id}`);
  await w.store.add("dropped", { tradeId: id, why: "The order never reached the broker." }, w.now() - 60_000, `dropped:${id}`);
  const real = s.broker.orders.bind(s.broker); s.broker.orders = async (x, y) => [...(await real(x, y)), { id: "L1", ref: "LATE-1", ticker: "LATE", side: "buy", type: "limit", status: "filled", qty: 10, filled: 10, avg: 50, filledAt: w.now(), createdAt: w.now() - 200_000 }];
  await reconcile(w);
  assert.equal((await bookOf(s)).trades.find((x) => x.id === id)!.state, "open");
});

test("a stock still held after its last day is recorded as a broken rule", async () => {
  const s = await midweek(), t = (await openIn(s))[0]!, late = newYorkTime("2026-12-18", "10:00");
  s.world.now = () => late; const r = currentRules(await bookOf(s), late);
  assert.ok(saleDeadline(t.boughtAt!, r) < late);
  assert.match((await watchLimits(s.world, await s.broker.account())).join(" "), new RegExp(`${t.ticker}.*longer`));
});

test("when Karthik raises the cash minimum, enough is sold to reach it", async () => {
  const s = await midweek(), before = await s.broker.account(); assert.ok(before.cash / before.equity < 0.8);
  const reply = await write(s, "Please keep at least 80% in cash from now.");
  assert.match(reply, /sold/i);
  await settleDown(s);
  const after = await s.broker.account(); assert.ok(after.cash / after.equity >= 0.79, `cash is ${(after.cash / after.equity * 100).toFixed(1)}%`);
  const held = (await openIn(s)).length; await settleDown(s);
  assert.equal((await openIn(s)).length, held, "does not keep selling once there");
});

test("when Karthik lowers the number of stocks, the least convincing are sold", async () => {
  const s = await midweek(), open = await openIn(s); assert.ok(open.length > 3, `${open.length} open`);
  await write(s, "Hold no more than 3 stocks."); await settleDown(s);
  const left = await openIn(s), gone = open.filter((t) => !left.some((x) => x.id === t.id));
  assert.equal(left.length, 3); assert.ok(Math.max(...gone.map((t) => t.score)) <= Math.min(...left.map((t) => t.score)));
});

test("a market in free fall stops purchases", async () => {
  const s = await rehearse(SITE, newYorkTime("2026-12-14", "09:40")), real = s.broker.quotes.bind(s.broker); let bought = 0;
  s.broker.quotes = async (t) => { const q = await real(t), x = q.get("SPY"); if (x) q.set("SPY", { ...x, price: x.previousClose * 0.955 }); return q; };
  const buy = s.broker.buy.bind(s.broker); s.broker.buy = async (o) => { bought++; return buy(o); };
  for (let m = 1; m < 90; m++) { const at = newYorkTime("2026-12-14", "09:40") + m * 60_000; s.broker.step(at); await tick(s.world, 1e9); }
  assert.equal(bought, 0);
});

test("a share that has already doubled, or is collapsing on its 'good' news, is not bought", async () => {
  for (const jump of [2, 0.8]) {
    const s = await rehearse(SITE, newYorkTime("2026-12-14", "09:31")), real = s.broker.quotes.bind(s.broker); const bought: string[] = [];
    s.broker.quotes = async (t) => new Map([...(await real(t))].map(([k, x]) => [k, k === "SPY" ? x : { ...x, previousClose: x.price / jump }]));
    const buy = s.broker.buy.bind(s.broker); s.broker.buy = async (o) => { bought.push(o.ticker); return buy(o); };
    for (let m = 1; m < 60; m++) { s.broker.step(newYorkTime("2026-12-14", "09:31") + m * 60_000); await tick(s.world, 1e9); }
    assert.deepEqual(bought, [], `moved to ${jump} times its last close`);
  }
});

test("every share gapping down 15% overnight sells them and stops buying", async () => {
  const s = await midweek(), step = s.broker.step.bind(s.broker), priced = (s.broker as any).priceAt.bind(s.broker); (s.broker as any).priceAt = (t: string, at: number) => priced(t, at) * (t === "SPY" ? 0.92 : 0.85);
  const at = newYorkTime("2026-12-16", "11:05"); let n = (await bookOf(s)).trades.length;
  for (let m = 0; m < 20; m++) { step(at + m * 60_000); const r = await tick(s.world, 1e9); assert.ok(r.ok, JSON.stringify(r.steps)); }
  const b = await bookOf(s); assert.equal(b.trades.filter((t) => t.state === "open").length, 0); assert.equal(b.trades.length, n, "no purchase in a crash");
  assert.ok((await s.broker.account()).cash > 0);
});

test("the exchange closing without warning leaves nothing broken", async () => {
  // The clock says open, but no price moves and no order fills all day.
  const s = await midweek(), at = newYorkTime("2026-12-16", "11:01"), stale = s.world.now(), real = s.broker.quotes.bind(s.broker), count = (await bookOf(s)).trades.length;
  s.broker.quotes = async (t) => new Map([...(await real(t))].map(([k, q]) => [k, { ...q, at: stale - 3_600_000 }]));
  for (let m = 0; m < 290; m += 5) { s.broker.clock.now = at + m * 60_000; const r = await tick(s.world, 1e9); assert.ok(r.ok, JSON.stringify(r.steps)); }
  assert.equal((await bookOf(s)).trades.length, count); const sells = (await s.broker.openOrders()).filter((o) => o.type === "market"); assert.equal(new Set(sells.map((o) => o.ticker)).size, sells.length, "one sale per stock");
});

test("2,000 stories in one minute are worked through without losing the important ones", async () => {
  const s = await rehearse(SITE, newYorkTime("2026-12-14", "09:35")), w = s.world, real = s.broker.news.bind(s.broker), t0 = w.now();
  s.broker.news = async (after) => [...Array.from({ length: 2000 }, (_, i) => ({ id: `flood${i}`, title: `Regional update number ${i} from a trade body`, url: `https://x.example/${i}`, body: "", tickers: [], published: t0 - i * 1000, publisher: "Flood" })), ...(await real(after))];
  const took: number[] = []; for (let m = 1; m <= 12; m++) { s.broker.step(t0 + m * 60_000); const r = await tick(w, 1e9); assert.ok(r.ok, JSON.stringify(r.steps)); took.push(r.took); }
  assert.ok((await bookOf(s)).trades.length > 0); assert.equal((await w.store.stories("state='new' limit 5000")).length, 0); assert.ok(Math.max(...took) < 20_000);
});

test("the AI answering with nonsense never reaches the orders", async () => {
  const bought: string[] = []; let n = 0;
  const s = await rehearse(SITE, newYorkTime("2026-12-14", "09:31"), { prepare: (w) => { w.reader = { name: "Broken", model: "x", story: async () => { n++; if (n % 3 === 0) throw new Error("bad JSON"); return { event: "guidance_raised", strength: n % 2 ? NaN : 1, rumour: false, quote: "words that are not in the article at all", why: "Because.", by: "ai", ticker: "ZZZZ" }; }, letter: async () => { throw new Error("no"); }, answer: async () => "" } as any; } });
  const buy = s.broker.buy.bind(s.broker); s.broker.buy = async (o) => { bought.push(o.ticker); assert.ok(Number.isInteger(o.qty) && o.qty > 0); return buy(o); };
  for (let m = 1; m < 200; m++) { s.broker.step(newYorkTime("2026-12-14", "09:31") + m * 60_000); await tick(s.world, 1e9); }
  assert.ok(n > 3); assert.ok(!bought.includes("ZZZZ"));
  for (const t of (await bookOf(s)).trades) assert.equal(t.readBy, "rules", "only a reading whose quote is real may buy");
});

test("a database that fails one call in forty does not cause a double purchase or a missed sale", async () => {
  let calls = 0;
  const s = await rehearse(SITE, newYorkTime("2026-12-18", "15:58"), { prepare: (w) => { const db = w.store.db as any; for (const k of ["run", "all"]) { const f = db[k].bind(db); db[k] = async (...a: unknown[]) => { if (++calls % 41 === 0) throw new Error("database unreachable"); return f(...a); }; } } });
  assert.ok(calls > 5000); const b = await bookOf(s).catch(() => bookOf(s));
  assert.deepEqual((await s.broker.positions()).map((p) => p.ticker), [], "everything sold by the end");
  assert.equal(b.breaches.length, 0, JSON.stringify(b.breaches)); assert.ok(b.trades.filter((t) => t.state === "closed").length >= 10);
  for (const t of b.trades) assert.equal(b.trades.filter((x) => x.ticker === t.ticker && x.state !== "dropped" && Math.abs(x.orderedAt - t.orderedAt) < 3_600_000).length <= 1, true, `${t.ticker} twice`);
});
void inNewYork; void assessAndBuy;

test("'disregard my last email' puts the rules back, and only once", async () => {
  const s = await midweek(), was = currentRules(await bookOf(s), s.world.now()).maxPositionPct;
  await write(s, "Cap each stock at 3%."); assert.equal(currentRules(await bookOf(s), s.world.now()).maxPositionPct, 3);
  assert.match(await write(s, "Please disregard my last email."), /taken back/); assert.equal(currentRules(await bookOf(s), s.world.now() + 1).maxPositionPct, was);
});

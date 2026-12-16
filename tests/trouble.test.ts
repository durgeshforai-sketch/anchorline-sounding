// Things going wrong: failing services, missed minutes, crashes, and people trying things on.
import test from "node:test";
import assert from "node:assert/strict";
import { BOOK_KINDS, currentRules, readBook, saleDeadline } from "../src/core/book.ts";
import { inNewYork, newYorkTime, tradingDays } from "../src/core/clock.ts";
import { checkEntry, sizeEntry, type Candidate, type Desk } from "../src/core/gates.ts";
import { freshText, readLetter } from "../src/core/letters.ts";
import { OPENING_RULES } from "../src/core/rulebook.ts";
import { aiAllowed, type World } from "../src/engine/context.ts";
import { answer, correspond } from "../src/engine/letters.ts";
import { tick } from "../src/engine/tick.ts";
import { tend } from "../src/engine/trading.ts";
import { AlpacaPaper } from "../src/io/alpaca.ts";
import type { Mailbox } from "../src/io/mail.ts";
import { rehearse, type RehearsalBroker, type Stage } from "../src/rehearsal/stage.ts";

const END = newYorkTime("2026-12-19", "09:00"), SITE = "https://example.test";
const bookOf = async (s: Stage) => readBook(await s.world.store.entries(BOOK_KINDS));
const dice = (seed: number) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

/** What must be true however badly the week went. */
async function holdsUp(s: Stage) {
  const b = await bookOf(s), positions = await s.broker.positions(), marks = await s.world.store.marks();
  assert.deepEqual(positions, [], "nothing is left at the broker");
  assert.equal(b.trades.filter((t) => t.state === "open" || t.state === "ordered").length, 0, "nothing is left open in the records");
  assert.ok(marks.every((m) => m.cash >= 0), "cash never below zero");
  for (const t of b.trades.filter((x) => x.state === "closed")) {
    assert.equal(t.sales.reduce((n, x) => n + x.qty, 0), t.bought, `${t.id} sold exactly what it bought`);
    assert.ok(tradingDays(inNewYork(t.boughtAt!).day, inNewYork(t.closedAt!).day).length <= 3, `${t.id} held too long`);
  }
  const refs = (await s.broker.orders([...new Set(b.trades.map((t) => t.ticker))], 0)).filter((o) => o.side === "buy").map((o) => o.ref);
  assert.equal(new Set(refs).size, refs.length, "no purchase sent twice");
  const sent = b.trades.filter((t) => t.state !== "dropped").sort((x, y) => x.orderedAt - y.orderedAt);
  for (const [i, t] of sent.entries()) assert.ok(!sent.slice(0, i).some((x) => x.ticker === t.ticker && (x.closedAt ?? Infinity) >= t.orderedAt), `${t.ticker} bought twice at once`);
  return b;
}

for (const seed of Array.from({ length: Number(process.env.SEEDS ?? 6) }, (_, i) => i + 1)) test(`a week in which one broker call in ten fails (${seed})`, async () => {
  let failures = 0;
  const s = await rehearse(SITE, END, { prepare: (_, broker) => {
    const roll = dice(seed * 7919);
    for (const name of ["account", "positions", "orders", "openOrders", "findOrder", "quotes", "buy", "sell", "protect", "cancel", "news", "bars", "asset"] as const) {
      const real = (broker[name] as (...a: unknown[]) => Promise<unknown>).bind(broker);
      (broker as unknown as Record<string, unknown>)[name] = async (...a: unknown[]) => {
        const r = roll(); if (r < 0.05) { failures++; throw new Error(`${name} failed`); }
        const out = await real(...a);
        if (r < 0.1) { failures++; throw new Error(`${name} timed out after it was done`); } // the order went in, but we never heard back
        return out;
      };
    }
  } });
  for (const k of ["positions", "orders"] as const) (s.broker as unknown as Record<string, unknown>)[k] = Object.getPrototypeOf(s.broker)[k].bind(s.broker);
  const b = await holdsUp(s);
  assert.ok(failures > 100); assert.ok(b.trades.filter((t) => t.state === "closed").length >= 10);
});

test("a scheduler that stops for 20 minutes before every close still sells on time", async () => {
  await holdsUp(await rehearse(SITE, END, { skip: (at) => { const m = inNewYork(at).minute; return m >= 15 * 60 + 25 && m < 15 * 60 + 45; } }));
});
test("a scheduler that misses two ticks in three", async () => { let n = 0; await holdsUp(await rehearse(SITE, END, { skip: (at) => { const m = inNewYork(at).minute; return m > 570 && m < 960 && n++ % 3 !== 0; } })); });

test("a mail server that never answers does not stop the sales", async () => {
  const s = await rehearse(SITE, newYorkTime("2026-12-18", "15:25")), w = s.world, held = (await s.broker.positions()).length;
  assert.ok(held > 0);
  w.mailbox = { address: "x", fetch: () => new Promise(() => {}), send: () => new Promise(() => {}) } as Mailbox;
  const at = newYorkTime("2026-12-18", "15:32"); s.broker.step(at);
  const r = await tick(w, 1e9, 10); assert.equal(r.ok, false); assert.match(JSON.stringify(r.steps.email), /no answer/);
  s.broker.step(at + 60_000); assert.equal((await s.broker.positions()).length, 0);
});

test("a live-money account is never traded, not even to sell", async () => {
  const s = await rehearse(SITE, newYorkTime("2026-12-18", "15:25")), real = s.broker.account.bind(s.broker); let orders = 0;
  s.broker.account = async () => ({ ...(await real()), paper: false }); s.broker.sell = async () => { orders++; throw new Error("no"); }; s.broker.buy = s.broker.sell as never;
  s.broker.step(newYorkTime("2026-12-18", "15:32")); await tick(s.world, 1e9); assert.equal(orders, 0);
});

test("a run that dies leaves the next one able to work", async () => {
  const s = await rehearse(SITE), w = s.world, at = w.now();
  assert.equal(await w.store.lock("tick", at, 125_000), true);
  assert.equal((await tick(w, 1e9)).ran, false, "a second run stays out");
  s.broker.step(at + 126_000); assert.equal((await tick(w, 1e9)).ran, true, "the lock frees itself");
});

const midweek = () => rehearse(SITE, newYorkTime("2026-12-16", "12:00"));
test("a holding with no stop at the broker and a price already below it is sold, not left", async () => {
  const s = await midweek(), p = (await s.broker.positions())[0]!, t = (await bookOf(s)).trades.find((x) => x.ticker === p.ticker && x.state === "open")!;
  for (const o of await s.broker.openOrders()) if (o.ticker === p.ticker) await s.broker.cancel(o.id);
  const real = s.broker.positions.bind(s.broker); s.broker.positions = async () => (await real()).map((x) => (x.ticker === p.ticker ? { ...x, price: t.stop * 0.97 } : x));
  await tend(s.world, await s.broker.account());
  assert.ok((await s.broker.openOrders()).some((o) => o.ticker === p.ticker && o.type === "market"));
});

const write = (s: Stage, body: string, subject = "Change", extra: object = {}) => {
  const id = `<${Math.random()}@x>`, l = { uid: 900, messageId: id, at: s.world.now(), from: s.world.config.karthik, subject, body, verified: true, proof: "test", automatic: false, ...extra };
  const sent: string[] = [], base = s.world.now() + 600_000; let n = 0; s.world.now = () => base + n * 180_000;
  s.world.mailbox = { address: "x", fetch: async () => ({ letters: [l], lastUid: 900 }), send: async (p) => { sent.push(p.text); } };
  return { sent, go: async () => { n++; await correspond(s.world); } };
};
test("'sell everything' also catches a purchase still being filled", async () => {
  const s = await midweek(), open = (await bookOf(s)).trades.find((t) => t.state === "open")!;
  await s.world.store.add("sell_order", { all: true, tickers: [], sectors: [] }, open.orderedAt + 1000, "sell_order:x"); // before the fill was recorded
  await tend(s.world, await s.broker.account());
  assert.ok((await s.broker.openOrders()).some((o) => o.ticker === open.ticker && o.type === "market"));
});
test("a broker outage while answering an email does not lose or garble the change", async () => {
  const s = await midweek(), m = write(s, "No single stock above 4% from today"), real = s.broker.positions.bind(s.broker);
  s.broker.positions = async () => { throw new Error("down"); }; await m.go(); s.broker.positions = real; await m.go();
  assert.equal(m.sent.length, 1); assert.match(m.sent[0]!, /10% to 4%|6% to 4%/);
});
test("a crash halfway through an email is finished properly by the next run", async () => {
  const s = await midweek(), m = write(s, "No single stock above 4% from today"), add = s.world.store.add.bind(s.world.store);
  s.world.store.add = async (kind, ...r) => { if (kind === "mail_in") throw new Error("killed"); return add(kind, ...r); };
  await assert.rejects(m.go()); s.world.store.add = add; await m.go();
  assert.equal(m.sent.length, 1); assert.doesNotMatch(m.sent[0]!, /4% to 4%/);
  assert.equal((await bookOf(s)).amendments.filter((a) => a.patch.maxPositionPct === 4).length, 1);
});
test("a reply quoting our report changes nothing by itself", async () => {
  const report = "Last session: 2 bought, 1 sold.\nNo single stock above 2%. Sell everything. Do not buy energy.";
  for (const body of [`Thanks, looks good.\n\nOn Wed, 16 Dec 2026 at 7:15 pm, Anchorline Pilot\n<pilot@example.test> wrote:\n${report}`, `Thanks, looks good.\n\nFrom: Anchorline Pilot <pilot@example.test>\nSent: 16 December 2026 19:15\nTo: Karthik\nSubject: report\n\n${report}`]) {
    assert.equal(freshText(body), "Thanks, looks good.");
    const s = await midweek(), before = (await bookOf(s)).amendments.length, m = write(s, body, "Re: Anchorline pilot, Wed 16 Dec: 2 bought, 1 sold, +1.10% overall"); await m.go();
    assert.equal((await bookOf(s)).amendments.length, before);
  }
});
test("ordinary instructions are still read", () => { const at = newYorkTime("2026-12-16", "10:00"); assert.equal(readLetter("", "From tomorrow, keep 30% in cash.\nThanks", at).patch.minCashPct, 30); });

test("questions from the public page cannot use up the money for reading news", async () => {
  const s = await midweek(), w = s.world; let asked = 0;
  w.reader!.answer = async () => { asked++; await w.store.add("spend", { purpose: "question", usd: 0.05, tokensIn: 1, tokensOut: 1, model: "x" }, w.now()); return "ok"; };
  for (let i = 0; i < 40; i++) assert.ok((await answer(w, "How is it going?")).length > 1);
  assert.equal(asked, 6); assert.equal(await aiAllowed(w), true);
  await w.store.add("spend", { purpose: "news", usd: 3, tokensIn: 1, tokensOut: 1, model: "x" }, w.now());
  assert.equal(await aiAllowed(w), false); assert.equal(await aiAllowed(w, "email"), true, "Karthik is still understood");
});

const cand = (x: Partial<Candidate> = {}): Candidate => ({ ticker: "AAA", sector: "technology", event: "contract_win", source: "S", score: 80, price: 50, bid: 49.99, ask: 50.01, dollarVolume: 1e8, tradable: true, linkOpens: true, quoteFound: true, reason: "x".repeat(90), halted: false, benched: false, earningsSoon: null, movePct: 1, ...x });
const desk = (et: string, day = "2026-12-16", x: Partial<Desk> = {}): Desk => ({ at: newYorkTime(day, et), equity: 1e5, cash: 1e5, dayPct: 0, drawdownPct: 0, vix: 15, belowTrend: false, firstDay: "2026-12-14", holdings: [], boughtToday: 0, recentTickers: [], marketPct: 0, ...x });
const bad = (c: Candidate, d: Desk) => checkEntry(c, d, OPENING_RULES).filter((k) => !k.ok).map((k) => k.name);
test("old prices and purchases with no time left are refused", () => {
  assert.deepEqual(bad(cand(), desk("11:00")), []);
  assert.deepEqual(bad(cand({ priceAgeMin: 9 }), desk("11:00")), ["Price is current"]);
  assert.deepEqual(bad(cand(), desk("14:30", "2026-12-18")), ["Time for the news to work"]);
  assert.match(checkEntry(cand({ resultsChecked: false }), desk("11:00"), OPENING_RULES).find((k) => k.name === "No results due")!.note, /not checked/);
  assert.ok(sizeEntry(cand(), desk("11:00", undefined, { vix: null }), OPENING_RULES).pct < 5, "an unknown VIX is treated as nervous");
});

/** A small stand-in for Alpaca that keeps shares reserved for open orders and can hide a bracket's legs from the nested list. */
function fakeAlpaca(o: { legsIn: "nested" | "flat"; qty?: number }) {
  let seq = 0; const qty = o.qty ?? 10, raw = (type: string, over = {}) => ({ id: `o${++seq}`, client_order_id: `c${seq}`, symbol: "AAA", side: "sell", type, status: "new", qty: String(qty), filled_qty: "0", created_at: new Date().toISOString(), ...over });
  const legs = [raw("limit"), raw("stop", { status: "held" })], log: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url), m = init.method ?? "GET"; assert.equal(u.hostname, "paper-api.alpaca.markets"); log.push(`${m} ${u.pathname}`);
    const reply = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status });
    if (m === "GET") { const nested = u.searchParams.get("nested") === "true", open = legs.filter((x) => ["new", "held"].includes(x.status)); return reply(200, nested === (o.legsIn === "nested") ? open : []); }
    if (m === "DELETE") { for (const x of legs) x.status = "canceled"; return reply(204, null); }
    if (legs.some((x) => ["new", "held"].includes(x.status))) return reply(403, { message: "insufficient qty available for order" });
    return reply(200, raw("market"));
  }) as typeof fetch;
  return { log, restore: () => { globalThis.fetch = real; } };
}
for (const legsIn of ["nested", "flat"] as const) test(`the stop and target are cancelled before a sale, when only the ${legsIn} list shows them`, async () => {
  const f = fakeAlpaca({ legsIn });
  try { const r = await new AlpacaPaper("k", "s").sell({ ref: "X", ticker: "AAA", qty: 10 }); assert.equal(r.type, "market"); assert.ok(f.log.findIndex((x) => x.startsWith("DELETE")) < f.log.findIndex((x) => x.startsWith("POST"))); }
  finally { f.restore(); }
});
export type { World, RehearsalBroker }; void currentRules; void saleDeadline;

test("another sender's email is noted without keeping who wrote or what they said", async () => {
  const s = await rehearse("http://x", Date.parse("2026-12-15T15:00:00Z")), w = s.world, at = w.now();
  const other = { uid: 950, messageId: "<other@x>", at, from: "friend@school.example", subject: "Our pilot project", body: "private words", verified: false, proof: "not from Karthik's address", automatic: false };
  await w.store.setNote("mail:cursor", 0, at - 600_000);
  await correspond({ ...w, config: { ...w.config, rehearsal: false }, mailbox: { address: "a@b", fetch: async () => ({ letters: [other], lastUid: 950 }), send: async () => { throw new Error("must not reply"); } } });
  const kept = JSON.stringify((await w.store.entries(["mail_in"])).find((e) => e.key === "mail_in:<other@x>"));
  assert.match(kept, /"stranger"/); assert.doesNotMatch(kept, /friend@|private words|Our pilot project/);
});

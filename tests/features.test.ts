import test from "node:test";
import assert from "node:assert/strict";
import { BOOK_KINDS, lesson, readBook } from "../src/core/book.ts";
import { newYorkTime } from "../src/core/clock.ts";
import { CALENDAR, carefulAbout, isBig } from "../src/core/economy.ts";
import { matchBroker } from "../src/engine/match.ts";
import { tick } from "../src/engine/tick.ts";
import { watch } from "../src/engine/watch.ts";
import { rehearse, type Stage } from "../src/rehearsal/stage.ts";

const book = async (s: Stage) => readBook(await s.world.store.entries(BOOK_KINDS));

test("every trade in the rehearsal matches the broker, and a tampered record does not", async () => {
  const s = await rehearse("http://t"), b = await book(s), m = await matchBroker(s.world, b);
  assert.ok(m.rows.length > 20); assert.deepEqual(m.rows.filter((r) => r.problems.length), []); assert.deepEqual(m.strays, []);
  b.trades.find((t) => t.state === "closed")!.sales[0]!.qty -= 1; b.trades.find((t) => t.state === "open")!.held += 5;
  const bad = await matchBroker(s.world, b); assert.equal(bad.rows.length - bad.agree, 1); assert.equal(bad.strays.length, 1);
});

test("every finished trade has a lesson that agrees with its result", async () => {
  const s = await rehearse("http://t"), b = await book(s), done = b.trades.filter((t) => t.state === "closed");
  for (const t of done) { const l = lesson(b, t); assert.match(l, /Trust in .+ (went from \d+ to \d+|stays at \d+)\.$/); assert.ok(!/NaN|undefined|null/.test(l)); if (t.pnl! < 0) assert.ok(!/^The news moved/.test(l), l); }
  assert.equal(lesson(b, b.trades.find((t) => t.state === "open")!), "");
  assert.ok(s.sent.filter((p) => /Evening Dispatch/.test(p.subject)).some((p) => /Lesson: /.test(p.text) && /Trust in/.test(p.html!)));
});

test("purchases are halved around big economic news and only then", () => {
  const at = (d: string, t: string) => carefulAbout(CALENDAR, newYorkTime(d, t))?.title ?? null;
  assert.match(at("2026-12-17", "08:00")!, /jobless/); assert.match(at("2026-12-17", "10:00")!, /jobless/); assert.equal(at("2026-12-17", "10:45"), null); assert.equal(at("2026-12-18", "10:00"), null);
  const fed = [{ title: "Federal Reserve issues FOMC statement", at: newYorkTime("2026-12-17", "14:00"), url: "x" }];
  assert.ok(carefulAbout(fed, newYorkTime("2026-12-17", "14:30"))); assert.equal(carefulAbout(fed, newYorkTime("2026-12-17", "15:05")), null);
  assert.ok(isBig(fed[0]!.title)); assert.ok(isBig("GDP, (Second Estimate) and Corporate Profits, 3rd Quarter 2026")); assert.ok(!isBig("GDP by County and Personal Income by County, 2025")); assert.ok(!isBig("Minutes of the Board's discount rate meetings"));
});

test("a stall is reported once, to the owner only, and the next run carries on", async () => {
  const s = await rehearse("http://t", newYorkTime("2026-12-16", "11:00")), w = s.world, at = w.now(), before = s.sent.length;
  w.config.owner = "owner@example.test";
  assert.equal((await watch(w)).alerted, null);
  w.now = () => at + 10 * 60_000; assert.equal((await watch(w)).alerted, null, "ten minutes is not a stall");
  w.now = () => at + 25 * 60_000; const r = await Promise.all([watch(w), watch(w), watch(w)]);
  assert.equal(r.filter((x) => x.alerted).length, 1); assert.equal(s.sent.length, before + 1); assert.equal(s.sent.at(-1)!.to, "owner@example.test");
  assert.equal((await tick(w, 1e9)).ok, true); assert.equal(s.sent.filter((p) => p.to === "owner@example.test").length, 1);
  w.now = () => newYorkTime("2026-12-16", "22:00"); assert.equal((await watch(w)).alerted, null, "a closed market is not a stall");
  w.now = () => newYorkTime("2026-12-19", "11:00"); assert.equal((await watch(w)).alerted, null, "nor is a weekend");
});

test("five failed runs in a row are reported", async () => {
  const s = await rehearse("http://t", newYorkTime("2026-12-16", "11:00")), w = s.world, at = w.now(); w.config.owner = "owner@example.test";
  for (let i = 1; i <= 5; i++) await w.store.db.run(`insert into ticks(at,took,ok,detail) values(?,?,?,?)`, [at + i * 60_000, 1, 0, JSON.stringify({ account: { error: "broker down" } })]);
  w.now = () => at + 6 * 60_000; assert.match((await watch(w)).alerted!, /last five runs/); assert.match(s.sent.at(-1)!.text, /broker down/); assert.equal((await watch(w)).alerted, null);
});

test("a publisher that turns programs away does not cost a trade, but a missing page still does", async () => {
  const { linkState: l } = await import("../src/engine/reading.ts"), ok = (source: string, note: string, url = "https://www.marketscreener.com/a") => l({ source, url }, { ok: false, note }).linkOk;
  assert.ok(ok("alpaca", "www.marketscreener.com answered 403")); assert.ok(ok("businesswire", "The operation was aborted due to timeout")); assert.ok(ok("businesswire", "www.businesswire.com answered 403"));
  for (const [s, n] of [["alpaca", "x.com answered 404"], ["alpaca", "x.com answered 500"], ["alpaca", "The operation was aborted due to timeout"], ["alpaca", "not a public address"], ["finnhub", "x.com answered 403"]]) assert.ok(!ok(s!, n!), `${s} ${n}`);
  assert.ok(!ok("alpaca", "x answered 403", "http://x.com/a"));
});

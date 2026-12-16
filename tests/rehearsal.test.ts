import test from "node:test";
import assert from "node:assert/strict";
import { measure, readBook, BOOK_KINDS, currentRules, saleDeadline } from "../src/core/book.ts";
import { newYorkTime, tradingDays, inNewYork } from "../src/core/clock.ts";
import { correspond } from "../src/engine/letters.ts";
import { rehearse } from "../src/rehearsal/stage.ts";

test("a full pilot week runs unattended and keeps every rule", async () => {
  const t0 = Date.now(), s = await rehearse("https://example.test", newYorkTime("2026-12-19", "09:00"));
  const b = readBook(await s.world.store.entries(BOOK_KINDS)), marks = await s.world.store.marks(), m = measure(b, marks, "2026-12-14", "2026-12-18", s.world.now());
  if (process.env.SHOW) { console.log(Date.now() - t0, "ms", s.ticks, "ticks"); for (const t of b.trades) console.log(t.id, t.ticker, t.state, t.score, t.source, t.band, t.how, t.pnlPct?.toFixed(2), t.dropped ?? ""); console.log(m.equity, m.totalPct, m.spyPct, m.drawdown, m.closed.length, b.breaches, [...b.trust.values()].map((x) => [x.source, x.trust.toFixed(2), x.right, x.wrong, x.benched])); for (const p of s.sent) console.log("\n=====", p.subject, "\n" + p.text); for (const x of await s.world.store.stories("state in ('near_miss','set_aside') limit 60")) console.log(x.state, x.score, x.ticker, x.title, "|", x.detail.why); }
  assert.deepEqual(s.failures, []);
  assert.ok(m.closed.length >= 20, `${m.closed.length} completed`);
  assert.equal(m.open.length, 0, "everything is sold by the end");
  assert.deepEqual(b.breaches, []);
  assert.ok(marks.every((x) => x.cash >= 0));
  for (const t of b.trades.filter((x) => x.state === "closed")) {
    assert.ok(t.link.startsWith("https://") && t.reason.length >= 80 && t.quote);
    assert.ok(tradingDays(inNewYork(t.boughtAt!).day, inNewYork(t.closedAt!).day).length <= 3, `${t.id} held too long`);
    assert.ok(t.closedAt! <= saleDeadline(t.boughtAt!, currentRules(b, t.closedAt!)) + 15 * 60_000);
    assert.equal(t.sales.reduce((n, x) => n + x.qty, 0), t.bought);
  }
  assert.equal(b.amendments.length, 1, "only Karthik's verified change counts");
  assert.equal(b.amendments[0]!.patch.maxPositionPct, 6);
  assert.deepEqual(b.amendments[0]!.patch.blockedSectors, ["energy"]);
  const after = b.trades.filter((t) => t.orderedAt > b.amendments[0]!.at);
  assert.ok(after.every((t) => (t.qty * t.limit) / m.equity < 0.06 && t.sector !== "energy"));
  assert.equal(s.sent.filter((p) => /Anchorline pilot,/.test(p.subject)).length, 6, "five evening reports and a closing one");
  assert.equal(new Set(b.trades.map((t) => t.ref)).size, b.trades.length);
});

test("a reply that cannot be sent is retried without applying the change twice", async () => {
  const s = await rehearse("https://example.test"), w = s.world, before = (await w.store.entries(["amended"])).length;
  let down = true; const out: string[] = [], at = w.now();
  const letter = { uid: 999, messageId: "<retry@x>", at, from: w.config.karthik, subject: "Limit", body: "No single stock above 5% from today", verified: true, proof: "test", automatic: false };
  w.mailbox = { address: "pilot@example.test", fetch: async (after) => ({ letters: (after ?? 0) < 999 ? [letter] : [], lastUid: 999 }), send: async (p) => { if (down) throw new Error("mail is down"); out.push(p.text); } };
  let clock = at + 600_000; w.now = () => clock;
  await assert.rejects(correspond(w), /mail is down/);
  down = false; clock += 600_000; await correspond(w); clock += 600_000; await correspond(w);
  assert.equal((await w.store.entries(["amended"])).length, before + 1);
  assert.equal(out.length, 1); assert.match(out[0]!, /Done/); assert.match(out[0]!, /5%/);
});

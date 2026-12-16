import test from "node:test";
import assert from "node:assert/strict";
import { selfCheck } from "../src/core/selfcheck.ts";
import { proveSender } from "../src/io/mail.ts";
import { parseRss } from "../src/io/wires.ts";

for (const c of selfCheck()) test(`${c.group}: ${c.says}`, () => assert.deepEqual(c.got, c.want));

test("a forged From line is not believed", () => {
  const k = "squad_1@pg27.mesaschool.co";
  assert.equal(proveSender(k, ["mx.google.com; dkim=pass header.i=@pg27.mesaschool.co; spf=pass; dmarc=pass"], k).ok, true);
  assert.equal(proveSender(k, ["mx.google.com; spf=pass smtp.mailfrom=someone@evil.example; dkim=pass header.i=@evil.example"], k).ok, false);
  assert.equal(proveSender(k, ["mx.google.com; dkim=pass header.i=@pg27.mesaschool.co; dmarc=fail"], k).ok, false);
  assert.equal(proveSender(k, ["evil.example; dmarc=pass", "mx.google.com; dmarc=pass"], k).ok, false);
  assert.equal(proveSender("karthik@other.example", ["mx.google.com; dmarc=pass"], k).ok, false);
  assert.equal(proveSender(k, [], k).ok, false);
});
test("feed items with odd dates and CDATA are read", () => {
  const [i] = parseRss(`<rss><item><title><![CDATA[A &amp; B wins]]></title><link>https://x.example/1</link><pubDate>Wed, 16 Dec 2026 09:07:00 UT</pubDate><description>x</description></item></rss>`);
  assert.equal(i!.title, "A & B wins"); assert.equal(i!.published, Date.parse("2026-12-16T09:07:00Z"));
});

test("a rating is never a reason to buy the firm that gave it, nor is a kept Hold", async () => {
  const { weakRating: w } = await import("../src/core/headlines.ts");
  assert.ok(w("Moody's Ratings Upgrades First Horizon Corporation's Long-Term Issuer Rating", "MCO"));
  assert.ok(w("Morgan Stanley Maintains Elbit Systems Hold Rating and Raises Price Target", "ESLT"));
  for (const [t, k] of [["Mizuho Initiates Coverage on AppLovin With Outperform Rating", "APP"], ["Morgan Stanley upgraded to Buy at Citigroup", "MS"], ["Wells Fargo Upgrades Shift4 Payments to Overweight", "FOUR"], ["Goldman Sachs raises dividend 10%", "GS"], ["Stephens Upgrades East West Bancorp to Overweight From Equalweight", "EWBC"]]) assert.equal(w(t!, k!), null, t);
});

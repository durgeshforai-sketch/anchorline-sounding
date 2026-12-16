/** Pulls every public feed once and shows what the headline screen makes of it. Places no orders, stores nothing. */
import { readHeadline } from "../src/core/headlines.ts";
import { EVENT_INFO } from "../src/core/vocabulary.ts";
import { haltedTickers, latestVix, openPage, publicWires, rupeesPerDollar, sectorOf } from "../src/io/wires.ts";
const env = process.env, now = Date.now();
for (const w of publicWires(env)) {
  if (w.needs && !env[w.needs]) { console.log(`${w.name}: skipped, needs ${w.needs}`); continue; }
  try {
    const items = await w.pull(now - 20 * 3_600_000, now), good = items.filter((i) => EVENT_INFO[readHeadline(i.title, i.body).event].buyable);
    console.log(`${w.name}: ${items.length} items, ${items.filter((i) => i.tickers.length).length} with tickers, ${good.length} promising`);
    for (const g of good.slice(0, 6)) { const p = g.tickers.length ? null : await openPage(g.url, env); console.log("   ", readHeadline(g.title).event, g.tickers.join(",") || `(page ${p?.ok ? "opened" : p?.note})`, g.title.slice(0, 100)); }
  } catch (e) { console.log(`${w.name}: FAILED ${(e as Error).message}`); }
}
console.log("halted:", (await haltedTickers()).length, "VIX:", await latestVix(), "INR:", await rupeesPerDollar(), "sectors:", await Promise.all(["AAPL", "JPM", "XOM", "PFE", "CAT"].map(sectorOf)));

// Runs the real engine on the live market with pretend orders: npm run shadow -- 30   (minutes)
// Nothing reaches the Alpaca account and no email is sent. Records are kept in memory and shown at the end.
import { tick } from "../src/engine/tick.ts";
import { AlpacaPaper } from "../src/io/alpaca.ts";
import type { Mailbox } from "../src/io/mail.ts";
import { Store } from "../src/io/store.ts";
import { ShadowBroker } from "../src/rehearsal/shadow.ts";
import { connect } from "../src/world.ts";

const minutes = Number(process.argv[2] ?? 10), e = process.env;
if (!e.ALPACA_KEY_ID || !e.ALPACA_SECRET_KEY) { console.log("Fill in the Alpaca keys in .env first."); process.exit(1); }
const unsent: string[] = [];
const mailbox: Mailbox = { address: "shadow@localhost", fetch: async () => ({ letters: [], lastUid: 0 }), send: async (p) => { unsent.push(p.text); console.log(`\n--- would send to ${p.to}: ${p.subject}\n`); } };
const w = connect(await Store.open("memory"), new ShadowBroker(new AlpacaPaper(e.ALPACA_KEY_ID, e.ALPACA_SECRET_KEY)), mailbox);
for (let i = 0; i < minutes; i++) {
  const began = Date.now(), r = await tick(w);
  console.log(new Date().toTimeString().slice(0, 8), `${r.took}ms`, r.ok ? "ok" : "PROBLEM", JSON.stringify(Object.fromEntries(Object.entries(r.steps).map(([k, v]) => [k, (v as any).error ? `ERROR ${(v as any).error}` : (v as any).did ?? v]))));
  if (i < minutes - 1) await new Promise((ok) => setTimeout(ok, Math.max(0, 60_000 - (Date.now() - began))));
}
console.log("\nSTORIES", JSON.stringify(await w.store.db.all("select source, state, count(*) n from stories group by 1,2 order by 1,2")));
console.log("\nWEIGHED");
for (const s of await w.store.stories("score is not null or state='waiting' order by score desc limit 40")) console.log(s.score, s.state, s.ticker, s.event, "|", s.publisher, "|", s.title.slice(0, 100), "|", s.detail.why ?? "", "|", s.detail.reading?.by);
console.log("\nTRADES"); for (const x of await w.store.entries(["planned", "bought", "dropped", "sold", "breach"])) console.log(x.kind, JSON.stringify({ ...x.data, evidence: undefined, checks: undefined }));
console.log("\nERRORS", JSON.stringify(await w.store.db.all("select key, value from notes where key like 'error:%'")));
console.log("\nAI", JSON.stringify((await w.store.db.all("select count(*) n, sum(json_extract(data,'$.usd')) usd from journal where kind='spend'"))[0]));

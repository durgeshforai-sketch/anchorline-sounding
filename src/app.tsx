import { showIST } from "./core/clock.ts";
import { Hono, type Context } from "hono";
import { HOW_LABELS } from "./core/book.ts";
import { inNewYork, marketOpen } from "./core/clock.ts";
import { answer } from "./engine/letters.ts";
import { writeReport } from "./engine/report.ts";
import { tick } from "./engine/tick.ts";
import { watch } from "./engine/watch.ts";
import { ALL_LINES } from "./rehearsal/index.ts";
import { doctype, Frame, type View } from "./web/frame.tsx";
import { About, Anand, Committee, Family, health, look, MatchPage, OneTrade, Reading, RulesPage, Running, Sources, Tonight, Trades, type Seen } from "./web/pages.tsx";
import { FAMILIES, familyKey, keyMatches, world } from "./world.ts";

export const app = new Hono();

app.use("*", async (c, next) => {
  await next();
  c.header("x-content-type-options", "nosniff"); c.header("referrer-policy", "strict-origin-when-cross-origin"); c.header("x-frame-options", "SAMEORIGIN");
  c.header("content-security-policy", c.res.headers.get("content-security-policy") ?? "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
});

async function page(c: Context, title: string, view: View, body: (s: Seen) => unknown, status: 200 | 404 = 200) {
  const s = await look(await world());
  const bad = view === "karthik" && !s.w.config.rehearsal ? (await health(s)).filter((h) => h.ok === false && ["Runs every minute", "Last run had no errors", "Evening report sent", "Permanent storage", "Mailbox"].includes(h.name)) : [];
  const inner = await body(s);
  return c.html(doctype(<Frame title={title} path={c.req.path} view={view} rehearsal={s.w.config.rehearsal} asOf={s.m.asOf} alarm={bad.length ? bad.map((b) => `${b.name}: ${b.note}`).join(". ") : null}>{inner as never}</Frame>), status);
}

app.get("/", (c) => page(c, "Tonight", "karthik", Tonight));
app.get("/trades", (c) => page(c, "Trades", "karthik", Trades));
app.get("/trades/match", (c) => page(c, "Match with the broker", "karthik", MatchPage));
app.get("/trades/:id", async (c) => {
  const id = c.req.param("id").toUpperCase(), t = (await look(await world())).book.trades.find((x) => x.id === id);
  return t ? page(c, `${t.ticker} ${t.id}`, "karthik", (s) => OneTrade(s, t)) : missing(c, `There is no trade ${id}.`);
});
app.get("/reading", (c) => page(c, "Reading", "karthik", Reading));
app.get("/sources", (c) => page(c, "Sources", "karthik", Sources));
app.get("/rules", (c) => page(c, "Rules", "karthik", RulesPage));
app.get("/running", (c) => page(c, "Running", "karthik", Running));
app.get("/anand", (c) => page(c, "Summary for Mr Anand", "anand", Anand));
app.get("/committee", (c) => page(c, "Committee report", "anand", Committee));
app.get("/about", (c) => page(c, "How it works", "none", About));
app.get("/report", (c) => page(c, "Report preview", "karthik", async (s) => { const r = await writeReport(s.w); return <><section class="lead"><h1>The evening report, if it went out now</h1><p><a href="/report/email">See it as the email Karthik receives</a></p></section><section class="card dispatch"><header><p>{r.subject}</p><small>{showIST(s.now)} IST</small></header><pre>{r.text}</pre></section></>; }));
app.get("/report/email", async (c) => { const r = await writeReport(await world()); c.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"); return c.html(r.html); });
app.get("/family/:code", (c) => {
  const f = FAMILIES.find((x) => x.code === c.req.param("code").toUpperCase());
  return f && keyMatches(c.req.query("key"), familyKey(f.code)) ? page(c, f.name, "family", (s) => Family(s, f)) : missing(c, "This family page needs its private link. Ask Anchorline for yours.");
});
app.get("/rehearsal/news/:id", async (c) => {
  const w = await world(), m = /^(\d+)([a-z])$/.exec(c.req.param("id")), l = m && w.config.rehearsal ? ALL_LINES[Number(m[1])] : undefined;
  return l ? page(c, "Rehearsal story", "none", () => <section class="lead"><h1>{l.title}</h1><p>{l.why || "No further detail."}</p><p class="after">This story was written for the rehearsal. The company and the publisher do not exist.</p></section>) : missing(c, "That story does not exist.");
});
const missing = (c: Context, why: string) => page(c, "Not found", "none", () => <section class="lead"><h1>Nothing here.</h1><p>{why} <a href="/">Go to the overview</a></p></section>, 404);
app.notFound((c) => missing(c, "That page does not exist."));

// A public question box can be leaned on, so each visitor and the site as a whole are limited.
const asked = new Map<string, number[]>();
app.post("/ask", async (c) => {
  const who = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local", now = Date.now(), recent = (asked.get(who) ?? []).filter((t) => now - t < 600_000);
  if (asked.size > 5000) asked.clear();
  if (recent.length >= 12) return c.json({ answer: "That is a lot of questions in a short time. Try again in ten minutes." }, 429);
  asked.set(who, [...recent, now]);
  const q = String((await c.req.parseBody()).q ?? "").trim().slice(0, 300);
  if (!q) return c.json({ answer: "Type a question first." }, 400);
  const a = await answer(await world(), q);
  return c.req.header("accept")?.includes("json") ? c.json({ answer: a }) : page(c, "Answer", "karthik", () => <section class="lead"><h1>{q}</h1><p>{a}</p><p><a href="/">Back</a></p></section>);
});

app.get("/trades.csv", async (c) => {
  const s = await look(await world()), cell = (v: unknown) => { const t = String(v ?? ""), safe = /^[=+@\t\r]/.test(t) || (/^-/.test(t) && Number.isNaN(Number(t))) ? `'${t}` : t; return `"${safe.replace(/"/g, '""')}"`; }, iso = (t: number | null) => (t ? new Date(t).toISOString() : "");
  const rows = s.book.trades.map((t) => [t.id, t.ref, t.state, t.ticker, t.company, t.sector, t.event, t.score, t.source, t.title, t.link, t.reason, iso(t.boughtAt), t.bought, t.buyPrice, iso(t.closedAt), t.sales.length && t.state === "closed" ? (t.sales.reduce((n, x) => n + x.price * x.qty, 0) / t.bought).toFixed(4) : "", t.how ? HOW_LABELS[t.how] : t.dropped ?? "", t.pnl?.toFixed(2), t.pnlPct?.toFixed(3), t.excessPct?.toFixed(3)].map(cell).join(","));
  c.header("content-type", "text/csv; charset=utf-8"); c.header("content-disposition", `attachment; filename="anchorline-${s.w.config.rehearsal ? "rehearsal-" : ""}trades.csv"`);
  return c.body(["trade,order_ref,state,ticker,company,sector,news_type,conviction,source,headline,link,reason,bought_at,shares,buy_price,sold_at,sell_price,how_it_ended,profit_usd,profit_pct,against_sp500_pct", ...rows].join("\n"));
});

let defer: (p: Promise<unknown>) => void = () => {};
/** On Vercel, work that outlives the reply has to be handed over explicitly. */
export const setDefer = (f: typeof defer) => { defer = f; };
app.all("/api/tick", async (c) => {
  const want = process.env.TICK_SECRET, given = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!keyMatches(given, want)) return c.json({ error: want ? "wrong key" : "TICK_SECRET is not set" }, 401);
  const w = await world(); if (w.config.rehearsal) return c.json({ ran: false, note: "Rehearsal only. Going live needs the paper account and GO_LIVE=yes." });
  const work = tick(w);
  if (c.req.query("wait")) return c.json(await work);
  defer(work.catch((e) => console.error("tick failed", e))); // schedulers give up after 30 seconds; a run can take longer
  return c.json({ started: true }, 202);
});
/**
 * The scheduler calls this every minute, and GitHub every few. It needs no key: all it can do is report a stall once and start
 * the run that is due. Calling it faster changes nothing, because runs stay a minute apart and never overlap.
 */
app.all("/api/watch", async (c) => {
  const w = await world(); if (w.config.rehearsal) return c.json({ mode: "rehearsal" });
  const r = await watch(w), overdue = r.lastRunMin === null || r.lastRunMin >= 0.75;
  if (overdue) defer(tick(w).catch((e) => console.error("tick failed", e)));
  return c.json({ lastRunMin: r.lastRunMin === null ? null : Math.round(r.lastRunMin), started: overdue, alerted: !!r.alerted });
});
app.get("/api/health", async (c) => { const s = await look(await world()), hs = await health(s); return c.json({ mode: s.w.config.rehearsal ? "rehearsal" : "live", day: inNewYork(s.now).day, marketOpen: marketOpen(s.now), checks: hs }); });

app.onError((e, c) => { console.error(e); return c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Anchorline pilot</title><link rel="stylesheet" href="/site.css"><main><section class="lead"><h1>This page could not be loaded.</h1><p>The records are safe, and trading runs separately from these pages. Reload in a minute.</p></section></main>`, 500); });

import { currentRules, HOW_LABELS, lesson, measure, readiness, saleDeadline, type Book, type Mark, type Trade } from "../core/book.ts";
import { inNewYork, istDay, istTime, isTradingDay, marketOpen, nextTradingDay, session, showDay, showIST } from "../core/clock.ts";
import { OPENING_RULES, RULE_LABELS, describeSpan, showRule, type Rules } from "../core/rulebook.ts";
import { selfCheck } from "../core/selfcheck.ts";
import { newTrust } from "../core/trust.ts";
import { EVENT_INFO, type EventKind } from "../core/vocabulary.ts";
import { CALENDAR, carefulAbout, type Release } from "../core/economy.ts";
import { cached, pct, signedUsd, usd, type World } from "../engine/context.ts";
import { matchBroker, type Match } from "../engine/match.ts";
import { loadBook } from "../engine/trading.ts";
import type { Story } from "../io/store.ts";
import { publicWires, type Wire } from "../io/wires.ts";
import { FAMILIES, setup } from "../world.ts";
import { EvidenceBars, Gauge, HoldChart, SoundingChart, TrustLine } from "./charts.tsx";
import { Money } from "./frame.tsx";

export interface Seen { w: World; now: number; book: Book; rules: Rules; marks: Mark[]; m: ReturnType<typeof measure>; values: Map<string, { price: number; value: number }>; inr: number | null }

/** Loads what nearly every page needs. A broker hiccup leaves prices blank; it never takes the page down. */
export async function look(w: World): Promise<Seen> {
  const now = w.now(), [book, marks, inr] = await Promise.all([loadBook(w), w.store.marks(), w.store.note<{ value: number }>("inr")]);
  const rules = currentRules(book, now), m = measure(book, marks, w.config.firstDay, rules.lastDay, now);
  const values = new Map<string, { price: number; value: number }>();
  if (m.open.length) try { for (const p of await w.broker.positions()) values.set(p.ticker, { price: p.price, value: p.value }); } catch { /* prices stay blank */ }
  return { w, now, book, rules, marks, m, values, inr: inr?.value?.value ?? null };
}
const rupees = (n: number, inr: number | null) => (inr ? `₹${Math.round(n * inr).toLocaleString("en-IN")}` : "");
const label = (e: string | null) => (e ? EVENT_INFO[e as EventKind]?.label ?? e : "");
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

function nextMove(s: Seen): string {
  const { now, rules, w } = s, day = inNewYork(now).day;
  if (day > rules.lastDay) return "The pilot has finished. Everything has been sold.";
  if (day < w.config.firstDay) return `The pilot starts on ${showDay(w.config.firstDay)} at ${showIST(session(w.config.firstDay)!.open)} IST.`;
  if (marketOpen(now)) return rules.paused ? "The US market is open. New purchases are paused on Karthik's instruction." : `The US market is open until ${showIST(session(day)!.close)} IST, and the pilot is checking news every minute.`;
  const today = session(day), next = today && now < today.open ? day : nextTradingDay(day);
  return next > rules.lastDay ? "The last session is over." : `The US market is closed. It opens ${showIST(session(next)!.open)} IST.`;
}

/** The main figure, large, with the words around it. */
function Hero({ before, figure, after, n, children }: { before: string; figure: string; after: string; n: number; children?: unknown }) {
  return <section class={`lead hero${n < 0 ? " falling" : ""}`}><h1><span>{before} </span><span class="figure">{figure}</span><span class="sr">, </span>{after && <span class={`pill ${n >= 0 ? "gain" : "loss"}`}>{after}</span>}</h1>{children as never}</section>;
}
const Bar = ({ f, name = "meter" }: { f: number; name?: string }) => <svg class={name} viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="4" class="gauge-bg" /><rect width={Math.max(0, Math.min(100, f))} height="4" class="gauge-fill" /></svg>;

export function Tonight(s: Seen) {
  const { m, rules, book, values, now } = s, biggest = Math.max(0, ...[...values.values()].map((v) => (v.value / m.equity) * 100));
  const oldest = m.open.map((t) => tradingAge(t.boughtAt!, now)).sort((a, b) => b - a)[0] ?? 0, last = book.trades.filter((t) => t.state !== "dropped").at(-1);
  return <>
    <Hero before={m.asOf === null ? "The account has not been read yet." : "The portfolio is worth"} figure={m.asOf === null ? "" : usd(m.equity)} after={m.asOf === null ? "" : `${m.total >= 0 ? "up" : "down"} ${Math.abs(m.totalPct).toFixed(1)}% since the start`} n={m.total}>
      <p>{nextMove(s)} {m.closed.length} of the 20 trades the committee asked for are complete, and {m.wins} of them made money. {m.open.length ? `${many(m.open.length, "stock is", "stocks are")} held now.` : "Nothing is held now."}</p>
    </Hero>
    <SoundingChart m={m} rules={rules} firstDay={s.w.config.firstDay} />
    <section>
        <h2>Inside the limits</h2>
        <ul class="gauges">
          <Gauge label="Largest holding" value={biggest} limit={rules.maxPositionPct} show={`${biggest.toFixed(1)}%`} note={`Limit ${rules.maxPositionPct}% of the portfolio`} />
          <Gauge label="Longest hold" value={oldest} limit={rules.maxHoldDays} show={m.open.length ? `day ${oldest}` : "none"} note={`Sold by the end of day ${rules.maxHoldDays}`} />
          <Gauge label="Below the peak" value={Math.max(0, m.belowPeak)} limit={rules.drawdownHaltPct} show={`${Math.max(0, m.belowPeak).toFixed(2)}%`} note={`Buying stops at ${rules.drawdownHaltPct}%`} />
          <Gauge label="Money invested" value={100 - (m.cash / m.equity) * 100} limit={100 - rules.minCashPct} show={`${(100 - (m.cash / m.equity) * 100).toFixed(0)}%`} note={`${usd(m.cash)} in cash, never below ${rules.minCashPct}%`} />
        </ul>
        <p class={`status${book.breaches.length ? " bad" : ""}`}>{book.breaches.length ? `${many(book.breaches.length, "broken rule")}: ${book.breaches.at(-1)!.what}` : "No rule has been broken."}</p>
    </section>
    <section>
        <h2>Latest purchase</h2>
        {last ? <article class="card latest"><div><h3><span class="badge">{last.ticker}</span><a href={`/trades/${last.id}`}>{last.company}</a></h3><p>{last.reason}</p></div><div><div class="meter-row"><span>Conviction out of 100</span><strong>{last.score}</strong></div><Bar f={last.score} /><a class="link-card" href={last.link} rel="noreferrer">{last.quote}<small>Read the news at {last.source}</small></a></div></article> : <p class="empty">Nothing yet. A purchase needs a fresh news event, a conviction of {rules.smallBar} or more, and a pass on all 26 checks.</p>}
    </section>
    <section><h2>Every trade, from purchase to sale</h2><p class="sub">Filled ends made money, hollow ends lost money. Dashed lines run to the day a stock must be sold.</p><HoldChart trades={book.trades} rules={rules} firstDay={s.w.config.firstDay} now={now} /></section>
    <section class="split wide-left">
      <div><h2>Day by day</h2><DayTable s={s} /></div>
      <div><h2>Ask about the pilot</h2><div class="card"><AskBox /></div></div>
    </section>
  </>;
}
function tradingAge(from: number, now: number) { let n = 1, d = inNewYork(from).day; const end = inNewYork(now).day; while (d < end) { d = nextTradingDay(d); if (d <= end) n++; } return n; }
const AskBox = () => <form class="ask" method="post" action="/ask" data-ask><label for="q">Answers come from the records only. Nothing can be changed here.</label><div><input id="q" name="q" required maxlength={300} autocomplete="off" placeholder="Why did we make our last trade?" /><button>Ask</button></div><div class="prompts">{["Which trade lost the most?", "Which sources do we trust?", "What has it cost so far?"].map((q) => <button type="button" data-q={q}>{q}</button>)}</div><output aria-live="polite" hidden></output></form>;

function DayTable({ s, cost = true }: { s: Seen; cost?: boolean }) {
  const { m } = s;
  return <div class="scroll-x"><table><thead><tr><th>Day</th><th class="n">Value</th><th class="n">Change</th><th class="n">S&amp;P 500</th><th class="n">Bought</th><th class="n">Completed</th>{cost && <th class="n">AI cost</th>}</tr></thead><tbody>
    {m.days.map((d) => <tr class={d.equity === null ? "dim" : ""}><td class="day">{showDay(d.day)}</td><td class="n">{d.equity === null ? "" : usd(d.equity)}</td><td class="n">{d.change === null ? "" : <Money n={d.change}>{signedUsd(d.change)} ({pct(d.changePct!)})</Money>}</td><td class="n">{d.spyPct === null ? "" : pct(d.spyPct)}</td><td class="n">{d.equity === null ? "" : d.bought}</td><td class="n">{d.equity === null ? "" : d.completed}</td>{cost && <td class="n">{d.equity === null ? "" : `$${d.costUsd.toFixed(3)}`}</td>}</tr>)}
  </tbody><tfoot><tr><td>Pilot so far</td><td class="n">{usd(m.equity)}</td><td class="n"><Money n={m.total}>{signedUsd(m.total)} ({pct(m.totalPct)})</Money></td><td class="n">{m.spyPct === null ? "" : pct(m.spyPct)}</td><td class="n">{s.book.trades.filter((t) => t.boughtAt).length}</td><td class="n">{m.closed.length}</td>{cost && <td class="n">${m.costUsd.toFixed(3)}</td>}</tr></tfoot></table></div>;
}

export function Trades(s: Seen) {
  const { book, values, rules, m } = s, list = [...book.trades].reverse(), best = [...m.closed].sort((a, b) => b.pnl! - a.pnl!);
  return <>
    <section class="lead"><h1>{book.trades.length ? `${m.closed.length} trades completed, ${m.open.length} still open.` : "No trades yet."}</h1><p>{best.length ? `The best made ${usd(best[0]!.pnl!)} on ${best[0]!.ticker}; the weakest ${best.at(-1)!.pnl! < 0 ? "lost" : "made"} ${usd(Math.abs(best.at(-1)!.pnl!))} on ${best.at(-1)!.ticker}.` : "The first purchase will be listed here with its news link and written reason."} Each order at the broker carries the trade number, so the two records can be matched. <a href="/trades/match">See them side by side</a></p></section>
    {list.length > 0 && <section>
      <div class="filters" data-filters><label>Find <input type="search" placeholder="Stock, company or source" data-find /></label><label>Show <select data-state><option value="">all trades</option><option value="open">still open</option><option value="gain">made money</option><option value="loss">lost money</option><option value="dropped">not completed</option></select></label><span data-count aria-live="polite"></span></div>
      <div class="scroll-x"><table class="trades" data-filterable><thead><tr><th>Trade</th><th>Why it was bought</th><th class="n">Conviction</th><th class="n">Bought</th><th class="n">Sold</th><th class="n">Result</th><th class="n">Against S&amp;P</th></tr></thead><tbody>
        {list.map((t) => { const v = values.get(t.ticker), live = t.state === "open" && v ? (v.price - t.buyPrice!) * t.held + t.sales.reduce((n, x) => n + (x.price - t.buyPrice!) * x.qty, 0) : null, r = t.pnl ?? live;
          return <tr data-state={t.state === "closed" ? (t.pnl! >= 0 ? "gain" : "loss") : t.state}><td class="first"><a class="tag" href={`/trades/${t.id}`}><span class="badge">{t.ticker}</span><br /><small>{t.id}</small></a></td><td class="why"><a href={t.link} rel="noreferrer">{t.title}</a><br /><small>{t.company}. {label(t.event)}, from {t.source}</small></td><td class="n" data-l="Conviction">{t.score.toFixed(0)}</td><td class="n" data-l="Bought">{t.buyPrice ? usd(t.buyPrice, 2) : ""}<br /><small>{t.boughtAt ? showIST(t.boughtAt) : t.state === "dropped" ? "not filled" : "ordered"}</small></td>
            <td class={`n${t.state === "dropped" || t.state === "ordered" ? " none" : ""}`} data-l="Sold">{t.state === "closed" ? usd(t.sales.reduce((n, x) => n + x.price * x.qty, 0) / t.bought, 2) : ""}<br /><small>{t.state === "closed" ? shortHow(t) : t.state === "open" ? `by ${showDay(inNewYork(saleDeadline(t.boughtAt!, rules)).day)}` : ""}</small></td>
            <td class={`n${r === null ? " none" : ""}`} data-l="Result">{r === null ? "" : <span class={`pill ${t.state === "open" ? "open" : r >= 0 ? "gain" : "loss"}`}>{signedUsd(r)}</span>}<br /><small>{t.pnlPct !== null ? pct(t.pnlPct) : live !== null ? "so far" : ""}</small></td><td class={`n${t.excessPct === null ? " none" : ""}`} data-l="Against S&P">{t.excessPct === null ? "" : <Money n={t.excessPct}>{pct(t.excessPct)}</Money>}</td></tr>; })}
      </tbody></table></div></section>}
  </>;
}
const shortHow = (t: Trade) => ({ target: "profit target", stop: "stop-loss", time: "time was up", trim: "trimmed", instruction: "on instruction", end: "pilot ending", bad_news: "bad news" })[t.how!];

export function OneTrade(s: Seen, t: Trade) {
  const steps: [number, string][] = [[t.publishedAt, `${t.source} published the news`], [t.orderedAt, `Ordered ${t.qty} shares at up to ${usd(t.limit, 2)}`]];
  if (t.boughtAt) steps.push([t.boughtAt, `Bought ${t.bought} shares at ${usd(t.buyPrice!, 2)}. Stop-loss at ${usd(t.stop, 2)}, target at ${usd(t.target, 2)}`]);
  for (const x of t.sales) steps.push([x.at, `Sold ${x.qty} shares at ${usd(x.price, 2)}. ${HOW_LABELS[x.how]}`]);
  return <>
    <section class="lead"><p class="back"><a href="/trades">All trades</a></p><h1>{t.company} ({t.ticker}) {t.state === "closed" ? <>{t.pnl! >= 0 ? "made" : "lost"} {usd(Math.abs(t.pnl!))}.</> : t.state === "open" ? "is still held." : t.state === "dropped" ? "was not bought." : "is on order."}</h1>
      {t.state === "closed" && <p>That is {pct(t.pnlPct!)} on the money used{t.marketPct !== null ? `, while the S&P 500 moved ${pct(t.marketPct)}` : ""}. {HOW_LABELS[t.how!]}.</p>}{t.state === "open" && <p>It must be sold by {showIST(saleDeadline(t.boughtAt!, s.rules))} IST.</p>}{t.dropped && <p>{t.dropped}</p>}</section>
    <section class="split">
      <div class="stack"><div class="card"><h2>Why it was bought</h2><p class="reason">{t.reason}</p><a class="link-card" href={t.link} rel="noreferrer">{t.quote}<small>Open the news at {t.source}</small></a></div><div class="card"><h2>What happened</h2><ol class="steps">{steps.map(([at, what]) => <li><time>{showIST(at)} IST</time>{what}</li>)}</ol>
</div>{t.state === "closed" && <div class="card"><h2>What it taught</h2><p>{lesson(s.book, t)}</p></div>}</div>
      <div class="card"><h2>Conviction {t.score} out of 100</h2><p class="sub">Starts at 50. Bars to the right raised it, bars to the left lowered it.</p><EvidenceBars evidence={t.evidence} /><p class="after">{t.sizeNote}. {t.readBy === "ai" ? "The article was read by an AI model; fixed rules made the decision." : "The headline was read by fixed patterns."}</p></div>
    </section>
    <section><h2>Checks before buying</h2><ul class="checks">{t.checks.map((c) => <li class={c.ok ? "ok" : "no"}><strong>{c.name}</strong><small>{c.note}</small></li>)}</ul><p class="after">Order reference at the broker: {t.ref}</p></section>
  </>;
}

export async function Reading(s: Seen) {
  const since = s.now - 24 * 3_600_000, st = s.w.store, [counts, waiting, near, aside] = await Promise.all([
    st.db.all(`select state, count(*) as n from stories where seen > ? group by state`, [since]), st.stories(`state='waiting' order by score desc, published desc limit 25`), st.stories(`state='near_miss' order by seen desc limit 25`), st.stories(`state='set_aside' and event not in ('not_news') order by seen desc limit 15`)]);
  const n = (k: string) => Number(counts.find((c) => c.state === k)?.n ?? 0), total = counts.reduce((a, c) => a + Number(c.n), 0), vix = (await st.note<{ day: string; value: number }>("vix"))?.value;
  const releases: Release[] = (await st.note<Release[]>("economy"))?.value ?? CALENDAR, careful = carefulAbout(releases, s.now);
  const Item = ({ x, children }: { x: Story; children?: unknown }) => <li><div class="score">{x.score?.toFixed(0) ?? ""}</div><div><a href={x.url} rel="noreferrer">{x.title}</a><small>{[x.ticker, label(x.event), x.publisher, `${showIST(x.published)} IST`].filter(Boolean).join(", ")}</small><p><span class="pill words">{children as never}</span></p></div></li>;
  const bands = [["72 and over", 72, 101], ["62 to 71", 62, 72], ["Below 62, not bought", 0, 62]] as const;
  return <>
    <section class="lead"><h1>{many(total, "news item")} read in the last day, {n("bought")} bought.</h1><p>Set aside: {n("set_aside")}. Came close: {n("near_miss")}. Still being weighed: {n("waiting")}. A small purchase needs a conviction of {s.rules.smallBar}, a full one {s.rules.fullBar}. {vix ? `Market nerves (VIX) are at ${vix.value.toFixed(1)}; above ${s.rules.calmVix} every purchase is halved.` : ""}</p></section>
    <section class="card"><h2>Economic news</h2><p>{careful ? `Purchases are halved now while the market takes in ${careful.title}.` : "Purchases are halved in the hour before big economic news, and for the first hour of trading after it."}</p><ul class="plain releases">{[...releases].filter((r) => Math.abs(r.at - s.now) < 10 * 86_400_000).sort((a, b) => a.at - b.at).map((r) => <li><a href={r.url} rel="noreferrer">{r.title}</a><small>{r.at > s.now ? "Due" : "Out"} {showIST(r.at)} IST</small></li>)}</ul></section>
    <section class="split"><div><h2>Being weighed now</h2>{waiting.length ? <ul class="stories">{waiting.map((x) => <Item x={x}>{x.detail.reading?.why}</Item>)}</ul> : <p class="empty">Nothing at the moment. Promising news waits here until the market opens or the price confirms it.</p>}
      <h2>Nearly bought</h2>{near.length ? <ul class="stories">{near.map((x) => <Item x={x}>{x.detail.why}{x.detail.after?.excessPct !== undefined ? <><br />A trading day later it was {pct(x.detail.after.excessPct)} against the market.</> : null}</Item>)}</ul> : <p class="empty">None yet.</p>}</div>
      <div><h2>Does conviction pay?</h2><p class="sub">Average result against the S&amp;P 500. Too few trades to prove anything yet.</p><div class="scroll-x"><table><thead><tr><th>Conviction</th><th class="n">Ideas</th><th class="n">Beat market</th><th class="n">Average</th></tr></thead><tbody>{bands.map(([name, lo, hi]) => { const r = [...s.m.closed.filter((t) => t.score >= lo && t.score < hi).map((t) => t.excessPct ?? t.pnlPct!), ...(lo === 0 ? s.book.nearMisses.map((x) => x.excessPct) : [])]; return <tr><td>{name}</td><td class="n">{r.length}</td><td class="n">{r.length ? `${Math.round((r.filter((x) => x > 0).length / r.length) * 100)}%` : ""}</td><td class="n">{r.length ? pct(r.reduce((a, b) => a + b, 0) / r.length) : ""}</td></tr>; })}</tbody></table></div>
        <h2>Set aside, and why</h2><div class="card"><ul class="plain">{aside.map((x) => <li><a href={x.url} rel="noreferrer">{x.title}</a><small>{x.detail.why}</small></li>)}</ul></div></div></section>
  </>;
}

export async function Sources(s: Seen) {
  const { w, book } = s, seen = await w.store.db.all(`select publisher, grade, count(*) as n, sum(case when state='bought' then 1 else 0 end) as used from stories group by publisher order by n desc limit 40`);
  const wires: (Wire | { id: string; name: string; why: string; needs?: string })[] = w.config.rehearsal ? [] : [{ id: "alpaca", name: "Benzinga, through Alpaca", why: "A newswire that tags each story with its stock. Links open for anyone." }, ...publicWires(process.env)];
  const states = new Map(await Promise.all(wires.map(async (x) => [x.id, (await w.store.note<{ ok: number; seen: number; error: string | null }>(`wire:${x.id}`))?.value] as const)));
  const rows = seen.map((r) => ({ ...(book.trust.get(r.publisher as string) ?? newTrust(r.publisher as string, r.grade as "primary")), items: Number(r.n), used: Number(r.used) })).sort((a, b) => b.right + b.wrong - a.right - a.wrong || b.items - a.items);
  const lessons = [...s.m.closed].sort((a, b) => b.closedAt! - a.closedAt!).slice(0, 12);
  return <>
    <section class="lead"><h1>{rows.some((r) => r.benched) ? `${rows.filter((r) => r.benched).map((r) => r.source).join(" and ")} can no longer start a trade.` : "How far each source is believed."}</h1><p>Every source starts at a set level. A trade that beats the market raises it; one that falls short lowers it by a quarter more. Three wrong in a row and the source is benched: it can support other news but not start a purchase.</p></section>
    <section><h2>Trust, learned from results</h2>{rows.length ? <div class="scroll-x"><table><thead><tr><th>Source</th><th class="n">Trust</th><th>Since the start</th><th class="n">Right</th><th class="n">Wrong</th><th class="n">Items read</th><th class="n">Led to trades</th></tr></thead><tbody>{rows.map((r) => <tr><td><strong>{r.source}</strong>{r.benched && <span class="flag">benched</span>}</td><td class="n big">{(r.trust * 100).toFixed(0)}</td><td><TrustLine history={r.history} start={r.start} low={r.benched} /></td><td class="n">{r.right}</td><td class="n">{r.wrong}</td><td class="n">{r.items}</td><td class="n">{r.used}</td></tr>)}</tbody></table></div> : <p class="empty">No news has been read yet.</p>}<p class="after">Right and wrong include near misses, which count about a third as much as real trades.</p></section>
    {lessons.length > 0 && <section><h2>Lessons so far</h2><div class="card"><ul class="plain">{lessons.map((t) => <li><a href={`/trades/${t.id}`}><span class="badge">{t.ticker}</span> {t.title}</a><small>{lesson(book, t)}</small></li>)}</ul></div></section>}
    {wires.length > 0 && <section><h2>Feeds followed</h2><ul class="feeds">{wires.map((x) => { const st = states.get(x.id), off = x.needs && !process.env[x.needs]; return <li><strong>{x.name}</strong><p>{x.why}</p><small class={off || st?.error ? "loss" : ""}>{off ? `Not connected. Needs ${x.needs}.` : st?.error ? `Last try failed: ${st.error}` : st ? `Last read ${showIST(st.ok)} IST, ${st.seen} items so far` : "Not read yet"}</small></li>; })}</ul></section>}
    <section><h2>Not used, on purpose</h2><p class="card">GlobeNewswire refuses automated readers, and the pilot does not disguise itself to get around that. Reddit and StockTwits are easy to manipulate. X and LinkedIn do not allow free automated reading. The US labour statistics site turns programs away, so its release times come from the published calendar. Bloomberg, Reuters and the Financial Times sit behind paywalls, so a reviewer could not open the links.</p></section>
  </>;
}

export function RulesPage(s: Seen) {
  const { book, rules, w } = s, keys = Object.keys(RULE_LABELS) as (keyof Rules)[], mail = [...book.mailIn].sort((a, b) => b.at - a.at);
  const groups: [string, (keyof Rules)[]][] = [["Protecting the money", ["maxPositionPct", "minCashPct", "maxHoldDays", "minStopPct", "maxStopPct", "dayLossHaltPct", "drawdownHaltPct", "calmVix"]], ["Spreading it out", ["maxOpen", "maxPerSector", "maxSectorPct", "maxNewPerDay", "fullSizePct", "smallSizePct"]], ["What can be bought", ["smallBar", "fullBar", "targetMultiple", "minPrice", "minDollarVolume", "onlySectors", "blockedSectors", "onlyTickers", "blockedTickers", "blockedEvents", "blockedSources"]], ["Timing", ["paused", "sellAllBy", "lastDay", "reportAt"]]];
  void keys;
  return <>
    <section class="lead"><h1>{book.amendments.length ? `Karthik has changed the rules ${book.amendments.length === 1 ? "once" : `${book.amendments.length} times`}.` : "The opening rules are in force."}</h1><p>Only an email from {w.config.karthik}, proved to be from that address, can change a rule. This page cannot.</p></section>
    <section class="rule-groups">{groups.map(([name, ks]) => <div><h2>{name}</h2><dl>{ks.map((k) => { const changed = JSON.stringify(rules[k]) !== JSON.stringify(OPENING_RULES[k]); return <div class={changed ? "changed" : ""}><dt>{RULE_LABELS[k]}</dt><dd>{showRule(k, rules[k])}{changed && <small>was {showRule(k, OPENING_RULES[k])}</small>}</dd></div>; })}</dl></div>)}</section>
    <section class="card"><h2>What no email can change</h2><ul class="fixed"><li>Paper account only, never real money.</li><li>Never borrow, never bet on a fall, never let cash go below zero.</li><li>Every purchase has a news event, a working link and a written reason.</li></ul></section>
    <section class="split"><div><h2>Changes</h2><div class="card">{book.amendments.length ? <ol class="steps">{[...book.amendments].reverse().map((a) => <li><time>{showIST(a.at)} IST</time>{a.summary}<small>In force {describeSpan(a)}</small></li>)}</ol> : <p class="empty">None so far. Each change will be listed with the time it took effect.</p>}</div></div>
      <div><h2>Emails received</h2>{mail.length ? <ul class="mail">{mail.map((x) => <li class={x.verified ? "" : "stranger"}><details><summary><strong>{x.subject || "(no subject)"}</strong><small>{showIST(x.at)} IST, {x.verified ? "Karthik, checked" : "not Karthik"}</small><span>{x.outcome}</span></summary><pre>{x.body}</pre>{x.reply && <><h4>Reply sent</h4><pre>{x.reply}</pre></>}</details></li>)}</ul> : <p class="empty">No pilot email has arrived. Personal mail in the same mailbox is never opened or shown.</p>}</div></section>
    <section><h2>Evening reports</h2>{book.mailOut.some((x) => x.kind === "report") ? <ul class="mail">{book.mailOut.filter((x) => x.kind === "report").reverse().map((x) => <li><details><summary><strong>{x.subject}</strong><small>Sent {showIST(x.at)} IST</small></summary><pre>{x.text}</pre></details></li>)}</ul> : <p class="empty">The first report goes out at {rules.reportAt} IST on {showDay(w.config.firstDay)}. <a href="/report">See what it would say now.</a></p>}</section>
  </>;
}

export async function health(s: Seen): Promise<{ name: string; ok: boolean | null; note: string }[]> {
  const { w, now, rules } = s, last = (await w.store.db.all(`select * from ticks order by at desc limit 1`))[0], gap = last ? (now - Number(last.at)) / 60_000 : null;
  const gaps = await w.store.db.all(`select at from ticks where at > ? order by at`, [now - 24 * 3_600_000]); let longest = 0;
  for (let i = 1; i < gaps.length; i++) if (marketOpen(Number(gaps[i]!.at))) longest = Math.max(longest, (Number(gaps[i]!.at) - Math.max(Number(gaps[i - 1]!.at), session(inNewYork(Number(gaps[i]!.at)).day)!.open)) / 60_000);
  const errs = last ? Object.entries(JSON.parse(last.detail as string) as Record<string, { error?: string }>).filter(([, v]) => v.error) : [], trouble = await w.store.note<string>("error:reader");
  const day = istDay(now), due = isTradingDay(day) && day >= w.config.firstDay && day <= rules.lastDay && now > istTime(day, rules.reportAt) + 10 * 60_000, sent = s.book.mailOut.some((x) => x.kind === "report" && istDay(x.at) === day), checks = selfCheck();
  // One answer that failed its check is the safeguard working. No answer at all is a fault.
  const caught = !w.config.rehearsal && !!w.reader && !!trouble && now - trouble.at < 30 * 60_000 && /quoted words|outside what is allowed/.test(trouble.value);
  return [
    { name: "Runs every minute", ok: w.config.rehearsal ? null : gap !== null && gap < 6, note: w.config.rehearsal ? "played back, not live" : gap === null ? "has not run yet" : `last run ${gap < 1 ? "under a minute" : `${Math.round(gap)} min`} ago, longest gap in market hours ${Math.round(longest)} min` },
    { name: "Last run had no errors", ok: last ? errs.length === 0 : null, note: errs.length ? errs.map(([k, v]) => `${k}: ${v.error}`).join("; ") : "all steps finished" },
    { name: "Evening report sent", ok: due ? sent : null, note: due ? (sent ? "sent today" : "was due and has not gone out") : `next at ${rules.reportAt} IST on a trading day` },
    { name: w.reader && !w.config.rehearsal ? `${w.reader.name} reading` : "AI reading", ok: w.config.rehearsal || !w.reader ? null : caught || !(trouble && now - trouble.at < 30 * 60_000), note: caught ? "working; one misquoted article was caught and read by fixed patterns instead" : !w.reader ? "not connected, fixed patterns are used" : trouble && now - trouble.at < 30 * 60_000 ? trouble.value : w.config.rehearsal ? "simulated in rehearsal" : "working" },
    { name: "Rules behave as written", ok: checks.every((c) => c.ok), note: `${checks.filter((c) => c.ok).length} of ${checks.length} self-tests pass` },
    ...(w.config.rehearsal ? [] : setup().map((x) => ({ name: x.name, ok: x.ok || (x.need === "SEC_CONTACT" ? null : false), note: x.ok ? "filled in; errors, if any, show under the last run" : `missing ${x.need}. ${x.why}` }))),
  ];
}

export async function Running(s: Seen) {
  const { m, book, inr, w } = s, hs = await health(s), bad = hs.filter((h) => h.ok === false), checks = selfCheck(), days = m.days.filter((d) => d.equity !== null).length, hours = days * 2;
  const ticks = await w.store.db.all(`select at, took, ok from ticks order by at desc limit 12`), purposes = new Map<string, number>(); for (const c of book.costs.values()) for (const [k, v] of Object.entries(c.byPurpose)) purposes.set(k, (purposes.get(k) ?? 0) + v);
  return <>
    <section class="lead"><h1>{bad.length ? `${many(bad.length, "thing needs", "things need")} attention.` : "Everything is working."}</h1><p>Running the pilot has cost ${m.costUsd.toFixed(2)}{inr ? ` (${rupees(m.costUsd, inr)})` : ""} so far, all of it for AI reading. It has stood in for about {hours} hours of an analyst's morning reading, at two hours a trading day.</p></section>
    <section><h2>Health</h2><ul class="checks">{hs.map((h) => <li class={h.ok === null ? "idle" : h.ok ? "ok" : "no"}><strong>{h.name}</strong><small>{h.note}</small></li>)}</ul></section>
    <section class="split"><div><h2>Cost each day</h2><div class="scroll-x"><table><thead><tr><th>Day, India time</th><th class="n">Calls</th><th class="n">Dollars</th><th class="n">Rupees</th></tr></thead><tbody>{[...book.costs].sort((a, b) => b[0].localeCompare(a[0])).map(([d, c]) => <tr><td>{showDay(d)}</td><td class="n">{c.calls}</td><td class="n">${c.usd.toFixed(3)}</td><td class="n">{rupees(c.usd, inr)}</td></tr>)}{!book.costs.size && <tr><td colspan={4}>Nothing spent yet.</td></tr>}</tbody></table></div><p class="after">{[...purposes].map(([k, v]) => `$${v.toFixed(3)} on ${k === "news" ? "reading news" : k === "email" ? "reading emails" : "answering questions"}`).join(", ")}{purposes.size ? ". " : ""}Above ${w.config.dailyAiBudget} in a day, fixed patterns take over the reading. Hosting and feeds are on free plans.{w.config.rehearsal ? " Rehearsal costs are simulated." : ""}</p></div>
      <div><h2>Recent runs</h2><div class="scroll-x"><table><thead><tr><th>Started, IST</th><th class="n">Took</th><th>Result</th></tr></thead><tbody>{ticks.map((t) => <tr><td>{showIST(Number(t.at))}</td><td class="n">{(Number(t.took) / 1000).toFixed(1)} s</td><td><span class={`pill ${t.ok ? "gain" : "loss"}`}>{t.ok ? "fine" : "had an error"}</span></td></tr>)}</tbody></table></div></div></section>
    <section><h2>Self-tests</h2><p class="sub">Run just now, against the same code that trades.</p><details class="tests"><summary>{checks.filter((c) => c.ok).length} of {checks.length} pass. Show them</summary><ul class="checks small">{checks.map((c) => <li class={c.ok ? "ok" : "no"}><strong>{c.says}</strong><small>{c.ok ? c.group : `wanted ${JSON.stringify(c.want)}, got ${JSON.stringify(c.got)}`}</small></li>)}</ul></details></section>
  </>;
}

export function Anand(s: Seen) {
  const { m, book, rules, inr } = s, v = readiness(book, m), ready = v.every((x) => x.ok), hot = book.hot, hotTotal = hot.reduce((a, h) => a * (1 + h.returnPct / 100), 1) * m.start, best = [...m.closed].sort((a, b) => b.pnl! - a.pnl!);
  return <>
    <Hero before={m.asOf === null ? "The account has not been read yet." : m.total >= 0 ? "We are up" : "We are down"} figure={m.asOf === null ? "" : usd(Math.abs(m.total))} after={m.asOf === null ? "" : "on $100,000"} n={m.total}><p>{inr ? `That is ${rupees(Math.abs(m.total), inr)}. ` : ""}{m.spyPct === null ? "" : `The US market moved ${pct(m.spyPct)} over the same days; we moved ${pct(m.totalPct)}. `}{m.closed.length} trades are finished and {m.wins} of them made money. <a href="/committee">Open the committee report</a></p></Hero>
    <SoundingChart m={m} rules={rules} firstDay={s.w.config.firstDay} compact />
    <section class="split"><div class="card"><h2>If we had bet everything on the hottest story</h2>{hot.length ? <><p>Your idea, kept on paper: all the money in each day's strongest story, sold at the close. It would be worth <strong>{usd(hotTotal)}</strong> today, against <strong>{usd(m.equity)}</strong> for the pilot.</p><table class="flush"><thead><tr><th>Day</th><th>Hottest story</th><th class="n">Result</th></tr></thead><tbody>{hot.map((h) => <tr><td>{showDay(h.day)}</td><td><span class="badge">{h.ticker}</span><br /><small>{h.title}</small></td><td class="n"><Money n={h.returnPct}>{pct(h.returnPct)}</Money></td></tr>)}</tbody></table><p class="after">Good or bad, it is one stock a day. A single bad day would hit all 14 families at once, which is why no stock may pass {rules.maxPositionPct}%.</p></> : <p class="empty">The first comparison appears after the first session closes.</p>}</div>
      <div class="stack"><div class="card"><h2>Is it ready for real money?</h2><p><strong>{ready ? "The evidence asked for is in place." : "Not yet."}</strong> The committee decides; this only lists the evidence.</p><ul class="checks one">{v.map((x) => <li class={x.ok === null ? "idle" : x.ok ? "ok" : "no"}><strong>{x.name}</strong><small>{x.note}</small></li>)}</ul></div>{best.length > 0 && <div><h2>Best and weakest</h2><ul class="call">{[best[0]!, best.at(-1)!].map((t) => <li class={t.pnl! < 0 ? "low" : ""}><a href={`/trades/${t.id}`}>{t.company}</a> <Money n={t.pnl!}>{signedUsd(t.pnl!)}</Money><small>{t.title}</small></li>)}</ul></div>}</div></section>
  </>;
}

export function Family(s: Seen, f: (typeof FAMILIES)[number]) {
  const { m, rules, inr } = s, value = (m.equity * f.share) / 100, start = (m.start * f.share) / 100, held = m.open.map((t) => ({ t, v: ((s.values.get(t.ticker)?.value ?? t.held * t.buyPrice!) * f.share) / 100 })).sort((a, b) => b.v - a.v);
  return <>
    <Hero before={m.asOf === null ? `${f.name}, the account has not been read yet.` : `${f.name}, your share is worth`} figure={m.asOf === null ? "" : usd(value)} after={m.asOf === null || !inr ? "" : `About ${rupees(value, inr)}`} n={value - start}><p>It started at {usd(start)} and is {value >= start ? "up" : "down"} {usd(Math.abs(value - start), 2)} ({pct(m.totalPct)}). You hold {f.share}% of the pilot.</p></Hero>
    <SoundingChart m={m} rules={rules} firstDay={s.w.config.firstDay} compact />
    <section class="split"><div><h2>Where your share is</h2><div class="scroll-x"><table><thead><tr><th>Holding</th><th class="n">Your part</th></tr></thead><tbody><tr><td>Cash<Bar name="alloc" f={(m.cash / m.equity) * 100} /></td><td class="n">{usd((m.cash * f.share) / 100)}</td></tr>{held.map(({ t, v }) => <tr><td>{t.company}<br /><small>{t.title}</small><Bar name="alloc" f={(v / value) * 100} /></td><td class="n">{usd(v)}</td></tr>)}</tbody></table></div></div>
      <div class="stack"><div class="card"><h2>This week, in short</h2><p>The pilot buys shares of US companies after good news and sells them within {rules.maxHoldDays} trading days. So far it has finished {m.closed.length} trades, and {m.wins} of them made money. The worst fall from a high point was {m.drawdown.toFixed(1)}%.</p></div><div class="card"><h2>How your money is kept safe</h2><ul class="fixed"><li>This is practice money. No real savings are used.</li><li>No single company is more than {rules.maxPositionPct}% of the total.</li><li>Nothing is borrowed, and some cash is always kept back.</li><li>If the total falls {rules.drawdownHaltPct}% from its peak, buying stops.</li></ul><p class="after">The {f.share}% share is an example until Anchorline supplies each family's real figure.</p><button type="button" class="print" data-print>Print or save as PDF</button></div></div></section>
  </>;
}

const AGREED = { open: "held", closed: "sold", dropped: "not filled", ordered: "on order" } as Record<string, string>;
export async function MatchPage(s: Seen) {
  const x = await cached<Match>(s.w, "match", 1, () => matchBroker(s.w, s.book)), bad = x ? x.rows.length - x.agree + x.strays.length : 0;
  if (!x) return <section class="lead"><h1>The broker could not be reached.</h1><p>Nothing is wrong with the records here. Reload in a minute.</p></section>;
  return <>
    <section class="lead"><p class="back"><a href="/trades">All trades</a></p><h1>{!x.rows.length ? "No trades to match yet." : bad ? `${many(bad, "difference")} from the broker.` : `All ${x.rows.length} trades match the broker.`}</h1><p>Our journal beside {s.w.config.rehearsal ? "the simulated broker's" : "Alpaca's"} own orders, fills and holdings, read {showIST(x.at)} IST. The broker can be a minute ahead while a fill is being recorded.</p></section>
    {x.strays.length > 0 && <section><h2>Holdings that differ</h2><ul class="checks">{x.strays.map((t) => <li class="no"><strong>{t}</strong></li>)}</ul></section>}
    {x.rows.length > 0 && <section><div class="scroll-x"><table><thead><tr><th>Trade</th><th>Now</th><th class="n">Bought, ours</th><th class="n">Broker</th><th class="n">Sold, ours</th><th class="n">Broker</th><th>Result</th></tr></thead><tbody>{[...x.rows].reverse().map((r) => <tr><td><a class="tag" href={`/trades/${r.id}`}><span class="badge">{r.ticker}</span></a> <small>{r.id}</small></td><td>{AGREED[r.state]}</td><td class="n">{r.ours.bought}{r.ours.price ? ` at ${usd(r.ours.price, 2)}` : ""}</td><td class="n">{r.broker.found ? r.broker.bought : "none"}{r.broker.price ? ` at ${usd(r.broker.price, 2)}` : ""}</td><td class="n">{r.ours.sold}</td><td class="n">{r.broker.sold}</td><td>{r.problems.length ? <span class="pill words loss">{r.problems.join(" ")}</span> : <span class="pill gain">match</span>}</td></tr>)}</tbody></table></div></section>}
  </>;
}

export function Committee(s: Seen) {
  const { m, book, rules, inr, w } = s, v = readiness(book, m), no = v.filter((x) => x.ok === false), early = v.some((x) => x.ok === null), won = m.closed.filter((t) => t.pnl! > 0), lost = m.closed.filter((t) => t.pnl! <= 0), avg = (l: Trade[]) => (l.length ? pct(l.reduce((a, t) => a + t.pnlPct!, 0) / l.length) : "none");
  const order = [...m.closed].sort((a, b) => b.pnl! - a.pnl!), best = order.slice(0, 3).filter((t) => t.pnl! > 0), worst = order.slice(-3).reverse().filter((t) => t.pnl! < 0), sources = [...book.trust.values()].sort((a, b) => b.trust - a.trust);
  const Row = ({ t }: { t: Trade }) => <tr><td><strong>{t.ticker}</strong><br /><small>{t.company}</small></td><td><a href={t.link} rel="noreferrer">{t.title}</a><br /><small>{lesson(book, t)}</small></td><td class="n"><Money n={t.pnl!}>{signedUsd(t.pnl!)}<br />{pct(t.pnlPct!)}</Money></td></tr>;
  return <div class="committee">
    <section class="lead"><h1>Committee report</h1><p>The news-driven pilot, {showDay(w.config.firstDay)} to {showDay(rules.lastDay)}. Figures as of {showIST(m.asOf ?? s.now)} IST.{w.config.rehearsal ? " These are rehearsal figures, not real trades." : " Paper money only."}</p><button type="button" class="print" data-print>Print or save as PDF</button></section>
    <section class="card"><h2>Verdict</h2><p><strong>{no.length ? "Not yet proven." : early ? "Too early to say." : "All the evidence asked for is in place."}</strong> {no.length ? `Still short on: ${no.map((x) => `${x.name.toLowerCase()} (${x.note})`).join("; ")}.` : early ? "There are not enough finished trades to compare with the market." : "One week is a small sample, so a longer paper trial should come before any real money."}</p></section>
    <section class="split"><div><h2>Results</h2><div class="scroll-x"><table><tbody>
      <tr><td>Portfolio value</td><td class="n">{usd(m.equity)}</td></tr><tr><td>Change since the start</td><td class="n"><Money n={m.total}>{signedUsd(m.total)} ({pct(m.totalPct)})</Money></td></tr><tr><td>S&amp;P 500 over the same days</td><td class="n">{m.spyPct === null ? "not known yet" : pct(m.spyPct)}</td></tr><tr><td>Trades finished, and made money</td><td class="n">{m.closed.length}, {m.wins}</td></tr><tr><td>Average gain, average loss</td><td class="n">{avg(won)}, {avg(lost)}</td></tr><tr><td>Deepest fall from the peak</td><td class="n">{m.drawdown.toFixed(2)}%</td></tr><tr><td>Cost of running it</td><td class="n">${m.costUsd.toFixed(2)}{inr ? ` (${rupees(m.costUsd, inr)})` : ""}</td></tr>
    </tbody></table></div></div><div><h2>The evidence so far</h2><ul class="checks one">{v.map((x) => <li class={x.ok === null ? "idle" : x.ok ? "ok" : "no"}><strong>{x.name}</strong><small>{x.note}</small></li>)}</ul></div></section>
    {([["Best trades", best], ["Weakest trades", worst]] as const).map(([name, l]) => l.length > 0 && <section><h2>{name}</h2><div class="scroll-x"><table><thead><tr><th>Stock</th><th>News, and what it taught</th><th class="n">Result</th></tr></thead><tbody>{l.map((t) => <Row t={t} />)}</tbody></table></div></section>)}
    <section class="split"><div class="card"><h2>Which sources proved reliable</h2>{sources.length ? <ul class="plain">{sources.slice(0, 6).map((x) => <li>{x.source}<small>Trust {Math.round(x.start * 100)} to {Math.round(x.trust * 100)}, {x.right} right, {x.wrong} wrong{x.benched ? ", benched" : ""}</small></li>)}</ul> : <p class="empty">No results yet.</p>}</div><div class="card"><h2>Changes Karthik made</h2>{book.amendments.length ? <ul class="plain">{book.amendments.map((a) => <li>{a.summary}<small>{showIST(a.at)} IST</small></li>)}</ul> : <p class="empty">None.</p>}</div></section>
  </div>;
}

export function About(s: Seen) {
  return <>
    <section class="lead"><h1>A night watch for the US market.</h1><p>The US market opens when Coimbatore is winding down for the evening. This system reads the news through the night, buys when a story is strong enough, and leaves a written reason for every trade.</p></section>
    <section class="explain"><div class="card"><h2>What happens every minute</h2><ol class="pipeline"><li>It reads the account and records what the broker filled.</li><li>It reads any email from Karthik and follows it.</li><li>It sells what is due, what has had bad news, and what has grown too large.</li><li>It collects new announcements, filings and news stories.</li><li>It reads the promising ones in full, and weighs the evidence for each.</li><li>It runs 26 checks, then buys with a stop-loss and a profit target already placed at the broker.</li></ol></div>
      <div class="stack"><div class="card"><h2>What AI does and does not do</h2><p>An AI model reads articles and emails and says what they mean. Fixed rules decide whether to buy, how much, and when to sell. If it is unavailable, simpler patterns do the reading and the pilot carries on.</p></div>
      <div class="card"><h2>How it learns</h2><p>When a trade closes, its result is compared with the S&amp;P 500 over the same hours. The source that started it gains or loses trust, which changes the weight of its next story. It can learn whom to believe. It cannot learn to take more risk.</p></div>
      <div class="card"><h2>How to check it</h2><p>Every decision is added to a journal that is never edited. The value, the rules, the trust levels and the costs on these pages are all worked out from that journal and the broker's own records. Each order at the broker carries the trade number shown here.</p></div></div></section>
  </>;
  void s;
}

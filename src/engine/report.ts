import { currentRules, lesson, measure, saleDeadline, HOW_LABELS, readiness } from "../core/book.ts";
import { inNewYork, istDay, isTradingDay, istTime, previousTradingDay, shiftDay, showDay, showIST } from "../core/clock.ts";
import { pct, signedUsd, usd, type World } from "./context.ts";
import { reportEmail } from "./letterhead.ts";
import { loadBook } from "./trading.ts";

/** Sends on every trading day before the open, and once more the day after the pilot ends to report its last night. */
export async function reportIfDue(w: World) {
  const now = w.now(), day = istDay(now), book = await loadBook(w), rules = currentRules(book, now);
  const closing = day === shiftDay(rules.lastDay, 1);
  if (!closing && (!isTradingDay(day) || day < w.config.firstDay || day > rules.lastDay)) return { note: "no report today" };
  const due = istTime(day, rules.reportAt);
  if (now < due) return { note: `due ${rules.reportAt} IST` };
  if (now > due + 5 * 3_600_000 || (await w.store.has(`report:${day}`))) return { note: "done" };
  if (!w.mailbox) return { note: "mailbox not connected" };
  const r = await writeReport(w, closing);
  await w.mailbox.send({ to: w.config.karthik, ...r });
  await w.store.add("mail_out", { kind: "report", to: w.config.karthik, subject: r.subject, text: r.text }, now, `report:${day}`);
  return { sent: r.subject };
}

export async function writeReport(w: World, closing = false): Promise<{ subject: string; text: string; html: string }> {
  const now = w.now(), book = await loadBook(w), rules = currentRules(book, now), m = measure(book, await w.store.marks(), w.config.firstDay, rules.lastDay, now);
  const today = istDay(now), since = istTime(previousTradingDay(today), "19:00"), last = book.mailOut.filter((x) => x.kind === "report").at(-1)?.at ?? since, from = Math.min(last, since);
  const bought = book.trades.filter((t) => t.boughtAt && t.boughtAt >= from), sold = book.trades.filter((t) => t.state === "closed" && t.closedAt! >= from), open = m.open;
  const changes = book.amendments.filter((a) => a.at >= from), first = !book.mailOut.some((x) => x.kind === "report") && !book.trades.length;
  const stories = (await w.store.db.all(`select count(*) as n, sum(case when score is not null then 1 else 0 end) as weighed, max(score) as best from stories where seen >= ?`, [from]))[0]!;
  const near = (await w.store.stories(`state='near_miss' and seen >= ? order by score desc limit 1`, [from]))[0];

  const out: string[] = ["Hello Karthik,", ""];
  const money = `The portfolio is worth ${usd(m.equity)}, ${pct(m.totalPct)} since the start${m.spyPct === null ? "" : ` (S&P 500 ${pct(m.spyPct)})`}. ${usd(m.cash)} is in cash.`;
  if (first) out.push(`The pilot is ready and starts ${today <= w.config.firstDay ? "tonight" : "now"}. Nothing has been bought yet.`, money);
  else if (!bought.length && !sold.length) out.push("Nothing was bought or sold in the last session.", `Why: ${stories.n} news items were read and ${stories.weighed ?? 0} were strong enough to weigh up. ${near ? `The closest was ${near.ticker}, "${near.title}". ${near.detail.why}` : stories.best === null ? "None was a fresh, good-news event about a single US-listed company." : `The best scored ${stories.best}; a purchase needs ${rules.smallBar}.`}`, money);
  else out.push(`Last session: ${bought.length} bought, ${sold.length} sold.`, money);

  if (bought.length) out.push("", "BOUGHT", ...bought.flatMap((t) => [`${t.ticker} (${t.company}), ${t.bought} shares at ${usd(t.buyPrice!, 2)}`, `  Why: ${t.reason}`, `  News: ${t.link}`]));
  if (sold.length) out.push("", "SOLD", ...sold.map((t) => `${t.ticker}: ${signedUsd(t.pnl!)} (${pct(t.pnlPct!)}). ${HOW_LABELS[t.how!]}. Bought because: ${t.title}\n  Lesson: ${lesson(book, t)}`));
  if (open.length) {
    const prices = new Map((await w.broker.positions().catch(() => [])).map((p) => [p.ticker, p]));
    out.push("", "STILL HELD", ...open.map((t) => { const p = prices.get(t.ticker); return `${t.ticker}: ${p ? pct((p.price / t.buyPrice! - 1) * 100) : "price not available"} so far, to be sold by ${showDay(inNewYork(saleDeadline(t.boughtAt!, rules)).day)}`; }));
  }
  if (changes.length) out.push("", "RULES CHANGED", ...changes.map((c) => `${c.summary} (your email, ${showIST(c.at)} IST)`));
  const moved = [...book.trust.values()].filter((t) => t.history.some((h) => h.at >= from));
  if (moved.length) out.push("", "WHAT IT LEARNED", ...moved.map((t) => { const prior = t.history.findLast((h) => h.at < from)?.trust ?? t.start; return `${t.source}: trust ${(prior * 100).toFixed(0)} to ${(t.trust * 100).toFixed(0)} out of 100${t.benched ? ", now benched after three wrong calls running" : ""}`; }));
  out.push("", "PROGRESS", `${m.closed.length} of 20 trades completed, ${m.wins} made money. Deepest fall from the peak: ${m.drawdown.toFixed(2)}% (buying stops at ${rules.drawdownHaltPct}%).`, `AI cost since the last report: $${[...book.costs].filter(([d]) => d >= istDay(from)).reduce((s, [, c]) => s + c.usd, 0).toFixed(3)}.`);
  if (book.breaches.some((b) => b.at >= from)) out.push(`Limits broken: ${book.breaches.filter((b) => b.at >= from).map((b) => b.what).join(" ")}`);
  if (closing) out.push("", "THE PILOT HAS ENDED", ...readiness(book, m).map((v) => `${v.ok === null ? "Too early" : v.ok ? "Yes" : "No"}: ${v.name} (${v.note})`));
  out.push("", `Every trade and its reasons: ${w.config.site}`, "Paper money only. Not investment advice.", "", "Anchorline Pilot");
  const text = out.join("\n");
  const subject = `${w.config.rehearsal ? "[Rehearsal] " : ""}Anchorline Pilot — Evening Dispatch: ${usd(m.equity)} (${pct(m.totalPct)})`;
  const inr = (await w.store.note<{ value: number }>("inr"))?.value?.value, held = new Map(open.length ? (await w.broker.positions().catch(() => [])).map((p) => [p.ticker, p.price]) : []), cut = out.indexOf(money);
  const html = reportEmail({
    subject, site: w.config.site, rehearsal: w.config.rehearsal, stamp: `${showIST(now)} IST`, intro: out.slice(2, cut), equity: m.equity, totalPct: m.totalPct, rupees: inr ? ` (${m.total >= 0 ? "+" : "−"}₹${Math.abs(Math.round(m.total * inr)).toLocaleString("en-IN")})` : "", spyPct: m.spyPct, cash: m.cash, boughtN: bought.length, soldN: sold.length, done: m.closed.length, wins: m.wins,
    bought: bought.map((t) => ({ ticker: t.ticker, company: t.company, qty: t.bought, price: t.buyPrice!, score: t.score, reason: t.reason, link: t.link, source: t.source })), sold: sold.map((t) => ({ ticker: t.ticker, title: t.title, how: `${HOW_LABELS[t.how!]}. ${lesson(book, t)}`, pnl: t.pnl!, pct: t.pnlPct! })),
    held: open.map((t) => ({ ticker: t.ticker, pct: held.get(t.ticker) ? (held.get(t.ticker)! / t.buyPrice! - 1) * 100 : null, by: showDay(inNewYork(saleDeadline(t.boughtAt!, rules)).day) })), changes: changes.map((c) => `${c.summary} (your email, ${showIST(c.at)} IST)`),
    learned: moved.map((t) => ({ source: t.source, from: Math.round((t.history.findLast((h) => h.at < from)?.trust ?? t.start) * 100), to: Math.round(t.trust * 100), benched: t.benched })), drawdown: m.drawdown, halt: rules.drawdownHaltPct, breaches: book.breaches.filter((b) => b.at >= from).map((b) => b.what),
    cost: [...book.costs].filter(([d]) => d >= istDay(from)).reduce((a, [, c]) => a + c.usd, 0), closing: closing ? readiness(book, m).map((v) => `${v.ok === null ? "Too early" : v.ok ? "Yes" : "No"}: ${v.name} (${v.note})`) : [],
  });
  return { subject, text, html };
}

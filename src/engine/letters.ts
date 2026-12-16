import { currentRules, measure, saleDeadline, type Book } from "../core/book.ts";
import { inNewYork, istDay, isTradingDay, newYorkTime, nextTradingDay, session, showDay, showIST } from "../core/clock.ts";
import { asksPartSale, PART_SALE, readLetter, freshText, takesBack, type Directive } from "../core/letters.ts";
import { describePatch, describeSpan, rulesAt, RULE_LABELS, showRule, type Rules } from "../core/rulebook.ts";
import type { Letter } from "../io/mail.ts";
import { aiAllowed, pct, signedUsd, usd, type World } from "./context.ts";
import { replyEmail } from "./letterhead.ts";
import { excess, loadBook } from "./trading.ts";

export async function correspond(w: World) {
  if (!w.mailbox) return { note: "mailbox not connected" };
  const now = w.now(), cursor = await w.store.note<number>("mail:cursor");
  if (cursor && now - cursor.at < 110_000) return { note: "checked under two minutes ago" };
  const { letters, lastUid } = await w.mailbox.fetch(cursor?.value ?? null);
  let handled = 0;
  for (const l of letters.sort((a, b) => a.at - b.at)) if (!(await w.store.has(`mail_in:${l.messageId}`))) { await handle(w, l); handled++; }
  await w.store.setNote("mail:cursor", lastUid, now);
  return { handled, replied: await sendReplies(w) };
}

/** An email is recorded as handled before it is answered. If sending fails, only the sending is tried again, not the change. */
async function sendReplies(w: World) {
  const sent = new Set((await w.store.entries(["mail_out"])).map((e) => e.key)); let n = 0;
  for (const e of await w.store.entries(["mail_in"])) {
    const { id, subject: asked, reply, kind } = e.data, key = `reply:${id}`;
    if (!reply || sent.has(key)) continue;
    const subject = /^re:/i.test(asked) ? asked : `Re: ${asked}`;
    await w.mailbox!.send({ to: w.config.karthik, subject, text: reply, html: replyEmail(subject, reply, kind, w.config.site), replyTo: id });
    await w.store.add("mail_out", { kind: "reply", to: w.config.karthik, subject, text: reply }, w.now(), key); n++;
  }
  return n;
}

async function handle(w: World, l: Letter) {
  const now = w.now(), book = await loadBook(w);
  // If an earlier run stopped halfway through this same email, compare against the rules as they were before it.
  const others = book.amendments.filter((a) => a.mailId !== l.messageId), before = rulesAt(now, others);
  // A reply to one of our reports carries our own subject line, which is not an instruction.
  if (/^\s*re:.*anchorline pilot(, | — evening dispatch)/i.test(l.subject)) l = { ...l, subject: "Re: Anchorline pilot report", body: l.body };
  const log = async (kind: string, outcome: string, reply: string | null) => {
    await w.store.add("mail_in", { id: l.messageId, at: l.at, from: l.from, subject: l.subject, body: freshText(l.body).slice(0, 4000), verified: l.verified, proof: l.proof, kind, outcome, reply }, now, `mail_in:${l.messageId}`);
  };
  // The records are shown publicly. Someone else's words are not ours to publish, so only the fact that they wrote is kept.
  if (!l.verified && l.from.toLowerCase() !== w.config.karthik.toLowerCase()) l = { ...l, from: "another sender", subject: w.config.rehearsal ? l.subject : "Email from another sender", body: "The text is not kept, because it did not come from Karthik." };
  if (!l.verified) return log("stranger", `No action: ${l.proof}. Only Karthik's verified address can change the pilot.`, null);
  if (l.automatic) return log("automatic", "No action: an automatic reply.", null);

  if (takesBack(l.subject, l.body)) {
    const last = [...book.amendments.filter((a) => a.mailId && (a.until === null || a.until > now)), ...book.sellOrders.filter((s) => s.mailId)].filter((x) => x.mailId !== l.messageId).sort((a, b) => b.at - a.at)[0];
    if (!last) return log("unclear", "Nothing to take back: no earlier email has a change in force.", "Hello Karthik,\n\nNo earlier email of yours has a change in force, so there was nothing to take back.\n\nAnchorline Pilot");
    const was = book.mailIn.find((x) => x.id === last.mailId)?.outcome ?? "the last change", gone = book.trades.filter((t) => t.sales.some((s) => s.how === "instruction" && s.at >= last.at)).map((t) => t.ticker);
    await w.store.add("withdrawn", { mailId: last.mailId }, now, `withdrawn:${l.messageId}`);
    return log("change", `Took back: ${was}`, `Hello Karthik,\n\nDone. I have taken back this change, and the rules are as they were before it:\n\n- ${was}\n\n${gone.length ? `Already sold because of it, and not bought back: ${gone.join(", ")}.` : "Nothing had been sold because of it."}\n\nThe rules in force are at ${w.config.site}/rules\n\nAnchorline Pilot`);
  }

  const d = await understand(w, l, before);
  if (d.from - now < 60_000) d.from = now; // time spent reading the email is not a delayed start
  if (d.kind === "question") return log("question", "Answered from the records.", `${await answer(w, `${l.subject}\n${freshText(l.body)}`)}\n\nAnchorline Pilot`);
  const refusals = d.refused.length ? `\n\nNot done:\n${d.refused.map((r) => `- ${r}`).join("\n")}` : "";
  if (d.kind === "refused") return log("refused", d.refused.join(" "), `Hello Karthik,\n\nI have not changed anything.${refusals}\n\nThe pilot carries on under its current rules.\n\nAnchorline Pilot`);
  if (d.kind === "unclear") return log("unclear", "No change: the instruction was not clear, and Karthik was asked to restate it.", `Hello Karthik,\n\nI could not tell what you would like changed, so nothing has changed.${refusals}\n\nA short line works best, for example "No single stock above 5% from today" or "No new purchases until Thursday".\n\nAnchorline Pilot`);

  // The change is recorded before the reply goes out, so a mail failure cannot stop it taking effect.
  const lines = describePatch(before, d.patch), summary = [...lines, ...(d.sell ? [d.sell.all ? "Sell everything now" : `Sell ${[...d.sell.tickers, ...d.sell.sectors].join(", ").replaceAll("_", " ")} now`] : [])].join(". ");
  if (Object.keys(d.patch).length) await w.store.add("amended", { id: `A${others.length + 1}`, from: d.from, until: d.until, patch: d.patch, by: "Karthik", summary, mailId: l.messageId }, now, `amended:${l.messageId}`);
  if (d.sell) await w.store.add("sell_order", { ...d.sell, mailId: l.messageId }, now, `sell_order:${l.messageId}`);
  const changed = await loadBook(w), after = rulesAt(Math.max(d.from, now), changed.amendments);
  const effect = await effectOnHoldings(w, changed, after, d).catch(() => "The broker could not be reached just now, so I cannot list the effect on current holdings. The change is in force and will be applied as soon as it answers.");
  await log("change", summary, `Hello Karthik,\n\nDone. ${d.from > now ? `This applies ${describeSpan(d)}.` : d.until ? `This applies now, until ${showIST(d.until)} IST.` : "This applies now and stays until you change it."}\n\n${summary.split(". ").map((x) => `- ${x}`).join("\n")}\n\n${effect}${refusals}\n\nThe rules in force are at ${w.config.site}/rules\n\nAnchorline Pilot`);
}

async function understand(w: World, l: Letter, rules: Rules): Promise<Directive> {
  const now = w.now(), byPattern = readLetter(l.subject, l.body, now, rules);
  if (!(await aiAllowed(w, "email"))) return byPattern;
  try {
    const r = await w.reader!.letter(l.subject, freshText(l.body), `${showDay(inNewYork(now).day)} (${inNewYork(now).day}), ${showIST(now)} IST`, rules);
    const openOn = (d: string) => session(isTradingDay(d) ? d : nextTradingDay(d))!.open;
    const today = inNewYork(now).day;
    const read: Directive = { ...r, from: r.fromDay && r.fromDay > today ? openOn(r.fromDay) : now, until: r.untilDay && r.untilDay >= today ? (r.untilDay === today ? newYorkTime(today, "23:59") : openOn(r.untilDay)) : null };
    // Fixed safety refusals hold whatever the AI model makes of the message.
    const topic = /margin|borrow|short|real money|live|keys?|passwords?/i, covered = byPattern.refused.some((x) => topic.test(x));
    read.refused = [...new Set([...byPattern.refused, ...read.refused.filter((x) => !(covered && topic.test(x)))])];
    if (read.sell && asksPartSale(`${l.subject}\n${freshText(l.body)}`)) { read.sell = null; if (!read.refused.includes(PART_SALE)) read.refused.push(PART_SALE); }
    if (!read.sell && !Object.keys(read.patch).length && (read.kind === "change" || read.kind === "unclear")) read.kind = byPattern.kind === "change" && !read.refused.length ? "change" : read.refused.length ? "refused" : "unclear";
    if (byPattern.kind === "change" && !read.sell && !Object.keys(read.patch).length && read.kind !== "question" && !read.refused.length) return byPattern;
    return read;
  } catch (e) { await w.store.setNote("error:reader", (e as Error).message, now); return byPattern; }
}

async function effectOnHoldings(w: World, book: Book, rules: Rules, d: Directive): Promise<string> {
  const open = book.trades.filter((t) => t.state === "open"); if (!open.length) return "Nothing is held at the moment, so only future purchases are affected.";
  if (d.sell?.all) return `All ${open.length} holdings will be sold ${marketPhrase(w.now())}.`;
  const lines: string[] = [], [positions, acct, orders] = await Promise.all([w.broker.positions(), w.broker.account(), w.broker.openOrders()]), now = w.now();
  if (d.patch.maxPositionPct !== undefined) {
    const over = positions.filter((p) => (p.value / acct.equity) * 100 > rules.maxPositionPct * 0.985);
    lines.push(over.length ? `${over.map((p) => `${p.ticker} (${((p.value / acct.equity) * 100).toFixed(1)}%)`).join(", ")} will be trimmed below ${rules.maxPositionPct}% ${marketPhrase(w.now())}.` : "Every current holding is already inside the new limit.");
  }
  const going = d.from > now ? [] : [...excess(book, positions, orders, acct, rules, now)].map(([id, qty]) => { const t = open.find((x) => x.id === id)!; return qty >= t.held ? t.ticker : `${t.ticker} (${qty} of ${t.held} shares)`; });
  if (going.length) lines.push(`To fit the new limit, the least convincing holdings will be sold ${marketPhrase(now)}: ${going.join(", ")}.`);
  if (d.patch.maxHoldDays !== undefined || d.patch.sellAllBy || d.patch.lastDay) lines.push(`Current holdings will now be sold by: ${open.map((t) => `${t.ticker} ${showDay(inNewYork(saleDeadline(t.boughtAt!, rules)).day)}`).join(", ")}.`);
  if (d.sell) lines.push(`Matching holdings will be sold ${marketPhrase(w.now())}.`);
  return lines.join("\n") || `The ${open.length} current holdings keep their stop-losses and sale dates. Reply "sell" with a name if you want any of them sold sooner.`;
}
const marketPhrase = (now: number) => { const s = session(inNewYork(now).day); return s && now >= s.open && now < s.close ? "within minutes" : "when the US market next opens"; };

/** The facts anyone may ask about, in a compact plain-text form. */
export async function factSheet(w: World): Promise<string> {
  const now = w.now(), book = await loadBook(w), rules = currentRules(book, now), m = measure(book, await w.store.marks(), w.config.firstDay, rules.lastDay, now);
  return [
    `Now ${showIST(now)} IST. ${w.config.rehearsal ? "This is a rehearsal with invented companies and simulated prices." : "Alpaca paper account, no real money."}`,
    `Portfolio ${usd(m.equity)} (${pct(m.totalPct)} since the start), cash ${usd(m.cash)}, S&P 500 ${m.spyPct === null ? "unknown" : pct(m.spyPct)} over the same time. ${m.closed.length} completed trades, ${m.wins} made money, ${m.open.length} open. Cost of AI so far $${m.costUsd.toFixed(3)}.`,
    `Rules: ${(Object.keys(RULE_LABELS) as (keyof Rules)[]).map((k) => `${RULE_LABELS[k]} = ${showRule(k, rules[k])}`).join("; ")}`,
    `Rule changes: ${book.amendments.map((a) => `${showIST(a.at)} ${a.by}: ${a.summary}`).join(" | ") || "none"}`,
    `Source trust: ${[...book.trust.values()].map((t) => `${t.source} ${(t.trust * 100).toFixed(0)} (right ${t.right}, wrong ${t.wrong}${t.benched ? ", benched" : ""})`).join("; ") || "no outcomes yet"}`,
    `Trades, newest first:`, ...book.trades.slice(-40).reverse().map((t) => `${t.id} ${t.ticker} ${t.company}: ${t.state}${t.buyPrice ? `, bought ${t.bought} at $${t.buyPrice.toFixed(2)} on ${showIST(t.boughtAt!)}` : ""}${t.pnl !== null ? `, result ${signedUsd(t.pnl)} (${pct(t.pnlPct!)}), ${t.how}` : ""}. ${t.reason} Link ${t.link}`),
  ].join("\n");
}

export async function answer(w: World, question: string): Promise<string> {
  if (/\b(raise|change|increase|lower|set|buy|sell|stop|pause)\b.{0,40}\b(cap|limit|rule|position|stock|shares|trading|buying|everything)\b/i.test(question) && !/\b(why|when|did|what|how|which)\b/i.test(question)) return "I can only answer questions here. Rules change when Karthik emails the pilot from his own address.";
  if (await aiAllowed(w, "question")) { try { return (await w.reader!.answer(question, await factSheet(w))).trim(); } catch (e) { await w.store.setNote("error:reader", (e as Error).message, w.now()); } }
  return plainAnswer(w, question);
}

async function plainAnswer(w: World, q: string): Promise<string> {
  const now = w.now(), book = await loadBook(w), rules = currentRules(book, now), m = measure(book, await w.store.marks(), w.config.firstDay, rules.lastDay, now);
  const words = new Set(q.toUpperCase().match(/[A-Z0-9.]{2,6}/g) ?? []), named = book.trades.filter((t) => words.has(t.ticker) || words.has(t.id) || q.toLowerCase().includes(t.company.toLowerCase().split(" ")[0]! + " "));
  const tell = (t: Book["trades"][number]) => `${t.id}, ${t.ticker}: ${t.reason} ${t.state === "closed" ? `It was sold ${showIST(t.closedAt!)} IST for ${signedUsd(t.pnl!)} (${pct(t.pnlPct!)}).` : t.state === "open" ? "It is still held." : `It was not completed: ${t.dropped ?? "order placed"}.`} News: ${t.link}`;
  if (named.length) return named.slice(-2).map(tell).join("\n\n");
  if (/\b(last|latest|recent)\b.*\b(trade|buy|purchase)/i.test(q)) { const t = book.trades.filter((x) => x.boughtAt).at(-1); return t ? tell(t) : "Nothing has been bought yet."; }
  if (/\b(worst|lost|loss|losing)\b/i.test(q)) { const t = [...m.closed].sort((a, b) => a.pnl! - b.pnl!)[0]; return t ? `The weakest completed trade so far. ${tell(t)}` : "No trade has completed yet."; }
  if (/\bbest\b/i.test(q)) { const t = [...m.closed].sort((a, b) => b.pnl! - a.pnl!)[0]; return t ? `The best completed trade so far. ${tell(t)}` : "No trade has completed yet."; }
  if (/\b(source|trust)/i.test(q)) { const t = [...book.trust.values()].sort((a, b) => b.trust - a.trust); return t.length ? `Trust out of 100: ${t.map((x) => `${x.source} ${(x.trust * 100).toFixed(0)} (right ${x.right}, wrong ${x.wrong})`).join("; ")}.` : "No trade has completed yet, so every source is still at its starting level."; }
  if (/\b(cost|spend|spent)/i.test(q)) return `The AI has cost $${m.costUsd.toFixed(3)} so far. Today it cost $${(book.costs.get(istDay(now))?.usd ?? 0).toFixed(3)}. News feeds and hosting are on free plans.`;
  if (/\b(rule|limit|cap|allowed)/i.test(q)) return `No stock may be more than ${rules.maxPositionPct}% of the portfolio, at least ${rules.minCashPct}% stays in cash, and everything is sold within ${rules.maxHoldDays} trading days. The full list is at ${w.config.site}/rules.`;
  return `The portfolio is worth ${usd(m.equity)}, ${pct(m.totalPct)} since the start. ${m.closed.length} trades are complete, ${m.wins} of them made money, and ${m.open.length} are open. Cash is ${usd(m.cash)}.`;
}

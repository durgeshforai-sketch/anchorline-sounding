import { currentRules } from "../core/book.ts";
import { inNewYork, isTradingDay, istTime, session, showIST } from "../core/clock.ts";
import type { World } from "./context.ts";
import { alertEmail } from "./letterhead.ts";
import { loadBook } from "./trading.ts";

const QUIET_FOR = 15, MOST_A_DAY = 4;

/**
 * Tells the pilot's owner when runs have stopped or keep failing. A stopped system cannot report itself, so this is
 * called from outside as well (GitHub, every few minutes) and again by the first run after a gap. One email an incident.
 */
export async function watch(w: World): Promise<{ lastRunMin: number | null; alerted: string | null }> {
  const now = w.now(), ticks = await w.store.db.all(`select at, ok, detail from ticks order by at desc limit 5`), last = ticks[0] ? Number(ticks[0].at) : null;
  const lastRunMin = last === null ? null : (now - last) / 60_000, day = inNewYork(now).day, s = session(day), none = { lastRunMin, alerted: null };
  if (last === null || !w.config.owner || !w.mailbox || !s || !isTradingDay(day)) return none;
  const rules = currentRules(await loadBook(w), now), from = Math.min(istTime(day, rules.reportAt), s.open);
  if (day < w.config.firstDay || day > rules.lastDay || now < from || now > s.close) return none;
  const quiet = (now - Math.max(last, from)) / 60_000, failing = ticks.length === 5 && ticks.every((t) => !t.ok);
  const what = quiet > QUIET_FOR ? { key: `alert:stopped:${last}`, subject: `No run for ${Math.round(quiet)} minutes`, text: `The pilot last ran at ${showIST(last)} IST. Open cron-job.org and check that the job is on and its last calls succeeded. Stocks already held stay protected: their stop-loss and profit target sit with the broker.` }
    : failing ? { key: `alert:failing:${day}`, subject: "The last five runs had an error", text: `The pilot is running, but every one of its last five runs had a step that failed. Latest: ${Object.entries(JSON.parse(String(ticks[0]!.detail)) as Record<string, { error?: string }>).filter(([, v]) => v.error).map(([k, v]) => `${k}: ${v.error}`).join("; ")}` } : null;
  if (!what || (await w.store.has(what.key))) return none;
  const sent = Number((await w.store.db.all(`select count(*) as n from journal where kind='mail_out' and json_extract(data,'$.kind')='alert' and at > ?`, [now - 86_400_000]))[0]!.n);
  if (sent >= MOST_A_DAY) return none;
  const subject = `Pilot alert: ${what.subject}`;
  // Written down first, so two watchers at the same moment cannot both send.
  if (!(await w.store.add("mail_out", { kind: "alert", to: "owner", subject, text: what.text }, now, what.key))) return none;
  await w.mailbox.send({ to: w.config.owner, subject, text: what.text, html: alertEmail(subject, what.text, w.config.site) });
  return { lastRunMin, alerted: subject };
}

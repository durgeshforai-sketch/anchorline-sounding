import { inNewYork, marketOpen } from "../core/clock.ts";
import type { Account } from "../io/broker.ts";
import { cached, type World } from "./context.ts";
import { correspond } from "./letters.ts";
import { collect, read } from "./reading.ts";
import { reportIfDue } from "./report.ts";
import { currentRules } from "../core/book.ts";
import { watch } from "./watch.ts";
import { assessAndBuy, loadBook, lookBack, reconcile, tend, watchLimits } from "./trading.ts";

/** A blank or impossible account figure is treated as no answer. Sizing a purchase from it could be ruinous. */
function sound(a: Account): Account {
  if (!(a.equity > 0) || !Number.isFinite(a.equity) || !Number.isFinite(a.cash)) throw new Error(`The broker gave an impossible account value (equity ${a.equity}, cash ${a.cash}).`);
  return a;
}

export interface TickResult { ran: boolean; ok: boolean; took: number; steps: Record<string, unknown> }

/**
 * One minute of work. Steps run in order of what matters most if time runs out: know the account,
 * obey Karthik, protect what is held, then look for something new. One failing step never stops the rest.
 */
export async function tick(w: World, budgetMs = 45_000, limitScale = 1000): Promise<TickResult> {
  const began = Date.now(), now = w.now(), deadline = began + budgetMs, steps: Record<string, unknown> = {};
  let mine: boolean;
  try { mine = await w.store.lock("tick", now, 125_000); } catch (e) { return { ran: false, ok: false, took: Date.now() - began, steps: { database: { error: (e as Error).message } } }; }
  if (!mine) return { ran: false, ok: true, took: 0, steps: { note: "another run is in progress" } };
  let ok = true, acct: Account | null = null, barred = false;
  // Each step has its own time limit, so a service that hangs (a mail server, say) cannot use up the time needed to sell.
  const step = async (name: string, seconds: number, f: () => Promise<unknown>) => { const t = Date.now(); let timer: NodeJS.Timeout | undefined; try { steps[name] = { ms: 0, did: await Promise.race([f(), new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer within ${seconds} seconds`)), seconds * limitScale); })]) }; } catch (e) { ok = false; steps[name] = { ms: 0, error: (e as Error).message }; } finally { clearTimeout(timer); } (steps[name] as { ms: number }).ms = Date.now() - t; };
  try {
    await step("account", 20, async () => {
      const a = sound(await w.broker.account());
      barred = !a.paper;
      if (barred) throw new Error("This is not a paper account. All trading is stopped.");
      if ((a.shorting || a.margin > 1) && "lockDown" in w.broker) { await (w.broker as unknown as { lockDown(): Promise<void> }).lockDown(); }
      acct = a;
      const last = (await w.store.db.all(`select max(at) as at from marks`))[0]!.at as number | null;
      if (last === null || (marketOpen(now) ? now - last >= 4 * 60_000 : now - last >= 3 * 3_600_000)) await w.store.mark(now, a.equity, a.cash, (await w.broker.quotes(["SPY"])).get("SPY")?.price ?? null);
      return { equity: a.equity, cash: a.cash };
    });
    await step("settle", 20, () => reconcile(w));
    await step("email", 20, () => correspond(w));
    // Sales that are due go ahead even if the account total could not be read this minute.
    if (!barred) await step("tend", 40, () => tend(w, acct));
    if (acct) { await step("limits", 15, () => watchLimits(w, acct!)); }
    await step("report", 25, () => reportIfDue(w));
    await step("alert", 12, () => watch(w)); // the run before this one is the latest on record, so a gap shows here
    let over = false;
    await step("calendar", 15, async () => { over = inNewYork(now).day > currentRules(await loadBook(w), now).lastDay; return { over }; });
    if (!over) { // once the pilot is over there is nothing to read for, and reading costs money
      await step("collect", 25, () => collect(w));
      await step("read", 40, () => read(w, deadline - 12_000));
    }
    if (acct) await step("buy", 50, async () => inNewYork(w.now()).day < w.config.firstDay ? { note: `first day is ${w.config.firstDay}` } : assessAndBuy(w, sound(await w.broker.account()), deadline - 5_000));
    await step("look_back", 20, () => lookBack(w));
    await step("rupees", 15, async () => { await cached(w, "inr", 360, () => w.rupees()); await cached(w, "vix", 180, () => w.vix()); await cached(w, "economy", 5, () => w.economy()); return {}; });
  } finally {
    const took = Date.now() - began;
    // Letting go of the lock comes first: if the notes below cannot be written, the next minute must still be able to run.
    for (let i = 0; i < 3; i++) try { await w.store.unlock("tick"); break; } catch { /* tried again, then it frees itself after two minutes */ }
    try {
    await w.store.db.run(`insert into ticks(at,took,ok,detail) values(?,?,?,?) on conflict(at) do nothing`, [now, took, ok ? 1 : 0, JSON.stringify(steps)]);
    await w.store.db.run(`delete from ticks where at < ?`, [now - 4 * 86_400_000]);
    } catch { ok = false; }
  }
  return { ran: true, ok, took: Date.now() - began, steps };
}

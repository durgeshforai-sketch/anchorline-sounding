import { inNewYork, marketOpen } from "../core/clock.ts";
import type { Account } from "../io/broker.ts";
import { cached, type World } from "./context.ts";
import { correspond } from "./letters.ts";
import { collect, read } from "./reading.ts";
import { reportIfDue } from "./report.ts";
import { assessAndBuy, lookBack, reconcile, tend, watchLimits } from "./trading.ts";

export interface TickResult { ran: boolean; ok: boolean; took: number; steps: Record<string, unknown> }

/**
 * One minute of work. Steps run in order of what matters most if time runs out: know the account,
 * obey Karthik, protect what is held, then look for something new. One failing step never stops the rest.
 */
export async function tick(w: World, budgetMs = 45_000): Promise<TickResult> {
  const began = Date.now(), now = w.now(), deadline = began + budgetMs, steps: Record<string, unknown> = {};
  if (!(await w.store.lock("tick", now, 100_000))) return { ran: false, ok: true, took: 0, steps: { note: "another run is in progress" } };
  let ok = true, acct: Account | null = null;
  const step = async (name: string, f: () => Promise<unknown>) => { const t = Date.now(); try { steps[name] = { ms: 0, did: await f() }; } catch (e) { ok = false; steps[name] = { ms: 0, error: (e as Error).message }; } (steps[name] as { ms: number }).ms = Date.now() - t; };
  try {
    await step("account", async () => {
      const a = await w.broker.account();
      if (!a.paper) throw new Error("This is not a paper account. All trading is stopped.");
      if ((a.shorting || a.margin > 1) && "lockDown" in w.broker) { await (w.broker as unknown as { lockDown(): Promise<void> }).lockDown(); }
      acct = a;
      const last = (await w.store.db.all(`select max(at) as at from marks`))[0]!.at as number | null;
      if (last === null || (marketOpen(now) ? now - last >= 4 * 60_000 : now - last >= 3 * 3_600_000)) await w.store.mark(now, a.equity, a.cash, (await w.broker.quotes(["SPY"])).get("SPY")?.price ?? null);
      return { equity: a.equity, cash: a.cash };
    });
    await step("settle", () => reconcile(w));
    await step("email", () => correspond(w));
    if (acct) { await step("tend", () => tend(w, acct!)); await step("limits", () => watchLimits(w, acct!)); }
    await step("collect", () => collect(w));
    await step("read", () => read(w, deadline - 12_000));
    if (acct) await step("buy", async () => inNewYork(w.now()).day < w.config.firstDay ? { note: `first day is ${w.config.firstDay}` } : assessAndBuy(w, await w.broker.account(), deadline - 5_000));
    await step("look_back", () => lookBack(w));
    await step("report", () => reportIfDue(w));
    await step("rupees", async () => { await cached(w, "inr", 360, () => w.rupees()); await cached(w, "vix", 180, () => w.vix()); return {}; });
  } finally {
    const took = Date.now() - began;
    await w.store.db.run(`insert into ticks(at,took,ok,detail) values(?,?,?,?) on conflict(at) do nothing`, [now, took, ok ? 1 : 0, JSON.stringify(steps)]);
    await w.store.db.run(`delete from ticks where at < ?`, [now - 4 * 86_400_000]);
    await w.store.unlock("tick");
  }
  return { ran: true, ok, took: Date.now() - began, steps };
}

/**
 * How far each source is believed. Trust is never stored: it is recomputed from the list of
 * outcomes, so it cannot drift away from the trades that caused it.
 */
export type Grade = "primary" | "newswire" | "secondary";
const START: Record<Grade, [right: number, wrong: number]> = { primary: [4, 2], newswire: [4, 3], secondary: [3, 4] };
const LOSSES_COUNT = 1.25, FADE = 0.97, BENCH_AFTER = 3;

export interface Outcome { source: string; grade: Grade; at: number; excessPct: number; weight: number; tradeId?: string; ticker: string }
export interface Trust { source: string; grade: Grade; trust: number; start: number; right: number; wrong: number; streak: number; benched: boolean; history: { at: number; trust: number; ticker: string; excessPct: number; tradeId?: string }[] }

export const openingTrust = (g: Grade) => START[g][0] / (START[g][0] + START[g][1]);

export function newTrust(source: string, grade: Grade): Trust {
  const start = openingTrust(grade);
  return { source, grade, trust: start, start, right: 0, wrong: 0, streak: 0, benched: false, history: [] };
}

export function learn(outcomes: Outcome[]): Map<string, Trust> {
  const state = new Map<string, Trust & { a: number; b: number }>();
  for (const o of [...outcomes].sort((x, y) => x.at - y.at)) {
    const [a0, b0] = START[o.grade];
    const s = state.get(o.source) ?? { ...newTrust(o.source, o.grade), a: a0, b: b0 };
    // Old results fade toward the starting belief, then the new one is added. Bigger moves teach more.
    s.a = a0 + (s.a - a0) * FADE; s.b = b0 + (s.b - b0) * FADE;
    const size = o.weight * Math.min(1.5, Math.max(0.5, Math.abs(o.excessPct) / 2));
    if (o.excessPct > 0) { s.a += size; s.right++; s.streak = 0; }
    else { s.b += size * LOSSES_COUNT; s.wrong++; if (o.tradeId) s.streak++; }
    s.trust = s.a / (s.a + s.b);
    s.benched = s.streak >= BENCH_AFTER;
    s.history.push({ at: o.at, trust: s.trust, ticker: o.ticker, excessPct: o.excessPct, tradeId: o.tradeId });
    state.set(o.source, s);
  }
  return state;
}

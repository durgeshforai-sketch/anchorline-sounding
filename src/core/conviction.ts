import { EVENT_INFO, type EventKind } from "./vocabulary.ts";

/**
 * Conviction starts at even odds (50). Each piece of evidence pushes the odds up or down, and the
 * total is put back on a 0 to 100 scale. It ranks ideas; it is not a probability of profit.
 */
export interface Evidence { name: string; push: number; note: string }
export interface Conviction { score: number; evidence: Evidence[] }
export interface Facts {
  event: EventKind;
  strength: number;            // 0..1, how big the news is for this company
  trust: number; sourceName: string;
  otherPublishers: string[];
  tradedMinutesOld: number;
  movePct: number | null;      // against the previous close
  marketMovePct: number | null;
  rumour: boolean;
}

const logit = (p: number) => Math.log(p / (1 - p));
const pct = (n: number) => `${n > -0.05 ? "+" : "−"}${Math.abs(n).toFixed(1)}%`;

export function weigh(f: Facts): Conviction {
  const ev: Evidence[] = [];
  const info = EVENT_INFO[f.event];
  ev.push({ name: "News", push: info.pull + (f.strength - 0.5) * 0.8, note: `${info.label}, ${f.strength >= 0.7 ? "large" : f.strength >= 0.4 ? "moderate" : "small"} for this company` });
  ev.push({ name: "Source", push: logit(Math.min(0.9, Math.max(0.1, f.trust))) * 0.8, note: `${f.sourceName} is trusted ${Math.round(f.trust * 100)} out of 100` });
  const others = f.otherPublishers.length;
  ev.push({ name: "Second source", push: Math.min(0.5, others * 0.3), note: others ? `Also reported by ${f.otherPublishers.slice(0, 3).join(", ")}` : "No other publisher seen yet" });
  const age = f.tradedMinutesOld;
  ev.push({ name: "Freshness", push: age <= 20 ? 0.1 : -Math.min(1, ((age - 20) / 370) * 1), note: age < 1 ? "No trading has happened since the news" : `${Math.round(age)} market minutes old` });
  ev.push({ name: "Price", ...priceEvidence(f.movePct, f.marketMovePct) });
  if (f.rumour) ev.push({ name: "Rumour", push: -0.9, note: "Reported as talk, not confirmed" });
  const total = ev.reduce((s, e) => s + e.push, 0);
  return { score: Math.round(1000 / (1 + Math.exp(-total))) / 10, evidence: ev };
}

function priceEvidence(move: number | null, market: number | null): Omit<Evidence, "name"> {
  if (move === null) return { push: -0.2, note: "Price move not known" };
  const rel = move - (market ?? 0);
  const said = `The share is ${pct(move)} against its previous close and the market ${pct(market ?? 0)}`;
  if (rel >= 12) return { push: -0.8, note: `${said}. Most of the move has gone` };
  if (rel >= 7) return { push: -0.2, note: `${said}. Already a large move` };
  if (rel >= 0.4) return { push: 0.4, note: `${said}. Buyers agree` };
  if (rel > -0.6) return { push: 0, note: `${said}. No reaction yet` };
  return { push: -0.7, note: `${said}. Sellers disagree` };
}

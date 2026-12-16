import type { EventKind } from "./vocabulary.ts";

export interface Reading {
  event: EventKind; strength: number; rumour: boolean; quote: string; why: string; by: "rules" | "ai";
}

const NOT_NEWS = /\b(stocks? to (watch|buy|sell)|movers|why .{2,60} (stock|shares)|shares? (are|is) (trading|moving)|what'?s going on|here'?s (why|what|how)|top \d+|\d+ (stocks|reasons)|preview|ahead of earnings|earnings (scheduled|call transcript)|if you invested|options? (activity|trad)|whale|short interest|market (wrap|clubhouse|update)|insights into|peek at|deep dive|webinar|to present at|to participate|fireside|conference call|to (report|release|announce|host) .{0,40}(results|earnings|quarter)|shareholder alert|class action|investor alert|law (firm|offices)|reminds investors|lawsuit deadline)\b/i;
const BAD = /\b(miss(es|ed)?|below estimates|cuts?|lower(s|ed)|slash(es|ed)?|withdraw(s|n)?|suspend(s|ed)?|downgrade[sd]?|recall(s|ed)?|probe|investigat\w+|subpoena|fraud|bankruptcy|chapter 11|going concern|delist\w*|offering of|public offering|private placement|convertible (senior )?notes|reject(s|ed)?|complete response letter|terminat(es|ed|ion)|halts?|layoffs?|resign(s|ed)|restat\w+|warns?|plunge[sd]?|tumble[sd]?|impairment|breach|data incident)\b/i;

const GOOD: [EventKind, RegExp, number][] = [
  ["guidance_raised", /\b(rais(es|ed|ing)|boosts?|lifts?|increases?|hikes?|ups)\b.{0,50}\b(guidance|outlook|forecast|full[- ]year|fy\s?\d{2,4}|fiscal)\b/i, 0.7],
  ["regulator_approval", /\b(fda|ema|european commission|regulator)\b.{0,60}\b(approv\w+|clear(s|ed|ance)|authoriz\w+)\b|\b(approval|clearance) (from|by) .{0,20}\bfda\b|\breceives? .{0,30}(fda|510\(k\)) (approval|clearance)/i, 0.65],
  ["earnings_beat", /\b(beats?|tops?|exceed(s|ed)|surpass(es|ed)|above)\b.{0,40}\b(estimates?|consensus|expectations?|views?)\b|\brecord\b.{0,30}\b(revenue|quarter|results|earnings|sales)\b/i, 0.6],
  ["index_inclusion", /\b(to join|added to|joins|set to join|inclusion in)\b.{0,40}\b(s&p (500|midcap|smallcap)|nasdaq[- ]100|russell)/i, 0.7],
  ["buyback", /\b(buyback|share repurchase|stock repurchase|repurchase (program|authorization|plan)|accelerated share)\b/i, 0.55],
  ["takeover_target", /\bto be acquired\b|\b(agrees|agreement) to be (acquired|bought)\b|\bgoing[- ]private\b|\b(buyout|takeover|acquisition) (offer|bid|proposal)\b/i, 0.6],
  ["contract_win", /\b(awarded|wins?|secures?|lands?|receives?|selected)\b.{0,60}\b(contract|order|deal|award|agreement)\b|\bstrategic (partnership|collaboration)\b|\bmulti[- ]year (agreement|contract|deal)\b/i, 0.5],
  ["legal_win", /\b(wins?|prevails?|favou?rable)\b.{0,40}\b(ruling|verdict|lawsuit|appeal|patent|court|judgment)\b/i, 0.55],
  ["dividend_raise", /\b(rais(es|ed)|increas(es|ed)|hikes?|boosts?|special)\b.{0,30}\bdividend\b/i, 0.4],
  ["upgrade", /\b(upgrade[sd]?|initiat\w+ .{0,40}(buy|outperform|overweight))\b|\brais(es|ed)\b.{0,25}\bprice target\b/i, 0.4],
  ["product_launch", /\b(launch(es|ed)|unveils?|introduc(es|ed)|rolls? out)\b/i, 0.35],
];
const RUMOUR = /\b(reportedly|rumou?r\w*|in talks|exploring|considering|sources say|people familiar|could|may|said to be|speculation)\b/i;

/** Reads a headline by fixed patterns. Used to screen everything, and on its own when no AI model is available. */
export function readHeadline(title: string, body = ""): Reading {
  const made = (event: EventKind, strength: number, why: string): Reading => ({ event, strength, rumour: RUMOUR.test(title), quote: title.trim(), why, by: "rules" });
  if (NOT_NEWS.test(title)) return made("not_news", 0, "A roundup, preview or notice, not something that just happened.");
  for (const [event, pattern, base] of GOOD) {
    if (!pattern.test(title)) continue;
    if (BAD.test(title) && event !== "legal_win") return made("bad_news", 0.5, "Good and bad news in one headline, so it is left alone.");
    const big = /\$\s?\d+(\.\d+)?\s?(b|bn|billion)\b/i.test(title) ? 0.15 : 0;
    return made(event, Math.min(1, base + big), "");
  }
  if (BAD.test(title)) return made("bad_news", 0.5, "Bad for the share price, and the pilot never bets on falls.");
  const items = /Items? ([\d., ]+)/.exec(body)?.[1] ?? "";
  if (/\b2\.02\b/.test(items)) return made("not_news", 0.2, "Results filed, but the filing title alone does not say whether they were good.");
  return made("not_news", 0.1, "No event that the pilot trades on.");
}

const COMMON_WORDS = new Set(["A", "AI", "ALL", "AM", "AN", "ARE", "AT", "BE", "BIG", "CEO", "CFO", "DAY", "EV", "FDA", "FOR", "GO", "HAS", "IPO", "IT", "NEW", "NOW", "ON", "ONE", "OR", "OUT", "PM", "SEC", "SO", "US", "USA", "WELL"]);

/** Finds tickers only where they are marked as such: "(NYSE: CAT)". A bare word never counts. */
export function findTickers(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\b(?:NYSE(?: American| Arca)?|NASDAQ(?:[- ]?(?:GS|GM|CM))?|AMEX|CBOE)\s*[:：]\s*([A-Z]{1,5}(?:\.[A-Z])?)\b/gi)) found.add(m[1]!.toUpperCase());
  return [...found];
}
export const plausibleTicker = (t: string) => /^[A-Z]{1,5}(\.[A-Z])?$/.test(t) && (t.length > 1 || !COMMON_WORDS.has(t));

const flat = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\p{L}\p{N}$%.]+/gu, " ").trim();
export const quoteIn = (quote: string, text: string) => quote.trim().length >= 12 && flat(text).includes(flat(quote));

/** Banks and rating firms whose names lead headlines about other companies. */
const RATERS: Record<string, RegExp> = {
  MCO: /moody/i, SPGI: /s&p|standard & poor/i, MS: /morgan stanley/i, GS: /goldman/i, JPM: /jp ?morgan/i, C: /citi/i, BAC: /bank of america|bofa/i, WFC: /wells fargo/i, DB: /deutsche/i, UBS: /ubs/i, BCS: /barclays/i,
  RY: /rbc/i, TD: /td cowen/i, BMO: /bmo/i, BNS: /scotiabank/i, MFG: /mizuho/i, HSBC: /hsbc/i, JEF: /jefferies/i, EVR: /evercore/i, PIPR: /piper/i, SF: /stifel/i, RJF: /raymond james/i, KEY: /keybanc/i, TFC: /truist/i, OPY: /oppenheimer/i,
};
const RATING_ACT = /\b(upgrades?|downgrades?|initiates?|maintains?|reiterates?|raises?|lifts?|boosts?|adjusts?|assigns?|affirms?|starts|resumes?)\b/i;
const RATING_WORD = /\b(ratings?|price target|coverage|outperform|overweight|buy|hold|neutral|equal[- ]?weight|sector perform|market perform)\b/i;
/** Why an analyst's or rating firm's headline is no reason to buy this stock, or null when it is fine. */
export function weakRating(title: string, ticker: string | null): string | null {
  const act = RATING_ACT.exec(title);
  if (!act || !RATING_WORD.test(title)) return null;
  if (ticker && RATERS[ticker]?.test(title.slice(0, act.index))) return "The company named gave the rating; the news is about someone else.";
  if (/\b(maintains?|reiterates?|keeps?|affirms?)\b/i.test(title) && /\b(hold|neutral|equal[- ]?weight|underweight|underperform|sell|sector perform|market perform|in[- ]?line)\b/i.test(title)) return "The analyst kept a rating that does not recommend buying.";
  return null;
}

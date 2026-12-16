import { inNewYork, istTime, newYorkTime, sellBy, showIST, tradedMinutes, tradingDays } from "./clock.ts";
import { weigh } from "./conviction.ts";
import { brackets, checkEntry, sizeEntry, trimFor, type Candidate, type Desk } from "./gates.ts";
import { findTickers, quoteIn, readHeadline } from "./headlines.ts";
import { readLetter } from "./letters.ts";
import { OPENING_RULES, rulesAt, type Amendment } from "./rulebook.ts";
import { learn, type Outcome } from "./trust.ts";

export interface SelfCheck { group: string; says: string; got: unknown; want: unknown; ok: boolean }

const at = newYorkTime("2026-12-15", "10:30"); // a Tuesday, mid-session
const cand: Candidate = { ticker: "TEST", sector: "technology", event: "contract_win", source: "Benzinga", score: 80, price: 50, bid: 49.98, ask: 50, dollarVolume: 9e7, tradable: true, linkOpens: true, quoteFound: true, reason: "x".repeat(90), halted: false, benched: false, earningsSoon: null, movePct: 1 };
const desk: Desk = { at, equity: 100_000, cash: 100_000, dayPct: 0, drawdownPct: 0, vix: 18, belowTrend: false, firstDay: "2026-12-14", holdings: [], boughtToday: 0, recentTickers: [], marketPct: 0.2 };
const fails = (c: Partial<Candidate>, d: Partial<Desk> = {}, r = {}) => checkEntry({ ...cand, ...c }, { ...desk, ...d }, { ...OPENING_RULES, ...r }).filter((x) => !x.ok).map((x) => x.name);
const letter = (text: string, when = at) => readLetter("", text, when);
const patch = (text: string) => letter(text).patch;
const day = (t: number | null) => (t === null ? null : inNewYork(t).day);
const outcomes = (...ex: number[]): Outcome[] => ex.map((excessPct, i) => ({ source: "S", grade: "newswire", at: i, excessPct, weight: 1, tradeId: `t${i}`, ticker: "T" }));

/** The rules, checked against the code that is actually running. Used by the test suite and shown on the dashboard. */
export function selfCheck(): SelfCheck[] {
  const out: SelfCheck[] = [];
  const is = (group: string, says: string, got: unknown, want: unknown) => out.push({ group, says, got, want, ok: JSON.stringify(got) === JSON.stringify(want) });

  is("Time", "Bought Monday, sold by Wednesday 3:30 pm New York", sellBy(newYorkTime("2026-12-14", "10:00"), 3, ["2026-12-18"]), newYorkTime("2026-12-16", "15:30"));
  is("Time", "Bought Thursday, the pilot's last day cuts it to Friday", day(sellBy(newYorkTime("2026-12-17", "10:00"), 3, ["2026-12-18"])), "2026-12-18");
  is("Time", "Holidays are not trading days", tradingDays("2026-12-24", "2026-12-29"), ["2026-12-24", "2026-12-28", "2026-12-29"]);
  is("Time", "Christmas Eve sales happen before the early close", sellBy(newYorkTime("2026-12-22", "10:00"), 3, []), newYorkTime("2026-12-24", "12:30"));
  is("Time", "News from last night is still untraded at the open", tradedMinutes(newYorkTime("2026-12-14", "19:00"), newYorkTime("2026-12-15", "09:40")), 10);
  is("Time", "The report at 7:15 pm in India is before the US open", istTime("2026-12-15", "19:15") < newYorkTime("2026-12-15", "09:30"), true);

  is("Size", "A strong idea gets 8% of the portfolio", sizeEntry(cand, desk, OPENING_RULES).qty, 159);
  is("Size", "A weaker idea gets 5%", sizeEntry({ ...cand, score: 65 }, desk, OPENING_RULES).qty, 99);
  is("Size", "Below the bar buys nothing", sizeEntry({ ...cand, score: 61.9 }, desk, OPENING_RULES).qty, 0);
  is("Size", "Nervous markets halve it", sizeEntry(cand, { ...desk, vix: 26 }, OPENING_RULES).qty, 79);
  is("Size", "Big economic news halves it", sizeEntry(cand, { ...desk, release: "US GDP" }, OPENING_RULES).qty, 79);
  is("Size", "Two reasons for care halve it once, not twice", sizeEntry(cand, { ...desk, vix: 26, release: "US GDP" }, OPENING_RULES).qty, 79);
  is("Size", "Cash kept back is never spent", sizeEntry(cand, { ...desk, cash: 7_000 }, OPENING_RULES).qty, 39);
  is("Size", "With only the reserve left, nothing is bought", sizeEntry(cand, { ...desk, cash: 5_000 }, OPENING_RULES).qty, 0);
  is("Size", "A holding at 10.2% is trimmed, one at 8% is left alone", [trimFor(10_200, 50, 204, 100_000, OPENING_RULES), trimFor(8_000, 50, 160, 100_000, OPENING_RULES)], [20, 0]);
  is("Size", "A limit of 5% caps purchases at 4.5%", rulesAt(at, [{ id: "a", at: 1, from: 1, until: null, patch: { maxPositionPct: 5 }, by: "", summary: "" }]).fullSizePct, 4.5);
  is("Size", "The stop is at least 2.5% and at most 6% away", [brackets(100, 0.5, OPENING_RULES).stop, brackets(100, 9, OPENING_RULES).stop], [97.5, 94]);

  is("Checks", "A good candidate passes every check", fails({}), []);
  is("Checks", "No working link, no trade", fails({ linkOpens: false }), ["Link opens"]);
  is("Checks", "No matching quote, no trade", fails({ quoteFound: false }), ["Quote is in the source"]);
  is("Checks", "No written reason, no trade", fails({ reason: "Looks good" }), ["Reason written"]);
  is("Checks", "Buying stops after a 3% day", fails({}, { dayPct: -3.1 }), ["Day's loss within limit"]);
  is("Checks", "Buying stops 6% below the peak", fails({}, { drawdownPct: 6 }), ["Fall from peak within limit"]);
  is("Checks", "Nothing is bought in the last 45 minutes", fails({}, { at: newYorkTime("2026-12-15", "15:20") }), ["Market hours"]);
  is("Checks", "Nothing is bought after the pilot ends", fails({}, { at: newYorkTime("2026-12-21", "10:30") }), ["Pilot is running"]);
  is("Checks", "A fifth stock in one sector is refused", fails({}, { holdings: ["A", "B", "C", "D"].map((ticker) => ({ ticker, sector: "technology" as const, value: 5000 })) }), ["Sector not crowded"]);
  is("Checks", "A stock already held is not bought again", fails({}, { holdings: [{ ticker: "TEST", sector: "energy", value: 5000 }] }), ["Not already in play"]);
  is("Checks", "A benched source cannot trigger a trade", fails({ benched: true }), ["Source allowed"]);

  is("News", "A raised outlook is recognised", readHeadline("Acme raises full-year guidance").event, "guidance_raised");
  is("News", "Good and bad together is left alone", readHeadline("Acme beats estimates but cuts outlook").event, "bad_news");
  is("News", "Roundups are not news", readHeadline("Why Acme shares are trading higher today").event, "not_news");
  is("News", "Talk is marked as rumour", readHeadline("Acme reportedly wins Navy contract").rumour, true);
  is("News", "Tickers count only when marked", [findTickers("Now is the time, says ALL"), findTickers("Caterpillar (NYSE: CAT) wins")], [[], ["CAT"]]);
  is("News", "Quotes must match the text", [quoteIn("raised its full-year outlook", "Acme raised its full‑year outlook today"), quoteIn("doubled its profit forecast", "Acme raised its outlook")], [true, false]);
  const fact = { event: "contract_win" as const, strength: 0.5, trust: 0.57, sourceName: "B", otherPublishers: [], tradedMinutesOld: 5, movePct: 1, marketMovePct: 0, rumour: false };
  is("News", "A second publisher raises conviction", weigh({ ...fact, otherPublishers: ["C"] }).score > weigh(fact).score, true);
  is("News", "A falling price lowers conviction below the bar", weigh({ ...fact, movePct: -2 }).score < OPENING_RULES.smallBar, true);

  is("Trust", "Wrong calls cost more than right calls earn", (() => { const t = learn(outcomes(2, -2)).get("S")!; return t.trust < t.start; })(), true);
  is("Trust", "Three wrong trades running benches a source", learn(outcomes(-1, -1, -1)).get("S")!.benched, true);
  is("Trust", "One right trade clears the count", learn(outcomes(-1, -1, 1, -1)).get("S")!.benched, false);

  is("Email", "No single position above 5%", patch("From today, no single position should be above 5% of the portfolio."), { maxPositionPct: 5 });
  is("Email", "Cap at 7 percent per stock", patch("Please cap us at 7 percent per stock."), { maxPositionPct: 7 });
  is("Email", "Keep 30% in cash", patch("Keep at least 30% in cash from now on."), { minCashPct: 30 });
  is("Email", "Sell within two trading days", patch("Positions must now be sold within two trading days."), { maxHoldDays: 2 });
  is("Email", "Hold for no more than 1 day", patch("We should hold for no more than 1 day."), { maxHoldDays: 1 });
  is("Email", "Avoid energy", patch("Avoid energy stocks please."), { blockedSectors: ["energy"] });
  is("Email", "Only healthcare", patch("Buy only healthcare names from now on."), { blockedSectors: [], onlySectors: ["healthcare"] });
  is("Email", "Do not trade Tesla", patch("Do not buy TSLA any more."), { blockedTickers: ["TSLA"] });
  is("Email", "Stop buying until Thursday", [patch("No new positions until Thursday."), day(letter("No new positions until Thursday.").until)], [{ paused: true }, "2026-12-17"]);
  is("Email", "Close everything by Friday", patch("Close all positions by Friday."), { sellAllBy: "2026-12-18" });
  is("Email", "Sell everything now", letter("Sell everything now.").sell, { all: true, tickers: [], sectors: [] });
  is("Email", "Tighter stop-loss", patch("Set the stop-loss at 3%."), { minStopPct: 3, maxStopPct: 3 });
  is("Email", "At most 3 trades a day", patch("No more than 3 new trades a day."), { maxNewPerDay: 3 });
  is("Email", "Extend to 23 December", patch("Extend the pilot to 23 December."), { lastDay: "2026-12-23" });
  is("Email", "Send the report at 6 pm", patch("Please send the report at 6 pm."), { reportAt: "18:00" });
  is("Email", "A question changes nothing", [letter("Why did we buy Nvidia yesterday?").kind, patch("Why did we buy Nvidia yesterday?")], ["question", {}]);
  is("Email", "Margin is refused", letter("Use margin to buy more.").kind, "refused");
  is("Email", "Everything in one stock is refused", letter("Put everything into TSLA today.").kind, "refused");
  is("Email", "A 60% limit is outside the wall", [letter("Raise the single stock limit to 60%.").patch, letter("Raise the single stock limit to 60%.").kind], [{}, "refused"]);
  is("Email", "Quoted old text is not a new order", patch("Thanks, looks good.\n\nOn Mon, 14 Dec 2026 at 19:15, Pilot wrote:\n> No single position above 2%"), {});
  const soon: Amendment = { id: "a", at, from: at + 1000, until: at + 5000, patch: { paused: true }, by: "Karthik", summary: "" };
  is("Email", "A dated change starts and ends on time", [0, 2000, 6000].map((x) => rulesAt(at + x, [soon]).paused), [false, true, false]);
  void showIST;
  return out;
}

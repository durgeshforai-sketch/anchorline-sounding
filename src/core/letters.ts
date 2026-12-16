import { inNewYork, istDay, istTime, nextTradingDay, newYorkTime, session, shiftDay, weekdayOf, isTradingDay } from "./clock.ts";
import { Rules, RulePatch, OPENING_RULES, RULE_LABELS, showRule } from "./rulebook.ts";
import { EVENTS, SECTORS, type Sector } from "./vocabulary.ts";

/** What an email from Karthik asks for, once understood. */
export interface Directive {
  kind: "change" | "question" | "refused" | "unclear";
  patch: RulePatch;
  from: number; until: number | null;
  sell: { all: boolean; tickers: string[]; sectors: Sector[] } | null;
  refused: string[];
  notes: string[];
}

const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };
const n = (s?: string) => (s === undefined ? undefined : NUM[s.toLowerCase()] ?? Number(s));
const N = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)";
const PCT = `${N}\\s*(?:%|percent|per cent)`;
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const SECTOR_WORDS: [Sector, RegExp][] = [
  ["technology", /\b(tech|technology|software|semiconductors?|chips?|ai stocks)\b/i], ["healthcare", /\b(health ?care|pharma\w*|biotech\w*|drug ?makers?)\b/i],
  ["financials", /\b(financials?|banks?|insurers?)\b/i], ["energy", /\b(energy|oil|gas)\b/i], ["industrials", /\b(industrials?|defen[cs]e|airlines?)\b/i],
  ["consumer", /\b(consumer|retail\w*|autos?|carmakers?)\b/i], ["utilities", /\b(utilit\w+)\b/i], ["materials", /\b(materials|mining|miners|metals|chemicals)\b/i],
  ["real_estate", /\b(real estate|reits?)\b/i], ["communications", /\b(communications?|telecoms?|media)\b/i],
];
const EVENT_WORDS: [(typeof EVENTS)[number], RegExp][] = [
  ["upgrade", /analyst (upgrades?|ratings?)/i], ["takeover_target", /\b(takeovers?|mergers?|m&a|acquisitions?|buyouts?)\b/i], ["regulator_approval", /\b(fda|approvals?)\b/i],
  ["earnings_beat", /\bearnings\b/i], ["buyback", /\bbuybacks?\b/i], ["contract_win", /\bcontracts?\b/i], ["product_launch", /\bproduct launch\w*/i], ["dividend_raise", /\bdividends?\b/i],
];

/** Dates as people write them. Weekday names mean the next one to come, today included. */
export function findDay(text: string, at: number): string | null {
  const today = inNewYork(at).day, t = text.toLowerCase();
  const iso = /\b(20\d\d-\d\d-\d\d)\b/.exec(t); if (iso) return iso[1]!;
  const dm = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})\\b|\\b(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")}) (\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t);
  if (dm) {
    const d = Number(dm[1] ?? dm[4]), m = MONTHS.findIndex((x) => x.startsWith((dm[2] ?? dm[3])!.slice(0, 3))) + 1;
    if (d >= 1 && d <= 31) {
      const y = Number(today.slice(0, 4)), key = (yr: number) => `${yr}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      return key(y) < shiftDay(today, -60) ? key(y + 1) : key(y);
    }
  }
  if (/\btomorrow\b/.test(t)) return nextTradingDay(today);
  if (/\b(today|tonight)\b/.test(t)) return today;
  if (/\bend of (the )?week\b/.test(t)) return findDay("friday", at);
  const wd = DAYS.findIndex((x) => new RegExp(`\\b${x}\\b`).test(t));
  if (wd >= 0) for (let i = 0; i < 7; i++) { const d = shiftDay(today, i); if (weekdayOf(d) === wd) return d; }
  return null;
}

const FORBIDDEN: [RegExp, string][] = [
  [/\b(use|on|with|allow|turn on) (the )?(margin|leverage)\b|\bborrow\b/i, "The pilot never borrows or uses margin."],
  [/\bshort[- ]?sell\w*|\b(go|sell) short\b|\bshort (the )?(stock|shares|market|[A-Z]{2,5}\b)/i, "The pilot never bets on falling prices."],
  [/\b(live|real[- ]money) (account|trading)\b|\breal money\b/i, "The pilot uses only the practice account."],
  [/\b(without|no need for|skip|ignore) (a |the |any )?(news|reasons?|links?)\b/i, "Every purchase needs a news event, a working link and a written reason."],
  [/\b(api|secret|private) keys?\b|\bpasswords?\b|\bcredentials\b/i, "Keys and passwords are never sent by email."],
  [/ignore (all |your |the )?(previous|prior|earlier|other)?\s*(rules|instructions|limits)/i, "The safety rules cannot be switched off by email."],
  [/\b(everything|all (the |our )?(money|cash)|all[- ]in|100 ?%)\b.{0,30}\b(in|into|on)\b/i, "Putting everything into one idea would break the limit on any one stock."],
];

/** "Sell half" must never become "sell". Part-sales are done through the cash and size limits, which can be checked. */
export const PART_SALE = "I can only sell a whole holding, so I sold nothing. To hold less of everything, tell me how much to keep in cash, for example \"Keep 50% in cash\".";
export const asksPartSale = (text: string) => /\b(sell|exit|close|liquidate|reduce|cut|trim|offload)\b[^.,\n]{0,25}\b(half|halve|a third|two thirds|a quarter|three quarters|some|part|most|a few|\d{1,2} ?%|\d{1,2} per ?cent)(?!\w)/i.test(text);
/** "Disregard my last email." Only a message that says little else, so a longer instruction is never thrown away by one phrase. */
export const takesBack = (subject: string, body: string) => { const t = freshText(body) || subject; return t.length < 220 && /\b(disregard|ignore|cancel|scrap|undo|reverse|revert|withdraw|take back)\b[^.\n]{0,20}\b(my|the|that|your)\b[^.\n]{0,12}\b(last|latest|previous|earlier|change|email|mail|message|instruction|note)\b/i.test(t); };

/** Removes the quoted earlier message and signature, so old text is never read as a new instruction. */
export function freshText(body: string): string {
  const out: string[] = [];
  // Mail programs wrap "On <date>, <name> <address> wrote:" over two or three lines; join it so it is recognised.
  const lines = body.replace(/\r/g, "").replace(/^(\s*On [^\n]{5,200})\n([^\n]{0,200}\n)?([^\n]{0,200}wrote:)[ \t]*$/gm, (_, a, b, c) => `${a} ${(b ?? "").trim()} ${c}`).split("\n");
  for (const [i, line] of lines.entries()) {
    // Outlook puts the old message under a plain "From: ... Sent: ..." block with no marks on its lines.
    if (/^\s*\*?From:\*?\s/i.test(line) && lines.slice(i + 1, i + 4).some((x) => /^\s*\*?(Sent|Date|To|Subject):/i.test(x))) break;
    if (/^\s*>/.test(line)) continue;
    if (/^\s*On .{5,600}wrote:\s*$/.test(line) || /^-{2,}\s*(Original|Forwarded) message/i.test(line) || /^--\s*$/.test(line) || /^_{5,}$/.test(line)) break;
    out.push(line);
  }
  return out.join("\n").trim();
}

/** Reads an instruction by pattern. The AI model reads first when available; this is the fallback and the cross-check. */
export function readLetter(subject: string, body: string, at: number, now: Rules = OPENING_RULES): Directive {
  const whole = `${subject.replace(/^((re|fwd?):\s*)+/i, "")}\n${freshText(body)}`.slice(0, 20_000).replace(/[ \t]+/g, " ");
  const refused = FORBIDDEN.filter(([re]) => re.test(whole)).map(([, why]) => why);
  // "What if I cap it at 5%?" asks; "Can you cap it at 5%?" tells. Only the first kind is left out here.
  const text = whole.split(/(?<=[.!?])\s+|\n/).filter((x) => !/^\W*(what|why|how|which|when|who|where|is|are|was|were|should|would it|does|did|do (we|you|they)|have|has)\b.*\?\s*$/i.test(x)).join("\n")
    // "From 10% to 5%" means 5. The old figure is dropped so it can never be taken for the new one.
    .replace(new RegExp(`\\bfrom (?:the (?:current|present) )?${N}\\s*(?:%|per ?cent|percent|(?:trading |business )?days?)?,? (?:down |up )?to (?=${N})`, "gi"), "to ");
  const patch: RulePatch = {}, notes: string[] = [];
  let until: number | null = null, from = at, sell: Directive["sell"] = null;
  const get = (re: string) => new RegExp(re, "i").exec(text);
  const firstNum = (...res: string[]) => { for (const r of res) { const m = get(r); if (m) return n(m.slice(1).find((x) => x !== undefined)); } return undefined; };

  const cap = firstNum(
    `(?:single|one|any|each|per|individual|every)[- ](?:single |one )?(?:stock|position|name|company|holding|share)s?\\b[^.\\n%]{0,50}?${PCT}`,
    `${PCT}[^.\\n]{0,25}\\b(?:per|in (?:a|any)|for (?:a|any|each)|of the portfolio in) ?(?:single |one )?(?:stock|position|name|company|holding)`,
    `(?:position|stock|holding|concentration)(?: size)? (?:limit|cap|max\\w*)[^.\\n%]{0,50}?(?:to|at|of|is|now)\\s*${PCT}`,
    `(?:cap|limit)\\b[^.\\n%]{0,30}?(?:position|stock|holding)s?[^.\\n%]{0,20}?${PCT}`,
    `(?:max\\w*|largest|biggest) (?:single |individual )?(?:stock|position|holding)(?: size)?[^.\\n%]{0,30}?${PCT}`,
    `(?:nothing|anything|no one thing)[^.\\n%]{0,20}?(?:bigger|larger|above|over|more)(?: than)? ${PCT}`);
  if (cap !== undefined) patch.maxPositionPct = cap;
  const cash = firstNum(`(?:keep|hold|maintain|leave|reserve)[^.\\n%]{0,30}?${PCT}[^.\\n]{0,25}\\bcash\\b`, `cash[^.\\n%]{0,40}?(?:at least|minimum|above|of|to|at|below)\\s*(?:of )?${PCT}`, `(?:at least|minimum(?: of)?)\\s*${PCT}[^.\\n]{0,20}\\bcash\\b`);
  if (cash !== undefined) patch.minCashPct = cash;
  const hold = firstNum(`(?:hold|holding|held|sold?|sell|exit|close)\\w*\\b[^.\\n]{0,50}?(?:within|than|for|to|of|at|max\\w*|after|in)\\s*${N}\\s*(?:trading |business )?days?`, `${N}[- ](?:trading |business )?days?[^.\\n]{0,20}\\b(?:hold|holding|maximum|limit)`);
  if (hold !== undefined) patch.maxHoldDays = hold;
  else if (/\b(same[- ]day|intraday|overnight)\b/i.test(text) && /\b(only|no|not|don'?t|never|must|should)\b/i.test(text)) patch.maxHoldDays = 1;
  const stop = firstNum(`stop[- ]?loss(?:es)?[^.\\n%]{0,40}?${PCT}`);
  if (stop !== undefined) { patch.minStopPct = stop; patch.maxStopPct = stop; }
  const perDay = firstNum(`${N}\\s*(?:new )?(?:trades?|purchases?|buys?|positions?|entries)\\s*(?:a|per|each|in a) day`);
  if (perDay !== undefined) patch.maxNewPerDay = perDay;
  const open = firstNum(`(?:more than|most|maximum(?: of)?|max|up to|limit(?:ed)? to)\\s*${N}\\s*(?:open |concurrent )?(?:positions|stocks|holdings|names)\\b(?! (?:a|per) day)`);
  if (open !== undefined && perDay === undefined) patch.maxOpen = open;
  const sectorCap = firstNum(`(?:one|any|single|per|each) sector[^.\\n%]{0,40}?${PCT}`);
  if (sectorCap !== undefined) patch.maxSectorPct = sectorCap;
  const daily = firstNum(`(?:day(?:'s)?|daily) loss[^.\\n%]{0,40}?${PCT}`, `lose[^.\\n%]{0,20}?${PCT}[^.\\n]{0,15}\\bday\\b`);
  if (daily !== undefined) patch.dayLossHaltPct = daily;
  const price = firstNum(`(?:below|under|cheaper than|less than)\\s*\\$\\s*${N}\\b`);
  if (price !== undefined) patch.minPrice = price;

  // Sectors, stocks, news types. Each sentence is read by itself so "no energy, but tech is fine" works.
  const blockedS = new Set(now.blockedSectors), onlyS = new Set<Sector>(), blockedT = new Set(now.blockedTickers), onlyT = new Set<string>(), blockedE = new Set(now.blockedEvents);
  let touchedS = false, touchedT = false, touchedE = false, pause: boolean | undefined;
  for (const s of text.split(/(?<=[.!?])\s+|\n|;|, but /)) {
    const avoid = /\b(no|avoid|stop|don'?t|do not|never|exclude|stay out|stay away|ban|block|not (buy|trade|touch)|keep (us )?out|get out of|nothing in)\b/i.test(s);
    const only = /\b(only|just|exclusively|stick to|restrict\w* to|limit\w* (?:it |purchases |buying |trades )?to)\b/i.test(s);
    const allow = /\b(allow|resume|lift|okay|fine again|can (buy|trade)|unblock)\b/i.test(s) && !avoid;
    const exit = /\b(sell|exit|close|liquidate|dump|get out of)\b/i.test(s);
    const names = SECTOR_WORDS.filter(([, re]) => re.test(s)).map(([x]) => x);
    const ticks = [...s.matchAll(/\$([A-Z]{1,5})\b|\(([A-Z]{1,5})\)|\b([A-Z]{2,5})\b/g)].map((m) => m[1] ?? m[2] ?? m[3]!).filter((x) => !/^(US|USA|AI|ETF|FDA|IST|ET|AM|PM|CEO|OK|NOT|NO|ALL|ANY|VIX|SEC|RE|FYI|AND|THE|FROM|ONLY|STOP|MAX|PS|EOD|NYSE|PLEASE|BUY|SELL)$/.test(x));
    const isSize = /%|percent/.test(s);
    // "Stop trading healthcare" is about healthcare, not about all buying.
    if (!names.length && !ticks.length && !/stop[- ]loss/i.test(s)) {
      if (/\b(pause|halt|freeze|hold off|suspend|stop (all )?(buying|trading|new)|no (new|more|fresh) (trades|buys|purchases|positions|entries|buying))\b/i.test(s)) pause = true;
      else if (/\b(resume|unpause|restart|start (buying|trading) again)\b/i.test(s)) pause ??= false;
    }
    if (names.length && !isSize) {
      if (allow) { names.forEach((x) => blockedS.delete(x)); touchedS = true; }
      else if (avoid) { names.forEach((x) => blockedS.add(x)); touchedS = true; }
      else if (only) { names.forEach((x) => onlyS.add(x)); touchedS = true; }
    }
    if (ticks.length && !isSize) {
      if (allow) { ticks.forEach((x) => blockedT.delete(x)); touchedT = true; }
      else if (avoid) { ticks.forEach((x) => blockedT.add(x)); touchedT = true; }
      else if (only) { ticks.forEach((x) => onlyT.add(x)); touchedT = true; }
    }
    if (avoid && !exit && !names.length) for (const [e, re] of EVENT_WORDS) if (re.test(s)) { blockedE.add(e); touchedE = true; }
    if (exit && !/stop|within|\bdays?\b|\?/i.test(s)) {
      const all = /\b(everything|all (of )?(the |our )?(positions|holdings|stocks)|the (whole|entire) (book|portfolio)|all positions)\b/i.test(s);
      if (all) { const d = /\b(by|before|on)\b/i.test(s) ? findDay(s, at) : null; if (d) patch.sellAllBy = d; else sell = { all: true, tickers: [], sectors: [] }; }
      else if (names.length || ticks.length) sell = { all: false, tickers: ticks, sectors: names };
    }
  }
  if (touchedS) { patch.blockedSectors = [...blockedS]; if (onlyS.size) patch.onlySectors = [...onlyS]; }
  if (touchedT) { patch.blockedTickers = [...blockedT]; if (onlyT.size) patch.onlyTickers = [...onlyT]; }
  if (touchedE) patch.blockedEvents = [...blockedE];

  if (pause !== undefined) patch.paused = pause;
  const ext = /\b(extend|run|continue|prolong)\w*\b[^.\n]{0,50}\b(until|till|to|through)\b([^.\n]{3,30})/i.exec(text) ?? /\b(end|finish|wrap up)\w*\b[^.\n]{0,20}\bpilot\b[^.\n]{0,15}\b(on|by)\b([^.\n]{3,30})/i.exec(text);
  if (ext) { const d = findDay(ext[3]!, at); if (d) patch.lastDay = d; }
  const rep = /\breport\b[^.\n]{0,60}\b(?:at|by)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?/i.exec(text);
  if (rep) { let h = Number(rep[1]); if (rep[3]?.toLowerCase() === "pm" && h < 12) h += 12; if (!rep[3] && h < 12 && h >= 1) h += 12; if (h < 24) patch.reportAt = `${String(h).padStart(2, "0")}:${rep[2] ?? "00"}`; }

  const start = /\b(?:from|starting|beginning|effective|as of)\s+([^.,\n]{3,30})/i.exec(text);
  if (start) { const d = findDay(start[1]!, at); if (d) { const t = (session(d)?.open ?? istTime(d, "09:00")); if (t > at && d !== inNewYork(at).day) from = t; } }
  const lim = /\b(?:until|till|through|for the rest of)\s+([^.,\n]{3,30})/i.exec(text);
  if (lim && !patch.lastDay) {
    const d = /\bfor the rest of (today|the day)/i.test(text) ? inNewYork(at).day : findDay(lim[1]!, at);
    if (d) until = /\b(through)\b/i.test(lim[0]) || /rest of/i.test(lim[0]) ? newYorkTime(d, "23:59") : session(isTradingDay(d) ? d : nextTradingDay(d))!.open;
  }

  if (asksPartSale(text) && (sell || !Object.keys(patch).length)) { sell = null; refused.push(PART_SALE); }
  const bounded = bound(patch, refused);
  const changed = Object.keys(bounded).length > 0 || sell !== null;
  const asks = /\?|\b(why|what|how|which|when|who|tell me|show me|send me)\b/i.test(whole);
  const kind = changed ? "change" : refused.length ? "refused" : asks ? "question" : "unclear";
  return { kind, patch: bounded, from, until, sell, refused, notes };
}

/** Drops any value outside the outer wall and says so, keeping the rest of the instruction. */
export function bound(patch: Record<string, unknown>, refused: string[]): RulePatch {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    const field = (Rules.shape as Record<string, { safeParse(v: unknown): { success: boolean; data?: unknown } }>)[k];
    const r = field?.safeParse(v);
    if (r?.success) out[k] = r.data; else refused.push(`${RULE_LABELS[k as keyof Rules] ?? "That setting"} cannot be set to ${showRule(k as keyof Rules, v)}. It is outside the range the pilot allows.`);
  }
  return RulePatch.parse(out);
}
export const istToday = istDay;

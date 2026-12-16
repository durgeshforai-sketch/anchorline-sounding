import { createHash } from "node:crypto";
import { findTickers } from "../core/headlines.ts";
import { sectorFromSic, type Sector } from "../core/vocabulary.ts";
import { CALENDAR, isBig, type Release } from "../core/economy.ts";
import type { Grade } from "../core/trust.ts";

const AGENT = "AnchorlineNightDesk/1.0 (paper-trading research)";
export interface Found { id: string; title: string; url: string; body: string; tickers: string[]; published: number; publisher: string; grade: Grade }
export interface Wire { id: string; name: string; grade: Grade; everyMinutes: number; why: string; needs?: string; pull(after: number, now: number): Promise<Found[]> }

async function get(url: string, agent = AGENT, timeout = 12_000): Promise<Response> {
  const r = await fetch(url, { headers: { "user-agent": agent, accept: "*/*" }, signal: AbortSignal.timeout(timeout), redirect: "follow" });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r;
}
const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp|rsquo|lsquo|rdquo|ldquo|mdash|ndash|reg|trade);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", reg: "®", trade: "™" })[e]!)
  .replace(/\s+/g, " ").trim();
const tag = (x: string, name: string) => decode(decode(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(x)?.[1] ?? ""));
export const storyId = (url: string) => createHash("sha256").update(url.replace(/[?#].*$/, "").toLowerCase()).digest("hex").slice(0, 16);

export function parseRss(xml: string) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)].map(([x]) => ({
    title: tag(x, "title"), url: tag(x, "link"), body: tag(x, "description"), published: Date.parse(tag(x, "pubDate").replace(/ UT$/, " UTC")), raw: x,
  })).filter((i) => i.title && /^https?:/.test(i.url));
}
const english = (s: string) => !/[　-鿿가-힯]/.test(s) && (s.match(/\b(der|die|das|und|f[üu]r|para|con|del|los|avec|pour|les|des|une|della|nella|il|nuovo|di|las)\b/gi)?.length ?? 0) < 2;

const rssWire = (id: string, name: string, urls: string[], why: string, everyMinutes = 2): Wire => ({
  id, name, grade: "primary", everyMinutes, why,
  async pull(after) {
    const pages = await Promise.allSettled(urls.map(async (u) => parseRss(await (await get(u)).text())));
    if (pages.every((p) => p.status === "rejected")) throw (pages[0] as PromiseRejectedResult).reason;
    const items = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : []));
    return items.filter((i) => i.published >= after && english(i.title)).map((i) => ({ id: storyId(i.url), title: i.title, url: i.url.replace(/^http:/, "https:").replace(/\?feedref=.*$/, ""), body: i.body, tickers: findTickers(`${i.title} ${i.body}`), published: i.published, publisher: name, grade: "primary" as const }));
  },
});

const prn = (x: string) => `https://www.prnewswire.com/rss/${x}/${x}-list.rss`;

export function publicWires(env: Record<string, string | undefined>): Wire[] {
  return [
    rssWire("prnewswire", "PR Newswire", ["https://www.prnewswire.com/rss/news-releases-list.rss", ...["health-latest-news", "business-technology-latest-news", "energy-latest-news", "heavy-industry-manufacturing-latest-news", "consumer-products-retail-latest-news", "financial-services-latest-news"].map(prn)], "The company's own announcement, usually the first public word."),
    rssWire("businesswire", "Business Wire", ["JeEVlZWA", "JeEFtRWA", "JeEFtRWw", "JeEVlZXw", "JeEFpRVQ"].map((c) => `https://feed.businesswire.com/rss/home/?rss=G1QFDERJXk${c}==`), "The company's own announcement, with exchange tickers in the text."),
    {
      id: "sec", name: "SEC filings", grade: "primary", everyMinutes: 3, needs: "SEC_CONTACT", why: "Announcements filed with the US regulator. Permanent links.",
      async pull(after, now) {
        const contact = env.SEC_CONTACT!; const d = (t: number) => new Date(t).toISOString().slice(0, 10);
        const r = await (await get(`https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent('"today announced" OR "announced today"')}&forms=8-K&dateRange=custom&startdt=${d(after)}&enddt=${d(now)}`, `AnchorlineNightDesk ${contact}`)).json() as any;
        return (r.hits?.hits ?? []).flatMap((h: any): Found[] => {
          const [acc, file] = String(h._id).split(":") as [string, string], s = h._source, name = String(s.display_names?.[0] ?? "");
          // Only the press-release exhibit says what happened; the cover page does not.
          if (!/^EX-99/i.test(s.file_type ?? "")) return [];
          const tickers = (/\(([A-Z]{1,5}(?:, [A-Z.\-]+)*)\)/.exec(name)?.[1] ?? "").split(", ").filter(Boolean).slice(0, 1);
          const url = `https://www.sec.gov/Archives/edgar/data/${Number(s.ciks?.[0])}/${acc.replaceAll("-", "")}/${file}`;
          // The index gives a date, not a time. Seen today means filed since the last look; older dates count from that day's close.
          // After a gap in polling that shortcut would make old filings look fresh, so they count from early that morning.
          const watching = now - after < 2 * 3_600_000;
          const published = s.file_date === d(now) && watching ? now : Math.min(now, Date.parse(`${s.file_date}T11:00:00Z`));
          return [{ id: storyId(url), title: `${name.replace(/\s*\(.*$/, "")} filed an announcement`, url, body: `Items ${(s.items ?? []).join(", ")}`, tickers, published, publisher: "SEC filings", grade: "primary" }];
        });
      },
    },
    {
      id: "finnhub", name: "Finnhub market news", grade: "secondary", everyMinutes: 10, needs: "FINNHUB_KEY", why: "A wider spread of publishers, mostly used to confirm what others report.",
      async pull(after) {
        const r = await (await get(`https://finnhub.io/api/v1/news?category=general&token=${env.FINNHUB_KEY}`)).json() as any[];
        return r.filter((n) => n.datetime * 1000 >= after).map((n) => ({ id: storyId(n.url), title: n.headline, url: n.url, body: n.summary ?? "", tickers: String(n.related ?? "").split(",").filter(Boolean), published: n.datetime * 1000, publisher: n.source || "Finnhub", grade: "secondary" as const }));
      },
    },
  ];
}

/** Opens the news page itself. This is both the link check and where the quoted words must be found. */
export async function openPage(url: string, env: Record<string, string | undefined>): Promise<{ ok: boolean; text: string; note: string }> {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(u.hostname)) return { ok: false, text: "", note: "not a public address" };
    const r = await get(url, u.hostname.endsWith("sec.gov") && env.SEC_CONTACT ? `AnchorlineNightDesk ${env.SEC_CONTACT}` : AGENT, 9_000);
    const html = (await r.text()).slice(0, 900_000);
    const body = /<article[\s\S]*?<\/article>/i.exec(html)?.[0] ?? html;
    return { ok: true, text: decode(body.replace(/<(script|style|nav|footer|header|noscript)\b[\s\S]*?<\/\1>/gi, " ")).slice(0, 12_000), note: "opened" };
  } catch (e) { return { ok: false, text: "", note: (e as Error).message }; }
}

/** The Federal Reserve and the Bureau of Economic Analysis publish feeds meant for programs. The calendar stands if both are down. */
export async function economy(): Promise<Release[]> {
  const pages = await Promise.allSettled(["https://www.federalreserve.gov/feeds/press_monetary.xml", "https://apps.bea.gov/rss/rss.xml"].map(async (u) => parseRss(await (await get(u)).text())));
  const out = pages.flatMap((p) => (p.status === "fulfilled" ? p.value : [])).filter((i) => Number.isFinite(i.published) && isBig(i.title)).map((i) => ({ title: i.title, at: i.published, url: i.url }));
  return [...CALENDAR, ...out].sort((a, b) => b.at - a.at).slice(0, 12);
}

export async function haltedTickers(): Promise<string[]> {
  const items = parseRssLoose(await (await get("https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts")).text());
  return items;
}
function parseRssLoose(xml: string) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/g)].flatMap(([x]) => {
    const sym = tag(x, "ndaq:IssueSymbol"), resumed = tag(x, "ndaq:ResumptionTradeTime");
    return sym && !resumed ? [sym] : [];
  });
}

export async function latestVix(): Promise<{ day: string; value: number }> {
  const last = (await (await get("https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv")).text()).trim().split("\n").at(-1)!.split(",");
  const [m, d, y] = last[0]!.split("/");
  return { day: `${y}-${m}-${d}`, value: Number(last[4]) };
}
export async function rupeesPerDollar(): Promise<{ day: string; value: number }> {
  const r = await (await get("https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR")).json() as any;
  return { day: r.date, value: r.rates.INR };
}
/** Looks a company up in the regulator's index by ticker, then reads its industry code. */
export async function sectorOf(ticker: string): Promise<Sector> {
  const r = await (await get(`https://efts.sec.gov/LATEST/search-index?keysTyped=${encodeURIComponent(ticker)}`)).json() as any;
  const hit = (r.hits?.hits ?? []).find((h: any) => String(h._source?.tickers ?? "").split(/,\s*/).includes(ticker));
  if (!hit) return "unknown";
  const s = await (await get(`https://data.sec.gov/submissions/CIK${String(hit._id).padStart(10, "0")}.json`)).json() as any;
  return sectorFromSic(Number(s.sic));
}
export async function resultsDue(ticker: string, from: string, to: string, key?: string): Promise<string | null> {
  if (!key) return null;
  const r = await (await get(`https://finnhub.io/api/v1/calendar/earnings?symbol=${ticker}&from=${from}&to=${to}&token=${key}`)).json() as any;
  return r.earningsCalendar?.[0]?.date ?? null;
}

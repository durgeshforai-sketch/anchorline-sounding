import { inNewYork, tradedMinutes } from "../core/clock.ts";
import { findTickers, plausibleTicker, quoteIn, readHeadline, weakRating, type Reading } from "../core/headlines.ts";
import { EVENT_INFO } from "../core/vocabulary.ts";
import type { Story } from "../io/store.ts";
import { storyId } from "../io/wires.ts";
import { aiAllowed, inGroups, type World } from "./context.ts";
import { BOOK_KINDS, readBook } from "../core/book.ts";

const TRADING_DAY = 390;

export async function collect(w: World) {
  const now = w.now(), got: Record<string, string> = {};
  const jobs = [
    { id: "alpaca", name: "Benzinga", every: 1, ready: true, pull: async (after: number) => (await w.broker.news(after)).map((n) => ({ ...n, grade: "newswire" as const, id: storyId(n.url || n.id) })) },
    ...w.wires.map((x) => ({ id: x.id, name: x.name, every: x.everyMinutes, ready: true, pull: (after: number) => x.pull(after, now) })),
  ];
  await Promise.all(jobs.map(async (j) => {
    const last = await w.store.note<{ ok: number; seen: number; error: string | null }>(`wire:${j.id}`);
    if (last && now - last.at < j.every * 60_000 - 5_000) return;
    const after = Math.max(now - 26 * 3_600_000, (last?.value.ok ?? 0) - 30 * 60_000);
    try {
      const items = await j.pull(after); let fresh = 0;
      const bad = await inGroups(items, 20, async (i) => {
        if (!/^https?:\/\//.test(i.url) || !(i.published <= now + 5 * 60_000)) return;
        const tickers = i.tickers.filter(plausibleTicker);
        if (await w.store.addStory({ id: i.id, seen: now, published: i.published, source: j.id, publisher: i.publisher, grade: i.grade, title: i.title.slice(0, 400), url: i.url, body: `${i.body.slice(0, 1500)}${tickers.length ? `\n[tickers ${tickers.join(" ")}]` : ""}`, ticker: tickers.length === 1 ? tickers[0]! : null })) fresh++;
      });
      if (bad.length) throw new Error(bad[0]);
      await w.store.setNote(`wire:${j.id}`, { ok: now, seen: (last?.value.seen ?? 0) + fresh, error: null }, now);
      got[j.id] = `${fresh} new`;
    } catch (e) {
      await w.store.setNote(`wire:${j.id}`, { ok: last?.value.ok ?? 0, seen: last?.value.seen ?? 0, error: (e as Error).message }, now);
      got[j.id] = (e as Error).message;
    }
  }));
  return got;
}

/** Screens every new story, then properly reads the few that could matter. */
export async function read(w: World, deadline: number) {
  const now = w.now(), fresh = await w.store.stories(`state='new' order by published desc limit 250`);
  let screened = 0, opened = 0, kept = 0;
  const held = new Map(fresh.length ? readBook(await w.store.entries(BOOK_KINDS)).trades.filter((t) => t.state === "open").map((t) => [t.ticker, t.boughtAt!]) : []);
  const warnings: Story[] = [], aside: Story[] = [];
  const promising: { s: Story; first: Reading; tickers: string[] }[] = [];
  for (const s of fresh) {
    const tickers = /\[tickers ([A-Z. ]+)\]/.exec(s.body)?.[1]?.split(" ") ?? [];
    const first = readHeadline(s.title, s.body);
    const set = async (why: string) => { screened++; aside.push({ ...s, event: first.event, state: "set_aside", detail: { why } }); };
    if (first.event === "bad_news" && s.ticker && s.published > (held.get(s.ticker) ?? Infinity)) { warnings.push(s); continue; }
    if (tradedMinutes(s.published, now) > TRADING_DAY) { await set("More than a full trading day old."); continue; }
    if (s.source !== "sec" && !EVENT_INFO[first.event].buyable) { await set(first.why); continue; }
    if (tickers.length > 4) { await set("About several companies at once."); continue; }
    promising.push({ s, first, tickers });
  }
  await inGroups(aside, 20, (s) => w.store.saveStory(s));
  // Bad news about something already held is dealt with before looking for anything new to buy.
  for (const s of warnings) {
    let why = "Bad news about a stock the pilot holds.", sell = true;
    if (await aiAllowed(w)) {
      try { const page = await w.openPage(s.url), r = await w.reader!.story({ title: s.title, publisher: s.publisher, text: `${s.title}\n${s.body}\n${page.text}`, tickers: [s.ticker!] }); sell = r.event === "bad_news" && !r.rumour; why = r.why; }
      catch (e) { await w.store.setNote("error:reader", (e as Error).message, now); }
    }
    if (sell) await w.store.add("sell_order", { all: false, tickers: [s.ticker], sectors: [], because: s.title, link: s.url }, now, `bad_news:${s.id}`);
    await w.store.saveStory({ ...s, event: "bad_news", state: "set_aside", detail: { why: `${why} ${sell ? "The holding is being sold." : "On a full read it was not serious enough to sell."}` } });
  }
  const lost = await inGroups(promising.slice(0, 12), 4, async ({ s, first, tickers }) => {
    if (Date.now() > deadline) return; // the rest wait for the next minute
    opened++;
    const page = await w.openPage(s.url);
    const text = `${s.title}\n${s.body.replace(/\n\[tickers.*$/, "")}\n${page.text}`;
    let reading: Reading = first, ticker = s.ticker ?? (tickers.length ? findTickers(text).find((t) => tickers.includes(t)) ?? null : findTickers(text)[0] ?? null);
    if (s.source === "sec") {
      const line = page.text.split(/(?<=[.!?])\s/).find((l) => l.length > 40)?.slice(0, 300) ?? s.title;
      reading = readHeadline(line); reading.quote = line.slice(0, 200);
    }
    const stale = oldDateline(`${s.body.slice(0, 250)}\n${page.text.slice(0, 250)}`, s.published);
    if (stale) { await w.store.saveStory({ ...s, ticker, event: first.event, state: "set_aside", detail: { why: `Old news published again: it is dated ${stale}.` } }); return; }
    if (await aiAllowed(w)) {
      try {
        const r = await w.reader!.story({ title: s.title, publisher: s.publisher, text, tickers });
        if (!EVENT_INFO[r.event] || !(r.strength >= 0 && r.strength <= 1)) throw new Error("The AI's answer was outside what is allowed.");
        // Words it cannot point to in the article are not evidence, so the plain reading of the headline stands instead.
        if (EVENT_INFO[r.event].buyable && !quoteIn(r.quote, text)) throw new Error("The AI quoted words that are not in the article.");
        reading = r; if (r.ticker && (tickers.includes(r.ticker) || findTickers(text).includes(r.ticker) || r.ticker === ticker)) ticker = r.ticker; else if (!r.ticker) ticker = null;
      } catch (e) { await w.store.setNote("error:reader", (e as Error).message, now); }
    }
    const info = EVENT_INFO[reading.event];
    const why = reading.why || `${info.label}: ${s.title}`;
    const out: Story = { ...s, ticker, event: reading.event, state: "waiting", detail: { reading: { ...reading, why }, ...linkState(s, page), quoteOk: quoteIn(reading.quote, text) } };
    if (!info.buyable) { out.state = "set_aside"; out.detail.why = why; }
    else if (!ticker) { out.state = "set_aside"; out.detail.why = "No single US-listed company named."; }
    else { const weak = weakRating(s.title, ticker); if (weak) { out.state = "set_aside"; out.detail.why = weak; } }
    await w.store.saveStory(out); if (out.state === "waiting") kept++;
  });
  if (lost.length) throw new Error(lost[0]);
  return { screened, opened, kept };
}

/** The date an article gives itself, when that is more than ten days before it reached us. */
export function oldDateline(opening: string, published: number): string | null {
  const dates = [...opening.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2},? 20\d\d\b/g)].map((m) => ({ text: m[0], at: Date.parse(m[0].replace(".", "")) })).filter((d) => Number.isFinite(d.at));
  const latest = dates.sort((a, b) => b.at - a.at)[0];
  return latest && published - latest.at > 10 * 86_400_000 ? latest.text : null;
}

/**
 * Some publishers turn away programs, or let them wait until they give up, though anyone can open the page. The pilot does not
 * disguise itself to get in. When the link came from the publisher's own feed or the broker's newswire, the refusal is
 * taken as proof that the page is there, and the trade's record says so. A missing page (404) or an unknown sender still fails.
 */
export function linkState(s: Pick<Story, "source" | "url">, page: { ok: boolean; note: string }) {
  if (page.ok) return { linkOk: true, linkNote: "page opened before buying" };
  const feed = { businesswire: "Business Wire's own feed", prnewswire: "PR Newswire's own feed", alpaca: "Alpaca's newswire" }[s.source], host = URL.canParse(s.url) ? new URL(s.url).hostname.replace(/^www\./, "") : "the site";
  if (feed && /^https:/.test(s.url) && (/answered (401|403|429)$/.test(page.note) || (s.source === "businesswire" && /timeout|aborted/i.test(page.note)))) return { linkOk: true, linkNote: `link from ${feed}; ${host} does not let programs open its pages, people can` };
  return { linkOk: false, linkNote: page.note };
}

/** Other publishers reporting the same kind of event about the same company, around the same time. */
export async function otherPublishers(w: World, s: Story): Promise<string[]> {
  const near = await w.store.stories(`ticker=? and publisher<>? and event=? and published between ? and ?`, [s.ticker, s.publisher, s.event, s.published - 24 * 3_600_000, s.published + 12 * 3_600_000]);
  return [...new Set(near.map((x) => x.publisher))];
}
export const nyDay = (at: number) => inNewYork(at).day;

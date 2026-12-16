import { pct, signedUsd, usd } from "./context.ts";

/** Emails are drawn with tables and inline styles, because mail programs ignore almost everything else. The plain-text version always goes with them. */
const C = { base: "#07090d", one: "#0d1119", two: "#131823", line: "#222835", text: "#f2f4f7", soft: "#b8bec9", muted: "#8f96a3", gold: "#e2c275", up: "#34d399", down: "#fb7185" };
const FONT = "font-family:Geist,Inter,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif", MONO = "font-family:'Geist Mono',ui-monospace,Menlo,Consolas,monospace";
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const link = (url: string, words: string) => (/^https?:\/\//.test(url) ? `<a href="${esc(url)}" style="color:${C.gold};text-decoration:underline">${esc(words)}</a>` : esc(words));
const tone = (n: number) => (n >= 0 ? C.up : C.down);
const pill = (words: string, colour: string) => `<span style="display:inline-block;padding:3px 11px;border-radius:99px;border:1px solid ${colour};color:${colour};font-size:12px;line-height:18px;font-weight:600">${esc(words)}</span>`;
const p = (html: string, colour = C.soft) => `<p style="margin:0 0 12px;color:${colour};font-size:15px;line-height:1.6">${html}</p>`;
const heading = (words: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 12px"><tr><td style="white-space:nowrap;padding-right:14px;color:${C.muted};font-size:13px;font-weight:600">${esc(words)}</td><td width="100%"><div style="height:1px;background:${C.line};font-size:0">&nbsp;</div></td></tr></table>`;
const panel = (html: string, edge = C.line) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td bgcolor="${C.two}" style="background:${C.two};border:1px solid ${edge};border-radius:10px;padding:16px 18px">${html}</td></tr></table>`;

function letterhead(o: { subject: string; badge: string; badgeColour?: string; inner: string; site: string; button: [string, string]; peek: string }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${esc(o.subject)}</title><style>:root{color-scheme:dark}@media(max-width:560px){.col{display:block!important;width:100%!important;box-sizing:border-box;margin-bottom:10px}.gap{display:none!important}.pad{padding-left:18px!important;padding-right:18px!important}.out{padding:0!important}}</style></head>
<body bgcolor="${C.base}" style="margin:0;background:${C.base};${FONT};color:${C.text}"><div style="display:none;max-height:0;overflow:hidden">${esc(o.peek)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.base}"><tr><td align="center" class="out" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.one}" style="max-width:680px;background:${C.one};border:1px solid ${C.line};border-top:3px solid ${C.gold};border-radius:12px;text-align:left">
<tr><td class="pad" style="padding:20px 28px;border-bottom:1px solid ${C.line}"><table role="presentation" width="100%"><tr><td style="font-size:18px;font-weight:600;color:${C.text}"><span style="color:${C.gold}">&#9875;&#xFE0E;</span>&nbsp; Anchorline</td><td align="right">${pill(o.badge, o.badgeColour ?? C.gold)}</td></tr></table></td></tr>
<tr><td class="pad" style="padding:24px 28px 30px">${o.inner}
<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:30px auto 0"><tr><td bgcolor="${C.gold}" style="background:${C.gold};border-radius:8px"><a href="${esc(o.button[1])}" style="display:inline-block;padding:12px 22px;color:#14100a;font-size:14px;font-weight:600;text-decoration:none">${esc(o.button[0])}</a></td></tr></table></td></tr></table>
<p style="margin:18px 0 0;color:${C.muted};font-size:12px;line-height:1.6">Anchorline Pilot. Paper money only. Not investment advice.<br>${link(o.site, o.site.replace(/^https?:\/\//, ""))}</p></td></tr></table></body></html>`;
}

export interface ReportParts {
  subject: string; site: string; rehearsal: boolean; stamp: string; intro: string[]; equity: number; totalPct: number; rupees: string; spyPct: number | null; cash: number; boughtN: number; soldN: number; done: number; wins: number;
  bought: { ticker: string; company: string; qty: number; price: number; score: number; reason: string; link: string; source: string }[]; sold: { ticker: string; title: string; how: string; pnl: number; pct: number }[]; held: { ticker: string; pct: number | null; by: string }[];
  changes: string[]; learned: { source: string; from: number; to: number; benched: boolean }[]; drawdown: number; halt: number; breaches: string[]; cost: number; closing: string[];
}
export function reportEmail(r: ReportParts): string {
  const row = (cells: string[], width: string) => `<tr>${cells.join(`<td class="gap" width="12">&nbsp;</td>`)}${cells.length === 1 && width === "50%" ? `<td class="gap" width="12"></td><td class="gap" width="50%"></td>` : ""}</tr><tr class="gap"><td height="12" style="font-size:0">&nbsp;</td></tr>`;
  const stat = (k: string, v: string) => `<td class="col" width="33%" style="padding-top:12px"><div style="color:${C.muted};font-size:12px">${k}</div><div style="${MONO};color:${C.text};font-size:14px;padding-top:3px">${esc(v)}</div></td>`;
  const card = (b: ReportParts["bought"][number]) => `<td class="col" width="50%" valign="top" bgcolor="${C.two}" style="background:${C.two};border:1px solid ${C.line};border-radius:10px;padding:14px 16px"><div style="font-size:15px;font-weight:600;color:${C.text}"><span style="color:${C.gold};${MONO}">${esc(b.ticker)}</span>&nbsp; ${esc(b.company)}</div><div style="${MONO};font-size:12px;line-height:1.7;color:${C.muted};padding:5px 0 7px">${b.qty} shares at ${usd(b.price, 2)}<br>Conviction ${b.score} / 100</div><div style="font-size:13px;line-height:1.55;color:${C.soft}">${esc(b.reason)}</div><div style="font-size:13px;padding-top:9px">${link(b.link, `Read the news at ${b.source}`)}</div></td>`;
  const pairs = r.bought.reduce<ReportParts["bought"][]>((a, b, i) => { if (i % 2) a.at(-1)!.push(b); else a.push([b]); return a; }, []);
  const lines = (list: string[]) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${list.join("")}</table>`, cell = `padding:10px 0;border-bottom:1px solid ${C.line};font-size:14px;line-height:1.5`;
  const inner = [
    `<div style="color:${C.muted};font-size:13px;padding-bottom:10px">Evening dispatch, ${esc(r.stamp)}</div>`, p("Hello Karthik,", C.text), ...r.intro.map((x) => p(esc(x))),
    panel(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="col"><div style="color:${C.muted};font-size:12px">Portfolio value</div><div style="${MONO};font-size:36px;line-height:1.25;letter-spacing:-2px;color:${C.text}">${usd(r.equity)}</div></td><td class="col" align="right">${pill(`${pct(r.totalPct)}${r.rupees} since the start`, tone(r.totalPct))}${r.spyPct === null ? "" : `<div style="${MONO};color:${C.muted};font-size:13px;padding-top:8px">S&amp;P 500 ${pct(r.spyPct)}</div>`}</td></tr></table><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;border-top:1px solid ${C.line}"><tr>${stat("Last session", `${r.boughtN} bought, ${r.soldN} sold`)}${stat("Cash", usd(r.cash))}${stat("Progress", `${r.done} / 20 trades, ${r.wins} made money`)}</tr></table>`),
    r.changes.length ? heading("Rules changed") + panel(r.changes.map((x) => p(esc(x), C.text)).join(""), C.gold) : "",
    r.bought.length ? heading(`Bought (${r.bought.length})`) + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${pairs.map((x) => row(x.map(card), "50%")).join("")}</table>` : "",
    r.sold.length ? heading(`Sold (${r.sold.length})`) + lines(r.sold.map((s) => `<tr><td style="${cell};color:${C.soft}"><strong style="${MONO};color:${C.text}">${esc(s.ticker)}</strong>&nbsp; ${esc(s.title)}<br><span style="color:${C.muted};font-size:12px">${esc(s.how)}</span></td><td align="right" valign="top" style="${cell};${MONO};white-space:nowrap;padding-left:12px;color:${tone(s.pnl)}">${signedUsd(s.pnl)} (${pct(s.pct)})</td></tr>`)) : "",
    r.held.length ? heading(`Still held (${r.held.length})`) + lines(r.held.map((h) => `<tr><td style="${cell};${MONO};color:${C.text};font-weight:600">${esc(h.ticker)}</td><td style="${cell};color:${C.muted}">sell by ${esc(h.by)}</td><td align="right" style="${cell};${MONO};color:${h.pct === null ? C.muted : tone(h.pct)}">${h.pct === null ? "no price" : pct(h.pct)}</td></tr>`)) : "",
    r.learned.length ? heading("What it learned") + lines(r.learned.map((t) => `<tr><td style="${cell};color:${C.soft}">${esc(t.source)}${t.benched ? `&nbsp; ${pill("benched", C.down)}<br><span style="color:${C.muted};font-size:12px">Three wrong calls running</span>` : ""}</td><td align="right" style="${cell};${MONO};color:${tone(t.to - t.from)}">trust ${t.from} to ${t.to}</td></tr>`)) : "",
    heading("Limits and cost") + panel(`<div style="color:${r.breaches.length ? C.down : C.up};font-size:14px;line-height:1.6">${r.breaches.length ? `Limits broken: ${esc(r.breaches.join(" "))}` : "&#10003;&nbsp; No rule has been broken."}</div><div style="color:${C.soft};font-size:13px;line-height:1.7">Deepest fall from the peak ${r.drawdown.toFixed(2)}%, buying stops at ${r.halt}%. AI cost since the last report $${r.cost.toFixed(3)}.</div>`, r.breaches.length ? C.down : "#1c4d3c"),
    r.closing.length ? heading("The pilot has ended") + r.closing.map((x) => p(esc(x))).join("") : "",
  ].join("");
  return letterhead({ subject: r.subject, badge: r.rehearsal ? "Rehearsal, paper money" : "Paper money", inner, site: r.site, button: ["See every trade and its reason", `${r.site}/trades`], peek: `${usd(r.equity)}, ${pct(r.totalPct)} since the start. ${r.boughtN} bought, ${r.soldN} sold.` });
}

export const alertEmail = (subject: string, text: string, site: string) => letterhead({ subject, badge: "Needs attention", badgeColour: C.down, inner: p(esc(subject), C.text) + p(esc(text)), site, button: ["Open system health", `${site}/running`], peek: text.slice(0, 120) });

const BADGES: Record<string, [string, string]> = { change: ["Change made", C.up], refused: ["Nothing changed", C.down], unclear: ["Nothing changed", C.gold], question: ["Answer", C.gold] };
/** Dresses a plain reply. The words are exactly those of the text version. */
export function replyEmail(subject: string, text: string, kind: string, site: string): string {
  const blocks = text.replace(/\n+Anchorline Pilot\s*$/, "").split(/\n{2,}/);
  const inner = blocks.map((b) => {
    const lines = b.split("\n"), items = lines.filter((l) => l.startsWith("- ")), rest = lines.filter((l) => !l.startsWith("- ")), bad = /^Not done/.test(b);
    return (rest.length ? p(rest.map((l) => esc(l).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:${C.gold}">${u}</a>`)).join("<br>"), bad ? C.down : C.soft) : "") + (items.length ? `${panel(items.map((l) => `<div style="color:${C.text};font-size:15px;line-height:1.7">${esc(l.slice(2))}</div>`).join(""), bad ? C.down : C.gold)}<div style="height:16px"></div>` : "");
  }).join("");
  const [badge, badgeColour] = BADGES[kind] ?? BADGES.question!;
  return letterhead({ subject, badge, badgeColour, inner, site, button: ["See the rules in force", `${site}/rules`], peek: blocks[1]?.slice(0, 120) ?? "" });
}

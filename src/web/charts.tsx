import { inNewYork, session, showDay, showIST, tradingDays } from "../core/clock.ts";
import { saleDeadline, type Measures, type Trade } from "../core/book.ts";
import type { Rules } from "../core/rulebook.ts";
import { pct, signedUsd, usd } from "../engine/context.ts";

/** Maps real time to the page with nights and weekends folded away, so every session has the same width. */
function sessionScale(days: string[], x0: number, x1: number) {
  const w = (x1 - x0) / days.length;
  return (at: number) => {
    for (let i = 0; i < days.length; i++) { const s = session(days[i]!)!; if (at < s.open) return x0 + w * i + w * 0.04; if (at <= s.close) return x0 + w * i + w * (0.04 + 0.92 * ((at - s.open) / (s.close - s.open))); }
    return x1 - w * 0.02;
  };
}

/**
 * The portfolio drawn the way a harbour chart shows depth. Water gets deeper down to the level where
 * buying stops, which is drawn as ground. The gap between the line and the ground is the room left.
 */
export function SoundingChart(p: { m: Measures; rules: Rules; firstDay: string; compact?: boolean }) {
  const end = p.m.marks.at(-1), spy0 = p.m.marks.find((k) => k.spy)?.spy, spy1 = p.m.marks.findLast((k) => k.spy)?.spy;
  return <figure class="sounding">{end && <div class="key narrow"><span>Pilot {pct((end.equity / p.m.start - 1) * 100, 1)}</span>{spy0 && spy1 ? <span>S&amp;P {pct((spy1 / spy0 - 1) * 100, 1)}</span> : null}</div>}<Depth {...p} /><Depth {...p} small /><div class="tip" hidden></div></figure>;
}
function Depth({ m, rules, firstDay, compact = false, small = false }: { m: Measures; rules: Rules; firstDay: string; compact?: boolean; small?: boolean }) {
  const W = small ? 380 : 1120, H = small ? 300 : compact ? 300 : 380, L = small ? 2 : 8, R = small ? 2 : 92, T = small ? 6 : 18, B = 34, days = tradingDays(firstDay, rules.lastDay), x = sessionScale(days, L, W - R);
  const eq = m.marks.map((k) => ({ at: k.at, v: (k.equity / m.start - 1) * 100 })), spy0 = m.marks.find((k) => k.spy)?.spy ?? null;
  const spy = spy0 ? m.marks.filter((k) => k.spy).map((k) => ({ at: k.at, v: (k.spy! / spy0 - 1) * 100 })) : [];
  const ground = -rules.drawdownHaltPct, top = Math.max(2, ...eq.map((p) => p.v), ...spy.map((p) => p.v)) + 0.8, bottom = ground - 1.3, y = (v: number) => T + ((top - v) / (top - bottom)) * (H - T - B);
  const line = (ps: { at: number; v: number }[]) => ps.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
  const bands = [0, -1, -2.5, -4.5].filter((v) => v > ground), last = eq.at(-1), lastSpy = spy.at(-1), clash = last && lastSpy ? Math.abs(y(last.v) - y(lastSpy.v)) < 17 : false;
  // Buying stops a set distance below the highest point so far, so the ground rises behind a rising portfolio.
  let peak = m.start; const floor = m.marks.map((k) => { peak = Math.max(peak, k.equity); return { at: k.at, v: ((peak / m.start) * (1 - rules.drawdownHaltPct / 100) - 1) * 100 }; });
  const groundLine = `${L} ${y(ground)}${floor.map((f) => `L${x(f.at).toFixed(1)} ${y(f.v).toFixed(1)}`).join("")}L${W - R} ${y(floor.at(-1)?.v ?? ground)}`, groundNow = floor.at(-1)?.v ?? ground;
  return (
      <svg class={small ? "narrow" : "wide"} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Portfolio value since the start, now ${pct(m.totalPct)}. Buying stops at ${groundNow.toFixed(1)}%.`} data-chart={JSON.stringify(eq.map((p) => [Math.round(x(p.at)), Math.round(y(p.v)), `${showIST(p.at)} IST`, `${usd(m.start * (1 + p.v / 100))}, ${pct(p.v)}`]))}>
        <rect x={L} y={T} width={W - R - L} height={H - T - B} class="depth-air" />
        {bands.map((v, i) => <rect x={L} y={y(v)} width={W - R - L} height={y(bands[i + 1] ?? ground) - y(v) + 8} class={`depth-${i + 1}`} />)}
        <defs><linearGradient id={small ? "glow-s" : "glow"} x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="glow-a" /><stop offset="1" class="glow-b" /></linearGradient><pattern class="hatch" id={small ? "hatch-s" : "hatch"} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V7" /></pattern></defs>
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} class="zero" />
        {["ground-fill", "ground-hatch"].map((k) => <path d={`M${groundLine}L${W - R} ${H - B}L${L} ${H - B}Z`} class={k} />)}<path d={`M${groundLine}`} class="ground-top" />
        {eq.length > 1 && <path d={`${line(eq)}L${x(last!.at).toFixed(1)} ${y(groundNow).toFixed(1)}L${[...floor].reverse().map((f) => `${x(f.at).toFixed(1)} ${y(f.v).toFixed(1)}`).join("L")}Z`} class="area" />}
        {days.map((d, i) => { const w = (W - R - L) / days.length; return <g>{i > 0 && <line x1={L + w * i} x2={L + w * i} y1={T} y2={H - B} class="night" />}<text x={L + w * i + w / 2} y={H - 10} class="axis" text-anchor="middle">{small ? showDay(d).slice(0, 6) : showDay(d)}</text></g>; })}
        {[...(top > 3.2 ? [2] : []), 0, -2, -4].filter((v) => v > groundNow + 0.5).map((v) => <text x={W - R - 8} y={y(v) + 4.5} class="depth-label" text-anchor="end">{v === 0 ? "start" : `${v > 0 ? "+" : "−"}${Math.abs(v)}%`}</text>)}
        {small ? <text y={H - B - 24} class="ground-label"><tspan x={L + 8}>Buying stops if the line touches this ground,</tspan><tspan x={L + 8} dy="15">{rules.drawdownHaltPct}% below its highest point</tspan></text> : <text x={L + 14} y={H - B - 12} class="ground-label">Buying stops if the line touches this ground, {rules.drawdownHaltPct}% below its highest point</text>}
        {spy.length > 1 && <path d={line(spy)} class="spy" />}
        {eq.length > 1 && <path d={line(eq)} class="equity" />}
        {last && <><circle cx={x(last.at)} cy={y(last.v)} r="10" class="halo" /><circle cx={x(last.at)} cy={y(last.v)} r="4" class="equity-dot" /></>}
        {last && !small && <text x={W - R + 8} y={y(last.v) + (clash && last.v < lastSpy!.v ? 12 : clash ? -5 : 5)} class="end-label">Pilot {pct(last.v, 1)}</text>}
        {lastSpy && !small && spy.length > 1 && <text x={W - R + 8} y={y(lastSpy.v) + (clash && lastSpy.v <= last!.v ? 14 : clash ? -6 : 5)} class="end-label quiet">S&amp;P {pct(lastSpy.v, 1)}</text>}
        {!eq.length && <text x={(W - R) / 2} y={y(0) - 14} class="axis" text-anchor="middle">The line starts when the first account reading comes in.</text>}
        <g class="cursor" hidden><line y1={T} y2={H - B} /><circle r="5" /></g>
      </svg>
  );
}

/** One line per trade, from purchase to sale. Open ones run on, dashed, to the day they must be sold. */
export const HoldChart = (p: { trades: Trade[]; rules: Rules; firstDay: string; now: number }) => <div class="card plot"><Holds {...p} /><Holds {...p} small /></div>;
function Holds({ trades, rules, firstDay, now, small = false }: { trades: Trade[]; rules: Rules; firstDay: string; now: number; small?: boolean }) {
  const list = trades.filter((t) => t.boughtAt).sort((a, b) => a.boughtAt! - b.boughtAt!); const days = tradingDays(firstDay, rules.lastDay);
  const W = small ? 380 : 1120, row = small ? 26 : 25, T = 30, H = T + Math.max(3, list.length) * row + 8, L = small ? 44 : 62, R = small ? 48 : 84, x = sessionScale(days, L, W - R), w = (W - R - L) / days.length, today = inNewYork(now).day;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class={`holds ${small ? "narrow" : "wide"}`} role="img" aria-label="Each trade from purchase to sale">
      {days.map((d, i) => <g><rect x={L + w * i} y={T - 6} width={w} height={H - T} class={i % 2 ? "stripe b" : "stripe a"} /><text x={L + w * i + w / 2} y={15} class={`axis${d === today ? " now-label" : ""}`} text-anchor="middle">{small ? showDay(d).slice(0, 6) : showDay(d)}</text></g>)}
      {now < session(days.at(-1)!)!.close && now > session(days[0]!)!.open && <line x1={x(now)} x2={x(now)} y1={T - 6} y2={H - 6} class="now" />}
      {list.map((t, i) => {
        const yy = T + i * row + row / 2 - 2, a = x(t.boughtAt!), open = t.state === "open", due = open ? x(saleDeadline(t.boughtAt!, rules)) : 0, b = open ? Math.max(a, x(now)) : x(t.closedAt!), good = open ? "open" : t.pnl! >= 0 ? "gain" : "loss";
        return <a href={`/trades/${t.id}`} aria-label={`${t.ticker}, ${open ? "open" : `${signedUsd(t.pnl!)}`}`}><rect x={0} y={yy - row / 2} width={W} height={row} class="hit" /><text x={L - 8} y={yy + 4.5} class="tick" text-anchor="end">{t.ticker}</text>
          {open && <line x1={b} x2={due} y1={yy} y2={yy} class="due" />}{open && <path d={`M${due} ${yy - 5}v10`} class="due-end" />}
          <line x1={a} x2={b} y1={yy} y2={yy} class={`hold ${good}`} /><circle cx={a} cy={yy} r="3.5" class={`hold-dot ${good}`} /><circle cx={b} cy={yy} r="4.5" class={`hold-end ${good}`} />
          <text x={(open ? due : b) + (small ? 7 : 11)} y={yy + 4.5} class={`result ${good}`}>{open ? `${small ? "by" : "sell by"} ${showDay(inNewYork(saleDeadline(t.boughtAt!, rules)).day).slice(0, 3)}` : pct(t.pnlPct!, 1)}</text></a>;
      })}
      {!list.length && <text x={W / 2} y={T + 40} class="axis" text-anchor="middle">No purchases yet. Each one will appear here as a line that must end within {rules.maxHoldDays} trading days.</text>}
    </svg>
  );
}

/** How far a figure is toward its limit. */
export function Gauge({ label, value, limit, show, note }: { label: string; value: number; limit: number; show: string; note: string }) {
  const f = Math.min(1, Math.max(0, value / limit));
  return <li class="gauge"><span>{label}</span><strong>{show}</strong><svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="6" class="gauge-bg" /><rect width={Math.max(f * 100, value > 0 ? 1 : 0)} height="6" class={f > 1 - 1e-9 && value > limit ? "gauge-over" : "gauge-fill"} /></svg><small>{note}</small></li>;
}

/** Which way each piece of evidence pushed. */
export function EvidenceBars({ evidence }: { evidence: { name: string; push: number; note: string }[] }) {
  return <ul class="evidence">{evidence.map((e) => { const w = Math.min(50, Math.abs(e.push) * 50); return <li><span>{e.name}</span><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect x={e.push >= 0 ? 50 : 50 - w} y="1" width={w} height="8" class={e.push >= 0 ? "up" : "down"} /><rect x="49.8" width="0.4" height="10" class="mid" /></svg><small>{e.note}</small></li>; })}</ul>;
}

export function TrustLine({ history, start, low = false }: { history: { trust: number }[]; start: number; low?: boolean }) {
  const p = [start, ...history.map((h) => h.trust)], x = (i: number) => (p.length === 1 ? 0 : (i / (p.length - 1)) * 116) + 2, y = (v: number) => 30 - v * 28;
  return <svg viewBox="0 0 120 32" class={`trust-line${low ? " low" : ""}`} aria-hidden="true"><line x1="2" x2="118" y1={y(start)} y2={y(start)} class="from" /><path class="way" d={p.length === 1 ? `M2 ${y(start)}H118` : p.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("")} /></svg>;
}

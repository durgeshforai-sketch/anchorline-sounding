import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import { showIST } from "../core/clock.ts";
import { familyKey, REPRESENTATIVE } from "../world.ts";

export type View = "karthik" | "anand" | "family" | "none";
const PAGES: [string, string][] = [["/", "Tonight"], ["/trades", "Trades"], ["/reading", "Reading"], ["/sources", "Sources"], ["/rules", "Rules"], ["/running", "Running"]];

export interface FrameProps { title: string; path: string; view: View; rehearsal: boolean; asOf: number | null; alarm?: string | null; children?: Child }
export function Frame({ title, path, view, rehearsal, asOf, alarm, children }: FrameProps) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="theme-color" content="#f1dfae" />
        <title>{`${title} | Anchorline pilot`}</title>
        <meta name="description" content="Anchorline Capital's news-driven paper-trading pilot. Paper money only." />
        <link rel="preload" href="/sofia-sans-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin="" />
        <link rel="stylesheet" href="/site.css" /><link rel="icon" href="/mark.svg" type="image/svg+xml" />
      </head>
      <body class={`view-${view}`}>
        <a class="skip" href="#main">Skip to content</a>
        <header class="shore">
          <div class="shore-in">
            <a class="brand" href="/"><Mark /><span>Anchorline</span></a>
            <nav class="who" aria-label="Whose view">
              <a href="/" aria-current={view === "karthik" ? "true" : undefined}>Karthik</a>
              <a href="/anand" aria-current={view === "anand" ? "true" : undefined}>Mr Anand</a>
              <a href={`/family/${REPRESENTATIVE}?key=${familyKey(REPRESENTATIVE)}`} aria-current={view === "family" ? "true" : undefined}>A family</a>
            </nav>
            <p class="paper">Paper money{asOf ? <span>Read {showIST(asOf)} IST</span> : null}</p>
          </div>
          {view === "karthik" && <nav class="pages" aria-label="Pages">{PAGES.map(([href, name]) => <a href={href} aria-current={path === href || (href !== "/" && path.startsWith(href)) ? "page" : undefined}>{name}</a>)}</nav>}
          <svg class="contours" viewBox="0 0 1440 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0 22C190 4 330 22 520 18S850 6 1010 12 1290 30 1440 8V40H0Z" class="c1" /><path d="M0 29C190 13 330 29 520 26S850 15 1010 21 1290 36 1440 18V40H0Z" class="c2" /><path d="M0 37C190 24 330 37 520 35S850 26 1010 31 1290 40 1440 29V40H0Z" class="c3" /></svg>
        </header>
        {rehearsal && <p class="notice"><strong>Rehearsal.</strong> Invented companies and simulated prices, played through the real system. No broker account is connected yet.</p>}
        {alarm && <p class="notice alarm" role="alert"><strong>Needs attention.</strong> {alarm}</p>}
        <main id="main">{children}</main>
        <footer><p>Practice account only. Nothing here is investment advice.</p><p><a href="/about">How it works</a><a href="/running">System health</a><a href="/trades.csv">Download trades</a></p></footer>
        <script src="/site.js" defer></script>
      </body>
    </html>
  );
}
const Mark = () => <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="6.5" r="3.2" /><path d="M16 9.7V28M9.5 14.5h13M4.5 18.5C5 24.500 10 28 16 28s11-3.500 11.500-9.500" /></svg>;
export const doctype = (x: unknown) => raw(`<!doctype html>${String(x)}`);
export const Money = ({ n, children }: { n: number; children?: Child }) => <span class={n > 0 ? "gain" : n < 0 ? "loss" : ""}>{children}</span>;

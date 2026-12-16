# Anchorline pilot

Live site: https://anchorline-sounding.vercel.app (practice week until keys are added)

A second, separately written implementation of our team's brief, "The News-Driven Pilot at Anchorline Capital".
It reads US company news, buys on a $100,000 Alpaca **paper** account when a story is strong enough, sells within
three trading days, reports by email every evening, and follows rule changes Karthik sends by email.

No real money is involved. The broker address in the code is the paper one only.

## Run it

```bash
npm ci
npm run start
```

Open http://localhost:4180. Without keys it plays a **rehearsal**: an invented week with invented companies and
prices, put through the same engine that trades live. Every page says so. Rehearsal results are not evidence that
the strategy makes money.

```bash
npm test         # rules, and the full rehearsal week from start to finish
npm run feeds    # reads the real news sources once and shows what came back
npm run build    # bundle for Vercel
```

## How it decides

1. Collect announcements, filings and news. Exact duplicates are dropped.
2. An AI model (Gemini 3.5 Flash through OpenRouter) reads promising items and says what happened. It never decides to buy. Without it, fixed patterns read.
3. Evidence is added up into a conviction score from 0 to 100: the news, the source's record, a second source,
   freshness, the price reaction, and rumour. 62 allows a small purchase (5%), 72 a full one (8%).
4. 26 checks must all pass, such as cash, position size, sector limits and upcoming results.
5. The order goes in with a stop-loss and profit target held by the broker, so they work even if this system is down.
6. It sells at the target, at the stop, on bad news, or 30 minutes before the close on the third trading day.
7. The result, compared with the S&P 500, changes how far that source is trusted.

## Where things are

| Folder | What it holds |
|---|---|
| `src/core` | The rules, with no network access: clock, scoring, checks, trust, email parsing, records |
| `src/io` | Broker, news sources, AI reader, mailbox, storage |
| `src/engine` | One run: account, sales, email, protection, news, purchases, report |
| `src/rehearsal` | The invented week |
| `src/web` | The pages, drawn on the server |

Records are only ever added. Trades, rules, trust and costs are all worked out from that journal.

## Go live

1. Fill in the settings in `.env.example`, in `.env` or in the hosting project. Use a paper account and a mailbox that
   no other system uses: two systems on one account would sell each other's stocks.
2. Make a scheduler call `POST /api/tick` every minute with the header `Authorization: Bearer <TICK_SECRET>`.
   GitHub's schedule in `.github/workflows` is a late-running backup. On a computer that stays on, set `SELF_TICK=1` instead.
3. Open the Running page. It lists what is connected, what is missing, and the result of the latest run.

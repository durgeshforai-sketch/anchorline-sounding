# Versions

## v5: five additions, and live (16 December 2026)

- `/trades/match` sets every trade beside the broker's own orders, fills and holdings.
- Purchases are halved in the hour before big economic news and for the first hour of trading after it.
- If runs stop for 15 minutes in working hours, or five in a row fail, the owner gets one email. GitHub checks from outside and starts the overdue run.
- Every finished trade has a written lesson, also shown in the evening report.
- Publishers that turn away cloud servers no longer block a purchase when the link came from a trusted feed. Found in the first live hour.
- `/committee` is a one-page report to print or save as PDF.

## v4: Midnight Telemetry (16 December 2026)

- Every page redesigned: obsidian surfaces, champagne accent, Geist and Geist Mono. Charts are drawn separately for phones, and trades become cards there.
- The evening report and every reply to Karthik are now designed emails, with a plain-text version alongside. `/report/email` shows the report as he receives it.
- A rating firm or bank is never bought because it rated another company, and a kept Hold is no reason to buy. Found in a run on live news.
- Data, rules and page addresses are unchanged.

## v3: iteration 2, extreme conditions (16 December 2026)

Found by writing tests for conditions that should never happen, and by running the engine on the live market with pretend orders (`npm run shadow`).

**Market and broker**
- Nothing is bought when the S&P 500 is down 2.5% or more on the day, or when a share has already moved more than +25% or −5%. That also covers a share split being misread as a price move. There are now 26 checks.
- A blank price is no longer read as zero, which would have sold the holding. An impossible account value stops purchases but not sales.
- Order references carry the time, so a fresh database can never mistake an old order for a new one.
- An order the broker confirms late is taken into the records instead of being left unexplained.
- A stock held past its last day is recorded as a broken rule.
- A database that fails now and then no longer stops the next minute's run.

**Karthik's emails**
- A higher cash minimum, fewer stocks, or a lower sector limit now sells down to fit, least convincing first. Before, it only affected new purchases.
- "From 10% to 7%" could be read as 10. "Stop trading healthcare" paused all buying. "Should we pause?" paused. All fixed.
- "Sell half of everything" would have sold everything. It now sells nothing and says how to ask.
- "Disregard my last email" takes back the last change.

**News**
- An old article published again is recognised by its own date.
- An AI answer that quotes words not in the article, or is out of range, is thrown away.

## v2.1: connected to the real services (16 December 2026)

- The site stays in test mode until `GO_LIVE=yes` is set, even with every key connected.
- The AI reader is now Gemini 3.5 Flash through OpenRouter (`OPENROUTER_API_KEY`, `AI_MODEL`). Claude directly from Anthropic still works with `ANTHROPIC_API_KEY`. The running cost uses the charge OpenRouter reports.
- Emails from anyone other than Karthik are noted but their sender, subject and text are no longer stored or shown.

## v2: iteration 1, integrity (16 December 2026)

Found by reading every module and by replaying 40 pilot weeks in which about one broker call in ten fails.

**Money**
- One story from two publishers could be bought twice in the same minute if the broker's reply was lost. Now counted before the order is sent.
- A holding with no stop, whose price had already passed the stop, could never be protected or sold. It is now sold.
- Stops and targets are looked up two ways before a sale, because a missed one blocks the sale.
- Purchases need a price less than 5 minutes old and at least 2 hours before the stock would have to be sold. An unknown VIX counts as nervous.

**Selling on time**
- Due sales start 30 minutes before the close, not 15, and run several at once.
- A service that hangs is cut off, so a stuck mail server cannot stop a sale. Nor can a failed account reading.

**Email**
- "Sell everything" also covers purchases still being filled, and pausing cancels them.
- Text under an Outlook or wrapped Gmail reply header is no longer read as a new instruction.
- A crash or broker outage partway through an email no longer garbles the reply or repeats the change.

**News and cost**
- The public question box has its own small allowance, so visitors cannot use up the money for reading news.
- Articles are read four at a time, newest first, and reading stops when the pilot ends.
- The results check now says so when no results calendar is connected.

## v1 (16 December 2026)

The whole system, with a rehearsal week.

# Versions

## v2.1: connected to the real services (16 December 2026)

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

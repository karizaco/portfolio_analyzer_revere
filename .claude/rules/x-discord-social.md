---
paths:
  - "src/x/**"
  - "tools/x_pipeline/**"
  - "tools/runXPipeline.js"
  - "src/discord/**"
  - "tools/discord_pipeline/**"
  - "tools/*Discord*.js"
  - "src/telegram/**"
  - "src/stocktwits/**"
  - "src/copytrading/**"
---

# X, Discord, Telegram, StockTwits and eToro

**X (x.com)**

- Collect the account's own posts, own quotes and own thread replies. Never replies to other people
  and never reposts (the user's decision); the importer enforces it.
- The paid API and the browser are two routes to one record (`x-post-1`) through one importer.
- An X id is a 64-bit snowflake: a STRING everywhere.
- The API is paid per post returned: price a backfill with `estimate` first; `--budget-usd` stops
  before a page could cross the budget.
- The browser crawl runs headless with at most two tabs and one crawl per X session (`src/x/lock.js`).
  It stops hard on a login wall, a challenge, a 429 or an error page and never retries tighter. The
  session comes from the user's cookies in `.env` (`X_AUTH_TOKEN`, `X_CT0`), never a Playwright login.
  `--query split` failed its live check: do not use it.
- The image vision reader is PAID (MiniMax by default): it needs `--yes` and `--budget-usd`, and a
  vision row counts only when the image's Tesseract OCR corroborates it.

**Discord, Telegram, StockTwits, eToro**

- Discord is read with the user's token; a shared channel is filtered to one author by
  `discord_sources.author_id`.
- Message payloads live in `data/discord_pipeline/raw/` (`tools/discord_pipeline/raw_store.py`);
  readers use `src/discord/rawStore.js`.
- Each trader's parser is that source's own module (the Czech ones: Plechac, Monoszon, Martin Klass).
  Returns are MODELLED from daily closes; they are not the trader's P&L.
- Telegram is read from the public `t.me/s/` preview (no token); StockTwits labels come from its
  filtered streams; the eToro login session is stored outside the repository and never printed.
- Background: `docs/sources/x.md`, `docs/x-source-plan.md`, `docs/sources/discord.md`,
  `docs/sources/discord-*.md`, `docs/sources/telegram-stocktwits-etoro.md`.

# Telegram, StockTwits, eToro and the CZ/SK podcast survey

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/telegram-stocktwits-etoro-podcasts.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 9876-9975 (6858bf3) -->
## The Telegram, StockTwits and eToro sources (2026-12-08)

Three human sources were added, and one podcast survey. The full write-up,
with every measurement, is in
`docs/telegram-stocktwits-etoro-podcasts.md`.

### Telegram — a channel family with no token

Telegram serves a channel's messages as HTML at `https://t.me/s/<handle>`
with **no login, no bot token and no API key**. That is why this source has
the shape it has: a bot token would put the project inside the same
self-bot problem the Discord ingest already has, for no extra reach.

```bash
npm run telegram:catalog     # what the channel is, and how much of it there is
npm run telegram:fetch       # walk the history, post by post
npm run telegram:signals     # read the calls out of the posts
npm run telegram:report      # data/telegram_dashboard.html
```

* `src/telegram/` — `channel.js` (the registry, the universe), `preview.js`
  (the HTML reader), `fetch.js`, `patterns.js` (the vocabulary), `symbols.js`
  (the instruments and the jargon), `parser.js`, `store.js`
* Tables: `telegram_channels`, `telegram_posts` (catalog);
  `telegram_signals`, `telegram_readings` (derived)
* The **instrument universe** is the source's own decision and lives in
  `src/telegram/channel.js`: a crypto desk's bare word is a coin, an equity
  desk's bare word is a listed company, and the market table is the WHOLE
  market, so a crypto desk must not read it
* The pagination cursor is IN the markup (`data-before` on the pager link).
  `?before=<oldest id>` walks back.

### StockTwits — the answer key

**StockTwits publishes a label for every message a user tagged: Bullish or
Bearish, chosen by the person who wrote it.** It is the only
human-labelled sentiment corpus this project has, and it is what the
sentiment readers for the Czech and English sources are MEASURED against.

```bash
npm run stocktwits:catalog
npm run stocktwits:fetch
npm run stocktwits:readings
npm run stocktwits:report
```

* **The label is not in the payload.** It comes from the FILTERED streams:
  `?filter=bullish` returns only the messages the platform tagged Bullish.
  The reader asks for all three streams at the same cursor.
* **`api.stocktwits.com` answers a plain GET with a Cloudflare 403.** The
  reader loads a StockTwits page once and then asks for the API from that
  page's context (`src/stocktwits/browser.js`).
* **The page parameter is `max`, not `cursor`** — `?cursor=` is ignored and
  returns the same page, and `?limit=` is ignored too.
* Measured after two fixes (negation, and the retail register): agreement
  **27.5 %** (strict), precision **84.6 %** (when it takes a side),
  coverage **32.5 %**. **The reader is precise but quiet** — the three
  numbers are all reported, because one is not the whole story.

### eToro — the copy traders' own words

```bash
npm run etoro:profiles    # the PUBLIC layer: name, country, strategy, theses
npm run etoro:claims      # the dated claims out of those theses
npm run etoro:login       # a browser window opens; sign in there
npm run etoro:positions   # the LOGIN-GATED layer: the positions
npm run etoro:report
```

* The **public** layer needs no login: `GET /api/logininfo/v1.1/users/<username>`
  carries the trader's own words about their strategy, and a thesis with a
  YEAR is a dated call on a named stock — scorable.
* The **portfolio, the performance and the investor directory are behind a
  login** (`/people/` redirects to the sign-in page).
* The session is a credential: it is written to
  `%LOCALAPPDATA%\etoro-copytrading-session.json`, **outside** the
  repository, and it is never printed.
* **The positions parser is UNVERIFIED** until someone runs it with a
  session. It captures every JSON response the page makes and writes them
  to `data/copytrading/raw/`, so the parse can be checked against what the
  platform actually serves.

### The CZ and SK podcast survey

Five shows are registered and catalogued (`src/podcasts/sources.js`,
`podcast_shows` / `podcast_episodes`): **TradeCZ - Petr Plecháč** (425
episodes — the same human the project already has from Discord), **Cesta
rentiéra** (500), **Patria Podcasts** (208, multi-series), **Brokeria
podcasty** (135, Slovak, with Peter Novotný) and **V hlavě rentiéra** (123).
All five have fetchable MP3 enclosures.

```bash
npm run podcasts:catalog   # -> data/podcast_catalog.json
```

The **transcripts are not done**. The machinery is the KryptoSpace one
(MP3 → Deepgram diarized → per-person claims → the shared extractor), and
it is worth doing **one show first** and measuring before scaling to 1,391
episodes.

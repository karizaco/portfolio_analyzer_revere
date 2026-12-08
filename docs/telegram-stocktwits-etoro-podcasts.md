# Telegram, StockTwits, eToro, and the CZ/SK podcast survey

*Three new human sources, built 2026-12-08, and a survey of the Czech and
Slovak podcast scene. Every number here was measured on 2026-12-08; nothing
in this document is a plan.*

---

## The rule these three follow

**A source's own vocabulary lives in that source's own module, and the
shared modules stay shared.** What all three of these needed from the
project's spine was already there: the ticker arbiter
(`src/normalize/marketTickers.js`), the company-name matcher
(`src/sevcik/companyNames.js`), the outcome engine
(`src/sevcik/outcomeAnalysis.js`), the price cache
(`src/analysis/priceProvider.js`), the report shell
(`src/report/sourceDashboardShell.js`) and the shared feed reader
(`src/podcast/rssFeed.js`).

What each of them brought that was its own: a vocabulary, a content rule, a
symbol universe.

---

## 1. Telegram — a channel family with no token

### Why this shape

Telegram serves a channel's messages as HTML at `https://t.me/s/<handle>`
with **no login, no bot token and no API key**. That is the whole reason
this source has the shape it has: the alternative, a bot token, would put
the project inside the same self-bot problem the Discord ingest already has,
for no extra reach.

The markup was measured, not assumed:

```html
<div class="tgme_widget_message_wrap js-widget_message_wrap">
  <div class="tgme_widget_message ... js-widget_message"
       data-post="Crypto_Trading_Club/7267">
    <div class="tgme_widget_message_text js-message_text">...</div>
    <time datetime="2026-11-25T11:26:13+00:00"></time>
<a href="/s/Crypto_Trading_Club?before=7267" data-before="7267"></a>
```

The **pagination cursor is in the markup**, so the walk does not have to
guess it, and a channel with no older page simply has no such link.

### The four channels

| handle | what it is | measured |
|---|---|---|
| `PetrPlechacTradeczTraderInvestor` | a desk — the TradeCZ analyst, **the same human the project already has from Discord** | 102 subscribers, 497 posts, last 2021-12-08 |
| `UltraTradingChannel` | a desk — "Trading Elita CZ/SK", a Czech and Slovak crypto desk | 20 posts/page, live through 2026-12-07 |
| `Crypto_Trading_Club` | a signal channel — machine-shaped posts: symbol, side, entry zone, TP, stop, leverage | 17 calls from 20 posts |
| `TradeCZ` | the community's own channel | **no public posts** — recorded with status `empty` and a reason |

### What the parser found, and what it refused

The first measured run produced three false positives, and each one is now
pinned by a test:

| false positive | what it really was | the rule now |
|---|---|---|
| `EMA` | a moving average — and a listed company | a jargon list (`src/telegram/symbols.js`) |
| `VIP` | the paid-membership word around every result announcement | the same |
| `USA` | a country | the same |
| `TP`, `SL` | the labels of the levels | a label list (`src/telegram/patterns.js`) |
| `GAP` | a price gap | the channel's **instrument universe** |

The instrument universe is the important one. A crypto desk's bare word is
a coin; an equity desk's bare word is a listed company. The market table is
the WHOLE market, so a crypto desk must not read it — and the universe is
the source's own decision, so it lives in `src/telegram/channel.js`.

### The claim kinds

The repo already had three, and Telegram needed all of them:

| kind | what it is | Telegram example |
|---|---|---|
| `forward` | a call being made now | `XMR/USDT 📈 BUY` |
| `reported` | the call was made, and the channel reports it | "Nakoupil jsem další akcie" |
| `retrospective` | a call being graded | "Loni jsem byl bullish na XMR" |

### The commands

```bash
npm run telegram:catalog     # what the channel is, and how much of it there is
npm run telegram:fetch       # walk the history, post by post
npm run telegram:signals     # read the calls out of the posts
npm run telegram:report      # data/telegram_dashboard.html
```

---

## 2. StockTwits — the answer key

### Why this source exists

**StockTwits publishes a label for every message a user tagged: Bullish or
Bearish, chosen by the person who wrote it.** That is the only
human-labelled sentiment corpus this project has, and it is what makes the
source worth building: the label is not redundant with a reader of our own,
it is the **answer key** a sentiment reader for the Czech and English
sources can be *measured* against.

### Two measurements, both worth having

**The label is not in the payload.** The v2 stream serves a message without
a `sentiment` field. It is obtained from the **filtered** streams:

```
/streams/symbol/AAPL.json                  → every message
/streams/symbol/AAPL.json?filter=bullish   → only the ones the platform tagged Bullish
/streams/symbol/AAPL.json?filter=bearish   → only the ones it tagged Bearish
```

So the reader asks for all three at the same cursor and labels each message
by which filtered stream it appeared in. Measured: **80 of 179 messages
carry the platform's label** over three pages of two symbols.

**The page parameter is `max`, not `cursor`.** Measured 2026-12-08:
`?cursor=<id>` is IGNORED and returns the same page, `?limit=` is ignored
too, and `?max=<the oldest id on the page>` returns the page before it.

### The reader, measured and then fixed

The first run agreed with the platform **23.8 %** of the time, and the
confusion table said why: 48 of 80 disagreements were "the reader said
neutral". Two defects, both fixed:

* **Negation.** "Not selling till its $300+" is a *bullish* statement about
  a stock the writer is holding. A negated direction phrase is the other
  direction.
* **Slang.** "massive opportunity", "WE ARE ABOUT TO TAKE OFF" — the retail
  register the platform's writers actually use, which no transcript
  vocabulary covers.

After the fix, three numbers, because a reader that says "neutral" about
everything has no disagreements to boast about:

| number | measured | what it is |
|---|---|---|
| **agreement** | **27.5 %** | the strict one: a neutral reading counts as a disagreement |
| **precision** | **84.6 %** | how often it was right **when it took a side** |
| **coverage** | **32.5 %** | how often it took a side at all |

**The reader is precise but quiet.** That is the finding, and it is worth
more than a single number: a sentiment reader that is right 85 % of the
time and speaks on a third of the messages is worth something, and one that
is right 60 % of the time and speaks on 60 % of them is worth more.

### The commands

```bash
npm run stocktwits:catalog    # the symbols, and what the platform says about them
npm run stocktwits:fetch      # the messages, with the platform's own labels
npm run stocktwits:readings   # a day's mood, and the agreement measurement
npm run stocktwits:report     # data/stocktwits_dashboard.html
```

---

## 3. eToro — the copy traders' own words

### What is public, and what is not

Measured 2026-12-08:

| | |
|---|---|
| **public, no login** | `GET /api/logininfo/v1.1/users/<username>` — the name, the country, the strategy id, and **the trader's own words about their strategy** |
| **behind a login** | the portfolio, the performance, the equity curve, and the investor directory — `/people/` redirects to the sign-in page, and the portfolio API answers *"Authorization header is required"* |

### The public layer is a source in its own right

eToro's public profile carries theses like these — Marinela Dobreva's,
verbatim:

> 📍 Being an early investor in NVIDIA (2022), before its 10x surge
> 📍 Investing in Palantir (2024), before its 3x run
> 📍 Buying the dip in CrowdStrike (2024) after the outage, leading to over 2x returns
> 📍 Outperforming the S&P 500 by nearly 3x in 2023

Three of those are **dated claims on named stocks**, and that is what makes
them worth having: a claim with a company and a year can be scored against
the price — *did the trader who says they were into NVIDIA in 2022 actually
make that money?*

Measured over four verified profiles: **6 claims, 5 instruments** (BTC,
CRWD, NVDA, PLTR, SPY).

### The login-gated layer

Implemented, and it needs the user to sign in once:

```bash
npm run etoro:login      # a browser window opens; sign in there
npm run etoro:positions  # the positions, captured from the page's own API
```

The session is a credential: it is written to
`%LOCALAPPDATA%\etoro-copytrading-session.json`, **outside** the repository,
and it is never printed. Delete the file to end the session.

**The positions parser is written against a payload nobody has seen**, so it
captures every JSON response the page makes and writes them to
`data/copytrading/raw/` — a parser written against a payload that cannot be
checked is a guess, and a guess that cannot be checked is not a measurement.
The captured payloads are there so the parse can be tightened against what
the platform actually serves. **Until someone runs it with a session, the
positions layer is UNVERIFIED.**

---

## 4. The CZ and SK podcast survey

The question asked was: which Czech and Slovak podcasts could be added? The
answer is measured, not guessed — every feed was read and its episode count,
date range and enclosure were checked on 2026-12-08.

### What was FOUND, and is registered

| show | language | episodes | range | media |
|---|---|---|---|---|
| **TradeCZ - Petr Plecháč** | cs | **425** | 2023-03-22 → 2026-12-07 | audio |
| **Investiční podcast: Cesta rentiéra** (Michal Aftanas) | cs | **500** | 2021-06-24 → 2026-12-07 | audio |
| **Patria Podcasts** | cs | **208** | 2024-11-01 → 2026-12-07 | audio |
| **Brokeria podcasty** (incl. **Peter Novotný**) | sk | **135** | 2021-09-28 → 2026-10-12 | audio |
| **V hlavě rentiéra** (Jan Steininger) | cs | **123** | 2024-07-11 → 2026-12-02 | audio |

**1,391 episodes, all five with fetchable MP3 enclosures.** `Patria
Podcasts` carries several series — *Týdenní výhled*, *Rozhovory*,
*Pravidelné investice* — so the show filter has to work, the way it does for
T3Live. `TradeCZ - Petr Plecháč` is **the same human the project already has
from the Discord**, which makes it the one show whose calls can be
cross-checked against an existing source.

### What was FOUND and LEFT OUT

| show | why not |
|---|---|
| **Myšlením na vrchol** | 638 episodes — and a VARIETY show: relationships, alternative medicine, music. The one investing episode in the catalogue is an accident of the search, not a series. **A big feed is not a trading source.** |
| **Investories** | 102 episodes of good CZ interviews about business and personal finance — but the host does not call anything. It is a podcast, not a desk. |
| **Money Talk** | the search returned four different shows by that name; the SK one (Milan Dubec) was not confirmed. |
| **Talking Real Money**, **Property Podcast** | English; outside this project's language. |

### What is DONE and what is NOT

**Done:** the registry (`src/podcasts/sources.js`), the shared episode
catalogue (`podcast_shows`, `podcast_episodes`) and the catalogue tool,
which reads each feed and records what the feed actually serves:

```bash
npm run podcasts:catalog    # -> data/podcast_catalog.json
```

**Not done:** the transcripts. The machinery is the KryptoSpace one —
`tools/fetchKryptospaceTranscripts.js` for the MP3, Deepgram diarized so each
claim is attributed to a PERSON, and the shared extractor for the calls.
That is a per-episode cost, so it is worth doing **one show first**
(`tradecz-plechac`, 425 episodes, the host the project already knows) and
measuring before scaling to 1,391.

---

## The one thing to do next

The **cross-source consensus ledger** is still the largest thing missing,
and the three sources above make it more valuable rather than less: 18
sources, and now a *labelled* sentiment corpus to calibrate the readers
against.

`src/sources/registry.js` — the six-place registration problem that
`docs/benzinga-source-plan.md` §1.4 documented and nobody fixed — is still
the thing that makes adding a nineteenth source more expensive than it
needs to be.

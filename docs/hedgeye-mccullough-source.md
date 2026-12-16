# Keith McCullough / Hedgeye — status snapshot

*Updated 2026-12-15, after the crawl pause, the instrument fix and the
YouTube channel registration. See also `data/keith_mccullough_status.json`
and `docs/sources/x-instruments.md`.*

## Identity

| | |
|---|---|
| person_key | `mccullough` |
| independence family | `mccullough` (one vote, THREE media) |
| X | `@KeithMcCullough` → `x:keithmccullough` (user id `18378349`) |
| podcast | Hedgeye Podcasts → `podcast:hedgeye` (Apple id `1216703941`) |
| YouTube | Hedgeye → `transcript:hedgeye` (`@hedgeye`, channel `UCkDxvN-bcxsKkvJ3yyiGSVQ`) |

**One person, three media, ONE vote.** The X account and the podcast he
hosts are the same voice, and the YouTube channel carries the same
episodes as the podcast, so all three sit in the `mccullough` family.
Counting them as three would manufacture consensus out of one man's
morning. The reason is stated in `src/sources/registry.js`.

## X crawl

- Lifetime posts at lookup: **282,849**
- Originals since 2019-01-01 (API count estimate): **~81,650** → full API backfill ≈ **$408**
- API path: partial (~$15 / 2.6k posts), then **payment_required**
- Browser path: `--human` detached launcher; oldest-first + skip-if-covered for the 2026 H1 gap
- Local index after the pause: **7,602 posts**, 2026-01-04 → 2026-12-11
  (`data/keith_mccullough_status.json`)

## Podcast

- Feed: `https://rss.buzzsprout.com/88009.rss`
- Catalogued: **623 audio episodes**, **2010-05-22 → 2026-12-08**
- Transcripts: **0** — `podcast_claims` is empty
- The podcast needs speech-to-text and a paid key (`docs/infra/speech-to-text.md`)

## YouTube (new, 2026-12-15)

Measured read-only with yt-dlp (`visionos` client):

| | |
|---|---|
| handle / channel id | `@hedgeye` / `UCkDxvN-bcxsKkvJ3yyiGSVQ` |
| `/videos` | **4,059 videos**, **2013-07-23 → 2026-12-12** |
| `/streams` | **73 livestreams**, oldest 2014-10-17 ("Morning Macro Call") |
| `/podcasts` | 2 |
| captions | **`en` and `en-orig` on 7 of 7 sampled videos**, 2013-07-23 → 2026-12-12. No manual subtitles. |

**Why it is worth having.** It is not more of the same: the podcast and
the YouTube channel carry the **same episodes** ("Protect the Pile
Episode 34" is Buzzsprout 20225243 AND YouTube 4AjbrpS-rXM). What
YouTube adds is

- **HISTORY.** The podcast feed holds 623 episodes; the channel holds
  4,059 and starts 2013-07-23. The 2013-2019 Quad 1 / Quad 2 regime
  calls exist **only** on YouTube.
- **FREE TRANSCRIPTS.** The captions are there for the whole span; the
  podcast needs a paid speech-to-text key.
- **VIDEO.** A chart can be read, which audio cannot.

**What it costs.** 4,059 videos is a cataloguing job, not a crawl: the
`/videos` tab is one yt-dlp listing and the transcripts are per video.

**Registered, not yet mined.** `src/hedgeye/channel.js` holds the
identity; `src/sources/channels.js` holds the listing and
`npm run channels:export` writes it into `config/channels.json`;
`src/sources/registry.js` holds `transcript:hedgeye` in the `mccullough`
family. The transcript adapter reads `trade_signals` joined to `videos`
on `channel='hedgeye'`, so the source starts producing calls the moment
the channel is catalogued and transcribed.

## The instrument fix (2026-12-15)

The X extractor used to read a capitalised word as a company name, and
published **204 of 390 tickers the author never wrote** — every one of
them a real ticker, so nothing downstream could tell. The rules now live
in `src/x/tickers.js` (the instruments) and `src/x/sides.js` (the side),
and they are measured against a hand-labelled sample of 82 posts:

| | before | after |
|---|---|---|
| ticker precision | 38.4 % | **100 %** |
| ticker recall | 40.6 % | **100 %** |
| side accuracy | 0 of 5 | **5 of 5** |

Full method and the rules: `docs/sources/x-instruments.md`.

**What changed in the corpus.** The old rules threw away the ETFs he
actually trades (the shared lexicon has no ETFs) and never read his side
right, so a short was published as a long.

| | before | after |
|---|---|---|
| claims (`x_signals`) | 390 | **399** |
| positions (`x_positions`, text) | 130 | **523** |
| episodes (`x_episodes`) | 206 | **379** |
| **scored claims (`x_outcomes`)** | **0** | **399** |
| calls in the ledger | 151 | **399** |
| consensus clusters he takes part in | **0** | **60** |

**He is in the consensus now.** He was not: `source_calls` had 151 of his
calls (a stale build) and the consensus was built before any of them.

## The measured accuracy (2026-12-16)

Scored by the project's own engine (`x-outcomes-2`), 399 claims, the
corpus's horizons (7 and 30 **calendar** days), against the same call on
SPY on the same rows:

| | n scored | hit rate | SPY, same rows | ALIGNED excess | verdict |
|---|---|---|---|---|---|
| one week | **273** of 399 | **54.2 %** (CI 48.3–60.0) | 54.9 % | **+0.86 pp** (CI −0.02 to +1.74) | `no_clear_edge` |
| one month | **225** of 399 | **55.6 %** (CI 49.0–61.9) | 56.0 % | **+2.24 pp** (CI +0.35 to +4.13) | `no_clear_edge` |

Bullish half 51.1 % (135), bearish half 57.2 % (138).

**The hit rate is indistinguishable from the index, and the paired
excess is positive.** The paired excess -- the same claim, the same
days, minus the same call on SPY -- is +2.24 pp at one month with an
interval that does not include zero. That is a different statement from
"he beats the index", and it is one this corpus's other sources do not
get.

**The horizon moves the answer more than the source does.** At 21 days
the excess is +2.09 pp and at 30 days +2.24 pp; at seven days it is
+0.86 pp with an interval that just includes zero; past 45 days it
turns negative, on an older and smaller set of claims. `node
tools/measureXHorizons.js` prints the whole sweep, with the row count
and the newest scored row, because the comparison is not clean and the
reader should see that rather than assume it.

**Two things in the X module had to be fixed before that number meant
anything**: the horizons were 5 and 21 *sessions* while every other
source uses 7 and 30 *calendar days*, and the excess was a RAW
difference rather than a direction-ALIGNED one -- so a right bearish
call read as a negative excess. Fixing the sign moved the one-week
excess from −0.96 pp to +0.86 pp.

Only 273 of his 399 claims can be scored at one week, because the price
cache ends 2026-11-25 and does not carry the off-corpus ETFs he names.

## The desk

Keith is on the unified desk (`data/unified_desk.html`): **326 open rows
and 426 trades**, of which **56 open rows were mentioned in the last 30
days**. The coverage status says `unknown` — no size on any of the rows,
so they are MENTIONS of a direction, not a book.

His macro regime tags are read out of the desk's own evidence: `#Quad1`,
`#Quad2`, `#Quad3` and `#Quad4`, each with the post it came from.

**45 tickers appear on both sides at once.** The evidence shows most of
them are real reversals the episode model cannot express — a flip is a
close and an open, and a mention never becomes an exit. See
`docs/sources/x-instruments.md`.

## Local data (authoritative on disk)

- Posts archive: `data/x_pipeline/archive/18378349/`
- Index: `data/x_pipeline/x_index.sqlite` (rebuild: `node tools/runXPipeline.js rebuild-index`)
- Catalog runs/windows: `data/video_pipeline/state.sqlite`
- Claims/positions/desk: rebuild derived with `npm run derived:rebuild` (JSONL under `data/derived/`)

## Commands

```bash
node tools/runXPipeline.js claims --handle KeithMcCullough
node tools/runXPipeline.js positions --handle KeithMcCullough
node tools/runXPipeline.js outcomes --handle KeithMcCullough
npm run desk
powershell -NoProfile -File tools/startXBrowserCrawl.ps1 -Handle KeithMcCullough -Human -OldestFirst `
  -Since 2026-05-11 -Until 2026-07-01 -Unit week -MaxWindows 8
```

## Still open

- The podcast has **0 transcripts** and `podcast_claims` is empty.
- The YouTube channel is **registered but not catalogued**: no rows in
  `videos`, so no claims from it.
- The price cache ends **2026-11-25** and holds 1,563 tickers; Keith
  names instruments it does not have (`HYG`, `GRNY`, `BTAL`, `CLOX`,
  `QAT`, `PFIX`, `EWY`, `KRE`, `ZROZ`, `SPDN`), so those calls cannot be
  scored yet.
- His X archive is not committed yet (the crawl was still writing it on
  2026-12-12).

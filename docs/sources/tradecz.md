# TradeCZ (Petr Plechac's YouTube channel and podcast)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/tradecz-quality-and-catalog.md`, `docs/sources/discord-plechac.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 10087-10131 (6858bf3) -->
## The TradeCZ - Petr Plecháč channel (2026-12-08)

`@tradecz-petrplechac` is the channel the TradeCZ **podcast** is published
on, and the same PERSON as the Discord and Telegram sources -- so every
call read from it belongs to the `tradecz` family and is ONE voice, not
three.

```bash
npm run tradecz:catalog      # the channel's listing -> videos
npm run tradecz:transcripts  # the Czech captions
npm run tradecz:signals      # the calls, with the shared Czech extractor
```

**THE CAPTIONS ARE FREE**, and that matters right now: the project's
Deepgram account is **out of credit** (HTTP 402 on the first request,
measured 2026-12-08), so every Deepgram route is blocked until the
account is topped up. `cs-orig` -- Czech, original -- is an automatic
caption track, so a CZ podcast episode needs no transcription service at
all. Measured on the first two episodes: **1,772 and 2,042 Czech
segments**, free, and the shared Czech extractor read calls on **CAT,
MARA, NVDA, WMT** and others out of them.

**THE PODCAST FEED AND THE YOUTUBE CHANNEL ARE THE SAME EPISODES** --
the feed's titles and the channel's differ only in typos, and the dates
match. So the feed is the catalogue and YouTube is the transcript
route, which is exactly the KryptoSpace arrangement.

`tools/fetchPodcastTranscripts.js` is the podcast route, and it uses
Deepgram -- which is blocked. It is kept, because it is the route that
gives a podcast its SPEAKERS (diarization), and it will work the moment
there is credit.

## TradeCZ quality gate (2026-12-08)

Long-form Czech podcast language is not Sevcik daily-stream language. A
50-row audit found only ~28% of raw extractor rows were personal host
calls; the rest were other people, screens, narrative, or false tickers.

* Classifier: `src/tradecz/signalQuality.js` (applied on
  `tradecz:signals`)
* Consensus excludes `other_person|screen|narrative|false_positive|ambiguous`
* Catalogue truth: RSS 425 audio eps vs YouTube 40 captioned mirrors —
  `npm run tradecz:reconcile`
* Full write-up: `docs/tradecz-quality-and-catalog.md`
* Audit sample: `data/tradecz_signal_audit.json`

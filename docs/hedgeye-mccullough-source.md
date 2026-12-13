# Keith McCullough / Hedgeye — status snapshot

*Updated after crawl pause + final save (2026-12-13). See also `data/keith_mccullough_status.json`.*

## Identity

| | |
|---|---|
| person_key | `mccullough` |
| independence family | `mccullough` (one vote) |
| X | `@KeithMcCullough` → `x:keithmccullough` (user id `18378349`) |
| podcast | Hedgeye Podcasts → `podcast:hedgeye` (Apple id `1216703941`) |

## X crawl

- Lifetime posts at lookup: **282,849**
- Originals since 2019-01-01 (API count estimate): **~81,650** → full API backfill ≈ **$408**
- API path: partial (~$15 / 2.6k posts), then **payment_required**
- Browser path: `--human` detached launcher; oldest-first + skip-if-covered for the 2026 H1 gap
- Local index after pause: see `data/keith_mccullough_status.json` (thousands of 2026 posts; H1 gap filled substantially through ~May)
- Claims / positions / episodes / desk: exported via `npm run derived:export`

## Podcast

- Feed: `https://rss.buzzsprout.com/88009.rss`
- Catalogued: **623 audio episodes**, **2010-05-22 → 2026-12-08**
- Transcripts: blocked while Deepgram has no credit (HTTP 402)
- Claims table `podcast_claims`: empty until transcripts exist

## Local data (authoritative on disk)

- Posts archive: `data/x_pipeline/archive/18378349/`
- Index: `data/x_pipeline/x_index.sqlite` (rebuild: `node tools/runXPipeline.js rebuild-index`)
- Catalog runs/windows: `data/video_pipeline/state.sqlite`
- Claims/positions/desk: rebuild derived with `npm run derived:rebuild` (JSONL under `data/derived/`)

## Commands

```bash
node tools/runXPipeline.js claims --handle KeithMcCullough
node tools/runXPipeline.js positions --handle KeithMcCullough
npm run desk
powershell -NoProfile -File tools/startXBrowserCrawl.ps1 -Handle KeithMcCullough -Human -OldestFirst `
  -Since 2026-05-11 -Until 2026-07-01 -Unit week -MaxWindows 8
```

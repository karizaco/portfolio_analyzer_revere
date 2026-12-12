# AsymTrading (Substack: written reports, videos, sector table)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> Includes the usage notes of the former `README.md` (as of 2026-11-12).
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/analysis/entry-rule-and-head-to-head.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 1408-1462 (6858bf3) -->
### AsymTrading (Substack source, article text — see § 'The AsymTrading source')
- `src/asym/channel.js` — the publication's identity: logical name `asymtrading`, host `asymtrading.substack.com`, numeric publication id `1534424`, and the `asym_<post_id>` catalog id. The post id is NUMERIC, not the slug: every post is titled "Market Pulse", and the slug suffix repeats across series.
- `src/asym/contentFilter.js` — the access gate (free / paywalled / teaser / empty) and the series taxonomy: `market_pulse`, `momentum_movers`, `market_monitor`, `focus_list`, `post_mortem`, `market_dashboard`, `swing_trading_course`, `trader_profile`, `essay`, `prelaunch`, `copy`.
- `src/asym/substackClient.js` — the API client. The pagination is a CURSOR, not an offset (`?offset=20` is HTTP 400), and the two list endpoints differ: `/api/v1/archive` returns an empty body for every post while `/api/v1/posts` returns the real body for free ones.
- `src/asym/articleParse.js` — parses the Market Pulse report. It switches on the LABELS, not on a date, because the format changed three times between 2024 and 2026.
- `tools/catalogAsymSubstack.js` — walks the archive, records EVERY post (free and paid) in `asym_posts`, parses the free ones into `asym_articles`, and records a `catalog_runs` row.
- `src/asym/sectorTable.js` — the sector-table OCR: the fixed crop, the name matcher, the number repair, and the colour-based sign.

- `src/asym/frameOcrCache.js` - the cache of the OCR'd sector frames: keyed by the frame's path, and valid only while the file is the same file (same size, same mtime) and the parser version is unchanged. A parser change invalidates the cache by itself.

- `tools/parseAsymSectors.js` — OCR the table, merge the frames, and check the article against the numbers.
- `src/asym/mediaStore.js` — the media layer: where a post's video lives on disk, the ffprobe resolution gate (at least 1280x720), the free-space check, and the `asym_media` download state.

- `tools/reconcileAsymMedia.js` - writes back the media rows the catalog is missing, by reading the disk. The media table is keyed by (video_id, kind), and the rows that were overwritten while the key was `video_id` alone are gone from the catalog even though the files are still on disk.

- `tools/downloadAsymVideos.js` — downloads the MP4 from Substack's Mux CDN. The signed URL is resolved at download time and never stored, because it expires in about 24 hours.
- `tools/fetchAsymTranscripts.js` — Deepgram (`language: en`) -> transcript JSON + `video_transcripts` rows + segments. Deepgram is mandatory here, not a fallback: Mux assets carry `CLOSED-CAPTIONS=NONE`.
- `tools/extractAsymSignals.js` — transcript -> `trade_signals`, using the shared engine with the ENGLISH name finder (Sevcik's drops sentence-initial capitals, which English needs).
- `tools/aggregateAsymSignals.js` — the signals AND the parsed written readings -> CSV / JSON / HTML.
- `tools/analyzeAsymOutcomes.js` — scores the calls against what the price did, against SPY, reusing `src/sevcik/outcomeAnalysis.js`.
- `src/report/asymReport.js` — the self-contained HTML dashboard. It leads with the WRITTEN readings and shows the coverage, because the publication is mostly paywalled.


#### AsymTrading rules (the four that are easy to get wrong)

**1. The media table is keyed by (video_id, kind).** A post can hold its video AND its
   audio, so the key is both columns. It used to be `video_id` alone, which meant that
   recording the audio erased the video row -- and the rows that were lost are still
   missing even though the FILES are still on disk. `node tools/reconcileAsymMedia.js`
   reads the disk and writes those rows back; run it after any change to the downloader,
   and before a download run, or the files are downloaded again.

**2. A cell that lost its LAST DIGIT is not a cell that lost its DECIMAL POINT.**
   "15.6" read back as "15." means 15.something, NOT 0.15. The old repair assumed the
   point was missing, read the digits "15" as 0.15 -- a hundred times too small -- and
   the reducer then averaged 0.15 with the true 15.6 into 7.875, a number that never
   appeared on screen. The corpus proves it: 12 rows carry both a truncated and a
   complete reading of the same cell, and in 11 of them the truncated token is the
   integer part. Such a reading is now INCOMPLETE: the integer part is kept, the
   fraction is left unknown, and the complete readings are the canonical ones. A row
   that falls back to an incomplete reading is flagged `approximate`.

**3. The canonical reading is the median of the COMPLETE readings.** Not the first
   frame (which is whichever frame happened to be read best) and not an average of an
   even set (which invents a number that never appeared). The row is attributed to the
   frame that SUPPLIED the value, because the % Change SIGN comes from that frame's
   glyph colour -- the colour is the authority, not the OCR's minus sign.

**4. The OCR of a frame is cached.** `asym_frame_ocr` holds the reading of each frame,
   keyed by the frame's path, and an entry is only used while the file is the same file
   (same size, same mtime) AND the parser version is unchanged. A parser change
   invalidates the cache by itself -- that is why `PARSER_VERSION` is bumped with every
   change to the reading. Measured: 192 frames took about seven minutes to read and
   0.3 seconds to read again.

<!-- moved verbatim from CLAUDE.md lines 8221-8698 (6858bf3) -->
## The AsymTrading source — a SUBSTACK source, and the first one with a PAYWALL (2026-11-11)

`https://asymtrading.substack.com` — the project's **sixth** data source and
the first one that is **not a video channel at all**. It is a Substack
newsletter: a weekly "Market Pulse" written report, an embedded commentary
video, a breadth spreadsheet and a stock list.

**The thing that makes it different from every other source here is the
paywall.** Over the full corpus — 476 posts, 2023-03-29 to 2026-11-11 —
**42 are free and 434 are not.**

| | |
|---|---|
| posts | 476 |
| free | 42 (27 of them Market Pulse reports) |
| paid | 434 |
| free posts with an embedded video | 24 |
| series | `market_pulse`, `momentum_movers`, `market_monitor`, `focus_list`, `post_mortem`, `market_dashboard`, `swing_trading_course`, `trader_profile`, `essay`, `prelaunch`, `copy` |

**THE ACCESS GATE HAS TWO PARTS, and both are needed.**

1. `audience !== 'only_paid'` — the publication's own statement.
2. The body is actually there — the receipt.

Part 2 is not redundant. Part 1 is a claim; part 2 is the evidence that the
request was not served a teaser where a body was expected. Measured: the
`/api/v1/posts` LIST endpoint returns an empty body for a paid post, while
`/api/v1/posts/by-id/<id>` returns the **shared boilerplate every post
starts with** (the "What You Can Expect" block, 1,560 chars) and nothing
else — no report, no headings. So a reader cannot tell a paywalled post
from a free one by looking at the body; only the `audience` field says so.

**Nothing here reaches past the paywall.** There is no subscriber mode, no
cookie handling, and no scraping of a logged-in session. If that is ever
wanted it has to be built on the user's own credentials, explicitly.

**THE PAID POSTS ARE CATALOGUED ANYWAY.** `asym_posts` holds every post,
free and paid, with an `access` column recording which of `free` /
`paywalled` / `teaser_only` / `empty_body` applied. A paid post is a post
that exists; recording it keeps the corpus honest — "42 of 476 posts were
read" is a fact about the source, and "42 posts" would be a fact about the
pipeline pretending to be a fact about the source.

### Why the posts have their own tables

They do NOT go into `videos`. Two reasons:

1. `videos` is keyed on a YouTube video id, and its `status` column carries
   the OCR pipeline's lifecycle (pending → scanning → done). A Substack
   post's lifecycle is different — catalogued, body read, media
   transcribed — and overloading the OCR vocabulary would make both harder
   to read.
2. A paid post has no media and no body. It cannot be a "video" in any
   sense the rest of the pipeline means.

So:

| table | what it holds |
|---|---|
| `asym_posts` | every post, free and paid, with its access state, series and media id |
| `asym_articles` | the parsed report of every free post |

**The parsed readings are NOT `trade_signals`.** That table is a TICKER
table: one row per (video, ticker) with a direction and the sentence it
came from. "Breadth is Positive" is a statement about the market and
applies to no ticker at all, so putting it in `trade_signals` would mean
inventing a ticker for it. The article's index mentions (SPY/QQQ/MDY/IWM)
are kept in `asym_articles.index_tickers` as context, for the same reason.

### The report is a FIXED FORMAT — and it changed three times

This is the part worth reading before touching the parser. The report is
machine-readable, and the format evolved:

| reading | 2026 (current) | 2025-09 → 2025-12 | 2025-02 → 2025-06 |
|---|---|---|---|
| backdrop | `Market Backdrop:` (a paragraph) | — | `Overall:` (a heading) |
| trend | `Overall Trend:` | `Overall Trend:` | `Index Trends:` |
| breadth | `Overall NH/NL Breadth:` | same | same |
| momentum | `Overall Up/Down Momentum:` | same | same |
| plan sections | `1) Title -- State` | `1. Title` | unnumbered headings |

**So the parser switches on the LABELS, not on a date.** A date-based
switch breaks the moment the author changes the layout again, and it has to
be updated every time. All 27 free Market Pulse posts parse all four
readings, and every extracted value keeps the sentence it came from — a
breadth reading of "Positive" is a claim, and a claim you cannot point at
cannot be checked.

The sectors in focus are read the same way: the author names them in prose
("Primary focus: Energy, Defensives, Healthcare, …"), as a sub-heading
followed by a bullet per sector, or in a plain sentence. All three are
read, and the tier (primary / secondary / avoid) is recorded with its
evidence.

### The API's two quirks — both measured

- **The pagination is a CURSOR, not an offset.** `?offset=20` returns HTTP
  400 (`{"errors":[{"param":"offset","msg":"Invalid value"}]}`). The
  endpoint takes `cursor=<base64 of {"post_date":"..."}>` and returns
  `nextCursor`.
- **The two list endpoints return different amounts of the post.**
  `/api/v1/archive` returns `body_html: ""` for **every** post; `/api/v1/posts`
  returns the real body for free ones. The catalog uses the posts endpoint,
  because the body is the whole point of the source.

The endpoint is **undocumented** and the publication is **rate-limited** — a
full walk is 20 requests and asking repeatedly gets the IP throttled (HTTP
429, measured). So the tool walks once, and the **whole free corpus is
captured as fixtures** under `test/fixtures/asym/` (with a `manifest.json`
recording each file's md5), which is what lets the tests run offline.

### The catalog id is the NUMERIC post id, never the slug

Every post in this publication is titled "Market Pulse". The slug is
`market-pulse-<suffix>` and the suffix REPEATS across series —
`market-pulse-open-access` and `market-pulse-open-access-bf1` are different
posts, and `6-steps-to-profitable-swing-trading` appears with six different
suffixes. So a slug is a display name, not an identifier. The catalog id is
`asym_<post_id>`, namespaced so it can never collide with a YouTube video
id.

### The date is the date the post is ABOUT

The author's own label ("10/28/2026") is used, not the publication
timestamp. 86 of the corpus's posts are published after midnight UTC and
so carry a UTC date one day later than the label; for a market recap, the
day the report covers is the day that matters. The label is stored in
`asym_posts.post_label` and the derived `YYYYMMDD` in `upload_date`.

```bash
npm run asym:catalog       # walk the archive, record every post, parse the free ones
npm run asym:catalog:dry   # the same walk, writing nothing
```

The catalog is **idempotent**: a second run updates the rows in place
(measured: 476 inserted on the first run, 0 inserted / 476 updated on the
second), and it records a `catalog_runs` row like every other catalog run.

### The MEDIA, the TRANSCRIPTS, the SIGNALS and the OUTCOMES (2026-11-12)

The catalog reads the WRITTEN report. The video attached to the same post
says much of it out loud, and that is a second reading of the same view --
so the media is downloaded, transcribed, and run through the same signal
engine the other spoken sources use.

```bash
npm run asym:media        # download the MP4 of every free post that has one
npm run asym:transcripts  # Deepgram -> transcript JSON + catalog rows
npm run asym:signals      # transcript -> trade_signals
npm run asym:aggregate    # signals + readings -> CSV/JSON/HTML
npm run asym:outcomes     # score the calls against what the price did
```

**THE MEDIA COMES FROM SUBSTACK'S MUX ACCOUNT, NOT FROM YOUTUBE.**
There is no yt-dlp extractor for it, so it has its own downloader. The
`/api/v1/video/upload/<id>` endpoint describes the video (duration,
dimensions, the primary file's size) and the same endpoint with `/src`
redirects to a signed Mux URL.

**THE SIGNED URL EXPIRES IN ABOUT 24 HOURS, SO IT IS NEVER STORED.** The
catalog holds the PERMANENT identifier -- the media-upload id -- and the
URL is resolved fresh at download time. A stored URL would be a promise
that expires, and a re-run weeks later would fail against a dead token.

**THE RESOLUTION GATE IS FFPROBE, NOT FILESIZE.** A download is accepted
only when ffprobe reports at least 1280x720. Filesize says nothing about
resolution (a 10-minute FullHD video can be under 1 GB and a 2-hour 720p
video can be 2 GB), and a file that fails the gate is DELETED rather than
kept -- keeping it would leave the pipeline reading a video it cannot use.

**THE COST OF THE WHOLE CORPUS, MEASURED.** 24 posts carry a video:
**8.51 GB and 16.8 hours of audio**, every one 1920x1080. The downloads
go to `data/video_pipeline/downloads_asym/` -- its own directory, because
the three historical download directories are described by RESOLUTION and
are known to hold mixed content.

**DEEPGRAM IS MANDATORY, NOT A FALLBACK.** Every other transcript source
here can fall back on YouTube's own auto-captions. This one cannot: the
video is served from Mux, and Mux's assets carry `CLOSED-CAPTIONS=NONE`.
There is exactly one path to a transcript and it costs money (nova-2 is
about $0.0043/min, so the full corpus is on the order of $4.30).

**THE LANGUAGE IS `en` AND IT IS A HARD FILTER.** The shared client
defaults to `cs` because the Sevcik channel is Czech. The language selects
the ACOUSTIC MODEL, so pointing the Czech model at English audio produces
no transcript rather than a bad one. The default is overridden per call.

**THE SIGNALS GO INTO THE SHARED `trade_signals` TABLE**, keyed on
`asym_<post_id>` -- and the other sources' aggregators are NOT
contaminated by that, because both of them filter with
`WHERE v.channel = '...'` over a LEFT JOIN on `videos`, and an
AsymTrading signal has no `videos` row, so `v.channel` is NULL and the
row is excluded. Measured, not assumed -- `test/asymPipeline.test.js`
runs the REAL query text out of both aggregators' own source.

**THE EXTRACTOR IS THE ENGLISH ONE, not the Czech one.** Sevcik's name
finder drops sentence-initial capitals (Czech capitalises every
sentence-initial word); English does not, so "Apple is breaking out" has
to keep its "Apple". `src/t3live/englishNames.js` is reused as-is, with
the CAPS-symbol gate that English traders need.

**THE OUTCOME ENTRY IS THE CLOSE ON THE POST'S OWN DATE**, or the
previous trading day's close when the post is dated on a weekend -- a
Saturday Market Pulse is a preview of the week ahead, so its entry is
Friday's close. A mid-week post's entry leaves that day's own move OUT of
the measured return. That is conservative, and it is stated rather than
hidden.

**ONE CLAIM PER (POST, TICKER).** The author can come back to the same
ticker twice in one post; scoring each mention would count one call as
two correlated wins. A post that is bullish AND bearish on the same name
is NOT scored -- it is reported as conflicting. See `src/asym/claims.js`.

**THE AUDIO-ONLY PATH, AND WHY IT EXISTS.** The downloader has a
second mode. Instead of keeping the 1920x1080 MP4 it downloads the 480x270
rendition, extracts the audio from it, and deletes the video: the whole free
corpus is about **360 MB of audio** against **8.51 GB of video**.

It is not a different recording. Mux serves ONE master audio track muxed
into every rendition, so the audio is the same audio in a smaller file.
**Measured on one post: the transcripts of the 1920x1080 and the 480x270
renditions agree on 98.4% of their words (982 of 998).** The video's audio
is 192 kbps stereo and the low rendition's is 96 kbps, so the difference
is real but small.

There is **no audio-only rendition** -- `audio.m4a` is HTTP 404 on every
asset measured -- so the cheapest audio path is still a video file.

**THE VIDEO IS A SCREENCAST, AND ITS SECTOR TABLE IS READABLE.** This
matters more than the size. The video is a TradeStation screencast whose
left-hand panel is a **sector table**: eleven sectors with their 1 Mo,
3 Mo, 6 Mo, YTD and % Change figures, and an industry table with RS
values beneath it. That is QUANTITATIVE data the written report does not
carry -- the article gives the author's qualitative picks ("Primary focus:
Energy, Healthcare"), and the table gives the numbers behind them.

So the audio path is a **transcript-only fast path**, not a substitute for
the video. The table is legible at 1920x1080 and not at 480x270, so a
corpus-wide OCR pass needs the full-resolution video.

**THE DOWNLOADER CANNOT BE MADE TO LOOK LIKE A HANG.** A 271 MB file
measured at 126 KB/s takes 36 minutes, and a download that prints nothing
for 36 minutes is indistinguishable from a freeze. So it:

- reports **progress** -- bytes, expected bytes, and the rate, every 5 s;
- **detects a stall** -- no bytes for 90 s aborts the request, because a
  slow link and a dead one are otherwise the same thing;
- **resumes** -- a partial file is continued with an HTTP Range request
  rather than started again;
- **checks the length** -- the body has to end up as long as the
  Content-Length says, because a truncated video still has a valid header
  and the resolution gate would accept it;
- **checks the duration** -- the file has to last as long as the source
  says. This is the gate that catches a truncated download, and the
  metadata's `primary_file_size` cannot be used for it: that number is
  the size of the ORIGINAL UPLOADED asset, and the served rendition is
  Mux's own re-encode, which is smaller. The DURATION is the same for
  both, because they are the same recording;
- **takes a lock** -- a second downloader is refused with the owning pid
  rather than allowed to compete. Two at once is a measured failure: the
  second died with "fetch failed: terminated" and the first left a
  half-written carrier behind;
- **sweeps its leftovers** -- an abandoned carrier is removed at startup.

**THE SECTOR TABLE, AND HOW IT IS READ WITHOUT THE VIDEO.** The Market
Pulse video is a TradeStation SCREENcast, and its left-hand panel is a live
table of the eleven GICS sectors with their numbers:

```
Company | 1 Mo ROC | (Avg 10 mo) D | (Avg 20) D | target(M) D | % Change
Financial Services |  7.28 |  v |  v |  v |  +0.91%
Energy             |  3.05 |  v |  v |  v |  -1.04%
```

That table is the one piece of QUANTITATIVE market data in this source that
the written report does not carry -- the article gives the author's picks
("Primary focus: Energy, Healthcare"), and this gives the measurements
behind them.

The table is STATIC in its geometry and SCROLLS in its content, so the
pipeline does not need the video. It needs a handful of 1080p frames:

  npm run asym:frames        # 8 frames per post, pulled from the remote
                             # MP4 with an HTTP Range request (~6 s each)
  npm run asym:sectors       # OCR the table, merge the frames, and check
                             # the article against the numbers

Eight things make the naive OCR wrong, and each has its own fix:

1. The rows are not lines -- Tesseract's sparse mode returns the three
   cells of a row as three separate lines, so the row is rebuilt from the
   WORD POSITIONS (the TSV's x and y).
2. The small numerals lose their decimal point ("1.47" comes back as
   "147"), so a CONSTRAINT repairs it: the column holds rate-of-change
   figures in the range -15..+15, so a three-digit token cannot be 147.
3. The SIGN is lost, and it does not have to be read at all -- the table
   renders positives GREEN and negatives RED, so the sign is read from the
   PIXELS. That recovered three rows in the sample frame whose OCR had
   lost the sign entirely ("124%" was really -1.24%).
4. THE THREE NUMERIC COLUMNS SIT NEXT TO EACH OTHER, and reading one
   band as a whole column read the WRONG one. Measured off a 1920x1080
   frame, the columns are:

     x   4.. 21  flag icons
     x  28..124  the sector NAME
     x 148..175  "1 Mo ROC"
     x 254..294  "% Change"            (red / green, ends with a %)
     x 326..355  "Rate of Change (1yr)" (white, two decimals)
     x 370..395  "Price % Change (3mo)"

   The "% Change" band used to start at x=280, which is INSIDE the
   text (254..294), so the day figure was thrown away and the ONE YEAR
   figure was read in its place -- stored under the name `pct_change`,
   which made the corpus's headline number the wrong column. The three
   columns are now read as three separate STRIPS, so they cannot be
   confused, and the one-year rate of change has its own column,
   `roc_1yr`. The one-year glyph is WHITE, so its sign is read from the
   strip's own text (the minus is a one-pixel dash the wide panel read
   loses), not from a colour band.
5. The company words come out in TESSERACT'S ORDER, which is the
   vertical centre, not the reading order. "Communication Services"
   arrived as "Se Communication", matched nothing, and the row was
   DROPPED from whole posts. The words are now sorted by their x
   position before the name is matched.
6. The crop was too NARROW. The panel was 345 px wide and the one-year
   column ends at x=355, so the last digit of every one-year value was
   cut off ("10.30" read back as "10."). The panel is now 370 px.

   The table is also ZOOMED differently from post to post -- one post
   writes its "% Change" to x=297 -- so a fixed narrow strip can still
   lose a digit. That is why the strip reading is MERGED with the panel
   reading: the complete one wins (`mergeReadings`).
7. THE TABLE IS A SCREEN SHARE, SO IT IS NOT LAID OUT THE SAME WAY IN EVERY
   POST, and the columns cannot be hard-coded. Measured over the twenty four
   posts of the corpus: the Company column is a different width in every post
   (the sector names are truncated to fit it -- "Communication Se" in one post,
   "Communication Services" in the next); the number of checkmark columns
   between the 1 Mo ROC and the % Change changes (two of them in the 2024 posts,
   four of them in the 2025 posts); and in ELEVEN of the twenty four posts
   another widget of the screen share covers the right hand side of the table,
   so the one-year column is partly or wholly hidden.

   So the columns are FOUND in every frame. The vertical RULES of the grid are
   detected (`src/asym/sectorGeometry.js`): a column of pixels that a quarter of
   the table's rows cross is a rule, and the rules cut the panel into CELLS. The
   cells are then matched to the columns by what is IN them -- the first cell
   that holds sector names is the name column, the cell right after it is the
   1 Mo ROC, the first cell to the right that holds a percent sign is the
   % Change, and the cell right after THAT is the one-year column. A post with
   two checkmark columns and a post with four are read the same way.

   The hard-coded bounds did not merely MISS the columns on those posts: they
   read the WRONG COLUMN. On one post the % Change sat at x 289..328 while the
   parser was looking at 240..300, so it read the left half of the day figure
   and the right half of the one-year figure and stored them together. The
   hard-coded bounds (`COLUMN_BOUNDS`, `COLUMN_STRIPS`) are now only the
   FALLBACK, used when the rules cannot be found.
8. WHERE THE WIDGET COVERS THE TABLE, WHAT IS LEFT OF A NUMBER IS A FRAGMENT.
   "34.71" covered on the right reads "34", and read as a number that is 0.34.
   The column always shows two decimals, so a bare integer of one or two digits
   there is the left-hand part of a number, not a reading, and it is refused.

   A LOST decimal point is a different thing: it leaves three or four digits
   ("197" for -1.97) and those are still read. But a digit string whose integer
   part has a LEADING ZERO ("03571", from "-0.51%" misread) is not a number that
   lost its point at all, and the repair now refuses it too.

The article uses short GICS names (Financials, Materials, Consumer
Discretionary, Consumer Staples) while the table uses the long ones
(Financial Services, Basic Materials, Consumer Cyclical, Consumer
Defensive). `articleSector()` is the mapping that lets the two be
compared.

Measured over the free corpus (24 posts, 108 article-named sectors):

  primary picks consistent with the table's ranking     82%   (32 of 39)
  secondary picks consistent with the table's ranking   59%   (20 of 34)
  avoid picks consistent with the table's ranking       93%   (26 of 28)
  turnaround picks                                     --    (7, not classified)

So the author is, on the whole, reading the table.

**THE MARKET MONITOR SHEET, AND THE SECTOR CALLS AGAINST ETFs.**
Two more datasets hang off the free posts.

*The Market Monitor sheet.* Every free Market Pulse links a Google Sheet
whose first tab is a daily breadth / momentum tape: for each date, and for
each index and each of the eleven sectors, the author records 10-day new
highs, 10-day new lows, and names up / down. That is the MEASUREMENT
behind the written "Breadth: Positive" reading, the way the TradeStation
table is the measurement behind the sector picks.

The sheet is PUBLIC -- Google's CSV export needs no login -- so the fetch is
one GET and a parse. What is hard is the layout: three header rows, groups
of four columns starting at different offsets, and a date that is "M/D"
with no year. The year comes from the post, and a December-to-January
wrap decrements it.

  npm run asym:sheets      # 30 sheets, 8,947 day rows

*The sector calls against ETFs.* The report names sectors to focus on and
sectors to avoid. That is a CALL, and it can be scored:

  npm run asym:sectors:outcomes

A primary or secondary pick is a bullish call on its SPDR sector ETF
(XLK, XLV, XLE, ...); an avoid pick is a bearish call. Entry is the close
on the post date, horizons +7 and +30 days, and the baseline is the same
call on SPY.

Measured over 101 sector claims:

  overall    1w hit 51.5%   same-call-on-SPY 62.4%   excess -0.4pp
  primary    1w hit 59.0%   same-call-on-SPY 71.8%   excess +0.1pp
  secondary  1w hit 52.9%   same-call-on-SPY 73.5%   excess -1.0pp
  avoid      1w hit 39.3%   same-call-on-SPY 35.7%   excess -0.3pp

So the sector picks do NOT beat the index either: the excess is negative
or indistinguishable from zero at every tier. The author picks sectors
that are ALREADY strong (72% consistent with the table's ranking), and
that is not the same as picking sectors that then go up.

### What the code review found (2026-11-12)

A second pass over the whole AsymTrading path found three real bugs and
one precision problem. All four are fixed.

1. **THE STALL DETECTOR NEVER FIRED.** `tools/downloadAsymVideos.js`
   armed a timeout and then "refreshed" it on every chunk -- but
   `refresh()` on a timer that has been cleared does not restart it, so
   the timer was dead after the first chunk and a hung connection could
   not be detected at all. It is now a CLOCK: the time of the last chunk
   is remembered, and a periodic tick aborts the request when nothing has
   arrived for 90 s.

2. **A FOUR-DIGIT NUMBER WAS DROPPED INSTEAD OF REPAIRED.** The columns
   show TWO decimals, so a lost decimal point means the point goes two
   digits from the right: "1127" is 11.27. The old rule only handled three
   digits, so any value of 10.00 or more whose point was lost came back
   as NULL and the ROW WAS DROPPED -- and the sample frame has an 11.27 in
   it. The repair also keeps the SIGN now, because a lost decimal point
   is not the only thing the OCR loses.

3. **THE YEAR WRAP ONLY FIRED FOR JANUARY-TO-DECEMBER.** The Market
   Monitor sheet is newest-first, so walking it walks backwards in time
   and a month that goes UP means a year boundary. The old condition
   ("the previous month was January or February and this one is
   November or December") covers the common case but misses a sheet
   whose oldest data is in December without passing January. Measured on
   the 30 fetched sheets: 34 year-boundary crossings, 0 mis-dated either
   way -- so this one was LATENT, not corrupting.

4. **THE SECTOR TABLE WAS READ FROM WHICHEVER FRAME CAME FIRST, AND
   THAT IS FRAGILE.** The table is on screen while the market moves, and
   the OCR of a twelve-pixel number is fragile: measured, the same
   Healthcare row reads "11.27" in one frame and "\u00a2127)" in another,
   which the repair turned into 1.27. The readings of a sector are now
   reduced by MEDIAN across the frames that show it, so one bad frame
   cannot move the value. Measured effect on the corpus: the Healthcare
   reading is 11.27 rather than 1.27, the rows with no rate of change
   fell from 6 to 4, and the article-vs-table consistency rose from
   72%/86% to 79%/89%. (Those figures were measured before the column
   geometry was fixed; the CURRENT figures are 82%/93% -- see item 7 above.)

Also fixed: an empty `if` block in the sheet fetcher, and the reduction
logic moved out of the tool into `src/asym/sectorTable.js`, where it can
be tested.

**THE REPORT LEADS WITH THE WRITTEN READINGS.** The dashboard shows the
market backdrop, the index trend, the breadth and momentum readings, the
sectors and the Bottom Line per post, because those are why the source is
worth reading -- and it shows the COVERAGE beside them, because the
publication is mostly paywalled and a dashboard showing only the free
posts without saying so would read as the whole publication.

---

## From the former README.md (usage notes, as of 2026-11-12)

<!-- moved verbatim from README.md lines 710-871 (6858bf3) -->
## AsymTrading (Substack source, article text)

`https://asymtrading.substack.com` -- the sixth source, and the first one
that is **not a video channel at all**. It is a Substack newsletter whose
weekly "Market Pulse" posts carry a written market report, an embedded
commentary video, a breadth spreadsheet and a stock list.

**What makes it different from every other source here:** most of the
publication is behind a paywall. Over the full corpus (476 posts,
2023-03-29 to 2026-11-11) **42 posts are free and 434 are not.** The
pipeline reads the free ones and records the rest, so the catalog says what
was published as well as what could be read.

| | |
|---|---|
| posts | 476 (27 of the free ones are Market Pulse reports) |
| free | 42 -- of which **24 carry an embedded video** |
| paid | 434 -- the body is not served, only a 309-character teaser |
| series | market_pulse, momentum_movers, market_monitor, focus_list, post_mortem, swing_trading_course, trader_profile, essay, prelaunch |

### The access gate has two parts

A post is readable only if **both** hold:

1. `audience !== 'only_paid'` -- the publication's own statement, and
2. the body is actually there -- the receipt.

Part 2 is not redundant. Part 1 is a claim; part 2 is the evidence that the
request was not served a teaser where a body was expected. The free corpus
is catalogued in `asym_posts` with an `access` column recording which of
`free` / `paywalled` / `teaser_only` / `empty_body` applied.

**Nothing here reaches past the paywall.** There is no subscriber mode, no
cookie handling, and no scraping of a logged-in session.

### The report is a fixed format, and it changed

A Market Pulse post is not prose. It is a report, and it is machine-readable:

```
Market Metrics
  Market Backdrop: Mixed
  Overall Trend: Mixed            + Large / Mid / Small Cap
  Overall NH/NL Breadth: Positive + Large / Mid / Small Cap
  Overall Up/Down Momentum: Mixed + Large / Mid / Small Cap
Market Recap
  Market Monitor (link)           -> the breadth spreadsheet
  TC2000 Stock list (link)        -> the day's stock list
Tactical Plan of Action
  1) Market Posture -- Cautiously Constructive
  2) Leadership -- Follow Proven Strength
  ...
Bottom Line
```

**The format changed three times between 2024 and 2026**, so the parser
switches on the LABELS rather than on a date:

| reading | today | before |
|---|---|---|
| backdrop | `Market Backdrop:` (a paragraph) | `Overall:` (a heading) |
| trend | `Overall Trend:` | `Index Trends:` |
| plan sections | `1) Title -- State` | `1. Title` or unnumbered |

A date-based switch would break the moment the author changes the layout
again. All 27 free Market Pulse posts parse all four readings, and every
extracted value keeps the sentence it came from -- a breadth reading of
"Positive" is a claim, and a claim you cannot point at cannot be checked.

### Where the readings live

They are **not** `trade_signals`. That table is a TICKER table: one row per
(video, ticker) with a direction and the sentence it came from. "Breadth is
Positive" is a statement about the market and applies to no ticker at all,
so forcing it into `trade_signals` would mean inventing a ticker for it.

| table | what it holds |
|---|---|
| `asym_posts` | every post, free and paid, with its access state and media id |
| `asym_articles` | the parsed report of every free post |

### Running it

```bash
npm run asym:catalog       # walk the archive, record every post, parse the free ones
npm run asym:catalog:dry   # the same walk, writing nothing
```

The catalog is **idempotent**: a second run updates the rows in place. It
records a `catalog_runs` row like every other catalog run.


### The video half: media, transcripts, signals, outcomes

The written report is only half the source. Each free Market Pulse post
also carries a commentary video, and the pipeline reads that too.

```bash
npm run asym:media        # download the MP4 of every free post that has one
npm run asym:transcripts  # Deepgram -> transcript JSON + catalog rows
npm run asym:signals      # transcript -> trade_signals
npm run asym:aggregate    # signals + readings -> CSV/JSON/HTML
npm run asym:outcomes     # score the calls against what the price did
```

**The downloader has two modes, and the difference is worth 4.25x of
bandwidth.** The default keeps the 1920x1080 MP4; `--audio` downloads the
480x270 rendition, extracts the audio and deletes the video. It is the same
recording -- Mux serves one master audio track muxed into every rendition
-- and the transcripts of the two agree on **98.4% of their words**
(measured on one post). The whole corpus is about **360 MB of audio**
against **8.51 GB of video**.

But keep the video if you want the FRAMES: the video is a TradeStation
screencast whose left-hand panel is a **sector table** with 1 Mo / 3 Mo /
6 Mo / YTD / % Change figures for eleven sectors and RS values for the
industries under them. That quantitative table is not in the written
report, and it is legible at 1080p and not at 270p.

Four things about this path are worth knowing before running it:

- **The media is served from Substack's own Mux CDN, not from YouTube**, so
  it has its own downloader. The signed URL carries a token that expires in
  about 24 hours, so it is resolved at download time and never stored -- the
  catalog holds the permanent media-upload id instead.
- **A download is accepted only when ffprobe says it is at least
  1280x720.** Filesize says nothing about resolution, and a file that
  fails the gate is deleted rather than kept.
- **Deepgram is mandatory, not a fallback.** Every other source here can
  fall back on YouTube's own auto-captions; Mux assets carry
  `CLOSED-CAPTIONS=NONE`, so there is exactly one path to a transcript and
  it costs money (nova-2 is about $0.0043/min).
- **The whole corpus is 8.51 GB and 16.8 hours of audio** across 24 posts,
  every one 1920x1080. Use `--limit` while you are finding your feet.

The spoken calls go into the shared `trade_signals` table under
`asym_<post_id>`. That does **not** contaminate the other sources: both
their aggregators filter with `WHERE v.channel = '...'` over a LEFT JOIN
on `videos`, and an AsymTrading signal has no `videos` row, so it is
excluded. The dashboard (`data/asym_report.html`) leads with the WRITTEN
readings and shows the coverage beside them, because the publication is
mostly paywalled.

### The API's two quirks

Both are measured, and both cost real time to discover:

- **The pagination is a cursor, not an offset.** `?offset=20` returns HTTP
  400 (`"Invalid value"`); the endpoint takes `cursor=<base64 of
  {"post_date":"..."}>` and returns `nextCursor`.
- **The two list endpoints return different amounts of the post.**
  `/api/v1/archive` returns `body_html: ""` for *every* post; `/api/v1/posts`
  returns the real body for free ones. The catalog uses the posts endpoint,
  because the body is the whole point of the source.

The endpoint is **undocumented** and the publication is **rate-limited** --
a full walk is 20 requests, and asking repeatedly gets the IP throttled
(HTTP 429). So the tool walks once, and the **whole free corpus is captured
as fixtures** under `test/fixtures/asym/`, which is what lets the tests run
offline.

---

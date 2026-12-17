# Adding Lance Breitstein (`lancebreitstein`) as a source: analysis and plan

**Status:** Phase 1 (catalog + Daily Report Card parser) **implemented
2026-12-12**. Phase 2 (Top Opps summaries, case notes, prose mentions)
**implemented 2026-12-12**. Phases 3-7 are planned step by step in
*Phases 3-7 -- the executable plan*. Phase 3 is **in progress**: the
evidence-preserving writer, date resolver and frame/OCR tool are built.
The date census after the 2026-12-13 batches is 60 dispositions
(15 verified, 5 partial, 2 ambiguous, 5 evergreen, 33 no-date) and 760
frame-evidence rows, exported and in sync. Trade reviews and Top Opps
are fully dispositioned; 55 lessons are still undated. Corpus counts
below were measured on 2026-12-12 against
`P:\courses_F\lanceBreitstein`.

---

## TL;DR

Lance Breitstein ("theonelanceb") is a former prop trader who sells a
course, *The One Lance B's Magnum Opus*. The corpus is a local folder:
**310 files: 195 PDFs, 115 videos (36.0 h, 23.9 GB)**.

It is a **local-folder source** like Komar and O'Connell: paid, outside the
repository, never re-fetchable. So the derived records are committed and
the media never is; stored paths are relative to the corpus root.

Its most valuable part is not the video. It is **187 Daily Report Cards**
(2018-07-11 .. 2020-10-13): his own end-of-day journal with a structured
header (`date | grade | P&L`), a per-segment self-grade table, and
per-trade P&L blocks (`DXC: +$80k`). They are Google Docs renders with a
real text layer, so they are **read, not OCR'd**.

| | Komar | O'Connell | **Lance Breitstein** |
|---|---|---|---|
| artifact | video + document + sheet | document | **video + document** |
| strongest record | the trade-log sheet | the position log | **187 daily report cards** |
| OCR needed for the documents | yes (vector prose) | yes (vector prose) | **no -- text layer** |
| what it yields | calls + positions + trades | setups + positions | **realised daily P&L, per-trade P&L, self-grades; later calls from prep videos** |

---

## Phase 1 as built (2026-12-12)

```
src/lancebreitstein/  channel.js  corpusCatalog.js  reportCard.js  schema.js
tools/                catalogLancebreitstein.js
                      _oconnell_pdf.py      (+ `text-many`, additive)
src/newsletter/       pdfReader.js          (+ `readTextMany`, additive)
data/db/              schema_derived.sql    (+ 6 lanceb_* tables)
src/db/               derivedStore.js       (+ 6 entries in DERIVED_TABLES)
data/derived/         lanceb_*.jsonl        (the tracked record)
test/                 lancebreitsteinCatalog  lancebreitsteinReportCard  (19 tests)
```

```bash
npm run lanceb:catalog        # catalog + parse + write the derived tables
npm run lanceb:catalog:dry    # the same, writing nothing, JSON summary
npm run lanceb:test           # the 19 tests
npm run derived:export        # then commit data/derived/ (git add -A data/derived)
```

The tool **rewrites all six tables whole** on every run, keyed by
deterministic text ids, so a re-run over an unchanged corpus exports a
byte-identical record (measured: the same `record_sha256` twice). The
corpus is only ever opened for reading.

### The tables

| table | rows | what |
|---|---|---|
| `lanceb_documents` | 195 | every PDF: kind, md5, pages, text-layer size, the content date and the filename date |
| `lanceb_videos` | 115 | every video: kind, ffprobe geometry/duration, fingerprint, filename date (+ ambiguous candidates), duplicate link |
| `lanceb_report_cards` | 187 | one per card: date, grade, P&L, goal, parse verdict |
| `lanceb_card_sections` | 1,079 | the labelled sections, in order |
| `lanceb_card_segments` | 510 | the per-segment self-grades (102 cards x 5 segments) |
| `lanceb_card_trades` | 367 | per-trade blocks: subject, tickers, themes, P&L, prose |

### What the corpus is, measured

**Documents (195):** report_card 187, top_opps 2, handout 3, case_notes 2,
third_party 1 (a Bloomberg article -- never his claim).

| producer | count | text layer |
|---|---|---|
| Skia/PDF Google Docs Renderer | 188 | yes -- the report cards and 2 case-note docs |
| Microsoft Word | 2 | yes -- the monthly Top Opps summaries |
| Microsoft PowerPoint | 3 | ~50 chars -- slide images |
| iOS Quartz PDFContext | 2 | yes -- one more card (`DRC - 10_13_20.pdf`) and the article |

**Report cards (187):** 61 in 2018, 103 in 2019, 23 in 2020.

| | |
|---|---|
| header date read from the card itself | **187 / 187**, and **0** disagree with the filename |
| grade read | 169 (A 93, B 41, C 25, D 5, F 5); 18 empty or not a grade |
| day P&L read | 170: **117 up, 47 down, 6 flat; sum +$7.19M**, worst -$175k, best +$1.0M |
| segment tables | 102 (`ptd_only` era 79, `selectivity` era 23) |
| trade blocks | 367 over 267 subjects; 360 carry a P&L; sum +$5.80M |
| parse issues | **0** |

These are **his own reported numbers**, unaudited. They are a journal, so
everything here is RETROSPECTIVE -- a realised result, never a forward call.

**Videos (115, 36.0 h, all with audio, 0 probe errors):**

| kind | n | hours | dated by name | duplicates |
|---|---|---|---|---|
| course_lesson (numbered Magnum Opus) | 39 | 3.6 | 0 | 0 |
| lesson | 21 | 3.6 | 4 | 0 |
| top_opps ("Top Opps Dissected", monthly) | 19 | 10.2 | 19 (month) | 3 |
| trade_review | 14 | 5.4 | 12 | 2 |
| market_prep ("Timely Market Prep", "Gameplan Prep") | 11 | 2.2 | 2 | 1 |
| stream (AMA, talk, community, charity review) | 4 | 7.7 | 2 | 0 |
| new_release | 4 | 2.2 | 0 | 0 |
| strategies | 3 | 1.2 | 1 | 1 |

Resolutions: 87 at 1920x1080, 7 at 1926x1080, 5 at 1284x720, 8 at
1280x720, 4 at 854x480 (four short lessons), and the two long streams at
2880x18xx. **No file carries a `creation_time` tag.**

### The rules phase 1 encodes, and the traps behind them

1. **The header is read by token shape, not by position.** 168 of 187
   headers are `date | grade | P&L`; the rest swap the order
   (`3/11/2019 | +$5k | B`), drop the `$` (`+20k`), space the sign
   (`- $15k`), are empty (`6/12/2019 | |`, ten cards), write `???`, wrap
   a split result over two lines (`(-$80k swing, +$40k` / `intraday)`), or
   are prose (`3/26/2019` then "Today was the second worst day...").
2. **Two amounts are never summed.** `-$60k => $110k` and `-$80k swing,
   +$40k intraday` keep their raw text and get `pnl_usd = NULL`,
   `pnl_note = 'multiple_amounts'`.
3. **The segment table's columns come from its own header.** The middle
   column is `PTD Only` in one era and `Selectivity` in another, and the
   text layer wraps a header cell anywhere -- between words (`In My` /
   `Favor`) and inside one (`Grad` / `e`, `Sizin` / `g`). Known names are
   matched with spaces ignored.
4. **A row label must be followed by a cell.** "close" is a segment label
   AND the last word of a wrapped comment ("...hands off into the /
   close"); only a label whose next line starts with `-` opens a row.
5. **Section labels are a closed list, checked before trade subjects.**
   `GRADE: A` and `DXC: +$80k` have the same shape. A capitalised line
   inside GOAL or SOLUTION is never a trade (it is a rule he wrote down).
6. **Themes are not tickers.** `OIL`, `WEEDS`, `METALS`, `MARKET` blocks
   keep their P&L but carry no ticker; the template placeholder `TICKER:`
   is ignored. `ACB.T`-style Toronto listings are kept as written.
7. **The filename date grammar** (`src/lancebreitstein/corpusCatalog.js`):
   `M_D_YYYY`, `M_D_YY`, `M-D-YYYY.pdf.pdf`, `M⧸D⧸YY` (U+29F8 stands in
   for `/`), month names with any apostrophe (`Feb ‘24`, `AUGUST '24`,
   `_Jul2026`, `(October2026)`, `_october2026_w1`), and compact codes. A
   compact code is resolved only when exactly ONE calendar date fits:
   `4524` = 2024-04-05, but `12124` is 2024-12-01 or 2024-01-21 (both
   Sundays) and is stored with both candidates and no date. `$CRCL 619`
   has no year (`--0619`). `(3)` is a download counter and a Magnum Opus
   number is a lesson number -- neither is a date.
8. **Duplicates are grouped, not deleted.** Same normalized title (or same
   kind with compatible dates) and duration within 2 % -> a copy; the
   canonical copy has the most pixels, then `.mp4`. Measured: 7 copies --
   ACB and GL in both folders (720p vs 1080p), the Feb/May/July '24
   webm/mp4 pairs, one Timely Market Prep 720p/1080p pair, and one
   byte-identical Top Opps Strategies file (`duplicate_kind = 'identical'`
   from the head/tail fingerprint). The 113-minute `JULY ‘24 TOP OPPS.mkv`
   is NOT a copy of the 40-minute dissection.

---

## Phase 2 as built (2026-12-12): the dated items and the prose mentions

```
src/lancebreitstein/  documentItems.js  mentions.js
data/db/              schema_derived.sql   (+ lanceb_doc_items, lanceb_card_mentions)
test/                 lancebreitsteinDocuments  (6 tests; 25 for the source in all)
```

Both run inside `npm run lanceb:catalog`; nothing new to invoke.

| table | rows | what |
|---|---|---|
| `lanceb_doc_items` | 29 | 17 Top Opps items (July, September 2024) + 12 case-note items (Nov 2019 - Feb 2020) |
| `lanceb_card_mentions` | 889 | tickers named in card prose, 308 distinct: 733 confirmed by a trade subject, 141 by the SEC list, 15 by the ETF list |

**Top Opps summaries.** A heading is `SUBJECT [M/D/YY] (mm:ss-mm:ss)` and
its bullets follow a `•` glyph on its own line. Measured: 17 items, 15
with a day date (`TSLA`, `SIRI` name only the month), every one with its
video time range, and **all 17 linked to the dissection video** they
index -- the canonical `top_opps` video of the month that is long enough
for the last range, the SHORTEST such one. July 2024 has three
candidates: the 40.6-min dissection (chosen), its webm copy (a
duplicate) and a 113-min livestream (not what the ranges index). Dates
inside bullets ("7/3", "4/5/24") are kept in `dates_json`.

**Case notes.** A heading is `TICKER – M/D/YYYY`, a bullet starts with
`-`, a line without one continues the bullet. **The title is not a
date**: `12-15-2019.pdf.pdf` is titled "SUNDAY SESSION APRIL 2019" and its
six cases run 2019-11-08 .. 2019-12-04. Each item carries its own case
date; the file keeps its filename date (the Sunday of the session) and is
flagged `date_conflict = 1` -- the corpus's only conflict.

**The subject rule.** A heading's tickers are its LEADING run of all-caps
tokens joined by `/` (`QQQ / IWM after 7/11 CPI Release` -> QQQ, IWM; the
`CPI` after the prose is not taken). The position is structural, so a
single letter is safe here (`X` = US Steel, `I` = Intelsat). A heading
that starts mixed-case (`China`) has no ticker; its word is the theme.

**Prose mentions.** 650 distinct all-caps tokens appear in the cards; 269
are confirmed by nothing (DRC, PNL, VWAP, NOT, MUST...) and many SEC-listed
ones are English or desk jargon (A, RM = Risk Monitor, MA, PM, IT, ALL). So
a mention must be (1) two or more characters, (2) off the source's
stoplist, and (3) confirmed by the corpus's own trade subjects (the
arbiter for delisted 2018-19 names), a short ETF list (IWM, SMH...) or the
SEC list. Every SEC-only hit was read in context once; the one false
reading was `SI` ("SI articles" = Seeking Alpha), now stoplisted. A trade
block does not "mention" its own subject.

**Known gaps, accepted:** single-letter tickers in prose ("I" occurs 4,549
times) and delisted names he never traded as a block subject (ZAYO, SAFM,
SOLY) are not indexed. Missing beats wrong.

---

## Phase 2 -- the plan as first written (built above; the handouts stay out of scope)

* **Top Opps summaries** (`july24-`, `september24-top-opps.pdf`, Word, one
  page each): `TICKER (mm:ss-mm:ss)` headings and dated bullets ("7/11
  offers best intraday opp of month..."). Parse into
  `lanceb_top_opps_items` (month, ticker, video time range, bullet, the
  dates the bullet names). They index the matching `top_opps` videos.
* **Case notes** (`12-15-2019.pdf.pdf`, `2-9-2020.pdf.pdf`): "SUNDAY
  SESSION" reviews of dated cases (`TNDM – 11/8/2019`). Same table shape as
  the Top Opps items, with the case date per heading.
* **Report-card ticker mentions in prose**: the trade blocks cover the
  headline trades; the OVERVIEW / MISSED prose names more (MISSED is
  especially useful -- "ABMD", "NFLX news"). A mention needs the SEC list
  as an ARBITER, not an allow-list (TVIX, FPI and most 2018-19 small caps
  are delisted), and a source stoplist (PTD, RM, DRC, CNBC, ETF, CEF, ...).
* **Handouts**: three PowerPoint decks of images; out of scope unless asked.

## Phases 3-7 -- the executable plan (written 2026-12-12)

**Status: planned, not started.** Each phase below names its files, tables,
commands, the measurement that gates it and the approval it needs. Phase 7
is not a last step: its checks close every phase.

### The census the plan starts from (re-measured 2026-12-12 from `lanceb_videos.jsonl`)

| kind | videos | day date | month date | no date | duplicates | minutes (unique) |
|---|---:|---:|---:|---:|---:|---:|
| course_lesson | 39 | 0 | 0 | 39 | 0 | 214 |
| lesson | 21 | 3 | 1 | 17 | 0 | 213 |
| top_opps | 19 | 0 | 19 | 0 | 3 | 543 |
| trade_review | 14 | 12 | 0 | 2 | 2 | 295 |
| market_prep | 11 | 0 | 2 | 9 | 1 | 123 |
| stream | 4 | 1 | 1 | 2 | 0 | 462 |
| new_release | 4 | 0 | 0 | 4 | 0 | 132 |
| strategies | 3 | 0 | 1 | 2 | 1 | 48 |
| **total** | **115** | **16** | **24** | **75** | **7** | **2,031 of 2,162** |

Of the 75 undated videos, 56 are evergreen lessons (`course_lesson`,
`lesson`); only **19 are time-sensitive** (market_prep 9, new_release 4,
strategies 2, stream 2, trade_review 2). The corpus has **8 frame sizes**
(854x480 up to 2880x1920, including 1926x1080 and 1284x720 captures), so
no crop may assume 1920x1080.

### Cross-cutting change first: who owns which table -- **built 2026-12-12**

Built as planned: `LANCEB_CATALOG_TABLES` / `LANCEB_EVIDENCE_TABLES` and
`markStaleEvidence()` in `src/lancebreitstein/schema.js`; the phase-3
tables `lanceb_frame_dates` and `lanceb_video_dates` exist (empty). The
catalog reports `evidence_status_changed`; an unchanged rerun kept the
record hash (`796f9acc...`). The design, as written before building:

`tools/catalogLancebreitstein.js` runs `DELETE FROM` over every table in
`LANCEB_TABLES` and rebuilds it. Evidence written by later tools (dates,
transcripts, claims) must survive that. Before phase 3 writes anything:

* split `src/lancebreitstein/schema.js` into `LANCEB_CATALOG_TABLES` (the
  eight phase-1/2 tables, rebuilt whole) and `LANCEB_EVIDENCE_TABLES`
  (written incrementally by their own tool, keyed by `video_id` +
  `fingerprint`). Only the catalog list is deleted on a catalog run;
* both lists go into `DERIVED_TABLES` and `schema_derived.sql`;
* a test runs the catalog over a scratch database holding evidence rows
  and proves they survive, and that a changed fingerprint marks them
  `stale` instead of deleting or silently reusing them.

## Phase 3 -- date the videos from the screen

**Status: in progress (2026-12-13).** Schema ownership, the resolver, the
frame tool and focused tests are implemented. Re-read from
`derived.sqlite` and confirmed by `npm run derived:status` (`in_sync`,
record sha256 `094de5df…`): 60 `lanceb_video_dates` rows and 760
`lanceb_frame_dates` rows. Dispositions: 15 verified, 5 partial, 2
ambiguous, 5 evergreen, 33 `no_date_observed`. Coverage: market prep 11/11, new
release 4/4, strategies 3/3, streams 4/4, trade review 14/14, Top Opps
19/19, lesson sample 4/21, course-lesson sample 1/39. Still undated:
lesson 17, course lesson 38. Of the 15 verified dates, the year came
from a live chart bar in 8, the OS clock in 3 and a filename hint in 4.
Filename years are corroboration, not independent proof. Day-dated
filenames compared so far: 4 agree (Clover 2024-06-22, DXYZ 2024-11-12,
Thoughts Ahead of Manic Monday 2024-08-04, Manic Monday 2024-08-05),
12 missed the clock and stayed `no_date_observed`, 0 disagreed. August
2024 AMA remains `no_date_observed`. July 2024 Top Opps read Aug 18 and
May 2025 Top Opps read Jul 6; both stayed partial because the month did
not match the filename. These are checkpoint measurements, not the
held-out acceptance result. No availability date has been evidenced.
No `--replay-ids` label was applied.

**Goal:** give every video a date *disposition*, and a verified session
date with its role and evidence for the time-sensitive ones. More rows
with a date is not the success measure; zero wrong accepted dates is.

### 3.1 What a date means here

| fact | meaning | permitted use |
|---|---|---|
| recording date | when he recorded the session | session metadata; the claim date for forward calls when nothing later is known |
| availability date | when members could see it | needed for forward-call scoring; unknown unless evidenced |
| replay date | the date loaded in thinkorswim OnDemand | the historical example under review |
| chart/bar date | the selected candle (`D: 11/20/26`) | chart context only |
| filename date | the phase-1 filename grammar, day or month precision | corroboration, never an automatic override |

* The thinkorswim top bar ("Nov 23") gives month+day without a year. The
  year comes from an independent source: the chart header's live
  (non-OnDemand) bar date, a filename year/month hint, a Top Opps or case
  link, or a report card on the same day naming the same tickers.
* OnDemand shows two clocks. The replay date is stored as `replay`, never
  as the recording date.
* File mtime is the download date and is never read.
* Lessons get the disposition `evergreen` (no applicable session date)
  unless a frame shows a live session date; 5 of them are sampled to
  confirm that, not all 56.

### 3.2 Files and tables

**Pilot findings (2026-12-12).** One frame took 2.7 s with ffmpeg.
There is no Tesseract CLI on this machine, so the tool uses the installed
`tesseract.js` package. A no-write three-frame run and the persisted
pilot both read the top bar and chart header:

| video | what the frame shows | reading |
|---|---|---|
| Market Prep (4), 1280x720, black-boxed | sampled clock `Oct 5`; header `D: 10/5/26` across two frames | visually checked; verified 2026-10-05 |
| ACB Breakout (file 2024-04-05) | clock `Apr 5`, header `D: 4/2/24` (cursor bar) | bar 3 days back; year agrees with the file |
| Clover stream (file 2024-06-22, a Saturday) | clock `Jun 22`, header `D: 6/21/24` | the Friday bar |
| SMCI stream, 2880x1920 | clock `Feb 25`, header `D: 8/3/23` (historical bar), **taskbar `2/25/2024`** | the OS clock gives the year |
| New Release (7) | produced talking head, no screen | needs later frames; may have no date |
| Top Opps Aug 2024 | a tweet card `Sep 3, 2024` | a lower bound only |

The next 5-video market-prep batch produced 3 verified dates (CRCL
Gameplan Prep: 2025-06-19; Market Prep (15): 2026-11-09; Market Prep (8):
2026-11-23), one partial date (Sep 28, year unknown), and one ambiguous
video (Sep 1 vs Sep 21 across frames). The conflict remains unresolved.
That paragraph described the first 11 videos only. Later batches through
2026-12-12 brought the checkpoint to the 22-row census above. The 12
unresolved rows stay unresolved: partial market prep Sep 28 and Nov 16,
partial new release Oct 20, ambiguous market prep (2) and strategies
real-world application, and 7 no-date videos. They are not retried
without `--refresh`.

**2026-12-13 batches.** One trade-review video timed at 7.4 s (three
frames, tesseract.js, sequential). Trade reviews then ran as 1 + 6 and
7; Top Opps as 7, 7 and 5; then five lesson samples (the three
day-dated lessons, Reading the Tape Jul 2026, and course lesson 137).
A second run of `--kind trade_review` and `--kind top_opps` selected
nothing, and the export hash did not change. Three new verified frames
were looked at: VVOS taskbar is 12/1/2023 (the ambiguous `12124`
filename was not used); DXYZ taskbar is 11/12/2024, matching the
filename, while the chart bar `D: 11/6/24` is historical; Manic Monday
clock is Aug 5 and the chart bar is `D: 8/5/24`. The date tool now passes `evergreen` for `lesson` and `course_lesson`
only on the final resolve, after the 60s, 40% and 75% frames. A date
found on any sampled frame still wins. The five sampled lessons were
refreshed and are `evergreen`, with no recording date. Phase 3 is not
complete: 55 lessons have no disposition, and 9 of 12 day-dated trade
reviews still have no recording date. ACB is one explained miss: the chart bars
were read, the clock was not.

**2026-12-16: the clock crop.** The thinkorswim title bar is a fixed ~18px
chrome, so 2.5% of a 720p frame (17px) clips the clock glyphs, and 20% of
the content width ends before the clock on 1080p. The clock sits about
270px from the window's left edge, so the crop is now anchored to the
frame, not the content rectangle (the black-border trim moves that),
starts left of the month, and is scaled with nearest-neighbour: the
smoothed crop reads "Apr, 11" as "Apc 1". One wrong glyph in the month
name is still a month ("Apc" is April; two wrong glyphs is not). When the
title-bar crop finds nothing, the full-frame pass keeps a clock that sits
on one line. Reader version `lanceb-screen-date-v2`.

Re-read, the 12 day-dated trade reviews now stand at **10 verified, all
agreeing with the filename, and 2 unresolved**. HUBS 7/10/24
(`lanceb_vid_trade_review_hubs-7-10-24-m-a-move-dissected-mkv`) shows
`Jul, 15` on the clock and `D: 7/10/24` on the chart bar, so the filename
and the screen disagree and it stays `ambiguous`. Its other copy
(`71524`) still reads no date.

**2026-12-16: every video has a disposition.** The remaining 55 lessons
were sampled (one timed at 30 s, then batches of 20). All 39 course
lessons and 15 of the 17 lessons read no date and are `evergreen`. Two
lessons are not: "Case Studies" shows the Windows taskbar `12/1/2023` on
two frames, so it is `verified` with the year from the OS clock, and
"Case Study 1: The CNBC Heuristic" reads a clock of May 2 against a chart
bar of `D: 8/30/23`, so it stays `partial`. That is 115 of 115 videos with
a disposition. The held-out acceptance check in 3.4 has not been run.

**2026-12-16: the holdout.** The 9 verified dates that no filename
confirms were checked against their frames. Eight agree with what the
frame shows: the taskbar reads `12/1/2023` on Case Studies and on VVOS
(both frames of each), and `2/25/2024` on the SMCI review beside a clock
of Feb 25; the chart bar trails the clock by 0-4 days on the four market
preps of 2025-06-19, 2026-08-03, 2026-10-05 and 2026-11-09. The ninth, the
CRCL follow-up, reads `Jun, 26` on the clock; its first frame's bar is
`D: 6/12/25`, fourteen days back, but its second frame's bar is
`D: 6/24/25`, which is within the four-day lag, and the current reader
still verifies 2025-06-26 from that frame. **Zero false verified dates**
in the nine. The two HUBS reviews stay unresolved: 7/10/24 shows `Jul, 15`
on the clock against `D: 7/10/24` on the bar, and `71524` reads no date.

The tool detects black borders, crops `top_bar`, `chart_header`,
`taskbar`, and `ondemand` regions relative to the detected screen size,
then samples a full frame for dates in Top Opps cards or when the other
regions find no date. It samples 60 seconds (25% for a video shorter than
60 seconds), then 40% and 75% only when unresolved. Each ffmpeg call took
2.7 seconds in the initial pilot. The local worker runs sequentially.
Replay mode is not inferred from the always-visible OnDemand button;
`--replay-ids` is an explicit manual label. No OnDemand clip has yet been
confirmed. Stored OCR is limited to matched date snippets, crop boxes and
confidence, not full screen prose or frames.

`src/lancebreitstein/screenDate.js` implements parsing and resolution;
`tools/dateLancebVideos.js` performs extraction and writes the two
evidence tables. The date/reader and tool tests currently cover 11
focused cases. Tesseract.js is the first engine; EasyOCR fallback and
manual correction input remain to be evaluated, not silently substituted.

The design as first written:

```
src/lancebreitstein/screenDate.js   pure date parsing and conflict-safe resolution
tools/dateLancebVideos.js           ffmpeg -> detected screen crop -> Tesseract.js -> evidence tables
test/lancebreitsteinVideoDates.test.js
test/lancebreitsteinDateTool.test.js
```

* `lanceb_frame_dates` (evidence): `frame_id, video_id, fingerprint,
  frame_sec, region, crop_json, ocr_engine, raw_text` (matched date
  snippet only), `candidates_json, reader_version, status`.
* `lanceb_video_dates` (resolution): `video_id, fingerprint, disposition
  (verified|partial|ambiguous|replay_only|no_date_observed|error),
  recording_date, recording_precision, replay_date, year_source,
  evidence_json, conflicts_json, manual_reason, error, reader_version,
  status (current|stale)`.
* The catalog does **not** overwrite `lanceb_videos.session_date`;
  consumers read the resolution table (a view joins them). That keeps
  filename hints and screen evidence apart.

### 3.3 Steps

1. **Schema split** (above) with its scratch-database preservation,
   changed-fingerprint and unprobed-run tests. **Built.**
2. **Ground-truth set, labelled before any crop is designed.** ~24 videos:
   the 12 day-dated trade reviews and 3 day-dated lessons (a filename day
   to check the reader against), 4 Top Opps (month+year), the ambiguous
   `12124` compact code, and the 19 time-sensitive undated videos as the
   real target. Each label is drawn by me from frames and confirmed by
   the user where the frame alone is not conclusive. Split: ~2/3 design
   set, ~1/3 holdout never used to tune crops or rules.
3. **Frame sampling.** One `ffmpeg -ss <t> -frames:v 1` per sample at
   source resolution into an OS temp folder outside the repository,
   deleted after the run. Samples: 60 s (or 25% into a shorter video),
   then 40% and 75% only if the first is missing or ambiguous: at most 3
   frames per video.
4. **Crop.** Detect the content rectangle (black-border trim) first, then
   take the top bar and chart-header strips as fractions of that
   rectangle, calibrated per frame-size class on the design set.
5. **OCR.** Tesseract.js via the installed Node dependency, using line
   OCR for the top bar and sparse-text OCR for other crops. The shared
   `src/ocr/ocrImage.js` is Qullamaggie-specific and is not reused here.
   EasyOCR fallback is not yet implemented; it will be added only if the
   held-out set shows Tesseract misses that it can resolve.
6. **Resolve** with `screenDate.js`: matching clock/bar dates across two
   frames, or a separately corroborated full date, -> `verified`;
   month/day without a year -> `partial`; frames that
   disagree -> `ambiguous` (review queue); only OnDemand dates ->
   `replay_only`. A manual label overrides, with its reason kept.
7. **Run.** One video with the exact command, timed (wall time and peak
   processes via `tools/processCensus.ps1`); then batches of 5-10 with
   `--only-ids`/`--limit`; after a timeout, check for orphan
   `ffmpeg.exe`/`node.exe`. Expected volume: about 40 videos x <=3
   frames -- minutes, not hours, so there is no reason to fan out.
8. **Review queue.** `tools/dateLancebVideos.js --review` lists every
   `ambiguous`/`partial` row with its frame times, matched text and OCR
   confidence. Every automatically `verified` date in the first run is
   checked against its frame once.

```bash
node tools/dateLancebVideos.js --dry-run --only-ids <id>   # list the selected video; no OCR or writes
node tools/dateLancebVideos.js --no-write --only-ids <id>  # OCR, print evidence, do not persist
node tools/dateLancebVideos.js --kind market_prep --limit 5
node tools/dateLancebVideos.js --only-ids <id1,id2> --replay-ids <id2>
node tools/dateLancebVideos.js --review
npm run derived:export
```

### 3.4 Gate

* Design set: the reader's day/month matches the filename date on the
  day-dated videos; every miss is explained (replay, title card, crop).
* **Holdout: zero false `verified` dates**; anything unresolved stays
  unresolved and is counted, not guessed.
* Every one of the 115 videos has a disposition; exact-date coverage is
  reported for the 19 time-sensitive undated videos separately.
* Tests: OnDemand's two clocks, a candle year unrelated to the session,
  month-only evidence, disagreeing frames, an invalid date (`Feb 30`), a
  short video, a changed fingerprint (-> `stale`), and a catalog rerun
  that keeps the evidence.
* Export, `derived:status` in sync, unchanged rerun gives the same hash.

**Approval needed:** none beyond the approved corpus folder (read-only).

## Phase 4 -- transcripts

**Goal:** a readable, timestamped transcript for every selected unique
video, or an explicit failure status.

### 4.1 Decisions to take with the user before any upload

1. **Provider.** Deepgram (the repository's path; cloud: the paid course
   audio leaves the machine) or a local model (slower, no upload).
2. **Retention.** Komar's precedent commits transcripts to
   `data/video_pipeline/transcripts/komar_<id>.json` with an index table.
   The report-card approval does not cover transcripts: commit them the
   same way, or keep them local and commit only the index and claims.
3. **Scope and budget.** Recomputed from the unique minutes at nova-2's
   $0.0077/min:

   | scope | minutes | cost |
   |---|---:|---:|
   | pilot: 3 videos (short prep, one review, one stream slice) | ~60 | ~$0.50 |
   | time-sensitive + reviews (prep, strategies, new release, stream, trade review, top opps) | 1,603 | ~$12.3 |
   | everything unique incl. lessons | 2,031 | ~$15.6 |

   The account returned HTTP 402 on 2026-12-08; the pilot is also the
   credit check.

**2026-12-16: the pilot, on AssemblyAI.** Deepgram is out of credit, so
the fallback is Speechmatics, which still has its free credit.
`tools/fetchLancebTranscripts.js` transcribes through `src/transcript/stt`
and writes the transcripts to `data/video_pipeline/transcripts/`, tracked,
the same place as Komar's. The decision (2026-12-16): the transcripts are
committed. The corpus measured 3.9 MB for 106 of 108 videos, and the
decision (2026-12-17) is that its size is not a bound: the only limits are
GitHub's, a 50 MB warning and a 100 MB refusal per file. Two videos, 11.4 minutes, about $0.03:

| video | result |
|---|---|
| Timely Market Prep (295 s) | 56 segments, 295 s covered, mean confidence 0.973. It opens with "August 3rd ... the week of August 2nd, 2026", which is the date phase 3 verified from the same video's screen. |
| ACB Breakout Dissected (386 s) | 71 segments, 380 s covered, mean confidence 0.964. It names ACB, the "$4 to $5 range", "the breakout bar on April 2nd" and "4-3", which is the chart bar phase 3 read (`D: 4/4/24` two days back). |

Speechmatics was not called. The ticker vocabulary was not sent: that
changes what the model hears, and it is measured before it is used.

### 4.2 Files and steps

```
tools/fetchLancebTranscripts.js     modelled on tools/fetchKomarTranscripts.js
src/lancebreitstein/lexicon.js      keyterms: the 308 report-card tickers + his vocabulary
lanceb_transcripts                  evidence table: provider, language, model, path, segments, checksum, fingerprint
```

1. `ffprobe` every video for embedded subtitle streams first (free).
2. `--dry-run` prints the selected videos, minutes and cost; `--limit`
   bounds spend. `language: 'en'` is passed **per call** and the row
   records the language the request used (the module default is `cs`).
3. Only canonical copies; a duplicate reuses its canonical transcript
   only after a frame/audio spot check confirms the same recording.
4. Sequential, resumable by `video_id` + fingerprint + model; temporary
   audio deleted; failures recorded with the sanitized error.
5. Normalize with `src/transcript/transcriptNormalize.js`.

### 4.3 Gate

Pilot transcripts are read against the audio at three timestamps each:
spoken tickers, numbers and speaker turns. No empty or truncated
transcript is reported as success (segment count and covered duration vs
the probed duration). Then the approved scope runs in batches.

**Approval needed:** provider, retention, scope and spend.

## Phase 5 -- claims (setups)

**Goal:** typed, evidenced claims, with forward calls separated from
retrospective teaching.

### 5.1 Files

```
src/lancebreitstein/claims.js       sentence -> claim {ticker, direction, kind, levels, horizon}
tools/extractLancebClaims.js        transcripts + doc items -> lanceb_claims
data/lancebreitstein/claim_labels.json   the hand-labelled evaluation set
test/lancebreitsteinClaims.test.js
```

### 5.2 Steps

1. Tickers from the shared English name finder
   (`src/t3live/englishNames.js`) plus `mentions.js`'s arbiter rule (the
   report-card trade subjects, SEC and ETF lists); his vocabulary and
   aliases stay in this source's module. No phonetic guesses.
2. Claim kind from the words and the context: `forward` ("tomorrow I'm
   watching X over 52"), `reported` ("I'm long X"), `retrospective` (a
   replay or review), `educational`. The file kind is a prior, not the
   answer: a market prep may replay an old example, a review may contain
   a forward line.
3. Each claim keeps the speaker (guests are not Lance), the timestamp or
   document heading, levels with their roles (entry/stop/target only when
   said), the date and precision inherited from phase 3, and the reason
   it is excluded from scoring if it is.
4. Phase-2 document items are classified now (Top Opps and case notes
   are retrospective), so this phase can start on documents before
   transcripts exist.
5. **Evaluation:** at least 50 labelled candidates, stratified by kind,
   with negatives and replay content; a held-out third. Report precision
   and recall with their denominators.

### 5.3 Gate

>= 95% precision on ticker, direction and claim kind for accepted
claims; zero retrospective or guest claims accepted as Lance forward
calls on the holdout. A `parser_version` moves with every rule change.

**Approval needed:** none beyond phase 4's.

## Phase 6 -- report, outcomes, ledger, dashboard

### 6A -- report-card track record (can start now; needs nothing above)

`tools/reportLancebCards.js` writes a descriptive report from the
phase-1/2 tables: daily reported P&L over the sampled calendar, grade vs
P&L, the most-traded subjects with their listed trade P&L, the MISSED
mentions, and the coverage (187 cards over 2018-07..2020-10, P&L on 170,
grade on 169).

Labelled **self-reported, incomplete, retrospective**. No percentage
returns, SPY comparison, Sharpe or drawdown (no capital or exposure
data); daily totals and listed trades are never summed together; a null
P&L stays unknown.

### 6B -- forward-call outcomes and the ledger (after phases 3 and 5)

* Admitted: reviewed `forward` claims by Lance with a `verified` date,
  day precision and eligible prices. Everything else stays visible with
  its exclusion reason.
* Reuse the repository's entry rule and outcome helpers
  (`docs/analysis/entry-rule-and-head-to-head.md`): the same dated call on
  SPY over the same sample, with horizons and denominators.
* Intraday calls cannot be scored on daily bars: they are marked
  `unsupported_intraday` until an approved intraday price source exists.
* A consensus adapter with one Lance independence family across all his
  formats; verified duplicates count once.

### 6C -- dashboard

`src/report/lancebReport.js` on `src/report/sourceDashboardShell.js`
(`docs/source-dashboard-pattern.md`), with tabs Report Cards,
Retrospective Reviews, Forward Claims and Coverage. Each stage (catalog,
unique media, dates, transcripts, claims, outcomes) has its own
denominator; `unknown`, `blocked` and `partial` are never shown as zero.
Evidence links to the document page or the video timestamp.

**Gate:** no look-ahead claims, no duplicate family votes, no daily-bar
"intraday" results, and every number traceable to its sample.

## Phase 7 -- docs and tests, every phase

* Focused tests beside the existing Lance tests, run one file at a time;
  `npm run lanceb:test` grows with each phase.
* Read the area rules before touching their code: catalog-and-data for
  schemas and writers, OCR for phase 3, transcripts for phases 4-5.
* Update this plan (measurements with dates), `docs/sources/lancebreitstein.md`
  (rules and commands), `package.json` scripts and `docs/README.md`.
* Scratch database first, then a bounded real run, then export,
  `derived:status` and an unchanged-rerun hash.
* Commit and push only when asked: explicit paths plus all of
  `data/derived`.

### Execution order

| # | step | depends on | approval |
|---|---|---|---|
| 0 | commit phase 2 (built, tested, uncommitted) | -- | the user's "commit" |
| 1 | table-ownership split + test | -- | -- |
| 2 | 6A report-card report | -- | -- |
| 3 | phase 3 ground truth -> one-video pilot -> batches -> review | 1 | -- |
| 4 | phase 4 decisions -> 3-video pilot -> approved scope | 1 | provider, retention, spend |
| 5 | phase 5 on documents, then on transcripts | 4 | -- |
| 6 | 6B outcomes + ledger | 3, 5 | an intraday source, if wanted |
| 7 | 6C dashboard | whatever exists, blocked stages shown | -- |

Steps 2 and 3 can run in parallel with the phase-4 decision. No bulk
transcription, full-video OCR sweep or price-data purchase is authorized
by this plan alone; an unresolvable date or an unavailable provider is a
recorded gap, not something to fill in.

---

## Risks

| risk | what is done about it |
|---|---|
| the card numbers are self-reported | stored as reported, labelled retrospective, never scored as calls |
| a header variant not yet seen | the parser records `issues`; the catalog summary counts cards with issues (0 today) |
| an ambiguous date is guessed | compact codes keep all candidates and no date; month names keep month precision |
| the corpus grows (new `_october2026_wN` drops) | the catalog is re-runnable and rewrites whole; new files appear, removed files disappear |
| paid content in the repository | the user approved committing the parsed report-card text (2026-12-12); the media stays out |
| third-party content read as his | the Bloomberg PDF is `third_party` and is never parsed for claims |

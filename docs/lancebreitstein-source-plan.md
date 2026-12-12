# Adding Lance Breitstein (`lancebreitstein`) as a source: analysis and plan

**Status:** Phase 1 (catalog + Daily Report Card parser) **implemented
2026-12-12**. Phases 2-7 are not started. Every number below was measured
on 2026-12-12 against the corpus in `P:\courses_F\lanceBreitstein`.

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

## Phase 2 -- the documents that are left (no OCR, small)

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

## Phase 3 -- date the videos from the screen

75 of 115 videos carry no date in their name. Every sampled frame is a
thinkorswim screen share whose **top bar shows the date** ("Nov 23", "May 10")
and whose **chart header shows the bar date** (`D: 11/20/26`). In OnDemand
(replay) mode the top bar shows TWO dates -- the record date and the replay
date ("Oct 12 ... Sep 14") -- and the replay date must not be taken as the
session date. Plan: one frame per video at ~60 s, crop the top strip,
Tesseract, parse; keep `session_date_source = 'screen'`. The year comes
from the chart's bar date or from the filename hint. Never from file mtime
(those are download dates).

## Phase 4 -- transcripts

No captions exist (local files), so Deepgram with **`language: 'en'` per
call** (the module default is Czech). 36.0 h = 2,162 min ≈ **$17 on nova-2**.
Order by value: market_prep, strategies, trade_review, top_opps, streams;
course lessons last (evergreen). Duplicates are transcribed once (the
canonical copy). **Blocked while the Deepgram account is out of credit**
(HTTP 402 measured 2026-12-08).

## Phase 5 -- setups

The shared engine with the English name finder (`src/t3live/englishNames.js`)
and the source's own lexicon. `claim_kind` by video kind: market_prep and
strategies -> `forward`; top_opps, trade_review, case notes -> `retrospective`;
lessons excluded from scoring. Hand-label ~50 rows for precision before
anything is published.

## Phase 6 -- outcomes, ledger, dashboard

* Forward calls scored against SPY with `src/sevcik/outcomeAnalysis.js`.
* The report cards are a TRACK RECORD, not calls: daily P&L, grade vs P&L,
  self-grade calibration (does an "A" day make more?), per-trade P&L by
  subject. Reported, never mixed into the forward-call score.
* `src/sources/adapters/lancebreitstein.js` + a registry entry, family
  `lancebreitstein` ("STATED: one person, one course").
* A dashboard on `src/report/sourceDashboardShell.js`, coverage funnel per
  `docs/source-dashboard-pattern.md`.

## Phase 7 -- docs and tests

Kept current with each phase (CLAUDE.md / AGENTS.md section, this file).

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

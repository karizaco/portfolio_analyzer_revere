# Lance Breitstein (paid course: videos, report cards, monthly summaries)

> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/lancebreitstein-source-plan.md` (the full plan, phases and measurements).

Lance Breitstein ("theonelanceb") sells a course, *The One Lance B's Magnum
Opus*. The corpus is a local folder, `P:\courses_F\lanceBreitstein`
(override with `LANCEB_SOURCE_DIR`): **195 PDFs and 115 videos (36.0 h)**,
measured 2026-12-12. Paid and outside the repository, like Komar and
O'Connell: the derived records are committed, the media never is, and
paths are stored relative to the corpus root.

**THE REPORT CARDS ARE THE RECORD, AND THEY ARE TEXT.** 187 *Daily Report
Cards* (2018-07-11 .. 2020-10-13) are Google Docs renders with a real text
layer, so they are read, not OCR'd. Each carries `date | grade | P&L`, the
labelled sections (GOAL, SOLUTION, OVERVIEW, MISSED, ...), a per-segment
self-grade table and per-trade blocks (`DXC: +$80k`). They are his own
REPORTED results: retrospective, never scored as forward calls.

**THE HEADER IS READ BY TOKEN SHAPE, NOT POSITION**, because 19 of 187 swap
or drop fields, and two amounts in one header are never summed. **THE
SEGMENT COLUMNS COME FROM THE TABLE'S OWN HEADER** (`PTD Only` in one era,
`Selectivity` in another, and the text layer wraps a cell mid-word).

**A FILENAME DATE IS A HINT WITH A PRECISION.** A compact code is accepted
only when exactly one calendar date fits (`12124` stays ambiguous, both
candidates recorded); a month name is month precision; a `(3)` is a
download counter. Most videos are undated by name; the thinkorswim top bar
on screen is how they will be dated (phase 3).

**DUPLICATES ARE GROUPED, NOT DELETED** (`duplicate_of`, `duplicate_kind`):
the same recording in two folders, two containers or two resolutions.

**THE TOP OPPS SUMMARIES INDEX THE VIDEOS; THE CASE-NOTE TITLES LIE.** Each
Top Opps heading carries a ticker, a date and a `(mm:ss-mm:ss)` range into
its month's dissection video (`lanceb_doc_items.video_id`). Each case note
carries its own date; the file title "SUNDAY SESSION APRIL 2019" heads
Nov-Dec 2019 cases and is never used as a date.

**A PROSE TICKER NEEDS AN ARBITER.** A capitalised token in a card is a
mention only when it is 2+ characters, off the stoplist, and confirmed by
the corpus's own trade subjects, the ETF list or the SEC list
(`src/lancebreitstein/mentions.js`). Single letters and never-traded
delisted names are left out on purpose: missing beats wrong.

```bash
npm run lanceb:catalog        # catalog + parse; rewrites the eight lanceb_* tables whole
npm run lanceb:catalog:dry    # the same, writing nothing
npm run lanceb:test
npm run derived:export        # then commit data/derived/
```

- `src/lancebreitstein/channel.js` - identity, the namespaced ids, the corpus folder
- `src/lancebreitstein/corpusCatalog.js` - the folder walk, the filename date grammar, classification, duplicates
- `src/lancebreitstein/reportCard.js` - the Daily Report Card parser
- `src/lancebreitstein/documentItems.js` - the Top Opps summary and case-notes parser
- `src/lancebreitstein/mentions.js` - the prose ticker rule (stoplist + arbiters)
- `src/lancebreitstein/schema.js` - the eight tables (declared in `data/db/schema_derived.sql`)
- `tools/catalogLancebreitstein.js` - the catalog tool
- `test/lancebreitsteinCatalog.test.js`, `test/lancebreitsteinReportCard.test.js`, `test/lancebreitsteinDocuments.test.js`

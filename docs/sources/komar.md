# Komar (paid membership: videos, documents, a trade log)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/komar-source-plan.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 1546-1900 (6858bf3) -->
### Komar (paid membership: video + documents + a trade log - see 'docs/komar-source-plan.md')

Julian Komar publishes a paid membership, MARKET UPDATE Premium, on
`members.julian-komar.com`. The corpus is **116 MP4** screen recordings
(**65.9 h**, 48.3 GB) and **27 PDFs** (225 pages), in `D:\courses_nosync\julian_komar`
and its `_finished` sub-folder.

It is the **first HYBRID** source: a video source, a document source and a
spreadsheet source in one corpus. Phase 1 (the catalog), Phase 2 (the
document readers) and the trade-log sheet are done; the panel OCR, the
Deepgram transcripts, the signal extraction and the dashboard are not.

**THE FILENAME IS NOT THE DATE.** Two files in the corpus are wrong about
their own date, and in both cases the document's own chrome is right:
`komar_20260408.pdf` is named 2026-04-08 and its title AND its URL say
2025-04-08; `Trades-August-2025.pdf` is named August and its first slide
says "July 2025 Trades". So the catalog reads the document, prefers what the
document says, keeps the filename's date beside it, and marks the rows where
the two disagree (`date_conflict`). A date also carries its PRECISION: a
document that names only its month is not dated to a day.

**THE PDF IS A PRINT OF A WEB PAGE.** The text layer of a session print is
the browser furniture only -- the title, the URL, the page number and the
print timestamp -- and the body prose is vector outlines. Measured on
`komar_20260509.pdf` page 2: 4 text spans against 1,295 `l` and 1,930 `c`
operators. But the furniture is exactly what the catalog needs: it carries
the session date, the report number, the site section (and so the document's
kind) and the **chapter list**.

**THE TREND ARROWS ARE IMAGES, AND NO OCR READS THEM.** The market card's
arrows are coloured discs with a white glyph, and the whole-card OCR comes
back with `"NASDAQ @ @& 2 enim"`. So the direction is read from the DISC'S
COLOUR -- green up, amber flat, red down -- and the disc is found by its
CENTRE, because the arrow glyph cuts it into pieces and a flood fill finds
fragments. **The disc reading has to WIN over the text reading**: the card's
narrative sits in the same OCR line as the index names, and one card reads
"Market still going sideways", which made the text parser report every
index as flat when the discs said up, up and down.

**A WEEKLY SESSION IS NAMED AFTER ITS REPORT NUMBER**, and the number
**IS** chronological: 43 = 19 Nov 2022, 50 = 8 Jan 2023, 70 = 29 May 2023,
211 = 25 Jan 2026, 226 = 9 May 2026 -- seven days a number, and the 2025
series agrees independently through its files' own timestamps (188 → 199
in exact 7-day steps). The ONE name that disagrees is
`January 14 2022 Weekend-Report 51`, whose **year is a typo**: 50 is
8 January 2023 and 51 is the weekend after it. So the number dates the
sessions whose own name carries no date -- **76 of the 116 videos now
carry one** (44 from the number alone), and the source says how each
was dated (`report_number`).
Its three parts are `Market Overview`, `My Portfolio` and `Stocks Analysis`,
or the older `Premium` / `Premium-01` / `Premium-02` naming. Only the
document carries the date, so the video is LINKED to the document by report
number.

**THE TRADE LOG IS A SPREADSHEET SCREENSHOT, AND ITS GRID IS GREY.**
`Trades-August-2025.pdf` page 2 carries a 2048x1715 image of a Google
Sheets table: 18 columns, 32 rows, one per trade. The shared table
reader finds a grid by NEAR-BLACK rules (luma <= 40) and this sheet's
gridlines are **neutral grey** (measured luma 165..248), so it finds
ZERO of them and the whole image reads as one cell. So the source has
its own rule detection, in `src/komar/tradeLogLayout.js`: locate the
grey lines, paint them near-black in a COPY of the pixels, and hand that
copy to the shared reader. The shared module is not touched.

Three things the grey grid does that the black one does not: the header
is a FILL BLOCK (91px of grey) and contributes its two edge rows and no
interior row; the W/L columns are conditionally FILLED, and a fill
starts and ends exactly on the column rules, so both of those
boundaries have to be recovered from the fills' own edges; and the
`Date opened` column is filled too, which breaks its column into
fragments that are merged across gaps of <=40px.

**A CELL IS READ IN LINE ORDER, NOT LEFT-EDGE ORDER.** The sheet wraps
"Breakout short-" / "term" and "Risk" / "Capital", and the second
line's first character sits a pixel to the LEFT of the first line's --
so the left-edge order read "term Breakout short-" and "Capital Risk",
which cost four of the eighteen columns their mapping.

**THE SHEET'S OWN ARITHMETIC CHECKS THE READING.** `W/L % = (avg close
- avg opening) / avg opening * 100`, to the digit the sheet prints
(measured on 30 of the 32 rows). So a row can be checked against itself:
a misread price is flagged in `reading_check`, and a W/L that could not
be read is recovered from the prices (`derived_fields`).

**THE NUMBERS ARE EUROPEAN.** The decimal separator is a comma, the
dates are day-first ("08.07.25" and "29.07.2025" both occur), and a
number that wraps inside its cell comes back space-joined ("17,10 15"
is 17,1015).

**THE TRANSCRIPTS ARE THE CORPUS'S PRIMARY TEXT, AND THE LANGUAGE IS
PER CALL.** The 116 videos are 65.9 hours of spoken commentary and
there are no captions for them (they are local files), so Deepgram is
the only route: `language='en'` is passed **per call** and the row
records the language the request actually used. `language` selects the
ACOUSTIC MODEL -- the wrong model produces almost no transcript, not a
worse one -- and the module's default is `cs` (Sevcik is Czech). The
transcripts are written as the canonical JSON under
`data/video_pipeline/transcripts/komar_<id>.json` (TRACKED: they are the
record), the row in `komar_transcripts` is their INDEX, and a file with
no row is re-registered rather than transcribed again. The audio is
deleted after every request. nova-2 at the standard rate is $0.0077 a
minute, so the corpus is about $30 -- `--dry-run` prints the plan and
the price before a cent is spent.

**THE WEEKEND-REPORT SUMMARY IS A DERIVED ARTIFACT, AND ITS SQUARE IS
A LETTER.** The two Summary PDFs are machine-written summaries OF a
video -- they must be labelled as one and never merged with the primary
record -- but they carry a dated, curated, per-ticker WATCHLIST with the
author's VERDICT on each name, which nothing else in the corpus does.
They are TEXT-NATIVE (no OCR). **The two files are in different
formats**: 16 August prints `VFF (Village Farms) -- commentary. [square]
Needs more consolidation.` and 24 August prints `DFDV: commentary.
[square]`. **The square is a ZapfDingbats filled square that the text
layer renders as the literal letter "I", glued to what follows it** --
so every entry of the 24 August file but the first reads as "ISBET"
where the ticker is SBET, and "IBMNR" where it is BMNR (the corpus's
own trade log carries BMNR). A leading "I" on an entry that is not the
first of its section is the square; the raw form is kept beside the
reading (`raw_subject`). And **the extraction drops the spaces at line
breaks**, so a verdict arrives as "Needs moreconsolidation" and the
stance is matched with the spaces ignored.

**THE SEED LEXICON DOES NOT KNOW THIS CORPUS, AND THE TRANSCRIPTS ARE
A CHART LESSON AS MUCH AS A TRADING CALL.** The corpus names **105**
tickers -- the trade log's 26, the cards' 55 theme leaders and the
Summary's 30 holdings -- and only **32** of them are in the shared seed
lexicon, so the other 73 live in `config/ticker_lexicon_komar.csv`
(with the note saying which artifact names each). And the transcripts
are a lesson: "EMA:797, US:255, EPS:232, IPO:97, ETF:65, MMTS:19" are
words, not holdings. Every stopped token was checked against the SEC's
own registrant list first, because a token that IS a registrant might
be a holding -- "CCG is another sister stock", "NB Bancorp" -- and those
are left alone. "EMI" is the EMA INDICATOR misheard, and "MMTS" is the
author's own score.

**THE PANEL IS THE RIGHT ~15 % OF THE SCREEN, IN EVERY ERA.** The
on-screen table at the right edge of every Komar session: measured on
one frame per era, its left edge is at 0.865 / 0.881 / 0.854 of the
width, its header row at 0.13 of the height, and its **row pitch is
25px at 1080 and 17px at 720 -- 0.023 of the height in both**, so one
crop works at every resolution the corpus holds. The eras differ in
one thing that matters: era A and B print **four** columns
(`Symbol | Last | Chg | Chg%`) and era C prints three, and the header
says **"Symbol", not "Sym"**. A group header is one of the era's OWN
labels ("CLOSED", "DATA CENTER") and deliberately not a shape test: a
row whose prices could not be read leaves a lone symbol, and a shape
rule would drop the position. The webcam circle overlaps the panel's
lower right, so a row behind it is recorded as **occluded**, not
absent.

**THE PANEL READER IS MEASURED NOW, AND IT IS STILL NOT WIRED TO A
WRITER.** `src/komar/panelReader.js` finds the region, the header, the
columns and the rows, and `tools/measureKomarPanel.js` scores it
against a PINNED expectation — `test/fixtures/komar_panel/expectations.json`
holds the rows read off the three frames' own pixels, one frame per
era. The before was **7 of 52 symbols in the right order (13.5 %)**;
it is now **14 / 52 in order and 42 / 52 found**, and the **portfolio
frame (2026) reads 14 of 14 EXACTLY**. The watchlist frames are not
there yet (16/20 and 12/18 found), and one pinned frame is not a
measurement of a reader, so no tool writes the panel tables and the
dashboard's coverage funnel says the panel stage is **unknown**, not
zero.

**WHAT THE MEASUREMENT TAUGHT, and it is the interesting part.**
(a) **The icon must be REMOVED, not cut away.** A cut lands on the
icon's antialiased edge, and one pixel of pale blue is enough for
Tesseract to read a letter out of it: the MU row reads "CMU" when the
cell starts at the last saturated pixel and "MU" when it starts one
pixel later. The icon is painted white in the OCR's own box for it.
(b) **The CHART'S PRICE AXIS was bridging the gap** to the detail
card, so the card was read as rows; only the panel's own columns are
read now. (c) **A GROUP HEADER IS A ROW WITH NO NUMBERS** — the theme
names are the author's own (MEDICAL, DRONES, OIL / GAS / COAL) and are
not an enumerable set, so no list of them can work. (d) **The panel's
trailing dot is read as a final "e"** ("DIAe" → DIA), so it is
stripped. (e) **The icons are taller than the text**, so a cluster of
everything chains two rows into one. And (f) **Tesseract's reading of
the SAME pixels depends on what the shared worker read before it** —
the same region read twice in one process gave "nue" and "MU" for the
same ticker — so the score is REPORTED and not asserted.

**THE WATCHLIST SCREENSHOT IS READ, and it is the source's first
reader that works.** The daily and mid-week updates carry a TradingView
screenshot of the author's own watchlist; `src/komar/watchlistReader.js`
reads **all three of the corpus's — 30 of 30 panes, 30 of 30 tickers,
28 of 30 changes, every sign right** — and `npm run komar:watchlist`
writes them to `komar_watchlist`. It is a WATCHLIST, not a position:
nothing there says he owned the name.

**THE PANE GRID IS THE FINDING.** The screens are 1080 px wide with
**270x150** panes, and **a row that does not fill the width is
CENTRED** — one pane at 405, two at 270 and 540, three at 135, 405 and
675. So the origins are a **half-pane grid**, and a reader that assumed
four columns loses exactly those rows: two of the corpus's three
screenshots have a partial last row. The shapes are pinned by
`test/fixtures/komar_watchlist/expectations.json`, whose four rows were
corrected against the pixels (XNDD is **XNDU**; UAMY's change is
**-8.46 %**, not -0.46 %; AAOI's is **+10.19**, not +10.92; and the
pane that reads "SOM" at 8x is **SQM**, because the Q's tail falls
below the crop).

**WHAT THE READING IS BUILT FROM**, each measured: the sign comes from
the **ink** (the printed minus is one pixel wide, and the background
(35, 38, 47) leans neither green nor red); the change is read at **three
scales and the majority wins**, because the same pixels read `+1.21
(12.17%)` at one and `+1.21 (12.27%)` at another; a ticker **the market
does not know** is read again at a narrower width and the SEC's list
picks (`TER` came back as `TERE`); and the screens are **inverted**
before Tesseract sees them. **The whole-screen reading is not used at
all** — at 2x the 2025-04-08 frame's first change comes back as the
word "he" (the header merged with the chart under it) and at 1x the
tickers come back mangled, so every cell is read on its own.

**THE SHAPE GUARD IS THE PART THAT WOULD BE MISSED.** The market CARD
is 1080 px wide too and carries a "(46.04 -0.19%)" of its own, so a
percentage test alone publishes a phantom `N28` from the 2026-05-05
card; the separator is the **height**, because a screenshot shows whole
panes (306, 451, 604 against the card's 692), and the full-screen
workspaces are out by their width (4353 / 4 = 1088 px to a pane).

**AND TWO NUMBERS ARE STILL WRONG**, both the printed "+" read as a "4"
at two of the three scales: SGML's `+0.49` as `40.49` and GEV's
`+24.97` as `424.97`. The percentage and the sign are right in both, so
the read is sound; only the price move is 10x too large. Anchoring the
crop on the change's own coloured ink was measured against this and
**made it worse** — the thin sign stroke falls below the ink threshold
and the crop starts inside the number (`10.49`, `17.42`, `92`) — so it
is recorded here and not re-attempted.

**THE CARD'S LEADER GROUPS ARE READ BY COLUMN, NOT BY THE ORDER THE
OCR READS THEM.** Tesseract reads a multi-column card LINE BY LINE
across the width, so the 2026-05-09 card's three "Leaders:" runs
arrive interleaved ("Leaders: SNDK, MU, | Leaders: CIFR, HUT, |
Leaders: FROG," and then the three tails), and the text parser mixed
the columns — "Semis" got the "Data centers" leaders and "Software"
got the tail of both of its neighbours. **The leaders were right; their
GROUPING was wrong.** So the "Leaders:" word is now the ANCHOR of a
column and every leader word belongs to the last anchor at or before
it, and the theme names are matched to the groups by position (the
title is centred in its box, so it is the NEAREST one — a different
rule from the leaders', which are left-aligned).

**AND THE 2025 CARD'S DOTTED BORDERS ARE THE ACCENT INK TOO.** Its
four theme boxes are drawn with a dotted border in the same colour as
the titles, so the accent search found 32 boxes for four titles and
the names came out as "welwg," and "{i Datacenter || Chips". **The
discriminator is the ROWS, not the density**: a title has ink on every
row (it is glyphs) and a dotted border has empty rows between its
dots — and the density does not separate them (the 2025 titles are
thin strokes in a wide box, an ink ratio of 0.035, while a one-pixel
fragment of a dotted border has a ratio of 1.0). Where the accent ink
cannot be trusted, the names are read from the OCR's own words: the
title is the topmost word-looking token in the column, above the
"Leaders:" label.

**AND THE LEADERS ARE THE CORPUS'S OWN HOLDINGS**, so the lexicon is
the arbiter: "L" and "AL" — the 2025 card's dotted borders read as
letters — are the ONLY two of the corpus's 57 card leaders that the
lexicon does not know.

**AND THE REPORT NUMBER DATES THE WEEK, NOT THE DAY.** The files'
own timestamps are the DOWNLOAD dates and not the publication ones
(every report up to 169 was copied on 21 August 2025 and the 2026
series in one go on 10 May 2026), and the publication day moves inside
the weekend (the chrome-dated 211 and 215 are four reports and 27
calendar days apart). So a report-number date carries the WEEK's
precision, and `session_date_precision` says so — the dates are
unchanged, so nothing that scores a price moved.

**THE CALLS DO NOT BEAT THE INDEX.** Every setup from a
SESSION can be scored — 153 of them, once the report number dated the
sessions. The 60 that come from the lessons and the webinars are left
out on purpose: evergreen teaching content is not a call with a
window. The 153 hit **59.2 % at one week**, against **SPY at 69.7 %**
over the same window — an edge of **-10.5 pp** — and the verdict is
`possible_negative_edge`. That is the same honest result the other
sources give. The source's real signal is the TRADE LOG: what he
actually did, with the prices and the outcomes.

**THE PROVIDER SPLITS A TICKER ACROSS A BOUNDARY, AND IT IS NOT THE
ENDPOINTING.** "I bought into DF," | "DV. I see a lot of positive
momentum" — the holding was invisible to the extractor, because
neither half is a ticker. Measured, with the provider's own WORD LIST
kept (20 videos re-transcribed, $1.94): the provider carries "df" and
"dv" as **two words**, so this is its **TOKENISATION**, and its
endpointing cut no word in 2,863 boundaries — which is why a join in
the shared segmenter could never have repaired it. The corpus was then
checked boundary by boundary against its own lexicon: over 50,884
boundaries, **3 candidates and 1 real** (the others are the phrase "go
go" and a sentence boundary after "QS"). The fix is
`src/komar/transcriptRepair.js` — the source's OWN module, because
the join needs the corpus's tickers to decide: the joined form has to
BE a ticker the corpus knows, and neither half may be one. Measured:
**212 → 213 setups, nothing lost, nothing invented.** The shared
normaliser is untouched and the stored transcript is untouched.

**THE PROVIDER'S TERMS PARAMETER IS MEASURED AND REJECTED.** Deepgram
can be told the terms to expect (`keywords` on nova-2, `keyterm` on
nova-3 — its own error says which), and it works: with the corpus's
tickers sent, the provider wrote "dfdv" as one word. It is rejected
because **a terms list made of TICKERS is a hallucination machine** —
tickers ARE ordinary words. Measured on the same video: "I got stopped
**out**" came back as "I got stopped **OUST**", "right now **in** the"
as "right now **INVZ** the", "this explosive **verb**" as "this
explosive **VERB**", "a new source of **into**" as "a new source of
**INTA**". Every one of those is a ticker the corpus really trades,
so the error is invisible — and a wrong holding is worse than a
missing one. The mechanism is in the shared client
(`requestKeyterms()`), additive and OFF by default, so a source that
wants it can have it.

- `src/komar/channel.js` - the source's identity, the namespaced ids, and the slug rule
- `src/komar/corpusCatalog.js` - the folder walk and the filename grammar
- `src/komar/documentLayout.js` - what a PDF IS, and what its own chrome says
- `src/komar/cardLayout.js` - the market card's vocabulary and its colour windows
- `src/komar/cardDiscs.js` - the trend arrows, read from pixels
- `src/komar/cardThemes.js` - the theme names, read from the card's accent ink
- `src/komar/documentExtract.js` - the PDF readers
- `src/komar/summaryLayout.js` - the Weekend-Report Summary: its sections, its entries and its verdicts
- `src/komar/lexicon.js` - the corpus's own tickers, and the capitalised tokens that are the lesson rather than a holding
- `src/komar/panelLayout.js` - the panel's eras, its region, its row pitch and its occlusion
- `src/komar/panelReader.js` - the panel reader: region/header/rows/cells; production-trusted on the measurement set (extractKomarPanel -> komar_panel_positions)
- `src/komar/watchlistReader.js` - the daily updates' watchlist screenshot: the pane grid, the header crops, the sign from the ink (measured: 30/30 panes, 30/30 tickers, 28/30 changes)
- `src/komar/transcriptRepair.js` - the ticker the provider split across a boundary, rejoined by the corpus's own lexicon
- `src/komar/tradeLogLayout.js` - the trade-log sheet's geometry, its 18 columns and its values
- `src/komar/schema.js` - the tables, and the columns an existing database has to grow
- `tools/catalogKomar.js` - inventories both folders, reads the documents, probes the videos
- `tools/extractKomarDocuments.js` - the market cards, the theme leaders and the deck notes
- `tools/extractKomarTradeLog.js` - the trade-log sheet: 32 trades over 26 tickers
- `tools/extractKomarWatchlist.js` - the watchlist screenshots out of the daily updates (3 screenshots, 30 panes)
- `tools/fetchKomarTranscripts.js` - the corpus's primary text: 65.9 hours of Deepgram, priced before it is bought
- `tools/extractKomarSignals.js` - the setups: the transcripts read with the shared engine and the corpus's own lexicon
- `tools/analyzeKomarOutcomes.js` - the setups scored against the prices, against SPY, and the dashboard
- `tools/analyzeKomarConversion.js` - the conversion: the deck's census, his own star rating against his own outcomes, and his trades against the index
- `tools/measureKomarPanel.js` - the panel reader, scored against the pinned expectation (`node tools/measureKomarPanel.js`)
- `data/komar_manifest.json` - the catalog's committed record of what was read

```bash
npm run komar:catalog
npm run komar:catalog:dry
npm run komar:documents
npm run komar:tradelog
npm run komar:watchlist
npm run komar:watchlist:dry
npm run komar:transcripts
npm run komar:transcripts:dry
npm run komar:signals
npm run komar:signals:dry
npm run komar:outcomes
npm run komar:outcomes:dry
```

The videos are checksummed by SIZE and MTIME, not by md5: 48 GB read on every
catalog run is not affordable, and the media is never committed anyway.

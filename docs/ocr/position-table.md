# The position_table reader (the TradingView positions table)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `src/video/positionTableScan.js`, `docs/qmg-positions-layout-findings.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 7446-7626 (6858bf3) -->
## Positions-TABLE reader (`position_table` profile)

The Qullamaggie position list is a **TradingView GUI table**, not a chart overlay. Two
layouts exist and the legacy crop reader only ever saw the first:

| layout | ticker column (of 1920) | y range |
|---|---|---|
| 2022-era floating panel, bottom-right | x 1795–1820 | lower third |
| 2023-era right sidebar | x 1606–1648 or 1697–1739 | y 617–937 |

`src/video/positionTableScan.js` reads it. Two phases per frame:

1. **Wide title probe** — the ticker column plus 60 px to the left, first 8 ladder
   rows — to work out *which* table is the positions table.
2. **Narrow ticker-column read** at three strip variants; each variant's reading of a
   cell is one hypothesis, decoded against the lexicon (`decodeCell`).

### The rules that matter

- **Source resolution is mandatory.** The table's ticker glyphs are ~6.8 *source* px
  tall. A 1280-wide OCR frame renders them ~4.5 px and the panel reads as
  `US / D / WCU / W / KOCO` instead of `UPST / DVN / NRGU / MOS / TQQQ`. Frames below
  1600 px wide are refused (`MIN_SOURCE_WIDTH_PX`).
- **The frame budget is uniform, so the best frame is swapped in.**
  `selectFramesForOcr` reserves a uniform sample across the timeline, and its stride
  heuristic makes that reserve the WHOLE budget for a long video — which starves the
  only branch that consults `--prefilter-threshold`. So in table mode the best-scoring
  prefilter frame replaces the uniform frame **nearest** it (not the last one: the
  nearest is the one the capture dedup would drop anyway). The swap does not happen in
  batch mode, where the selected rows are replaced wholesale, and the best frame has
  to pass the threshold — otherwise `--prefilter-threshold` would do nothing at all.
- **The title discriminator is the literal substring `"POS"`.** "A - Positions" is
  truncated by the panel width to `APOSI` / `APOSIS` / `AUPOSS` / `POSOS` — all contain
  `POS`. Every measured near-miss of `POS` at edit distance 1 was a **false positive**
  (`RPISLVE`, `RPISLU`, `ROSIM`). There is no digit folding: `interpretColumnStrip`
  strips every non-`A-Z` character before the title check, so a digit-obscured title
  can never reach the title rule. When the title does **not** overlap the ticker
  column the tie-break is that the positions table is the **bottom-most** table in
  the region — that is the `bottom_most` discriminator, not a title match.
- **A table is published when it was identified and it decoded something.**
  `publishTableHoldings` publishes only a reading that is `found` **and** `verified` **and**
  produced tickers; anything else falls back to the legacy crop reader. `title` is a positive
  identification. `bottom_most` is only a **positional tie-break** — the lowest table in the
  right-hand region — and is granted `verified` with no title evidence
  (`src/video/positionTableScan.js:465`); it does require at least two table-shaped candidates
  and picks the bottom-most of them. So a `bottom_most` publication is a prior, not an
  identification, and it can carry false positives: at the pre-fix `a15f66a` the 20220606 c1
  frame (`93514908`) had only **two** candidates — a 4-row chart-area column at y 100–161 and a
  3-row one at y 376–436 — and `bottom_most` took the lower of the two, publishing one junk cell
  that happened to hit the two-letter lexicon ticker `SE` — 0/8, 1 FP. `sole_candidate`
  requires a positively-identified watchlist vetoed **and** the survivor below it; a lone
  untitled table with nothing vetoed is *located* but not published, while a lone table
  **below** a vetoed watchlist **is** published.
- **Table-likeness** needs ≥2 ticker-shaped rows (`tickerishRows >= 2`). A `Sym`
  header alone is not enough. "Ticker-shaped" is loose — a **one-character** row counts
  (`src/video/positionTableScan.js:330-335`, which rejects only `letters.length > 5`) — so a
  column of 1–2 letter junk can qualify as a table.
- **A read that is a lexicon ticker is never the header.** `Sym` is within two edits
  of 17 real tickers (TSM, XOM, ARM, CRM, SOL, STX, VRM, NEM, SWN, SLB, SLV, SLY,
  TEM, TSEM, SGMO, SSO, SPYM), and the 2023-era table has no header row at all — so
  the header window reaches the first data rows and a holding can be eaten as the
  header and silently dropped.
- **A lone survivor has to be BELOW the vetoed watchlist.** The watchlist is docked
  above the positions table, so "whatever is left" only means the positions table
  when the frame agrees.
- **The clusterer is bypassed per FRAME, not per profile.** Each capture carries a
  `ticker_source`; a frame the table reader could not identify falls back to the
  legacy crop reader and still needs the clusterer's repair.
- **The glyph-merge rule must be ASYMMETRIC.** `extractWords`
  (`src/video/positionColumn.js`) chains row runs into glyphs. The chaining test is
  `overlap / shorter > 0.4` **plus** `overlap / longer >= MIN_MERGE_SUPPORT` (3 %).
  The second test is not optional: `shorter` alone is symmetric, so a 1 px panel
  border wholly inside a 51 px header rule merges with it — the fused glyph spanned
  the whole 2023 sidebar (y 687–884) and `extractWords`'s consume step then deleted
  the ticker of every row in between. The floor sits in a narrow window: below the
  1-in-20 ratio a letter's stem has inside a 20 px bar (0.05, must keep merging) and
  above the 1-in-51 ratio the border has under the rule (0.02, must not).
  `test/positionColumnMerge.test.js` pins both sides.
- **The seed lexicon used to contain OCR VARIANTS, and they published verbatim.**
  Eleven rows of `config/ticker_lexicon_seed.csv` were not tickers but the *shape* a
  ticker takes when it is misread: `AROQ`, `ARCQ`, `OBTS`, `GSII`, `IOI`, `PLIR`,
  `NUGI`, `JNUG`, `~09r3`, `GSlT`, `MNOY`. An exact lexicon hit short-circuits the
  decoder at cost 0, so `PLIR` published as `PLIR` at 0.000 and never competed with
  `PLTR` (whose repair would cost 0.375 — `I>T` at count 3 of a model max of 4).
  That is where 4 of the 7 measured false positives came from. (`~09r3` was the
  exception: it could publish nothing, because the decoder strips every non-A-Z
  character out of the read before the lookup
  (`src/normalize/tickerDecode.js:157`), so the read arrived as `R` and never matched
  the key. `GSlT` published uppercased, as `GSLT`.)
  **All eleven rows were deleted on 2026-10-29.** The measured effect, via the
  no-OCR replay (`node tools/evalParserReplay.js`) on its default roots:
  recall **58.4 % → 59.6 %** (52/89 → 53/89) and precision
  **91.2 % → 93.0 %** (52/57 → 53/57) — the `OBTS` false positive in 20230523
  is gone and one more real ticker is found. On the wider corpus
  (`node tools/evalParserReplay.js data/video_ocr_probe data/video_scan_test/_rerun`)
  the effect is larger: recall **60.0 % → 62.9 %** (102/170 → 107/170) and
  precision **76.7 % → 80.5 %** (102/133 → 107/133). *(These numbers were
  re-measured on 2026-10-29 after the replay tool's own defects were fixed —
  see § 'The replay tool is a surviving sample'. The figures quoted before
  that — recall 56.3 % (71/126), precision 92.2 % → 93.4 % (71/77) — came
  from the biased instrument and are withdrawn.)* The misreads now decode to
  the real ticker: `PLIR` → `PLTR`, `NUGI` → `NRGU`, `MNOY` → `MNDY`,
  `GSLT` → `GSIT`. `test/lexiconVariants.test.js` pins the outcome.
  - The **`JNUG` in the seed list at line 201 is a real ticker** (a seeded Qullamaggie
    chart ETF, junior gold miners 2×) and was **kept**. The deleted `JNUG` at line 245
    was a redundant duplicate of it.
  - Two of the misreads are recorded as **alias rows** in
    `config/ticker_ocr_confusions.csv` instead (`MNOY→MNDY`, `GSLT→GSIT`), which is
    where a chart-stream misread belongs: that file applies to in-column tokens only,
    and only when the column gate is active.
  - The **`O,D` row added to `config/ticker_char_confusion.csv`** is strictly
    additive: over the 3,549 O-containing single-substitution reads in the corpus it
    changes **0** existing decodes, loses **0**, and gains **38** correct repairs
    (`MNOY→MNDY@0.625`, `AMO→AMD@0.625`). `test/lexiconVariants.test.js` pins
    gained=38, changed=0, lost=0.
- **13 tickers were on TWO seed rows, and the duplicate gave them DOUBLE
  correction support** (fixed 2026-10-30). The seed lexicon is a **set** of
  tickers, and a ticker may be seeded for more than one reason — `SPCX` was
  both a "seeded recurring ETF" and a "seeded Discord recurring". The file
  recorded the two reasons on two rows, and `loadSeedLexiconSync` de-duplicated
  the set it returned — so the defect was invisible there. `loadTickerRepairConfig`
  did **not** de-duplicate, and the legacy repair scores every seed **entry**
  (`addScore(seedTokenScores, ..., 20)`), so a ticker listed twice scored 40.
  `findBestCorrection` multiplies the score by 10 while an edit costs 25, so the
  doubled score outweighed the edit distance outright: **71 correction targets
  flipped** on the duplicate rows alone. `TEM` corrected to `TEAM` instead of to
  itself; `IBIS` to `NBIS` instead of `IBIT`; `MRA` to `MRNA` instead of `URA`.

  Fixed at both ends: the 13 duplicate rows were merged into one row per ticker
  (both notes kept, joined with a semicolon), and `loadTickerRepairConfig` now
  de-duplicates like the scanner does — so the two consumers cannot drift apart
  again. The committed `data/portfolio_snapshots.csv` holdings are **unchanged**
  (re-running the repair over its own rows: 0 holdings moved), and the chart-stream
  replay numbers are unchanged (the seed was already de-duplicated there).

  Pinned by `test/lexiconVariants.test.js` ("no ticker appears on two seed rows",
  "every consumer of the seed sees the same set of tickers", "no seed ticker
  carries more than one reference score").
- **A frame's identity is its FILE, not its label.** Four **source-width** files are named
  `qmg_20230609.png` in four run directories and hold three distinct images (the tree also
  holds two 640×360 prefilter renders under that name), so two
  measurements labelled "20230609 c0" can disagree without either being wrong. Always
  name the run directory, the file and its md5. `tools/buildPositionCorpus.js` used to
  pick the canonical frame by the first three path segments of the run directory, which
  every run under `data/video_scan_test/_rerun/` shares — the winner was decided by
  directory-walk order, i.e. by accident. It now uses the whole run path with the
  directory's mtime as the "later run" signal.

### Running it

```bash
node tools/scanVideoWithOcr.js \
  --video data/video_pipeline/downloads_1080p/<file>.mp4 --date 20220222 \
  --prefilter-profile position_table --output-kind snapshot \
  --basename qmg
```

`--prefilter-profile position_table` REQUIRES `--output-kind snapshot` — the combination is
refused otherwise — and forces the source-resolution OCR frame and EasyOCR. There is no
`--native-ocr-frame` flag: the source frame is implied by the profile. It costs two
EasyOCR batches per frame; the per-image timeout is derived from
`--table-frame-budget-ms` (default 900000) rather than fixed, so the cost scales with
the number of candidates rather than multiplying it.

**Wall clock**: on an idle machine a frame costs **162–257 s** — the right order of
magnitude, not a floor; EasyOCR swings by 2× on the same file between runs. The
profile's 3 prefilter frames make a video **8–13 minutes**. That does not fit the
300 s per-video kill timer in § 'Scan orchestration safety', so a table-mode run needs
a timer of its own or fewer frames.

### Diagnostics

`position_table` in the probe log: `discriminator` (`title` / `bottom_most` /
`sole_candidate`), `title_text`, `header_text`, `rows`, `column`, `variants`,
`candidate_scores`, `decoded`, and `verified` (whether the table was **positively
identified** — publication also needs a non-empty decode, see `publishTableHoldings`).

Full derivation and measurements: `docs/qmg-positions-layout-findings.md`.

---

<!-- moved verbatim from CLAUDE.md lines 9004-9078 (6858bf3) -->
## The `position_table` sweep -- MEASURED over eight videos (2026-11-27)

**THE POSITION LIST HAS TWO LAYOUTS** in the Qullamaggie corpus: the
chart-stream overlay (the `chart_stream` profile) and the TradingView
TABLE (the `position_table` profile). The table reader needs the source
frame at NATIVE resolution -- the table's ticker glyphs are ~6.8 source
px tall, and at 1280 they are ~4.5 px and the panel reads as "US / D /
WCU / W / KOCO" instead of "UPST / DVN / NRGU / MOS / TQQQ" -- and each
frame costs TWO EasyOCR batches.

**THE TOOL.** `npm run qmg:table:sweep -- --dates <list>` drives it,
because `tools/runQmgOcrBatch.js` cannot: its flags come from the
production chart-stream profile, and the table profile REFUSES
`--ocr-frame-width` and any `--output-kind` other than `snapshot`,
because in table mode they can only produce a silently wrong result.
The sweep follows the rules the profile's cost demands -- ONE video
first, a chunk and not a sweep, low CPU always, and a timeout that
kills the PROCESS TREE, because a scan tool's ffmpeg and EasyOCR
grandchildren do not die with their parent on Windows and the orphans
stall the next video's I/O.

**THE CHUNK IS DONE, and the table reader is real.** Eight videos --
20220218, 20220222, 20220323, 20220606, 20220607, 20221104, 20230608 and
20230609 -- read with the `position_table` profile:

| | |
|---|---|
| the ground truth | 75 holdings over the eight dates |
| the reading | **70 hits (93.3 % recall), 3 false positives (95.9 % precision)** |
| the wall clock | **557-965 s a video** (9.3-16 min) |

**THREE DATES ARE EXACT** -- 20220222 (7/7), 20220323 (11/11) and
20221104 (1/1) -- and 20230608 is 13/13 with 0 false positives.

**THE TWO REMAINING LIMITS ARE THE DOCUMENTED ONES.** 20220218's extra
name is UVXY, which the ground-truth audit already records as "a wrong
cell read as a real ticker". And 20220606 and 20220607 publish NFU
where the screenshot shows NFLX -- the date-scoped NFU rescue, which
the chart-stream path has and the table path does not.

**AND ONE NEW DEFECT, FOUND AND FIXED: A PRIOR MUST NOT JOIN AN
IDENTIFICATION.** 20230609 had one capture that read the real table
(title "POSIIC") and one that published a 29-row `bottom_most` PRIOR --
and the reader's own documentation says `bottom_most` "is only a
positional tie-break, not an identification". Merging the two gave
**11/13 with NINE false positives**; publishing the identified capture
alone gives **the SAME 11/13 with NONE**. The merge now prefers the
identified capture, and the rule is bounded: it fires only when a
capture actually identified a table by title, so the chart-stream path
is unchanged.

**AND IT IS CONFIRMED BY A REAL SCAN, NOT ONLY BY RE-APPLYING THE RULE
TO THE RECORDED LOGS.** 20230609 was re-scanned with the fix:

| | read | hits | false positives |
|---|---|---|---|
| before the fix | 20 | 11 | 9 (AMD, DDOG, DKNG, MDB, NVDA, SHOP, SMCI, UBER, ZS) |
| **after the fix** | **11** | **11** | **none** |

Recall is unchanged at 11/13 -- AI and PLTR are not in the table this
reader found -- and the precision goes from 11/20 to **11/11**.

**AND THE FIX LIFTS THE SWEEP'S PRECISION FROM 82.6 % TO 95.9 %** with
no recall lost, because it changes exactly ONE log of the eight: the
other seven have no title-identified table beside a prior, so they are
untouched. The three false positives that remain are the documented
ones -- UVXY on 20220218 and NFU on 20220606 and 20220607.

**AND THE HONEST CAVEAT, WHICH IS THE POINT OF MEASURING IT.** The
chart-stream reader ALREADY reads most of these dates exactly --
20230609 reads 13/13, 20220607 reads 9/9, 20220323 reads 11/11. **So
the table reader's marginal value is NOT on these dates**; it is on the
dates where the chart-stream reader fails, and the sweep's value is
knowing WHICH those are rather than re-reading everything.

<!-- moved verbatim from CLAUDE.md lines 9305-9353 (6858bf3) -->
### The `position_table` SWEEP'S HYPOTHESIS IS REFUTED (2026-11-28)

**THE SWEEP ASKED "does the table reader help where the chart-stream
reader fails?", and the answer is NO.** Fifteen dates were swept -- the
eight of the first chunk and the seven of the second (20220421 hit the
40-minute timeout) -- and the table reader is **worse in BOTH recall and
precision** on every one of them.

**THE MEASUREMENT** (`node tools/compareReaders.js --swept`, the two
readers separated by their run tag and by their captures'
`ticker_source`):

| | hits | recall | false positives | precision |
|---|---|---|---|---|
| **the chart-stream reader** | **116/126** | **92.1 %** | **5** | **95.9 %** |
| the table reader | 108/126 | 85.7 % | 16 | 87.1 % |

**AND ON THE DATES THE SWEEP WAS AIMED AT -- the chart-stream reader's
weakest -- the table reader is EQUAL OR WORSE ON EVERY ONE:**

| date | the truth | the chart-stream reader | the table reader |
|---|---|---|---|
| 20220126 | 2 | 1/2 | **0/2** |
| 20220131 | 1 | 0/1, 1 FP | **0/1, 11 FP** |
| 20220228 | 6 | 6/6 | 6/6 |
| 20220405 | 16 | **13/16** | 12/16 |
| 20220406 | 8 | **7/8** | 6/8 |
| 20221117 | 6 | **5/6** | 4/6 |
| 20231215 | 12 | **11/12** | 10/12 |

**THE TABLE READER'S PRECISION ADVANTAGE IS ON TWO DATES ONLY**
(20220222 and 20230608, both zero false positives against the
chart-stream reader's one), **and it costs ELEVEN false positives on
20220131.**

**AND TWO OF ITS SIXTEEN FALSE POSITIVES ARE ALREADY FIXED**: the
`NFU` on 20220606 and 20220607 is the date-scoped layout alias, and
the table reader applies it now (the sweep's logs predate that fix).
So the shipped reader's number is **14**, and still worse than the
chart-stream reader's 5.

**SO THE REMAINING 48-DATE SWEEP IS NOT WORTH 10-16 HOURS OF EASYOCR.**
The hypothesis is refuted on fifteen dates, the reader costs two EasyOCR
passes a frame, and the thing it was built for -- the 2023-era
right-sidebar layout -- is already read by the chart-stream reader's
era-conditional crop. **The time is better spent on the chart-stream
reader**, and the remaining open item is the one the sweep FOUND:
the `bottom_most` prior publishing a WATCHLIST.

<!-- moved verbatim from CLAUDE.md lines 9407-9430 (6858bf3) -->
### The `bottom_most` prior can publish a WATCHLIST (measured 2026-11-28)

**THE `position_table` SWEEP FOUND IT, on the worst date in the
corpus.** 20220131 -- where the chart-stream reader reads 0 of 1 -- the
table reader found a nineteen-row table and published ten names from it:
AAPL, AVGO, ENPH, HOOD, NFLX, PINS, PLUG, SPOT, SYM and TER. **None
of them is a holding**: the table it found is his WATCHLIST, and the
video showed one holding.

**SO IT IS THE DOCUMENTED FAILURE MODE, MEASURED.** The `bottom_most`
discriminator is "only a positional tie-break, not an identification",
and the `title` discriminator is what identifies a table properly. Where
NO capture can read a title, the prior is the only reading -- and it
can be a watchlist.

**AND THE HEADER'S OWN WORD LEAKED IN**: "SYM" is the table's column
heading and it was decoded as a holding.

**THE FIX IS A MEASUREMENT AND NOT YET A RULE**: a table with no
readable title AND no "TICKER"/"POSITIONS" heading is not published at
all. That would cost the 2022-era floating-panel dates, where the table
IS the positions table and its heading is the only thing that says so --
so the rule has to be measured on those dates before it ships.

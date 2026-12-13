# Chart-stream OCR: production scans and the batch stdout deadlock

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/ocr/chart-stream-aliases.md`, `docs/ocr/qmg-ground-truth.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 1965-2182 (6858bf3) -->
## The 2026-11-05 production rescan

Every ground-truth date that still had only an October reading was rescanned
with the current parser, the era crop, and `--timeout-minutes 90`. Several
2022-era videos exceed the batch runner's 40-minute default at the full
12-frame budget; a smaller budget reads worse, so the timeout is a flag and
the default is unchanged.

Scored only on logs that used the shipped era crop:

| era | dates | hit / ground truth | recall | false positives |
|---|---|---|---|---|
| floating panel (2022) | 30 | 239/254 | 94.1% | 24 |
| right sidebar (2023) | 10 | 104/106 | 98.1% | 1 |
| **total** | **40** | **343/360** | **95.3%** | **25** |

The dates that moved the 2022 number were the ones whose only reading was an
October log on the old crop: `20220517` 0/8 to 8/8, `20220331` 2/9 to 9/9,
`20220614` 0/3 to 3/3.

**The remaining errors are capture-level, not merge-level.** The attestation
gate already drops a consensus ticker no selected capture touched. On all 17
dates that are not exact, every false positive is in a capture's own
`position_list`. They are real seed tickers read off the wrong cell or off
chart ink: `ERX`, `GUSH`, `LI`, `LMT`, `DNA`, `NFU` recur. `NFLX` and `TNA`
are missed together on `20220606`, `20220607` and `20220608`.

**The campaign finished at 96.7 % on what production published, against the
extended ground truth.** Every ground-truth date has been rescanned with the
current parser. The logs' own merged lists — the artifact the portfolio
report reads — score **359/371 (96.8 %) with 9 false positives** over 40
dates. Before the five missing moments were added to the union, the same
logs scored 347/360 (96.4 %) with 21 false positives: more than half of
those "false positives" were the holdings the union did not yet carry.

| level | hit / ground truth | recall | false positives |
| --- | --- | --- | --- |
| the logs' own merged list (what production published) | 359/371 | **96.8 %** | 9 |
| the current parser rebuilt over the same captures | 344/371 | 92.7 % | 4 |

The two levels differ because production clusters **every** OCR'd candidate
frame while a rebuild has only the selected captures. Both are reported by
`test/manual/qmgCurrentParserScore.test.js`, and the difference is the same
one docs/ocr/clusterer.md records in § *The log does NOT carry the clusterer's input*.

**Six more alias rows, all pixel-verified, and the alias tables are worth
+7 hits and −8 false positives.** Measured over the 40-date corpus with the
same parser on both sides, after the union extension:

| | hit / gt | recall | false positives |
| --- | --- | --- | --- |
| without the alias tables | 337/371 | 90.8 % | 12 |
| **with them** | **344/371** | **92.7 %** | **4** |

| garbled | canonical | the misread | dates |
|---|---|---|---|
| `INA` | `TNA` | T rendered as I | 20220606/07/08, 20230126 |
| `TQ` | `TQQQ` | the three-glyph cell read as two | 20220608 |
| `UNA` | `TNA` | T rendered as U | 20220608 |
| `NF` | `NFLX` | the cell read as two glyphs | 20220607 |

**`NFU` and `NF` are date-scoped, not shared.** `NFU` is a real seed ticker,
so a shared row would rewrite a genuine holding — the alias table's own
invariant forbids it. But the pixel-verified floating-panel captures on
`20220606`–`20220608` all show `NFLX` in the cell EasyOCR reads as `NFU`, and
`NF` is one edit from `NFU`, so the distance-1 repair would otherwise publish
`NFU` — a real ticker, and the wrong holding. So the rescue lives in its own
table, `config/ticker_ocr_confusions_floating_panel_nfu.csv`, and applies
**only to those three upload dates**, selected by
`layoutAliasEraForDate()` returning `floating_panel_nfu_20220606_08`.

**A false positive is not always a false positive: the ground truth is pinned
to October's frames.** The rescan captured *different moments* than the
October run the ground truth is pinned to. `20220607` was captured at
ts 0 / 296 / 2368 s in November and at ts 672 / 2744 / 2660 s in October, and
the positions panel changed between them. Where the two runs disagree, a
"false positive" can be a real holding the ground truth never saw. The panel
footer is what settles it: the November `20220607` frame counts **9** items
and the ground truth's frame counts **7**, and the pixels show both lists —
`WEAT` and `TQQQ` are the two rows the ground truth does not carry. Measured
over the twelve ground-truth dates whose newest log carries a footer count,
**six have a different row count than the ground truth's frame**:
`20220330` +2, `20220412` +1, `20220418` −1, `20220606` −1,
`20220607` +2, `20220608` −1. So the false-positive count is an upper
bound on wrong holdings, not a precision measurement, and it is not evidence
of a defect until the two runs capture the same frame.

**The dates that are still not exact, and why.** Fourteen dates remain, and
the errors are now almost entirely *capture-level* — a frame that read a real
ticker off the wrong cell, or a holding the OCR never produced often enough:

| class | dates | what it is |
| --- | --- | --- |
| a holding read in too few frames | `20230522`, `20230518` (`LI`); `20230608` (`TQQQ`); `20220405` (`CWEB`, `KWEB`, `X`) | the collapsed-glyph cases the one-glyph rule and the alias table cover only in the layout where the misread was recorded |
| a wrong cell read as a real ticker | `20220330` (`ERX`), `20220412`/`20220413` (`GUSH`), `20231215` (`AI`), `20220218` (`UVXY`) | chart ink that happens to be a seed ticker |
| the list changed inside the session | `20220418`, `20220429`, `20220406`, `20220427`, `20220428`, `20220331`, `20221117` (`FREY`), `20220606` (`BOIL`, `SIGA`), `20220607` (`TQQQ`) | the union denominator counts a moment the capture did not show |

**`20220606`'s two misses are the union's, not the parser's.** The panel at
the captured moment holds nine rows and the reading has nine — `BOIL` and
`SIGA` are real holdings at *other* moments of that video, which the union
denominator counts but that frame never showed. `20220607`'s `TQQQ` is the
same shape: the panel shows it, the captured frame did not.

The panel count remains a diagnostic for all of these — never a licence to
guess, because a count misread low would truncate a correct reading.

**The panel footer is now readable, and it is reported, never acted on.**
The footer sits below the crop, so `panel_count` was null in every production
log. A dedicated strip, read by Tesseract (EasyOCR collapses "3 of 9" into
"30" on the same pixels), scanned in five tight bands, reports a count only
when two bands agree. Measured on 40 fixture dates: 31/40 correct, zero wrong.
`20230126` read 2 for an eight-row panel in one band and was rejected.
`tools/measurePanelFooter.js` is the instrument. The scan tool writes
`panel_row_count` on the selected capture.

**THE FOOTER IS THE ONLY INDEPENDENT CHECK THERE IS, and it settles what the
union score cannot.** The ground truth's denominator is the UNION over a
date's captures, and the list CHANGES inside the session — so the union score
cannot say whether a reading is right, only whether it matches every moment
ever seen. The panel's own count can: it says how many rows are on screen
RIGHT NOW.

**THE PER-FRAME CHECK IS NOW VALIDATED IN PRODUCTION.** The 2026-11-06
rescan of the three June dates is the first run that carries the date-scoped
`NFU`/`NF` alias table, and every one of its first captures agrees with the
panel's own count:

| date | panel | the first capture's reading | agrees |
| --- | --- | --- | --- |
| `20220606` | 9 | ALB, CBIO, COIN, GOVX, LABU, NFLX, TNA, UCO, VLO | yes |
| `20220607` | 9 | ALB, BOIL, LTHM, NFLX, TNA, TQQQ, UCO, VLO, WEAT | yes |
| `20220608` | 11 | AERC, ALB, BOIL, COIN, LTHM, NFLX, RBLX, SIGA, TNA, UCO, VLO | yes |

`NFU` appears in NONE of them — the date-scoped rescue replaced it with
`NFLX`, and `NFU` is a real seed ticker that must not be rewritten on any
other date. The published lists for those dates went from **6/11, 6/9 and
9/12 with three false positives each** to **8/11, 8/9 and 11/12 with none**.

**`20230523`'s collapsed `LI` is recovered too.** The sidebar alias table
turns the collapsed `U` cell into `LI`, and the 2026-11-06 rescan publishes
the ground truth's **eleven** tickers exactly — `AI, APLD, CVNA, DNA, FTCH,
IMGN, LI, MNDY, PLTR, QBTS, SOUN` — with no false positive, where the
earlier scan scored 10/11. The panel's own count says eleven, and the
reading has eleven.

**A SCAN IS NOT SLOW BECAUSE OF THE SCAN.** The 2026-11-06 batch took
**2834 s** on `20220606`; the identical scan had taken **642 s** hours
earlier on the same machine, with the same flags. The difference was that
another agent's Sevcik transcript backfill was running at the same time
(`data/video_pipeline/transcripts/` gaining a file every 1-2 minutes), and
the two competed for cores. So a 4.4x slowdown in a scan is a signal to
LOOK AT THE MACHINE, not to shorten the scan's budget. **Do not react to a
slow scan by reducing `--max-frames`** — that reads worse (the 2026-11-05
reduced-budget retry of `20220405` scored 8/11 against the full budget's
9/11, and its five false positives were the chart ink a smaller sample
admitted).

**The union score's disagreements are mostly NOT errors — they are exact
readings of a moment the union does not cover.** Measured on the 2026-11-05
rescan, **10 of the 12 first captures whose footer was read agree with it
exactly**, and the five dates whose unions were extended for it gained **+13
hits and −12 false positives** between them. Verified against the pixels:

| date | the union score says | the panel says | what is true |
| --- | --- | --- | --- |
| `20220412` | `GUSH` is a false positive | **12 rows**, footer "12 of 12 Items" | the panel reads REGN, LMT, X, LHX, COPX, URA, URNM, FCX, NUGT, WEAT, JNUG, **GUSH**. GUSH is a real holding at that moment |
| `20220330` | `JNUG`, `MU` are false positives | **10 rows**, footer "10 Items" | the panel reads NFLX, REGN, KWEB, LABU, COPX, X, FCX, NUGT, **MU**, **JNUG**. Both are real holdings at that moment |
| `20220606` | `COIN` is a false positive | **9 rows**, footer "9 Items" | the panel reads GOVX, LABU, **COIN**, UCO, ALB, CBIO, VLO, TNA, NFLX. COIN is real |
| `20220607` | `TQQQ`, `WEAT` are false positives | **9 rows**, footer "9 Items" | the panel reads BOIL, LTHM, **WEAT**, ALB, VLO, TNA, NFLX, UCO, **TQQQ**. Both are real |
| `20220413` | `GUSH`, `LI` are false positives | **11 rows**, footer "11 Items" | the panel reads WEAT, LHX, REGN, LMT, X, FCX, COPX, NUGT, JNUG, URA, URNM. Neither GUSH nor LI is there — **these two ARE errors** |

**So the ground truth's union is INCOMPLETE for four dates**, and the
2026-11-04 note on `20220412` already suspected it: *"A twelve-row frame
carrying GUSH exists at t=936 s of the same video, but it is a later moment
and is not the frame this capture was read from."* That reasoning holds for
the ANCHOR — a capture's reading must be the frame it was read from — but
the UNION is over a date's captures, so a later moment is a MISSING CAPTURE,
not a wrong reading. The wave-2 audit added captures 1 and 2 to `20220608`
for exactly this reason.

**The new moments are now their own captures.** The fixture rebuild was
idempotent (`--check` matched the committed manifest byte for byte), so the
case table was extended and the crops regenerated:

| date | new capture | rows | what the union gained |
| --- | --- | --- | --- |
| `20220330` | 1 | 10, "10 Items" | `MU`, `JNUG` |
| `20220412` | 1 | 12, "1 of 12 Items" | `GUSH` |
| `20220606` | 12 | 9, "9 Items" | `COIN` |
| `20220607` | 3 | 9, "3 of 9 Items" | `WEAT`, `TQQQ` |
| `20220405` | 1 | 14, "14 of 14 Items" | `ERX`, `LHX`, `LMT`, `URA`, `URNM` |

Each crop is md5-pinned under `test/fixtures/qmg_ground_truth/`, and the
checker agrees. `20220413`'s `GUSH` and `LI` stay false positives: that
panel's eleven rows do not contain them.

**`20220405` is the fifth, and its five "false positives" are all real.** The
scan's three frames — clock 15:45, 16:04 and 16:08 — all show the SAME
fourteen-row panel: `GGPI, REGN, COPX, FCX, TAN, NEM, LMT, X, LHX, JNUG,
NUGT, ERX, URNM, URA`, footer "14 of 14 Items in Personal WatchList". The
ground truth's union is the eleven rows of an EARLIER moment (clock 15:29:
`CWEB, REGN, KWEB, JNUG, GGPI, TAN, NEM, COPX, FCX, NUGT, X`), so `ERX`,
`LHX`, `LMT`, `URA` and `URNM` are real holdings the union never saw. The
reading published **13 of the panel's 14** — it dropped `X`, the one-glyph
row — and scored 8/11 with five false positives that were all true.

So the pattern is now five dates, and the diagnosis is one thing: **the
union is a union over the captures the ground truth was ANCHORED to, and the
rescan captured other moments.** The panel's own count is what proves it —
a reading whose length matches the panel is a complete reading of THAT panel,
whatever the union says.

**The scan tool now publishes the per-frame check.** `panel_row_count_matches`
is true when the FIRST capture's reading has as many tickers as the panel says
are on screen. It is a DIAGNOSTIC and is never acted on: a count misread low
would truncate a correct reading, and a count read from a different frame
would judge the wrong reading.

<!-- moved verbatim from CLAUDE.md lines 4652-5221 (6858bf3) -->
### The 2023-era production smoke scan (2026-11-02)

Everything before this was a **crop A/B on pinned frames** (§ *The chart-stream crop
— MEASURED off the pixels, and ERA-CONDITIONAL*) and a **no-OCR replay** (§ *The
replay tool is a surviving sample*). This is the first time the era-conditional
crop ran in the **real pipeline**, end to end.

```bash
OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 KMP_DUPLICATE_LIB_OK=TRUE \
node tools/scanVideoWithOcr.js \
  --video data/video_pipeline/downloads_1080p/20230609_VdQSDGZBLQE.mp4 \
  --date 20230609 \
  --prefilter-profile chart_stream --chart-stream-parser \
  --basename qmg --output-kind snapshot \
  --max-captures 1 --fps 0.25 --prefilter-max-frames 6 \
  --ocr-engine easyocr --run-tag qmg-crop-20261102-smoke \
  --output-root data/video_scan_test/_rerun
```

The source is **1920×1080** (by ffprobe, not by filesize). The log's
`phash_region_fraction` is `{"x":0.82,"y":0.6,"w":0.18,"h":0.32}` — the 2023-era
sidebar rectangle — **chosen from the upload date inside the scan tool**, with no
crop flag on the command line. That is the crop rule working as designed.

**The crop works, and the reading is exact.** The capture at t=1944 carries a
`position_list` of **13** tickers, and the ground truth for `20230609` is **13**
tickers — **the same set, with zero false positives**. The old fixed crop
`0.86,0.62,0.14,0.22` read **zero** holdings on this date, because its x window
(source x 1651) starts to the **right** of the sidebar's Sym column (source x
1586–1712). The frame's own OCR shows the alias table firing **in production**:
`INGN`→IMGN, `AROQ`→ARQQ, `A`→AI, `ATR`→PLTR, `GllB`→GTLB, `GSI`→GSIT,
`Apld`→APLD, `MNDy`→MNDY.

**And the scan found exactly one thing wrong.** The merged list carried **`REGN`**
— a real ticker, and a genuine Qullamaggie holding on thirteen 2022-era dates —
where the panel showed `RGTI`. `REGN` is in none of `20230609`'s ground truth.

#### The root cause: a garble that happens to BE a valid ticker

The panel's **first** row is `RGTI`, and EasyOCR read that row as `Rgn` / `RGn`
in two of the six OCR'd frames. Normalised, that is `RGN` — **one edit away from
`REGN`**, which is a **seed ticker** (`config/ticker_lexicon_seed.csv:125`).
So the distance-1 repair pass did exactly what it is built to do: it corrected
`RGN` to the nearest seed ticker, and published a **wrong holding** in a
portfolio report. The same failure shape as `AROQ`→ARQQ and `IOI`→IOT, and the
same class as the `OI`→`LMT` row added earlier the same day.

**Pixel-verified.** The five panel frames the scan OCR'd (t = 0, 972, 1944, 2916,
3888) all read **`RGTI` in the first row of the Sym column**. `RGN` is in neither
lexicon, `RGTI` is in the seed, and the table has no row keyed `RGN` and no
canonical `RGN` — so the row is legal on **every** invariant. A corpus-wide
search of **283 probe logs** found **zero** `RGN` tokens, so the row shadows
nothing that has already been measured.

#### The fix, and what it is worth

```csv
RGN,RGTI,T rendered as N and I dropped (20230609)
```

Measured by **re-parsing the recorded `ocr_words`** of the production frames
through the current parser — no OCR, so the numbers are the parser's, on the
real frames:

| frame | before the row | after the row |
|---|---|---|
| ts 1944 | 13 — the exact GT set | 13 — the exact GT set |
| ts 972 | 12 (`GSIT` missing) | 12 (`GSIT` missing) |
| ts 3888 | 12 + **`REGN`**, `RGTI` lost | 12 + **`RGTI`** |
| ts 2916 | 12 | 12 |
| ts 0 | 7 (a garbage frame) + **`REGN`** | 7 (the same garbage frame) + **`RGTI`** |
| **merged** | **14 — the 13 holdings plus `REGN`** | **13 — exactly the GT set, 0 FP** |

**On the replay corpora the row changes nothing, and that is the point.**
`RGN` does not occur in either corpus:

| corpus | with the row (39) | without it (`--drop-aliases RGN`) |
|---|---|---|
| default (8 roots) | 83/85 — 97.6 % / 100 % | **identical** |
| wide (17 dates) | 148/168 — 88.1 % / 89.2 % | **identical** |

**The corpus could not have found this row, and no corpus ever could.** The
replay corpus is a *surviving sample* of the post-2026-10-18 crop profile; this
misread is a property of the **new** 2023-era crop, and only a production scan
of a 2023-era video exercises it. That is the second class of defect the
surviving-sample caveat predicts: a change can be **correct** (the corpus
numbers are unmoved) and still **not** be covered by it.

#### The end-to-end confirmation — a fresh scan, not a replay

The table above is a **re-parse of recorded words**. To confirm the fix in the
real path, the video was **scanned again** with the new table — EasyOCR re-ran
from the video, so this is an independent OCR pass, not the old one replayed:

```bash
OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 KMP_DUPLICATE_LIB_OK=TRUE \
node tools/scanVideoWithOcr.js \
  --video data/video_pipeline/downloads_1080p/20230609_VdQSDGZBLQE.mp4 \
  --date 20230609 \
  --prefilter-profile chart_stream --chart-stream-parser \
  --basename qmg --output-kind snapshot \
  --max-captures 1 --fps 0.25 --prefilter-max-frames 6 \
  --ocr-engine easyocr --run-tag qmg-crop-20261102-smoke-v2
```

| | run 1 (`…-smoke`) | run 2 (`…-smoke-v2`) |
|---|---|---|
| `phash_region_fraction` | `0.82,0.60,0.18,0.32` | the same — the era rule, from the date |
| capture | ts 1944, score **33.02** | ts 1944, score **33.02** |
| `bbox_filter` | `list_rows`, 13 rows, pitch 90 | the same |
| the capture's own `position_list` | 13 — the ground truth, 0 FP | 13 — the ground truth, 0 FP |
| **`merged_position_list`** | **14** (13 + **`REGN`**) | **13 — the ground truth, 0 FP** |

**The production path now reads `20230609` exactly.** Not "13 of 13" — the
**same thirteen tickers**, in the ground truth's own set, with nothing else.

**The capture was already right in run 1; the MERGE was not.** The selected
frame (t=1944) read the 13 holdings cleanly in **both** runs — run 1's capture
`position_list` is the exact ground-truth set, `REGN` and all. `REGN` came from
the **other five frames** the scan OCR'd, two of which read the `RGTI` row as
`Rgn`/`RGn` — and the **clusterer's consensus** over the six frames is what
published the wrong holding.

**So which artifact carried the defect matters.** The aggregator reads
`capture.chart_stream.position_list` (`src/video/captureTickers.js:47-48`), and
that reading was **clean in both runs**. The `merged_position_list` — the
**video-level** consensus, which is what `tools/runQmgOcrBatch.js:143` and
`tools/runQmgCuratedBenchmark.js:179` consume — carried the extra holding. **A
capture-level metric would never have caught it**, and the two consumers of the
same scan disagreed with each other. That is the argument for scoring the
**merged** list and not only the capture.

Note the **output root**: the tool's default is `data/video_ocr_probe/`
(`src/video/ocrScanArgs.js:17`), so run 2 landed in
`data/video_ocr_probe/qmg-crop-20261102-smoke-v2/`. Run 1 was launched with
`--output-root data/video_scan_test/_rerun`. Both layouts are the **flat** one
`src/video/probeLogDirs.js` knows, so the aggregators find either.

#### What the scan validated besides the crop

- The **era rule fires from the date**, with no flag — and the capture's own
  `bbox_filter.rule` is `list_rows` with **13 rows** at pitch 90, so Filter B is
  keeping the whole list on the 2023-era sidebar.
- The **alias table fires in the real pipeline**, on eight separate garbles in
  one frame — not only on the frames the replay corpus happens to hold.
- The scan tool's **clusterer consensus** and the **per-frame reading** agree
  once the alias row is in place.
- **A fresh OCR pass reproduces the frame.** The capture landed on the same
  timestamp (t=1944) with the same score (33.02) and the same `bbox_filter`
  geometry — and the two runs' **snapshots are byte-identical**
  (md5 `01a88225bf091391cfc0085201bc2391` in both). So the two runs are the same
  frame read twice, and the difference between them is the table, not the luck of
  the OCR.

Pinned by `test/ocrConfusionAliases.test.js` (the row is in `NEW_ALIASES`, so
the three behaviour tests cover it: rescued in the column, not rescued in the
chart area, not rescued below the Personal WatchList header).

### The 2023-era production scan, four more dates (2026-11-02)

The 20230609 smoke scan above was one video, launched by hand. The **second**
production run scanned six 2023-era dates through `tools/runQmgOcrBatch.js`
itself:

```bash
node tools/runQmgOcrBatch.js --dates 20230522,20230523,20230602,20230605,20230608,20230609 \
  --low-cpu --parallel 2 --run-tag qmg-easyocr-20261102-era-prefilter
```

All four logs that landed record `phash_region_fraction` =
**`{"x":0.82,"y":0.60,"w":0.18,"h":0.32}`** — the 2023-era sidebar rectangle,
chosen from the upload date inside the scan tool, with no crop flag on the
command line — and every capture's `bbox_filter.rule` is **`list_rows`**, with
10–14 rows. **The era rule and Filter B both fire in production.**

Scored against the pixel-verified ground truth (`data/qmg_ground_truth.json`),
on the **merged** list — the video-level consensus, which is what
`tools/runQmgOcrBatch.js:143` consumes:

| date | hits / ground truth | false positives |
|---|---|---|
| `20230522` | **6 / 7** | none |
| `20230523` | **10 / 11** | `U` |
| `20230602` | **12 / 12** | `IOT` |
| `20230605` | **11 / 11** | `AAPL` |
| **total** | **39 / 41** | **3** |

Recall **95.1 %**, precision **92.9 %** — on four dates the replay corpus
reaches only as a surviving sample, on the layout the era crop was written for.

**The missed holding is `LI`, on every date, and it was lost in two different
ways.** § 'The column gate' has already recorded that the collapsed LI cell
stays missed: `U` is a **seed ticker** (a real holding on 20221117), so the
alias table's invariant forbids a row that would rewrite it, and the one-glyph
rule only drops a one-glyph read when the **column** holds *another* one-glyph
read. On `20230522` the column had two — one per capture — so `U` was dropped.
On `20230523` it had **one**, so `U` was published as a false positive
instead (cluster frequency 4).

**On `20230523` the OCR read `LI` correctly, and the clusterer threw it away.**
The log's own cluster table says it:

```jsonc
{ "canonical": "AI", "members": ["AI", "LI"], "frequency": 7 }
```

`LI` and `AI` are **one edit apart**, so the clusterer merged them and the
canonical was `AI`. The `LI` holding was in the raw tokens, and it was lost at
the consensus step, not at the OCR step.

#### The clusterer's canonical choice can invent a holding AND destroy one

`AAPL` on `20230605` is the same failure in the other direction:

```jsonc
{ "canonical": "AAPL", "members": ["AACO", "ARCO"], "frequency": 2 }
```

`ARCO` **is** in a capture's own `position_list` — it is chart ink the
per-frame parser admitted. `AAPL` is in **no** capture's reading at all: the
whole log contains it three times, and all three are the merged list, the raw
token list and the cluster's canonical. So the per-frame reading was garbage,
the clusterer renamed it to a **seed ticker**, and the merged list published a
holding **no frame of the video ever showed**. Filter A's threshold (2) let
the cluster through at exactly its minimum.

So the merged list has **two** distinct defects, in opposite directions, and
both are invisible to a capture-level metric:

| defect | example | what a capture-level metric sees |
|---|---|---|
| a real holding **absorbed** by a one-edit neighbour | `LI` → `AI` | `LI` absent, `AI` present — looks like a plain miss |
| a garbage reading **promoted** to a seed ticker | `ARCO` → `AAPL` | `AAPL` absent — the false positive is invisible |

**This is the third time the merged list and the capture list have disagreed**
(the first was `REGN` above, the second `U`), and it is the reason the two
consumers of the same scan — `tools/runQmgOcrBatch.js:143` and
`tools/aggregateScanResults.js` — cannot both be right unless the merged list
is scored too.

**The three false positives are three different mechanisms**, and only one of
them is the frame's own fault:

| ticker | date | where it was born |
|---|---|---|
| `U` | `20230523` | a **capture** read the collapsed LI cell, and the column held only that one glyph |
| `IOT` | `20230602` | a **capture** read it — it is in that capture's own `position_list`, not only in the consensus |
| `AAPL` | `20230605` | **the clusterer only** — in no capture's reading |

`IOT` is a **real** holding on `20230605` (the ground truth has it) and a
false positive on `20230602` — the same token, the same glyph, two different
answers, which is what a reading of the wrong cell looks like.

### The 2022-era production scan, four more dates (2026-11-03)

The 2023-era production scan above is the first end-to-end run of the
era-conditional crop on the **sidebar**. This is the same thing for the
**2022-era floating panel** — four dates, low-CPU, `--cluster-rule
corroborated`:

```bash
node tools/runQmgOcrBatch.js --dates 20220414,20220418,20220419,20220421 \
  --low-cpu --parallel 4 --run-tag qmg-easyocr-20261103-era2022-next \
  --cluster-rule corroborated
```

| date | merged list vs the GT union | FP | the panel's own count | the reading |
|---|---|---|---|---|
| `20220414` | **11/11 (100 %)** | none | 11 | **exact** |
| `20220418` | 11/12 (92 %) | none | 11 | **exact for the moment** |
| `20220419` | **14/14 (100 %)** | none | 14 | **exact** |
| `20220421` | 14/16 (88 %) | none | 14 | **one ticker is wrong** |
| **total** | **50/53 (94 %)** | **0** | | |

Two of the four are exact 1:1 with the panel's rows. The third is exact for
the moment it captured. **The fourth is the interesting one, and the score
hides it.**

#### The union score and the panel's rows answer different questions

The ground truth's denominator is the **union over a date's captures** — the
anchor frame's rows plus every other capture's rows. The panel's rows are
what the screen showed at the **captured instant**. A reading is scored
against the first and checked against the second, and the two disagree on
these two dates.

**`20220418` — the one "miss" is a TEMPORAL difference, not a defect.** The
ground truth's anchor (15:57) holds twelve rows including `VERU`; the tracked
fixture crop `test/fixtures/qmg_ground_truth/20220418_c0.png` shows them and
its footer reads "12 Items in Personal WatchList". Today's capture is at
**15:28**, and the panel holds **eleven**: `VERU` had been closed and sits in
the upper watchlist widget ("US Common Stk…"), which the crop never sees. The
reading has all eleven. **A score against the union penalises a reading that
is exact for the moment it captured** — and the union's denominator is the
right one for the replay tool, whose input is a set of moments.

**`20220421` — the score says 0 false positives, and one of the fourteen
published tickers is wrong.** The panel holds fourteen rows; the reading
publishes fourteen tickers; and they are not the same fourteen:

```text
panel : FCX NUGT JNUG VERU WEAT COPX X URNM URA REGN GUSH LAC TSLA BOIL
reading: FCX NUGT JNUG VERU WEAT COPX X URNM URA REGN GUSH UCO TSLA BOIL
                                                   ^^^
```

EasyOCR read the `LAC` cell as **`UC`**, and the distance-1 repair pass turned
`UC` into **`UCO`** — one insertion, and `UCO` is a seed ticker. So the
reading published a holding the panel does not show.

#### A garble that collides with a holding from another moment is invisible to the union score

`UCO` **is** in the date's ground-truth union: at 15:57, thirty minutes after
the captured frame, `UCO` was *also* a position — the anchor fixture
`test/fixtures/qmg_ground_truth/20220421_c0.png` shows **sixteen** rows with
both `LAC` and `UCO` among them ("16 of 16 Items in Personal WatchList"), and
`UCO` is opened later in the session.

So the wrong holding scored as a **hit**, and the two holdings the panel
really held at 15:26 (`LAC`) and 15:57 (`UCO`, `FTNT`) counted as misses. The
union score cannot see this class at all: **it can only see a wrong holding
that the video never held, at any moment.**

**Neither count catches it either.** The panel's own row count is 14 and the
reading has 14, so a row-count check passes. The only check that catches it is
the panel's **identity**, and the project's identity check is the curated
alias table.

#### The row: `UC → LAC`

| | |
|---|---|
| the garbled token | `UC`, EasyOCR conf 0.839, at the Sym column's left edge (left 736 against the column's `dominant_left` 734) |
| where it is | row 11 of 14 — the OCR read **fourteen** column words and they map **1:1** onto the panel's fourteen rows, in order |
| the width says so | the box is **94** crop px against **96** for `FCX` (three glyphs) and **135** for `NUGT` (four) — the read spans the whole three-glyph cell |
| the misread | `LA` merged into one `U` glyph, `C` read alone — the same merge the 2023-era `LI` → `V` row records |
| the invariants | `UC` is in **neither** the seed nor the decode lexicon; `LAC` **is** in the seed; no duplicate key, no chain |
| the corpus | `UC` occurs **nowhere else**: `"text": "UC"` over every probe log finds it in the 20220421 logs and nowhere else |

**The row was shipped on 2026-11-04 (table is now 45 data rows).** The default-roots replay is unchanged at 97.6 % / 100.0 % (83/85), because 20220421 is not in the default 8-root set. The wide corpus effect is a per-frame `LAC` hit on the capture that reads `UC` — a holding the union score could not see, because `UCO` was already in the GT union and masked the garble. Pinned by `test/ocrConfusionAliases.test.js`.

### The panel's footer is BELOW the crop — the count check cannot fire (2026-11-02)

`readPanelRowCount` reports the panel's own row count in every probe log, and
that count is the project's only **independent** check on a reading: a reading
with a different number of tickers has provably dropped a row or invented one.

**In production it reports `null`.** Every capture of all four 2023-era logs
above records `panel_count: null`, `panel_count_delta: null` and
`panel_count_footer: null`.

The reason is the pixels, not the reader. The panel's footer sits at source
y ≈ **1020–1026**; the 2023-era crop's bottom edge is source y **994**
(`0.82,0.60,0.18,0.32`) and the 2022-era crop's is **950**
(`0.86,0.60,0.14,0.28`). **The OCR engine is never shown the line.**

Two harnesses measure it, and neither needs OCR:

```bash
node --test test/manual/productionCropRender.test.js   # the exact image EasyOCR was shown
node --test test/manual/panelFooterInCrop.test.js       # the production crop out of the fixture
```

The first renders the scan tool's own filter
(`crop=in_w*0.18:in_h*0.32:in_w*0.82:in_h*0.60,scale=1728:-1`) from the **source
video** at a capture's timestamp, so the PNG is the pixels the engine saw. On
`20230523` at t=1800 it shows all eleven rows legibly — and **not** the footer.
What IS at the top of that image is the **upper** widget's footer ("9 Items in
WatchList"), which `readPanelRowCount`'s line-bound gate correctly rejects,
because it sits above the positions header.

**The fix is not a taller crop.** The crop is also the capture-dedup pHash
rectangle, and a taller crop is downscaled more by EasyOCR — the measured
mechanism behind the `trade_ideas` 9/9 → 7/9 regression. The cheap fix is a
**dedicated footer strip**, read **once per video** on the selected capture:
source y ≈ 1000–1040, upscaled, with the panel's own bound still applied (the
count belongs to the positions table only if the footer is BELOW the "A -
Positions" header). Until that exists the count stays **reported, never acted
on** — a count misread low would truncate a correct reading.

### The scan writes its log and does not exit (2026-11-02)

**Every one of the four production scans above was reported as a TIMEOUT by the
batch, and every one of them had already succeeded.** The probe log is written
with `status: "done"` and the full `merged_position_list`, and then the process
hangs until the batch's 2400 s kill timer fires:

```text
[20230522] Starting 20230522_8Pa6cllRZNw.mp4 (1080p)
[20230523] Starting 20230523_2UgJ5CvVVK4.mp4 (1080p)
[20230522] TIMEOUT after 2400s — killing
[20230523] TIMEOUT after 2400s — killing
```

So **every video burns the full 40-minute budget**, and a results file in
which successes are failures.

**The mechanism is the batch's undrained stdout pipe.** The scan tool's last
statement in the `try` is

```js
const logPath = await writeScanLog(logsDirectory, probeKey, result);
result.log_path = logPath;
console.log(JSON.stringify(result, null, 2));      // tools/scanVideoWithOcr.js:1913
```

— the **whole result object**, pretty-printed, to stdout. The batch spawns the
child with `stdio: ['ignore', 'pipe', 'pipe']` and drains **stderr only**
(`tools/runQmgOcrBatch.js:235`); **stdout is never read**
(`tools/runQmgOcrBatch.js:221`). A Windows pipe holds about **64 KB**, and the
dumped object is the same object the probe log holds — the four logs are
**5 589, 7 102, 7 809 and 6 559 lines**, i.e. hundreds of kilobytes. The
child's `console.log` therefore blocks **forever**, after the log is written
and before the `finally` block.

**Three independent pieces of evidence agree with that account, and they rule
the alternative out:**

1. **The log is complete.** `status: "done"`, the full `merged_position_list`,
   every capture's summary — the object was serialized, so the write happened.
2. **The `finally` block never ran.** `safeDeleteDirectory(frameRoot)`
   (`tools/scanVideoWithOcr.js:1929`) is the first thing in it, and
   `ocr_probe/frames/<probeKey>/` is **still on disk** — thousands of PNGs that
   the cleanup would have removed (`frameRoot` is
   `path.join(probeRoot, 'frames', probeKey)`, `tools/scanVideoWithOcr.js:1389`).
   So the process is hung **before** the `finally`, which is exactly where a
   blocked `console.log` sits — and which rules out a wedged `closeWorker()`,
   because `closeWorker()` is *inside* the `finally`.
3. **The batch's own code path.** `child.on('close')` never fires, so the
   `killTimer` fires instead, and the result is recorded as `TIMEOUT`.

**The fix is in the batch, not the scan tool:** drain the child's stdout (and
log it, or write it to a file). The scan tool's behaviour — printing its
result — is correct, and a tool that cannot be supervised is a tool that
cannot be run in a batch. **Until this is fixed, a chart-stream batch's
`TIMEOUT` says nothing about whether the video was read.**

**The fix is shipped (2026-11-02, second commit).** `superviseChild()` in
`tools/qmg_scan_daemon_support.js` drains stdout and keeps a bounded rolling
tail (`STDOUT_TAIL_CHARS = 16 KB`) for diagnostics; the probe log on disk
remains the authoritative record. The function is exported and `main()` now
runs only under `require.main === module`, so a test can drive it. Pinned by
`test/qmgBatchStdout.test.js` — seven tests, and **two of them fail against
the pre-fix code**: a child that writes more than a pipe holds to stdout comes
back `TIMEOUT` instead of `OK`, which is exactly the production failure.

**A supervisor that reports TIMEOUT has to be distinguishable from one that
reports OK.** The pre-fix code recorded the status but kept no stdout, so a
failure report had nothing to show for it. The `stdoutTail` is now carried on
the result, so a failed video can be diagnosed without re-running it.

### The deadlock belongs to every consumer of the scan tool, not to the batch (2026-11-02)

**The batch fix was correct but LOCAL, and the same defect was sitting in three
sibling daemons.** The deadlock is a property of the **scan tool's stdout
volume** — it prints its whole result object, hundreds of kilobytes, at the
very end — so **every** consumer that spawns it with a piped stdout inherits
it, whether or not that consumer drains stderr.

The fix therefore moved into **`tools/qmg_scan_daemon_support.js`**, the module
CLAUDE.md already designates as the shared-guard home, and it is now the
module's **fourth** guard:

| # | the daemon bug | the guard |
|---|---|---|
| 1 | a full disk killed videos mid-run with a bare ffmpeg error | `checkFreeSpace()` |
| 2 | a daemon overwrote a good results file with a mostly-failed run | `writeResults()` |
| 3 | a daemon spawned EasyOCR without the low-CPU thread caps | `lowCpuEnv()` |
| 4 | **a daemon piped the scan tool's stdout and drained stderr only** | **`superviseChild()`** |

**Nine tools now share the one supervisor**, so they cannot drift apart:

| tool | before | after |
|---|---|---|
| `tools/runQmgOcrBatch.js` | local `superviseChild` | imports the shared one, re-exports it |
| `tools/qmg_comparison_daemon.js` | **piped, stderr-only** | shared `superviseChild` |
| `tools/qmg_alt_batch_daemon.js` | **piped, stderr-only** | shared `superviseChild` |
| `tools/qmg_ocr_batch_daemon.js` | **piped, stderr-only** | shared `superviseChild` |
| `tools/qmg_ocr_batch.js` | drained, but killed only the direct child | shared `superviseChild` |
| `tools/scanAllGtVideos.js` | drained, but killed only the direct child | shared `superviseChild` |
| `tools/_revere_scan.js` | drained, but killed only the direct child | shared `superviseChild` |
| `tools/runQmgCuratedBenchmark.js` | **no timeout at all** | shared `superviseChild` |
| `tools/qmg_scan_daemon_support.js` | — | **the implementation** |

**Two things came with the consolidation that were not in the batch's fix.**

1. **The timeout now kills the PROCESS TREE** (`taskkill /PID <pid> /T /F` on
   Windows). Killing the direct child leaves the scan tool's **ffmpeg and
   EasyOCR grandchildren** running as zombies — CLAUDE.md's *Scan
   orchestration safety (Windows)* names exactly that mechanism as the cause of
   the perceived "freeze": the next video's frame extraction stalls behind
   their I/O. Six tools that killed only the direct child now do not.
2. **`runQmgCuratedBenchmark.js` had no timeout at all.** With the deadlock it
   would have waited forever. It now has a 40-minute one, which required
   adding a `cwd` option to the shared helper (that tool's original spawn ran
   the child with `cwd: path.resolve(__dirname, '..')`).

**Each tool's public contract was preserved, deliberately.** The result-status
vocabularies are written into results files that are compared across runs, so
they were kept **identical**: `ok` / `timeout` / `error` in the comparison and
alt daemons, `ok` / `timeout` / `exit_<code>` / `error_<msg>` in the batch
daemon, and `status: -1` for a timeout in `scanAllGtVideos.js` (its caller
tests `r.status !== 0`, so a timeout must not report the child's exit code).

**One tool could not use the stdout tail to decide success, and that is worth
knowing.** `tools/_revere_scan.js` decided a scan had worked by grepping the
child's stdout for `"status": "done"`. In the result object **`status` sits
AFTER the huge `captures` array** (`tools/scanVideoWithOcr.js:1849-1871`), so a
bounded 16 KB tail can truncate it — the check would have started reporting
false failures. It now reads the **probe log on disk**, which is the
authoritative record anyway and is written *before* the tool's final
`console.log`, so it exists even on the run that used to hang.

**The five tools that spawn the scan tool and were NOT converted are safe for a
different reason: they hand the child the parent's own stdout**
(`stdio: 'inherit'`), so there is no pipe to fill.

| tool | how it spawns |
|---|---|
| `tools/rerunScanForCompare.js` | `spawnSync(..., { stdio: 'inherit' })` |
| `tools/rescanAllVideos.js` | `spawnSync(..., { stdio: 'inherit' })` |
| `tools/reocrAtResolution.js` | `spawnSync(..., { stdio: 'inherit' })` |
| `tools/runAllOcr.js` | `spawnSync(..., { stdio: 'inherit' })` |
| `tools/runOcrProfiles.js` | `spawnSync(..., { stdio: 'inherit' })` |

**The invariant is now pinned statically**, so a tool added later with a piped,
undrained stdout is caught before it burns a 40-minute budget per video.
`test/qmgBatchStdout.test.js` surveys every file in `tools/` (comments
stripped, so a file that only *names* the scan tool in prose is not counted) and
asserts that each one that spawns it either calls `superviseChild(` or uses
`stdio: 'inherit'`.

### Two things that were measured and rejected (2026-11-02)

Both were plausible repairs to defects the replay exposed. Both were measured on both
corpora and **both are negative results** — recorded here so they are not re-attempted.

**1. A uniqueness rule in the edit-distance repair pass — REJECTED.** The repair
pass picks the first distance-1 lexicon match it finds, preferring the longer
candidate on a tie. A uniqueness rule would only correct a read whose distance-1
candidate is **unique**.

| | default roots | wide corpus |
|---|---|---|
| hits, shipped rule (34-row table) | 80 | 133 |
| hits, uniqueness rule (same 34-row table) | **80 — unchanged** | **133 — unchanged** |
| false positives | **+1** (`FX`, 20220218) | **+1** |

The candidate sets explain the whole result. **`CA → CF` is unique** — nothing else in
the seed is one edit away — so uniqueness cannot stop the 20220606 capture's
invention of `CF` from the wrong (% Change) column. And **`FX → FCX`** and
**`MO → MOS`** are *ambiguous*, so uniqueness **destroys two real corrections**. The
rule converts the 20220606 inventions into raw garbles (`AI` → `AE`, `COIN` → `CON`)
rather than preventing them. **Keep the shipped first-found/longest-wins rule.**

**2. A column-selection change — REJECTED.** On the 20220606 capture the column
detector latches onto the **`% Change`** column (`dominant_x 770`,
`dominant_left 684`) instead of the Sym column at x 448–454, which is why that
capture reads `["AI","CF","COIN","CUSS"]` instead of its eight holdings. Two
variants were tried: requiring **three** price-aligned tickers before the
price-aligned path wins, and adding **left-edge bucketing** to the fallback.

Both change **nothing** on either corpus, because the capture has **12**
price-aligned tickers spread over four columns — so the price-aligned path still
wins, and it still picks the % Change column. The Sym column would need a left-edge
rule to win, and that capture is a garbage Tesseract read whose Sym column reads
`am, Cct, WEJ, U0, Cbo, Mo, T, Gn` — at most two or three recoverable holdings.
A column change would affect every frame in the corpus to buy that. **Do not change
column detection.**

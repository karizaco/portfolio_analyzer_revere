# Revere (the whiteboard parser)

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> Includes the usage notes of the former `README.md` (as of 2026-11-12).
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `data/revere_ground_truth.json`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 7627-7939 (6858bf3) -->
## The Revere whiteboard parser

`src/parse/parseWhiteboardScreenshotWithBoxes.js` is the **positional** parser
for Revere's whiteboard — the screen with two portfolios, `GRO` and `TURBO`,
each with a `HOLDINGS:` list and an action line. It is a different parser
from `src/parse/parseWhiteboardScreenshot.js` (the whole-panel one), and it
is the one `tools/scanVideoWithOcr.js` runs for Revere.

The screen's geometry comes from the **pixels**, not the OCR: the whiteboard
window is detected by `detectWhiteboardWindow()` (per-row bright counts →
contiguous bright ranges → a dark-border scan), and the holdings list is
bounded by it. A frame that yields no window yields no holdings at all.

### Two lexicons, two jobs — `src/normalize/tickerFuzzyResolve.js`

The single most important distinction in this parser:

| lexicon | what it answers | source |
|---|---|---|
| **match** | what a token MAY **be** | seed + observed (249) |
| **allow** | what may be **REPORTED** | seed only (224) |

`loadSeedLexiconSync()` is the allow list. `loadDecodeLexiconSync()` (seed +
observed) is the match lexicon. A ticker in the match set but not the allow set
is **resolved and then discarded** — the parser knows what it is and is forbidden
from reporting it. That is the intended behaviour for a ticker the seed has not
vouched for, and it is exactly how SPXL was being lost until 2026-10-30; see
§ 'SPXL' below.

**The chart-stream path uses the seed as its MATCH list**, not as an allow list
(`parseChartStream.js:570` and `:1149`), so a ticker missing from the seed is
unreachable there too — and worse than unreachable, it gets *repaired* to a
neighbouring seed ticker. SPXL was one edit from `SOXL`, so the chart-stream
parser published `SOXL` on the date Qullamaggie actually held SPXL.

A correction must be the **unique** candidate at the minimum edit distance.
`IBT` is one edit from both `IBIT` and `IOT`; `SPO` from both `SPOT` and
`SSO`. Neither is guessed — a wrong holding in a portfolio report is worse
than a missing one. `MAX_OCR_EDIT_DISTANCE = 2`.

### The rules that matter

- **A misread portfolio label costs the WHOLE portfolio.** Tesseract reads
  `TURBO` as `TURBG` (20260924). A label that matches exactly is never found,
  and the section filter **fails open** when it cannot find a section — so
  the action line's tickers (DELL, SMTC) come in as holdings. The label now
  matches at one edit (`matchesPortfolioLabel`), and only for a word long
  enough to *be* the label: `GR` (what `GRO` becomes when the O is lost) is
  not accepted.

- **The action line must not bleed in.** The section ends at the portfolio's
  **own labelled action line** (`GRO RVAB/REBAR:`), not at the next `* `.
  The action line does not always start with `* ` — the OCR often reads it
  as a quote — so the labelled header is the reliable end.

- **A correction is only safe inside a LIST of holdings.** The chart is drawn
  beside the holdings list, on the same OCR lines, and its annotations are
  one edit away from real tickers (`wal”` → HAL, `by` → BE, `rang` → FANG).
  Correcting an isolated word invents holdings out of the chart. So:
  - a **merged group** (comma or slash) *is* the evidence — every part may be
    corrected;
  - a **standalone word** needs the **capitals** to stand in for that
    evidence. The holdings list is set in capitals; the chart's ink is not.
    `isUpperCaseWord()` is therefore the case rule, and it gates the
    *correction* only — a ticker the lexicon knows is accepted whatever case
    the OCR gave it.

- **The section filter runs on the RAW text.** A corrected ticker (`TGQQ` →
  `TQQQ`) is not in the OCR text at all, so filtering on the corrected form
  would have it rejected by every section. Each candidate carries the raw
  text it came from.

- **A lost separator fuses two holdings.** Tesseract drops the comma between
  two holdings and renders the loss as nothing (`TQQNCLD`, `TGQQ`) or as a
  period (`LITE.OOCN`). `splitFusedTicker()` walks 2–5 character partitions
  and requires **every** part to resolve. Two rules keep it honest:
  - a token shorter than 5 characters is never split (`UP.` is not `U`+`P`;
    the screen really says `MU,P`), and
  - a **two-character** part must be an **exact** ticker — `SP` cannot be
    "corrected" into `SPY`.

- **The expansion runs before the shape test.** A word that is not
  ticker-shaped is still worth expanding when it holds two holdings the OCR
  ran together. The word is dropped only when nothing in it resolves.

### The measurement, and what it is a measurement of

`data/revere_ground_truth.json` holds the holdings for 20260922–20260928.
`test/parseWhiteboardHoldings.test.js` drives the parser over **three real
frames** with both the pixels and the OCR result frozen:

| | readings hit | recall |
|---|---|---|
| before the fix | 79 / 95 | 83.2 % |
| after the fix | **90 / 95** | **94.7 %** |

Precision is 100 % on both — the parser invents nothing. The five readings
still missing are **OCR losses**, not parser decisions, and they were verified
against the pixels: `MU,P` was read as `UP.` (the M is gone; P cannot be
recovered from what is left), `IBIT` as `IBT` (ambiguous), `SPCX` as `SPO`
(ambiguous), and `,P,` was dropped whole.

**The fixtures keep the pixels as well as the OCR.** The OCR is frozen
because a Tesseract upgrade would move the numbers and the test would stop
meaning anything. The pixels are kept because the window is detected by pixel
analysis and the holdings list is bounded by it — a fixture with only the OCR
would not exercise the geometry at all.

A frame's identity is its **file + md5**, not its label: see
`test/fixtures/revere_whiteboard/manifest.json`.

### The fuzzy resolver was measured against the whole corpus, not just the fixtures

The fixture test covers three frames. The **fuzzy resolver** (`src/normalize/tickerFuzzyResolve.js`)
changes what the parser reads on *every* frame, so it was A/B'd over the whole cached
corpus: the same OCR fed to the pre-resolver parser and to the current one, with the frames
re-extracted so **both parsers see the same pixels** (Tesseract is not deterministic, so
comparing two independent OCR passes would mix the parser effect with OCR noise).

274 cached captures, of which **29 belong to a video with a ground truth**; 10 of those 29
changed. Scored against the ground truth:

| | count | in the ground truth |
|---|---|---|
| **added** by the new parser | 21 | **21 (100 %)** |
| **removed** by the new parser | 4 | **0 (0 %)** |

The four removals are the **action-line bleed**: on 20260924 the screen's own note reads
`TURBO RVAB: 1.51 (-2.41%/-5.52%) O-TRIM P ADD to SPXL SELL DELL SMTC` — `DELL` and
`SMTC` are what the action line *sells*, not holdings, and the old parser published them
as TURBO holdings (with `BITO` and `SHOP`). The corrected parser reads that frame as
GRO `{AMD, BE, DOCN, HPE, LITE, NCLD, P, PLTR, SKHY, SPYM, TQQQ, UPRO}` and TURBO
`{ETHA, HPE, MRNA, SPYM, UPRO}` — no false positives, where the old parser had three.

**So the resolver invents no holdings** on this corpus, and it removes exactly the
holdings the action line contributed. The additions are all real ones the old parser
missed (`IBIT` ×8, `NCLD`, `TQQQ`, `DOCN`, `LITE`, `ETHA`, `MRNA`, `PURR`, `SPYM`, `UPRO`,
`HPE`).

### `tools/evalRevere.js` scores the RECORDED output

The Revere counterpart of `tools/evalParserReplay.js`. It finds the probe
logs that captured each ground-truth frame, pools the readings of the runs
that captured it, and scores them.

Two properties worth knowing before quoting its number:

- **It scores what the pipeline recorded, not a re-parse.** A parser fix is
  therefore invisible here until the videos are re-scanned — the numbers that
  move immediately come from the fixture test.
- **Consensus across runs is an INTERSECTION, not a union.** When two runs
  captured the same frame and one read a ticker the other did not, the ticker
  is not in the consensus: the frame does not show it, so one of the two
  readings is wrong, and the honest reading is the one both agree on.

### `--replay` closes the loop

```bash
node tools/evalRevere.js --replay
node tools/evalRevere.js --replay --ocr-cache data/revere_ocr_cache.json
```

`--replay` re-extracts the frames the corpus captured, re-OCRs them and
re-runs the **current** parser, so a parser change is measurable in seconds
instead of after an 8–13 minute re-scan. The replayed readings replace the
recorded ones for the captures it could replay; everything else is left as
recorded, and the census says how many were replayed — so the number never
mixes two eras silently. Measured over the four ground-truth dates:
**94.0 % recall (140/149), 100 % precision**, against the recorded
88.1 % / 98.4 %.

The ground truth grew from 143 to 149 readings on 2026-10-30, because SPXL is
now listed in every TURBO list (see § *SPXL* below). Six readings were added
and five of them are read; the sixth was already being read, so the fix moved
five readings from missed to hit.

**The number went DOWN by one reading, and that is the fix working.** The
pre-fix parser read a `P` in the 20260924 GRO holdings that it should not
have: the word sits in the **action row** (the tail of `O-TRIM P`), not in the
holdings list. Removing that one word from the OCR makes the pre-fix parser
lose the `P` too — the holding list's own `MU,P` was OCRed as `AUP.` and
cannot be recovered. The pre-fix score counted the action line's `P` against
a ground truth that legitimately contains `P`, so it was flattered by a
coincidence. The post-fix parser excludes the action line by position, and
`P` is an honest OCR loss.

**A/B over the whole replayable corpus.** The probe logs do not retain word
geometry, so the re-parseable corpus is the OCR cache: 19 captures across
four videos. Run over all of it, the two parsers differ on **two** captures:

| capture | change |
|---|---|
| `fxi2xavpp-a@585` | TURBO **gains SPXL** — the fix |
| `plsp0tefisg@320` | GRO **loses P** — the action line's `P`, above |

The other 17 captures read identically. **No holding is lost anywhere else.**

The replay extracts at the same width the scan tool does
(`--ocr-frame-width`, default 1280), so it measures the pipeline and not a
different frame size.

**Tesseract is not deterministic**, so a replayed number moves slightly
between runs — that is what the OCR cache is for: two parser versions over
the *same* cached OCR is the only comparison that can attribute a difference
to the parser. The repeatable number is the fixture test's.

### SPXL — a holding the allow-list did not know (fixed 2026-10-30)

`SPXL` is in the **match** lexicon but was not in the **allow** list, so the
parser resolved it — it was an EXACT hit, not a misread — and then dropped it
at the allow-list gate (`parseWhiteboardScreenshotWithBoxes.js`, reason
`NOT_IN_ALLOWLIST`). It was also missing from **every** TURBO holdings list in
`data/revere_ground_truth.json`, although the screen shows it on all four
dates, second in the list, right after `UPRO`, and 20260924's own note reads
"ADD to SPXL".

The user confirmed the screen is right and the ground truth was wrong
(2026-10-30): **SPXL was a TURBO position on every date.** Three changes:

| change | where | why |
|---|---|---|
| `SPXL` added to the seed allow-list | `config/ticker_lexicon_seed.csv` | it is a real holding, so it may be REPORTED. The whiteboard MATCH set does not change — SPXL was already in it — so no new ambiguity is possible there |
| the ground truth lists SPXL, second in every TURBO list | `data/revere_ground_truth.json` | the ground truth is a record of what the screen showed, and the screen showed SPXL |
| the action line's words are excluded by POSITION | `findActionLine()` in the parser | see below |

**The chart-stream path was NOT untouched — it was wrong, and the seed fixed it.**
The two paths use the seed for opposite jobs: the whiteboard path uses it as the
**allow** list, but `parseChartStream.js` uses it as the **match** list (lines 570
and 1149), and SPXL was only in the *observed* lexicon (`config/ticker_lexicon_observed.csv:23`
— "observed in QMG position list 20220331"). So on the chart-stream path SPXL was
**not a match either**, and `findCloseTickerMatch('SPXL', seed)` repaired it to
**`SOXL`** — one edit away (`O`→`P`) and in the seed. Qullamaggie held SPXL on
20220331; the parser published **SOXL** instead, as a false positive on the very
date the holding was real.

Measured with `node tools/evalParserReplay.js` on the wide corpus
(`data/video_ocr_probe` + `data/video_scan_test/_rerun`), SPXL in the seed vs out:

| | hit / gt / pred | recall | precision |
|---|---|---|---|
| without SPXL | 109 / 170 / 134 | 64.1 % | 81.3 % |
| with SPXL | **110 / 170 / 134** | **64.7 %** | **82.1 %** |

Exactly **one** date changed, and it changed in both directions at once:
20220331's `SPXL` false positive became a `SPXL` hit, and the `SOXL` false
positive went away with it. The default 8-root replay is byte-identical
(59/89/62, 66.3 % / 95.2 %) either way. *(Those are the figures as of
2026-10-30; the table has since grown by nine curated aliases and the
column test has since changed, so the current default figures are 71/89,
79.8 % / 95.9 % — see § 'Nine more curated aliases' and § 'The column
test'.)*

**The seed change cannot create a new ambiguity on the whiteboard path.** The
MATCH set there is `seed + observed`, and SPXL was already in the observed half,
so the resolver's candidate set is unchanged. Enumerating every token within
one edit of any of the 249 match-list tickers (20,801 tokens): **0** had their
resolution change (status, canonical ticker, or candidate set) — 68 changed
**reportability** only, all of them one-edit neighbours of SPXL (`APXL`, `SPAL`,
`SPXA`, …) that the resolver had *already* decided was SPXL and that the allow
gate had been discarding. The fix lets through readings the resolver had made,
not readings it makes now.

**The seed has three consumers, and the blast radius was measured on each.**

| consumer | how it uses the seed | measured effect of adding SPXL |
|---|---|---|
| the whiteboard parser | the **allow** list — what may be reported | SPXL becomes reportable. 68 one-edit neighbours change reportability; **0** change resolution |
| `parseChartStream.js` (`:570`, `:1149`) | the **match** list — what a token may be | 98 repair targets shift, all one-edit neighbours of SPXL that previously repaired elsewhere (`SPXL`→`SOXL`, `SPXI`→`SOXL`, …). Measured on the corpus: one date changed, and it changed in both directions at once (a false positive became a hit) |
| `repairHoldings.js` (`src/index.js`'s legacy path) | correction candidates for the whole-panel repair | 2 corrections shift: `SPXL` itself (now exact, was `SOXL`) and `PXL` (now `SPXL`, was `PL` — both distance 1). 93 tokens that corrected to **nothing** now correct to SPXL |

The legacy path's 93 new corrections are all one-edit neighbours of SPXL
(`SPXI`, `SPXA`, `APXL`, …). A token that had **no** correction now has one,
which is a *gain* in a repair whose job is to resolve an unreadable token into
a known ticker — but it is the one place where the change creates readings
rather than letting through readings the resolver had already made.

**The action-line exclusion was the necessary second half.** The section filter
asks whether a token's TEXT appears inside the section, and that test cannot
tell the holdings line's `SPXL` from the action line's `SPXL` — a token that
appears in both places is admitted by the action line. Once SPXL became
reportable, 20260924's "ADD to SPXL" would have contributed a second one. The
action line is therefore excluded **by position**: from the `RVAB` keyword
onwards, a word is action text, and the holdings sit to the LEFT of it.

**The fusion hid the loss.** The screen writes the pair as `UPRO/SPXL`, and
on 20260924 the OCR read `UPRO/SPXLIBT` — SPXL fused with IBIT, the comma and
the `I` lost. `splitFusedTicker('SPXLIBT')` returns null (the trailing "IBT"
is ambiguous between IBIT and IOT and is never guessed), so both SPXL and
IBIT were lost. `splitFusedTickerExactPrefix()` now recovers the LEADING
ticker of such a token, because the leading part is an EXACT match — the
lexicon is asserting that this string is a ticker, which is not a guess — while
the unreadable remainder stays dropped.

Pinned by `test/parseWhiteboardHoldings.test.js` ("a holding the allow-list
did not know is reported, not dropped", "the action line's own SPXL never
contributes a second holding").

**The ground truth was verified from the pixels on all four dates.** The
screen writes `SPYM,UPRO/SPXL,...` — SPXL second, right after UPRO, on every
one of them, and GRO never held it (GRO shows `UPRO` alone). The three pinned
fixtures say the same:

| date | frame | TURBO holdings line |
|---|---|---|
| 20260922 | `test/fixtures/revere_whiteboard/20260922_ts700.png` | `SPYM,UPRO/SPXL,IBIT,ETHA,LABU,SPCX,PURR,MRNA,P,SMTC` |
| 20260924 | `test/fixtures/revere_whiteboard/20260924_ts360.png` | `SPYM,UPRO/SPXL,IBIT,ETHA,SPCX,PURR,MRNA,P,HPE` |
| 20260928 | `test/fixtures/revere_whiteboard/20260928_ts540.png` | `SPYM,UPRO/SPXL,IBIT,ETHA,SPCX,MRNA,P,HPE,SKHY` |

20260923 has **no fixture frame**; it was read from the video
(`data/video_pipeline/downloads_hires/20260923_U4dbSz0u11k.mp4`, 1918×1080 by
ffprobe) at 800 s, where the line reads
`SPYM,UPRO/SPXL,IBIT,ETHA,SPCX,PURR,MRNA,P,SMTC`.

## From the former README.md (usage notes, as of 2026-11-12)

<!-- moved verbatim from README.md lines 200-230 (6858bf3) -->
## Revere Whiteboard OCR

Revere videos show structured **whiteboard slides** (GRO/TURBO portfolios, DMI, Tale of the Tape) — fundamentally different from QMG's chart-stream overlay.

### Architecture

- **Parser**: `src/parse/parseWhiteboardScreenshot.js` — parses GRO/TURBO structured fields
- **Scanner**: `tools/scanVideoWithOcr.js` with `--prefilter-profile whiteboard`
- **Classifier**: `src/normalize/videoTypeClassifier.js` — categorizes videos as `daily` / `weekend_review` / `feature` / `live_update`

### Video Type Classification

| Kind | Detection | Treatment |
|------|-----------|-----------|
| `daily` | Tue-Fri upload, date prefix or DMI/ToTT keywords | Primary signal: per-day timeline rollup |
| `weekend_review` | Weekend upload, non-LIVE title | Weekly context only |
| `feature` | All-caps / sector-themed title | Ticker union only, no daily rollup |
| `live_update` | Title carries `LIVE`, `MIDDAY`, `PRE-MARKET` | Short chatter, often no captures |

### Resolution: 720p Recommended

| Resolution | OCR Confidence | File Size | Recommendation |
|---|---|---|---|
| 360p | 38 | ~50 MB | ❌ Too coarse for dense slides |
| **720p** | **64** | ~55 MB | ✅ Best trade-off |
| 1080p | 66 | ~114 MB | ⚠️ Marginal gain (+2pp) over 720p |

720p is recommended for Revere. Download via `tools/downloadHiresBatch.js`.

---

# Chart-stream OCR: engines, pipeline, column detection and the accept path

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> Includes the usage notes of the former `README.md` (as of 2026-11-12).
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/ocr/chart-stream-prefilter-and-crop.md` (the current crop). Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 3771-4177 (6858bf3) -->
## Chart-stream OCR (QMG position list extraction)

### OCR engines

The chart-stream pipeline supports two OCR engines via `--ocr-engine tesseract|easyocr`:

- **`tesseract`** (default): legacy, ~25% recall on 20220606. Use only when EasyOCR is unavailable or for very fast scans.
- **`easyocr`** (recommended): ~75% recall on 20220606, ~60s/frame. **3× recall improvement** justifies the cost for QMG chart-stream videos.

EasyOCR is a Python package; install via `pip install easyocr`. EasyOCR 1.7.2+ ships wheels for Python 3.9 through 3.14, so any modern interpreter works — the older "Python 3.11 required" guidance is outdated. The default interpreter lookup tries `C:/ProgramData/anaconda3/python.exe` first (recommended because anaconda usually has CUDA-enabled torch), then several common standalone install paths, and finally falls back to `python` on PATH. Override via `EASYOCR_PYTHON` env var or `--easyocr-python` CLI flag.

**Required env var**: `KMP_DUPLICATE_LIB_OK=TRUE` must be set when running EasyOCR — Intel OpenMP (used by EasyOCR's CPU backend) emits duplicate symbol warnings that crash the process without this flag.

### Current crop and EasyOCR defaults

> **Superseded (checked 2026-12-12):** `CHART_STREAM_REGION_FRACTION_DEFAULT` no longer exists anywhere in the
> code, and the "short crop" advice below predates the era rule. The crop is ERA-CONDITIONAL, in
> `src/video/chartStreamCrop.js`: `0.86,0.60,0.14,0.28` before 2023-05-18 and `0.82,0.60,0.18,0.32` from it.
> See `docs/ocr/chart-stream-prefilter-and-crop.md`.

The chart-stream pipeline uses a narrow crop targeting the position-list column in the bottom-right:

```
CHART_STREAM_REGION_FRACTION_DEFAULT = '0.86,0.62,0.14,0.22'   ← x,y,w,h (y = TOP edge)
```

This is defined in `src/video/ocrScanArgs.js` and is the default `phashRegionFraction` for the
`chart_stream` prefilter profile. The crop covers x ∈ [86%, 100%] and y ∈ [62%, 84%] of the frame.

**The short crop is the right one — do not "upgrade" it to the tall
`0.86,0.55,0.14,0.45`.** An earlier comparison appeared to show the tall crop was
much better (49% vs 34% GT recall), but that was an artifact: the runs that used
the tall crop (`qmg-batch-a`, `qmg-batch2`, `qmg-batch3`) are exactly the runs that
stored **OCR text only, with no word boxes**. The trusted-column accept path needs
word boxes to know where a token sits, so those logs score 0 regardless of crop.

Re-measured with `node tools/cropRecall.js` (which now replays with the current
production accept path and restricts to logs that stored word boxes), paired over
the 8 dates scanned with both crops (69 GT tickers):

| crop | recall | FP |
|---|---|---|
| `0.86,0.55,0.14,0.45` (tall) | 46/69 = 67% | 20 |
| `0.86,0.62,0.14,0.22` (short, default) | 46/69 = 67% | 18 |

A tie on recall, slightly better precision on the short crop, and about half the
OCR pixels. The tall crop also includes chart-area text, which adds noise under
the trusted-column path.

**The crop region and the OCR crop width are different things.** The OCR engine receives a
*further* crop of that region, upscaled:

| Engine | Chart-stream region | Upscale | OCR input width (1080p source) |
|---|---|---|---|
| EasyOCR | x∈[0.86,1.0] of the frame | ×5 | round(0.14·1920)·5 = **1345px** |
| Tesseract | 250px-wide chart region | ×3 | 250·3 = **750px** |

The 1345px width is **resolution-dependent** — a 720p source gives round(0.14·1280)·5 = 895px.
Note the same video IDs exist in BOTH `downloads_1080p` (1920×1080) and `downloads_hires`
(1280×720), so a scan can legitimately run at either width.

This matters because `parseChartStream.js` scales its `X_POSITION_LIST_MIN` threshold by the
actual OCR crop width (see "Column detection" below). **Never hardcode the crop width** — it
is measured from the OCR input image at runtime (`_cropWidth` on the OCR result).

Defaults for a full EasyOCR scan:
```
node tools/scanVideoWithOcr.js \
  --video <path> --date <date> \
  --prefilter-profile chart_stream --chart-stream-parser \
  --basename qmg --output-kind snapshot \
  --max-captures 1 --fps 0.25 --prefilter-max-frames 6 \
  --ocr-engine easyocr
```

`OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1` and `KMP_DUPLICATE_LIB_OK=TRUE` are set
automatically by `src/ocr/easyocrAdapter.js` at the Python spawn — the single choke point for
every EasyOCR invocation. Do not bypass it.

### The position-list overlay drifts LEFT over time — pick the crop by date

> **Superseded (checked 2026-12-12):** `cropForDate()` no longer exists in `tools/runQmgOcrBatch.js` (the
> 2026-12-09 merge removed it); the era rule in `src/video/chartStreamCrop.js` replaced it. The table below
> is the measurement it came from.

The default crop (x=0.86, w=0.14) covers the ticker column in 2022, but the
overlay moves left as the stream format changes. Measured on the frames
themselves:

| era | ticker column at (frame x) | crop to use |
|---|---|---|
| 2022 (through Apr 2023) | ≈ 0.90 – 0.93 | default `0.86,0.62,0.14,0.22` |
| May 2023 – Nov 2023 | ≈ 0.846 | `0.83,0.55,0.17,0.45` |
| Dec 2023 onward | ≈ 0.827 – 0.839 | `0.80,0.60,0.20,0.26` |

`tools/runQmgOcrBatch.js` applies this automatically via `cropForDate()` and
also sets `--temporal-decay 0` for the 2023 eras (the position list appears
*late* in those streams, so the 2022-era early-frame bias is wrong).

A crop that starts to the left of the ticker column also pulls in chart area,
which is where the false positives come from — hence the narrowest crop that
still covers the column. Verified on `20231215_JNVA5cd_m7M.mp4`: the new crop
reads `DDOG, DKNG, GME, JST, LND, PDD, SMCI` where the default crop read only
`U`.

### Why EasyOCR beats Tesseract for QMG position lists

| Engine     | Tesseract                                  | EasyOCR                                                |
|------------|--------------------------------------------|-------------------------------------------------------|
| Architecture | LSTM, document-trained                     | CNN (ResNet + LSTM + CTC), scene-text-trained         |
| Best for   | Document scans (printed text)              | UI overlays, small white text on dark panels          |
| QMG result | Many garbled forms (BGO, Tan, AAPL)         | Mostly correct (GOVX, LABU, UCO, ALB, CBIO, VLO)      |
| Speed      | ~2s/frame                                  | ~60s/frame                                            |

### Critical pipeline pitfalls (all hit + fixed in d824431)

1. **Crop from the ORIGINAL 1920px video, not the 1280px OCR-resolution frame.**
   EasyOCR's CNN is sensitive to anti-aliasing artifacts from the 1280→1345 downscale-then-upscale. The EasyOCR branch uses `ffmpeg -ss <ts> -i <videoPath>` (not `-i <ocr-resolution-frame>`) to avoid this.

2. **The parser's column detector (identifyPositionListColumn) picks the WRONG dominant_x for EasyOCR.**
   EasyOCR's word bounding boxes land at different x-centers than Tesseract's, so the bucket heuristic picks a chart-area column (~x=490-510 in the 1345px EasyOCR crop) instead of the position-list column (~x=1218). Two fixes:
   - **X-coordinate gate** (`src/parse/parseChartStream.js`): when `identifyPositionListColumn` fallback fires (no price-aligned tickers), reject if `dominantX < 1150` in EasyOCR crop coords. ~86% of chart-area bleed gets blocked here.
   - **Blocklist** (`TICKER_BLOCKLIST`): `FREY` is the only confirmed persistent FP (clustered from chart annotations). P, SPYM, BKR, BOIL are real tickers — do NOT blocklist them.

3. **Use scale=5 for EasyOCR, not the dual-scale 3+4 used for Tesseract.**
   EasyOCR is slow enough (~60s) that running it twice is wasteful; the bigger image produces cleaner OCR.

4. **The chart_stream prefilter picks intro/warmup frames by default.**
   The `midToneRatioTicker` signal fires on any chart content (candles, axis labels) in the bottom-right rectangle. The fix: added `multiColStripeCountWeight: 20` — counts columns with ≥2 row-top transitions; position list has 3 spread columns → ~3 stripes, intro has 1 concentrated column → ~1 stripe. Replaced the earlier `maxColRowDensityWeight: 25` which was measuring the wrong thing (max in ONE column rewards intro, not position list).

5. **The clusterer (`clusterRawOcrTokens`) creates false-positive ticker clusters from chart noise.**
   When the per-frame parser finds no price-aligned tickers (column filter fails), `clusterRawOcrTokens` runs on raw OCR text and clusters all ticker-shape words across frames. Chart-area tokens like DOOM/JOOM/QOOM get edit-distance-corrected to GOOG (dist=2 each), SSO (RISO/RSO dist=2), QS (S/S0/S0M all dist=2). The fix: in `scanVideoWithOcr.js`, snapshot mode (QMG chart-stream) feeds `position_list` (column-filtered tickers) to the clusterer instead of raw OCR text, eliminating chart-area bleed. Additionally, edit-distance-corrected canonicals are accepted only when at least one cluster member is within distance 1 of the canonical, which eliminates chart-noise clusters while keeping real corrections (INA→TNA dist=1).

### Pipeline stages for chart-stream

```text
ffmpeg -ss <ts> -i <video>  →  sharp: extract crop region, upscale ×5, PNG (no grayscale/negate for EasyOCR)
                             →  EasyOCR (Python subprocess, ~60s/frame)
                             →  parseChartStreamPositionList (lexicon + price-nearby + column filter)
                             →  clusterRawOcrTokens (raw OCR token clustering across frames)
                             →  pickTopDistinctCandidates (dedup by phash + frame gap)
```

### Column detection (`X_POSITION_LIST_MIN`)

`identifyPositionListColumn` in `src/parse/parseChartStream.js` locates the position-list column
and rejects chart-area columns. There are two ways it finds that column:

1. **Price-aligned** (strong): tickers on rows that have a price to their right. The median
   x of those tickers is the column.
2. **Densest bucket** (fallback): the x-bucket with the most ticker-shaped words.

Only the **fallback** path is subject to the x-coordinate gate:

```
EasyOCR  (1344px reference crop): X_POSITION_LIST_MIN = 600
Tesseract (750px crop):           X_POSITION_LIST_MIN = 505
```

The EasyOCR threshold is scaled from its 1344px reference so 720p sources (895px crop) still
work: `round(600 * cropWidth / 1344)`. `cropWidth` comes from `_cropWidth` on the OCR result,
which `src/ocr/ocrImage.js` measures from the OCR input image at runtime — **never hardcode it**.

**The gate must NOT be applied to a price-aligned column.** The position-list column's x
position varies between videos (measured in a 1345px EasyOCR crop: 20220218 → x≈710,
20220606 → x≈444). Gating an absolute threshold on a correctly-detected, price-validated
column silently dropped *every* ticker on 20220606 while the detector was working perfectly.
That bug cut 20220606 recall from 75% to 12.5%.

**Engine detection** uses the OCR result's `_engine` field, not the crop width: a 720p EasyOCR
crop is 895px, which the old `cropWidth > 1000` heuristic misclassified as Tesseract.

Note the column filter is **diagnostic for EasyOCR**: the accept path uses lexicon +
price-nearby, and the column result only gates non-lexicon, non-price-nearby tickers
(see the `inListColumn` branch in `parseChartStreamPositionList`).

### The ticker column is LEFT-aligned — band on the left edge, not the center

The QMG overlay renders the position list as three left-aligned columns:
`ticker | shares | price`. In the 1345px EasyOCR crop of the 20220421 frame:

| column | left edge | centers |
|---|---|---|
| ticker | 732–736 (all fourteen rows) | 757–807 (varies with ticker length) |
| shares | 976–1000 | ~1040–1053 |
| price | 1185–1250 | ~1230–1293 |

The **left edge is the stable anchor**; the center moves with the length of the ticker.
"X" and "URNM" share a left edge of 735 but center at 757 and 807. A center-based band
of ±25px therefore drops every short ticker — which is exactly where the ground truth
has single-letter positions (X, U).

`identifyPositionListColumn` now returns `dominantLeft` (median left edge of the
price-aligned rows) and builds `inColumnTickers` from the **left** edge, while
`dominantX` (the center) stays for the `X_POSITION_LIST_MIN` gate and diagnostics.

### The accept-path column gate (`ocr._columnGate`)

The accept path is text-based: "is this token in the lexicon, or does a price-like token
follow it in the OCR text?" That cannot tell the ticker column from the shares or price
column, so a garbled shares value ("0,9483" → `OST`) or a stray price-column letter
(`U`, `X`) is admitted as a position.

The gate rejects any token that does not land in the detected ticker column. It is
**relative to the detected column**, so it survives the overlay drifting left over time
(the column is at x≈765 in 2022 and x≈620 by late 2023 in the 1345px crop).

The gate only engages when the column detector is confident:

- the column was found by **price alignment** (not the densest-bucket fallback), and
- at least **two rows confirmed it** — a ticker-shaped word in the band with a price to
  its right (`columnTokenCount`).

Measured with `node tools/compareColumnGate.js` over 102 ground-truth-scored EasyOCR logs
(full multi-frame pipeline: per-frame parse → `clusterRawOcrTokens`):

| arm | recall | FP |
|---|---|---|
| no gate | 476/898 (53%) | 206 |
| gate `'inloop'` (in the accept loop) | **476/898 (53%)** | **158** |
| gate `'post'` (after Filter B) | 448/898 (50%) | 130 |

`'inloop'` is the default — same recall, 23% fewer false positives. `'post'` costs
recall, because Filter B derives its y-band from the median of the accepted tickers, so
gating *before* Filter B shifts that median and can push a genuine position out of the
band. Set `ocr._columnGate = false` to disable; `'post'` is available for comparison.

Tuning knobs (both measured, both worse or neutral): `ocr._columnGateTolerance`
(left-edge band half-width; 25 → 6 changes nothing, because the columns are 250px
apart), `ocr._columnGateMinTokens` (2 → 3+ loses recall and FP).

### The multi-frame clusterer was dead (fixed 2026-10-25)

`tools/scanVideoWithOcr.js` feeds `clusterRawOcrTokens` the per-frame `position_list` so
chart-area text never reaches the clusterer. But it read `c.chartStream.position_list`
while `summarizeCandidate` writes the parse under the snake_case key **`chart_stream`** —
so every candidate was filtered out, the clusterer ran on an empty input, and
`merged_position_list` was just the single phash-deduped capture's tickers. **The
multi-frame vote never happened.** Both spellings are now accepted.

### Re-deriving old logs without re-running OCR

Every scan log stores the raw OCR of each captured frame (`top_candidates[].ocr_text`
and `top_candidates[].ocr_words`), so the parser and the clusterer can be re-run over
that data without touching the video again. `tools/reparseOcrLogs.js` does exactly that —
seconds instead of minutes per video, and it applies a parser fix retroactively to every
video already scanned.

```bash
node tools/reparseOcrLogs.js --gt                     # dry run, scored against ground truth
node tools/reparseOcrLogs.js --out data/qmg_reparsed.json   # write a sidecar (non-destructive)
node tools/reparseOcrLogs.js --write --exclude <tag>  # rewrite the logs in place
```

**Two gotchas, both fixed in the tool:**

- The faithfulness check must be a **data** check, not an output check. It used to compare
  the fresh parse against the log's stored per-frame parse — which stops matching the
  moment the parser changes, so every log got skipped. It now checks that every candidate
  carries OCR text.
- `--write` never regresses: a re-parse that yields an empty merged list keeps the
  previous value.

Measured over the 52 ground-truth-scored EasyOCR logs (the dead-clusterer + no-gate state
vs. the re-parse):

| | recall | FP | total tickers |
|---|---|---|---|
| stored | 247/459 (54%) | 234 | 793 |
| re-parsed | 242/459 (53%) | **81** | 499 |

**Re-parsed again on 2026-10-25 with the trusted-column accept path** (see
"Trusted-column accept path" above) — 100 logs replayed, 93 merged lists changed.
Over the 52 of them that have ground truth (459 GT tickers):

| | recall | FP |
|---|---|---|
| stored (old accept path) | 247/459 = 54% | 234 |
| re-parsed (trusted column) | **297/459 = 65%** | **137** |

Recall up 11 points *and* false positives down by 97 — the old stored lists were
produced by the dead-clusterer path, which both missed real positions and
invented garbage clusters.

The re-parse **was applied on 2026-11-25** (after explicit approval): 99 of the 100
logs were rewritten; 1 was skipped by the never-regress guard and kept its
previous list. Measured on disk afterwards:

| | recall | FP |
|---|---|---|
| before the apply | 247/459 = 54% | 234 |
| after the apply | **297/459 = 65%** | **144** |

Split by crop, the win is on both, so it is not an artifact of one crop:

| crop | logs | GT tickers | recall | FP |
|---|---|---|---|---|
| tall `0.86,0.55,0.14,0.45` | 35 | 310 | 162 (52%) → **205 (66%)** | 155 → **87** |
| short `0.86,0.62,0.14,0.22` | 17 | 149 | 85 (57%) → **92 (62%)** | 79 → **50** |

The one skipped log (`20230518_20230518_1ajizxskfym`) is a tall-crop video where
the new parser read a different ticker on every frame, so the clusterer's
`minFrequency: 2` left no consensus and the merged list came out empty. The
guard kept the old list rather than replacing a result with nothing.

**Apply a re-parse with `--apply`, not `--write`.** `--write` picks the logs to
rewrite with a filesystem scan, so the set of files it touches is decided at run
time. `--apply` takes the set from the sidecar's keys instead — exactly the
logs that were reviewed, and nothing else:

```bash
node tools/reparseOcrLogs.js --apply data/qmg_reparse_trust_20261025.json
# undo (exact, verified):
node tools/reparseOcrLogs.js --restore data/qmg_reparse_trust_20261025.json
```

`--apply` has two guards, both of which **skip** a log rather than write it:
the log's current merged list must still equal the sidecar's `before` (the log
has not changed since the sidecar was taken), and re-running the parser over the
log's stored OCR must reproduce the sidecar's `after` (the parser has not
changed since it was taken). A third guard refuses to replace a non-empty list
with an empty one.

The sidecar is the undo. `--restore` puts back `merged_position_list`,
`merged_raw_token_clusters`, and each candidate's `chart_stream.position_list`
and `tickers`. Verified on scratch copies of three real logs: apply then restore
reproduces the original files identically.

**Do not `--write` over a log a running sweep is producing.** The sweep writes
each log once, when its video finishes, and rewriting one at that moment loses
the sweep's result. `--exclude "<run-tag>"` skips a whole run's logs; the
sidecar was taken with `qmg-sweep-20261025` excluded, so those logs stay out of
it.

### Trusted-column accept path (added 2026-10-25) — the single biggest recall win

**The QMG position-list ticker column is LEFT-ALIGNED**: every row shares one left
edge (measured 732-740px across 20 consecutive rows in a 1345px EasyOCR crop;
402-404px in another video), while chart-area junk sits ~300px to the left.

The accept path did not use that. It required a token to be in the seed lexicon OR
to have a readable price to its right, and the `else if (inListColumn)` branch —
the one that could have rescued a token whose word box *proves* it is in the
column — was effectively dead, because `inListTickers` only counts price-aligned
rows and EasyOCR garbles most of the numbers (2 of 13 rows on the measured
20211019 frame).

Three independent losses fell out of that:

1. **The accept path.** A token in the ticker column was rejected whenever it was
   neither in the lexicon nor next to a readable price — even when its word box
   proved it was a position.
2. **Filter B.** The band was the median row ± 8 line heights, but a 14-row panel
   spans ~22 line heights, so it clipped the first two and last three rows. On
   20220419 that rejected BOIL, JNUG, REGN, VERU and KOLD — five of fourteen real
   positions.
3. **The clusterer.** `clusterRawOcrTokens` required a lexicon match for a
   canonical, which deleted real positions missing from the seed (GUSH, KOLD, AGQ,
   REGN, CWEB) and rewrote near-misses (VERU → VERV).

The fix is opt-in via `ocr._columnTrust` and is **on** for the EasyOCR
chart-stream path in `tools/scanVideoWithOcr.js`:

| flag | value | effect |
|---|---|---|
| `_columnTrust` | `true` | enable the trusted-column accept path |
| `_columnTrustMinLeft` | `6` | how many words must share the column's left edge before it is trusted |
| `_columnTrustRaw` | `true` | keep the token the OCR read instead of rewriting it to an edit-distance near-miss |
| `_columnTrustNeedNumber` | `true` | the row must carry a 3+ digit number to the right of the ticker |
| `_columnTrustNumberMinDigits` | `3` | digits required for that number |

- `columnLeftCount` counts the ticker-shaped words sharing the column's dominant
  left edge. Unlike `columnTokenCount` it does not depend on EasyOCR having read
  the numbers, so it is a usable confidence signal.
- `rowNumberTickers` records which column rows carry a 3+ digit number to the
  right. A real position row always does; the panel's column-header row
  ("Sym | Change | Vol | Buzz") does not. This is what keeps "Sym" out — the
  header sits at the same x as the ticker column, and the edit-distance
  correction was turning SYM into SPYM (53 of 90 added false positives).
- In trusted mode the Filter B band is derived from the column's own vertical
  extent instead of a median-centred window.
- The clusterer gains `keepUnknown` / `keepUnknownMinFrames`: a token that is
  NOT in the seed lexicon survives when it persists across enough distinct
  frames. The seed lexicon is a seed, not a census.

**Measured** on the ground-truth corpus (102 logs / 898 GT tickers) with
`tools/compareColumnGate.js`, replaying the stored OCR:

| arm | recall | FP |
|---|---|---|
| `base` | 476/898 = 53% | 206 |
| `inloop` (previous production) | 476/898 = 53% | 158 |
| `tnum6k3d3` (this change) | **583/898 = 65%** | 269 |

+22 points of recall for +111 false positives; precision 75% → 68%. Many of those
"false positives" are real QMG positions missing from an incomplete ground truth
(GUSH, KOLD, A, FX, ERX, ATR, INA, SOUN all appear as FPs but are real holdings).

Verified end-to-end on 20220419: 6/14 → 13/14 GT tickers, with only LMT still
missing (the OCR read "LT").

Diagnostic fields: `chart_stream.column_filter` now also carries
`column_left_count`, `dominant_left` and `column_trust_active`.

### Panel-boundary gate (positions / watchlist)

**Measured on the curated GT benchmark** (`test/qmgGroundTruth.test.js`, 4 captures,

`findPanelBoundaries` locates the "POSITIONS" header line and the "Personal WatchList" header
line and uses them to restrict which rows may contain position-list tickers.

**The watchlist bound only applies when the watchlist header is BELOW the positions header.**
A stray `Watch…` token picked up above the panel (a chat overlay, a streamer name) would
otherwise act as a lower bound and reject *every* real row. Same rule applies inside
`identifyPositionListColumn`'s `lineIsInPanel` and to `panelGateActive`.

<!-- moved verbatim from CLAUDE.md lines 5672-5697 (6858bf3) -->
### Known limitations and next steps (as of 2026-10-21)

> **Superseded:** these 2026-10-21 figures were overtaken by the later work (Filter B, the column gate, the
> production scans). A newer 2026-11-02 version of this section is in
> `docs/history/agents-md-only-sections-2026-12-12.md`. The first PaddleOCR paragraph below ("could not
> install") is contradicted by the later one in `docs/ocr/chart-stream-prefilter-and-crop.md`: the packages
> are installed, and it is the model download that fails.

**Measured on the curated GT benchmark** (`test/qmgGroundTruth.test.js`, 4 captures,
EasyOCR, single frame each — not a multi-frame consensus run):

| case | date | recall | FP |
|---|---|---|---|
| trade_ideas | 20220218[1] | 66.7% (6/9) | 3 |
| sparse | 20221104[0] | 100% (1/1) | 3 |
| normal_2022 | 20220606[1] | 75.0% (6/8) | 4 |
| dense_2023 | 20230609[0] | 53.8% (7/13) | 1 |

Overall mean recall 73.9%. These numbers were previously meaningless — the benchmark was
resolving 640×360 prefilter frames, so every case scored 0%.

**Precision floor**: 1–4 false positives per capture. Remaining FP sources:
`TQQQ`→`TOCA` (OCR misread of a real ticker), chart-area tokens that happen to be in the
seed lexicon (`ISYM`, `MEL`, `CON`), and one-letter tokens (`ON`, `X`).

**Recall floor**: `20220606` still misses GOVX and NFLX; `20230609` misses 6 of 13. The
`meanLumaFloor=30` penalty on historical dark streams (Dec 2021–Feb 2022) likely contributes
to the prefilter missing frames entirely.


**PaddleOCR PP-OCRv6** (`tools/_paddleocr_ocr.py`): Could not install — Python 3.14 is installed; `paddlepaddle` has no cp314 wheel. Downgrade to Python 3.13 to benchmark. Interface is identical to `_easyocr_ocr.py` — schema is `{text, lines, words[{text,left,top,width,height,conf,line}],_engine,_image,_detection_count}`. Would run at ~7× EasyOCR speed (PP-OCRv6 on CPU with OpenVINO).

## From the former README.md (usage notes, as of 2026-11-12)

<!-- moved verbatim from README.md lines 85-199 (6858bf3) -->
## Qullamaggie Chart-Stream OCR

Qullamaggie's live trading sessions show a **position-list overlay** in the bottom-right corner — a small table listing open positions with ticker symbols and price/percent data. This is fundamentally different from Revere's whiteboard slides.

### Architecture

- **Parser**: `src/parse/parseChartStream.js` — extracts ticker symbols from raw OCR text using two signals:
  1. **Lexicon membership** — ticker appears in `config/ticker_lexicon_seed.csv`
  2. **Price-nearby** — ticker appears within 12 characters of a price token (`$`, decimal number, `HIGH/LOW/CLOSE/TARGET/STOP/BID/ASK`, or `+/-value%`)

- **OCR pipeline**: `src/ocr/easyocrAdapter.js` (EasyOCR, recommended) or `src/ocr/ocrImage.js` (Tesseract, legacy). EasyOCR crops from the original source video, scales the era-specific position-list region 5×, then runs the CNN. The crop width is measured at runtime; do not hardcode it.

- **Scanner**: `tools/scanVideoWithOcr.js` uses `--prefilter-profile chart_stream` and `--chart-stream-parser`. The default chart-stream crop is selected from the upload date by `src/video/chartStreamCrop.js` (see below).

### Current Crop Region

```
{x: 0.86, y: 0.60, w: 0.14, h: 0.28}   ← 2022-era layout — floating bottom-right panel
{x: 0.82, y: 0.60, w: 0.18, h: 0.32}   ← 2023-era layout — table docked to the right edge
```

The crop targets the position-list column specifically (not the chart area). It is **era-conditional** — Qullamaggie moved the position list from a floating bottom-right panel to a right-docked table between 2023-01-26 and 2023-05-18 — and both rectangles live in `src/video/chartStreamCrop.js`, which is the single source of truth. EasyOCR is used with this crop for ~75% recall on 20220606 vs ~25% with Tesseract on the old wider crop.

### Cluster canonical rules

The chart-stream scan produces two readings: each capture's `position_list`, and the video-level `merged_position_list` formed by clustering all OCR candidate frames. The options below affect the **video-level merge only**; they do not make EasyOCR read a missed ticker. The current default is **`corroborated`**, in both the scan tool and the QMG batch runner.

A cluster may publish a lexicon ticker exactly read by the video, or a corrected canonical inferred from a garbled token. The `corroborated` rule rejects a corrected canonical unless it is within edit distance 1 of a cluster member (or is corroborated by the video's own reading under the non-strict rule). This prevents the clusterer from inventing a holding such as `AAPL` when no frame read it. It is a precision filter, not a recall mechanism.

| Named rule | Meaning | Scan flags | Batch/replay selection |
| --- | --- | --- | --- |
| `corroborated` | **Default**; require distance-1 corroboration | no extra flag | `--cluster-rule corroborated` |
| `shipped` | Pre-2026-11-03 behavior; corroboration off | `--no-cluster-corroboration` | `--cluster-rule shipped` |
| `corroborated-strict` | Corroboration by proximity only; video support does not count | `--cluster-strict-corroboration` | `--cluster-rule corroborated-strict` |
| `supported` | Prefer a canonical the video read when equally close; no corroboration gate | `--cluster-supported --no-cluster-corroboration` | `--cluster-rule supported` |
| `supported+corroborated` | Supported tie-break plus corroboration | `--cluster-supported` | `--cluster-rule supported+corroborated` |
| `video-supported` | Prefer video support regardless of edit distance; no gate | `--cluster-video-supported --no-cluster-corroboration` | `--cluster-rule video-supported` |
| `video-supported+corroborated` | Video-supported selection plus corroboration | `--cluster-video-supported` | `--cluster-rule video-supported+corroborated` |
| `swallowed` | Also publish another lexicon ticker in a cluster when independently read often enough; no gate | `--cluster-swallowed-holdings --no-cluster-corroboration` | `--cluster-rule swallowed` |
| `corroborated+swallowed` | Swallowed-holding guard plus corroboration | `--cluster-swallowed-holdings` | `--cluster-rule corroborated+swallowed` |

The scanner's `--cluster-min-frequency <n>` setting controls the minimum number of distinct OCR frames that must contribute a canonical to the merge; its default is **2**, while `1` permits single-frame garbles. This is separate from the corroboration rule: frequency controls voting, while corroboration checks whether an inferred correction has evidence.

The swallowed-holding option uses `--cluster-swallowed-min-frames <n>`, default **4**. It publishes the additional ticker only when that ticker was read in at least `n` of its own frames. This option is **off by default**; the measured threshold 4–7 gained two holdings without adding a false positive, but it has not replaced the default in production. The supported and video-supported variants are also opt-in because corpus measurements added false positives.

For direct scans, `--cluster-corroboration` explicitly enables the default gate and `--no-cluster-corroboration` explicitly disables it. The option is tri-state internally: omitted means the current default, while the negative flag means explicitly off. Probe logs record the resolved `cluster_rule` and component flags, so results remain auditable. The batch runner defaults to `corroborated`; pass `--cluster-rule shipped` only when reproducing historical output.

The replay tool accepts the same nine names with `node tools/evalParserReplay.js --cluster-rule <name>`. Run `node tools/scanVideoWithOcr.js --help` for the complete scan-tool option list. Every EasyOCR command must include `--low-cpu` when using the batch runner or a low-CPU environment.

### Resolution Requirements

| Resolution | Result |
|---|---|
| 1080p (1920×1080) | ✅ Works — mean recall ~57–70% |
| 720p | ⚠️ Marginal — significantly worse |
| 360p | ❌ Completely unusable |

**Must use 1080p source** for QMG chart-stream OCR. The 360p default download will not work.

### Ground Truth Test Set

Human-verified tickers for QMG snapshots are in `data/qmg_ground_truth.json`. The file contains 42 dated entries. Always verify GT against the actual video content before trusting recall numbers — some entries (e.g. 20220510) were recorded with incorrect assumptions.

### Portable remote benchmark kit

For low-resource remote runners, use the portable curated benchmark instead of a
full video sweep. It uses the repo's Tesseract path only and requires a small
out-of-band snapshot bundle rather than the full scan directories.

Required curated 1080p snapshots:

- `qmg_20220218_2.png`
- `qmg_20220606_2.png`
- `qmg_20221104_3.png`
- `qmg_20230609_3.png`

Run:

```bash
npm run qmg:benchmark:curated -- --snapshot-root /path/to/qmg-curated-snapshots
```

Artifacts are written to `artifacts/qmg_ocr_remote/` as:

- `REPORT.txt`
- `benchmark_results.json`

The command exits early if the snapshot root is missing or if any curated PNG is
absent, so remote runs fail clearly rather than silently falling back to the
wrong artifact set.

### Known OCR Failure Modes

These are **character-level confusions** from the overlay font:

| Ticker | OCR Reads As |
|--------|-------------|
| UCO | BUCO, LUCO |
| VLO | VIO |
| ALB | AB |
| YINN | *(missed entirely)* |
| PDD | *(missed entirely)* |
| OIH | *(missed entirely)* |
| CBIO | *(missed entirely)* |

The overlay font makes `I`, `O`, `L`, `U`, `B`, `V` easy to confuse. Fix approaches:
1. **Post-OCR edit-distance correction** — Levenshtein ≤2 against seed lexicon
2. **Larger fallback lexicon** — `config/ticker_sp500.csv` (505 symbols) catches more

### Negate Preprocessing

`negate()` (white-on-dark → black-on-white) gave **+13pp** OCR confidence improvement on dark-overlay frames. On well-lit 1080p snapshots, negate makes zero difference — both produce identical output. Keep it enabled; it helps on darker frames.

---

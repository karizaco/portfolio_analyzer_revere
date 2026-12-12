# Chart-stream OCR: the prefilter and the era-conditional crop

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `src/video/chartStreamCrop.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 5698-6241 (6858bf3) -->
### The prefilter, measured the way the pipeline measures it (2026-10-31)

The starvation finding above was re-measured independently, and the re-measurement turned
up a **methodology trap that silently changes the numbers**.

**The prefilter's frames are PNG at 640 px.** `src/video/ocrScanArgs.js:145` sets
`sampleWidth: 640`, and `tools/scanVideoWithOcr.js:282` extracts with
`fps=<fps>,scale=640:-2` into `frame_%06d.png`. A measurement that samples **JPEG at
1280 px** does not reproduce the pipeline's scores: JPEG's artefacts move the pixel
statistics the prefilter reads, and a wider sample changes the `midToneRatioTicker`
measurement. The first version of this measurement was JPEG-at-1280 and reported the best
frame on 20220218 as index 32 / t=128 s / score 22.24. Re-extracted as PNG at 640 px, the
pipeline's own numbers come out — and the real scan confirms them:

| | 20220218 | 20220222 |
|---|---|---|
| frames sampled (fps 0.25) | 689 | 452 |
| best frame | **index 10, t=40 s, score 29.15** | **index 147, t=588 s, score 25.63** |
| the scan's own log line | `best prefilter 29.15 at 00:00:40` | — |
| dynamic threshold | 27.15 | 23.63 |
| frames passing it | **16 of 689**, all in t = 40…200 s | **9 of 452**, all in t = 300…612 s |
| the 12 frames the selector picks | 0 of 12 pass | 0 of 12 pass |
| best selected frame | 20.62 (t=0) — **8.53 below the global best** | 23.26 (t=1184) — 2.37 below |

**"0 of 12" is expected, not a finding.** The dynamic threshold is `bestScore − 2` — a
**relative near-best** criterion, so on any video whose score rises steeply in one place
almost nothing passes it. It says the spread frames are *not the best*, which is not the
same as saying they are unreadable, and the recorded captures prove the difference: the
20220218 frames at t=684 and t=912 are recorded with 10 and 12 tickers. What the
measurement does show is the defect itself: **the prefilter score has no effect at all on
which chart-stream frames get OCR'd**, and the best-scoring frame is never among them.

**What the score is actually made of.** Decomposing the chart-stream score term by term:

| term | best frame (20220218) | mean share of a positive score |
|---|---|---|
| **midTone** | **25.00** (weight 30, ratio 0.833) | dominant |
| temporal | 5.87 | **18.7 %** (20220218), **27.8 %** (20220222) |
| bright / edge / stdDev / snapshotEdge | 3.74 / 1.87 / 2.62 / 2.00 | minor |
| rowDensity / stripes / chartLikeness | 0.20 / 0.00 / −0.14 | negligible |
| meanLuma floor / darkRatio ceiling | −6.00 / −6.00 | constant |

The temporal bonus is **not** what drives the score, and the score is **not** an
early-frame bias: the mean time-rank of the score-ordered frames is **344 of 689**
(20220218) and **226 of 452** (20220222) — the midpoint, not the front. What the top
frames share is `midTone`, and they cluster in a **contiguous window** (t = 40…200 s and
t = 300…612 s): the ticker rectangle is densest for a stretch of the video, and a uniform
12-point stride across 2,756 s is very unlikely to land in it.

**The position list changes WITHIN a video, so the uniform spread is a coverage
mechanism, not a bug.** `data/qmg_ground_truth.json` is keyed by **capture index**, not by
timestamp — 20220218's entry is `{"0": [...], "1": [...], "2": [...]}` with three different
readings — because the list changes as the video goes on. A blind stride is a
legitimate way to cover that. That is why the fix below **adds** a frame and does not
**replace** one.

### The chart-stream best-frame swap (2026-10-31)

`swapInBestPrefilterFrame()` (`src/video/ocrScanLogic.js`), wired into
`tools/scanVideoWithOcr.js` after the table profile's own swap:

- the best-scoring prefilter frame **takes the slot of the LOWEST-scoring selected
  frame**, so the swap is **cost-neutral** — 12 frames in, 12 out;
- it is gated by the profile's threshold with the same **60 % relaxation**
  `selectFramesForOcr` applies, so a dim video still swaps;
- it is **skipped in batch mode**, where the selected rows are replaced wholesale
  around the best frame's timestamp anyway.

**The eviction rule is "lowest score", NOT the table profile's "nearest frame", and the
difference is deliberate.** The table profile's budget is 3 frames taken *seconds* apart,
so its nearest uniform frame is redundant with the best one; the chart-stream frames are
*minutes* apart, so no selected frame is redundant with another and the nearest one may
be a good frame. The lowest-scoring frame is the one that costs least to lose — on
20220218 that is t=2280 (score −7.57), which the corpus records with **one** ticker,
while the best-scoring frame (t=40) is recorded with **seven**.

**But the best-scoring frame is NOT demonstrably the frame that reads the most
holdings.** On 20220218 the best-scoring frame (t=40, score 29.15) is recorded with **7**
tickers, while two *lower*-scoring frames — t=684 (score 15.45) and t=912 (score 11.75)
— are recorded with **10** and **12**. Those readings come from different pipeline eras
(`fix-verify-2022` vs `qmg-easyocr-20261018`), so it is not a controlled comparison — but
the project's own code already says the same thing. `tools/scanVideoWithOcr.js:1440`:

> `--batch-time` overrides the center timestamp. This is needed when the prefilter's
> best-scoring frame is not where the position list is actually visible (e.g. user
> navigated away from the chart platform — only the chart-area overlay remains).

So the swap is justified as **removing a real defect** (the score has no effect on the
selection) at **zero cost** (one frame in, one frame out), **not** as "OCR the best
frame". **Its effect on holdings recovered is UNMEASURED** — a chart-stream re-scan costs
8–13 minutes of EasyOCR per video, so the number only comes from a sweep, and no sweep
has been run. Pinned by `test/prefilterBestFrameSwap.test.js` (the rule, not the recall).

**The swap is far safer than it looks, because the final capture is NOT chosen by the
prefilter.** The prefilter chooses the *candidate* set; the OCR score
(`chartStream.position_list.length`) chooses the *capture* among the candidates. So
widening the pool cannot displace a frame the OCR would have preferred — it only adds an
option. A smoke scan of 20220218 (Tesseract, `--max-captures 1`) shows both halves:

```text
[scan:snapshot] chart-stream mode: swapped in the best prefilter frame (29.15 at 00:00:40)
                in place of the least legible selected frame (-7.57 at 00:38:00)
[scan:snapshot] prefilter kept 12/689 frame(s) for OCR; best prefilter 29.15 at 00:00:40
[scan:snapshot] OCR 12/12 frames (100.0%) ... best score 26.85 at 00:15:12 (ocr 32.0)
```

The prefilter's best frame (t=40) went into the pool, and the capture was still
**t=912** — the frame the OCR prefers. The swap lost nothing, which is the property that
matters: the only way it can lose is if the **evicted** frame would have won the OCR
score, and by construction that is the lowest-prefilter-scoring frame in the set.

**What is still open.** The seed branch's starvation is fixed *locally*, in the scan
tool, deliberately: `selectFramesForOcr` is shared with the whiteboard profile, and its
comment says changing it would move already-measured chart_stream and whiteboard
results. A change there — giving the seed branch a budget, or making the stride reserve
leave room — would fix the defect at its source and would need its own measurement.

### The chart-stream crop — MEASURED off the pixels, and ERA-CONDITIONAL

**The crop is not one rectangle, and the reason is a fact about Qullamaggie, not about
the code.** He changed the layout of his position list between 2023-01-26 and 2023-05-18:
before the change it was a **floating panel** in the bottom-right corner of the chart
frame; after it, a table **docked to the RIGHT edge** of the screen. The two layouts do
not share a column.

**The panel geometry, measured off the pixels of the pinned ground-truth frames.** The
OCR word boxes in the crop cache carry `left/top/width/height` in the ×5-upscaled crop,
so `source_x = region.x·1920 + left/5` and `source_y = region.y·1080 + top/5` recover the
panel's true position **without any new OCR**:

| layout | Sym column (source x of 1920) | rows (source y of 1080) | dates |
|---|---|---|---|
| floating panel | 1795 – 1812 | 660 – 940 | 20220218 … 20230126 |
| right sidebar B | 1706 – 1712 | 661 – 934 | 20230609, 20231201 |
| right sidebar A | 1617 – 1628 | 661 – 934 | 20230518, 20230523, 20230605, 20230608 |
| right sidebar A′ | 1585 – 1613 | 736 – 934 | 20231215 |

**The shipped default had TWO separate defects**, and both were measured:

- **x started to the RIGHT of the sidebar column** — `0.86` is source x 1651, and the
  sidebar column runs 1585–1712. A sidebar-era frame therefore read **zero** holdings
  under it, under *every* y variant of x=0.86 (0/13 on 20230608, 0/11 on 20230523).
- **y clipped the first and last row of a long list in BOTH eras** — `0.62`–`0.84` is
  source y 670–907, and 20220421's panel runs down to y 934: **11 of 16 rows**.

**The era boundary sits inside the catalog's own gap.** Qullamaggie published **nothing
at all** between 2023-01-26 and 2023-05-18 (verified against `state.sqlite`), so no
video can be mis-assigned by the threshold. Pinned by
`test/chartStreamCropCoverage.test.js`.

**The shipped rectangles** (`src/video/chartStreamCrop.js`):

```js
CHART_STREAM_CROP_FLOATING_PANEL = '0.86,0.60,0.14,0.28'   // source x 1651-1920, y 648-950
CHART_STREAM_CROP_RIGHT_SIDEBAR  = '0.82,0.60,0.18,0.32'   // source x 1574-1920, y 648-994
CHART_STREAM_RIGHT_SIDEBAR_FROM  = '20230518'
```

Both are the **tightest** rectangle that still covers the measured panel rows, so
neither admits chart ink the panel does not need.

**x = 0.82 is required, not a preference.** 20231215's ticker column begins at source x
1586–1587, and a crop starting at 1594 (x=0.83) shaves the first glyph off *every*
ticker: proved on the pixels, `0.83` reads `TX/MND/TLB/KNG/ME/INS/DD/KX/DOG/MCI/LT/IM`
where `0.82` reads the correct `BITX/UND/GILB/DKNG/GME/MNS/PDD/VKIX/DDOG/SMCI/ALT`.

**Measured with a fresh EasyOCR pass** over the pinned ground-truth frames (nine
2022-era frames / 85 holdings; seven 2023-era frames / 75 holdings):

| crop | era | hits/gt | recall | fp | precision |
|---|---|---|---|---|---|
| `0.86,0.62,0.14,0.22` (old default) | 2022 | 74/85 | 87.1 % | 18 | 80.4 % |
| **`0.86,0.60,0.14,0.28`** (shipped) | 2022 | **78/85** | **91.8 %** | 19 | 80.4 % |
| `0.86,0.60,0.14,0.32` | 2022 | 80/85 | 94.1 % | 24 | 76.9 % |
| `0.86,0.55,0.14,0.45` | 2022 | 80/85 | 94.1 % | 26 | 75.5 % |
| `0.83,0.60,0.17,0.32` | 2022 | 76/85 | 89.4 % | 23 | 76.8 % |
| `0.86,0.62,0.14,0.22` (old default) | 2023 | 27/56 | 48.2 % | 10 | 73.0 % |
| **`0.82,0.60,0.18,0.32`** (shipped) | 2023 | **69/75** | **92.0 %** | **8** | **89.6 %** |
| `0.82,0.60,0.18,0.28` | 2023 | 69/75 | 92.0 % | 8 | 89.6 % |
| `0.83,0.60,0.17,0.32` | 2023 | 70/75 | 93.3 % | 9 | 88.6 % |
| `0.82,0.55,0.18,0.36` | 2023 | 62/68 | 91.2 % | 15 | 80.5 % |

The 2022-era rectangle is the tightest crop that still covers the measured rows
(660–940): it is the only candidate that **improves recall (+4) at unchanged precision**.
`wide` and `wide45` buy two more hits for five to eight extra false positives. The
2023-era rectangle is the one that has to reach x 1586, and its taller bottom (994)
buys margin over the measured rows (661–934) at no measured cost — it also ties the
best dedup of every candidate.

**The crop is also the capture-DEDUP rectangle**, so a rectangle that is too generous
makes two *different* position lists look alike and the second capture is thrown away.
`pickTopDistinctCandidates` (`tools/scanVideoWithOcr.js:74`) skips a candidate whose
overlay pHash is within Hamming 6 of an already-picked one, and
`tools/runQmgOcrBatch.js`'s `DEFAULT_FLAGS` use `--max-captures 3`, so the dedup matters
in production. Measured over the 70 distinct-ground-truth capture pairs in the pinned
manifest:

| crop | collapsed pairs | min Hamming |
|---|---|---|
| `0.86,0.62,0.14,0.22` (old default) | 0 | 14 |
| `0.86,0.60,0.14,0.28` (2022-era, shipped) | 1 | 4 |
| `0.86,0.60,0.14,0.32` | 4 | 4 |
| `0.83,0.60,0.17,0.32` | 1 | 6 |
| **`0.82,0.60,0.18,0.32` (2023-era, shipped)** | **0** | **8** |

**The corpus's own natural experiment corroborates the split.** The 2023-era
production region `0.83,0.55,0.17,0.45` appears in **26** probe logs; the old shipped
default appears in only **4** logs, covering one or two dates of 49. The default was
essentially never used in production — every 2023-era scan had to override it by hand,
which is exactly what `tools/runQmgOcrBatch.js`'s `WIDE_CROP_DATES` list was: 29 dates
with the rectangle `0.83,0.55,0.17,0.45`. **That list missed 20231201 and 20231215**,
whose column starts further left still. The override has been removed; the crop is now
derived from the upload date inside the scan tool itself, so the era rule lives in one
place and a date cannot be mis-classified by a stale list.

**An unknown date falls back to the SIDEBAR crop, and the reason is asymmetric.** The
sidebar crop (x 1574–1920) still *contains* the 2022-era floating panel (x 1795–1812),
so it reads that panel — just with more chart ink beside it. The floating-panel crop
(x 1651–1920) does **not** contain the sidebar column at all, so it reads a sidebar
frame as EMPTY. The safer fallback is the sidebar crop.

**The crop change and the parser change interact, and only measuring them together
shows which one is doing the work.** The 2023-era sidebar's 13 data rows run down to
y 931 of 1080; the old crop covered y 670–907, so the last two rows — **`APLD` and
`MNDY`** — were outside the pixels the OCR engine was ever shown. CLAUDE.md had already
recorded that those two were "not OCR failures" (§ 'Known limitations'). The pre-Filter-B
parser could not exploit a taller crop because its `yMedian ± 8·lineHeight` window
clipped the bottom of a long list anyway; Filter B uses the list's own rows, so once the
crop carries them the parser keeps them.

**The lesson: a measurement taken against a parser that has since changed is a
measurement of that parser.** The four-frame tables that drove this section (2026-10-31
and 2026-11-02) were not wrong when they were taken; they were read as statements about
the *crop* when they were statements about the crop **and** the parser of the day. The
rule that governed the whole thing — *the default stays where it is until a wider
measurement says otherwise* — was right, and it is what produced the 94-capture
measurement this section is based on.

### The prefilter's rectangle — the crop's rectangle, era-conditionally (2026-11-02)

**The crop was fixed; the prefilter that DECIDES WHICH FRAMES GET OCR'D was still
measuring the wrong rectangle.** The two are different questions, and only the first
was answered.

The prefilter measures a **bottom-right-anchored** rectangle (`summarizeLumaBuffer`,
`src/video/ocrScanLogic.js:371-372`): `left` is the LEFT edge, `top` the TOP edge, and
the rectangle runs to the frame's right and bottom edges. The `chart_stream` profile
carried no `tickerRegion` of its own, so **every** chart-stream frame was measured
against the hard-coded fallback `{left: 0.85, top: 0.55}` — source **x 1632, y 594**.

**That rectangle excluded the ticker column of two of the three measured sidebar
layouts**, because the sidebar's column starts to the LEFT of 1632:

| layout | dates | Sym column (source x) | inside the fallback? |
|---|---|---|---|
| right sidebar B | 20230609, 20231201 | 1706 – 1712 | **yes** |
| right sidebar A | 20230518, 20230523, 20230605, 20230608 | 1617 – 1628 | **no** |
| right sidebar A′ | 20231215 | 1585 – 1613 | **no** |

So the prefilter was scoring the **price and %-Change columns** of a panel whose
tickers it could not see — for every date except 20230609, the one date that happened
to be scanned first, and the one date whose layout the defect happened to spare.

**What the production smoke scan recorded.** The 2026-11-02 scan of 20230609 OCR'd six
candidates; the prefilter's ranking and the OCR's reading disagree completely:

| ts | prefilter score | OCR score | holdings read |
|---|---|---|---|
| 1944 | **−3.36** | **33.02** | **13 — the exact ground truth** |
| 972 | 0.68 | 31.77 | 12 |
| 3888 | 2.32 | 31.52 | 12 |
| 2916 | −3.51 | 31.02 | 12 |
| 0 | 9.94 | 19.76 | 7 (a garbage frame) |
| 3100 | **25.9** | **0.26** | **0** |

**The prefilter's best frame read ZERO holdings.** Its score was 29 points above the
frame that read the date exactly. The capture is still chosen by the OCR score, so this
did not lose the frame on that scan — but it is the prefilter that decides the
**candidate pool**, and a ranking that is inverted is a ranking that will lose frames
as soon as the budget tightens.

**The fix: the prefilter measures the CROP's rectangle.** The rectangle it scores is now
the pixels the OCR engine will read, chosen by the same era rule as the crop:

```js
chartStreamPrefilterRegionForDate(dateKey) → { left: crop.x, top: crop.y }
```

threaded from `tools/scanVideoWithOcr.js` into `prefilterFrames` as a
`tickerRegionOverride`, for the `chart_stream` profile only. The invariant — *the
prefilter measures the pixels the OCR will read* — is pinned by
`test/chartStreamPrefilterRegion.test.js`, together with the defect itself (the legacy
fallback's x 1632 against the two columns at 1617 and 1585).

**The era decision is now in ONE place.** `chartStreamEraForDate()` is the single answer
to "which layout era is this date", and the crop, the prefilter rectangle and the
per-date scan flags all derive from it. They used to disagree: the crop fell back to
the **sidebar** rectangle for an unknown date while `isRightSidebarDate` said
"not the sidebar era", so an unknown date could be scanned with the sidebar crop and the
floating-panel flags at once. **An unknown date is the sidebar era for both**, because
that fallback is asymmetric — the sidebar rectangle still contains the 2022-era floating
panel, while the floating-panel rectangle does not contain the sidebar column at all.

**The fix is NECESSARY but it is not SUFFICIENT, and the honest reason is the
prefilter's resolution.** `PREFILTER_WIDTH`/`PREFILTER_HEIGHT` are **160×90**
(`src/video/ocrScanLogic.js:7-8`), and the frame is resized into that with
`fit: 'contain'` before the luma summary. At that scale:

- **`midToneRatioTicker` is degenerate.** Its denominator is the number of mid-tone
  pixels in the ticker rectangle, which at 160×90 is **7** on five of the six frames
  above and **17** on the sixth — so the ratio is 2/7 on frames reading 13, 12, 12, 12
  and **0** tickers, and 6/17 only on the frame that reads **zero**. The signal that is
  supposed to say "there is text here" is noise.
- **`rowDensity` and `multiColStripeCount` are INVERTED in the sidebar era.** The frame
  that reads 13 holdings has `rowDensity 3` and `multiColStripeCount 0`; the frame that
  reads **zero** has `rowDensity 12` and `multiColStripeCount 3` — the full 20-point
  stripe term.

Fixing the rectangle changes **which** pixels are averaged. It does not change the
160×90 down-sample that averages the text away, and it does not re-tune
`rowDensityTarget: 150` or `multiColStripeCountTarget: 3`. **So the expected effect of
the rectangle fix alone is to make the prefilter measure the right region — not to make
the ranking correct.** Raising the prefilter's resolution changes the scale of every
tuned constant in `scoreFramePrefilter`, and therefore needs its own wide measurement
before it is shipped.

`tools/measurePrefilterRegion.js` is the instrument for that measurement, and it does
**no OCR** — it extracts frames with the pipeline's exact ffmpeg filter, scores every
frame under both the legacy fallback rectangle and the era rectangle, and reports the
labelled frames' ranks and scores under each:

```bash
node tools/measurePrefilterRegion.js --video data/video_pipeline/downloads_1080p/20230609_VdQSDGZBLQE.mp4 \
  --date 20230609 --labels "1944:13,972:12,3888:12,2916:12,0:7,3100:0"
```

### The prefilter's RESOLUTION — 640×360 is the first one that works (2026-11-02)

**The rectangle fix is necessary but not sufficient, and the reason is the working
resolution.** `PREFILTER_WIDTH`/`PREFILTER_HEIGHT` are **160×90**
(`src/video/ocrScanLogic.js:7-8`): the whole frame is resized into 160×90 before
`summarizeLumaBuffer` reads it. The 2023-era ticker rectangle is 18 % of the frame's
width and 32 % of its height — **29×29 prefilter pixels**. Every tuned constant in
`scoreFramePrefilter` was fitted at that scale, so raising it changes the scale of all
of them, and CLAUDE.md's own rule applies: **the default stays where it is until a
wider measurement says otherwise.**

**The measurement.** `analyzeFrameBeforeOcr(framePath, region, options)` now takes an
optional `{width, height}` override, and `tools/measurePrefilterRegion.js` takes
`--resolutions "160x90,320x180,640x360"` and `--stride n`. **The pipeline calls it
with no options**, so nothing in production changed. `test/ocrScanLogic.test.js` pins
that the default is unchanged and that a nonsense override falls back to it.

Measured on the 20230609 control video (the one with six labelled frames — the six
candidates of the 2026-11-02 production scan, with the holdings each actually read),
**stride 8 → 188 scored frames**. The verdict is reported **per resolution AND per
region**: a resolution block holds two rankings (the legacy fallback rectangle and
the era rectangle), and comparing one region's most-holding frame against the other
region's zero-holding frame would report a verdict for a comparison that was never
made.

| resolution | region | the TOP pick reads | most-holding frame | zero-holding frame | verdict |
|---|---|---|---|---|---|
| 160×90 | fallback | **0** | ts=1944 (13) rank 104/188 | ts=3100 rank **1**/188 | INVERTED |
| 160×90 | era | **0** | ts=1944 (13) rank 137/188 | ts=3100 rank **1**/188 | INVERTED |
| 320×180 | fallback | **0** | ts=1944 (13) rank 151/188 | ts=3100 rank **17**/188 | INVERTED |
| 320×180 | era | **0** | ts=1944 (13) rank 90/188 | ts=3100 rank **9**/188 | INVERTED |
| **640×360** | fallback | **12** | ts=1944 (13) rank 104/188 | ts=3100 rank 115/188 | **OK** |
| **640×360** | era | **12** | ts=1944 (13) rank 53/188 | ts=3100 rank 32/188 | INVERTED (4 of 5) |

**"The TOP pick reads N holdings" is the decision-relevant column**, and it is the one
that moved: at 160×90 and 320×180 the prefilter's **best-scoring frame reads ZERO
holdings** in **both** rectangles; at 640×360 it reads **12** (ts=3888, which holds 12
of the ground truth's 13) in **both**.

**The strict pair test is not the whole story, and the difference is instructive.** At
640×360 in the **era** rectangle the 13-holding frame (ts=1944, rank 53) still ranks
below the zero-holding frame (ts=3100, rank 32) — but the 12-holding frame (ts=3888)
is rank **12**, so the zero-holding frame now outranks **four of five** holding frames
instead of five of five. The ranking is *nearly* right, not exactly right; and the
one frame it loses to is the one frame whose reading is best-but-one, not the one that
reads the date exactly.

**The mechanism, term by term.** The stripe term is what does the damage at the low
resolutions, and it is a **saturation** effect:

| | ts=3888 (12 holdings) | ts=3100 (0 holdings) |
|---|---|---|
| 160×90 era — stripes | 1 → 1/3 of the 20 points (**6.67**) | 4 → **20.0** (saturated) |
| 160×90 era — rowDensity | 8 → 8/150 of the 10 points (**0.53**) | 17 → 17/150 (**1.13**) |
| 160×90 era — midTone | 0.5714 × 30 = **17.14** | 0.4783 × 30 = 14.35 |
| 640×360 era — stripes | 24 → **20.0** (saturated) | 29 → **20.0** (saturated) |
| 640×360 era — rowDensity | 112 → **7.47** | 110 → **7.33** |
| 640×360 era — midTone | 0.3088 × 30 = **9.26** | 0.1571 × 30 = **4.71** |

At 160×90 the junk frame's stripes **saturate the 20-point term** while the good
frame's do not — a **13.3-point swing the wrong way** — and no other term can make it
up. At 640×360 both saturate, so the stripe term stops discriminating and the
**mid-tone term decides**, and at that resolution it decides correctly.

**So the resolution change is not a tuning change — it changes which term wins.** That
is also why `rowDensityTarget: 150` and `multiColStripeCountTarget: 3` are
**scale-bound** and would have to be re-tuned: at 640×360 the measured rowDensity is
**65–117** against a target of 150 and the measured stripe count is **10–29** against
a target of 3. Both terms are then permanently saturated or permanently short, and the
profile is measuring something other than what its constants say.

**A second negative result, and it is about a signal this project already added.** The
`midToneRatioTickerRegion` diagnostic — the region-wide mid-tone ratio, which is the
quantity the field NAME describes — is **anti-correlated with holdings at 640×360**:

| | ts=3888 (12 holdings) | ts=3100 (0 holdings) |
|---|---|---|
| 640×360 era — `midToneRatioTicker` (the one the score uses) | 0.3088, rank **4**/188 | 0.1571, rank **186**/188 |
| 640×360 era — `midToneRatioTickerRegion` (the corrected one) | 0.1144, rank 56/188 | 0.2062, rank **3**/188 |

**The corrected signal picks the zero-holding frame; the existing signal does not.**
The existing `midToneRatioTicker` is "of the bright pixels in the ticker region, how
many are merely bright" — a ratio whose denominator is *the region's bright pixels*,
not the region's area — and at a resolution where the region has **16 704** pixels it
is the **better** discriminator. **Do not promote `midToneRatioTickerRegion` to
scoring.** It stays a diagnostic. The "fix the misleading name" hypothesis is
**measured and rejected**.

**Nothing is shipped.** The pipeline still runs the prefilter at 160×90, and the
override exists so that the alternative can be measured. Shipping 640×360 requires:

1. a **wide** measurement — one video, six labelled frames, is not enough, and the
   2022-era floating panel has a different geometry from the 2023-era sidebar, so the
   two eras have to be measured separately;
2. a **re-tune** of `rowDensityTarget` and `multiColStripeCountTarget`, which are
   scale-bound (65–117 vs 150; 10–29 vs 3) and whose current values are what makes
   the stripe term saturate on the junk frame;
3. a decision on the **stripe term itself** — the measurement says the term is
   *actively harmful* in the sidebar era at any resolution where it can saturate on one
   frame and not another.

**The instrument** is `test/manual/prefilterResolutionScan.test.js` (manual: it needs
the real video, and the media is not in git). It asserts **structurally** — the tool
ran, every resolution reported, every labelled frame found — and **reports** the
rankings, because a resolution that does not help is a finding, not a failure.

```bash
node --test test/manual/prefilterResolutionScan.test.js
```

#### Final candidate-pool sweep (2026-11-04)

The wide measurement is complete. The instrument was
`tools/sweepPrefilterResolution.js`, driven by
`test/manual/prefilterResolutionSweep.test.js`, with labels from
`tools/extractPrefilterLabels.js`. It compared 160×90 (production), 320×180 and
640×360, under both the era rectangle and the legacy fallback rectangle, with
both the era's production temporal decay and no temporal decay.

**The label set is the retained OCR CANDIDATE POOL** — `captures` +
`top_candidates` + `top_rejected_candidates` — not the selected captures alone.
Selected captures are frames the scanner already chose after OCR and are therefore
biased toward frames that read holdings. The sweep used production extraction
(`fps=0.25`, sample width 640) and `stride=100000`: every labelled candidate was
scored, plus frame 0. This measures how the prefilter orders the retained pool;
it is **not** a full-video recall measurement, because discarded frames have no
OCR labels.

Two rules changed the measurement and are part of the result:

- **Labels are keyed by MEDIA, not by date.** 20220606 covers three uploads, so a
  date alone cannot address a frame. The extractor resolves the media by the
  log's exact recorded basename first, then by the recorded video id against the
  downloader's own-name convention, and only then by a date-only match **when
  exactly one** `.mp4` matches. The sweep filters labels to the media it scores.
- **Spearman ranks BOTH series** (`rankValues()` + `spearman()` in
  `src/video/ocrScanLogic.js`, also imported by
  `tools/measurePrefilterRegion.js`). Feeding raw holding counts to a
  rank-difference formula produced impossible values such as `-21.5`.

The result files are `data/prefilter_resolution_sweep_2022.json` (32 dates) and
`data/prefilter_resolution_sweep_2023.json` (9 dates). The 2023 set is the
measurable sidebar-era set requested; 20230601 had no usable aligned label/media
pair and was not silently treated as a zero.

### 2022 floating-panel era — production temporal decay

| region | resolution | PARTIAL | INVERTED | NO_ZERO_FRAME | mean Spearman | mean best-labelled |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| era | 160×90 | 9 | 5 | 18 | -0.073 | 5.53 |
| era | 320×180 | 10 | 4 | 18 | -0.058 | 3.44 |
| era | 640×360 | 10 | 4 | 18 | **-0.088** | 4.19 |
| fallback | 160×90 | 9 | 5 | 18 | -0.063 | 5.31 |
| fallback | 320×180 | 10 | 4 | 18 | -0.044 | 3.34 |
| fallback | 640×360 | 10 | 4 | 18 | -0.044 | 4.13 |

The 32-date candidate pool had 582 labelled frames: 516 read holdings, 66 read
nothing, and 146 read at most one ticker. Fourteen dates contained at least one
zero-holding label. The 640×360 era rectangle has the most negative mean
Spearman, but it does not reduce the inverted-date count and selects fewer
holdings on average than 160×90. That is not evidence to change production.

### 2023 right-sidebar era — production temporal decay is 0

| region | resolution | PARTIAL | INVERTED | NO_ZERO_FRAME | mean Spearman | mean best-labelled |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| era | 160×90 | 0 | 3 | 6 | **+0.221** | 6.00 |
| era | 320×180 | 0 | 3 | 6 | +0.046 | 4.78 |
| era | 640×360 | 2 | 1 | 6 | +0.135 | **6.11** |
| fallback | 160×90 | 0 | 3 | 6 | +0.275 | 5.33 |
| fallback | 320×180 | 1 | 2 | 6 | +0.152 | 6.44 |
| fallback | 640×360 | 2 | 1 | 6 | +0.177 | 6.11 |

The nine-date candidate pool had 110 labelled frames: 97 read holdings, 13 read
nothing, and 18 read at most one ticker. Only three dates contained a
zero-holding label, so most sidebar-era verdicts are `NO_ZERO_FRAME` and cannot
test whether the prefilter avoided junk. At 640×360 the era rectangle improves
the verdict mix from three inverted dates to two partial plus one inverted, but
it still has no `OK` dates and its positive Spearman remains the wrong direction.
This is a useful signal for further tuning, not a production-resolution decision.

**The zero-frame count is a LOWER BOUND.** When two runs read the same frame
differently, the larger reading wins ("the frame DID hold positions"), so a frame
read as zero by one run and as holding by another is counted as holding. The
conflict counts are retained in both result files. A date with no zero-holding
frame cannot say that a resolution avoided junk; the pool the prefilter kept is,
by construction, biased toward frames that read something.

**Decision: nothing has shipped.** No tested resolution is cleanly superior in
both layout eras. The pipeline still calls `analyzeFrameBeforeOcr` with no
resolution override, and `rowDensityTarget` / `multiColStripeCountTarget` remain
the 160×90-scale values. Shipping 320×180 or 640×360 would require a separate
re-tuning of those scale-bound constants and a measurement of the stripe term,
plus OCR validation on frames currently discarded by the prefilter.

**PaddleOCR PP-OCRv6**: the packages ARE installed — `tools/paddle311_env` (Python 3.11.9) has
paddleocr 2.7.3 + paddlepaddle 2.6.2, and `tools/paddle312_env` / `tools/paddle_env`
(Python 3.12.14) have the same. What fails is the **MODEL download**, not the install:
`tools/paddle312_status.txt` records "PaddleOCR blocked: Baidu CDN
(paddleocr.bj.bcebos.com) unreachable; packages install but model download fails. Use
--easyocr-python tools/paddle311_env/Scripts/python.exe when network available." The adapter
`tools/_paddleocr_ocr.py` **does not exist yet** — it still has to be written, with the same
schema as `_easyocr_ocr.py` — `{text, lines, words[{text,left,top,width,height,conf,line}],_engine,_image,_detection_count}`. Would run at ~7× EasyOCR speed (PP-OCRv6 on CPU with OpenVINO).

**Ground truth accuracy**: The `data/qmg_ground_truth.json` must be verified per video — 20220510 GT was actually TSLA+VRM (not LABU/TNA as previously assumed). Always verify GT against the actual video content before trusting recall numbers. **The 2026-11-01 audit did exactly that for 48 captures across 14 of the 42 dates, and found eight classes of defect — see § 'The Qullamaggie ground truth, verified against its pixels'. Run `node tools/checkGroundTruthConsistency.js` before quoting a Qullamaggie recall number.**

---

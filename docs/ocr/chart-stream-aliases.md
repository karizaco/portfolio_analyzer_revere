# Chart-stream OCR: the curated alias table

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `config/ticker_ocr_confusions.csv`, `test/ocrConfusionAliases.test.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 4178-4651 (6858bf3) -->
### The curated-alias rescue (added 2026-10-29)

A garbled ticker in the position list is lost **before** the repair pass can ever see it,
and the reason is structural.

`inListTickers` is the **price-aligned subset** of the detected column. A row whose price
is garbled (`$lO5.OO` for `$105.00`) is therefore *not* in `inListTickers`, so the column
gate rejects it:

```js
if (columnGateActive && !inListColumn && !(inLexicon && inListTickers.size >= 6)) { … }
```

That gate is exactly what keeps chart-area ink out of the list, so the garbled ticker never
reaches the "Post-pass: repair garbled in-column tickers" block — it is simply **missing**
from the reading.

The rescue substitutes the canonical from `config/ticker_ocr_confusions.csv` for a token
that is **spatially inside the column**, whether or not the gate accepted it. Three rules
keep it honest:

| rule | why |
|---|---|
| the token is inside the column (`\|left − dominant_left\| ≤ column_width / 2`, **or** `\|center − dominant_x\| ≤ column_width / 2`) | the column is the evidence that the token is a holding |
| the token is **below** the positions header and **above** the watchlist header | the panel's *own* bounds, not the caller's `impliedBottomLine` |
| the canonical is in the lexicon | the table is a curated list, not a generator |

**The rescue runs AFTER the repair pass, and it replaces in place.** An earlier attempt
pushed the canonical in *before* the repair pass; that pass's `!accepted.includes(aliased)`
guard then failed, so the raw survived as a **duplicate false positive**, and the extra
entries shifted Filter B's median y and evicted real holdings (`GTLB`, `DNA`, `APLD`,
`UPST`). Precision fell from 93.0 % to 86.2 %. Replacing in place means a garble the
repair pass already corrected is never joined by its canonical.

**Two designs were tried and rejected — both are worth remembering:**

- **A y-range gate on the rescued token.** The range is computed from the *accepted* set —
  which excludes exactly the rows worth rescuing, because a garbled price is *why* they
  were excluded. It rejected all eight rescuable holdings (OBTS 17 px above the range,
  GSI1 19 px below).
- **`impliedBottomLine`.** That is the caller's *heuristic* guess at where the list ends
  (`positionsLine + round(15 · 52 / medianRowHeight)`), and the parser never applies it to
  the accepted set. The real lists in the corpus are longer than 15 rows. Using it as a
  bound blocked the remaining rescues (DIA, PLIR, GSII, GSI1, GS11).

**Measured** with `node tools/evalParserReplay.js --json` on its default 8 roots. Census:
42 files, 42 logs, 11 logs with words, 99 captures in ground-truth logs, **12 captures
with words**, 40 ground-truth dates, 33 dates with a log, **8 dates scored**, 25 lost to
missing words, 7 never seen. *(This is a surviving sample, not a corpus-wide figure — see
§ 'The replay tool is a surviving sample'.)*

| | baseline | after the rescue | after + `TTOCQ→TQQQ` |
|---|---|---|---|
| hit / gt / pred | 53 / 89 / 57 | 59 / 89 / 63 | **59 / 89 / 62** |
| micro recall | 59.6 % | 66.3 % | **66.3 %** |
| micro precision | 93.0 % | 93.7 % | **95.2 %** |

A **corpus-wide audit** — baseline vs fixed over every word-bearing capture in the corpus,
not only the scored ones — found **10 additions, every one of them in the ground truth,
and no removals at all**: DNA ×1, GSIT ×3, PLTR ×1, QBTS ×2, RGTI ×2, TQQQ ×1.

**`TTOCQ→TQQQ` was added to the confusion table** (2026-10-29): it is a recorded misread of
`TQQQ` with no lexicon ticker within edit distance 1, so it published verbatim as a false
positive.

> **A ticker's text comes from the OCR, and `hasPriceNear` interpolates it into a
> `RegExp`.** Interpolated raw, an unbalanced `(` produced `SyntaxError: Unterminated
> group` and took down the **whole parse** — the whiteboard path reaches it through
> `acceptCandidates`, where the candidate token is *not* shape-constrained (`"1.02(-0.20"`
> is a real reading from a whiteboard frame). The ticker is now escaped
> (`escapeRegExp`), and the whiteboard call site runs the cheap shape test before building
> the pattern. Escaping also makes a dotted ticker literal: `BRK.B` no longer matches
> `BRKXB`.

### Nine more curated aliases (added 2026-10-31)

The 2026-10-29 rescue used aliases that were already recorded misreads of **2022-era**
holdings. The **2023-era** captures had their own set. Nine rows were added:

| garbled | canonical | the misread |
|---|---|---|
| `INGN` | `IMGN` | G rendered as N |
| `KOT` | `IOT` | leading I dropped, T rendered as O |
| `AQQ` | `ARQQ` | R rendered as Q |
| `GS0T` | `GSIT` | I rendered as 0 |
| `RLI` | `RGTI` | G and T rendered as L and dropped |
| `QBIS` | `QBTS` | T rendered as S |
| `ATR` | `PLTR` | P and L rendered as A and dropped |
| `A` | `AI` | single-letter read of the two-letter ticker |
| `AL` | `AI` | I rendered as L |

**Not all nine buy a hit, and this table says which do — measured, per group.**
`tools/evalParserReplay.js --drop-aliases A,B` re-scores the corpus with those rows
removed (see § 'Measuring the alias table without editing it'), so every row's worth is a
number rather than an argument. Baseline is **71/89/74** on the default roots and
**117/170/140** on the wide corpus.

*(Every number in this section is a **2026-10-31 snapshot**, taken with that day's
parser and that day's ground truth. The current figures — and the attribution of
every change since — are in § 'Filter B — the position-aware vertical bound'.)*

| rows dropped | default roots | wide corpus | what the rows are worth |
|---|---|---|---|
| *(nothing — baseline)* | 71/89/74 | 117/170/140 | — |
| `INGN`, `AQQ`, `GS0T`, `ATR` | 64/89/67 | 114/170/137 | **7 hits** / **3 hits** — four holdings recovered |
| `A`, `AL` | 66/89/69 | 113/170/136 | **5 hits** / **4 hits** — the `AI` rows, and they fire only after the left-edge column fix (see § 'The column test' below) |
| `QBIS` | 71/89/74 | 117/170/141 | **0 hits, 1 false positive** on the wide corpus — it rewrites the false positive `NBIS` into the real holding `QBTS` |
| `TTOCQ` | 71/89/**75** | 117/170/**141** | **0 hits, 1 false positive** on both — it is the `TQQQ` misread |
| `KOT`, `RLI` | 71/89/74 | 117/170/140 | **nothing at all** — the canonicals of `KOT` and `RLI` are already hits on the dates where the garbled forms occur |
| all six of the above | **59/89/62** | — | the whole gain, and it reproduces the documented "before the nine rows" figure exactly |

So **five** of the nine rows are worth a hit or a false positive today (`INGN`, `AQQ`,
`GS0T`, `ATR`, `A`, `AL`, `QBIS`, `TTOCQ` — six that move the number, and `KOT`/`RLI`
that do not). The two dead rows are kept because the misreads are real and recorded — a
row that does not fire today can fire on the next frame that reads that way.

**`A` and `AL` could not fire until the column fix, and the reason was the column test,
not the table** — § 'The column test' below has the measurement.

**Measured** with `node tools/evalParserReplay.js` (no OCR — it replays the captured probe
logs through the current parser). The baseline was reproduced by swapping the pre-change
file back in, so every column comes from the same corpus and the same command. The three
columns are cumulative: the nine rows alone, and then the left-edge column fix on top
(§ 'The column test' below):

| | before | after the nine rows | after the column fix |
|---|---|---|---|
| default roots — hit / gt / pred | 59 / 89 / 62 | **66 / 89 / 69** | **71 / 89 / 74** |
| default roots — micro recall | 66.3 % | **74.2 %** | **79.8 %** |
| default roots — micro precision | 95.2 % | **95.7 %** | **95.9 %** |
| wide corpus — hit / gt / pred | 110 / 170 / 134 | **113 / 170 / 136** | **117 / 170 / 140** |
| wide corpus — micro recall | 64.7 % | **66.5 %** | **68.8 %** |
| wide corpus — micro precision | 82.1 % | **83.1 %** | **83.6 %** |

**The default corpus gained seven hits and NOT ONE new false positive** (3 FP before, 3
after — the precision rise is the denominator growing, not the FP count falling). The wide
corpus gained three hits and **lost** one false positive. The column fix then added
**five more hits** (all `AI`), again with **no false positive added** on either corpus.

**Per date, on the default roots** — the baseline was reproduced by swapping the pre-change
file back in, so both columns come from the same corpus and the same command:

| date | before | after | what the rows recovered |
|---|---|---|---|
| `20230609` | 9/13 | **11/13** | `IMGN`, `PLTR` |
| `20230605` | 6/11 | **10/11** | `ARQQ`, `GSIT`, `IMGN`, `PLTR` |
| `20230602` | 8/12 | **9/12** | `PLTR` |
| `20230608`, `20220218`, `20230522`, `20230523`, `20220301` | unchanged | unchanged | — |

`QBTS` is **not** among the `20230602` recoveries: that date's `QBTS` was already a hit
from another capture, so the `QBIS → QBTS` row changes nothing there. These per-date
figures are for the nine rows **alone**; the column fix adds `AI` on top of them.

On the wide corpus the same rows take `20230609` from 10/13 to **12/13** and `20230602`
from 9/12 to **10/12**, and they remove one false positive (`NBIS`, on `20230608`).

**Two of the nine rows could not fire until 2026-10-31, and the reason was the column
test, not the table.** `A → AI` and `AL → AI` are recorded misreads — the captured frames
show a one- and a two-character glyph in the ticker column where the `AI` row belongs —
but the rescue never reached them. It asks whether a token is inside the column by
comparing the token's **centre** with the column's median centre, within a hardcoded
±25 px (`columnWidth = 50`, `parseChartStream.js`), and a position list is a
**left-aligned** table, so a four-character ticker's centre sits ~64 px right of a
one-character glyph's centre even though both start at the same x.

Measured on `20230609`: every ticker in the column starts at x 515–518, and the `A` glyph
starts at x 518 too — but its centre is 545 while the column's median centre is 581.5, so
`|545 − 581.5| = 36.5 > 25` and the token is rejected before the alias is ever
consulted. The same holds for `Al` on `20230608` (centre 87, median centre 125.5).

**The column test now compares LEFT edges**, and the two rows fire. See § 'The column
test' below for the fix and its measurement.

**`ATR→PLTR` is the row that depends on the order of operations.** `ATR` is on
`TICKER_BLOCKLIST` — it is the chart's own indicator label, and it is a real ticker symbol
(Aptar Group) that is never a Qullamaggie position. On the 2023-era table the row that
reads `ATR` **is** the `PLTR` row. The blocklist filter at `parseChartStream.js:1022` would
have deleted it, but the alias pass runs **before** the blocklist, so the row is rescued
instead of dropped. Removing `ATR` from the blocklist instead would publish `ATR` as a
false positive on every 2022-era layout, where the label is genuinely the indicator.

**`A` and `AL` are real-world tickers** (Agilent, Alcoa) that this project does not hold,
and neither is in the seed or the decode lexicon. So the alias cannot shadow a legitimate
reading *here* — but that is a property of the lexicons, not of the table, and it would
have to be re-checked if either lexicon ever grew a one- or two-letter ticker.

**The curated benchmark moves, and it moves twice.** A fresh EasyOCR run over the four
md5-pinned fixtures, with the **pre-alias** confusion table in place, reproduces the
documented per-case numbers **exactly** — 8/9 (2 FP), 1/1 (3 FP), 7/8 (3 FP), 7/13
(3 FP), overall **82.6 %**. The nine rows then take `dense_2023` from 7/13 to **8/13** —
the `ATR → PLTR` row fires on that frame, because a fresh EasyOCR read of it produces the
garbled `ATR` — and the column fix takes it to **9/13**, because the same read produces a
one-character glyph where the `AI` row belongs. `GSIT` and `IOT` are still **misses** on
that frame: the fresh read produces neither `GS0T` nor `KOT` there.

| | per-case | `dense_2023` | overall |
|---|---|---|---|
| before the nine rows | 8/9 (2 FP), 1/1 (3 FP), 7/8 (3 FP), 7/13 (3 FP) | 53.8 % | 82.6 % |
| after the nine rows | 8/9 (2 FP), 1/1 (3 FP), 7/8 (3 FP), **8/13** (3 FP) | 61.5 % | 84.5 % |
| after the column fix | 8/9 (2 FP), 1/1 (3 FP), 7/8 (3 FP), **9/13** (3 FP) | **69.2 %** | **86.4 %** |

**No false positive was added at any step** — the per-case false positives are 2, 3, 3
and 3 throughout.

**The table's invariants are now pinned** by `test/ocrConfusionAliases.test.js`, over
**every** row and not only the new ones:

| invariant | why |
|---|---|
| no garbled form is in the seed or the decode lexicon | an alias must not rewrite a real holding |
| every canonical is in the seed lexicon | the seed is the ALLOW list — a canonical outside it is resolved and then discarded |
| no duplicate key, no chain | the table must not resolve one read two ways, nor rescue a canonical again |

The same file pins the **behaviour**: each of the nine is rescued into its canonical when
it sits in the column, and is **not** rescued when it sits in the chart area or below the
Personal WatchList header. The two boundary assertions carry a control alias (`DIA→DNA`,
in the column in every frame) so that "the canonical is absent" cannot pass for the wrong
reason.

### Four more curated aliases, and the two lexicons (2026-11-01)

**Four more alias rows**, all from the 2022-era captures the ground-truth audit
pinned:

| garbled | canonical | the misread | date |
|---|---|---|---|
| `TCOQ` | `TQQQ` | C rendered as Q | 20220331 |
| `KVEB` | `KWEB` | W rendered as V | 20220331 |
| `KLVEB` | `KWEB` | W rendered as LV | 20220405 |
| `GGP1` | `GGPI` | I rendered as 1 | 20220405 |

Each garbled form occurs **exactly once** in the corpus, **in the position-list
column**, on a date whose pixel-verified ground truth holds the canonical and
not the garbled form; and all three of the table's invariants hold (no garbled
form is in the seed or the decode lexicon, every canonical is in the seed, no
duplicate key and no chain). The table is **32 data rows**.

**Measured, with the same replay and the same corpus as everything else:**

| | default roots | wide corpus |
|---|---|---|
| without the four rows | 75/85/76 — 88.2 % / 98.7 % | 123/168/143 — 73.2 % / 86.0 % |
| with them | 75/85/76 — 88.2 % / 98.7 % | **127/168/145 — 75.6 % / 87.6 %** |

**Four hits on the wide corpus and nothing on the default roots** — the four
garbled forms live on dates the default sample does not reach. The hit count
rises by four and the prediction count by two, so two of the four rows publish
a canonical that was already a hit on another capture of the same date.

**The seed lexicon grew by 16 pixel-verified Qullamaggie holdings.** The seed
is the **allow** list for the whiteboard path and the **match** list for the
chart-stream path, so a holding the seed does not know is either dropped or
repaired to a neighbour. The audit read 94 pinned panel crops off their
pixels, and the tickers they show had to be added:

```text
AGQ  AR  DWAC  ERX  FNGU  GGPI  GUSH  KOLD
LAC  LMT  MOS  NRGU  RSX  SWN  UPST  VERU
```

224 → 240 rows, each carrying the date it was read from and the note
"position-list pixels verified 2026-11-01". `PSX` was **kept** deliberately —
it is a real ticker (Phillips 66) and a real reading, and it is one of the
readings the 20220323 capture publishes; that capture is a garbage Tesseract
read whose false-positive set is a separate problem, recorded above.

**Measured, in isolation** (new parser, new alias rows, the old seed):

| | default roots | wide corpus |
|---|---|---|
| old seed | 78/85/80 — 91.8 % / 97.5 % | 130/168/149 — 77.4 % / 87.2 % |
| new seed | **80/85/81 — 94.1 % / 98.8 %** | **132/168/151 — 78.6 % / 87.4 %** |

**The observed list lost nine rows the audit discredited.**
`config/ticker_lexicon_observed.csv` is the "seen in a position list" list, and
it is the second half of the decode lexicon (seed + observed). Nine of its
rows were wrong, and they were wrong in two different ways:

| ticker | why it went |
|---|---|
| `CRH`, `IBKR`, `KRE`, `XLV`, `EDV` | read off the **upper watchlist widget**, not the positions table — index/ETF symbols that were never Qullamaggie positions |
| `DIDI` | a **watchlist** entry in the upper widget of the 20220318 capture (`27 of 30 Items in WatchList`) |
| `DCX` | a **misread** of `FCX` — every sibling capture of that video read `FCX` |
| `NDGU` | a **misread** of `NRGU` |
| `NUZE` | in **no** positions panel in the corpus at all |

26 → 17 rows. **Every remaining observed ticker is now also in the seed**,
which is the property the two lists exist to express: a ticker that was seen in
a position list and is not allow-listed is resolved and then **discarded** —
exactly how `SPXL` was lost for a week, and how a chart-stream reading is
repaired to a neighbouring seed ticker instead of to itself.
`test/tickerFuzzyResolve.test.js` now pins that property in place of the old
`decode.length > seed.length` assertion, which the cleanup made false.

**The blast radius was measured, and it is different for the two paths.** The
chart-stream parser reads the **seed** only (`parseChartStream.js`), so the
observed removals do not touch it at all. The whiteboard path reads seed +
observed, and its replay is **unchanged**: `node tools/evalRevere.js --replay`
still reports **94.0 % recall (140/149), 100 % precision**. The one place the
removal *helps* is the decoder: five of the repairs the `O→D` confusion row
used to make were repairs **into discredited tickers** (`DCX ← OCX`,
`NDGU ← NOGU`, and three reads targeting `DIDI`/`EDV`), so the row's gain
count fell from 38 to 33 — and the five it lost were exactly the wrong ones.
`test/lexiconVariants.test.js` no longer asserts a count that moves with the
lexicon; it asserts the property instead — that **every** gain the row adds is
a read with one of its O's read as a D.

### Two more curated aliases (added 2026-11-02)

Two rows, both **pixel-verified** before they were measured, and both found by the
same method: a garbled token in a captured frame is located on the source pixels
**before** an alias is proposed for it. The table is **34 data rows**.

| garbled | canonical | the misread | date | measured worth |
|---|---|---|---|---|
| `WHX` | `LHX` | W rendered as H | 20220412 | **+1 hit** (wide corpus), 0 FP |
| `CBO` | `CBIO` | I dropped | 20220606 | **neutral** — see below |

**`WHX → LHX` is worth a hit.** The marked token box sits precisely on the **LHX**
glyphs in the Sym column's first row of the pinned crop
`test/fixtures/qmg_ground_truth/20220412_c0.png` (panel rows LHX, LMT, URA, URNM,
WEAT, X, COPX, FCX, REGN, NUGT, JNUG; footer "11 Items in Personal WatchList").
It occurs **exactly once** in the corpus, and only `20220412` moves when it is
dropped (hit 9 → 10, missed `["LHX","LMT"]` → `["LMT"]`, false positives `[]` →
`[]`).

**`CBO → CBIO` is pixel-verified but earns nothing today — and the reason is
instructive.** The 20220606 diag capture's slot-4 token is a **genuine `I`-dropped
`CBIO`**: its glyph profile has cosine similarity **0.9990** against batch1's `CBIO`
row, against 0.73–0.81 for every other row of the same panel. It occurs exactly
once in the corpus, in the Sym column, on a date whose pixel-verified ground truth
holds `CBIO`.

**It cannot fire, because the column detector latched onto the wrong column.** On
that capture the detector reported

```jsonc
{ "column_width": 50, "dominant_x": 770, "dominant_left": 684, "in_list_token_count": 4 }
```

— the **`% Change`** column at x 684, not the Sym column at x 450 — so `CBO` was
never inside the detected column, and the alias rescue's spatial test rejected it
before the table was consulted. The capture's own reading was
`position_list = ["AI","CF","COIN","CUSS"]`.

**The row is kept anyway, on the 2026-10-31 precedent**: a recorded misread that does
not fire today can fire on the next frame that reads that way, and the misread is
real and verified. The alternative — a row that is only kept when it earns a hit —
would have discarded `KOT` and `RLI` too (§ 'Nine more curated aliases'), which are
also recorded misreads that earn nothing today.

**Measured, with the same replay and the same corpus as everything else:**

| alias table | default roots | wide corpus |
|---|---|---|
| 32 rows (before) | 80/85/81 — 94.1 % / 98.8 % | 132/168/151 — 78.6 % / 87.4 % |
| **34 rows (shipped)** | **80/85/81 — 94.1 % / 98.8 %** | **133/168/152 — 79.2 % / 87.5 %** |

The default roots do not move (neither date is in that set). The wide corpus gains
the one `WHX` hit.

**Three candidates were REJECTED, and pixel inspection is what rejected them.** Each
looked like a plausible misread from the OCR text alone:

| candidate | what it really was | how that was established |
|---|---|---|
| `CO → UCO` | a **% Change cell** read as `+0,43%` | the token sits at x 682, in the % Change column of the VLO row — not on `UCO` at all |
| `REIGN → REGN` | **chart-area ink** | the box lands near the 24.00/23.00 price labels, far from the Sym column |
| `IMG → IMGN` | the **Sym header band** | the box sits just under the "Sym" header, above the PLTR row; the IMGN row is far below in the 2023-era sidebar |

**The general lesson: the crop geometry must come from the log, and it must be
validated.** Two errors produced wrong verdicts before the geometry was right:

- **The crop region is not always the default.** `log.phash_region_fraction` records
  the region the run actually used; the 20220606 diag log used
  `{"x":0.86,"y":0.55,"w":0.14,"h":0.45}`, **not** the `0.86,0.62,0.14,0.22`
  chart-stream default. Rendering the default produced an 1187 px image against the
  log's max word bottom of 2433 — a mismatch that says the geometry is wrong.
- **The OCR image width is not `log.ocr_frame_width`.** The EasyOCR crop width is
  **1345** (fixed), whatever the source frame's width. Using the log's
  `ocr_frame_width` (1280) rendered 2314 px against a max bottom of 2419.

Both are caught by one check: **the rendered height must equal the log's max word
bottom.** With the right region and the right width the two agree to within ~1 %
(2432 vs 2419, 2435 vs 2433). A wrong geometry does not merely mis-render — it
**refutes a real misread**, which is the worst possible failure for a check whose
whole purpose is to reject false candidates.

**A 7.6 px glyph cannot be read by eye, so the `CBIO`/`CBO` question went to
arithmetic.** The CBO cell is 15.9 × 7.6 source px; a 4-glyph `CBIO` and a 3-glyph
`CBO` are indistinguishable by inspection. The **column-intensity cosine similarity**
of the two glyph profiles settles it: 0.9990 for `CBIO` against 0.73–0.81 for every
other row in the same panel. **A pixel-identity test beats a human reading of a
7.6 px glyph** — and it is the only way that row could be verified at all.

**The row-band detector needed its threshold lowered.** A first attempt at locating
the `CBIO` row used `s/29 > 60` and found only 4 row bands, so it compared
*different rows* in the two frames — batch1's `CBIO` at y 802–809 against the diag
frame's `CBO` at y 783–791 — and produced spuriously similar profiles. Lowering the
threshold to `mx*0.35` over x 1739–1769 found all 10 row bands in both frames, and
the comparison at the correct y values gave 0.9990.

### The LI row, and three more aliases (added 2026-11-02)

`LI` is the holding the corpus misreads most often. It is read as three different
things on three 2023-era dates, and **two** of the three are recoverable. The table
is **37 data rows**.

| garbled | canonical | the misread | date | measured worth |
|---|---|---|---|---|
| `V` | `LI` | L and I merged into one V glyph | 20230523 | **+1 hit** (both corpora), 1 FP removed |
| `NCH` | `FTCH` | FT rendered as N and C | 20230523 | **+1 hit** (both corpora), 1 FP removed |
| `N` | `AI` | L dropped and I read as N | 20230605 | **+1 hit** (both corpora) |

**All three rows were pixel-verified before they were proposed.** The corpus frame
`data/video_ocr_probe/batch15-v2/snapshots/revere_20230523.png` reads, in the
ticker column, `QBTS, FTCH, DNA, AI, SOUN, PLTR, APLD, IMGN, MNDY, LI, CVNA`
with the footer "11 Items in Personal WatchList". The OCR read the **LI** row as
`V` (left 97, top 1537, conf 0.108) and the **FTCH** row as `Nch`.

The third row comes from `data/video_ocr_probe/qmg-easyocr-20261017/snapshots/
qmg_20230605.png`, whose "A - Positions" panel reads, top to bottom:

```text
IMGN, ARQQ, CVNA, IOT, PLTR, GSIT, MNDY, APLD, AI, QBTS, DNA
```

The OCR read that column as `INGN, AQQ, CVNA, IOT, ATR, GS0T, MNDY, APLD, N,
OBTS, DNA` — the **AI** row came through as a bare `N`. The repair pass cannot
reach it: it skips tokens shorter than two characters, and the single letters it
does accept are the seed's own `U`, `X` and `P`. `N` is in neither lexicon, `AI`
is in the seed, and the table has no row keyed `N` and no canonical `N` — so the
row is legal on every invariant.

**`AI` is now the canonical of three rows** — `A → AI`, `AL → AI` and `N → AI`.
The 2023-era sidebar's two-character tickers lose their first glyph in three
different ways, and each row is a recorded misread against a real frame.

**`U → LI` was rejected, and the invariant is why.** The 20230522 capture reads the
same LI row as a plain `U` — and `U` is a **seed ticker** (`config/ticker_lexicon_seed.csv`
row 85) and a **genuine holding on 20221117**, in all three of that date's captures.
An alias row whose garbled form is in the lexicon rewrites a real holding, which is
exactly what the table's "no confusion row shadows a real ticker" invariant forbids.
So the misread has two spellings in the corpus (`V` and `U`) and **only one of them
may be rescued**. `NCH` is in neither lexicon and `FTCH` is in the seed, so that row
is legal.

**Measured, with the same replay and the same corpus as everything else:**

| alias table | default roots | wide corpus |
|---|---|---|
| 34 rows (before) | 80/85/81 — 94.1 % / 98.8 % | 133/168/152 — 79.2 % / 87.5 % |
| 36 rows (`V`, `NCH`) | 82/85/82 — 96.5 % / 100 % | 135/168/153 — 80.4 % / 88.2 % |
| **37 rows** | **83/85/83 — 97.6 % / 100 %** | **136/168/154 — 81.0 % / 88.3 %** |

Only **20230523** and **20230605** move: 9 of 11 with one false positive becomes
**11 of 11 with none**, and 10 of 11 becomes **11 of 11**. The default roots reach
**100 % precision** for the first time. No false positive was added on either corpus.

**The table is now 39 rows**, and the parser has changed since — the column gate
now admits a row on the list's own row stack, not only on price-alignment. The
current figures, and the attribution of both, are in § *The column gate —
price-alignment was the wrong evidence*. The 39th row came out of a production
scan rather than the replay corpus — see § *The 2023-era production smoke scan*.

**The two LI readings that stay missed are OCR losses, and they are not reachable by
any alias row.** 20230522 reads the LI row as a plain `U` (the invariant above), and
20230518 — a garbage Tesseract read whose ticker column reads `PTR, ~u, ~~, SHOP,
MNO, IMG, [TT]` — reads the LI row as `~u`, which the rescue strips to `U` before it
looks the table up, so it is the same forbidden row. Reaching either one would need a
**different mechanism** (a layout-scoped table, or a lexicon-constrained single-letter
rule that can tell the 2022-era `U` holding from the 2023-era `LI`), not another row.
A wrong holding in a portfolio report is worse than a missing one, so both stay missed.

<!-- moved verbatim from CLAUDE.md lines 5222-5342 (6858bf3) -->
### Measuring the alias table without editing it (2026-10-31)

`config/ticker_ocr_confusions.csv` is **shared** — every tool in the tree reads it — and
it was measured by *editing it*: delete the row, run the replay, put the row back. Two
measurements in the same working tree therefore raced each other, the table flipped
between its 20-line and 29-line forms mid-measurement, and a wrong "before" column was
reported once as a result. A reviewer working the same way reported that the `A → AI`
and `AL → AI` rows "never fire" — a conclusion that was true of the parser as it was
**before** the left-edge column fix and false of the parser as it is now.

The alias table is now selected by **path** (`setOcrConfusionCsvPath()` in
`src/parse/parseChartStream.js`), and the module-level cache is keyed by the **resolved
path**, so two tables can be used in one process in either order.

```bash
# Score the corpus with the shipped table (the default).
node tools/evalParserReplay.js

# Score it with some rows removed -- nothing on disk is touched.
node tools/evalParserReplay.js --drop-aliases A,AL
node tools/evalParserReplay.js --drop-aliases INGN,AQQ,GS0T,ATR

# Score it against a table of your own.
node tools/evalParserReplay.js --confusion-csv path/to/table.csv
```

`--drop-aliases` builds the modified table in a **temporary file** and points the parser
at it; `config/ticker_ocr_confusions.csv` is never edited, so two measurements cannot
race each other any more. Every run prints the row count it used and what it dropped:

```text
alias table      : 28 rows from ...\config\ticker_ocr_confusions.csv
alias table      : 26 rows from ...\config\ticker_ocr_confusions.csv  (dropped: A AL)
```

An unknown `--flag` is a **usage error** (exit code 2), not a silent root. Pinned by
`test/aliasTableOverride.test.js` — the shipped table is what the parser uses by
default, a dropped row stops rescuing, the shared config file is **byte-identical**
after an override, restoring brings the rescue back, and an arbitrary table can be
selected by path. The measured *effect* of the rows is not pinned there: the replay
corpus is untracked, so a fresh clone has no probe logs to score.

### The column test

The curated-alias rescue asks one question: **is this token inside the position-list
column?** It used to ask it by comparing the token's **centre** with the column's
**median centre**, within a hardcoded ±25 px (`columnWidth = 50`).

**That test is wrong for a left-aligned table.** Every ticker in a position list starts
at the same x no matter how many characters it has, so a short ticker's *centre* drifts
left of the column's median centre even though its *left edge* is identical. Measured
on the real `20230609` capture: every ticker in the column starts at x 515–518, and the
one-character `A` starts at x 518 too — but its centre is 545 against a median centre
of 581.5. `|545 − 581.5| = 36.5 > 25`, so the token was rejected **before the alias was
ever consulted**. The same holds for `Al` on `20230608` (centre 87, median centre
125.5). That is why the `A → AI` and `AL → AI` rows could not fire.

**The fix compares LEFT edges.** `identifyPositionListColumn` now also reports
`dominantColumnLeft` — the median left of the column's *own* members — and the rescue
accepts a token when

```js
Math.abs(tokenLeft - dominantColumnLeft) <= columnWidth / 2
  || Math.abs(center - dominantColumnX) <= columnWidth / 2
```

The centre test is kept as an **alternative, not a replacement**. These tables are
left-aligned, but a right-aligned or centred layout is judged by its centres, and the
union of the two tests cannot reject a token the old gate accepted. The two rows fire
on the first clause.

**Measured over the replay corpus** (`node tools/evalParserReplay.js`, no OCR):

| corpus | before | after | predictions | false positives |
|---|---|---|---|---|
| default (8 roots) | 66 / 89 — 74.2 % | **71 / 89 — 79.8 %** | 69 → 74 | **3 → 3** |
| wide | 113 / 170 — 66.5 % | **117 / 170 — 68.8 %** | 136 → 140 | **23 → 23** |

Every gain is `AI`. **No date lost a holding, and no false positive was added** on
either corpus — the precision rise (95.7 % → 95.9 %, 83.1 % → 83.6 %) is the
denominator growing, not the FP count falling.

**Three ways to test "is this token in the column", and they are not the same test.**
Measured on both corpora, with the parser recompiled for each variant and the same
command:

| the test | default roots | wide corpus |
|---|---|---|
| left edge vs the column's **median left** (shipped) | **71 / 89 — 79.8 %** | **117 / 170 — 68.8 %** |
| the token's **box overlaps** the column's x-window | 71 / 89 — 79.8 % | 117 / 170 — 68.8 % |
| left edge vs the column's **median centre** | 57 / 89 — 64.0 % | 111 / 170 — 65.3 % |

The first two are **indistinguishable** on this corpus — a token's left edge in the
column's left edge is the same statement as its box overlapping the column's window,
for a table whose rows all start at the same x. The **third** is the one that looks
like "the left-edge test" but is not the same thing: it compares the token's left edge
against the column's median **centre**, which is off by half a token's width and
therefore rejects real holdings. **Do not substitute it for the shipped test.**

The shipped test is the **narrower** of the two equivalent ones (it does not admit a
token whose box merely grazes the column's right-hand edge), which matters because
`A` and `AL` are bare strings a chart annotation could plausibly produce and neither
is in the seed lexicon — so there is no lexicon shadowing to stop a stray `A` from
becoming `AI`. The corpus's `A`/`Al` tokens are chart ink, none of them in the
position-list column, so no firing occurs today; **re-run the false-positive audit
whenever the corpus grows or the column detector changes.**

The corpus is untracked, so those numbers cannot be asserted by a test. What *is*
assertable is the parser's behaviour on the geometry, and that is what
`test/chartStreamColumnTest.test.js` pins: the one-character token **is** rescued into
`AI` and its garbled form is not published; the column reports `dominant_left`; and a
short token in the **chart area** or **below the Personal WatchList header** is still
not rescued.

**One thing the replay cannot measure.** The alias output feeds the **frame-selection
score** (`src/ocr/ocrImage.js` → `chartStream.position_list.length` →
`tools/scanVideoWithOcr.js`), so a rescued alias can also change *which* frame the
prefilter picks. The replay re-parses captured logs and never re-runs the prefilter,
so that effect is invisible to it. It is a real effect, and it is the reason a
re-scan can score differently from a replay of the same video.

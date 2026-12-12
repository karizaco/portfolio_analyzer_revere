# Chart-stream OCR: Filter B, the column gate and the panel count

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `src/parse/parseChartStream.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 5343-5671 (6858bf3) -->
### Filter B — the position-aware vertical bound (2026-11-01)

Filter B is the filter that decides **which of the accepted tickers are actually
positions**, as opposed to chart ink that happens to be a lexicon ticker.

**The defect it replaces was a unit error.** The old rule was a window around the
median of the accepted tickers' bbox centres:

```js
yMin = yMedian - 8 * lineHeight;   // lineHeight = the median word HEIGHT
yMax = yMedian + 8 * lineHeight;
```

The intent was **eight ROWS** either side of the median, but `lineHeight` is the
median word **height** — ~54 px in the 5×-scaled EasyOCR crop — where a row is
~90 px. So the window spanned only ~4.8 rows either side, and it **clipped the
first and last row of any list longer than about nine rows**. Measured
corpus-wide, that window dropped **50 ground-truth holdings**.

**The rule now is the list's OWN ROWS.** A position list is a contiguous vertical
stack of rows at a constant pitch, and that stack — not a window around a median
— is what a position-aware filter has to be built on. `selectPositionListRun()`
(`src/parse/parseChartStream.js`) finds it:

1. group the column's candidate words into **rows** by their OCR `line` — two
   words on one line are one row (a ticker and its price), and counting them
   as two rows halves the pitch estimate;
2. estimate the **pitch** as the *quartile* of the inter-row gaps, not their
   median — one wide separation (the gap between two panels) drags a short gap
   list's median into the space *between* the two clusters;
3. split the rows into **runs** wherever the gap exceeds `pitch ×
   POSITION_LIST_ROW_GAP_LIMIT`;
4. take the **longest run** as the list, breaking a tie by the number of
   price-aligned rows it contains.

A ticker is then a holding when **one of its OCR occurrences** sits on one of
the run's rows. "One of" matters: `tickerWordsMap` keeps **every** occurrence
of a token, where `tickerWordMap` keeps only the **first**. A ticker read both
on its own row and again in a widget above it is a holding — the first
occurrence alone would lose it, and the "first occurrence" variant also
resurrected the `TT` false positive on 20230518.

**The panel's own upper bound is the second half of the rule.** Nothing above the
"A - Positions" header is a position, whatever the run says. A token **every one
of whose occurrences** is above the header is rejected — which is what separates
a scanner panel sitting above the list (`TAN` on 20230523, `BABA` and `HAL` on
20230602) from the list itself. The bound is applied to **every** token, not
only to the ones the run rejected; the measured corpus totals are identical
either way, and the stronger statement is the simpler one.

**`POSITION_LIST_ROW_GAP_LIMIT = 3.5` and not 2.5.** Measured on the corpus: a
list row the OCR read as a bare digit (a row read as "4") leaves a **272 px
hole = three pitches**, and a 2.5-pitch limit split the run there and dropped
the real holding `PLTR` above the hole. The 3.5-pitch limit keeps the run
whole. The limit is safe because the Positions header is an **independent**
upper bound — a token every one of whose occurrences is above that header is
rejected whatever the run says — and the measured corpus totals are identical
at 2.5 and at 3.5.

**The legacy window survives only as the fallback.** A frame whose column could
not be identified has no rows to test against, and the old `yMedian ±
8·lineHeight` window is all that is left. The diagnostic says which rule
applied: `bbox_filter.rule` is `list_rows` or `y_window`.

**One alternative was measured and rejected.** Letting the filter fall back to
the legacy window for a token that is *off* the column scored 130/168 (77.4 %)
on the wide corpus, against 128/168 for the shipped rule — but at **85.0 %
precision against 85.9 %**. It reintroduces the y-window's known defect and
admits chart-area ink, so it was rejected on principle rather than on the
totals.

**Measured with the no-OCR replay** (`node tools/evalParserReplay.js`; hit /
ground-truth / predicted, then micro recall and precision). **Both columns use
the same config files**, so the difference is the rule and nothing else:

| corpus | legacy window | the list's own rows |
|---|---|---|
| default (8 roots) | 75/85/76 — 88.2 % / 98.7 % | **80/85/81 — 94.1 % / 98.8 %** |
| wide (17 dates) | 123/168/143 — 73.2 % / 86.0 % | **128/168/149 — 76.2 % / 85.9 %** |

**The whole change set, attributed.** Every row below is a measured replay of
the same corpus; the configs differ only where the column says so:

| config | default roots | wide corpus |
|---|---|---|
| `HEAD` — everything as committed | 72/85/74 — 84.7 % / 97.3 % | 120/168/140 — 71.4 % / 85.7 % |
| HEAD parser + the new lexicons and alias rows | 75/85/76 — 88.2 % / 98.7 % | 127/168/145 — 75.6 % / 87.6 % |
| HEAD parser + the new lexicons, alias rows **dropped** | 75/85/76 — 88.2 % / 98.7 % | 123/168/143 — 73.2 % / 86.0 % |
| **new parser** + the new lexicons, alias rows dropped | **80/85/81 — 94.1 % / 98.8 %** | **128/168/149 — 76.2 % / 85.9 %** |
| new parser + the **old** seed, new observed + alias rows | 78/85/80 — 91.8 % / 97.5 % | 130/168/149 — 77.4 % / 87.2 % |
| new parser, new lexicons, alias rows up to 2026-11-01 | 80/85/81 — 94.1 % / 98.8 % | 132/168/151 — 78.6 % / 87.4 % |
| **shipped** — plus the two 2026-11-02 alias rows | **80/85/81 — 94.1 % / 98.8 %** | **133/168/152 — 79.2 % / 87.5 %** |
| **shipped** — plus the two 2026-11-02 `LI`/`FTCH` rows | **82/85/82 — 96.5 % / 100 %** | **135/168/153 — 80.4 % / 88.2 %** |
| **shipped** — plus the 2026-11-02 `N → AI` row | **83/85/83 — 97.6 % / 100 %** | **136/168/154 — 81.0 % / 88.3 %** |
| **shipped** — plus the column gate's row-stack evidence and the one-glyph rule | **83/85/83 — 97.6 % / 100 %** | **148/168/166 — 88.1 % / 89.2 %** |

So the three changes are separable and each one earns its place:

| change | default roots | wide corpus |
|---|---|---|
| **Filter B** (row 4 vs row 3) | **+5 hits** | **+5 hits** |
| the **four alias rows** (row 2 vs row 3) | nothing | **+4 hits** |
| the **16 seed rows** (shipped vs row 5) | **+2 hits** | **+2 hits** |
| the two 2026-11-02 `LI`/`FTCH` rows | **+2 hits** | **+2 hits** |
| the 2026-11-02 `N → AI` row | **+1 hit** | **+1 hit** |

**Per date, with the rule in isolation** (the legacy window against the list's
own rows, the same config files on both sides):

| corpus | date | before | after | what moved |
|---|---|---|---|---|
| default | 20230523 | 7 hits | **9 hits** | `CVNA`, `DNA` recovered |
| default | 20230602 | 10 hits | **12 hits** | `CVNA`, `QBTS` recovered |
| default | 20230609 | 12 hits | **13 hits** | `MNDY` recovered |
| wide | 20230523 | 7 hits | **9 hits** | `CVNA`, `DNA` recovered |
| wide | 20230602 | 11 hits | **12 hits** | `CVNA` recovered |
| wide | 20220412 | 7 hits | **9 hits** | `URA`, `X` recovered |
| wide | 20220330 | 2 hits | 3 hits | `FCX` recovered |
| wide | 20220405 | 7 hits | 8 hits | `CWEB` recovered |
| wide | **20220323** | 6 hits | **4 hits** | **loses `URNM` and `X`** — the column detector latched onto the **wrong column** in a garbage Tesseract capture, and swaps the false positives `BE`/`MN` for `PSX`/`THERA` |
| wide | **20230518** | 7 hits | 7 hits | **gains the false positive `TT`** — a misread row of a real holding on a garbled capture |

**Two regressions, both recorded rather than hidden.** `20220323` is the one
date the rule costs: the capture is a garbage Tesseract read, the column
detector latches onto the wrong column, and the run that is found is the
wrong stack. `20230518` gains one false positive and no holding — the `TT` is
a misread row of a real holding.

**The diagnostic** is `bbox_filter`:

```jsonc
{ "rule": "list_rows",                       // or "y_window"
  "list_rows": { "rows": 13, "members": 13, "top": 715, "bottom": 931,
                 "pitch": 18, "runs": 1, "positions_header_y": 690 },
  "y_median": 823, "line_height": 30, "y_min": 583, "y_max": 1063,
  "rejected_count": 2, "rejected_tickers": ["NVDA"] }
```

**The env switches are gone.** `CHART_STREAM_FILTER_B` and
`CHART_STREAM_RUN_SPLIT` existed only while the rule was being measured; both
are removed, and the temporary `colx` branch with them. The rule is now the
only behaviour.

**Pinned by `test/chartStreamFilterB.test.js`** — five tests on the geometry: a
twelve-row list keeps its first and last row; a chart-area token on the list's
own lines is rejected; a ticker above the Positions header is rejected; the
filter reports `rule: 'list_rows'` and the run's row count and pitch; and a
frame with no identifiable column falls back to `rule: 'y_window'`. **Three of
the five fail against the legacy parser**, so the test has teeth. The corpus is
untracked, so the replay numbers cannot be asserted there — only the parser's
behaviour on the geometry can.

### The column gate — price-alignment was the wrong evidence (2026-11-02)

The gate that decides "is this token a position?" was using **price-alignment**
as its membership test: a token belonged to the column if some row of the
column had a **readable price** beside it. That is a **proxy** for column
membership, and it is wrong whenever the price cell is garbled — which is
exactly when the ticker cell is *most* likely to be read perfectly.

Measured on the 20220330 capture: NFLX, REGN, COPX and NUGT are read
perfectly (conf 0.92, 0.96, 0.51, 0.50) and sit at x 711-714, exactly where
every other ticker in the column sits — but their price cells read `"0s63
~0383"`, `"C00 08re"`, `"~00r ~0229"` and `"30.1933| ~0583"`, none of which
passes the strict price-word filter. So the four left the price-aligned
subset, the gate rejected them, and the holding was lost **before Filter B** —
which tests row-stack membership and would have kept all four — ever saw them.

**The row stack is the better evidence, and the parser already computes it.**
Filter B asks exactly this question of the accepted set; the gate asks it
first, so the answer has to exist first. The gate's membership is now the
**union** of the two:

| evidence | what it is | what it misses |
|---|---|---|
| price-aligned column members | the column's rows with a readable price | every row whose price cell was garbled |
| the list's own rows | `listRun` — the position list's contiguous row stack | nothing; it is the list itself |

**The union is used for the GATE only.** The accept-as-read branch stays on
the price-aligned set, because a row-stack member can be a header word rather
than a holding — the 20220330 run contains the "Sym" header, and admitting it
verbatim would publish a false positive.

**A run-only member has to be vouched for by the LEXICON.** `hasPriceNear`
scans the **entire flattened OCR text**, so a ticker at the end of one line
happily matches a price at the start of the next — it fires on nearly every
token, and it says nothing at all about a row whose price cell was garbled.
Left to itself it published `OI` on 20220412: a 0.076-confidence garbage read
of the LMT row. The curated rescue cannot fix that one, because `OI` is not a
recorded misread of anything. So a token the row stack admitted and
price-alignment did not is accepted only if the **lexicon** knows it.

**The curated rescue still reaches the cells the gate drops.** It works on the
words themselves, so the run-only members it should reach — `WHX` on 20220412
and `A` on 20230522, neither in the lexicon — are rescued after the loop.

**`OI` is now a recorded misread.** The three-glyph LMT cell of 20220412 was
read as two glyphs; the token sits exactly in the Sym column (`OI@719+100`,
against `WHX@718`, `URA@720`, `URNM@720`, `WEAT@718`, `X@719`, `COPX@717`),
the panel's second row is `LMT`, and `OI` occurs **exactly once** in the
corpus. The table was **38 data rows** at that point; it is **39** now — see
§ *The 2023-era production smoke scan*.

#### The one-glyph column rule

A one-glyph cell is ambiguous: it is either a genuine one-letter ticker or a
multi-glyph cell the OCR collapsed into one glyph. **The shape cannot tell the
two apart** — `X` (a real holding on 20220301, 20220323 and 20220412) and `U`
(the LI row of 20230522) are both one glyph about 42 px wide, at the same left
edge of the Sym column, and `X` reads at conf 0.98 while `U` reads at 0.62.

**The column settles it, by its own consistency.** Only four US tickers have a
single letter (F, T, V, X), so a position list holding **two** of them is far
less likely than a panel that collapses two cells — and a panel that collapses
one cell is likely to collapse another. **A column with a second one-glyph
read has demonstrated that it collapses cells, and none of its one-glyph reads
can be taken at face value.**

Measured on the replay corpus, the one-glyph run-only class is **five**
readings:

| token | date | conf | one-glyph members of its column | verdict |
|---|---|---|---|---|
| `X` | 20220301 | 0.980 | 1 | hit |
| `X` | 20220323 | 0.963 | 1 | hit |
| `X` | 20220412 | 0.914 | 1 | hit |
| `U` | 20230522 (two captures) | 0.616 / 0.743 | **2** | false positive |

The rule keeps the three `X`s and drops the two `U`s. **Confidence cannot do
this job**: `U` reads at 0.616 on one capture and 0.743 on the other, so any
threshold low enough to catch it also catches the 0.534-confidence `QBTS` hit
on 20230602 — and the corpus mixes OCR engines, whose confidence scales are
not comparable anyway.

**There is no price-aligned escape hatch, and it is worth saying why.** The
column detector measures a cell's **centre**, and in a left-aligned table a
one-glyph cell's centre sits ~44 px left of a four-glyph cell's — outside the
detector's ±25 px column window. **A one-glyph token can never be
price-aligned**, so the row stack is the *only* evidence that admits it, and
this rule is the only thing that decides its fate.

**The curated rescue still reaches the cells the rule rejects**, because it
works on the words: the collapsed AI row of 20230522 (`A`) is still rescued to
`AI` after the loop. What it cannot reach is the collapsed LI row (`U`),
because `U` is a genuine ticker — a holding on 20221117 — and the alias
table's invariant forbids a row that would rewrite it. **That row stays
missed**, which is the project's own preference: a wrong holding in a
portfolio report is worse than a missing one.

#### Measured

Same corpus, same command, the same configs on both sides — the difference is
the parser and the one alias row. The three rows are cumulative.

| | default roots | wide corpus |
|---|---|---|
| **before** — `HEAD` plus the alias rows | 83/85/83 — 97.6 % / 100 % | 136/168/154 — 81.0 % / 88.3 % |
| **the gate's row-stack evidence** | 83/85/84 — 97.6 % / 98.8 % | 148/168/167 — 88.1 % / 88.6 % |
| **after the one-glyph rule** | **83/85/83 — 97.6 % / 100 %** | **148/168/166 — 88.1 % / 89.2 %** |

**+12 hits on the wide corpus, +1 net false positive, and not one date
regressed.** The four dates that moved: `20220323` 4 → 9 hits, `20220330`
3 → 7, `20220406` 4 → 6, `20220412` 10 → **11 of 11**.

The gate change brought **two** false positives with its twelve hits: `OI` on
20220412 and `U` on 20230522. `OI` was removed by the lexicon-vouching rule
and the `OI → LMT` alias row; `U` by the one-glyph rule. The one-glyph rule
moved **the whole corpus by exactly one row** — the `U` came off 20230522 and
nothing else changed, on either corpus (a JSON diff of the two replays, not an
estimate).

Pinned by `test/chartStreamOneGlyphColumn.test.js` — five tests: a lone
one-glyph holding is published; a one-glyph read is dropped when the column
holds another one-glyph read; the curated rescue still reaches the cell the
rule dropped; the rule is the column's **count** and not the token's
**confidence** (a 0.05-confidence read in a one-one-glyph column is published,
a 0.99-confidence read in a two-one-glyph column is not); and a one-glyph
read is never price-aligned, so the rule is its only guard.

### The panel counts its own rows

The positions panel prints its **own row count** in its footer:

```text
N Items in Personal WatchList          the whole list
1 Item in Personal WatchList           singular when the total is one
K of N Items in Personal WatchList     a row is selected; K is that row's
                                       INDEX, not a scroll range
```

**N is the number of rows ON SCREEN.** The panel is not scrolled, so all N rows
are visible at once — which makes N an **independent check** on a reading: a
reading with a different number of tickers has provably dropped a row or
invented one. The ground-truth audit had to discover this by hand, reading
every pinned crop and comparing it with its footer; as a parser diagnostic, it
travels with every capture instead.

Two rules keep the check honest, and both are traps the audit paid for:

- **N is the digit immediately before "Item(s)"** — so "5 of 7 Items" gives
  **7**, the total, and not 5, the selected row's index. The singular form
  ("1 Item") is read too.
- **The footer must be BELOW the positions header.** "Personal WatchList" does
  **NOT** identify the panel: the 2022-era frame carries three right-hand
  widgets and **two** of them print that wording, and the plain
  "N Items in WatchList" form belongs to the middle screener. The "A - Positions"
  header is the only thing that tells them apart — the wording cannot.

**The count is REPORTED, never acted on.** `readPanelRowCount()`
(`src/parse/parseChartStream.js`) returns it, the parser publishes
`panel_count` / `panel_count_delta` / `panel_count_footer`, and the scan tool
propagates them into the probe log. Nothing truncates a reading to fit it —
because a count misread **low** would truncate a correct reading, and that is
exactly the case where acting on it would do the most damage. A wrong holding
in a portfolio report is worse than a missing one, and so is a missing holding
caused by a bad count.

Pinned by `test/chartStreamPanelCount.test.js` — ten tests on the rules above,
including the two traps (the "K of N" form and the footer above the header).

### Diagnostic fields exposed

- `chart_stream.column_filter` — `dominant_x`, `column_width`, `in_list_token_count`, plus
  `column_is_price_aligned`, `column_token_count`, `column_gate_active`
- `chart_stream.tickers_rejected_list` — first 30 rejected tokens
- `chart_stream.position_list` — accepted tickers after per-frame parse
- `merged_position_list` — multi-frame clusterer output (dominant for EasyOCR runs)
- `merged_raw_token_clusters` — per-cluster diagnostics: `{canonical, members, frequency, frameCount}`

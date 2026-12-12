# The Qullamaggie ground truth, verified against its pixels

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `tools/checkGroundTruthConsistency.js`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 6242-6818 (6858bf3) -->
## The Qullamaggie ground truth, verified against its pixels (2026-11-01)

`data/qmg_ground_truth.json` was a HAND-MADE reading of a TradingView positions
panel. For months nothing compared it to the images it was read from, so eight
classes of defect survived:

| class | what it is |
|---|---|
| a **misread ticker** | one ticker read as another while every sibling capture of the same video read it correctly |
| a **missing capture** | the frame exists and was never recorded |
| a **wrong anchor** | a capture index that names a different frame in a different run |
| a **wrong widget** | a reading taken off the *watchlist* instead of the positions table |
| a **duplicate top-level key** | a date present twice in the file, where `JSON.parse` silently keeps one copy |
| a **copied column** | one capture's reading copied across every capture of the date, so a list that really changed inside the video is invisible |
| a **partial reading** | the OCR's output for a *crop*, recorded as if it were the panel's rows |
| a **dropped row** | the panel's first ticker left out — the count invariant only sees it once the panel's own footer has been read independently |

This section records the invariant that makes those detectable, the tooling that
enforces it, and what the corrections did to the numbers.

**The audit was done in three passes.** The first covered 26 captures across 10 of
the 42 dates; the second widened it to **48 captures across 14 dates**; the
third (the *wave-2* pass) widened it again to **94 captures across 40 dates**.
The second pass found three classes the first one could not, and overturned one of
the first pass's conclusions, because the first pass had only read the captures
whose panels were *consistent* — a copied column and a partial reading are both
perfectly self-consistent, and only a sibling capture that says otherwise
exposes them. The third pass found two more — a copied column and a
**mis-anchored capture** — and **reverted three of its own tentative
corrections** once the anchoring rule below was applied to them.

### The panel prints its own row count

The positions panel's footer reads one of three forms:

```text
N Items in Personal WatchList          the whole list
1 Item in Personal WatchList           singular when the total is one
K of N Items in Personal WatchList     a row is selected; K is that row's
                                       INDEX, not a scroll range
```

**N is the number of rows ON SCREEN.** The panel is not scrolled — all N rows
are visible at once. The invariant is therefore:

```text
panel_count == number of visible rows == |tickers|
```

A capture listing more tickers than the panel counts is wrong; one listing
fewer is missing a holding. The footer text is recorded verbatim in the
manifest and the count is parsed back out of it, so a typo in either field is
caught.

**The plural follows the TOTAL, not the selected row.** `"1 of 1 Item in
Personal WatchList"` is singular because the total is one.

### "Personal WatchList" does NOT identify the positions table

This is the trap, and it cost the ground truth two dates.

The 2022-era frame carries **three** right-hand widgets, and **two** of them
print "Personal WatchList":

| widget | title | footer | rows (20220301 c0) |
|---|---|---|---|
| top | `1 - WL` | `8 Items in Personal WatchList` | LI, TSLA, SQ, DWAC, GOLD, SOXL, RSX, SBRCY |
| middle | `S - A Scan` | `3 Items in WatchList` | OSH, LPSN, NVAX |
| bottom | `A - Positions` | `5 of 7 Items in Personal WatchList` | GUSH, ERX, NUGT, COPX, FCX, X, MP |

The plain `N Items in WatchList` form (no "Personal") belongs to the **middle**
screener panel. The **upper** widget says "Personal WatchList" as well, with its
own count — so the footer's wording cannot say which panel a reading came from.

**The positions table is identified by its TITLE** (`A - Positions` — and the
`position_table` reader's `POS` discriminator) **and by being the bottom
widget.**

**And the count invariant does not catch a wrong-widget reading.** The wrong
widget prints its own count just as faithfully as the right one, so a reading
taken off the watchlist satisfies `panel_count == |tickers|` perfectly. The
panel has to be identified by eye — so every manifest case now records the
widget it was read from (`panel: "positions"`), and the checker enforces it.

### A capture index is RUN-RELATIVE

`qmg_<date>_<n>.png` holds a **different image in every run directory** — the
same file name in `qmg-easyocr-20261011` and in `qmg-1080p-batch2` is a
different frame. A capture index identifies a frame only together with the run
directory, so the manifest carries both (`run` and `source`).

Three dates were anchored wrongly, in three different ways:

- **20220218** — captures 0 and 1 were **swapped**. The ground truth had the
  ROKU-first frame as capture 1 and the UPST-first frame as capture 0; the
  pixels say the opposite.
- **20220406** — the ground truth's capture order is the **reverse** of the
  1011 run's file order: the eight-row frame that carries `LMT` is capture 0 in
  that run and capture 2 in the ground truth. The ticker lists were right; only
  the anchoring was ambiguous.
- **20220429** — the three captures span **two runs**. Capture 2's five rows
  exist only in the 1017 run (the batch2 run's capture 2 shows `SWN`, not `X`).

### A date key can cover MORE THAN ONE VIDEO

`20220606` is not one recording. The `qmg-1080p-batch1` run holds **three**
probe logs for that date, under three different YouTube ids
(`aaIlqb7HUJQ`, `Axs8VyUKFRk`, `ST8lvpOVjeM`), and the snapshot directory
holds **twelve** files for it — of which the three logs reference nine, and
three (`_4`, `_5`, `_6`) are in the directory with no log pointing at them.

The twelve captures show **three different position lists**, not one:

| panel | rows | captures | footer |
|---|---|---|---|
| `GOVX, LABU, UCO, ALB, CBIO, VLO, TNA, NFLX` | 8 | 0, 1, 2, 3, 6, 9 | "8 Items in Personal WatchList" |
| `BOIL, LABU, UCO, ALB, CBIO, VLO, TNA, NFLX` | 8 | 4, 7, 10 | "4 of 8 Items in Personal WatchList" |
| `LABU, TNA, NFLX, VLO, CBIO, UCO, SIGA` | 7 | 5, 8, 11 | "2 of 7 Items in Personal WatchList" |

The ground truth had given **all twelve** the first list.

**The panels repeat with period three**, so a capture index counted *flat over
the file names* and one counted *per upload* name the same panel — they differ
only in which FILE an index points at. The manifest asserts the flat mapping,
because the GT's capture keys are flat.

**A date's ground truth is the UNION over its captures**, and the union is what
the replay tool scores against. So the union of 20220606 is ten holdings, not
eight — and a date key that covers several videos still has one union.

### The position list changes DURING the session

`20220427` grows while the video runs. The timestamps are monotonic inside each
upload, and the row count rises with them:

| time | rows | holdings |
|---|---|---|
| 15:26–15:27 | 4 | `TSLA, BOIL, WEAT, KOLD` |
| 15:32–15:35 | 4 | `TSLA, BOIL, WEAT, KOLD` (+ `KWEB` at 15:35) |
| 15:36–15:37 | 5–6 | `TSLA, BOIL, WEAT, KOLD, KWEB, CWEB` |

So the day's union is **six** holdings, and no single frame shows more than six.
The same file name in two runs is also two different images here: the batch2
run's `qmg_20220427.png` (md5 `95ad5b82`) and the 1011 run's file of the same
name (md5 `b6951857`) are four-row panels from different moments.

### Where the reading came from

The ground truth was transcribed by hand from a **review page**, and the review
page is where the defects entered:

- `data/video_ocr_probe/crops-for-review/review.html` — the original hand
  reading. **Untracked** (the whole `data/video_ocr_probe/` tree is gitignored),
  so it is local-only evidence and cannot be re-read on a fresh clone.
- `tools/qmg_snapshot_review.html` — **tracked**, and it carries a `gtTickers`
  column. For 20220606 that column holds three *different* readings
  (`GOVX…`, then `BOIL…SIGA`, then `BOIL…`) repeated once per upload — so the
  **difference was already visible in the review page**, and the ground-truth
  file flattened it into one list for all twelve captures.

That distinction matters, because the review page's own `_2` reading for
20220606 (`BOIL, LABU, UCO, ALB, CBIO, TNA, NFLX, SIGA`) is a **mixture** of two
of the three real panels — a hand reading that mixed two moments. Reading the
pixels is the only thing that settles it.

### What the audit changed

Every pinned capture was read off its crop and compared against the panel's own
footer. The figures below are the date-level GT **unions** — the denominator
the replay tool scores against.

**First pass — eight dates moved:**

| date | before | after | what moved |
|---|---|---|---|
| `20220218` | 11 | 10 | `DCX` was a misread of `FCX`; captures 0 and 1 were swapped |
| `20220222` | 8 | 7 | `NDGU` was a misread of `NRGU` |
| `20220301` | 11 | 8 | the reading was **not the positions table** (below) |
| `20220302` | 7 | 8 | ditto — `EDV` out, `GUSH` and `RSX` in |
| `20220406` | 8 | 8 | re-anchored to the runs that hold the frames; the lists never changed |
| `20220429` | 5 | 6 | `UCO` was missing from every capture |
| `20220606` | 9 | 8 | `BOIL` was a misread of `GOVX` — **and this was wrong; see the second pass** |
| `20221104` | 1 | 1 | capture 1 was **absent**, though the snapshot exists |
| `20230518` | 7 | 8 | `CVNA` was missing |

**20220301 is the one that matters most**, because its old reading was not a
miscount — it was **a different panel**. The old capture listed 11 tickers:
`IBKR, CRH, XLV, KRE, MP, NUGT, EDV, RSX, FCX, VLO, COPX`. The positions table
for that video holds `{GUSH, ERX, NUGT, COPX, FCX, X, MP, RSX}` — so six of the
old tickers (`IBKR`, `CRH`, `XLV`, `KRE`, `EDV`, `VLO`) are in **no** positions
reading, and three (`GUSH`, `ERX`, `X`) were missing from the ground truth.
`IBKR`, `CRH`, `XLV`, `KRE`, `EDV` and `VLO` are index/ETF symbols — watchlist
entries, not Qullamaggie positions.

**No frame in the corpus holds an 11-row widget**, so the old capture cannot be
re-examined here. That is why the fix anchored the date to the three verified
positions frames rather than to the old one.

**Second pass — five more dates, and one first-pass conclusion overturned:**

| date | before | after | what moved |
|---|---|---|---|
| `20220318` | 7 | 8 | the panel's **first row, `X`, was dropped**; captures 1 and 2 were never recorded |
| `20220321` | 8 | 11 | `DIDI` and `NUZE` are in **no** positions panel; `KWEB`, `WEAT`, `NEM`, `JNUG`, `URA` were missing |
| `20220427` | 4 | 6 | the list **grew** during the session (`KWEB`, then `CWEB`) |
| `20220606` | 9 | 10 | the first pass was **wrong**: `BOIL` and `SIGA` are real holdings on their own captures |
| `20220614` | 3 | 3 | the union never moved — capture `2` had dropped its first row, `UVXY` |

**The first pass's `20220606` conclusion was wrong, and the second pass is what
shows it.** The first pass found one capture whose first ticker read `BOIL`
where the other eleven read `GOVX`, and corrected it to `GOVX` — the
substitution signature. But the substitution signature only means "a misread"
when the differing capture is an **outlier**. The pixels show the readings are
**six / three / three**, not eleven / one: so the odd ones out are a *panel*,
not a mistake. Reading the frames settled it — the date shows three different
position lists.

**That is the general lesson, and it is the reason the audit was widened.** A
ground truth checked only against itself proves nothing; it has to be checked
against **a sibling capture that disagrees**. Widening the audit from 26 to 48
captures is what turned "one capture looks odd" into "nine captures look odd,
and they agree with each other in two groups".

**A dropped row and a partial reading both hide behind a correct-looking
count.** `20220318`'s capture 0 held 7 tickers against a panel that counts 8,
and `20220427`'s captures 8 and 9 held ONE ticker each — because they recorded
what the **OCR returned for a crop** ("Only BOIL in crop", "Only KOLD in crop"
in the original review notes), not what the panel showed. The count invariant
catches the first only because the panel's own footer was read independently;
it catches the second not at all, because a one-ticker reading of an eight-row
panel is a *consistent* misreading of the crop.

**The phantom tickers have a provenance.** `DIDI` and `NUZE` are in **no**
positions panel in the corpus — and `DIDI` *is* a real symbol in the corpus: it
sits in the **upper watchlist** widget of the 20220318 capture (`27 of 30 Items
in WatchList`), a watchlist entry rather than a position. So it is a reading of
something real taken from the wrong widget; `NUZE` is not in any reading at all.

**Third pass (the wave-2 pass) — 39 more captures, 21 more dates, three dates
moved:**

| date | union before | union after | what moved |
|---|---|---|---|
| `20220331` | 8 | **9** | `NEM` was dropped from the reading; the panel counts nine |
| `20220517` | 7 | **8** | `AVGO` was dropped; three frames of the video read eight rows |
| `20220608` | 9 | **12** | the date was a **copied column** — captures 1 and 2 really hold eleven rows |

`20220421` moved too, but only its **capture 2**: the ground truth gave it
capture 1's fifteen rows, and the anchor frame reads fourteen. The date's union
did not move, because `FTNT` is still in capture 1.

### The anchoring rule — where a capture's reading comes from

A capture's ground truth is **anchored to the frame the hand reading was taken
from**, and that frame is recorded in the tracked review page
`tools/qmg_snapshot_review.html`, whose rows carry the run, the file, the
capture's timestamp and the reading. Every wave-2 correction was checked
against that anchor:

```text
the ground truth's value for capture N must equal the reading of the
frame the review page names for capture N
```

A value that matches **exactly one** available frame is right. A value that
matches **no** available frame is a misreading. A value that matches several
frames is only as good as the anchor's run, because the list changes inside the
session.

**This rule reverted three of the audit's own tentative corrections.** Each was
a real difference from the frame that happened to be nearest to hand, and each
was wrong:

| tentative correction | why it was reverted |
|---|---|
| add `GUSH` to `20220412` | the anchor is the `qmg-lowcpu-test` run's only frame (clock 15:19), which reads the ground truth's eleven rows exactly. A twelve-row frame carrying `GUSH` exists at t=936 s of the same video, but that is a **later** moment (15:34) |
| remove `KOLD` from `20220419` | the anchor is `qmg-1080p-batch1` at t=288 s (clock 15:33), which reads fourteen rows **including** `KOLD`. The list changed twice during the session — thirteen rows without `KOLD` at 15:39, fourteen with it again at 15:55 |
| drop `AERC` from `20220608` c0 | the anchor is `qmg-1080p-batch1`'s `.png` (clock 15:32), which reads nine rows including `AERC`; its `_2` and `_3` (16:04 and 16:14) read the eleven-row list |

**The batch1 run is the anchor for the 2022-era dates**, and its frames are
recoverable: the timestamps in the review page index the 1080p videos directly,
so any anchor frame can be re-extracted with ffmpeg and read again. The
corpus snapshots are a *corroboration* of the anchor, not the anchor itself —
which is why a corpus snapshot that disagrees with the anchor loses.

### The copied column, found a second time — `20220608`

The wave-1 audit found a related class on `20220606` (three different panels under
one list). The wave-2 pass found the **copied column proper** in `20220608`:
the hand reading had given **all three captures the same nine rows**, and the
panel's own footer says the second and third frames hold **eleven**.

| capture | anchor | clock | rows |
|---|---|---|---|
| 0 | `qmg-1080p-batch1` `.png` | 15:32 | 9 — `SIGA, TNA, VLO, UCO, NFLX, ALB, BOIL, LTHM, AERC` |
| 1 | `qmg-1080p-batch1` `_2` | 16:04 | 11 — `RBLX, COIN, BOIL, NFLX, LTHM, TQQQ, UCO, ALB, VLO, TNA, AERC` |
| 2 | `qmg-1080p-batch1` `_3` | 16:14 | 11 — the same eleven |

`SIGA` was closed and `RBLX`, `COIN` and `TQQQ` were opened during the
session. Two frames of the same moment agree on the eleven rows, so capture 2
is not a copy of capture 0 either — which is what makes a *copy* provable:
one repeated column, three different readings.

**The count invariant is what exposed it, and only the count invariant can.**
Every one of the three readings is internally consistent and each one satisfies
`panel_count == |tickers|` — but the hand reading satisfied it for the wrong
frame. The footer is the only part of the panel that says how many rows there
are, and it says it per frame.

### The count invariant is PER-CAPTURE, not per-date

The position list changes **during** the session, so a date's captures can hold
different numbers of rows, and the count check applies to each capture
separately. Measured in wave 2:

| date | capture 0 | capture 1 | capture 2 |
|---|---|---|---|
| `20220421` | 16 rows (15:57) | 15 rows (15:32) | 14 rows (15:27) |
| `20220419` | 14 rows (15:33) | 13 rows (15:39) | 14 rows (15:55) |
| `20220428` | 4 rows | 4 rows | 4 rows |
| `20220608` | 9 rows | 11 rows | 11 rows |

`20220421` is the clearest case: the list **grew** during the session — fourteen
rows at 15:27, fifteen at 15:32 (`FTNT` opened), sixteen at 15:57 (`UCO`
opened) — so a fifteen-row frame is evidence about capture 1 and not about
capture 2. And the capture **indices run backwards in wall-clock time** for
this date: capture 0 is the latest frame and capture 2 the earliest, because
the index counts the run's snapshot files, not the session.

### The table is sorted by % Change, so the ORDER is not the reading

The 2023-era right-sidebar table sorts its rows by `% Change`, and the sort
**re-orders as the day moves**. Measured on `20230523`: three of the six
available frames carry the same eleven holdings in a different order, and the
panel counts eleven in every one of them.

```text
frame 0   QBTS LI SOUN IMGN FTCH MNDY APLD PLTR DNA AI  CVNA
frame 3   QBTS FTCH DNA AI  SOUN PLTR APLD IMGN MNDY LI  CVNA
```

The **set** is identical. So the check compares holdings as **sets**, and a
hand reading that happens to preserve the panel's row order is not more
correct than one that does not — the row order is a property of the sort, not
of the portfolio.

That is also why `20230608`'s ground truth was correct with its thirteen
holdings in a different order than the frame's, and why the checker's
`sameTickers()` compares sorted sets.

### "Personal" in the footer does NOT identify the table (confirmed again)

The wave-2 pass hit the same trap in a new place. The `20221117` capture 2
frame carries an **upper** widget that reads `0 Items in Personal WatchList`
while the positions table below it reads `2 of 6 Items in Personal WatchList`.
Both widgets say "Personal WatchList"; the upper one is the watchlist.

So the count invariant cannot say *which* widget a reading came from — the
wrong widget prints its own count just as faithfully. The positions table is
identified by its **title** (`A - Positions`, often clipped to `A - Positio`,
`A - Posit` or `A -`) and by being the **bottom-most** table in the region.
Every manifest case records the widget it was read from (`panel: "positions"`),
and the checker enforces it.

### The tooling

| file | what it does |
|---|---|
| `tools/buildGroundTruthFixtures.js` | cuts the fixture crops from the corpus and writes the manifest |
| `tools/checkGroundTruthConsistency.js` | checks the ground truth against the manifest, the panel counts and the footers |
| `test/qmgGroundTruthProvenance.test.js` | pins the checker, and proves it has teeth |

The fixture set is **135 crops** of the panel — showing the ticker column AND
the footer — md5-pinned in `test/fixtures/qmg_ground_truth/manifest.json`, with
each source snapshot's own md5 recorded so a changed corpus frame is caught.
(It was 94 when this section was written; the count below is the wave-2
figure, and the current one is whatever the checker prints.)

```bash
node tools/checkGroundTruthConsistency.js
node tools/checkGroundTruthConsistency.js --json
node --test test/qmgGroundTruthProvenance.test.js
```

**94 of 104 captures across 40 of 42 dates are pinned.** Every date the replay
tool can score is now pinned — the **10** captures still unpinned are the two
*annotated duplicate* keys, which no probe log can match and which carry the
same readings as the dates they are labelled with.

The wave-2 cases are **generated from a table** (`C:/tmp/spxl/gen_cases.js`
during the session) rather than hand-written, so a reading, its panel count and
its footer text cannot drift apart: the generator emits all three into
`tools/buildGroundTruthFixtures.js` from one row.

**The set is now 135 crops across 52 of 56 dates (2026-11-06).** Twelve
dates were added that had never been scanned at all — the January and
February 2022 uploads, downloaded and scanned the same day. The numbers
in this section's tables are the wave-2 figures; the current count is
whatever `node tools/checkGroundTruthConsistency.js` prints.

#### A date whose panel is EMPTY is a reading, not a gap (2026-11-06)

`20220128` is the corpus's first date with **no holdings at all**: the
"A - Positions" panel shows its header row — Flag, Sym, % Change, Pre
Buzz — and no data rows, in all three captures, with the footer
**"0 Items in Personal WatchList"**. `20220131` is the next smallest, one
row (`TQQQ`) with **"1 Item in Personal WatchList"** — the singular
follows the total — and its earliest frame is empty too.

**These are worth pinning precisely because they are empty.** A date with
no holdings is the only kind of date on which **every** published ticker
is provably a false positive, so it is the sharpest possible test of the
chart-ink filters. The scan published `SYM` and `X` on `20220128` and
`MDB`, `U` and `X` on `20220131`; all of them are chart ink or rows of
the watchlist widget above the table.

**But the replay cannot score such a date.** Its ground truth is the
empty union, so its denominator is zero and `tools/evalParserReplay.js`
omits it from the per-date table entirely — a date that contributes
nothing to the numerator *or* the denominator cannot move a micro
average. Its value is therefore in the **pinned fixture and the
checker**, not in the recall number, and a reader who expects an empty
date to show up as `0/0` in the replay output will not find it.

#### Reading the PUBLISHED list names the wrong mechanism — read the OCR WORDS

`20220211` published `TSM`, a seed ticker Qullamaggie has never held, at
the row the panel shows as `TSLA`. The obvious reading of that is the one
§ *The LI row* already records: a garbled form that is **itself a real
ticker** cannot go in the shared table, so this needs a **date-scoped**
table like `U -> LI` or `NFU -> NFLX`.

**That reading is wrong, and the log says so.** The raw OCR token is not
`TSM` — it is **`TSU`**, the `LA` of `TSLA` merged into one `U` glyph, at
left 714 against the column's `dominant_left` 715, conf 0.988 and 0.960
on the two captures. `TSM` is what the **distance-1 repair** made of it:

| | |
|---|---|
| `d(TSU, TSM)` | **1** — and `TSM` is in the seed, so the repair took it |
| `d(TSU, TSLA)` | **2** — so the repair could never have reached the truth |

`TSU` is in **neither** lexicon, so `TSU -> TSLA` is a legal **shared**
row: no new era key, no new CSV, no new date window. The scoped-table
reasoning was about `TSM`, which is not the key.

**The general rule: a false positive names the REPAIR's output, not the
read.** Before proposing an alias row for a wrong holding, find the token
in `ocr_words` — the row that must be keyed is the one the engine
actually produced. `NOS -> MOS` came out of the same inspection: `"NOs"`
sits dead on the column (left 713–716 against `dominant_left` 713–716) on
**eight** dates, and `MOS` is a ground-truth holding on every one of
them; its price cell did not parse, so it fell out of the price-aligned
subset and the column gate rejected it **before** the repair pass could
see it. The curated rescue is the only path that reaches that cell.

#### A missing lexicon row publishes a WRONG holding, not a miss

Three holdings on these dates were in no lexicon, and only one of them
cost anything — which is the measurement, not an argument:

| ticker | what it is | what its absence cost |
|---|---|---|
| `XOP` | SPDR oil & gas exploration ETF | **a wrong holding**: `XOP` is one edit from `XOM`, which IS a seed ticker, so the repair published `XOM` on `20220204`, `20220207` and `20220208`. `XOM` is in **no** ground-truth capture anywhere in the corpus |
| `KRBN` | KraneShares Global Carbon ETF | **nothing** — it is price-aligned inside the column, so the accept path already took it verbatim |
| `DCFC` | Tritium DCFC Ltd (NASDAQ 2022-01-14 → the 2024 delisting, then OTC as `DCFCQ`) | **nothing**, same reason |

`DCFC` is worth a note of its own: **no provider returns an exact `DCFC`
today**, because the company was delisted and moved to `DCFCQ`. Yahoo,
TradingView and Stocktwits all return only `DCFCQ`/`DCFBS`. A ticker that
cannot be resolved against a present-day provider is **not** evidence
that the panel is misread — the corpus is 2022, and the panel is the
primary source.

All three were seeded anyway, because the seed is the **ALLOW** list: an
unseeded holding is one repair away from being published as a neighbour,
which is exactly what `XOP` was. Measured over the wide corpus the three
rows are **+3 hits and −3 false positives**, all of them `XOM → XOP`.

The checker has seven teeth, each tested by perturbing a copy of the inputs: a
misread ticker in the ground truth (`gt-disagrees`), a wrong panel count
(`footer-disagrees`), a replaced fixture (`fixture-md5`), a missing capture
(`gt-missing`), a reading off the wrong widget (`wrong-panel`), a duplicate
top-level key (`duplicate-key`), and a ground truth that is not valid JSON at
all (`gt-unparsable` — the checker reports it rather than throwing).

### The file shipped with 24 duplicate top-level keys

The ground truth as committed had **69 top-level key lines for 45 distinct
keys** (43 dates, `_notes` and `_meta`): **24 of those keys appeared twice**, in
two blocks appended in different styles.

**`JSON.parse` does not treat a duplicate key as an error.** It keeps the last
occurrence and says nothing, so every reader of the file — the replay tool, the
checker, any ad-hoc script — saw exactly one value, and the other copy was
invisible to all of them.

The two copies of each duplicated date **happened to carry identical parsed
values** (verified by parsing each occurrence's raw block and comparing the
results, not by comparing text — the two styles differ in formatting, so a
text comparison reports 24 false differences). So nothing was ever silently
overridden, and the before/after attribution in this section stands.

**It was luck, not design.** The next append need not have agreed, and a
quarter of the corpus being one append away from being silently replaced is
not a state worth keeping. The current file has **45 key lines, 45 distinct
keys and zero duplicates**, and the checker enforces it by reading the **raw
text** — the duplicate-key rule is the one check `JSON.parse` cannot perform.

### Two annotated duplicate keys

The ground truth carries two keys that are **not dates**:

```text
"20220323 (batch t=1020s)"
"20220428 (batch t=1300s)"
```

They are the same captures of the same video under a label. No probe log can
match them — the log date keys are `YYYYMMDD` — so they are inert, and the
replay tool's census filter (`/^\d{8}$/`) already excludes them. The checker
counts and reports them separately rather than quietly dropping them.

These are **not** duplicates in the JSON sense — they are two distinct keys,
each of which occurs once. They are a *different* problem from the 24 real
duplicates above, and the two are counted separately on purpose.

### What the corrections did to the numbers

| ground truth | default roots | wide corpus |
|---|---|---|
| before the audit | 79.8 % (71/89) / 95.9 % | 68.8 % (117/170) / 83.6 % |
| after the first pass | 84.7 % (72/85) / 97.3 % | 72.1 % (119/165) / 85.0 % |
| after the second pass | 84.7 % (72/85) / 97.3 % | 71.3 % (119/167) / 85.0 % |
| after the third pass (wave 2) | **84.7 % (72/85) / 97.3 %** | **71.4 % (120/168) / 85.7 %** |

**A corrected ground truth moves the denominator in both directions**, and the
precision rise is the denominator growing, not the false-positive count
falling: the audit removed phantom holdings (`BOIL`, `NDGU`, `DCX`, and six
watchlist symbols) and added real ones (`CVNA`, `UCO`, `GUSH`, `ERX`, `X`,
`RSX`, and the 20221104 capture).

The last two first-pass fixes — `BOIL` → `GOVX` and the missing 20221104
capture — moved the wide corpus from **119/166 = 71.7 %** to **119/165 =
72.1 %** with the hit count unchanged: the phantom `BOIL` had been in the
denominator, and could have been "hit" by a `BOIL` prediction. No prediction
ever produced one.

**The second pass moved the wide corpus's denominator UP by two and its hit
count not at all** — 119/165 → 119/167. The two new denominator entries are
`BOIL` and `SIGA` on 20220606, and 20220606's own logs score **0 of 10** on
that date (a pre-existing weakness in those logs, not a regression). The
second pass also added `DIDI`/`NUZE`'s replacement holdings — `KWEB`, `WEAT`,
`NEM`, `JNUG`, `URA` on 20220321 and `KWEB`, `CWEB` on 20220427 — and those
dates are not in the wide corpus's scored set either.

**None of the five corrected dates is in the default 8-root set**, which is why
that number did not move at all. A ground-truth correction that touches only
dates outside the sample is invisible in the sample's score — which is exactly
why the number must always be quoted with the ground truth it was measured
against.

**The third pass moved the wide corpus by exactly one hit, and it moved it
because the ground truth was wrong in the parser's favour.** The only scored
date wave 2 touched was `20220331`: the panel holds **nine** rows, the ground
truth said eight (it had dropped `NEM`), and the parser was **already**
predicting `NEM`. So the hit count went 5 → 6 and the denominator 8 → 9 — the
old ground truth was counting a **correct reading as a false positive**.

The other two changed dates (`20220517`, `20220608`) are `scored: false` — their
logs carry no `ocr_words`, so they do not reach the scorer at all and cannot
move the number however they are corrected. That is the surviving-sample
problem in its sharpest form: **a correction to a date the sampler cannot
reach changes the ground truth and not the score.**

---

# Sections that existed only in AGENTS.md

> Kept verbatim from the old `AGENTS.md`, which had drifted from `CLAUDE.md`. Several of these are SUPERSEDED: the sparse-checkout and `data/video_pipeline/` download-folder sections and the `visios` client name are wrong today (see `AGENTS.md`). The 2026-11-02 *Known limitations* is newer than the 2026-10-21 one in `docs/ocr/chart-stream-pipeline.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `AGENTS.md` (the shared core that replaced it). Index: `docs/README.md`.

<!-- moved verbatim from AGENTS.md lines 35-52 (6858bf3) -->
### YouTube downloads: use `visios` client, not `tv`

Bot protection blocks the `tv` client even with valid cookies — it returns "Video unavailable" for ALL videos regardless of whether they exist. The `visios` (visionOS API) client bypasses this.

**Always use these flags together:**
```bash
--extractor-args "youtube:player_client=visios" --js-runtimes node
```

`--js-runtimes node` is required — without it, yt-dlp cannot execute the visios player extraction and falls back to storyboard-only (no video). The `tv` client does not need the JS runtime, which is why it seemed to work until the bot-block kicked in.

**What fails:**
- `tv` client → "Video unavailable" (bot protection)
- `android` client → SABR-only formats, no MP4 streams
- `web_safari` client → "Video unavailable" (bot protection)

**What works:** `visios` with `--js-runtimes node`

<!-- moved verbatim from AGENTS.md lines 82-90 (6858bf3) -->
### Catalog worker: a partial run is kept

`whiteboard_worker.py catalog` parses yt-dlp's stdout **before** it looks at yt-dlp's exit code, so a per-video
failure does not throw away the rows that succeeded. A full Qullamaggie catalog is ~700 metadata requests and
~3.5 h; checking the exit code first cost one such run entirely (a DNS blip near the end, 3 h 23 min, no rows
kept). The summary reports `status: "ok"` or `"partial"` plus `yt_dlp_returncode`; a run that produced no rows
at all still fails, and reports yt-dlp's own error. Regression-tested in
`test/whiteboardWorkerCatalog.test.js` with a fake yt-dlp — no network required.

<!-- moved verbatim from AGENTS.md lines 346-375 (6858bf3) -->
### The tracked data: one writer per file, and `derived.sqlite` is rebuilt from text (2026-12-12)

Git cannot merge a SQLite file, so the tracked data is laid out so that no
two computers write the same binary. Full details are in CLAUDE.md.

| tracked | written by |
|---|---|
| `data/video_pipeline/state.sqlite` (the catalog, 60 MiB budget) | this computer |
| `data/derived/*.jsonl`, `_meta.json`, `_schema.json` (the record of `derived.sqlite`) | this computer |
| `data/seekingalpha/catalog.sqlite` + `data/seekingalpha/articles/*.json` | the Seeking Alpha crawl (the other computer) |
| `data/discord_pipeline/raw/<source>/<YYYY-MM>.jsonl` (the Discord payloads) | the Discord ingest tools |

**`data/video_pipeline/derived.sqlite` is NOT tracked.** Its record is the
text in `data/derived/`, and the file is rebuilt from it:

* After a tool writes derived rows: `npm run derived:export`, then commit
  ALL of `data/derived/` (`git add -A data/derived`). The pre-commit hook
  refuses a record that does not match the database or is only partly
  staged, and refuses `derived.sqlite` itself.
* After a pull, the post-merge hook rebuilds the database when that is safe.
  `npm run derived:status` says where things stand; `derived:rebuild` and
  `derived:verify` do the rest.
* The tool REFUSES an export that would overwrite pulled rows, and a rebuild
  that would drop rows not yet exported. Do not reach for `--force` without
  reading `npm run derived:status` first.

The git hooks live in `tools/githooks/` and run once `npm install` (or
`npm run hooks:install`) has set `core.hooksPath`. Do not commit with
`--no-verify`.

<!-- moved verbatim from AGENTS.md lines 378-388 (6858bf3) -->
### Download subdirectories (`data/video_pipeline/`)

| Directory | Preferred Resolution | Notes |
|---|---|---|
| `downloads/` | 720p | Historically held mixed qullamaggie+revere; currently empty after cleanup |
| `downloads_hires/` | 720p | Mixed: 126 revere + 26 qullamaggie per SQLite (152 rows, all present on disk) + ~14 `.mp4` with no `videos` row (verify via SQLite before deleting) |
| `downloads_1080p/` | 1080p | qullamaggie 1080p (format 137); verify via ffprobe before assuming resolution |

Verify channel via SQLite: `SELECT video_id, channel FROM videos WHERE video_id IN (...)`
Use ffprobe to verify actual resolution — never assume from directory name or filesize.

<!-- moved verbatim from AGENTS.md lines 412-440 (6858bf3) -->
### Sparse checkout — the working tree is a sparse checkout

`.git/info/sparse-checkout` limits which tracked files are materialized. Two entries
are **not optional**:

```
/test/               ← without it the test suite cannot run at all
/data/video_pipeline/ ← without it, git removes the directory tree from disk
```

**`git sparse-checkout add <path>` can delete large amounts of untracked data.** Git's
`verify_absent()` path removes an excluded directory *recursively, including untracked
files inside it*. On 2026-10-21, `git sparse-checkout add test` removed
`data/video_pipeline/` — and with it ~215 GB of untracked `.mp4` files that git could
not restore, because they were never committed.

Rules:

- Before running any `git sparse-checkout` command, confirm `.git/info/sparse-checkout`
  lists `/data/video_pipeline/` and `/test/`.
- Prefer `git sparse-checkout reapply` (materializes only; removes nothing) over
  `add`/`set` when you only need to widen the pattern set.
- The downloaded videos are **not** in git. `data/video_pipeline/state.sqlite` is the
  only authoritative record of what should be on disk — it lists every video's
  channel, upload date and expected filename. If the media is lost, regenerate the
  inventory from it (see `tools/inventoryLostVideos.py`) rather than guessing.

---

<!-- moved verbatim from AGENTS.md lines 545-586 (6858bf3) -->
### The benchmark's frames are now tracked (fixed 2026-10-29)

**All four curated frames used to live under gitignored trees**, so a fresh clone
had none of them, and the only tracked copies were at the *prefilter sample width*
(640×360) — which the test's own `MIN_SNAPSHOT_WIDTH = 1280` filter rejects. The
hard `assert.equal(missingSnapshots.length, 0)` therefore **failed on every fresh
clone**.

The four 1920×1080 frames are now committed under `test/fixtures/qmg_benchmark/`,
with a `manifest.json` that records, per frame, the case, the capture index, the
snapshot file index, the pixel size, the **md5** and the path it was copied from:

| case | fixture | md5 | copied from |
|---|---|---|---|
| `trade_ideas` 20220218[1] | `trade_ideas_20220218_c1.png` | `d6a45e350aeacf16c704d324f0ed18a5` | `data/video_scan_test/_rerun/qmg-easyocr-20261011/snapshots/qmg_20220218_2.png` |
| `sparse` 20221104[0] | `sparse_20221104_c0.png` | `7d766f71608427d09c8dbf0592b81445` | `data/video_ocr_probe/qmg-1080p-batch1/snapshots/qmg_20221104.png` |
| `normal_2022` 20220606[1] | `normal_2022_20220606_c1.png` | `e34b828300318085b07166a87aa50f98` | `data/video_ocr_probe/qmg-1080p-batch1/snapshots/qmg_20220606_2.png` |
| `dense_2023` 20230609[0] | `dense_2023_20230609_c0.png` | `d53cb5fab33eba46e73ba40a7477f91e` | `data/video_scan_test/_rerun/qmg-easyocr-20261012/snapshots/qmg_20230609.png` |

`resolveSnapshotPath` now **prefers the tracked fixture** and falls back to the old
widest-candidate search. It verifies the fixture's md5 and **throws** if the file
has changed, because replacing a frame silently would invalidate every recorded
number. A curated case whose frame cannot be found is now **skipped with a
warning** rather than failing the run — the benchmark degrades to "fewer cases",
not to "no answer".

`test/qmgBenchmarkFixtures.test.js` is the fast half of this check (seconds, no
OCR): every curated case has a tracked frame, every frame is at OCR resolution,
every frame's md5 matches the manifest, and the manifest records where each frame
came from.

**A frame's identity is its FILE, not its name.** Each benchmark filename
exists in several directories and the copies are *different images* — five
copies of `qmg_20220606_2.png`, three of them md5 `93514908`, which is the
frame CLAUDE.md's `position_table` section describes as the bad one (a junk
`SE` cell, 0/8). Before the fixtures were pinned, which frame the benchmark
scored depended on directory-walk order. Now it is pinned by md5. **Name the run
directory, the file and its md5 whenever a number is quoted** — and if a frame is
deliberately replaced, update `manifest.json` and the recorded numbers together.

---

<!-- moved verbatim from AGENTS.md lines 3272-3313 (6858bf3) -->
### Column detection

`identifyPositionListColumn` in `src/parse/parseChartStream.js` locates the position-list column
and rejects chart-area columns. There are two ways it finds that column:

1. **Price-aligned** (strong): tickers on rows that have a price to their right. The median
   x of those tickers is the column.
2. **Densest bucket** (fallback): the x-bucket with the most ticker-shaped words.

**The x-coordinate gate this section used to describe no longer exists in the code.**
`X_POSITION_LIST_MIN` survives only in comments (`src/ocr/ocrImage.js:277`, `:371`,
`src/ocr/easyocrAdapter.js:246`) — there is no such constant in `src/parse/parseChartStream.js`.
`identifyPositionListColumn` still takes `cropWidth` and `engine` arguments
(`src/parse/parseChartStream.js:248`) but never reads them, so neither the crop width nor the
engine reaches the gate today.

The live gate is **structural** (`src/parse/parseChartStream.js:453-460`): a column counts as a
real position list only if it has **≥ 4 ticker-shaped words within half a column width of the
dominant x, spread over ≥ 4 distinct rows**, or if it is price-aligned with **≥ 2**
price-aligned tickers. Otherwise the filter returns no tickers at all
(`inListTickers: new Set()`, `dominantColumnX: null`), which is the tell in the log
(`column_filter: null`).

Two dead ends are worth remembering, because the shape test replaced both of them:

- **An absolute x threshold cannot work.** The position-list column's x position varies
  between videos (measured in a 1345px EasyOCR crop: 20220218 → x≈710, 20220606 → x≈444). Gating
  an absolute threshold on a correctly-detected, price-validated column silently dropped
  *every* ticker on 20220606 while the detector was working perfectly. That bug cut 20220606
  recall from 75% to 12.5%.
- **A threshold scaled by crop width cannot work either.** The panel moved between video eras
  *and* the crop width changed with it, so no fixed px value survives both ends of the corpus.

**Engine detection** used the OCR result's `_engine` field, not the crop width: a 720p EasyOCR
crop is 895px, which the `cropWidth > 1000` heuristic misclassified as Tesseract. That
heuristic lived in `src/parse/parseChartStream.js` and is in no file under `src/` or `tools/`
now — `grep -rn "cropWidth > 1000" src/ tools/` finds nothing. Treat it as history.

Note the column filter is **diagnostic for EasyOCR**: the accept path uses lexicon +
price-nearby, and the column result only gates non-lexicon, non-price-nearby tickers
(see the `inListColumn` branch in `parseChartStreamPositionList`).

<!-- moved verbatim from AGENTS.md lines 4828-4937 (6858bf3) -->
### Known limitations and next steps (as of 2026-11-02)

**Measured on the curated GT benchmark** (`test/qmgGroundTruth.test.js`, 4 captures,
EasyOCR, single frame each — not a multi-frame consensus run), at commit `8070601`,
**re-verified 2026-10-29 against the md5-pinned fixture frames** (864 s, all four cases
passing, identical numbers), **re-measured 2026-10-31 after the nine 2023-era
curated aliases and the left-edge column fix**, **re-measured 2026-11-01 after the
ground-truth audit** (305 s, all four cases passing), **re-measured again after the
Filter B rewrite**, and **re-measured 2026-11-02 after the era-conditional crop**
(151 s, all four cases passing):

| case | date | recall | FP |
|---|---|---|---|
| trade_ideas | 20220218[1] | 77.8% (7/9) | 3 |
| sparse | 20221104[0] | 100% (1/1) | 3 |
| normal_2022 | 20220606[1] | **100% (8/8)** | 2 |
| dense_2023 | 20230609[0] | **100% (13/13)** | **0** |

Overall mean recall **94.4%** (was **91.1%** before the crop change, **89.2%** after
the ground-truth audit, **86.4%** after the 2026-10-31 aliases and the column
fix, **82.6%** after the 2026-10-29 curated-alias rescue, and **80.6%** before it).

**The crop change moved two cases in opposite directions, and the total rose.** The
2023-era crop now reaches x 1586, so `dense_2023` went 10/13 → **13/13 with zero false
positives** — the two rows CLAUDE.md had already recorded as "outside the crop" (`APLD`
and `MNDY`) are inside it now. `normal_2022` recovered `TNA` (7/8 → 8/8) and **lost a
false positive** (3 → 2). But `trade_ideas` **regressed 9/9 → 7/9**, and the two misses
are `TQQQ` and `TSLA`.

**That regression is real and it is recorded rather than hidden.** The 2022-era crop
moved from `0.86,0.62,0.14,0.22` to `0.86,0.60,0.14,0.28`: the same x, a taller y. The
extra height is what buys `20220421`'s bottom rows (11/16 → 14/16) — and it is also
what costs `trade_ideas` its two tickers, because **a taller crop is downscaled more by
EasyOCR** (which resizes the detection image to height 736 preserving aspect), so the
glyphs get smaller and two faint rows stop being readable. The 2022-era crop trades a
benchmark flagship for the corpus: over the nine pinned 2022-era frames it is
**+4 hits at unchanged precision** (74/85 fp18 → 78/85 fp19), and `20220218` c1 is one
frame of that nine.

**No false positive was added at any step** in the 2023-era column — `dense_2023` went
from 3 to **0**. These numbers were previously meaningless — the benchmark was
resolving 640×360 prefilter frames, so every case scored 0%.

**The last step is the same mechanism the replay measures.** The `dense_2023` frame's
panel holds **13** rows, and both the legacy y-window and the old crop clipped the
bottom of a list that long; Filter B uses the list's own rows, so once the crop carries
them the parser keeps them.

**The benchmark is deterministic, not noisy.** Two consecutive runs (2026-10-25, 512 s and
461 s) produced byte-identical per-case numbers, hits and FP counts, and the 2026-10-29
run against the pinned frames reproduced the table exactly. So a change in this table
means the *code* or the *input frames* changed — not that the measurement drifted.

**The wall clock is not the number.** The 82.6 % run took **134 s**, the 80.6 % run 864 s,
the 89.2 % run 305 s, the 91.1 % run **40,053 s**, and the 94.4 % run 151 s — the same
frames, the same engine,
no OCR cache (`ocrImage()` runs
EasyOCR for real every time). EasyOCR swings by 2× on the same file between runs, and by
orders of magnitude when the machine is busy; the
per-case numbers are what is stable. **Quote the recall, not a duration.**

**The input frames ARE pinned (since 2026-10-29).** `resolveSnapshotPath` now prefers the
tracked fixture in `test/fixtures/qmg_benchmark/` and verifies its md5; only if there is no
fixture does it fall back to scanning `SNAPSHOT_ROOTS` plus every
`data/video_scan_test/_rerun/<run-tag>/snapshots/` directory and keeping the **widest** file
named `qmg_<date>[_<n>].png`. A new re-run directory can therefore no longer change which
frame a case is scored on. The earlier 73.9% figure was not measured against a named frame
set, which is why it cannot be reconciled with 80.6% from the record alone.

The frames the 82.6% measurement above was taken on, all 1920 px — now tracked as fixtures
(see § 'The benchmark's frames are now tracked'):

| case | frame | md5 |
|---|---|---|
| trade_ideas | `test/fixtures/qmg_benchmark/trade_ideas_20220218_c1.png` | `d6a45e350aeacf16c704d324f0ed18a5` |
| sparse | `test/fixtures/qmg_benchmark/sparse_20221104_c0.png` | `7d766f71608427d09c8dbf0592b81445` |
| normal_2022 | `test/fixtures/qmg_benchmark/normal_2022_20220606_c1.png` | `e34b828300318085b07166a87aa50f98` |
| dense_2023 | `test/fixtures/qmg_benchmark/dense_2023_20230609_c0.png` | `d53cb5fab33eba46e73ba40a7477f91e` |

**Precision floor**: 0–3 false positives per capture. Remaining FP sources:
`TQQQ`→`TOCA` (OCR misread of a real ticker), chart-area tokens that happen to be in the
seed lexicon (`ISYM`, `MEL`, `CON`), and one-letter tokens (`ON`, `X`).

**Recall floor**: `20220606` and `20230609` now miss **nothing** (8/8 and 13/13). The
remaining miss is `trade_ideas` 20220218[1], which lost `TQQQ` and `TSLA` when the
2022-era crop grew taller — a taller crop is downscaled more by EasyOCR, so two faint
rows stop being readable. (`AI` and `PLTR` are no longer among the misses: the first
came back with the left-edge column fix, the second with the `ATR → PLTR` alias row,
and `GSIT` with the Filter B rewrite.)

**The two rows that were "outside the crop" are inside it now.** On the md5-pinned
`dense_2023_20230609_c0.png` the 2023-era sidebar's ticker column (x 1690–1750) carries
**13** data rows at y 715, 733, 751, 769, 787, 805, 823, 841, 859, 877, 895, **913, 931**.
The old crop `0.86,0.62,0.14,0.22` covered y **670–907**, so the last two rows —
**`APLD` and `MNDY`** — were outside the pixels the OCR engine was ever shown. The
2023-era crop `0.82,0.60,0.18,0.32` covers y **648–994** and x **1574–1920**, so all
thirteen rows are inside it, and `20230609` now reads **13/13 with zero false
positives**.

**The `meanLumaFloor=30` hypothesis was tested and is NOT the cause.** Measured over the
prefilter's own frames: on 20220218 the median frame luma is **15.1** and on 20220222 it
is **15.3**, so **100 %** of frames sit below the floor and every one of them takes the
same −6 penalty. The floor is a *constant*, not a filter — the profile comment ("chart
frames have mean luma 50-90, so the floor is dropped to 30") is 3–5× off the measurement.
The real cause of missed frames is the **starved seed branch** of `selectFramesForOcr`:
`uniformReserve == maxFrames` for every real video, so `seedBudget == 0` and the only
part of the selector that consults `--prefilter-threshold` never runs. Measured across 12
videos: **12/12** selected frames below the profile's own dynamic threshold on 20220218,
and the best-scoring frame was **never** selected on any of the twelve.

# Qullamaggie video dates and the no-ground-truth OCR sweep

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/ocr/chart-stream-pipeline.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 997-1138 (6858bf3) -->
## Video dates — `tools/qmgVideoDates.js`

Most catalogued videos have no upload date on file, so the OCR pipeline had
nothing to name its output after. `tools/qmgVideoDates.js` builds the best
available date for every catalogued video and writes
`data/qmg_video_dates.json` = `{ "<video_id>": {date, confidence} }`, where
confidence is `exact` | `year` | `interpolated`.

Sources, in decreasing trust:

| source | what it gives |
|---|---|
| `data/qmg_upload_dates.json` | the catalog's own `upload_date` (dumped from `state.sqlite` by `tools/dumpUploadDates.py`) |
| `data/qmg_date_anchors.json` | the same dates plus ones recovered from scan logs — **only** when the log's video filename starts with `<dateKey>_` (the file was named after its upload date). A log whose date_key was just the scan date must never be used as an anchor; mixing those in dated 449 of 588 videos to 2026-10-0x |
| `data/qmg_extra_dates.json` | hand-probed upload dates (one `yt-dlp -J` each) for videos the other sources miss |
| `data/qmg_tab_dates.tsv` | a flat crawl of the channel's Videos tab. **The year only is meaningful** — yt-dlp renders YouTube's "3 years ago" as the current day-of-month, so every entry lands on the same day |

The playlist (`data/qmg_playlist_full.txt`) is strictly newest-first, so index
order is a reliable time axis. Each undated video is interpolated between the
exact anchors that bracket it, bounded by its approximate year.

**The only correctness check applied to anchors is monotonicity**: an anchor
whose date is newer than the anchor before it is provably wrong (the catalog's
`upload_date` is not always right — `Quo56MNcUxA` is catalogued as 20220517
but YouTube says 20211217). A rate/outlier smoothness filter was tried and
**rejected** — QMG's upload rate is irregular enough (an 80-day gap between
adjacent videos is normal) that any smoothness test throws away correct dates.

Current output: 588 videos, 93 exact / 356 year / 139 interpolated, spanning
2017-01-22 .. 2023-12-15. Leave-one-out accuracy over the interior anchors:
31% exact, 63% within 1 day, 82% within 3 days.

Rebuild with:

```bash
py -3 tools/dumpUploadDates.py                 # state.sqlite -> data/qmg_upload_dates.json
node tools/videoDateAnchors.js --write data/qmg_date_anchors.json
node tools/qmgVideoDates.js --check            # leave-one-out report
```

---

## OCR sweep over the no-GT videos — `tools/qmgOcrSweep.js`

The user asked for OCR on more videos, "including those where you don't know
the GTs". The curated benchmark covers only a handful of dates, so the widest
source of signal is running the pipeline over the whole restored catalogue and
reading the tickers off the frames.

`tools/qmgOcrSweep.js` is a resumable daemon:

- The work list comes from `tools/listOcrTargets.js` → `collectTargets()`:
  a video on disk, with a date, no ground truth, and no surviving EasyOCR log.
  Because the selection is derived from what is on disk, a scanned video drops
  out of the list on the next pass — the sweep resumes for free.
- Each chunk is a separate `tools/runQmgOcrBatch.js` invocation, which owns
  the per-date crop / temporal-decay logic. The sweep only decides WHAT to run
  and records WHAT came back.
- Failures are recorded in `data/qmg_ocr_sweep.json` so a failing video does
  not spin the loop forever. A re-run that fails keeps the earlier success.
- A lock file (`data/qmg_ocr_sweep.lock`) keeps two sweeps from running at
  once; a stale lock (dead pid) is cleared automatically.
- `--max-videos N` bounds a session; the sweep is safe to stop and restart.

**The stale-lock check must look at tasklist's OUTPUT, not its exit code.**
`tasklist /FI "PID eq N" /NH` exits **0 even when nothing matches** — it prints
`INFO: No tasks are running which match the specified criteria.` to stdout.
Testing only the exit status therefore reports a dead pid as alive, and a crashed
sweep blocks every later run forever. `acquireLock()` now greps stdout for that
marker.

**A failed video is never retried until the `failed` map is cleared.** The sweep
filters candidates through `!state.failed[c.id]`, so once a video is recorded as
failed it is skipped on every later pass — a transient failure becomes permanent.
Clear `data/qmg_ocr_sweep.json`'s `failed` map (keep `done`) to re-queue them.

**An ERROR log is not a scan.** `collectTargets()` used to add a video to its
"already scanned" set from any EasyOCR log, including one with
`status: "error"` and zero candidates. That suppressed the video from the work
list forever, so a single transient failure (e.g. "ffmpeg frame extraction
failed" under disk/IO contention) was unrecoverable. Only a log that actually
captured frames counts now. The sweep's `failed` map still prevents a spin
loop: the video is retried once, then recorded as failed if it fails again.

**Stopping the sweep with TaskStop kills the shell wrapper, not the node
grandchild.** The scan keeps running and keeps writing logs; the state file
therefore stops advancing, so the next sweep starts from a stale in-memory view.
Check `tasklist | findstr node.exe` before restarting, and use the lock file to
see whether a sweep is really running.

```bash
node tools/qmgOcrSweep.js --dry-run                    # show the work list
node tools/qmgOcrSweep.js --chunk 8 --max-videos 40    # bounded session
node tools/qmgOcrSweep.js --batch-count 4 --batch-window 30
```

The sweep prints a ticker-frequency histogram at the end — the most useful
output when there is no ground truth to score against.

**"Already scanned" must be tracked per VIDEO, not per date.** Several videos
share an interpolated date, so a date-keyed set hides all but one of them.

> **2026-12-12:** the sweep is not running. `data/qmg_ocr_sweep.json` still records 176 done and 0 failed,
> as on 2026-11-28.

**Status as of 2026-11-28**: the sweep has 176 videos done and 0 failed, with
~370 candidates still to go. It runs in the background at `--parallel 2`; each
video takes 150-450 s. Its state lives in `data/qmg_ocr_sweep.json` (`done` and
`failed` maps) and it is safe to stop and restart — the work list is derived
from what is on disk, so a scanned video drops out on the next pass.

**The crop is ERA-CONDITIONAL and lives in `src/video/chartStreamCrop.js`**
(`0.86,0.60,0.14,0.28` before 2023-05-18, `0.82,0.60,0.18,0.32` from it) — see
§ *The chart-stream crop — MEASURED off the pixels, and ERA-CONDITIONAL*. The
sweep branch had its own per-date override, `cropForDate` in
`tools/runQmgOcrBatch.js`, and the 2026-12-09 merge kept main's era rule, so
**`cropForDate` no longer exists**. The override it applied, for the record:

| date | crop the sweep's logs used |
|---|---|
| `>= 20231201` | `0.80,0.60,0.20,0.26` |
| `>= 20230501` | `0.83,0.55,0.17,0.45` |
| earlier | `0.86,0.62,0.14,0.22` |

`cropForDate` was in the sweep branch from `0f02a23` (2026-10-25, before the
sweep started) until the merge, so **the 176 logs of run tag
`qmg-sweep-20261128` were read with these crops, not with the era crop**, and a
scan run today reads a different rectangle. Each
log records the region it actually used (`phash_region_fraction`), so compare
the two only with that field in hand. The paired comparison the sweep branch
made (tall vs short crop tie on recall, 46/69 each) predates the era rule.

**The sweep's logs are on the restore computer.** The second computer has only
64 EasyOCR-scanned videos, so `tools/listOcrTargets.js` there reports ~512
candidates and a sweep started there would redo the restore computer's work.

**Early-2021 and late-2021 videos legitimately produce short lists.** The
sweep's first 106 videos run 4-13 tickers, and the thin ones are the 2021
transition period, when the position list really did hold three or four names
(ENPH, LCID, SEDG, TSLA, RIVN — a coherent QMG basket for November 2021). A
video with 0 tickers has `captures=0` and never found a qualifying frame;
those are the pre-chart-stream months.

---

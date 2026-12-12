# Media, downloads and the data folders

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `tools/mediaRoot.js`, `docs/media-roots.md`, `docs/runbooks/second-computer.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 13-41 (6858bf3) -->
## Critical rules

### Never infer resolution from filesize

**Filesize tells you nothing about actual video resolution.** A 10-minute FullHD video can easily be under 1 GB. A 2-hour 720p video can be 2 GB. **Always use ffprobe to check actual resolution:**

```bash
ffprobe -v quiet -print_format json -show_streams "path/to/video.mp4"
# Look for: width × height in the video stream
```

Never delete a video because it seems "too small to be FullHD" — this reasoning has caused data loss.

### The download directories are NOT channel-exclusive

The `downloads/`, `downloads_hires/`, `downloads_1080p/` directories have historically held mixed content. Before deleting from any of these directories, **always verify the actual video channel via SQLite** (`videos` table, `channel` column). The directory names describe the preferred resolution, not the channel.

### Never scan the filesystem without permission

**Do not run filesystem-wide or multi-drive file searches** — `find /c`, `find /d`, `find /f`,
`find /p`, "where did this file go" sweeps across other volumes — unless the user has
explicitly approved that exact search. The user's other drives and personal files (their
pCloud trading-course library, `D:`, `F:`, `P:`) are theirs to control. Do not run such
searches in the background either.

Investigation stays inside `C:/Users/Admin/Projects/portfolio_analyzer_revere`. If evidence
points outside it, name the exact path and command, then wait for approval. To find where a
user keeps a backup, **ask them** — do not go looking.

<!-- moved verbatim from CLAUDE.md lines 149-159 (6858bf3) -->
### FFmpeg path issues (Windows)

If OCR fails with `ffmpeg.exe ENOENT`: the Gyan FFmpeg symlink may be broken. Recreate it:

```bash
# Check if it exists:
ls -la tools/ffmpeg.exe
# Recreate symlink:
cd tools && mklink ffmpeg.exe "C:/Users/admin/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.1-full_build/bin/ffmpeg.exe"
```

<!-- moved verbatim from CLAUDE.md lines 577-996 (6858bf3) -->
## Data folder policy

### Download subdirectories

**The media now lives on `D:`, NOT under `data/video_pipeline/`.** See
"The media lives OUTSIDE the git working tree" below.

| Directory | Preferred Resolution | Notes |
|---|---|---|
| `D:/projects/portfolio_analyzer_revere_media/downloads_1080p/` | 1080p | 683 files (230 GB): 531 qullamaggie + 152 revere. Verify by ffprobe before assuming resolution — revere's 1080p uploads are 1670×1080 / 1728×1080 / 1920×1078, **not** 1920×1080 |
| `D:/projects/portfolio_analyzer_revere_media/downloads_720p/` | 720p | exactly the 39 hardcoded no-1080p videos, 1280×720 (8.8 GB). **No overlap with downloads_1080p** — there are no duplicates to delete |

The old in-tree `data/video_pipeline/downloads*` directories are historical; the
`data/video_pipeline/` tree now holds only `state.sqlite` (tracked) and the
`downloads_*` paths inside it are stale.

Verify channel via SQLite: `SELECT video_id, channel FROM videos WHERE video_id IN (...)`
Use ffprobe to verify actual resolution — never assume from directory name or filesize.

### Scan output directories (`data/video_scan_YYYYMMDD/`)

- **Run-tag** must be the `RUN_TAG` env var value used to invoke the scan.
- Re-runs with different parameters get a distinguishing suffix: `ocr-20260917-v2/`, `qmg-ocr-20260917-missing19/`.
- **Never** use `v2-fixN`, `testN`, or `fpsN` as run-tags — these make it impossible
  to tell which output is canonical without reading every directory.
- Use the `qmg-` prefix for qullamaggie channel scans to make intent unambiguous.
- Always archive or delete superseded runs before starting a new parallel run of the same video set.

### Probe directories (`data/video_ocr_probe/`)

Probes are temporary. Any probe subdirectory exceeding **10 MB** must be reviewed for cleanup
after the run completes. Use `node tools/prune_old_probes.js` to audit.

Canonical probe naming: `{channel}-{date}/` — e.g. `qmg-final-20260918/`.
Avoid `testN`, `frames`, `snap` suffixes on probe directories — they imply intermediate
artifacts that should not be persisted.

### One-time cleanup

Run `node tools/prune_old_probes.js` (dry-run first, then `--execute`) periodically
to prune old probe and scan subdirectories, keeping only the 3 most-recent per family.

### Sparse checkout is DISABLED — do not re-enable it

`core.sparseCheckout` and `core.sparseCheckoutCone` are both `false` in this repo, so
git ignores any pattern set and never prunes the working tree. A stale pattern file may
still exist at `.git/info/sparse-checkout`; it is **inert** while sparse-checkout is off.
Do not re-enable it.

**What happened on 2026-10-21:** the repo was a cone-mode sparse checkout whose pattern
set included `data/qmg_ground_truth.json` but *not* `data/video_pipeline/`. At 14:41:23
I ran `git sparse-checkout add test` to materialise the `test/` directory. Re-applying
the sparse set pruned `data/video_pipeline/` out of the working tree. The ~215 GB of
downloaded videos inside it (718 untracked, gitignored `.mp4` files) were destroyed with
it and could not be restored — git had no copy, and they were never committed.

Evidence from the session transcript: `du -sh data/video_pipeline/*` reported
`215G downloads_1080p` at 14:33:56; the in-flight scan's ffmpeg reported
`Error opening input: No such file or directory` at 14:41:59 for a video it had been
reading seconds earlier; at 14:42:58 the directory held only the tracked `state.sqlite`,
freshly re-materialised from the index.

**Do not over-claim the internals.** A scratch-repo reproduction did *not* reproduce the
untracked-file loss: git 2.44 printed
`warning: directory 'data/video_pipeline/' contains untracked files, but is not in the
sparse-checkout cone` and left the files alone. What is proven is the **timing** and the
**only candidate command**, not git's exact internal code path.

**Three independent guards now exist. Do not remove any of them:**

1. `core.sparseCheckout=false` and `core.sparseCheckoutCone=false` — git never prunes.
2. A `PreToolUse` hook (`.claude/settings.json` → `tools/guardDestructiveBash.js`)
   blocks `git sparse-checkout add|set|init|reapply`, `git config
   core.sparseCheckout*=true`, `git clean -f`, and recursive deletes that target the
   media directory or any path outside the project. Self-test:
   `node tools/guardSelfTest.js` (36/36); also runs as part of `npm test`
   (`test/guardDestructiveBash.test.js`).
3. `.gitignore` keeps `data/video_pipeline/` untracked except `state.sqlite`.

The guard inspects the **command line**, not prose: commit-message bodies (`-m`, `-F`,
heredocs) are stripped first, so the incident can still be documented in a commit, while
a real invocation later in the same command line is still blocked. It also only inspects
paths once a recursive delete is present, so read-only commands that merely mention a
path outside the project are not blocked. The `git clean` and `git config` rules are
scoped to *their own* arguments — a greedy match would fire on an unrelated `rm -f`
later in the same line.

**If you need to change which files are tracked, edit `.gitignore` — never the
sparse-checkout set.** To materialise files, use `git checkout -- <path>`.

### The media lives OUTSIDE the git working tree — do not move it back

Re-downloaded videos go to:

```
D:/projects/portfolio_analyzer_revere_media/downloads_1080p/
D:/projects/portfolio_analyzer_revere_media/downloads_720p/
```

This is on a **different drive** from the repo, not a sibling of it, and that is the
point. Verified on 2026-10-21: `git status` sees 0 entries in the media tree,
`git ls-files` tracks 0 files there, and a full `git clean -ndx` preview lists **0** of
them. Even if sparse-checkout were re-enabled and pruned the working tree, git has no
path to these files. This removes the failure mode structurally, rather than relying
on the hook to never fire.

**The media root moved from C: to D: on 2026-11-26.** It was
`C:/Users/Admin/Projects/portfolio_analyzer_revere_media`, then C: hit 99% capacity
(17.5 GB free) with 236 GB of video on it. It now lives on `D:` (1.1 TB free).
**All 720 files / 253,657,185,935 bytes were copied and verified** — equal file
counts, per-file size match, equal total bytes, and a 15-file ffprobe sample that
still decoded — *before* the source was removed. C: went from 17.5 GB free to
**253 GB free**.

`tools/mediaRoot.js` is the single source of truth for the location:

```js
const { mediaDirs } = require('./mediaRoot.js');
const MEDIA = mediaDirs();   // MEDIA.dir1080, MEDIA.dir720, MEDIA.searchDirs, MEDIA.source
```

**There are TWO computers and TWO layouts, and the resolver has to serve both**
(fixed 2026-12-11). The restore computer keeps the media under
`D:/projects/portfolio_analyzer_revere_media/{downloads_1080p,downloads_720p}`.
The other computer has no such directory: its 1080p library is the flat
`D:/data/portfolio_analyzer_revere/videos` (658 files), configured in its own
git-ignored `data/video_pipeline/media_roots.json` and read by
`src/video/mediaRoots.js`. The merge that brought this section in made nine tools
join the hard-coded `D:/projects/...` path, so on the second computer the OCR
target list was EMPTY, the downloaders would have written to a directory nothing
else reads, and `runQmgOcrBatch.js` crashed on a deleted `MEDIA` variable.

`mediaDirs()` resolves, first match wins: `--media-root` flag → `$MEDIA_ROOT` →
the `D:/projects/...` default **only if it exists** → the machine's
`media_roots.json` → the `D:/projects/...` default anyway (so an unconfigured
machine still never downloads into the git tree). The configured directories are
always SEARCHED, even when a root wins for writing. Pinned by
`test/mediaRootFallback.test.js`.

Every media-touching tool resolves its paths through it, so **do not hardcode a
drive letter** in a new tool. `tools/removeMovedMedia.js` performs the
verification-gated removal used for the move (it refuses to delete anything unless
the destination holds a complete, decodable copy) — use it for any future
relocation rather than `rm -rf`.

`state.sqlite` stores absolute `download_path` values, so a relocation needs the
paths repointed (that is what `C:/tmp/rewire_db.py` did for all 716 rows):

```bash
node tools/downloadQmg1080p.js --limit 30 --dl-dir "D:/projects/portfolio_analyzer_revere_media/downloads_1080p"
node tools/scanVideoWithOcr.js --video-dir "D:/projects/portfolio_analyzer_revere_media/downloads_1080p" --file <path> ...
```

### Re-downloading a lost video

Rows whose media was destroyed still point at the old in-tree paths, and the downloader
skips rows whose `download_path` mentions `downloads_1080p` or whose status is
`scanning`/`done`. Reset them first — `tools/resetLostVideoRows.py` clears
`download_path` and sets `status='pending'`, and writes the previous values to a JSON
manifest so the change is reversible:

```bash
py -3 tools/resetLostVideoRows.py --ids id1,id2,... --dry-run   # inspect
py -3 tools/resetLostVideoRows.py --ids id1,id2,...             # apply
py -3 tools/resetLostVideoRows.py --manifest data/_lost_rows_manifest.json --restore
```

**The player-client name changed.** CLAUDE.md used to say `visios`; current yt-dlp
builds (2026.08+) call it `visionos` and print `Skipping unsupported client "visios"`
for the old name. `tools/downloadQmg1080p.js` now probes `INNERTUBE_CLIENTS` at runtime
and uses whichever name the installed yt-dlp has, so it works on both old and new
builds. `--js-runtimes node` is still required.

`data/video_pipeline/state.sqlite` is the authoritative record of what should be on disk
(channel, upload date, expected filename per video). If the media is missing, regenerate
the inventory from it with `tools/inventoryLostVideos.py` rather than guessing.

### The 39 known 720p-only videos get their own directory

All 39 IDs on the hardcoded 720p-only list are downloaded and live in
`downloads_720p/`. Asking for format 137 on those fails with
`Requested format is not available` — that is the *genuine* no-1080p case, not
throttling. They are fetched at 720p (format 136) into a separate out-of-tree
directory so they are not mistaken for 1080p media:

```bash
node tools/downloadQmg1080p.js --limit 40 --height 720 --only-ids <the 39 ids> \
  --dl-dir "D:/projects/portfolio_analyzer_revere_media/downloads_720p" \
  --cookies data/youtube_cookies.txt
```

That lands 1280×720 files, which the OCR pipeline handles correctly — `parseChartStream.js`
scales `X_POSITION_LIST_MIN` off the measured crop width, so a 720p source is fine
(895px crop instead of 1345px).

**A video's original directory does NOT tell you its available resolution.** The 26
qullamaggie videos that had been in `downloads_hires/` turned out to have 1080p
uploads — 21 of them downloaded fine at format 137. Original placement reflects the
download policy at the time, not YouTube's format ladder.

**Confirmed 2026-10-23: the revere uploads have 1080p too.** `--list-formats` on
`-e2AV8iAAFw` and `0R1_i4G7dIw` both offer format 137. So the whole "720p scope"
(the 26 qullamaggie + 151 revere videos that originally sat in `downloads_hires/`)
is fetched at 1080p first, and only videos with genuinely no 1080p stream fall back
to 720p.

**Revere's 1080p uploads are not 1920×1080, and not even a fixed height.** A
six-video sample of revere format-137 frames measured 1670×1080, 1728×1080,
1920×1078 and 1920×1080. Verify by **height with a small tolerance**, never by
exact dimensions — a hardcoded `1920x1080` check fails most revere files, and an
exact-height check fails the 1078 crop. `tools/redownloadLostQmg.js` uses
`|height − target| ≤ 4`.

**Never add an ID to the 39 list from a "format unavailable" error.** Per the
throttling rule above, that error on a non-listed video means YouTube is throttling,
not that the video lacks 1080p. Confirm with `--list-formats` before concluding a
video genuinely has no 1080p.

**Never downgrade a throttled video to 720p.** Confirmed 2026-10-24:
`i-FvQ9bD9S8` failed its format-137 attempt, got fetched at 720p instead —
and `--list-formats` showed format 137 *present*. YouTube was throttling and
lying. A 720p copy is strictly worse than what was lost, so the rule is:

1. Ask what the format ladder actually contains (`--list-formats`, or `-j`).
2. No 137 → the video genuinely has no 1080p stream → fetch it at 720p.
3. 137 present but the download failed → it was throttled → leave it errored
   and retry later with fresh cookies. **Do not** take the 720p copy.

`tools/redownloadLostQmg.js` implements this: it checks each failure against
the real ladder before downgrading, requeues throttled videos for a later
attempt, and passes `--retry-errored` so a requeued video is actually retried.

### The authoritative lost set: `data/_lost_videos_ledger.json`

718 entries, generated from the pre-loss `state.sqlite` as it stood in git HEAD:
541 qullamaggie @1080p, 26 qullamaggie @720p, 151 revere @720p. The count matches
the 718 files lost exactly.

**Use this ledger, not the live SQLite paths, to decide what is still missing.**
Resetting a row clears its `download_path`, so inferring the lost set from the live
DB silently drops in-flight and already-reset rows from the plan.

`node tools/ledgerStatus.js` tallies recovered-vs-lost per scope against the
ledger; `--next-ids N` also prints the next N ids for each pool.

### What survived the 2026-10-21 loss — do not re-derive this

Measured 2026-10-21 with `tools/snapshotCensus.js` and `tools/snapshotCoverage.js`:

| Asset | Status |
|---|---|
| OCR **text** results | **Intact.** 767 `logs/*_snapshot.json` files under `data/`, 390 with a non-empty `merged_position_list`, 80 distinct date-keys with ticker output. 475 Tesseract, 90 EasyOCR. |
| Snapshot **images** | **582 of 756 usable** (527 @1920px, 55 @1280px). The 174 low-res ones (640px prefilter samples) come only from `qmg-ocr-20260917-v2` and `qmg-ocr-20260917-missing19`. Every `_rerun` batch dir is 100% usable. |
| **Videos** | **716 of 718 re-downloaded** into the out-of-tree media dir (now on `D:`): 683 @1080p + 39 @720p = 722 files. All verified by ffprobe — never inferred from filesize. The 2 that remain are the bogus ids `abc123` / `def456`, which were never real videos. |

**The extracted tickers were not lost** — re-downloading the videos is not required to
keep the OCR results. Re-download only if you need to re-run OCR at a different crop,
engine, or frame density.

### Re-download progress

Measured 2026-11-28 against `data/_lost_videos_ledger.json` (718 entries).
**The lost set is fully recovered.** There is nothing left to download.

| Scope | Recovered | Remaining |
|---|---|---|
| qullamaggie @1080p | 502 | 0 |
| qullamaggie @720p-scope | 26 | 0 |
| qullamaggie @720p — the hardcoded 39 | 39 | 0 |
| revere @720p-scope | 149 | 2 |
| **Total** | **716 / 718** | **2** |

The 2 remaining are **bogus placeholder ids** (`abc123`, `def456`) that were added
to the ledger by mistake — they are not valid YouTube ids (6 characters), so they
can never download. **716 distinct video ids are on disk across
`downloads_1080p` and `downloads_720p`.**

> The ledger also counts one video in two scopes (541 + 26 + 151 = 718, but the
> ledger's 718 entries include both placeholders). Use the ledger, not the live
> SQLite `download_path`, to decide what is still missing — resetting a row
> clears its path, which silently drops in-flight rows from the plan.

**There are NO 1080p/720p duplicates.** `downloads_720p` holds exactly the 39
known 720p-only videos and `downloads_1080p` shares none of them, so nothing is
eligible for deletion under "delete the 720p copy once the 1080p exists".

**Video ids must be parsed with `tools/mediaVideoId.js`, not a `^\d+_` regex.**
The downloader writes `<upload_date>_<video_id>.mp4` when the catalog has an
upload date, and a bare `<video_id>.mp4` when it does not — 521 of 722 files are
bare. A `^\d+_` strip **truncates ids that legitimately start with digits**
(`438_cyYQ888` → `cyYQ888`, `0_inu2Isf4k` → `inu2Isf4k`), which makes real videos
look absent from disk. Strip exactly the 8-digit date prefix:

```js
const { mediaVideoId } = require('./mediaVideoId.js');
const id = mediaVideoId(fileName);   // '20220218_Cd_IXyHwO3o.mp4' -> 'Cd_IXyHwO3o'
```

To continue, repeat the same three steps for the next batch of ids:

```bash
py -3 tools/resetLostVideoRows.py --ids <comma-separated ids> --dry-run
py -3 tools/resetLostVideoRows.py --ids <comma-separated ids>
node tools/downloadQmg1080p.js --limit 30 --only-ids <same ids> \
  --dl-dir "D:/projects/portfolio_analyzer_revere_media/downloads_1080p" \
  --cookies data/youtube_cookies.txt
```

The downloader is resumable: the checkpoint file in each media dir
(`_qmg_1080p_checkpoint.json`) remembers what succeeded, so re-running the same
command after an interruption picks up exactly the stragglers.

`tools/redownloadLostQmg.js` does all of this in one call and verifies every landed
file with ffprobe. Use it for a single batch:

```bash
node tools/redownloadLostQmg.js --batch 30 --media-root "D:/projects/portfolio_analyzer_revere_media"
```

**Disk is no longer the binding constraint.** Moving the media to `D:` on
2026-11-26 took C: from **17.5 GB free (99% used)** to **253 GB free (74% used)**
— 236 GiB reclaimed. `D:` has **1.1 TB free**. The 20 GB floor still applies to
every disk-consuming operation (the user set it explicitly), but it is not
binding at either location any more.

The `frames/` subdirectories under `data/video_scan_test/_rerun/` hold
regenerable OCR intermediate PNGs and are the cheapest thing to reclaim — but
they are **not** covered by `tools/prune_old_probes.js`, which only handles
`data/video_ocr_probe/`. The scan *results* (`logs/*.json`) and snapshots live
outside `frames/` and are untouched by that cleanup. Stale `frames/` dirs from a
crashed run are safe to delete once you have confirmed no scan is using them.

### Genuine age restrictions need a LOGGED-IN cookie session — not a retry

**CLAUDE.md used to say "age restriction = fake = rate-limited". That is wrong
in general, and it was wrong on 2026-11-27.** The rule conflated two different
failures. The diagnostic that separates them:

| Test | Result | Conclusion |
|---|---|---|
| A known-good video from the same channel, same cookies, same client, same minute | lists format 137 normally | the session is **not** throttled |
| Another video from the same channel | `"Sign in to confirm your age"` | that video is **genuinely age-restricted** |

A rate limit produces `"This content isn't available, try again later"` /
`"rate-limited by YouTube for up to an hour"` on *every* request. A genuine age
gate produces `"Sign in to confirm your age"` on *specific* videos while others
download normally.

**The root cause of a real age-gate failure is an anonymous cookie file.**
`data/youtube_cookies.txt` currently carries only visitor cookies (`VISITOR_INFO1_LIVE`,
`YSC`, `PREF`, `SOCS`, …) and **no `SID`, `HSID`, `SSID`, `APISID`, `SAPISID` or
`__Secure-3PSID`** — i.e. no logged-in session, so nothing can confirm an age
gate. `--cookies-from-browser firefox` / `chrome` does not help unless the
browser itself is logged in to a verified account; `edge` fails with
`Failed to decrypt with DPAPI`.

**What worked on 2026-11-27:** the 3 revere videos (`aM57wbGKKqE`, `OYIhZ4gjwL0`,
`YiEcAWyATLA`) downloaded fine on the same cookies, while 3 qullamaggie videos
(`te9tmNOA38I`, `xNL-i3acbVk`, `fhH3wxpQxxE`) failed on every client
(`visionos`, `mweb`, `ios`, `web_safari`, `tv`, `tv_simply`, `web`) with the
identical error. Those 3 need a **fresh cookie export from a logged-in,
age-verified browser session** — a retry with the same anonymous cookies will
fail identically.

**`WinError 10048` ("Only one usage of each socket address") is a different
problem** — the machine's ephemeral port pool is exhausted by *other*
applications' TIME_WAIT sockets (23k against a 16,384-port range on 2026-11-27,
mostly from the user's own Grok Bot / TradingView / Firefox / IBKR TWS, not from
our downloads). It is transient and a retry succeeds:
`tools/retryOneDownload.js` retries with backoff (30s, 60s, 90s, 120s, capped
at 180s) and aborts early on the age-restriction error, which is not transient.
It takes `--ids id1,id2,...` to retry a whole batch in one process. Widening the
ephemeral range with `netsh int ipv4 set dynamicport tcp` needs admin rights and
is a persistent system-wide change — do not attempt it without the user asking.

**Final state of the 21 videos blocked on 2026-11-27** (classified with
`--list-formats` on each, not from the error text alone):

| count | category | what happened |
|---|---|---|
| 3 | real 1080p available | downloaded and ffprobe-verified at 1920×1080: `30ksgwzWboo` (20230602), `uTMK9uhQZCc`, `uZFKiMA3M1I` |
| 3 | genuinely age-restricted | `te9tmNOA38I`, `xNL-i3acbVk`, `fhH3wxpQxxE` — need a logged-in, age-verified cookie export |
| 15 | no 1080p upload exists | only 360p/720p in the format ladder; 1080p is not available for these |

None of the 21 are on the hardcoded 39-item 720p-only list, and none were
downgraded to 720p.

### OCR on the restored media — validated 2026-10-24

Two ground-truth videos were re-scanned from the out-of-tree media to confirm
the restored files work end-to-end with the OCR pipeline. Run tag
`qmg-restore-20261024`, output under `data/video_scan_20261024/`:

```bash
OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 KMP_DUPLICATE_LIB_OK=TRUE \
node tools/scanVideoWithOcr.js \
  --video "D:/projects/portfolio_analyzer_revere_media/downloads_1080p/20220218_Cd_IXyHwO3o.mp4" \
  --date 20220218 --output-root data/video_scan_20261024 --run-tag qmg-restore-20261024 \
  --prefilter-profile chart_stream --chart-stream-parser --basename qmg \
  --output-kind snapshot --ocr-engine easyocr --fps 0.25 --prefilter-max-frames 12 \
  --max-captures 3 --batch-snapshots --batch-count 8 --batch-window 4 --temporal-decay 1800
```

| video | recall (exact) | false positives | note |
|---|---|---|---|
| 20220218 | 7/9 = 77.8% | **0** | `TOCQ`→TQQQ and `TSUA`→TSLA are misreads of real GT tickers; the snapshot image visually shows all 9 GT tickers in the POSITIONS panel |
| 20220606 | 4/8 = 50% | 6 | `INA`/`OTNA`→TNA, `NFU`→NFLX are misreads; GOVX and ALB missed |

The 20220218 result is **cleaner than any pre-loss run** — the surviving
`qmg-alt-alt` log for the same video has 3 false positives and the
pre-blocklist `qmg-batch-a` log has 14. Both restored files are full
1920×1080 with legible position lists, so the media loss cost nothing but
the file copies.

Timings with `OMP_NUM_THREADS=1` alongside a concurrent download: 4 min
(20220218) and 11 min (20220606). No ffmpeg orphans left behind. The
low-cpu env vars are what keep this safe to run next to a download.

---

<!-- moved verbatim from CLAUDE.md lines 3026-3120 (6858bf3) -->
### The 1080p candidate query — `src/video/downloadCandidates.js`

`tools/downloadQmg1080p.js` selected **47 of 588** Qullamaggie rows: its SQL
required `download_path NOT LIKE '%downloads_1080p%'`, which excluded every row
whose pointer mentioned that directory — including the rows that needed a
*second* 1080p copy. The query is now in `src/video/downloadCandidates.js` and
shared between the tool and the tests:

```sql
SELECT video_id, upload_date, title, download_path FROM videos
WHERE status IN ('pending','scanning')
AND channel = 'qullamaggie'
ORDER BY upload_date DESC, video_id ASC
```

**588 candidates, 49 already on disk, 539 still need a 1080p download.**
`findHiresOnDisk` checks the downloader's own name (`<date>_<id>.mp4`) and then
the catalog pointer, and only accepts a path inside `downloads_1080p` — a
720p copy in `downloads_hires` deliberately does **not** count.

### The recovery manifest — `tools/inventoryLostVideos.py`

The manifest listed every catalog row that had a `download_path` (716 of them)
and its note claimed they had all been deleted on 2026-10-21. That was wrong on
both counts: **179 are still on disk**, and **514 point at a filename under an
older naming scheme** (`downloads_1080p/<video_id>.mp4` instead of
`downloads_1080p/<upload_date>_<video_id>.mp4`), so those pointers never
resolved whatever happened to the media.

A pointer is not evidence that a file is missing, and not evidence that one is
present. The tool now asks the disk **two** questions for every row, because
there are two ways a row's media can be found: does the **pointer** resolve to
a real file, and does a file named **the way the downloader writes it**
(`<upload_date>_<video_id>.mp4`) exist in one of the download directories?

**The second question is the one a pointer-only inventory does not ask.** A
video can be on disk with no pointer naming it, and two rows in the shipped
catalog are in exactly that state — `bEidyFtV-lY` and `M0pV73RV2qo`, both
Revere, both with their media in `downloads_hires` under the downloader's own
name while their pointer names the `downloads/` directory that was emptied on
2026-10-21. Asking only about the pointer called them **missing** and put
them in the re-download list, which contradicts the tool's own stated
principle in the most literal way possible. The two-question rule is the one
`tools/reconcileCatalogStatus.js` and `src/video/downloadCandidates.js`
already use; the inventory now uses the same one.

The 716 pointer rows break down exactly:

| where the media is | naming scheme | missing | present |
|---|---|---|---|
| `downloads_1080p` | `<video_id>.mp4` (the older scheme) | **514** | 0 |
| `downloads_1080p` | `<upload_date>_<video_id>.mp4` (today's) | 0 | 27 |
| `downloads_hires` | — | 0 | 152 |
| `downloads_hires` | (pointer stale, media under the own name) | 0 | 2 |
| `downloads/` | — | **21** | 0 |
| **total** | | **535** | **181** |

So **every** missing row is one the current naming convention cannot reach: 514
because the pointer names the bare `<video_id>.mp4` and 21 because the whole
`downloads/` directory is gone.

The manifest has:

| key | meaning |
|---|---|
| `pointer_rows` | rows in the catalog with a pointer (716) |
| `present_count` / `present_videos` | how many of those are actually on disk (181) |
| `present_by_own_name_count` | how many were found by their own name, not by their pointer (2) |
| `total` / `videos` | the **missing** ones — the re-download list (535) |
| `qullamaggie_count` / `qullamaggie_present_count` | the QMG subset (514 missing, 53 present) |

Each entry carries `expected_filename` (the name the file has *today*) and
`pointer_uses_legacy_name` (why the pointer does not resolve). Each **present**
entry also carries `found_by` (`pointer` or `own_name`) and `media_path` (where
the file actually is — relative to the repository root when it is inside it,
absolute when it is not).

**A file can be on disk with no pointer naming it.** `downloads_1080p` holds 49
`.mp4`, and **all 49 are found by the downloader's own name** — the catalog
pointer resolves only 27 of them. The other 22 are the videos whose pointer is
empty or names the older scheme, so the pointer is the wrong way to ask
"is it already downloaded?".

**The 535 need nothing written for them.** 219 are `pending` and 316 are
`scanning`, and both downloaders' candidate lists already contain those two
statuses, so they will be fetched. (The split by channel is 198 Qullamaggie
`pending` + 21 Revere `pending` + 316 Qullamaggie `scanning`; the 198/316
figures are the Qullamaggie subset alone.) What is *not* the case is a bulk
pointer repair: of the 535, only the two rows above have their media anywhere on disk,
and every other one is genuinely lost. Pointing a row at a `.part` file, or at
any file whose name merely *contains* the video id, would suppress 37 further
1080p downloads — `findHiresOnDisk`'s pointer branch has no size check.

---

<!-- moved verbatim from CLAUDE.md lines 3274-3305 (6858bf3) -->
### The orphan `.part` files — `tools/reportPartialDownloads.py`

40 partial downloads, **10.15 GiB**, sit in the pipeline directories. A `.part`
file is yt-dlp's name for a download in progress; one that stopped growing
means the download was killed and left the file behind. The tool **reports and
never deletes** — a partial file may be the only copy of a download worth
resuming, so reclaiming the space is a separate, deliberate step.

| | |
|---|---|
| in the catalog | **40 of 40** |
| a completed copy exists (the partial file is redundant) | **1** |
| no completed copy exists (the partial file is all there is) | **39** |

All 40 are Qullamaggie, all dated 2026-09-22…24. The one redundant file is
`downloads_hires/20230601_1HFPeLD2zwc.mp4.part` (247.4 MB) — the completed
`downloads_1080p/20230601_1HFPeLD2zwc.mp4` exists. The other 39 are the only
copy of those downloads.

**Matching a `.part` file to a video needs both id forms.** A September 2026
download run named its files `<_id>.mp4.part`, with an underscore prepended to
the id — and some Qullamaggie ids start with an underscore themselves. So
`_Vn-EBl95hes.mp4.part` is the video `Vn-EBl95hes`, and `__2urSPdZVec.mp4.part`
is the video `_2urSPdZVec`. Without both forms, **37 of the 40 files look like
they are not in the catalog at all.**

One video was downloaded twice under both spellings:
`downloads_1080p/uTMK9uhQZCc.mp4.part` (1005.8 MB) and
`downloads_1080p/_uTMK9uhQZCc.mp4.part` (624.4 MB).

---

# The catalog (state.sqlite): paths, migrations, status, fill-dates and the audit table

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/infra/data-layout.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 3121-3273 (6858bf3) -->
## Catalog paths, migrations and the listing report (2026-10-29)

### A stored path is relative when it can be

The tracked catalog is read on other machines, so a path inside the repository
is stored **relative to the repository root**, and a path outside it keeps its
absolute form — there is no honest relative form for a path from another
machine. The rule, in one line:

```python
def portable_stored_path(value):
    """A path inside the repo becomes repo-relative; one outside stays absolute."""
    if not value: return value
    candidate = Path(str(value))
    if not candidate.is_absolute(): return str(value)
    return portable_path(candidate)
```

**Two implementations of this rule exist and must agree** — the column is
written from Python and from JavaScript:

| language | function | file |
|---|---|---|
| Python | `portable_stored_path()` | `tools/whiteboard_worker.py` |
| JavaScript | `toPortablePath()` | `src/video/downloadCandidates.js` |

`test/catalogPathPortability.test.js` pins the agreement: it asserts the two
produce the same string for the same input, that they round-trip through
`resolveCatalogPath()`, and that **every** relative pointer in the shipped
catalog resolves to a file that is actually there.

**Migration 3** rewrote the shipped catalog's pointers in place: **392**
absolute in-repo pointers became repo-relative, and **not one** of them changed
what they resolve to (each rewritten pointer was compared against its old
absolute path — 0 mismatches, 179 present / 537 missing before and after). A
pointer that points outside the repository is left alone.

### A path recorded on ANOTHER machine — `src/video/portablePaths.js`

The rule above answers "is this path inside the repository?" by comparing
against **the current** repository root, which works for a path this machine
wrote. The committed **probe logs** are a third case: they record the absolute
paths of the machine that ran the scan, and that machine is often not this one.

Measured on the committed `data/analysis.json` before the fix: **1,185**
absolute path values — 629 `top_rejected_candidates[].frame_path`, 416
`captures[].output_path` and 140 `video_path`. **1,175 of them pointed into
this repository**, and therefore had an honest relative form; the other **10**
pointed at `D:\courses_F\revere_asset\videos`, which is outside the
repository and stays absolute. So the committed artifact named one person's
home directory, and could not be regenerated from a fresh clone.

`src/video/portablePaths.js` applies the same rule to paths that come out of a
probe log, and answers "inside the repository?" by the repository's own
layout rather than by the current root: **everything inside the repository
lives under `data/`**, so a recorded path containing that segment is inside a
checkout of this repository, wherever that checkout was. Two guards keep it
honest:

| guard | why |
|---|---|
| the segment after `data/` must be a directory this repository has (or a `video_scan_YYYYMMDD`) | `D:\my\data\videos\x.mp4` is not in the repository, and truncating it would point at a file that does not exist |
| `data` must be a **whole** segment | `D:\mydata\videos\x.mp4` is not a marker |

`portabilizePaths()` rewrites **only** values under a key that names a path
(`output_path`, `video_path`, `frame_path`, `log_path`, `output_root`, …), so
OCR text that happens to contain something path-shaped is left exactly as the
OCR engine returned it.

**The raw probe logs keep their absolute paths.** They are machine output —
the record of what a run produced — and rewriting them would change the
evidence. The *derived* artifact is the thing a reader consumes, and that is
what is portable. `data/analysis.md`'s "Saved files" links are now relative
to the report, so they resolve in a clone; they were `C:\Users\admin\...`
before, which resolved nowhere else.

Pinned by `test/analysisArtifactPortability.test.js`: the unit behaviour, the
invariant on the committed artifact (**no absolute value may point into the
repository**), and a **fresh-clone reproduction** — a copy of the tracked
files is the only input available, so an untracked log or a hardcoded path
shows up as a difference.

**The aggregator is idempotent.** `writeIfChanged()` compares the rendered
artifact with the committed one *ignoring the generation timestamp*, so a
re-run over an unchanged corpus leaves the file byte-identical and says
`unchanged … (same content, so it was not rewritten)`. A verification run
used to dirty the working tree with a changed timestamp and nothing else,
which made "did the aggregator change anything?" impossible to answer with
`git diff`.

### The migrations are version-gated, and each one is additive

`_apply_migrations()` in `tools/whiteboard_worker.py` applies migrations in
order and records them in `schema_version`:

| version | what it does |
|---|---|
| 1 | adds `channel` to `videos` and `catalog_runs`, then backfills it |
| 2 | adds `catalog_runs.kind` (`live` / `fixture`) |
| 3 | rewrites absolute in-repo `videos.download_path` and path-shaped `worker_settings` rows to the portable form |
| 4 | adds `catalog_runs.not_listed_count` |
| 5 | adds `catalog_runs.listing_complete` |
| 6 | adds `catalog_runs.row_count_kind`, then reconstructs it for the old rows |
| 7–11 | caption availability, date lookups, `analysis_state`, `ocr_scan_outcomes`, `discord_sources.author_id` (see the comments in `_apply_migrations`) |
| 12 | REBUILDS `video_transcripts` so `provider` accepts every speech-to-text provider (Speechmatics, Gladia, AssemblyAI, Cloudflare beside youtube_auto/manual/deepgram); same ids and rows, counted before and after. Measured on a backup copy of the catalog 2026-12-12: 5,635 rows before and after. The JS tools refuse a paid run on an unmigrated catalog and name `node tools/runWhiteboardWorker.js init` (`docs/infra/speech-to-text.md`) |

**`row_count` means two different things.** A catalog run counts the rows a
channel listing yielded; a `fill-dates` run counts the videos in its work
list. The two are not comparable, and the audit table did not say which was
which. `row_count_kind` now says it: `listing_rows` or `work_list_videos`,
and `''` for a run that made no such claim.

**The old rows are reconstructed, not guessed.** Version 6 reads each run's
`raw_output_path` and takes the artifact's file name: `catalog_*` is a
listing run, `listing_*` / `fill_dates_*` are work-list runs, and anything
else claims nothing. In the shipped catalog that is 27 `listing_rows` and 2
`work_list_videos`.

**Version 1 has to add the column before it backfills it.** It once ran
`UPDATE catalog_runs SET channel = …` unconditionally, which aborts with
"no such column: channel" on a database written before that column existed —
leaving the database unopenable rather than half-migrated. The `PRAGMA
table_info` guard that version 2 uses for `kind` now guards version 1 too.

**Versions 4 and 5 are two migrations, not one.** Adding `listing_complete` to
an existing version 4 was a mistake: the `catalog --playlist-items 1` run had
already applied and recorded version 4, so `current < 4` was false and the new
`ALTER TABLE` never ran. Splitting it into version 5 fixed it. The lesson is
general: **a migration version, once applied, is closed.**

### The catalog's rows a listing did not contain

> **Dated 2026-10-29:** the catalog then held 2,402 videos on two channels. On 2026-12-12 it held 24,035
> across nine channels.

`catalog` now reports which of the channel's catalog rows were **not** in the
listing the run fetched (`not_listed`, `not_listed_count`, and the ids
themselves), and records both that count and `listing_complete` in the
`catalog_runs` audit row.

**Absence from a `/videos` listing is an observation, not proof of deletion.**
A video that became a Short, a livestream or members-only content is not
listed there either. And `listing_complete` is 0 whenever the listing cannot
be trusted — a `--limit`, a `--playlist-items`, or any `ERROR` on stderr makes
a missing row prove nothing. (`--ignore-errors` makes yt-dlp exit 0 on a
per-video failure, so the exit code alone cannot prove a listing was complete;
the stderr `ERROR` lines are what matters.)

**The 2026-10-28 audit's "7 Revere rows are no longer returned by the channel"
does not reproduce.** Against a fresh listing of `@revereasset` taken 2026-10-29
(1,814 videos) against a catalog of 1,813 Revere rows, **zero** rows were
missing from the listing; the only difference was one brand-new upload
(`NqkkWLhHiL0`, 2026-10-28), which has since been added. The original claim came
from a listing that was itself stale.

The catalog now holds **2,402 videos** (1,814 Revere + 588 Qullamaggie), and
**zero** rows are missing from their channel's listing.

<!-- moved verbatim from CLAUDE.md lines 3306-3770 (6858bf3) -->
## Common commands

```bash
# Catalog (adds new videos from a channel)
node tools/runWhiteboardWorker.js catalog --channel qullamaggie --source-url https://www.youtube.com/@Qullamaggie/videos

# Download hires
node tools/downloadHiresBatch.js --only-ids <ids> --height 720

# OCR scan (qullamaggie) — the media is on D:
node tools/scanVideoWithOcr.js \
  --video-dir "D:/projects/portfolio_analyzer_revere_media/downloads_1080p" --file <video.mp4> \
  --prefilter-profile chart_stream --chart-stream-parser --basename qmg --output-kind snapshot

# Aggregate
node tools/aggregateScanResults.js data/video_scan_YYYYMMDD/

# Prune old probes
node tools/prune_old_probes.js           # dry-run
node tools/prune_old_probes.js --execute # actually delete
```

### The `status` column is not one thing — `src/video/videoStatus.js`

`videos.status` is one column with six writers, and the two that matter most
disagree about what `done` means. The state machine, as it actually behaves:

| status | means | written by |
|---|---|---|
| `pending` | the catalog row exists; the media has not been fetched | the catalog upsert |
| `downloading` | a download has been claimed and has not finished | `whiteboard_worker.py command_download` |
| `scanning` | **the media is on disk**; nothing has been scanned yet | **both downloaders**, `whiteboard_worker.py command_download` |
| `review` | the scan found something that needs a human | `whiteboard_worker.py command_scan` |
| `done` | an OCR pass finished — **or** a scan wrote an artifact | `runAllOcr.js`, `whiteboard_worker.py command_scan` |
| `no_match` | the scan found nothing | `whiteboard_worker.py command_scan` |
| `error` | the pass failed — **including "the media file is missing"** | `whiteboard_worker.py` |

The order matters. **`scanning` is the state a downloader leaves a video in
once the file is on disk**, and it is also the queue both OCR paths read — so
the downloaders and the OCR paths are not independent. Neither downloader ever
writes `done`; both write `scanning`.

So the column cannot answer "has this video been processed?" on its own, and it
certainly cannot answer "is this video downloaded?".

**Both downloaders exclude `done` from their work**, because a `done` row is
supposed to be finished:

```sql
WHERE status IN ('pending','scanning','error')   -- downloadHiresBatch.js
WHERE status IN ('pending','scanning')           -- downloadCandidates.js
```

But `done` records that a *pass* finished — it says nothing about the file. A
row that says `done` while its media has since been deleted is therefore
invisible to every downloader: it is neither re-fetched nor reported as missing.
**21 rows** were in that state on 2026-10-29 — all Revere, all pointing into the
`downloads/` directory the 2026-10-21 cleanup removed.

The asymmetry that makes this survivable for one path and not the other:
`whiteboard_worker.py command_scan` marks a row `error` when its media file is
missing, and `error` **is** a download candidate — so the worker heals itself on
the next pass. `runAllOcr.js` flips `scanning` → `done` without looking at the
filesystem, so nothing ever notices a file that vanished afterwards.

`tools/reconcileCatalogStatus.js` reports the reconciliation and, with
`--execute`, resets the false claims back to `pending` so the downloaders can
see them again. It resolves every pointer against the filesystem **and** looks
for the media under the name the downloader itself writes
(`<upload_date>_<video_id>.mp4`), because:

- a pointer is not evidence that a file is missing, and not evidence that one is
  present — 179 of 716 pointers resolve, 537 point at files that are gone;
- a file can be on disk with **no pointer naming it** — 36 such files on
  2026-10-29, 22 of them 1080p copies of Qullamaggie videos whose pointer names
  the 720p copy instead.

That second point is why the reset is 21 and not 23: `bEidyFtV-lY` and
`M0pV73RV2qo` have stale pointers, but their media **is** on disk under the
downloader's own name, so their `done` claim legitimately holds.

**A file name can mean several video ids.** `idForms()` tries `<date>_<id>`,
`<id>`, and the `-1080p` suffix, and strips a leading underscore — a September
2026 download run prepended one, and some Qullamaggie ids start with one
themselves, so `_Vn-EBl95hes.mp4` is the video `Vn-EBl95hes` and
`__2urSPdZVec.mp4` is the video `_2urSPdZVec`. Without both spellings, 37 of the
40 orphan `.part` files look like they belong to nothing.

**The reset is safe for the OCR pipeline.** `runAllOcr.js` selects
`status='scanning'`, so a reset row only re-enters the OCR pipeline after a
downloader has fetched it again and set it back to `scanning`.

**The four artifact columns are empty.** `output_path`, `review_reason`,
`selected_timestamp` and `selected_score` are written **only** by
`whiteboard_worker.py command_scan`, which has never run against this catalog
— the Revere OCR goes through `runAllOcr.js`, which writes a probe log instead.
So `status='done'` points at **no artifact through the database**; the artifact
path lives in the probe log, and the probe directories are pruned (3 most
recent per family) while the catalog is permanent.

**The work lists come from one place.** `src/video/videoStatus.js` holds the
meanings, the writers and the candidate status lists; both downloaders build
their SQL filter from it, so they cannot drift apart.
`test/catalogStatusContract.test.js` pins the contract: the schema's CHECK
constraint against the module's list, the downloaders' filters against the
module's, and the invariant that a `scanning` or `done` row has a
`download_path`.

Pinned by `test/reconcileCatalogStatus.test.js`. Its shipped-catalog test needs
the filesystem, so it **skips on a fresh clone** — the media is not in git,
only `state.sqlite` is.

### `fill-dates --refresh`

`fill-dates` normally **skips** the videos that already have a date, which is
what makes a second pass over the same list cheap. But a date resolved wrongly
once was then permanent. `--refresh` re-reads the rows that already have a
date, so a wrong date can be corrected:

```bash
node tools/runWhiteboardWorker.js fill-dates --channel revere --build-listing --refresh
```

The upsert already overwrote `upload_date` with a freshly resolved one, so the
flag's only job is to stop the work-list filter from dropping the row before it
got there. The report gains `refresh` and `dates_changed` (how many dates
actually moved).

### The catalog's real scale, and `fill-dates`

The channel sizes, measured 2026-10-25 with a flat listing (one channel-page
crawl, no per-video work, ~0 CPU):

| channel | videos | notes |
|---|---|---|
| Qullamaggie | 588 | newest upload 2023-12-15 — the channel is dormant |
| Revere | 1,811 | uploads daily |

**A full catalog resolves one video at a time, at ~22 s each** (network wait,
~0.001 s of CPU). Revere is therefore an ~11 h job, and Qullamaggie ~3.5 h.
That is not a mistake in the tool; it is what per-video metadata costs.

Three facts that decide how you run it:

- **The client set matters more than anything else.** Measured on the same
  videos, per video: `mweb` **4.2 s**, `mweb,ios,android,web` **8.5 s**,
  `ios,android,web` **123 s** (on the 181-video Qullamaggie list). yt-dlp
  queries **every** client in the list, so a longer list costs time on every
  video — not only on the ones that fail. `mweb` alone is the fast path.
  `web` alone returns **nothing** (exit 1), and `web_safari,web` returns
  nothing either — `web_safari` is bot-blocked. The catalog's default set is
  `ios,android,web_safari,web`, so every video pays a full *failed*
  `web_safari` attempt before `web` succeeds. Dropping it is ~2× faster.
  `mweb` needs a GVS PO Token for *streaming formats* only; metadata is fine.
- **A partial run is kept.** The worker parses stdout before it looks at the
  exit code, so a run that fails on video 600 keeps videos 1..599. Killing
  the yt-dlp child mid-run is therefore safe and imports what it printed —
  pinned by a test.
- **`fill-dates` does the rest.** The videos the catalog could not resolve are
  left in the DB with an empty `upload_date`. `fill-dates` resolves them
  directly, in `--jobs` parallel batches, then upserts through the same
  `upsert_catalog_rows` (so `status` and `download_path` are never touched).
  It reports `still_missing` so a second pass can pick up what failed.

`fill-dates` has four properties that make a long run safe:

- **It saves per batch, not at the end.** `--batch-size` (default 25) sets how
  many videos one yt-dlp invocation covers, and each batch is written as it
  lands. A run can be interrupted at any point and the work already done
  survives — the same guarantee `catalog` has.
- **It skips videos that already have a date.** So a second pass over the same
  list only fetches the stragglers, which is what makes the slow fallback
  client affordable: run the fast client over everything, then re-run with
  `--extractor-args youtube:player_client=ios,android,web` for the failures.
- **It prints progress per batch** to stderr, so a long run is not a black
  box.
- **It records itself in `catalog_runs`.** The campaign that built the catalog
  left no run row, so the audit table described a run that was not the one
  that did the work.

### The audit table is a log of RUNS, not of videos

`catalog_runs` holds **one row per command invocation**, not one row per
video. The per-video counts live *inside* the row (`inserted_count`,
`updated_count`), so the table's own size has nothing to do with the
catalog's size — and a reader who sums `inserted_count` and compares it with
`COUNT(*) FROM videos` is comparing two different quantities.

Measured on the shipped catalog (2026-10-29): `sum(inserted_count)` = **303**,
`sum(updated_count)` = **897**, against **2,402** video rows. The gap had
three separate causes, and only one of them was a defect:

| cause | rows it explains | a defect? |
|---|---|---|
| the table counts runs, not videos | the whole shape of it | no |
| `tools/importQmgChannel.js` writes `videos` and **never** writes `catalog_runs` | 539 Qullamaggie rows (2026-09-19) | yes — a second writer with no audit (**closed 2026-11-20**) |
| `fill-dates` wrote its audit row only at the very end | 1,582 Revere rows (2026-10-26) | yes — the audit was lost with the run |

**The third was the big one, and it is fixed.** `fill-dates` saved its data
**per batch** (`upsert_catalog_rows` commits at every batch) but wrote its
`catalog_runs` row **after the whole `ThreadPoolExecutor` block finished**. A
run that was cut short therefore kept every row it had written and lost its
record entirely — the work survived and its provenance did not. The 2026-10-26
gap-fill is the visible symptom: the first batch (77 rows at
`2026-10-26T09:40:58`) is `catalog_runs` row 26, and the other **1,582 rows
across 65 batches are accounted for by no audit row at all**. The catalog's
largest population event was invisible in the table that exists to record it.

The fix moves the audit row to the **start** of the run and keeps its counters
in step with the data:

| what | where |
|---|---|
| `record_catalog_run()` returns the new `run_id` | `tools/whiteboard_worker.py` |
| `update_catalog_run()` refreshes the counters of an already-recorded run | `tools/whiteboard_worker.py` |
| the snapshot file and the audit row are written **before** the thread pool starts | `command_fill_dates` |
| `update_catalog_run()` is called **after every batch** | `command_fill_dates` |
| `persist_missing_titles()` returns `(written, inserted)` — the rows it INSERTs count toward `inserted_count` | `tools/whiteboard_worker.py` |

The rule this encodes: **an interrupted run must still leave a row, and that
row must report what it DID, not what it was asked to do.** `row_count` stays
the size of the work list it was given; `inserted_count`/`updated_count` are
what it actually managed. Pinned by
`test/whiteboardWorkerCatalog.test.js` → *"an interrupted fill-dates run still
leaves an audit row"*, which hangs the fake yt-dlp, kills the worker, and
asserts the row is still there with `inserted_count` = the rows that landed.

The second cause is closed (2026-11-20): `tools/importQmgChannel.js` is no
longer a second writer of `videos` with no audit row. It now writes a
`catalog_runs` row **at the start**, before the network work that can fail,
and fills the counters in as it goes — so an interrupted run still leaves a
row, and the row says what it did. Three more defects went with it:

- **The tool could not insert a row at all.** It wrote
  `status = 'cataloged'`, and the schema's CHECK constraint accepts only
  `pending | downloading | scanning | review | done | no_match | error`.
  Every insert failed, and the old per-row loop caught the error and
  counted it as neither inserted nor skipped. The status is now
  **`pending`** — the catalog's own vocabulary: the row exists and the
  media has not been fetched (`src/video/videoStatus.js`).
- **The insert spawned a Python process PER ROW** — 539 interpreter
  starts to write 539 rows. It is now ONE batch in ONE process.
- **The channel was a constant.** `--channel` and `--source-url` are
  arguments now, with the Qullamaggie values as the defaults.
- **The date fetch asked for a bot-blocked client.** The tool used
  `player_client=web_safari`, which this project's own rules call out as
  bot-blocked — it returns nothing, so every date fetch failed. It is now
  `mweb`, the catalog's measured fast metadata path (4.2 s a video, and
  it works).

`tools/importFlatListing.js` had the same class of defect: its audit row
was written **inside** the transaction that wrote the rows, so an
interrupted import left neither. The row now goes in first, in its own
transaction, and its counters are filled in afterwards. Its listing reader
also decoded the file as cp1252 **always**, which mangles every non-ASCII
character of a UTF-8 listing; it now decodes UTF-8 first and falls back to
cp1252, which is the rule the Python worker uses. Both tools take a
`--db` path, so they can be exercised against a scratch catalog.

Pinned by `test/catalogImportTools.test.js` — the audit rows, the counters,
the UTF-8 and cp1252 titles, the literal-`\t` separator, and a
source-level assertion that the audit row is written **before** the
transaction that writes the rows.

### `fill-dates` builds its own work list

The work list used to be a file that only existed on the machine that made it
— the script that built it lived in the temp directory, not in the repository
— so `fill-dates --input` was a dead end for anyone else. It is now derived
from the two inputs that are actually reproducible:

```bash
# Fetch the channel listing, diff it against the DB, resolve what is missing.
# Needs nothing but the channel and the database, so it runs on a fresh clone.
node tools/runWhiteboardWorker.js fill-dates --channel revere --build-listing

# Or use a listing you already have.
node tools/runWhiteboardWorker.js fill-dates --channel revere \
  --from-listing data/catalog_flat/revere.tsv
```

`--input` still works and takes precedence when given.

Two details the reader handles that bit the old path:

- **The separator may be a literal `\t`, not a tab.** The listing in the
  snippet below is produced through a shell, and the shell hands yt-dlp the
  two characters backslash-t, which yt-dlp prints verbatim. Splitting on a
  real tab yields one field per line, so the whole line — id *and* title —
  becomes the `video_id`. The separator is detected once per file, and a
  literal-`\t` listing is read correctly.
- **The bytes may not be UTF-8.** yt-dlp's stdout passes through the console
  codepage on Windows, so a title with an em-dash lands as cp1252. Decoding it
  as UTF-8 mangles every such title in the file. The reader decodes as UTF-8
  first and falls back to cp1252.

A video whose date could not be resolved is still a video, and its title is
known from the listing, so **`fill-dates` stores that title** rather than
throwing it away. An age-restricted upload is the case that matters: nothing
else can ever resolve it, so if the title is not stored it exists only in a
scratch file. An existing title is never overwritten — the listing is a lossy
copy of the titles (the console codepage drops emoji).

### The rows `fill-dates` could not date — `tools/resolveUndatedDates.js`

An **age-restricted** upload is refused by yt-dlp before its metadata is
read, so `fill-dates` cannot date it and the row stays undated forever. An
undated row falls out of every date-keyed layout the pipeline has, so this is
not cosmetic: it is a video the pipeline cannot place in time.

**The watch page carries the date anyway.** Its embedded JSON holds

```json
"uploadDate":"2022-03-03T06:59:31-08:00"
```

and YouTube serves it to a logged-out client even when the video itself is
age-gated. Measured on 2026-10-29: the watch page agreed with the
yt-dlp-resolved date for **12 of 12** Qullamaggie videos whose dates were
already known.

**But a date read out of a web page is not trusted on its own.** The channel
listing is newest-first, so an undated video's date has to fall *between* its
dated neighbours — and that bound comes from a completely different source.
Two independent methods have to agree before anything is written:

```text
older < target <= newer
```

where `newer` is the nearest dated video **above** the target in the listing
and `older` the nearest dated video **below** it. The newer end is inclusive
(two videos can share a day); the older end is exclusive (the listing is
strictly ordered).

The tool refuses, rather than writes, when:

| condition | why |
|---|---|
| the watch page carries no date | nothing to write |
| no listing was supplied | nothing to cross-check against |
| the video is not in the listing | its neighbours are unknown |
| the listing offers **no dated neighbour** | a bound with nothing on either side constrains nothing, so every date would satisfy it — accepting one would mean trusting the page alone |
| the date falls outside the bound | the two methods disagree |
| the page could not be fetched | one unreachable page must not abandon the run |

The last two rules are the ones that matter. A bound that constrains nothing
is not a check, and a run that accepts a date it cannot corroborate is
worse than a run that leaves the row undated.

```bash
node tools/resolveUndatedDates.js --listing data/catalog_flat/qullamaggie.tsv
node tools/resolveUndatedDates.js --listing data/catalog_flat/qullamaggie.tsv --execute
node tools/resolveUndatedDates.js --json
```

Dry-run by default, `--execute` to write. It records a `catalog_runs` row
with `row_count_kind='work_list_videos'` and points `raw_output_path` at a
run snapshot (`data/video_pipeline/catalog/resolve_undated_*.tsv`) that says
**why** each row was or was not dated — the database records the counts, not
the reasons. `listing_complete` is 1 only when every catalog row for the
channel appears in the listing, which is the same test the worker uses.

**On 2026-10-29 this closed the last three undated rows** in the catalog
(all Qullamaggie, all age-restricted): `te9tmNOA38I` → 20220303,
`xNL-i3acbVk` → 20220216, `fhH3wxpQxxE` → 20191029. The catalog now has
**zero** undated rows. The dates were cross-checked against bounds derived
independently from the listing order, and the bounds the tool computed match
those derived bounds exactly.

### The channel slug is NOT the YouTube handle — they do not round-trip

`videos.channel` holds a **logical** name (`revere`, `qullamaggie`). The
YouTube handle is a different string, and for Revere the two are **not
interchangeable**:

| logical channel | handle | |
|---|---|---|
| `revere` | `@revereasset` | the Revere channel |
| `revere` | `@revere` | a **different, unrelated** channel |
| `qullamaggie` | `@Qullamaggie` | (case does not matter here) |

`@revere` and `@revereasset` return **completely disjoint video IDs** — a
listing of one is not the other. So a `source_url` is never built by
interpolating the channel name. `tools/whiteboard_worker.py` looks the handle
up in `CHANNEL_SOURCE_URLS`, falls back to `--source-url`, and only for an
unknown channel reads the URL back from the rows the DB already holds.

This was a real bug: an early version of `fill-dates` built
`https://www.youtube.com/@revere/videos` and stamped it on 1,582 Revere rows
before the fix. The rows' dates and titles were right; only the channel
pointer was wrong, which is exactly the kind of error that a glance at the
data will not catch.

Build the work list from the channel listing and the DB — the flat listing
already carries every title, so only the date is missing:

```bash
py -3 -m yt_dlp --flat-playlist --skip-download --print "%(id)s\t%(title)s" \
  "https://www.youtube.com/@revereasset/videos" > data/catalog_flat/revere.tsv
```

Note the flat listing writes a **literal** `\t`, not a tab, when the template
is passed through a shell — split on `chr(92) + 't'` or pass the template
through Python, where `\t` is a real tab. `fill-dates` reads both, so the
listing can be handed to it directly.

### What is in the repo, and what is only local

> **Dated 2026-10-29.** Since then `derived.sqlite` became an untracked build of `data/derived/`, the Seeking
> Alpha index moved to `data/seekingalpha/catalog.sqlite`, and the Discord payloads to
> `data/discord_pipeline/raw/`: see `docs/infra/data-layout.md`.

| artifact | in git? | notes |
|---|---|---|
| `data/video_pipeline/state.sqlite` | **yes** | the catalog: 2,402 videos, plus the `catalog_runs` audit table. The **only** tracked file under `data/video_pipeline/` (`.gitignore:4-5` ignore the directory and re-include this file) |
| `data/catalog_flat/*.tsv` | no | a **cache**, regenerated in ~4.5 min of metadata-only network time. It carries no `upload_date` — the one field the catalog exists to capture — and it is lossy (cp1252, emoji dropped) |
| `data/catalog_flat/*_needs_date.tsv`, `*_missing.tsv` | no | stale work lists from a completed gap-fill. `fill-dates` derives its own now |
| `data/video_pipeline/catalog/catalog_*.tsv` | no | run snapshots, strictly worse than the DB |
| `data/video_pipeline/catalog/resolve_undated_*.tsv` | no | the run snapshots `tools/resolveUndatedDates.js` points `catalog_runs.raw_output_path` at — they say **why** each row was or was not dated |
| `data/qmg_video_recovery_manifest.json` | **yes** | re-download manifest: the videos whose media is **missing** (535), plus the ones still on disk (181), regenerated from the DB and the filesystem by `tools/inventoryLostVideos.py` — see § 'The recovery manifest' |

The flat listings are **not** worth committing: they are reproducible, they go
stale daily, they hold no dates, and 99.99% of their content is already in
the DB. The three titles they uniquely held — for the age-restricted Qullamaggie
videos — are now in the DB, so nothing is lost by leaving them out.

Four things that were wrong in the committed data and are now fixed:

- **`catalog_runs.raw_output_path` was an absolute Windows path**, so it pointed
  at nothing on another machine. It is now relative to the repository root
  whenever the file it names is inside the repository (`portable_path()`), and
  stays absolute when it is not — there is no honest relative form for a path
  from another machine. `status` resolves it back to an openable path.
- **`catalog_runs` did not say which rows were real.** The worker's own test
  fixtures point at `example.com/mock-playlist`; they were self-labelling, but
  they still made up four of the twenty-eight rows in the audit table and a
  reader had to know that to discount them. The `kind` column now says `live`
  or `fixture`.
- **`missing_upload_dates` counts the rows yt-dlp printed**, not the videos the
  channel has, so every run reports 0 while 3 videos are undated. `fill-dates`
  records the honest number.
- **Two mock rows leaked into the committed DB** — `abc123` / `def456`, the IDs
  from `test/fixtures/mockYtDlpCatalog.py`, carrying `status='done'` and
  `download_path` values for files that do not exist. They reached the tracked
  recovery manifest as re-download targets. Removed on 2026-10-26.

Both changes to `catalog_runs` ship as **migration version 2**
(`_apply_migrations` in `tools/whiteboard_worker.py`), so an existing database
is repaired in place when it is next opened. A fresh database gets the columns
from `data/db/schema.sql` directly.

`data/db/schema.sql` now describes the **`videos` and `catalog_runs` tables
exactly as the shipped catalog has them** — same columns, same order, same
CHECK constraint on `videos.status`. A fresh clone and the shipped database
therefore have the same table shape. Nothing reads the table positionally, so
this is a consistency constraint rather than a functional requirement — but the
two being interchangeable is worth the ordering.

### The gap-fill runs from a fresh clone

`test/catalogFreshClone.test.js` is the proof. It copies the **tracked** files
into a scratch directory — nothing else, no untracked file, nothing left over
from an earlier run — and runs `fill-dates --build-listing` there against a
fake yt-dlp. If the gap-fill ever needs a file that is not in git, that test
fails.

---

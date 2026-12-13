# The tracked data: two computers, one writer per file

### The line endings are part of the record (2026-12-13)

Some tracked files are compared **byte-wise** -- by a test, or by their own
tool's `--check` mode -- and a Windows checkout with `core.autocrlf=true`
rewrites the line endings, so the file on disk stops being the file the
check names. Every one of those checks then fails on a fresh clone, for a
reason that has nothing to do with the code.

Measured on a fresh worktree of this repository:

| the file | the check | the symptom |
|---|---|---|
| `test/fixtures/revere_whiteboard/*.json` | `test/parseWhiteboardHoldings.test.js` | the pinned OCR's **md5** did not match the manifest |
| `config/channels.json` | `tools/exportChannels.js --check` | "config/channels.json is STALE" |
| `STATUS.md` | `tools/buildStatus.js --check` | the same |
| `data/qmg_video_dates.json` | `tools/qmgVideoDates.js --check` | the same |
| `.github/instructions/*.instructions.md` | `tools/syncAgentRules.js --check` | the same |

**The fix is the same one the records already use** (see the `.gitattributes`
entries for the X archive, the Discord payloads and `data/derived/`): the
files that are compared byte-wise are LF on every checkout, whatever
`core.autocrlf` says. The PNGs, the MP4s and the PGM fixtures are binary
and are left alone.

**The rule:** a tracked file that anything compares byte-wise needs a
`text eol=lf` entry in `.gitattributes`. A file that is only read by a
program that parses it does not.

> Moved here verbatim from `CLAUDE.md` on 2026-12-12, when it was cut down to the shared rules in `AGENTS.md`.
> The rules every session needs are in `AGENTS.md`; this file is background, measurement and
> history, read when a task needs it. Numbers are dated where they were measured, and they decay.
> See also: `docs/architecture.md`, `docs/runbooks/second-computer.md`. Index: `docs/README.md`.

<!-- moved verbatim from CLAUDE.md lines 360-576 (6858bf3) -->
### The catalog is written on TWO computers — git cannot merge it

`data/video_pipeline/state.sqlite` (the catalog) is tracked with a **60 MiB
budget**. `derived.sqlite` (the interpretations) is NOT tracked since
2026-12-12: its record is the text in `data/derived/` (see § *`derived.sqlite`
is rebuilt from text*). The budget is `tools/checkCatalogSize.js`, run on every
Claude `git commit`/`git push`
by `tools/guardDestructiveBash.js`). The check measures the **working-copy
files** AND the **staged copies**, so an over-budget catalog blocks every
commit, even one that does not stage it.

**Every git client runs it too, once `core.hooksPath` is set**: the tracked
hooks in `tools/githooks/` (pre-commit: the budget plus a refusal of `.env`
and the Seeking Alpha cookie files; pre-push: the budget of the PUSHED
commits). `core.hooksPath` is local config that a clone does not carry, so
the hooks sat unused until 2026-12-12. `npm run hooks:install` sets it
(`npm install` does too, via `prepare`), and `npm run hooks:check` says
whether it is set. **Run it once on each computer.** Setting it disables
the untracked `.git/hooks/`, whose `.env` guard the tracked pre-commit now
carries. Pinned by `test/gitHooks.test.js`.

**Two computers write the catalog**: the restore computer crawls Seeking
Alpha, the other one crawls X and the podcasts. Git cannot merge a SQLite
file, so **every merge commit keeps one parent's catalog WHOLE and drops the
other's rows silently.** On 2026-12-09 three merges in a row did exactly
that (`3ef3ec5`, `b16fdd6`, `094a6d9`). Among what fell out were the restore
computer's `D:/projects/...` `download_path` values for 722 videos.

### ONE WRITER PER FILE: the Seeking Alpha index has its own database (2026-12-12)

The merge below repairs the problem after the fact. Since 2026-12-12 it is
removed at the source instead: **the Seeking Alpha index is
`data/seekingalpha/catalog.sqlite`** (`src/seekingalpha/catalogDb.js`,
schema `data/db/schema_seekingalpha.sql`), and the catalog has no
`seekingalpha_*` tables. So:

| file | written by |
|---|---|
| `data/video_pipeline/state.sqlite` | this computer (X, Discord, podcasts, transcripts) |
| `data/derived/` (the record of the untracked `derived.sqlite`) | this computer |
| `data/seekingalpha/catalog.sqlite` + `data/seekingalpha/articles/*.json` | the Seeking Alpha crawl (the restore computer) |

and git never has two sides of one SQLite file to merge. The seven Seeking
Alpha tools open `openSeekingAlphaDb()`, never `openCatalog()`
(`test/seekingalphaCatalogDb.test.js` pins it, and that the shipped catalog
has no Seeking Alpha tables). Moved 2026-12-12: 1,080 articles and 3,620
ticker tags, identical column by column; the index is 2.0 MiB and the
catalog went from 28.4 to 26.4 MiB.

**THE RESTORE COMPUTER HAS TO MIGRATE ONCE**, because its own catalog holds
the crawl's newest Seeking Alpha rows:

1. Let the crawl finish, then `npm install` (it activates the git hooks).
2. Keep a copy of its catalog **before** taking main's:
   `cp data/video_pipeline/state.sqlite <outside the repo>/sa_local_catalog.sqlite`.
3. Take main (its `state.sqlite` is main's; keep its own article JSON
   files, and where git reports a conflict on one, keep the LONGER
   `body_text`).
4. `node tools/migrateSeekingAlphaCatalog.js --from <the copy>`: it MERGES
   into the index (later `fetched_at` wins the metadata, the longer body
   wins `body_chars`/`raw_path`, tags are unioned), and it is safe to run
   twice.
5. Commit `data/seekingalpha/` only. That computer no longer has a reason to
   commit `state.sqlite`.

If an old-style catalog arrives here anyway, `mergeCatalogs.js` reports its
Seeking Alpha rows (exit 3) instead of putting the tables back, and prints
the `migrateSeekingAlphaCatalog.js --from` command. If both computers ever
write the Seeking Alpha database, `mergeCatalogs.js` with two copies of it
still unions them by `sa_id`.

**The merge is table-level, and `tools/mergeCatalogs.js` does it:**

```bash
node tools/mergeCatalogs.js --base <this computer's state.sqlite> \
  --other <the crawl computer's state.sqlite> --out <merged.sqlite> \
  --derived data/video_pipeline/derived.sqlite --derived-out <merged-derived.sqlite> \
  --write-articles
```

| what | who owns it | rule |
|---|---|---|
| `seekingalpha_*` | the crawl (`--other`) | union by `sa_id`; the crawl's metadata; the LONGER body; text goes to `data/seekingalpha/articles/<id>.json`, never into the catalog |
| every other table | the base | rows only `--other` has are REPORTED and exit 3 (`--allow-unmerged` to accept); autoincrement ids from two machines cannot be merged blindly |
| a `DERIVED_TABLES` table found in the catalog | `derived.sqlite` | a "MAIN shadow": rows derived lacks (by key) are copied there, the shadow is dropped |

It never writes its inputs: `--out` and `--derived-out` must be new files.
Swap them in only when **no process has the catalog open**: an X crawl
holds it for its whole run. And delete a stale `state.sqlite-wal`/`-shm`
before the new file goes in, because SQLite replays a valid WAL onto
whatever main file it finds. Pinned by `test/mergeCatalogs.test.js`.

**Measured on 2026-12-11** (this computer's catalog + the crawl computer's
finished watchlist, `3b34155`):

| | before | after |
|---|---|---|
| `state.sqlite` | 88.6 MiB | **58.5 MiB** |
| `derived.sqlite` | 60.7 MiB | **58.7 MiB** |
| Seeking Alpha articles | 821 here + 1,047 in `3b34155` | **1,080** (788 in both; 17 kept this computer's longer body) |
| derived shadows in the catalog | 56 (55 empty, `source_calls` with 151 new rows of 20,888) | 0 |
| rows only `--other` had, outside Seeking Alpha | 1 (`source_registry` `x:accounts`, edited here since) | kept the base's row |

The catalog shrank because 14.8 MB of article text left it, the shadows
went, and `VACUUM` reclaimed the free pages.

### The Discord payloads live in tracked files, not the catalog (2026-12-12)

`discord_messages.raw_json`, the full Discord API payload of each message
(attachments, embeds, edits), was **23.8 of the 29 MiB** the table took. The
text itself (`content`) is 2.4 MiB. So the payloads moved to

```
data/discord_pipeline/raw/<source name>/<YYYY-MM>.jsonl
{"id":"<discord_message_id>","posted_at":"<iso>","raw":{...}}
```

sorted by `(posted_at, id)` and LF, so a rewrite of unchanged data is
byte-identical. The catalog row keeps every other column and an EMPTY
`raw_json`. **The catalog went from 58.5 MiB to 28.4 MiB.** All 19,943
payloads were read back through the reader and compared with the originals
before the commit: 19,943 identical.

* **ONE writer of the files**: `tools/discord_pipeline/raw_store.py`
  (`offload_raw_json`). The ingest tools (`ingest_channel`, `import_jsonl`,
  `import_channel`, `clementBackfillAndDownload`) still insert `raw_json`
  as before and then call `offload_after_ingest`, which moves it into the
  files and blanks the column. So a writer that forgets loses nothing: the
  next offload sweeps its rows. A non-empty `raw_json` is the NEWER payload
  and replaces the file's entry, which is how clement refreshes known rows.
  A row is blanked only after its payload was read back and compared.
* **The readers** go through `src/discord/rawStore.js`
  (`createRawLookup(db).jsonOf(row)`). A row whose `raw_json` is still set
  wins.
* `test/discordRawStore.test.js` runs the real Python writer against a
  scratch catalog, and fails when the shipped catalog carries a payload.

```bash
py -3 -m tools.discord_pipeline.raw_store --dry-run   # what would move
py -3 -m tools.discord_pipeline.raw_store --vacuum    # move it, reclaim the pages
```

### `derived.sqlite` is rebuilt from text: `data/derived/` is the record (2026-12-12)

The interpretations (signals, setups, readings, the consensus ledger, the Asym
Market Monitor tape, ...) were a tracked binary: **58.7 of its 60 MiB
budget**, growing ~6 MiB a week, and its 26 committed versions had cost
**302 MiB** of the repository's history, because git stores a whole new copy
of a binary every time and can neither diff nor merge it. So it works the way
the X archive does (the JSONL archive is the record, the SQLite index is
rebuilt). These are TRACKED:

```
data/derived/_meta.json      format, pragmas, AUTOINCREMENT counters, each table's rows + sha256
data/derived/_schema.json    every CREATE statement, as SQLite stores it
data/derived/<table>.jsonl   one row per line, columns in table order, rows in primary-key order
```

and `data/video_pipeline/derived.sqlite` is an UNTRACKED build of them
(`tools/derived_record.py`). Migrated 2026-12-12: **66 tables, 98,764 rows,
72 MB of text**, the largest file `trade_signals.jsonl` at 14.8 MB. The Asym
Market Monitor tape, the biggest block of copied source data in the file
(`asym_monitor_days.groups_json`, 6.4 MiB of Google Sheet JSON), is
`data/derived/asym_monitor_days.jsonl`. A record file that reaches 50 MB
(GitHub's warning size) has to be sharded; `checkCatalogSize.js` says so.

**Exact, not approximate.** Python's sqlite3 keeps each value's storage
class and JSON keeps them apart (`5`, `5.0`, `"5"`, `null`); a BLOB is
`{"$blob": base64}`, a non-finite REAL `{"$real": "inf"}`. The AUTOINCREMENT
counters are restored (a deleted row's id is not reused), and indexes, views
and triggers are created AFTER the rows, so a trigger cannot fire during a
rebuild. A rebuild is swapped in only if it exports to the very same bytes,
and `verify` also compares every value with SQL's own `typeof()`. At the
migration: 0 differences.

**The workflow:**

| when | do |
|---|---|
| a tool wrote derived rows | `npm run derived:export`, then commit ALL of `data/derived/` (`git add -A data/derived`) |
| a `git pull` changed `data/derived/` | nothing: the post-merge hook rebuilds the database when it has no un-exported rows; otherwise it says what to do |
| a fresh clone, or the file is missing | nothing: the first tool that opens it rebuilds it (`ensureDerivedFromRecord`, `src/db/derivedStore.js`) |
| "are they in step?" | `npm run derived:status` |

**The tool refuses the two writes that would lose data.**
`data/video_pipeline/derived.record-sync.json` (untracked) remembers which
record the database last matched, so `status` says `in_sync`, `ahead`
(export), `behind` (rebuild), `diverged` (both changed: a person decides,
with `--force`) or `unknown`. An **export is refused** when the record moved
on, because it would overwrite the pulled rows, and that includes an export
from a fresh, empty database. A **rebuild is refused** when the database has
rows the record lacks, and every rebuild keeps a backup of the file it
replaces (`data/video_pipeline/derived_backups/`, the newest five). A
fingerprint is only paired with the content it was read from, before and
after the read, so a tool writing during an export cannot be mistaken for
`in_sync`.

**The hooks**: pre-commit refuses a staged record that does not match the
database or is only partly staged, and refuses `derived.sqlite` itself; it
only REPORTS a database with un-exported rows. post-merge rebuilds when the
state is `behind`; post-checkout only reports. **One computer writes derived:
this one.** The record is text and git could merge it, but two computers'
AUTOINCREMENT ids would collide.

Pinned by `test/derivedRecord.test.js` (the real tool on values a careless
serializer gets wrong: 2^62, `5.0` vs `5`, `-inf`, a BLOB, NUL, emoji, a
counter gap, a composite key, duplicate rows without a key, a view and a
trigger; and every refusal) and `test/catalogSizeGuard.test.js` (the record
is tracked, the binary is not).

```bash
npm run derived:status
npm run derived:export
npm run derived:rebuild
npm run derived:verify     # rebuild into a scratch file and compare every value
```

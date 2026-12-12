---
paths:
  - "data/db/**"
  - "src/db/**"
  - "data/derived/**"
  - "tools/whiteboard_worker.py"
  - "tools/runWhiteboardWorker.js"
  - "tools/mergeCatalogs.js"
  - "tools/derived_record.py"
  - "tools/derivedRecord.js"
  - "tools/import*.js"
  - "tools/*Catalog*.js"
  - "tools/resolveUndatedDates.js"
  - "tools/checkCatalogSize.js"
  - "tools/githooks/**"
  - "src/video/videoStatus.js"
  - "src/seekingalpha/catalog*.js"
  - "src/discord/rawStore.js"
  - "tools/discord_pipeline/raw_store.py"
---

# The catalog and the tracked data

- Three schema files, three databases: catalog tables in `data/db/schema.sql` (run on every
  `openCatalog()`), interpretations in `data/db/schema_derived.sql` with `DERIVED_TABLES`
  (`src/db/derivedStore.js`), Seeking Alpha in `data/db/schema_seekingalpha.sql`. A table left in the
  wrong schema file comes back as an empty shadow in the wrong database.
- Unqualified DDL on a catalog connection lands in MAIN: create a derived table with
  `ensureDerivedTable()`.
- Migrations (`_apply_migrations` in `tools/whiteboard_worker.py`) are version-gated and additive. A
  version, once applied anywhere, is closed: change something with a new version.
- A stored path is repo-relative when it can be. `portable_stored_path()` (Python) and
  `toPortablePath()` (JS) must agree (`test/catalogPathPortability.test.js`).
- A crawl or import writes its `catalog_runs` row FIRST and updates the counters as it goes, so an
  interrupted run still leaves a row that says what it did.
- `videos.status` is the OCR lifecycle (`src/video/videoStatus.js`); for transcript channels it says
  nothing.
- `derived.sqlite` is a build of `data/derived/`: export after writing (`npm run derived:export`).
  The tool refuses an export that would overwrite pulled rows and a rebuild that would drop rows not
  yet exported; read `npm run derived:status` before any `--force`.
- Discord writers insert `raw_json` and then call `offload_after_ingest`; readers use
  `createRawLookup` (`src/discord/rawStore.js`).
- Never replace a SQLite file that another process has open, and delete a stale `-wal`/`-shm` before
  swapping a file in: SQLite replays a valid WAL onto whatever main file it finds.
- Background: `docs/infra/catalog.md`, `docs/infra/data-layout.md`.

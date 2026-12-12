# Runbook: the second computer

Two computers work on this repository. **This computer** (the X, Discord and podcast one) writes the
catalog and the derived data. **The restore computer** keeps the video library under
`D:/projects/portfolio_analyzer_revere_media` and runs the Seeking Alpha crawl. Git cannot merge a
SQLite file, so since 2026-12-12 each tracked database has one writer (`docs/infra/data-layout.md`).

This runbook is for the restore computer. Run the one-time part once, the first time it pulls
`main` at or after commit `6858bf3`.

## One time

1. **Let the Seeking Alpha crawl finish**, or stop it between two articles. Nothing may hold the
   catalog open during these steps.
2. **Copy the local catalog aside, before anything else.** It holds the crawl's newest Seeking Alpha
   rows, and they exist nowhere else:

   ```bash
   cp data/video_pipeline/state.sqlite ../sa_local_catalog.sqlite
   ```

   If `data/video_pipeline/derived.sqlite` was changed locally, copy it aside too. This computer is
   not supposed to write it, so it normally wasn't.
3. **Take `main`.** Commit or put aside your own work first; use a tagged stash
   (`git stash push -m "<name>" -- <paths>`), never a bare `git stash`. Git refuses to pull over
   local changes to the two databases. Their copies are safe from step 2, so discard the local
   versions and pull:

   ```bash
   git checkout -- data/video_pipeline/state.sqlite data/video_pipeline/derived.sqlite
   git pull
   ```

   The pull removes the tracked `derived.sqlite`: it is now built from `data/derived/`.
4. **Activate the git hooks:**

   ```bash
   npm install
   npm run hooks:check
   ```

5. **Build `derived.sqlite`.** The first tool that opens the catalog does it by itself; to do it now
   and check:

   ```bash
   npm run derived:rebuild
   npm run derived:status        # in_sync
   ```

6. **Merge the crawl's Seeking Alpha rows into the new index.** Do a dry run first, then the real
   run. The merge keeps the later-fetched metadata and the longer body, so it is safe to repeat. No
   `--drop`: that would only edit the copy.

   ```bash
   node tools/migrateSeekingAlphaCatalog.js --from ../sa_local_catalog.sqlite --dry-run
   node tools/migrateSeekingAlphaCatalog.js --from ../sa_local_catalog.sqlite
   ```

7. **Keep the computer's own article files.** If git reports a conflict on a
   `data/seekingalpha/articles/<id>.json`, keep the version with the longer `body_text`.
8. **Commit `data/seekingalpha/` only**, with explicit paths, and push when the user says so.

## From then on

- The Seeking Alpha crawl writes `data/seekingalpha/` only. This computer commits neither
  `data/video_pipeline/state.sqlite` nor `data/derived/`.
- If a catalog has to be merged anyway, use `tools/mergeCatalogs.js` with this computer's catalog
  as the base (`docs/infra/data-layout.md`). It reports an old-style catalog's Seeking Alpha rows
  instead of copying them back.
- The media resolves by itself: `tools/mediaRoot.js` finds `D:/projects/portfolio_analyzer_revere_media`
  when it exists.
- After every pull the post-merge hook rebuilds `derived.sqlite` when the record moved and the local
  file did not. `npm run derived:status` says where things stand.

## Checks

```bash
npm run hooks:check            # core.hooksPath = tools/githooks
npm run derived:status         # in_sync
node tools/checkCatalogSize.js # exits 0
```

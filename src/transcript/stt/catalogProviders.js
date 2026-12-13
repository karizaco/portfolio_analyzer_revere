'use strict';

// Can the catalog RECORD a transcript from this provider?
//
// `video_transcripts.provider` is CHECK-constrained. Until migration 12
// (tools/whiteboard_worker.py) the list was youtube_auto / deepgram /
// manual, so a Speechmatics transcript inserted into an older catalog
// fails -- AFTER the audio was paid for. A tool checks the providers it may
// use at the START of the run instead, and says how to migrate.
//
// The migrations are Python's (`_apply_migrations`); the JS tools open the
// catalog with schema.sql only, which cannot widen an existing table. So
// this does not migrate, it refuses with the command that does.

const MIGRATE_COMMAND = 'node tools/runWhiteboardWorker.js init';

/**
 * Does the catalog's `video_transcripts` table accept this provider?
 *
 * @param {import('node:sqlite').DatabaseSync} db - the catalog
 * @param {string} provider
 * @returns {boolean}
 */
function catalogAcceptsProvider(db, provider) {
  const row = db.prepare(
    "SELECT sql FROM main.sqlite_master WHERE type = 'table' AND name = 'video_transcripts'",
  ).get();
  // No table yet: schema.sql creates it with the full list.
  if (!row || !row.sql) return true;
  if (!/CHECK\s*\(\s*provider\s+IN/i.test(row.sql)) return true;
  return row.sql.includes(`'${String(provider)}'`);
}

/**
 * Refuse to start a run whose transcripts the catalog could not record.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string[]} providers
 */
function assertCatalogAcceptsProviders(db, providers) {
  const refused = (providers || []).filter((name) => !catalogAcceptsProvider(db, name));
  if (!refused.length) return;
  throw new Error(
    `the catalog cannot record a transcript from ${refused.join(', ')} yet: its video_transcripts table predates `
    + `catalog migration 12. Run \`${MIGRATE_COMMAND}\` once (it applies the catalog migrations), then run this again.`,
  );
}

module.exports = {
  MIGRATE_COMMAND,
  assertCatalogAcceptsProviders,
  catalogAcceptsProvider,
};

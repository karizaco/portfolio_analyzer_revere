'use strict';

/**
 * The Lance Breitstein tables. They are declared in
 * `data/db/schema_derived.sql`; this module only makes sure a connection
 * has the derived file attached (which runs that schema) before a writer
 * touches them.
 */

const { attachDerived } = require('../db/derivedStore');

// Rebuilt whole by tools/catalogLancebreitstein.js on every run.
const LANCEB_CATALOG_TABLES = Object.freeze([
  'lanceb_documents',
  'lanceb_videos',
  'lanceb_report_cards',
  'lanceb_card_sections',
  'lanceb_card_segments',
  'lanceb_card_trades',
  'lanceb_doc_items',
  'lanceb_card_mentions',
]);

// Written incrementally by their own tools and keyed by video_id +
// fingerprint. The catalog never deletes them; it only marks them stale.
const LANCEB_EVIDENCE_TABLES = Object.freeze([
  'lanceb_frame_dates',
  'lanceb_video_dates',
]);

const LANCEB_TABLES = Object.freeze([...LANCEB_CATALOG_TABLES, ...LANCEB_EVIDENCE_TABLES]);

/**
 * Flag evidence read from a video that is gone or whose file changed.
 * An empty catalog fingerprint (a `--no-probe` run) proves nothing, so
 * it leaves the status alone; a matching fingerprint makes it current again.
 *
 * @param {import('node:sqlite').DatabaseSync} db - derived attached
 * @returns {number} rows whose status changed
 */
function markStaleEvidence(db) {
  const same = `EXISTS (SELECT 1 FROM derived.lanceb_videos v
                        WHERE v.video_id = e.video_id AND v.fingerprint = e.fingerprint)`;
  const unprobed = `EXISTS (SELECT 1 FROM derived.lanceb_videos v
                            WHERE v.video_id = e.video_id AND v.fingerprint = '')`;
  let changed = 0;
  for (const table of LANCEB_EVIDENCE_TABLES) {
    changed += Number(db.prepare(
      `UPDATE derived.${table} AS e SET status = 'stale'
       WHERE status <> 'stale' AND NOT ${same} AND NOT ${unprobed}`
    ).run().changes);
    changed += Number(db.prepare(
      `UPDATE derived.${table} AS e SET status = 'current' WHERE status <> 'current' AND ${same}`
    ).run().changes);
  }
  return changed;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} [options] - passed to `attachDerived` (`derivedPath`
 *   points a test at an isolated file)
 */
function ensureLancebSchema(db, options = {}) {
  db.exec('PRAGMA busy_timeout = 60000');
  attachDerived(db, options);
}

module.exports = {
  LANCEB_CATALOG_TABLES,
  LANCEB_EVIDENCE_TABLES,
  LANCEB_TABLES,
  ensureLancebSchema,
  markStaleEvidence,
};

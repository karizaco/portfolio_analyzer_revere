'use strict';

/**
 * Open the catalog the way every source's tools open it.
 *
 * WHY IT IS A MODULE AND NOT A COPY IN EVERY TOOL
 *
 * Opening the catalog means three things, and getting any of them wrong is
 * a bug that only shows up on a fresh clone:
 *
 *   1. execute `data/db/schema.sql`, so the CATALOG tables exist -- the
 *      catalogue is what describes the SOURCE, and it lives in the
 *      tracked catalog file;
 *   2. ATTACH the derived file, so the INTERPRETATIONS live beside it
 *      without every tool's SQL changing (the derived file was split out
 *      of the catalog for the GitHub size limit -- see
 *      src/db/derivedStore.js);
 *   3. apply the derived schema when the file is opened for WRITING, so a
 *      table added to `schema_derived.sql` reaches the tracked file.
 *
 * A scratch catalog -- a test, a one-off copy -- gets a SIBLING derived
 * file rather than the production one. Attaching the production file from
 * a temp catalog is how a test would write into the committed
 * interpretations.
 */

const fs = require('node:fs');
const path = require('node:path');

const { attachDerived, derivedPathFor, ensureDerivedSchema } = require('./derivedStore');

const ROOT = path.resolve(__dirname, '..', '..');
const CATALOG_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const SCHEMA_PATH = path.join(ROOT, 'data', 'db', 'schema.sql');

/**
 * Open the catalog with the source tables in it.
 *
 * @param {object} [options]
 * @param {string} [options.path] - another catalog
 * @param {boolean} [options.readOnly] - do not rewrite the derived schema
 * @returns {import('node:sqlite').DatabaseSync}
 */
function openCatalog(options = {}) {
  // eslint-disable-next-line global-require
  const { DatabaseSync } = require('node:sqlite');
  const file = options.path || CATALOG_DB_PATH;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 60000');
  // The catalog schema is executed on EVERY open, exactly as the Python
  // worker does it: every statement is `CREATE TABLE IF NOT EXISTS`, so
  // applying it to a catalog that already has the tables changes nothing
  // and applying it to a fresh clone is what makes the clone work.
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));

  // The production catalog sees the production derived file; a scratch
  // catalog -- a test, a one-off copy -- gets a SIBLING derived file.
  // Attaching the production file from a scratch catalog is how a test
  // would write into the committed interpretations.
  let derivedPath = options.derivedPath;
  if (!derivedPath) {
    try {
      derivedPath = derivedPathFor(db);
    } catch (error) {
      // An in-memory catalog has no file to sit beside.
      derivedPath = undefined;
    }
  }

  if (!options.readOnly && derivedPath) ensureDerivedSchema(derivedPath);
  attachDerived(db, { derivedPath, createSchema: false });
  return db;
}

module.exports = {
  CATALOG_DB_PATH,
  SCHEMA_PATH,
  openCatalog,
};



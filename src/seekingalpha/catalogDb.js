'use strict';

/**
 * The Seeking Alpha index, in its OWN database: data/seekingalpha/catalog.sqlite.
 *
 * WHY IT LEFT THE CATALOG
 *
 * state.sqlite is written on two computers: this one crawls X, Discord and
 * the podcasts, the restore computer crawls Seeking Alpha. Git cannot merge a
 * SQLite file, so every merge kept one side's catalog whole and dropped the
 * other's rows (three merges in a row on 2026-12-09), and every Seeking Alpha
 * push needed a table-level merge by hand (tools/mergeCatalogs.js).
 *
 * One writer per file removes the problem instead of repairing it: only the
 * Seeking Alpha crawl writes this file, and it never writes state.sqlite.
 * Git then never has two sides of either file to merge.
 *
 * The article TEXT is not here either: it is data/seekingalpha/articles/
 * <sa_id>.json (src/seekingalpha/articleStore.js). This file is the index.
 *
 * The journal mode stays DELETE (the SQLite default), so no -wal/-shm files
 * sit beside a tracked file.
 */

const fs = require('node:fs');
const path = require('node:path');
const { ensureSeekingAlphaSchema } = require('./catalogSchema');

const ROOT = path.resolve(__dirname, '..', '..');
const SA_DB_PATH = path.join(ROOT, 'data', 'seekingalpha', 'catalog.sqlite');
const SA_SCHEMA_PATH = path.join(ROOT, 'data', 'db', 'schema_seekingalpha.sql');
const SA_TABLES = ['seekingalpha_articles', 'seekingalpha_article_tickers'];

/**
 * @param {object} [options]
 * @param {string} [options.path] another Seeking Alpha database (a test, a scratch copy)
 * @param {boolean} [options.readOnly]
 * @returns {import('node:sqlite').DatabaseSync}
 */
function openSeekingAlphaDb(options = {}) {
  // eslint-disable-next-line global-require
  const { DatabaseSync } = require('node:sqlite');
  const file = options.path || SA_DB_PATH;
  if (options.readOnly) {
    const db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 60000');
    return db;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 60000');
  db.exec(fs.readFileSync(SA_SCHEMA_PATH, 'utf8'));
  ensureSeekingAlphaSchema(db);
  return db;
}

module.exports = {
  SA_DB_PATH,
  SA_SCHEMA_PATH,
  SA_TABLES,
  openSeekingAlphaDb,
};

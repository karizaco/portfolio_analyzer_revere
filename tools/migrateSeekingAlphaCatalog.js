'use strict';

/**
 * Move the Seeking Alpha index out of the catalog into its own database.
 *
 *   node tools/migrateSeekingAlphaCatalog.js --dry-run
 *   node tools/migrateSeekingAlphaCatalog.js            merge state.sqlite's rows in
 *   node tools/migrateSeekingAlphaCatalog.js --drop     ...and then drop the tables
 *                                                       from state.sqlite (+ VACUUM)
 *   node tools/migrateSeekingAlphaCatalog.js --from <a catalog copy>
 *
 * It MERGES (src/seekingalpha/catalogMigrate.js): an article both sides have
 * takes the later-fetched metadata and the longer body, so it is safe to run
 * on the restore computer after `git pull` brought a target that is older
 * than its own crawl. --drop runs only when every source article is in the
 * target afterwards. Exit 0 done, 1 failure, 3 articles missing after the merge.
 */

const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { CATALOG_DB_PATH } = require('../src/db/catalog');
const { SA_DB_PATH, SA_TABLES, openSeekingAlphaDb } = require('../src/seekingalpha/catalogDb');
const { importSeekingAlpha } = require('../src/seekingalpha/catalogMigrate');

function flag(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function main() {
  const from = path.resolve(flag('--from') || CATALOG_DB_PATH);
  const to = path.resolve(flag('--to') || SA_DB_PATH);
  const dryRun = process.argv.includes('--dry-run');
  const drop = process.argv.includes('--drop');
  if (from === to) throw new Error('--from and --to are the same file');

  const fromDb = new DatabaseSync(from, { readOnly: dryRun || !drop });
  fromDb.exec('PRAGMA busy_timeout = 60000');
  const toDb = openSeekingAlphaDb({ path: to });
  let report;
  try {
    report = importSeekingAlpha(fromDb, toDb, { dryRun });
    report.from = from;
    report.to = to;
    if (drop && !dryRun && report.from_has_tables) {
      if (report.missing_after.length) {
        report.dropped = false;
      } else {
        for (const table of [...SA_TABLES].reverse()) fromDb.exec(`DROP TABLE IF EXISTS ${table}`);
        fromDb.exec('VACUUM');
        report.dropped = true;
      }
    }
  } finally {
    toDb.close();
    fromDb.close();
  }
  console.log(JSON.stringify(report, null, 2));
  if (report.missing_after.length) process.exitCode = 3;
}

try {
  main();
} catch (error) {
  console.error(`migrateSeekingAlphaCatalog: ${error.message}`);
  process.exitCode = 1;
}

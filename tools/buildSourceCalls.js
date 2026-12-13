'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Build the unified call table.
//
// Every source in the registry is asked for its calls, in one shape, and
// the rows are written to `source_calls`. The sources keep their own
// modules; this only collects.
//
// It also writes the registry itself into `source_registry`, so the
// catalogue says which sources exist, which family each is in, and which
// table it is read from.
//
// Usage:
//   node tools/buildSourceCalls.js
//   node tools/buildSourceCalls.js --json
//   node tools/buildSourceCalls.js --dry-run

const { openCatalog } = require('../src/db/catalog');
const { adapterFor } = require('../src/sources/adapters');
const { replaceSourceCalls } = require('../src/sources/store');
const { PARSER_VERSION, SOURCES, sourceIds } = require('../src/sources/registry');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

/**
 * Write the registry into the catalogue.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {void}
 */
function saveRegistry(db, extra) {
  const insert = db.prepare(`
    INSERT INTO source_registry (
      source_id, source_family, label, platform, adapter, person_key, enabled, note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id) DO UPDATE SET
      source_family = excluded.source_family,
      label = excluded.label,
      platform = excluded.platform,
      adapter = excluded.adapter,
      person_key = excluded.person_key,
      enabled = excluded.enabled,
      note = excluded.note
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const sourceId of sourceIds()) {
      const entry = SOURCES[sourceId];
      insert.run(
        sourceId,
        entry.family,
        entry.label || '',
        entry.platform || '',
        entry.adapter || '',
        entry.person || '',
        1,
        entry.note || '',
      );
    }
    // A source that the registry does not know -- an X account, which is
    // discovered from the corpus rather than declared -- is registered
    // with the family its own rows carry.
    for (const [sourceId, family, label] of extra || []) {
      insert.run(sourceId, family, label || sourceId, 'x', 'x', '', 1, 'Discovered from the corpus.');
    }
    // A row the code registry no longer has is a renamed id. Keeping it next
    // to the new id makes one source look like two. Drop it only when nothing
    // still names it: a call row, or a consensus member, must keep its row or
    // the report could not explain that call.
    const keep = new Set([...sourceIds(), ...(extra || []).map((row) => row[0])]);
    const hasDerivedTable = (name) => {
      try {
        return Boolean(db.prepare("SELECT 1 FROM derived.sqlite_master WHERE type = 'table' AND name = ?").get(name));
      } catch {
        return false;
      }
    };
    const hasCalls = hasDerivedTable('source_calls');
    const hasConsensus = hasDerivedTable('consensus_signals');
    const stale = db.prepare('SELECT source_id FROM source_registry').all()
      .map((row) => row.source_id)
      .filter((id) => !keep.has(id));
    for (const id of stale) {
      const inCalls = hasCalls
        && db.prepare('SELECT 1 FROM derived.source_calls WHERE source_id = ? LIMIT 1').get(id);
      const inConsensus = hasConsensus
        && db.prepare("SELECT 1 FROM derived.consensus_signals WHERE members_json LIKE ? ESCAPE '\\' LIMIT 1")
          .get(`%"source_id":"${String(id).replace(/[\\%_]/g, '\\$&')}"%`);
      if (!inCalls && !inConsensus) {
        db.prepare('DELETE FROM source_registry WHERE source_id = ?').run(id);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});

  const rows = [];
  const summary = [];
  for (const sourceId of sourceIds()) {
    const entry = SOURCES[sourceId];
    const reader = adapterFor(entry.adapter);
    if (!reader) {
      summary.push({ source_id: sourceId, status: 'no adapter', calls: 0 });
      continue;
    }
    let calls = [];
    let error = '';
    try {
      // The registry calls it `family`; the adapters and the ledger call
      // it `source_family`. The builder is where the two meet, and it
      // passes BOTH -- an earlier version passed only `family`, and every
      // row came out with an empty family, which made every pair of calls
      // look like the same voice and left the consensus empty.
      calls = reader(db, { ...entry, source_id: sourceId, source_family: entry.family });
    } catch (err) {
      error = err.message;
    }
    const decisive = calls.filter((call) => call.direction).length;
    const dated = calls.filter((call) => call.call_date).length;
    const undated = calls.length - dated;
    for (const call of calls) rows.push(call);
    summary.push({
      source_id: sourceId,
      family: entry.family,
      status: error ? 'error' : 'ok',
      error,
      calls: calls.length,
      decisive,
      undated,
    });
  }

  if (!options.dryRun) {
    replaceSourceCalls(db, rows, PARSER_VERSION);
    const known = new Set(sourceIds());
    const extra = [...new Map(rows
      .filter((row) => !known.has(row.source_id))
      .map((row) => [row.source_id, row.source_family, row.source_id])).entries()];
    saveRegistry(db, extra);
  }

  const decisive = rows.filter((row) => row.direction).length;
  const dated = rows.filter((row) => row.call_date).length;

  if (options.json) {
    console.log(JSON.stringify({
      summary,
      totals: {
        calls: rows.length,
        decisive,
        dated,
        undated: rows.length - dated,
        tickers: new Set(rows.map((row) => row.ticker)).size,
      },
    }, null, 2));
  } else {
    for (const row of summary) {
      console.log(
        `${row.source_id.padEnd(26)} ${String(row.status).padEnd(10)} calls=${String(row.calls).padStart(6)} `
        + `decisive=${String(row.decisive).padStart(6)} undated=${String(row.undated).padStart(5)}`,
      );
      if (row.error) console.log(`    ${row.error}`);
    }
    console.log(`\ntotal calls ${rows.length}  decisive ${decisive}  dated ${dated}  undated ${rows.length - dated}`);
    console.log(`distinct instruments ${new Set(rows.map((row) => row.ticker)).size}`);
  }
  db.close();
}

module.exports = { saveRegistry };

if (require.main === module) main();



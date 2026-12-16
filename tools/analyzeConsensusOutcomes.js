'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Score the consensus.
//
// The consensus is scored as if it were a SOURCE: the same engine, the
// same entry rule, the same SPY baseline, and the same `assessEdge` verdict
// that every other source gets. Nothing here is a new scoring rule.
//
// The verdict is the project's own, and so are the thresholds: `assessEdge`
// says `insufficient_n` below n = 30, and calls nothing an edge below
// n = 50 or under a 0.08 difference from the baseline. If the consensus
// cannot clear that bar, THAT is the finding, and the answer is a wider
// corpus rather than a looser rule.
//
// Usage:
//   node tools/analyzeConsensusOutcomes.js
//   node tools/analyzeConsensusOutcomes.js --json
//   node tools/analyzeConsensusOutcomes.js --write-csv

const fs = require('node:fs');
const path = require('node:path');

const { openCatalog } = require('../src/db/catalog');
const { PARSER_VERSION } = require('../src/sources/registry');
const { scoreConsensus } = require('../src/sources/outcomes');
const { writeCsv } = require('../src/write/writeCsv');

const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(ROOT, 'data', 'price_cache', 'yahoo');

// The columns of data/consensus_outcomes.csv.
//
// They are the fields the SCORED ROW actually carries. `scoreSignalOutcome`
// returns `event_date` and `bias` -- not `signal_date` and `direction` --
// so the CSV used to write two empty columns and could not be joined back
// to the clusters it came from.
const CONSENSUS_OUTCOME_COLUMNS = [
  'ticker',
  'event_date',
  'bias',
  'family_count',
  'source_count',
  'conflicting_families',
  'hit_1w',
  'return_1w',
  'hit_1m',
  'return_1m',
];

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  json: argv.includes('--json'),
  writeCsv: argv.includes('--write-csv'),
};

/**
 * A rate as a percentage.
 *
 * @param {unknown} value
 * @returns {string}
 */
function pct(value) {
  if (value === null || value === undefined) return 'n/a';
  const parsed = Number(value);
  return Number.isFinite(parsed) ? `${(parsed * 100).toFixed(1)}%` : 'n/a';
}

async function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const signals = db.prepare(`
    SELECT ticker, signal_date, direction, family_count, source_count,
           conflicting_families, members_json
    FROM derived.consensus_signals
    WHERE parser_version = ?
    ORDER BY signal_date, ticker
  `).all(PARSER_VERSION);

  if (!signals.length) {
    console.log('no consensus signals have been built; run tools/buildConsensusSignals.js first');
    db.close();
    return;
  }

  console.log(`[consensus-outcomes] signals=${signals.length} tickers=${new Set(signals.map((r) => r.ticker)).size}`);
  const result = await scoreConsensus(signals, { cacheDirectory: CACHE_DIR });
  const { summary, baseline, verdict_1w: verdict1w, verdict_1m: verdict1m, without_transcript: without } = result;

  if (options.writeCsv) {
    const file = path.join(ROOT, 'data', 'consensus_outcomes.csv');
    await writeCsv(file, CONSENSUS_OUTCOME_COLUMNS, result.scored.map((row) => ({
      ticker: row.ticker,
      event_date: row.event_date,
      bias: row.bias,
      family_count: row.family_count,
      source_count: row.source_count,
      conflicting_families: row.conflicting_families,
      hit_1w: row.hit_1w,
      return_1w: row.return_1w,
      hit_1m: row.hit_1m,
      return_1m: row.return_1m,
    })));
    console.log(`wrote ${file}`);
  }

  if (options.json) {
    console.log(JSON.stringify({ summary, baseline, verdict_1w: verdict1w, verdict_1m: verdict1m, without_transcript: without }, null, 2));
    db.close();
    return;
  }

  console.log('\nconsensus vs the index');
  console.log(`  n            ${result.scored.length}`);
  console.log(`  hit rate     1w ${pct(summary.hit_rate_1w)}   1m ${pct(summary.hit_rate_1m)}`);
  console.log(`  SPY baseline 1w ${pct(baseline && baseline.hit_rate_1w)}   1m ${pct(baseline && baseline.hit_rate_1m)}`);
  console.log(`  verdict       1w ${verdict1w}   1m ${verdict1m}`);
  if (without) {
    console.log(`\nwithout the transcript family (n=${without.n}, scored 1w ${without.scored_1w})`);
    console.log(`  hit rate     1w ${pct(without.hit_rate_1w)}   verdict ${without.verdict}`);
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

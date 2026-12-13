'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Build the consensus signals.
//
// It reads the unified call table, clusters the calls that agree -- two or
// more INDEPENDENT families, the same instrument, the same side, inside a
// window -- and writes one row per cluster.
//
// The conflicts are kept: a ticker where two families disagree inside the
// window is a measurement, and it is the more interesting number.
//
// Usage:
//   node tools/buildConsensusSignals.js
//   node tools/buildConsensusSignals.js --window 5 --json
//   node tools/buildConsensusSignals.js --dry-run

const { openCatalog } = require('../src/db/catalog');
const { buildConsensus } = require('../src/sources/consensus');
const { PARSER_VERSION } = require('../src/sources/registry');
const { replaceConsensusSignals } = require('../src/sources/store');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  windowDays: Number(readFlag('--window') || 5),
  minFamilies: Number(readFlag('--min-families') || 2),
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const calls = db.prepare(`
    SELECT source_id, source_family, call_kind, ticker, direction, action,
           call_date, confidence, claim_kind, source_claim_kind, evidence_text,
           ref_table, ref_id
    FROM derived.source_calls
    WHERE parser_version = ?
    ORDER BY ticker, call_date, id
  `).all(PARSER_VERSION);

  const built = buildConsensus(calls, {
    windowDays: options.windowDays,
    minFamilies: options.minFamilies,
  });

  if (!options.dryRun) replaceConsensusSignals(db, built.signals, PARSER_VERSION);

  if (options.json) {
    console.log(JSON.stringify({ stats: built.stats, signals: built.signals }, null, 2));
    db.close();
    return;
  }

  const stats = built.stats;
  console.log(`[consensus] calls ${stats.calls_considered}  window ${stats.window_days}d  min families ${stats.min_families}`);
  console.log(`  excluded ${stats.calls_excluded} calls whose claim kind is not one of ${JSON.stringify(stats.scored_claim_kinds)} -- a graded call, an intention, a position held now, or somebody else's claim, and the shared engine will not score them.`);
  console.log(`  signals ${stats.signals}  (bullish ${stats.bullish} / bearish ${stats.bearish})  tickers ${stats.tickers}  families ${stats.families}`);
  console.log(`  signals with a conflict inside the window: ${stats.conflicts}`);
  console.log(`  cluster sizes (by independent families): ${JSON.stringify(stats.cluster_sizes)}`);
  console.log('  which families agreed:');
  for (const [pair, count] of stats.pairs.slice(0, 12)) console.log(`    ${pair.padEnd(34)} ${count}`);
  db.close();
}

main();


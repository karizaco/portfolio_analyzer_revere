'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Build the consensus dashboard.
//
// It reads the clusters, the registry and the outcome of the consensus,
// and writes one self-contained HTML file.
//
// The outcomes are OPTIONAL: a dashboard built on a machine with no
// network says so rather than showing zeros.
//
// Usage:
//   node tools/reportConsensus.js
//   node tools/reportConsensus.js --no-outcomes
//   node tools/reportConsensus.js --out data/consensus_dashboard.html

const fs = require('node:fs');
const path = require('node:path');

const { openCatalog } = require('../src/db/catalog');
const { FAMILIES, PARSER_VERSION } = require('../src/sources/registry');
const { scoreConsensus } = require('../src/sources/outcomes');
const { renderConsensusReport } = require('../src/report/consensusReport');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'consensus_dashboard.html');
const CACHE_DIR = path.join(ROOT, 'data', 'price_cache', 'yahoo');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  out: readFlag('--out') ? path.resolve(readFlag('--out')) : DEFAULT_OUT,
  withOutcomes: !argv.includes('--no-outcomes'),
};

/**
 * The coverage funnel.
 *
 * @param {object} counts
 * @returns {object[]}
 */
function buildCoverage(counts) {
  const registered = counts.sources;
  const withCalls = counts.sourcesWithCalls;
  return [
    {
      stage: 'Sources registered',
      count: registered,
      denominator: registered,
      status: registered ? 'complete' : 'not_started',
      reason: '',
    },
    {
      stage: 'Sources with calls',
      count: withCalls,
      denominator: registered,
      status: withCalls === registered ? 'complete' : (withCalls ? 'partial' : 'not_started'),
      reason: withCalls === registered ? '' : 'a registered source with no calls yet',
    },
    {
      stage: 'Calls in the ledger',
      count: counts.calls,
      denominator: counts.calls || null,
      status: counts.calls ? 'complete' : 'not_started',
      reason: counts.calls ? '' : 'the call table has not been built',
    },
    {
      stage: 'Clusters built',
      count: counts.signals,
      denominator: counts.calls || null,
      status: counts.signals ? 'complete' : 'not_started',
      reason: counts.signals ? '' : 'no two independent families agreed',
    },
    {
      stage: 'Clusters scored',
      count: counts.scored,
      denominator: counts.signals || null,
      status: counts.signals ? (counts.scored ? 'partial' : 'partial') : 'not_started',
      reason: counts.signals && !counts.scored ? 'the prices have not been fetched yet' : '',
    },
  ];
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

  const registry = db.prepare('SELECT source_id, source_family, label, person_key, note FROM source_registry ORDER BY source_id').all();
  const calls = db.prepare('SELECT COUNT(*) AS n FROM derived.source_calls WHERE parser_version = ?').get(PARSER_VERSION);
  const sourcesWithCalls = db.prepare("SELECT COUNT(DISTINCT source_id) AS n FROM derived.source_calls WHERE parser_version = ? AND direction <> '' AND call_date <> ''").get(PARSER_VERSION);

  let outcome = null;
  if (options.withOutcomes && signals.length) {
    try {
      const result = await scoreConsensus(signals, { cacheDirectory: CACHE_DIR });
      outcome = {
        n: result.scored.length,
        hit_rate_1w: result.summary.hit_rate_1w,
        hit_rate_1m: result.summary.hit_rate_1m,
        baseline_1w: result.baseline && result.baseline.hit_rate_1w,
        baseline_1m: result.baseline && result.baseline.hit_rate_1m,
        verdict_1w: result.verdict_1w,
        verdict_1m: result.verdict_1m,
        without_transcript: result.without_transcript,
      };
    } catch (error) {
      outcome = { error: error.message };
    }
  }

  // Which families took part, and how often.
  const familyCounts = new Map();
  for (const signal of signals) {
    for (const member of JSON.parse(signal.members_json || '[]')) {
      familyCounts.set(member.source_family, (familyCounts.get(member.source_family) || 0) + 1);
    }
  }
  const families = [...familyCounts.entries()]
    .map(([family, count]) => ({
      family,
      label: (FAMILIES[family] || {}).label || family,
      reason: (FAMILIES[family] || {}).reason || '',
      signals: count,
      share: signals.length ? Math.round((count / signals.length) * 100) : 0,
    }))
    .sort((left, right) => right.signals - left.signals);

  const conflicts = signals
    .filter((signal) => Number(signal.conflicting_families) > 0)
    .map((signal) => ({
      ticker: signal.ticker,
      signal_date: signal.signal_date,
      direction: signal.direction,
      conflicting_families: signal.conflicting_families,
      against: '',
    }))
    .slice(0, 80);

  const payload = {
    source: {
      id: 'consensus',
      label: 'Cross-source consensus',
      updatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      description: 'The calls of two or more INDEPENDENT sources that agree: one table every source '
        + 'writes into, and one table that aggregates it. The consensus is scored like any other source, '
        + 'against the same SPY baseline, with the same verdict thresholds.',
      capabilities: ['registry', 'calls', 'clusters', 'verdict'],
    },
    coverage: buildCoverage({
      sources: registry.length,
      sourcesWithCalls: Number(sourcesWithCalls.n || 0),
      calls: Number(calls.n || 0),
      signals: signals.length,
      scored: outcome && outcome.n ? outcome.n : 0,
    }),
    stats: {
      signals: signals.length,
      tickers: new Set(signals.map((signal) => signal.ticker)).size,
      families: families.length,
      conflicts: signals.filter((signal) => Number(signal.conflicting_families) > 0).length,
      bullish: signals.filter((signal) => signal.direction === 'bullish').length,
      bearish: signals.filter((signal) => signal.direction === 'bearish').length,
    },
    outcome,
    families,
    signals: signals.map((signal) => ({
      ...signal,
      members: JSON.parse(signal.members_json || '[]'),
    })),
    conflicts,
  };

  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, renderConsensusReport(payload), 'utf8');
  console.log(`wrote ${options.out}`);
  console.log(`  clusters ${payload.stats.signals}  tickers ${payload.stats.tickers}  families ${payload.stats.families}  conflicts ${payload.stats.conflicts}`);
  if (outcome && !outcome.error) {
    console.log(`  verdict 1w ${outcome.verdict_1w}  1m ${outcome.verdict_1m}  (n ${outcome.n})`);
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});



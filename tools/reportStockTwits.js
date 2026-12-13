'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Build the StockTwits dashboard.
//
// It reads the catalogue, the messages and the derived readings, and writes
// one self-contained HTML file.
//
// The COVERAGE funnel is derived from the stage tables, and a stage that
// has not been checked is `unknown` -- never zero.
//
// Usage:
//   node tools/reportStockTwits.js
//   node tools/reportStockTwits.js --out data/stocktwits_dashboard.html

const fs = require('node:fs');
const path = require('node:path');

const { openCatalog } = require('../src/stocktwits/store');
const { renderStockTwitsReport } = require('../src/report/stockTwitsReport');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'stocktwits_dashboard.html');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  out: readFlag('--out') ? path.resolve(readFlag('--out')) : DEFAULT_OUT,
};

/**
 * The coverage funnel.
 *
 * @param {object} counts
 * @returns {object[]}
 */
function buildCoverage(counts) {
  const registered = counts.symbols.length;
  const reachable = counts.symbols.filter((symbol) => symbol.status === 'ok').length;
  return [
    {
      stage: 'Symbols registered',
      count: registered,
      denominator: registered,
      status: registered ? 'complete' : 'not_started',
      reason: '',
    },
    {
      stage: 'Symbols reachable',
      count: reachable,
      denominator: registered,
      status: reachable === registered ? 'complete' : (reachable ? 'partial' : 'not_started'),
      reason: '',
    },
    {
      stage: 'Messages ingested',
      count: counts.messages,
      denominator: counts.messages || null,
      status: counts.messages ? 'complete' : 'not_started',
      reason: counts.messages ? '' : 'the fetch has not been run',
    },
    {
      stage: 'Messages labelled',
      count: counts.labelled,
      denominator: counts.messages,
      status: counts.messages ? (counts.labelled ? 'partial' : 'partial') : 'not_started',
      reason: counts.messages && !counts.labelled
        ? 'no message carries the platform\'s own label'
        : 'the platform labels a share of the messages it serves',
    },
    {
      stage: 'Days read',
      count: counts.days,
      denominator: counts.messages || null,
      status: counts.days ? 'complete' : 'not_started',
      reason: '',
    },
  ];
}

function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const symbols = db.prepare('SELECT * FROM stocktwits_symbols ORDER BY symbol').all();
  const readings = db.prepare('SELECT * FROM stocktwits_readings ORDER BY reading_date DESC, symbol').all();
  const messages = db.prepare('SELECT COUNT(*) AS n FROM stocktwits_messages').get();
  const labelled = db.prepare("SELECT COUNT(*) AS n FROM stocktwits_messages WHERE sentiment_label <> ''").get();

  const counts = {
    symbols,
    messages: Number(messages.n || 0),
    labelled: Number(labelled.n || 0),
    days: readings.length,
  };

  // The three numbers are aggregated from the rows' own ratios: `decided`
  // is the coverage times the labelled count, and the decisive agreements
  // are the precision times that.
  const aggregate = readings.reduce((acc, row) => {
    const labelled = Number(row.labelled || 0);
    const decided = Math.round((row.coverage || 0) * labelled);
    acc.labelled += labelled;
    acc.agree += Math.round((row.agreement || 0) * labelled);
    acc.decided += decided;
    acc.decidedAgree += Math.round((row.precision || 0) * decided);
    return acc;
  }, { labelled: 0, agree: 0, decided: 0, decidedAgree: 0 });

  const payload = {
    source: {
      id: 'stocktwits',
      label: 'StockTwits',
      updatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      description: 'The retail crowd, one message at a time. The platform publishes its own '
        + 'sentiment label for every tagged message, and that human label is the answer key this '
        + 'project\'s own sentiment reader is measured against.',
      capabilities: ['symbols', 'messages', 'labels', 'readings'],
    },
    coverage: buildCoverage(counts),
    symbols,
    readings,
    stats: {
      symbols: symbols.length,
      messages: counts.messages,
      labelled: counts.labelled,
      days: readings.length,
      agreement: aggregate.labelled ? aggregate.agree / aggregate.labelled : null,
      precision: aggregate.decided ? aggregate.decidedAgree / aggregate.decided : null,
      coverage: aggregate.labelled ? aggregate.decided / aggregate.labelled : null,
    },
  };

  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, renderStockTwitsReport(payload), 'utf8');
  console.log(`wrote ${options.out}`);
  console.log(`  symbols ${payload.stats.symbols}  messages ${payload.stats.messages}  labelled ${payload.stats.labelled}  days ${payload.stats.days}`);
  if (payload.stats.agreement !== null) {
    console.log(`  agreement ${(payload.stats.agreement * 100).toFixed(1)}%  precision ${(payload.stats.precision * 100).toFixed(1)}%  coverage ${(payload.stats.coverage * 100).toFixed(1)}%`);
  }
  db.close();
}

main();


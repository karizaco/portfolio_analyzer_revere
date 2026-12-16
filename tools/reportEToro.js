'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Build the eToro dashboard.
//
// It reads the traders, their claims and their positions, and writes one
// self-contained HTML file.
//
// Usage:
//   node tools/reportEToro.js
//   node tools/reportEToro.js --out data/etoro_dashboard.html

const fs = require('node:fs');
const path = require('node:path');

const { openCatalog } = require('../src/copytrading/store');
const { renderEToroReport } = require('../src/report/eToroReport');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'etoro_dashboard.html');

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
  const registered = counts.accounts.length;
  const reachable = counts.accounts.filter((account) => account.status === 'ok').length;
  return [
    {
      stage: 'Traders registered',
      count: registered,
      denominator: registered,
      status: registered ? 'complete' : 'not_started',
      reason: '',
    },
    {
      stage: 'Profiles reachable',
      count: reachable,
      denominator: registered,
      status: reachable === registered ? 'complete' : (reachable ? 'partial' : 'not_started'),
      reason: '',
    },
    {
      stage: 'Theses read',
      count: counts.claims,
      denominator: reachable || null,
      status: counts.claims ? 'complete' : 'not_started',
      reason: counts.claims ? '' : 'no trader publishes a thesis the parser can read',
    },
    {
      stage: 'Positions read',
      count: counts.positions,
      denominator: registered || null,
      status: counts.positions ? 'complete' : 'not_started',
      reason: counts.positions
        ? ''
        : 'the portfolio is behind a login: run `npm run etoro:login` first',
    },
  ];
}

function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const accounts = db.prepare('SELECT * FROM copytrading_accounts ORDER BY username').all();
  const claims = db.prepare('SELECT * FROM copytrading_claims ORDER BY username, claim_year').all();
  const positions = db.prepare('SELECT * FROM copytrading_positions ORDER BY username, ticker').all();

  const claimsByUser = new Map();
  for (const claim of claims) claimsByUser.set(claim.username, (claimsByUser.get(claim.username) || 0) + 1);
  const positionsByUser = new Map();
  for (const position of positions) positionsByUser.set(position.username, (positionsByUser.get(position.username) || 0) + 1);

  const counts = { accounts, claims: claims.length, positions: positions.length };

  const payload = {
    source: {
      id: 'etoro',
      label: 'eToro copy traders',
      updatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      description: 'The copy traders themselves, in their own words: the strategy they publish, and the '
        + 'theses they state about their own trades -- with a year, which is what makes them scorable.',
      capabilities: ['traders', 'theses', 'claims', 'positions'],
    },
    coverage: buildCoverage(counts),
    accounts: accounts.map((account) => ({
      ...account,
      claims: claimsByUser.get(account.username) || 0,
      positions: positionsByUser.get(account.username) || 0,
    })),
    claims,
    positions,
    stats: {
      traders: accounts.length,
      withTheses: accounts.filter((account) => (account.about_me || '').length > 0).length,
      claims: claims.length,
      tickers: new Set(claims.map((claim) => claim.ticker)).size,
      positions: positions.length,
    },
  };

  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, renderEToroReport(payload), 'utf8');
  console.log(`wrote ${options.out}`);
  console.log(`  traders ${payload.stats.traders}  claims ${payload.stats.claims}  instruments ${payload.stats.tickers}  positions ${payload.stats.positions}`);
  db.close();
}

main();

'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Read the theses out of the copy traders' public profiles.
//
// For each trader it reads the profile's own words and pulls the CLAIMS
// out of them: an instrument, a side, and the year the claim is about.
//
// A claim with a year is a DATED call on a named stock, and that is what
// makes this source worth having: it can be scored against the price from
// the year the trader named. The claim's evidence is the trader's own
// sentence, verbatim.
//
// Usage:
//   node tools/extractEToroClaims.js
//   node tools/extractEToroClaims.js --json

const { PARSER_VERSION, parseTheses } = require('../src/copytrading/parser');
const { openCatalog, replaceClaims } = require('../src/copytrading/store');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  json: argv.includes('--json'),
};

function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const accounts = db.prepare('SELECT * FROM copytrading_accounts ORDER BY username').all();

  const claims = [];
  const summaries = [];
  for (const account of accounts) {
    const parsed = parseTheses(account.about_me || '');
    const rows = parsed.claims.map((claim) => ({
      ...claim,
      parser_version: PARSER_VERSION,
      username: account.username,
    }));
    // A thesis about the INDEX is a claim on the index, and it is kept
    // with the rest rather than in a table of its own: it is the same
    // kind of thing -- a dated claim with the trader's own sentence as
    // its evidence.
    for (const reading of parsed.readings) {
      rows.push({
        parser_version: PARSER_VERSION,
        username: account.username,
        ticker: 'SPY',
        company_name: reading.label,
        action: reading.stance === 'bullish' ? 'buy' : (reading.stance === 'bearish' ? 'sell' : ''),
        bias: reading.stance,
        claim_year: reading.claim_year,
        claim_kind: reading.claim_kind,
        confidence_score: 0.5,
        evidence_text: reading.evidence_text,
      });
    }
    claims.push(...rows);
    summaries.push({ username: account.username, claims: rows.length });
  }

  if (!options.json) replaceClaims(db, accounts.map((account) => account.username), claims);

  if (options.json) {
    console.log(JSON.stringify({ claims, summaries }, null, 2));
    return;
  }
  for (const summary of summaries) {
    console.log(`${summary.username.padEnd(18)} claims=${summary.claims}`);
  }
  const tickers = new Set(claims.map((claim) => claim.ticker));
  console.log(`claims ${claims.length}  distinct instruments ${tickers.size}  ${[...tickers].sort().join(', ')}`);
  db.close();
}

main();

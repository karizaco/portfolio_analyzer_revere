'use strict';

/**
 * Build desk_holdings + desk_trades from source adapters.
 *
 *   node tools/buildUnifiedDesk.js
 *   node tools/buildUnifiedDesk.js --json
 *   node tools/buildUnifiedDesk.js --dry-run
 */

const { openCatalog } = require('../src/db/catalog');
const { attachDerived, ensureDerivedSchema, derivedPathFor } = require('../src/db/derivedStore');
const { projectAll } = require('../src/desk/adapters');
const { replaceDesk } = require('../src/desk/store');

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const json = argv.includes('--json');

function main() {
  const db = openCatalog();
  attachDerived(db);
  ensureDerivedSchema(derivedPathFor(db));

  const { holdings, trades, parser_version } = projectAll(db);
  const summary = {
    parser_version,
    holdings: holdings.length,
    trades: trades.length,
    people: [...new Set([...holdings, ...trades].map((r) => r.person_key).filter(Boolean))].sort(),
    sources: [...new Set([...holdings, ...trades].map((r) => r.source_id).filter(Boolean))].sort(),
    open_holdings: holdings.filter((h) => h.still_open).length,
  };

  if (!dryRun) {
    const written = replaceDesk(db, holdings, trades, parser_version);
    summary.written = written;
  }

  if (json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`desk ${parser_version}: holdings=${summary.holdings} (open=${summary.open_holdings}) trades=${summary.trades}`);
    console.log(`people (${summary.people.length}): ${summary.people.join(', ')}`);
    console.log(`sources (${summary.sources.length}): ${summary.sources.join(', ')}`);
    if (dryRun) console.log('(dry-run: nothing written)');
  }
  db.close();
}

main();

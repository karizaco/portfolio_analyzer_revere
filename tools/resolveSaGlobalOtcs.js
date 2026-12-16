'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Resolve non-US standing watchlist names to OTC/US SA symbols and save map.
//
//   node tools/resolveSaGlobalOtcs.js --dry-run --limit 15
//   node tools/resolveSaGlobalOtcs.js

const fs = require('node:fs');
const path = require('node:path');
const { buildGlobalOtcMap, MAP_PATH } = require('../src/seekingalpha/otcMap');
const { loadStandingWatchlist } = require('../src/seekingalpha/watchlist');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }

const dryRun = argv.includes('--dry-run');
const limit = Number(readFlag('--limit') || 0) || 0;
const sleepMs = Number(readFlag('--sleep-ms') || 600) || 600;

async function main() {
  const wl = loadStandingWatchlist();
  console.log(`[sa-otc] global rows=${wl.globalRows.length} us=${wl.usSymbols.length}`);
  // monkey-patch by limiting globalRows via temp options: filter inside build
  const clientOpts = {};
  const full = await (async () => {
    const { createClient } = require('../src/seekingalpha/client');
    const { resolveGlobalSymbol, loadManualMap } = require('../src/seekingalpha/otcMap');
    const client = createClient();
    const rows = limit > 0 ? wl.globalRows.slice(0, limit) : wl.globalRows;
    const map = { ...loadManualMap() };
    const report = [];
    for (const row of rows) {
      const res = await resolveGlobalSymbol(client, row);
      report.push({ exchange: row.exchange, symbol: row.symbol, ...res });
      if (res.saSymbol) map[`${row.exchange}:${row.symbol}`] = res.saSymbol;
      console.log(`${row.exchange}:${row.symbol} -> ${res.saSymbol || '(none)'} [${res.method}]`);
      await new Promise((r) => setTimeout(r, sleepMs));
    }
    return { map, report };
  })();

  const resolved = full.report.filter((r) => r.saSymbol).length;
  console.log(`[sa-otc] resolved ${resolved}/${full.report.length}`);
  if (dryRun) {
    console.log(JSON.stringify(full.report.slice(0, 30), null, 2));
    return;
  }
  fs.mkdirSync(path.dirname(MAP_PATH), { recursive: true });
  // merge with existing
  let prev = {};
  if (fs.existsSync(MAP_PATH)) prev = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
  const merged = { ...prev, ...full.map };
  fs.writeFileSync(MAP_PATH, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  console.log(`[sa-otc] wrote ${MAP_PATH} keys=${Object.keys(merged).length}`);
}

main().catch((e) => { console.error(e); process.exit(1); });

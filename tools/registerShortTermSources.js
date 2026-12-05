'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { addAccount, openCatalog } = require('../src/x/registry');
const { saveTrades } = require('../src/samSwingTrades/store');

const ROOT = path.resolve(__dirname, '..');
const ARCHIVE_PATH = path.join(ROOT, 'data', 'sam_swing_trades', 'trades.jsonl');

function readTrades() {
  const lines = fs.readFileSync(ARCHIVE_PATH, 'utf8').split(/\r?\n/);
  return lines.filter((line) => line.trim()).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error('invalid JSONL at ' + ARCHIVE_PATH + ':' + (index + 1) + ': ' + error.message);
    }
  });
}

function main() {
  const db = openCatalog();
  try {
    const accounts = [
      { handle: 'shashus007', displayName: 'Shashu Jogi', personKey: 'shashu_jogi', declaredKinds: 'positions' },
      { handle: 'kirasepictrades', displayName: 'Kira Barr', personKey: 'kira_barr', declaredKinds: 'positions,trades' },
    ].map((account) => addAccount(db, {
      ...account,
      profile: 'generic',
      includeReplies: 'self',
      backfillSince: '2025-11-01',
    }));
    const trades = saveTrades(db, readTrades());
    console.log(JSON.stringify({
      accounts: accounts.map(({ handle, display_name, person_key }) => ({ handle, display_name, person_key })),
      sam_swing_trades: trades,
    }, null, 2));
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error('[short-term-sources] ' + error.message);
  process.exitCode = 1;
}

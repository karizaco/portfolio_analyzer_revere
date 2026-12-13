'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Catalogue the StockTwits symbols this project follows.
//
// It reads each symbol's stream once, records what the symbol IS (its
// name, its exchange, how many people watch it) and writes the catalogue
// row. The MESSAGES are not stored here -- that is the fetch's job.
//
// A symbol with no stream is recorded with status `blocked` and the
// reason. It is a MEASUREMENT, not a failure.
//
// Usage:
//   node tools/catalogStockTwits.js --universe corpus
//   node tools/catalogStockTwits.js --symbols AAPL,NVDA,TSLA
//   node tools/catalogStockTwits.js --universe sp500 --limit 20

const { fetchSymbolStream, pause, withStockTwitsPage } = require('../src/stocktwits/browser');
const { normalizeSymbol } = require('../src/stocktwits/postRecord');
const { loadSp500Symbols, parseSymbolList, symbolsFromCorpus } = require('../src/stocktwits/symbols');
const { openCatalog, saveSymbol } = require('../src/stocktwits/store');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  universe: (readFlag('--universe') || 'corpus').toLowerCase(),
  symbols: parseSymbolList(readFlag('--symbols') || ''),
  limit: Number(readFlag('--limit') || 0),
  json: argv.includes('--json'),
};

async function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  let wanted = options.symbols;
  if (!wanted.length) {
    wanted = options.universe === 'sp500' ? loadSp500Symbols() : symbolsFromCorpus(db);
  }
  if (options.limit) wanted = wanted.slice(0, options.limit);

  const rows = [];
  await withStockTwitsPage(async (page) => {
    for (const symbol of wanted) {
      const fetchedAt = new Date().toISOString();
      let row = {
        symbol,
        name: '',
        exchange: '',
        region: '',
        instrument_class: '',
        watchers: null,
        watchlist_count: null,
        source_url: `https://stocktwits.com/${symbol}`,
        first_message_at: '',
        last_message_at: '',
        messages_seen: 0,
        status: 'pending',
        status_reason: '',
        last_fetch_at: fetchedAt,
      };
      try {
        const payload = await fetchSymbolStream(page, symbol);
        const normalized = normalizeSymbol(payload);
        const messages = payload.messages || [];
        const times = messages.map((message) => String(message.created_at || '')).filter(Boolean).sort();
        row = {
          ...row,
          ...normalized,
          first_message_at: times[0] || '',
          last_message_at: times[times.length - 1] || '',
          messages_seen: messages.length,
          status: messages.length ? 'ok' : 'empty',
          status_reason: messages.length ? '' : 'the symbol has no messages on its stream',
        };
      } catch (error) {
        row.status = 'blocked';
        row.status_reason = error.message;
      }
      saveSymbol(db, row);
      rows.push(row);
      await pause();
    }
  });

  if (options.json) {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    for (const row of rows) {
      console.log(`${row.symbol.padEnd(8)} ${String(row.status).padEnd(8)} msgs=${String(row.messages_seen).padStart(3)} watchers=${row.watchers ?? '-'} ${row.exchange || ''}`);
    }
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Fetch the messages of the StockTwits symbols this project follows.
//
// It reads each symbol's stream and stores the messages verbatim, with the
// label the PLATFORM gave them and this project's own reading of the same
// text.
//
// HOW THE PLATFORM'S LABEL IS OBTAINED
//
// The v2 payload does not carry a sentiment label on a message. It is
// obtained from the FILTERED streams: `?filter=bullish` returns only the
// messages the platform tagged Bullish, and `?filter=bearish` only the
// Bearish ones. So the reader asks for all three streams at the same
// cursor and labels each message by which filtered stream it appeared in.
//
// That label is the whole reason this source exists: it is a HUMAN label
// on retail sentiment, and it is the answer key a sentiment reader for the
// Czech and English sources can be MEASURED against.
//
// Usage:
//   node tools/fetchStockTwitsPosts.js
//   node tools/fetchStockTwitsPosts.js --symbols AAPL,NVDA --pages 3
//   node tools/fetchStockTwitsPosts.js --limit 10 --no-labels --dry-run

const { fetchSymbolStream, pause, withStockTwitsPage } = require('../src/stocktwits/browser');
const { normalizeMessage } = require('../src/stocktwits/postRecord');
const { parseSymbolList } = require('../src/stocktwits/symbols');
const { openCatalog, saveMessages, saveSymbol } = require('../src/stocktwits/store');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  symbols: parseSymbolList(readFlag('--symbols') || ''),
  pages: Number(readFlag('--pages') || 1),
  limit: Number(readFlag('--limit') || 0),
  labels: !argv.includes('--no-labels'),
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

/**
 * The symbols to fetch: the ones asked for, or every symbol the catalogue
 * holds that is in a state worth fetching.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {string[]}
 */
function wantedSymbols(db) {
  if (options.symbols.length) return options.symbols;
  const rows = db.prepare("SELECT symbol FROM stocktwits_symbols WHERE status <> 'blocked' ORDER BY symbol").all();
  return rows.map((row) => String(row.symbol));
}

async function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const symbols = wantedSymbols(db);
  const summary = [];

  await withStockTwitsPage(async (page) => {
    for (const symbol of symbols) {
      let max = '';
      let pages = 0;
      let fetched = 0;
      let stored = 0;
      let labelled = 0;
      const rows = [];
      const seen = new Set();

      while (pages < options.pages) {
        const payload = await fetchSymbolStream(page, symbol, max ? { max } : {});
        pages += 1;
        const messages = payload.messages || [];
        if (!messages.length) break;

        // The platform's own label, read from the FILTERED streams at the
        // same cursor, so the three cover the same window of time.
        const labels = new Map();
        if (options.labels) {
          for (const filter of ['bullish', 'bearish']) {
            const filtered = await fetchSymbolStream(page, symbol, { filter, ...(max ? { max } : {}) });
            for (const message of filtered.messages || []) {
              labels.set(Number(message.id), filter === 'bullish' ? 'Bullish' : 'Bearish');
            }
          }
        }

        const novel = messages.filter((message) => !seen.has(Number(message.id)));
        if (!novel.length) break;
        novel.forEach((message) => seen.add(Number(message.id)));

        for (const message of novel) {
          const label = labels.get(Number(message.id)) || '';
          if (label) labelled += 1;
          rows.push(normalizeMessage(symbol, message, label));
        }
        fetched += novel.length;

        const next = payload.cursor && payload.cursor.max;
        if (!next || String(next) === String(max)) break;
        max = String(next);
        await pause();
      }

      if (!options.dryRun) {
        stored = saveMessages(db, rows, new Date().toISOString());
        const times = rows.map((row) => row.created_at).filter(Boolean).sort();
        const existing = db.prepare('SELECT * FROM stocktwits_symbols WHERE symbol = ?').get(symbol);
        if (existing) {
          saveSymbol(db, {
            ...existing,
            first_message_at: existing.first_message_at || (times[0] || ''),
            last_message_at: times[times.length - 1] || existing.last_message_at,
            messages_seen: Number(existing.messages_seen || 0) + stored,
            status: existing.status === 'pending' ? 'ok' : existing.status,
            last_fetch_at: new Date().toISOString(),
          });
        }
      }

      summary.push({
        symbol,
        pages,
        fetched,
        stored,
        labelled,
        oldest: rows.length ? rows[rows.length - 1].created_at : null,
      });
      await pause();
    }
  });

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    for (const row of summary) {
      console.log(`${row.symbol.padEnd(8)} pages=${row.pages} fetched=${String(row.fetched).padStart(4)} stored=${String(row.stored).padStart(4)} labelled=${String(row.labelled).padStart(4)} oldest=${row.oldest || '-'}`);
    }
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});


'use strict';

/**
 * The symbols this source follows.
 *
 * WHY THE UNIVERSE IS A CHOICE AND NOT "EVERYTHING"
 *
 * StockTwits publishes a stream for every ticker it lists, and the
 * interesting question is not what any one stock's crowd said -- it is how
 * the crowd's mood compares with what the OTHER sources in this project
 * called about the same stock. So the universe that is worth reading is the
 * one the project already has calls about.
 *
 * Two universes are offered:
 *
 *   the corpus   the distinct tickers the other sources have already
 *                published a call about. This is the default, because it
 *                makes the StockTwits reading JOINABLE with everything
 *                else in the project.
 *   the S&P 500  every component, for breadth. It is 500 symbols and a
 *                browser round each, so it is opt-in.
 *
 * A symbol that has no stream is recorded with a reason. It is a
 * MEASUREMENT, not a failure.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const SP500_PATH = path.join(ROOT, 'config', 'ticker_sp500.csv');

/**
 * The S&P 500 components, as the project's own table has them.
 *
 * @returns {string[]}
 */
function loadSp500Symbols() {
  if (!fs.existsSync(SP500_PATH)) return [];
  const out = [];
  for (const line of fs.readFileSync(SP500_PATH, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const ticker = line.split(',')[0].trim().toUpperCase();
    if (ticker && ticker !== 'TICKER' && !out.includes(ticker)) out.push(ticker);
  }
  return out;
}

/**
 * The tickers the OTHER sources have already called about.
 *
 * The tables are read separately and their union is taken, because a
 * ticker may appear in any of them and a source's own tables are not this
 * module's business.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {string[]}
 */
function symbolsFromCorpus(db) {
  const tables = ['trade_signals', 'discord_positions', 'x_signals', 'telegram_signals'];
  const found = new Set();
  for (const table of tables) {
    let exists = true;
    try {
      db.prepare('SELECT 1 FROM sqlite_master WHERE type=\'table\' AND name=?').get(table);
    } catch (error) {
      exists = false;
    }
    if (!exists) continue;
    let rows = [];
    try {
      rows = db.prepare(`SELECT DISTINCT ticker FROM ${table} WHERE ticker IS NOT NULL AND ticker <> ''`).all();
    } catch (error) {
      rows = [];
    }
    for (const row of rows) {
      const ticker = String(row.ticker || '').toUpperCase();
      if (ticker) found.add(ticker);
    }
  }
  return [...found].sort();
}

/**
 * A symbol list out of a comma- or space-separated string.
 *
 * @param {string} text
 * @returns {string[]}
 */
function parseSymbolList(text) {
  return [...new Set(String(text || '')
    .split(/[\s,;]+/)
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean))];
}

module.exports = {
  SP500_PATH,
  loadSp500Symbols,
  parseSymbolList,
  symbolsFromCorpus,
};

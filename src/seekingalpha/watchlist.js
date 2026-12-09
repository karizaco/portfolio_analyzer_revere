'use strict';

/**
 * Standing watchlist for Seeking Alpha and other research pulls.
 *
 * Source of truth: config/standing_watchlist.txt
 * Format: EXCHANGE:SYMBOL (one per line), mixed US + global.
 *
 * Seeking Alpha's symbol API is US-centric. For SA fetches we default to
 * US-listed symbols only; global rows stay available for other pipelines.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const DEFAULT_PATH = path.join(ROOT, 'config', 'standing_watchlist.txt');

/** Exchanges we treat as SA-native (ticker slug ≈ symbol). */
const US_EXCHANGES = new Set(['NASDAQ', 'NYSE', 'AMEX', 'CBOE', 'OTC', 'BATS', 'ARCA', 'NYSEARCA', 'NYSEAMERICAN']);

/**
 * Book OCR / alias repairs when resolving portfolio rows into SA symbols.
 * Standing watchlist already uses real tickers; this is for DB holdings.
 */
const TICKER_REPAIRS = {
  ASTN: 'ASTS',
  CBRZ: 'CBRS',
};

/**
 * @param {string} [filePath]
 * @returns {{ path: string, rows: Array<{exchange:string, symbol:string, raw:string}>, usSymbols: string[], globalRows: Array<{exchange:string,symbol:string}> }}
 */
function loadStandingWatchlist(filePath) {
  const resolved = path.resolve(filePath || process.env.SA_WATCHLIST || DEFAULT_PATH);
  if (!fs.existsSync(resolved)) {
    throw new Error(`standing watchlist not found: ${resolved}`);
  }
  const rows = [];
  const us = new Set();
  const globalRows = [];
  for (const line of fs.readFileSync(resolved, 'utf8').split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw || raw.startsWith('#')) continue;
    const idx = raw.indexOf(':');
    if (idx <= 0) continue;
    const exchange = raw.slice(0, idx).trim().toUpperCase();
    let symbol = raw.slice(idx + 1).trim().toUpperCase();
    if (!exchange || !symbol) continue;
    symbol = TICKER_REPAIRS[symbol] || symbol;
    rows.push({ exchange, symbol, raw });
    if (US_EXCHANGES.has(exchange)) us.add(symbol);
    else globalRows.push({ exchange, symbol });
  }
  return {
    path: resolved,
    rows,
    usSymbols: [...us].sort(),
    globalRows,
  };
}

/**
 * Symbols to pass to Seeking Alpha fetch.
 *
 * @param {object} [options]
 * @param {'us'|'all'} [options.scope]
 * @param {string} [options.filePath]
 * @returns {string[]}
 */
function saSymbolsFromWatchlist(options = {}) {
  const wl = loadStandingWatchlist(options.filePath);
  if (options.scope === 'all') {
    // Global numeric/local tickers often 404 on SA; still allow explicit all.
    const set = new Set(wl.usSymbols);
    for (const g of wl.globalRows) set.add(g.symbol);
    return [...set].sort();
  }
  return wl.usSymbols;
}

module.exports = {
  DEFAULT_PATH,
  US_EXCHANGES,
  TICKER_REPAIRS,
  loadStandingWatchlist,
  saSymbolsFromWatchlist,
};

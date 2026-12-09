'use strict';

/**
 * Portfolio tickers for Seeking Alpha coverage.
 *
 * "Current portfolio from DB" = every distinct ticker that appears as a
 * holding on each trader's LATEST as_of_date in trader_exposures.
 * That is the live book the ledger already tracks — not the stale 2023
 * Revere OCR CSV snapshots.
 */

const { openCatalog } = require('../db/catalog');

/**
 * @param {object} [options]
 * @param {string} [options.dbPath]
 * @param {string} [options.trader] - optional single trader
 * @returns {{ tickers: string[], asOfByTrader: Record<string,string>, source: string }}
 */
function loadPortfolioTickers(options = {}) {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  try {
    const traderFilter = options.trader ? String(options.trader) : '';
    const latest = db.prepare(`
      SELECT trader, MAX(as_of_date) AS as_of
      FROM derived.trader_exposures
      WHERE kind = 'holding'
        AND COALESCE(ticker, '') != ''
        AND (? = '' OR trader = ?)
      GROUP BY trader
    `).all(traderFilter, traderFilter);

    const asOfByTrader = {};
    const set = new Set();
    const select = db.prepare(`
      SELECT DISTINCT UPPER(ticker) AS ticker
      FROM derived.trader_exposures
      WHERE kind = 'holding'
        AND trader = ?
        AND as_of_date = ?
        AND COALESCE(ticker, '') != ''
    `);
    for (const row of latest) {
      asOfByTrader[row.trader] = row.as_of;
      for (const { ticker } of select.all(row.trader, row.as_of)) {
        if (/^[A-Z][A-Z0-9.-]{0,11}$/.test(ticker)) set.add(ticker);
      }
    }
    return {
      tickers: [...set].sort(),
      asOfByTrader,
      source: 'derived.trader_exposures(kind=holding, latest as_of per trader)',
    };
  } finally {
    db.close();
  }
}

module.exports = { loadPortfolioTickers };

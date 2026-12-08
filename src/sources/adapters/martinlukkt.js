'use strict';

/**
 * The MartinLukkt corpus.
 *
 * The action table is a SUPERSET of the 229 `trade_signals` rows for this
 * channel -- 234 distinct video|ticker pairs against 119 -- and an "open"
 * with a side is the decision itself, where a signal row is the
 * transcript's INTERPRETATION of the same thing. The action table is
 * read, and the signal table is not, so MartinLukkt is counted once.
 *
 * ONLY THE OPENING COUNTS: `action` is open / exit / stop_out / trim, and
 * an exit is the opposite of the decision that opened the position.
 */

const { callRow } = require('../callRow');

const OPENINGS = new Set(['open']);

/**
 * The openings of the MartinLukkt corpus.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readMartinLukktCalls(db, entry) {
  const rows = db.prepare(`
    SELECT id, ticker, action, side, session_date, evidence_text
    FROM derived.martinlukkt_trade_actions
    ORDER BY id
  `).all();

  return rows
    .filter((row) => OPENINGS.has(String(row.action || '').toLowerCase()))
    .filter((row) => row.side)
    .map((row) => callRow({
      source_id: entry.source_id,
      source_family: entry.source_family,
      call_kind: 'call',
      ticker: row.ticker,
      direction: row.side === 'long' ? 'bullish' : (row.side === 'short' ? 'bearish' : ''),
      action: row.action,
      call_date: row.session_date,
      confidence: null,
      claim_kind: 'forward',
      evidence_text: row.evidence_text || `${row.action} ${row.side} ${row.ticker}`,
      ref_table: 'martinlukkt_trade_actions',
      ref_id: row.id,
    }));
}

module.exports = { readMartinLukktCalls };

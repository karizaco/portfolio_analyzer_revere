'use strict';

/**
 * The RealDayTrading room.
 *
 * It has no episodes -- `discord_episodes` holds drendel, ariel-long,
 * ariel-short, hariseldon and plechac, and no rdt row -- so its calls come
 * from `rdt_live_trades`, which records the action and the side.
 *
 * ONLY THE OPENING COUNTS. `action` is open / add / exit, and an exit is
 * the opposite of the decision that opened the position.
 *
 * An option is recorded and not scored as an equity fill: the number on
 * an option row is the option's, not the stock's.
 */

const { callRow } = require('../callRow');

const OPENINGS = new Set(['open', 'add']);

/**
 * The calls of the room.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readRdtCalls(db, entry) {
  const rows = db.prepare(`
    SELECT id, ticker, action, side, kind, posted_at, price, evidence_text
    FROM derived.rdt_live_trades
    ORDER BY id
  `).all();

  return rows
    .filter((row) => OPENINGS.has(String(row.action || '').toLowerCase()))
    .filter((row) => String(row.kind || 'equity') === 'equity')
    .filter((row) => row.side)
    .map((row) => callRow({
      source_id: entry.source_id,
      source_family: entry.source_family,
      call_kind: 'call',
      ticker: row.ticker,
      direction: row.side === 'long' ? 'bullish' : (row.side === 'short' ? 'bearish' : ''),
      action: row.action,
      call_date: row.posted_at,
      confidence: null,
      claim_kind: 'forward',
      evidence_text: row.evidence_text || `${row.action} ${row.side} ${row.ticker}`,
      ref_table: 'rdt_live_trades',
      ref_id: row.id,
    }));
}

module.exports = { readRdtCalls };

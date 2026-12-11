'use strict';

const { tableHome } = require('../db/derivedStore');
const { PARSER_VERSION } = require('./rows');

function runImmediate(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  }
}

function replaceDesk(db, holdings, trades, parserVersion = PARSER_VERSION) {
  const hHome = tableHome(db, 'desk_holdings');
  const tHome = tableHome(db, 'desk_trades');
  if (!hHome || !tHome) throw new Error('desk tables missing from derived schema — run ensureDerivedSchema');
  const hScope = `${hHome}.`;
  const tScope = `${tHome}.`;

  const insertH = db.prepare(`
    INSERT INTO ${hScope}desk_holdings (
      parser_version, person_key, source_id, source_family, book_id, ticker, side,
      qty_basis, qty_value, as_of_date, as_of_basis, still_open, confidence,
      row_verified, snapshot_complete, claim_kind, evidence_text, ref_table, ref_id, url
    ) VALUES (
      @parser_version, @person_key, @source_id, @source_family, @book_id, @ticker, @side,
      @qty_basis, @qty_value, @as_of_date, @as_of_basis, @still_open, @confidence,
      @row_verified, @snapshot_complete, @claim_kind, @evidence_text, @ref_table, @ref_id, @url
    )
    ON CONFLICT(parser_version, source_id, book_id, ticker, side, as_of_date, ref_table, ref_id)
    DO NOTHING
  `);
  const insertT = db.prepare(`
    INSERT INTO ${tScope}desk_trades (
      parser_version, person_key, source_id, source_family, book_id, ticker, side,
      event, event_date, price, weight_delta, return_pct, still_open,
      evidence_text, ref_table, ref_id, url
    ) VALUES (
      @parser_version, @person_key, @source_id, @source_family, @book_id, @ticker, @side,
      @event, @event_date, @price, @weight_delta, @return_pct, @still_open,
      @evidence_text, @ref_table, @ref_id, @url
    )
    ON CONFLICT(parser_version, source_id, book_id, ticker, side, event, event_date, ref_table, ref_id)
    DO NOTHING
  `);

  runImmediate(db, () => {
    db.prepare(`DELETE FROM ${hScope}desk_holdings WHERE parser_version = ?`).run(parserVersion);
    db.prepare(`DELETE FROM ${tScope}desk_trades WHERE parser_version = ?`).run(parserVersion);
    for (const row of holdings || []) insertH.run(row);
    for (const row of trades || []) insertT.run(row);
  });
  return {
    holdings: (holdings || []).length,
    trades: (trades || []).length,
    parser_version: parserVersion,
  };
}

module.exports = { replaceDesk, runImmediate };

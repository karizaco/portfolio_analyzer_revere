'use strict';

const { callRow } = require('../sources/callRow');
const { CLAIM_KIND_MAP } = require('./claims');

/**
 * Read only dated, directionally resolved entries. The result and exit leg
 * remain in ivanhoff_trade_legs, but never influence this call projection.
 */
function readIvanhoffCalls(db, entry) {
  const rows = db.prepare(`
    SELECT id, ticker, direction, entry_date, raw_symbol, comments,
           evidence_text, parse_status
    FROM derived.ivanhoff_trade_legs
    WHERE entry_date <> ''
      AND direction IN ('bullish', 'bearish')
      AND parse_status IN ('ok', 'ambiguous_symbol', 'needs_review')
    ORDER BY id
  `).all();

  return rows.map((row) => callRow({
    source_id: entry.source_id,
    source_family: entry.source_family,
    call_kind: 'call',
    ticker: row.ticker,
    direction: row.direction,
    action: 'open',
    call_date: row.entry_date,
    confidence: null,
    claim_kind: 'reported_trade',
    claimKinds: CLAIM_KIND_MAP,
    source_claim_kind: 'reported_trade',
    evidence_text: row.evidence_text || `${row.raw_symbol} opened ${row.entry_date}. ${row.comments || ''}`,
    ref_table: 'ivanhoff_trade_legs',
    ref_id: row.id,
  }));
}

module.exports = {
  CLAIM_KIND_MAP,
  readIvanhoffCalls,
};

'use strict';

/**
 * Unified desk row shapes (docs/unified-positions-dashboard-plan.md).
 */

const PARSER_VERSION = 'desk-1';

function holdingRow(input = {}) {
  return {
    parser_version: input.parser_version || PARSER_VERSION,
    person_key: String(input.person_key || ''),
    source_id: String(input.source_id || ''),
    source_family: String(input.source_family || ''),
    book_id: String(input.book_id || ''),
    ticker: String(input.ticker || '').toUpperCase(),
    side: String(input.side || 'long').toLowerCase(),
    qty_basis: String(input.qty_basis || 'unknown'),
    qty_value: input.qty_value == null || input.qty_value === '' ? null : Number(input.qty_value),
    as_of_date: String(input.as_of_date || '').slice(0, 10),
    as_of_basis: String(input.as_of_basis || ''),
    still_open: input.still_open ? 1 : 0,
    confidence: input.confidence == null || input.confidence === '' ? null : Number(input.confidence),
    row_verified: input.row_verified ? 1 : 0,
    snapshot_complete: input.snapshot_complete ? 1 : 0,
    claim_kind: String(input.claim_kind || 'holding'),
    evidence_text: String(input.evidence_text || '').slice(0, 400),
    ref_table: String(input.ref_table || ''),
    ref_id: input.ref_id == null ? null : Number(input.ref_id),
    url: String(input.url || ''),
  };
}

function tradeRow(input = {}) {
  return {
    parser_version: input.parser_version || PARSER_VERSION,
    person_key: String(input.person_key || ''),
    source_id: String(input.source_id || ''),
    source_family: String(input.source_family || ''),
    book_id: String(input.book_id || ''),
    ticker: String(input.ticker || '').toUpperCase(),
    side: String(input.side || 'long').toLowerCase(),
    event: String(input.event || 'open').toLowerCase(),
    event_date: String(input.event_date || '').slice(0, 10),
    price: input.price == null || input.price === '' ? null : Number(input.price),
    weight_delta: input.weight_delta == null || input.weight_delta === '' ? null : Number(input.weight_delta),
    return_pct: input.return_pct == null || input.return_pct === '' ? null : Number(input.return_pct),
    still_open: input.still_open ? 1 : 0,
    evidence_text: String(input.evidence_text || '').slice(0, 400),
    ref_table: String(input.ref_table || ''),
    ref_id: input.ref_id == null ? null : Number(input.ref_id),
    url: String(input.url || ''),
  };
}

module.exports = { PARSER_VERSION, holdingRow, tradeRow };

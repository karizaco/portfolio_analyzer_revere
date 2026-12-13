'use strict';

/**
 * The Telegram channels.
 *
 * Each channel is a SEPARATE source in the registry, because one of them
 * is the same person as a Discord channel and a podcast -- and a ledger
 * that counted those as two voices would manufacture its own finding.
 *
 * The rows arrive already parsed: the extractor has read the direction,
 * the levels and the claim kind out of the post, and what is left here is
 * the shape.
 */

const { callRow } = require('../callRow');

/**
 * The calls of one Telegram channel.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readTelegramCalls(db, entry) {
  const where = entry.where || '';
  const rows = db.prepare(`
    SELECT id, ticker, quote, bias, action, confidence_score, claim_kind,
           posted_date, evidence_text, conditional
    FROM derived.telegram_signals
    ${where ? `WHERE ${where}` : ''}
    ORDER BY id
  `).all();

  return rows.map((row) => callRow({
    source_id: entry.source_id,
    source_family: entry.source_family,
    call_kind: 'call',
    ticker: row.ticker,
    direction: row.bias,
    action: row.action,
    call_date: row.posted_date,
    confidence: row.confidence_score,
    claim_kind: row.claim_kind,
    claimKinds: entry.claimKinds,
    evidence_text: row.evidence_text,
    ref_table: 'telegram_signals',
    ref_id: row.id,
  }));
}

module.exports = { readTelegramCalls };

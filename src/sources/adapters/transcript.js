'use strict';

/**
 * The transcript sources: Sevcik, T3Live, Benzinga, FundedMind.
 *
 * WHAT IS READ
 *
 * `trade_signals`, joined to `videos` for the date. The join is not a
 * convenience: the signal table has NO date column at all, and 15,980 of
 * its 16,015 rows (99.8 %) are dated by the video's upload date.
 *
 * WHY THE TABLES WITH DATES ARE NOT READ INSTEAD
 *
 * `fundedmind_setups` is a 100 % SUBSET of the FundedMind `trade_signals`
 * -- 593 of 593 distinct video|ticker pairs -- so reading both would
 * count FundedMind twice. `trade_signals` is read, because it also
 * carries the claim kind and the confidence.
 *
 * WHAT COUNTS
 *
 * A call with a clean bullish or bearish bias. 'neutral' and 'mixed' are
 * not sides, so they are stored with direction '' and do not enter the
 * consensus.
 */

const { callRow } = require('../callRow');

/**
 * The calls of one transcript channel.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry - the registry's entry for this source
 * @returns {object[]}
 */
function readTranscriptCalls(db, entry) {
  const rows = db.prepare(`
    SELECT s.id, s.ticker, s.bias, s.action, s.confidence_score, s.claim_kind,
           s.evidence_text, v.upload_date, v.channel
    FROM derived.trade_signals s
    JOIN main.videos v ON v.video_id = s.video_id
    WHERE v.channel = ?
    ORDER BY s.id
  `).all(entry.channel);

  return rows.map((row) => callRow({
    source_id: entry.source_id,
    source_family: entry.source_family,
    call_kind: 'call',
    ticker: row.ticker,
    direction: row.bias,
    action: row.action,
    call_date: row.upload_date,
    confidence: row.confidence_score,
    claim_kind: row.claim_kind,
    claimKinds: entry.claimKinds,
    evidence_text: row.evidence_text,
    ref_table: 'trade_signals',
    ref_id: row.id,
  }));
}

module.exports = { readTranscriptCalls };

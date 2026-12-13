'use strict';

/**
 * The Komar corpus.
 *
 * Komar publishes weekly reports, and the setups are read out of them.
 * The date comes from `komar_videos.session_date` -- the session the
 * report belongs to -- and 164 of the 213 setups have one; the rest are
 * undated and cannot enter a consensus.
 *
 * The Komar report number dates the session to a WEEK and not to a day,
 * which the corpus already records (`session_date_precision`). So a
 * Komar call's date is a date to the week, and a consensus that pairs it
 * with a daily call is pairing a week with a day. The window absorbs
 * that, and the precision is carried in the evidence.
 */

const { callRow } = require('../callRow');

/**
 * The setups of the Komar corpus.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readKomarCalls(db, entry) {
  const rows = db.prepare(`
    SELECT s.id, s.ticker, s.action, s.bias, s.confidence_score, s.claim_kind,
           s.evidence_text, v.session_date, v.session_date_precision
    FROM derived.komar_setups s
    LEFT JOIN derived.komar_videos v ON v.video_id = s.video_id
    ORDER BY s.id
  `).all();

  return rows.map((row) => callRow({
    source_id: entry.source_id,
    source_family: entry.source_family,
    call_kind: 'call',
    ticker: row.ticker,
    direction: row.bias,
    action: row.action,
    call_date: row.session_date,
    confidence: row.confidence_score,
    claim_kind: row.claim_kind,
    claimKinds: entry.claimKinds,
    evidence_text: row.evidence_text,
    ref_table: 'komar_setups',
    ref_id: row.id,
  }));
}

module.exports = { readKomarCalls };

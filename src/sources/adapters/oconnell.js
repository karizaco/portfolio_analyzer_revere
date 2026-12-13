'use strict';

/**
 * The O'Connell newsletter.
 *
 * Three setups and no date column, so they cannot enter a consensus. They
 * are read so the ledger is complete and so the source is visible in the
 * registry rather than missing -- and the ones with no direction stay
 * with direction '' and are excluded, exactly like every other undecided
 * call.
 */

const { callRow } = require('../callRow');

/**
 * The setups of the O'Connell corpus.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readOconnellCalls(db, entry) {
  const rows = db.prepare(`
    SELECT id, doc_id, ticker, setup_label, direction, thesis, evidence_text,
           claim_kind, horizon_text
    FROM derived.oconnell_setups
    ORDER BY id
  `).all();

  return rows.map((row) => callRow({
    source_id: entry.source_id,
    source_family: entry.source_family,
    call_kind: 'call',
    ticker: row.ticker,
    direction: row.direction,
    action: row.setup_label || '',
    call_date: '',
    confidence: null,
    claim_kind: row.claim_kind,
    claimKinds: entry.claimKinds,
    evidence_text: row.evidence_text || row.thesis || '',
    ref_table: 'oconnell_setups',
    ref_id: row.id,
  }));
}

module.exports = { readOconnellCalls };

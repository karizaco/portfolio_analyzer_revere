'use strict';

/**
 * The podcast sources.
 *
 * KryptoSpace is the only one with a corpus today, and it is the only
 * source in the project that can say WHO said what: the claims are
 * attributed to a person, and the `scope` says whether the claim is about
 * a coin, the crypto MARKET, or a sector.
 *
 * Its instrument is `proxy_ticker` -- already a Yahoo symbol ('BTC-USD')
 * -- and the ledger wants the plain instrument, so the Yahoo suffix comes
 * off and the proxy is kept in the evidence.
 *
 * A NEGATED claim is not a claim. `negated` says the words were found and
 * turned around, and a negated bullish word is a bearish statement; the
 * extractor has already resolved it into `stance`, so the stance is
 * trusted and the negation is carried in the evidence.
 */

const { callRow } = require('../callRow');

/**
 * The claims of one podcast source.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readPodcastCalls(db, entry) {
  const rows = db.prepare(`
    SELECT id, proxy_ticker, subject, scope, stance, direction_word, certainty,
           claim_kind, publish_date, person, evidence_text
    FROM derived.kryptospace_claims
    ORDER BY id
  `).all();

  return rows.map((row) => callRow({
    source_id: entry.source_id,
    source_family: entry.source_family,
    call_kind: 'call',
    ticker: row.proxy_ticker,
    direction: row.stance,
    action: row.direction_word || '',
    call_date: row.publish_date,
    confidence: row.certainty === 'unknown' ? null : row.certainty,
    claim_kind: row.claim_kind,
    evidence_text: row.evidence_text || `${row.person || ''}: ${row.direction_word || ''} ${row.subject || ''}`,
    ref_table: 'kryptospace_claims',
    ref_id: row.id,
  }));
}

module.exports = { readPodcastCalls };

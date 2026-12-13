'use strict';

/**
 * Podcast sources in the ledger.
 *
 * KryptoSpace keeps its own claims table (speaker-attributed crypto).
 * Other shows (Hedgeye, TradeCZ feed, …) write into `podcast_claims`
 * after transcription + extraction. An empty table is a valid state.
 */

const { callRow } = require('../callRow');

function tableExists(db, name) {
  try {
    const row = db.prepare(
      `SELECT 1 AS ok FROM derived.sqlite_master WHERE type='table' AND name = ?`
    ).get(name);
    if (row) return true;
  } catch (_) { /* fall through */ }
  try {
    const row = db.prepare(
      `SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name = ?`
    ).get(name);
    return Boolean(row);
  } catch (_) {
    return false;
  }
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readPodcastCalls(db, entry) {
  const showKey = String(entry.show_key || '').trim();
  const sourceId = String(entry.source_id || '');

  // Legacy path: kryptospace keeps its measured table.
  if (sourceId === 'podcast:kryptospace' || entry.table === 'kryptospace_claims') {
    if (!tableExists(db, 'kryptospace_claims')) return [];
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
      ticker: String(row.proxy_ticker || '').replace(/-USD$/i, ''),
      direction: row.stance,
      action: row.direction_word || '',
      call_date: row.publish_date,
      confidence: row.certainty === 'unknown' ? null : row.certainty,
      claim_kind: row.claim_kind,
      claimKinds: entry.claimKinds,
      evidence_text: row.evidence_text || `${row.person || ''}: ${row.direction_word || ''} ${row.subject || ''}`,
      ref_table: 'kryptospace_claims',
      ref_id: row.id,
    }));
  }

  if (!tableExists(db, 'podcast_claims')) return [];

  const rows = showKey
    ? db.prepare(`
        SELECT id, show_key, ticker, direction, action, confidence, claim_kind,
               call_date, person, evidence_text
        FROM derived.podcast_claims
        WHERE show_key = ?
        ORDER BY id
      `).all(showKey)
    : db.prepare(`
        SELECT id, show_key, ticker, direction, action, confidence, claim_kind,
               call_date, person, evidence_text
        FROM derived.podcast_claims
        ORDER BY id
      `).all();

  return rows.map((row) => callRow({
    source_id: entry.source_id,
    source_family: entry.source_family,
    call_kind: 'call',
    ticker: row.ticker,
    direction: row.direction,
    action: row.action || '',
    call_date: row.call_date,
    confidence: row.confidence,
    claim_kind: row.claim_kind || 'forward',
    claimKinds: entry.claimKinds,
    evidence_text: row.evidence_text || '',
    ref_table: 'podcast_claims',
    ref_id: row.id,
  }));
}

module.exports = { readPodcastCalls };

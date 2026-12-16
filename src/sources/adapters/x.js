'use strict';

/**
 * The X accounts.
 *
 * Each registered handle can be its own source_id (`x:keithmccullough`)
 * with a person family, or fall through the catch-all `x:accounts`.
 *
 * When `x_accounts.person_key` is set, that person is the independence
 * family -- the same rule as Discord/Telegram for one human on two
 * platforms. Handles without a person_key stay `x:<handle>`.
 */

const { callRow } = require('../callRow');

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readXCalls(db, entry) {
  const wantedHandle = String(entry.handle || '')
    .replace(/^@/, '')
    .toLowerCase();
  const isCatchAll = entry.source_id === 'x:accounts' || (!wantedHandle && entry.source_id === 'x:accounts');

  // Prefer a join so person_key can override the default family.
  let rows;
  try {
    rows = db.prepare(`
      SELECT s.id, s.handle, s.ticker, s.bias, s.action, s.confidence, s.confidence_score,
             s.claim_kind, s.as_of_date, s.evidence_text,
             COALESCE(a.person_key, '') AS person_key
      FROM derived.x_signals s
      LEFT JOIN x_accounts a ON lower(a.handle) = lower(s.handle)
      ORDER BY s.id
    `).all();
  } catch (_) {
    // Derived-only scratch DBs may lack x_accounts on the main connection.
    rows = db.prepare(`
      SELECT id, handle, ticker, bias, action, confidence, confidence_score,
             claim_kind, as_of_date, evidence_text, '' AS person_key
      FROM derived.x_signals
      ORDER BY id
    `).all();
  }

  const explicitHandles = new Set();
  // When this is the catch-all, skip handles that have their own registry entry.
  if (entry.source_id === 'x:accounts') {
    try {
      const { sourceIds, source } = require('../registry');
      for (const id of sourceIds()) {
        if (!id.startsWith('x:') || id === 'x:accounts') continue;
        const other = source(id);
        if (other && other.handle) explicitHandles.add(String(other.handle).toLowerCase());
      }
    } catch (_) { /* registry always present in-app */ }
  }

  return rows
    .filter((row) => {
      const handle = String(row.handle || '').toLowerCase();
      if (wantedHandle) return handle === wantedHandle;
      if (entry.source_id === 'x:accounts') return !explicitHandles.has(handle);
      // source_id x:somehandle without handle field
      const fromId = String(entry.source_id || '').replace(/^x:/, '').toLowerCase();
      return handle === fromId;
    })
    .map((row) => {
      const handle = String(row.handle || '').toLowerCase();
      const person = String(row.person_key || entry.person || '').trim();
      // THE FAMILY IS THE PERSON.
      //
      // A `person_key` from `x_accounts` links an account to a trader the
      // registry already knows, which is the whole point of the join -- and
      // it was DEAD: `entry.source_family` is always set, so every X
      // account landed in the family `x` and two different traders could
      // never confirm each other.
      //
      // With none, a registered account keeps the family the registry
      // names, and an account in the CATCH-ALL is its own person -- one
      // account per person, which is what the registry says.
      //
      // This is the same rule `src/desk/adapters.js` uses for the same
      // table, so the two readers agree.
      const catchAll = entry.source_id === 'x:accounts';
      const family = person || (catchAll ? `x:${handle}` : entry.source_family) || `x:${handle}`;
      return callRow({
        source_id: entry.source_id && entry.source_id !== 'x:accounts'
          ? entry.source_id
          : `x:${handle}`,
        source_family: family,
        call_kind: 'call',
        ticker: row.ticker,
        direction: row.bias,
        action: row.action,
        call_date: row.as_of_date,
        // The engine's SCORE, not its label. `confidence` holds the
        // label (low/medium/high) and the ledger wants a number; the
        // label was read as a number once, became NaN, and every X call
        // landed in the ledger with no confidence at all.
        confidence: row.confidence_score != null ? row.confidence_score : row.confidence,
        claim_kind: row.claim_kind,
        claimKinds: entry.claimKinds,
        evidence_text: row.evidence_text,
        ref_table: 'x_signals',
        ref_id: row.id,
      });
    });
}

module.exports = { readXCalls };

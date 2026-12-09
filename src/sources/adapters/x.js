'use strict';

/**
 * The X accounts.
 *
 * Empty today: `x_signals` and `x_trade_actions` hold no rows. The
 * adapter exists so that the moment the X extractor runs, its calls land
 * in the ledger with the right family and the right shape, and so the
 * registry's coverage report can say "registered, nothing yet" instead of
 * "missing".
 *
 * An X account is a person, and the corpus already knows which account is
 * which person (`x_accounts.person_key`). The registry's family for an X
 * source is therefore the person, which is the honest unit of
 * independence there.
 */

const { callRow } = require('../callRow');

/**
 * The calls of the X accounts.
 *
 * Each ACCOUNT is a source and each account is its own family: an X
 * account is a person, and the corpus already records which account is
 * which person (`x_accounts.person_key`). Two accounts that turn out to
 * be the same person would move to that person's family -- and until the
 * corpus says so, an account is its own family, which is the honest
 * reading and the conservative one.
 *
 * The table is empty today, so this reader returns nothing until the X
 * extractor runs.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry
 * @returns {object[]}
 */
function readXCalls(db, entry) {
  const rows = db.prepare(`
    SELECT id, handle, ticker, bias, action, confidence, claim_kind, as_of_date,
           evidence_text
    FROM derived.x_signals
    ORDER BY id
  `).all();

  return rows.map((row) => callRow({
    source_id: `x:${row.handle}`,
    source_family: `x:${row.handle}`,
    call_kind: 'call',
    ticker: row.ticker,
    direction: row.bias,
    action: row.action,
    call_date: row.as_of_date,
    confidence: row.confidence,
    claim_kind: row.claim_kind,
    evidence_text: row.evidence_text,
    ref_table: 'x_signals',
    ref_id: row.id,
  }));
}

module.exports = { readXCalls };


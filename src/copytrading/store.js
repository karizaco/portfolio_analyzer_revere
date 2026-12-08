'use strict';

/**
 * The copy-trading rows, and how they are written.
 *
 *   copytrading_accounts   the CATALOGUE: who the trader is and what they
 *                          say about themselves. In the catalog file.
 *   copytrading_positions  the LOGGED-IN layer: what they hold. In the
 *                          catalog file too, and written only when the user
 *                          has signed in.
 *   copytrading_claims     the DERIVATION: the theses read out of the
 *                          profile. In the derived file, and rebuildable.
 */

const { CATALOG_DB_PATH, openCatalog: openSharedCatalog } = require('../db/catalog');
const { tableHome } = require('../db/derivedStore');

/**
 * Open the catalog with the copy-trading tables in it.
 *
 * @param {object} [options]
 * @param {string} [options.path]
 * @param {boolean} [options.readOnly]
 * @returns {import('node:sqlite').DatabaseSync}
 */
function openCatalog(options = {}) {
  return openSharedCatalog(options);
}

/**
 * Write the catalogue row of a trader.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} account
 * @returns {void}
 */
function saveAccount(db, account) {
  db.prepare(`
    INSERT INTO copytrading_accounts (
      username, display_name, country, about_me, about_me_short, strategy_id,
      verified, account_status, is_pro_investor, profile_url, gcid,
      first_observed_at, status, status_reason, last_fetch_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET
      display_name = excluded.display_name,
      country = excluded.country,
      about_me = excluded.about_me,
      about_me_short = excluded.about_me_short,
      strategy_id = excluded.strategy_id,
      verified = excluded.verified,
      account_status = excluded.account_status,
      is_pro_investor = excluded.is_pro_investor,
      profile_url = excluded.profile_url,
      gcid = excluded.gcid,
      status = excluded.status,
      status_reason = excluded.status_reason,
      last_fetch_at = excluded.last_fetch_at
  `).run(
    account.username,
    account.display_name || '',
    account.country ?? null,
    account.about_me || '',
    account.about_me_short || '',
    account.strategy_id ?? null,
    account.verified ? 1 : 0,
    account.account_status ?? null,
    account.is_pro_investor ? 1 : 0,
    account.profile_url || '',
    account.gcid ?? null,
    account.first_observed_at || '',
    account.status || 'pending',
    account.status_reason || '',
    account.last_fetch_at || '',
  );
}

/**
 * Write the positions of a trader.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} username
 * @param {object[]} positions
 * @param {string} observedAt
 * @returns {number}
 */
function savePositions(db, username, positions, observedAt) {
  const insert = db.prepare(`
    INSERT INTO copytrading_positions (
      username, account, ticker, name, state, side, weight_pct, open_price,
      close_price, pnl_pct, opened_at, as_of_date, evidence_text, source_url,
      first_observed_at, parser_version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(username, ticker, as_of_date, parser_version) DO UPDATE SET
      weight_pct = excluded.weight_pct,
      open_price = excluded.open_price,
      close_price = excluded.close_price,
      pnl_pct = excluded.pnl_pct,
      state = excluded.state,
      evidence_text = excluded.evidence_text
  `);
  let changes = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of positions || []) {
      const result = insert.run(
        username,
        row.account || '',
        row.ticker,
        row.name || '',
        row.state || '',
        row.side || '',
        row.weight_pct ?? null,
        row.open_price ?? null,
        row.close_price ?? null,
        row.pnl_pct ?? null,
        row.opened_at || '',
        row.as_of_date || '',
        row.evidence_text || '',
        row.source_url || '',
        observedAt,
        row.parser_version || '',
      );
      changes += Number(result.changes || 0);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return changes;
}

/**
 * Replace the claims of the traders named.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string[]} usernames
 * @param {object[]} claims
 * @returns {number}
 */
function replaceClaims(db, usernames, claims) {
  const home = tableHome(db, 'copytrading_claims');
  const scope = home ? `${home}.` : '';
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const username of usernames || []) {
      db.prepare(`DELETE FROM ${scope}copytrading_claims WHERE username = ?`).run(username);
    }
    const insert = db.prepare(`
      INSERT INTO ${scope}copytrading_claims (
        parser_version, username, ticker, company_name, action, bias,
        claim_year, claim_kind, confidence_score, evidence_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of claims || []) {
      insert.run(
        row.parser_version,
        row.username,
        row.ticker,
        row.company_name || '',
        row.action || '',
        row.bias || 'neutral',
        row.claim_year ?? null,
        row.claim_kind || 'forward',
        row.confidence_score ?? null,
        row.evidence_text || '',
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return (claims || []).length;
}

module.exports = {
  CATALOG_DB_PATH,
  openCatalog,
  replaceClaims,
  saveAccount,
  savePositions,
};

'use strict';

/**
 * The ledger's rows, and how they are written.
 *
 * `source_calls` is DERIVED: it is rebuilt by `tools/buildSourceCalls.js`
 * and it is REPLACED rather than edited. A parser that stops reading a
 * call must not leave the old row behind, or the consensus keeps counting
 * a call nobody has read for a year.
 */

const { tableHome } = require('../db/derivedStore');

/**
 * Make sure the ledger's tables have the columns this version writes.
 *
 * `CREATE TABLE IF NOT EXISTS` does NOT add a column to a table that
 * already exists -- the same rule the Python worker's migrations follow
 * and the same one the X registry applies to its run table.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {void}
 */
function ensureSchema(db) {
  for (const [table, columns] of [
    ['source_calls', [['source_claim_kind', "TEXT NOT NULL DEFAULT ''"]]],
    ['consensus_signals', [['members_json', "TEXT NOT NULL DEFAULT '[]"], ['window_days', 'INTEGER NOT NULL DEFAULT 5']]],
  ]) {
    const home = tableHome(db, table);
    if (!home) continue;
    const have = new Set(db.prepare(`PRAGMA ${home}.table_info(${table})`).all()
      .map((row) => String(row.name)));
    for (const [name, definition] of columns) {
      if (!have.has(name)) db.exec(`ALTER TABLE ${home}.${table} ADD COLUMN ${name} ${definition}`);
    }
  }
}

/**
 * Replace the ledger's calls.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object[]} rows
 * @param {string} parserVersion
 * @returns {number}
 */
function replaceSourceCalls(db, rows, parserVersion) {
  ensureSchema(db);
  const home = tableHome(db, 'source_calls');
  const scope = home ? `${home}.` : '';
  const insert = db.prepare(`
    INSERT INTO ${scope}source_calls (
      parser_version, source_id, source_family, call_kind, ticker, direction,
      action, call_date, confidence, claim_kind, source_claim_kind,
      evidence_text, ref_table, ref_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id, ticker, call_date, action, direction, ref_table, ref_id, parser_version)
    DO NOTHING
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`DELETE FROM ${scope}source_calls WHERE parser_version = ?`).run(parserVersion);
    for (const row of rows) {
      insert.run(
        parserVersion,
        row.source_id,
        row.source_family,
        row.call_kind,
        row.ticker,
        row.direction,
        row.action,
        row.call_date,
        row.confidence,
        row.claim_kind,
        row.source_claim_kind,
        row.evidence_text,
        row.ref_table,
        row.ref_id,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return rows.length;
}

/**
 * Replace the consensus signals.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object[]} rows
 * @param {string} parserVersion
 * @returns {number}
 */
function replaceConsensusSignals(db, rows, parserVersion) {
  ensureSchema(db);
  const home = tableHome(db, 'consensus_signals');
  const scope = home ? `${home}.` : '';
  const insert = db.prepare(`
    INSERT INTO ${scope}consensus_signals (
      parser_version, ticker, signal_date, direction, family_count,
      source_count, conflicting_families, members_json, window_days
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ticker, signal_date, direction, parser_version) DO UPDATE SET
      family_count = excluded.family_count,
      source_count = excluded.source_count,
      conflicting_families = excluded.conflicting_families,
      members_json = excluded.members_json,
      window_days = excluded.window_days
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`DELETE FROM ${scope}consensus_signals WHERE parser_version = ?`).run(parserVersion);
    for (const row of rows) {
      insert.run(
        parserVersion,
        row.ticker,
        row.signal_date,
        row.direction,
        row.family_count,
        row.source_count,
        row.conflicting_families,
        JSON.stringify(row.members || []),
        row.window_days,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return rows.length;
}

module.exports = {
  ensureSchema,
  replaceConsensusSignals,
  replaceSourceCalls,
};


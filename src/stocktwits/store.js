'use strict';

/**
 * The StockTwits rows, and how they are written.
 *
 *   stocktwits_symbols    the CATALOGUE: what the symbol is and how much of
 *                         it has been seen. In the catalog file, with the
 *                         other catalogues.
 *   stocktwits_messages   the INGESTED layer: what each message said,
 *                         verbatim, with the label the platform gave it
 *                         and the project's own reading of the same text.
 *                         In the catalog file, beside the Discord messages.
 *   stocktwits_readings   the DERIVATION: a day's mood about a symbol. In
 *                         the derived file, and rebuildable at any time.
 *
 * THE MESSAGES ARE NEVER REWRITTEN
 *
 * A message does not change, so a re-fetch must not change what is
 * stored. Only the like count grows, and the time the message was first
 * seen is kept.
 */

const { CATALOG_DB_PATH, openCatalog: openSharedCatalog } = require('../db/catalog');
const { tableHome } = require('../db/derivedStore');

/**
 * Open the catalog with the StockTwits tables in it.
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
 * Write the catalogue row of a symbol.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} symbol
 * @returns {void}
 */
function saveSymbol(db, symbol) {
  db.prepare(`
    INSERT INTO stocktwits_symbols (
      symbol, name, exchange, region, instrument_class, watchers,
      watchlist_count, source_url, first_message_at, last_message_at,
      messages_seen, status, status_reason, last_fetch_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol) DO UPDATE SET
      name = excluded.name,
      exchange = excluded.exchange,
      region = excluded.region,
      instrument_class = excluded.instrument_class,
      watchers = excluded.watchers,
      watchlist_count = excluded.watchlist_count,
      source_url = excluded.source_url,
      first_message_at = excluded.first_message_at,
      last_message_at = excluded.last_message_at,
      messages_seen = excluded.messages_seen,
      status = excluded.status,
      status_reason = excluded.status_reason,
      last_fetch_at = excluded.last_fetch_at
  `).run(
    symbol.symbol,
    symbol.name || '',
    symbol.exchange || '',
    symbol.region || '',
    symbol.instrument_class || '',
    symbol.watchers ?? null,
    symbol.watchlist_count ?? null,
    symbol.source_url || '',
    symbol.first_message_at || '',
    symbol.last_message_at || '',
    symbol.messages_seen || 0,
    symbol.status || 'pending',
    symbol.status_reason || '',
    symbol.last_fetch_at || '',
  );
}

/**
 * Write messages.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object[]} messages
 * @param {string} observedAt
 * @returns {number}
 */
function saveMessages(db, messages, observedAt) {
  const insert = db.prepare(`
    INSERT INTO stocktwits_messages (
      symbol, message_id, created_at, created_date, author, body,
      tagged_symbols, sentiment_label, sentiment_own, likes, evidence_text,
      first_observed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(message_id) DO UPDATE SET
      likes = excluded.likes
  `);
  let changes = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of messages || []) {
      const result = insert.run(
        row.symbol,
        row.message_id,
        row.created_at || '',
        row.created_date || '',
        row.author || '',
        row.body || '',
        row.tagged_symbols || '',
        row.sentiment_label || '',
        row.sentiment_own || '',
        row.likes ?? null,
        row.evidence_text || row.body || '',
        observedAt,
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
 * Make sure the readings table has the columns this version writes.
 *
 * `CREATE TABLE IF NOT EXISTS` does NOT add a column to a table that
 * already exists -- the same rule the Python worker's migrations follow
 * and the same one the X registry applies to its run table. So the columns
 * are added here, guarded by the table's own definition.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @returns {void}
 */
function ensureSchema(db) {
  // The table lives in the DERIVED file, and `sqlite_master` without a
  // schema name refers to MAIN only -- so the lookup has to ask which
  // file the table is in. `tableHome` is the helper for exactly that.
  const home = tableHome(db, 'stocktwits_readings');
  if (!home) return;
  const columns = new Set(db.prepare(`PRAGMA ${home}.table_info(stocktwits_readings)`).all()
    .map((row) => String(row.name)));
  for (const [name, definition] of [
    ['precision', 'REAL'],
    ['coverage', 'REAL'],
  ]) {
    if (!columns.has(name)) {
      db.exec(`ALTER TABLE ${home}.stocktwits_readings ADD COLUMN ${name} ${definition}`);
    }
  }
}

/**
 * Replace the readings of the symbols named.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string[]} symbols
 * @param {object[]} readings
 * @returns {number}
 */
function replaceReadings(db, symbols, readings) {
  const list = symbols || [];
  ensureSchema(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const symbol of list) db.prepare('DELETE FROM stocktwits_readings WHERE symbol = ?').run(symbol);
    const insert = db.prepare(`
      INSERT INTO stocktwits_readings (
        symbol, reading_date, messages, labelled, label_bullish, label_bearish,
        own_bullish, own_bearish, label_net, own_net, agreement, precision,
        coverage, top_message, top_message_likes, evidence_text, parser_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of readings || []) {
      insert.run(
        row.symbol,
        row.reading_date,
        row.messages || 0,
        row.labelled || 0,
        row.label_bullish || 0,
        row.label_bearish || 0,
        row.own_bullish || 0,
        row.own_bearish || 0,
        row.label_net ?? null,
        row.own_net ?? null,
        row.agreement ?? null,
        row.precision ?? null,
        row.coverage ?? null,
        row.top_message || '',
        row.top_message_likes ?? null,
        row.evidence_text || '',
        row.parser_version || '',
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return (readings || []).length;
}

module.exports = {
  CATALOG_DB_PATH,
  ensureSchema,
  openCatalog,
  replaceReadings,
  saveMessages,
  saveSymbol,
};




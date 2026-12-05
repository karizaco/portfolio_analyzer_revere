'use strict';

const { ensureDerivedTable } = require('../db/derivedStore');

const SCHEMA = `CREATE TABLE IF NOT EXISTS sam_swing_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trade_id TEXT NOT NULL UNIQUE,
  ticker TEXT NOT NULL,
  bought_date TEXT NOT NULL DEFAULT '',
  sold_date TEXT NOT NULL,
  return_pct REAL NOT NULL,
  held_trading_days INTEGER NOT NULL CHECK (held_trading_days >= 0),
  detail_verified INTEGER NOT NULL DEFAULT 0 CHECK (detail_verified IN (0, 1)),
  detail_evidence TEXT NOT NULL DEFAULT '',
  detail_parser_version TEXT NOT NULL DEFAULT '',
  trade_url TEXT NOT NULL UNIQUE,
  source_page_url TEXT NOT NULL,
  first_observed_at TEXT NOT NULL,
  evidence_text TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sam_swing_trades_sold_date
  ON sam_swing_trades(sold_date, ticker);
CREATE INDEX IF NOT EXISTS idx_sam_swing_trades_ticker
  ON sam_swing_trades(ticker, sold_date);`;

function ensureSchema(db) {
  const home = ensureDerivedTable(db, 'sam_swing_trades', SCHEMA);
  const columns = new Set(db.prepare(`PRAGMA ${home}.table_info(sam_swing_trades)`).all().map((row) => String(row.name)));
  for (const [name, definition] of [
    ['bought_date', "TEXT NOT NULL DEFAULT ''"],
    ['detail_verified', 'INTEGER NOT NULL DEFAULT 0'],
    ['detail_evidence', "TEXT NOT NULL DEFAULT ''"],
    ['detail_parser_version', "TEXT NOT NULL DEFAULT ''"],
  ]) {
    if (!columns.has(name)) db.exec(`ALTER TABLE ${home}.sam_swing_trades ADD COLUMN ${name} ${definition}`);
  }
  return home;
}

function saveTrades(db, trades) {
  ensureSchema(db);
  const insert = db.prepare(`INSERT INTO sam_swing_trades (
    trade_id, ticker, bought_date, sold_date, return_pct, held_trading_days,
    detail_verified, detail_evidence, detail_parser_version, trade_url,
    source_page_url, first_observed_at, evidence_text, parser_version
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(trade_id) DO UPDATE SET
    ticker = excluded.ticker,
    bought_date = excluded.bought_date,
    sold_date = excluded.sold_date,
    return_pct = excluded.return_pct,
    held_trading_days = excluded.held_trading_days,
    detail_verified = excluded.detail_verified,
    detail_evidence = excluded.detail_evidence,
    detail_parser_version = excluded.detail_parser_version,
    trade_url = excluded.trade_url,
    source_page_url = excluded.source_page_url,
    evidence_text = excluded.evidence_text,
    parser_version = excluded.parser_version
  WHERE ticker IS NOT excluded.ticker
     OR bought_date IS NOT excluded.bought_date
     OR sold_date IS NOT excluded.sold_date
     OR return_pct IS NOT excluded.return_pct
     OR held_trading_days IS NOT excluded.held_trading_days
     OR detail_verified IS NOT excluded.detail_verified
     OR detail_evidence IS NOT excluded.detail_evidence
     OR detail_parser_version IS NOT excluded.detail_parser_version
     OR trade_url IS NOT excluded.trade_url
     OR source_page_url IS NOT excluded.source_page_url
     OR evidence_text IS NOT excluded.evidence_text
     OR parser_version IS NOT excluded.parser_version`);
  let changes = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of trades) {
      const result = insert.run(row.trade_id, row.ticker, row.bought_date || '', row.sold_date,
        row.return_pct, row.held_trading_days, row.detail_verified ? 1 : 0,
        row.detail_evidence || '', row.detail_parser_version || '', row.trade_url,
        row.source_page_url, row.first_observed_at, row.evidence_text, row.parser_version);
      changes += Number(result.changes || 0);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { rows: trades.length, changes };
}

module.exports = { ensureSchema, saveTrades };

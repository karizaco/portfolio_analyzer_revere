'use strict';

const { ensureDerivedTable } = require('../db/derivedStore');

const RUN_SCHEMA = `CREATE TABLE IF NOT EXISTS ivanhoff_sheet_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sheet_name TEXT NOT NULL UNIQUE,
  sheet_gid TEXT NOT NULL,
  sheet_kind TEXT NOT NULL DEFAULT 'trades',
  source_url TEXT NOT NULL,
  csv_url TEXT NOT NULL,
  raw_path TEXT NOT NULL DEFAULT '',
  csv_sha256 TEXT NOT NULL,
  file_bytes INTEGER NOT NULL DEFAULT 0,
  row_count INTEGER NOT NULL DEFAULT 0,
  parsed_count INTEGER NOT NULL DEFAULT 0,
  rejected_count INTEGER NOT NULL DEFAULT 0,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  first_date TEXT NOT NULL DEFAULT '',
  last_date TEXT NOT NULL DEFAULT '',
  fetched_at TEXT NOT NULL,
  parser_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ivanhoff_sheet_runs_gid
  ON ivanhoff_sheet_runs(sheet_gid);`;

const TRADE_SCHEMA = `CREATE TABLE IF NOT EXISTS ivanhoff_trade_legs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  row_key TEXT NOT NULL UNIQUE,
  sheet_name TEXT NOT NULL,
  sheet_gid TEXT NOT NULL,
  source_row INTEGER NOT NULL,
  raw_symbol TEXT NOT NULL,
  ticker TEXT NOT NULL DEFAULT '',
  instrument_kind TEXT NOT NULL DEFAULT 'unknown',
  option_type TEXT NOT NULL DEFAULT '',
  contract_text TEXT NOT NULL DEFAULT '',
  expiry_text TEXT NOT NULL DEFAULT '',
  strike_low REAL,
  strike_high REAL,
  entry_price REAL,
  entry_price_raw TEXT NOT NULL DEFAULT '',
  entry_date TEXT NOT NULL DEFAULT '',
  entry_date_raw TEXT NOT NULL DEFAULT '',
  exit_price REAL,
  exit_price_raw TEXT NOT NULL DEFAULT '',
  exit_date TEXT NOT NULL DEFAULT '',
  exit_date_raw TEXT NOT NULL DEFAULT '',
  result_pct REAL,
  result_raw TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT '',
  parse_status TEXT NOT NULL DEFAULT 'ok',
  parse_warnings_json TEXT NOT NULL DEFAULT '[]',
  evidence_text TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  parser_version TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ivanhoff_trade_legs_entry_date
  ON ivanhoff_trade_legs(entry_date, ticker);
CREATE INDEX IF NOT EXISTS idx_ivanhoff_trade_legs_exit_date
  ON ivanhoff_trade_legs(exit_date, ticker);
CREATE INDEX IF NOT EXISTS idx_ivanhoff_trade_legs_ticker
  ON ivanhoff_trade_legs(ticker, entry_date);`;

function ensureSchema(db) {
  const runHome = ensureDerivedTable(db, 'ivanhoff_sheet_runs', RUN_SCHEMA);
  const tradeHome = ensureDerivedTable(db, 'ivanhoff_trade_legs', TRADE_SCHEMA);
  return { runHome, tradeHome };
}

function scope(home) {
  return home ? `${home}.` : '';
}

function firstLastDate(rows) {
  const dates = rows.flatMap((row) => [row.entry_date, row.exit_date]).filter(Boolean).sort();
  return { first: dates[0] || '', last: dates[dates.length - 1] || '' };
}

/**
 * Replace the current workbook projection atomically, one sheet at a time.
 * Row identity is the published tab and CSV row number; edits to a row
 * update it in place, while rows removed from a tab are removed from the
 * derived projection.
 */
function saveWorkbook(db, workbook) {
  const { runHome, tradeHome } = ensureSchema(db);
  const runScope = scope(runHome);
  const tradeScope = scope(tradeHome);
  const upsertRun = db.prepare(`
    INSERT INTO ${runScope}ivanhoff_sheet_runs (
      sheet_name, sheet_gid, sheet_kind, source_url, csv_url, raw_path,
      csv_sha256, file_bytes, row_count, parsed_count, rejected_count,
      warnings_json, first_date, last_date, fetched_at, parser_version
    ) VALUES (@sheet_name, @sheet_gid, @sheet_kind, @source_url, @csv_url, @raw_path,
      @csv_sha256, @file_bytes, @row_count, @parsed_count, @rejected_count,
      @warnings_json, @first_date, @last_date, @fetched_at, @parser_version)
    ON CONFLICT(sheet_name) DO UPDATE SET
      sheet_gid = excluded.sheet_gid,
      sheet_kind = excluded.sheet_kind,
      source_url = excluded.source_url,
      csv_url = excluded.csv_url,
      raw_path = excluded.raw_path,
      csv_sha256 = excluded.csv_sha256,
      file_bytes = excluded.file_bytes,
      row_count = excluded.row_count,
      parsed_count = excluded.parsed_count,
      rejected_count = excluded.rejected_count,
      warnings_json = excluded.warnings_json,
      first_date = excluded.first_date,
      last_date = excluded.last_date,
      fetched_at = excluded.fetched_at,
      parser_version = excluded.parser_version
  `);
  const upsertTrade = db.prepare(`
    INSERT INTO ${tradeScope}ivanhoff_trade_legs (
      row_key, sheet_name, sheet_gid, source_row, raw_symbol, ticker,
      instrument_kind, option_type, contract_text, expiry_text, strike_low,
      strike_high, entry_price, entry_price_raw, entry_date, entry_date_raw,
      exit_price, exit_price_raw, exit_date, exit_date_raw, result_pct,
      result_raw, comments, direction, parse_status, parse_warnings_json,
      evidence_text, source_url, parser_version, fetched_at
    ) VALUES (
      @row_key, @sheet_name, @sheet_gid, @source_row, @raw_symbol, @ticker,
      @instrument_kind, @option_type, @contract_text, @expiry_text, @strike_low,
      @strike_high, @entry_price, @entry_price_raw, @entry_date, @entry_date_raw,
      @exit_price, @exit_price_raw, @exit_date, @exit_date_raw, @result_pct,
      @result_raw, @comments, @direction, @parse_status, @parse_warnings_json,
      @evidence_text, @source_url, @parser_version, @fetched_at)
    ON CONFLICT(row_key) DO UPDATE SET
      sheet_gid = excluded.sheet_gid,
      source_row = excluded.source_row,
      raw_symbol = excluded.raw_symbol,
      ticker = excluded.ticker,
      instrument_kind = excluded.instrument_kind,
      option_type = excluded.option_type,
      contract_text = excluded.contract_text,
      expiry_text = excluded.expiry_text,
      strike_low = excluded.strike_low,
      strike_high = excluded.strike_high,
      entry_price = excluded.entry_price,
      entry_price_raw = excluded.entry_price_raw,
      entry_date = excluded.entry_date,
      entry_date_raw = excluded.entry_date_raw,
      exit_price = excluded.exit_price,
      exit_price_raw = excluded.exit_price_raw,
      exit_date = excluded.exit_date,
      exit_date_raw = excluded.exit_date_raw,
      result_pct = excluded.result_pct,
      result_raw = excluded.result_raw,
      comments = excluded.comments,
      direction = excluded.direction,
      parse_status = excluded.parse_status,
      parse_warnings_json = excluded.parse_warnings_json,
      evidence_text = excluded.evidence_text,
      source_url = excluded.source_url,
      parser_version = excluded.parser_version,
      fetched_at = excluded.fetched_at
  `);

  const written = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const sheet of workbook.sheets || []) {
      const parsed = sheet.parsed || { rows: [], rejected: [], warnings: [] };
      const dates = firstLastDate(parsed.rows || []);
      upsertRun.run({
        sheet_name: sheet.name,
        sheet_gid: String(sheet.gid || ''),
        sheet_kind: sheet.name.toUpperCase() === 'FAQ' ? 'faq' : 'trades',
        source_url: workbook.workbookUrl || '',
        csv_url: sheet.csv_url || '',
        raw_path: sheet.raw_path || '',
        csv_sha256: sheet.csv_sha256 || '',
        file_bytes: Buffer.byteLength(String(sheet.csv_text || ''), 'utf8'),
        row_count: Number(parsed.row_count || 0),
        parsed_count: (parsed.rows || []).length,
        rejected_count: (parsed.rejected || []).length,
        warnings_json: JSON.stringify(parsed.warnings || []),
        first_date: dates.first,
        last_date: dates.last,
        fetched_at: sheet.fetched_at,
        parser_version: sheet.parser_version,
      });

      const keys = new Set((parsed.rows || []).map((row) => row.row_key));
      if (keys.size) {
        const placeholders = [...keys].map(() => '?').join(',');
        db.prepare(`DELETE FROM ${tradeScope}ivanhoff_trade_legs WHERE sheet_name = ? AND row_key NOT IN (${placeholders})`)
          .run(sheet.name, ...keys);
      } else {
        db.prepare(`DELETE FROM ${tradeScope}ivanhoff_trade_legs WHERE sheet_name = ?`).run(sheet.name);
      }
      for (const row of parsed.rows || []) {
        upsertTrade.run({
          ...row,
          source_url: workbook.workbookUrl || '',
          parser_version: sheet.parser_version,
          fetched_at: sheet.fetched_at,
        });
      }
      written.push({ sheet: sheet.name, rows: (parsed.rows || []).length, rejected: (parsed.rejected || []).length });
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return written;
}

module.exports = {
  RUN_SCHEMA,
  TRADE_SCHEMA,
  ensureSchema,
  saveWorkbook,
};

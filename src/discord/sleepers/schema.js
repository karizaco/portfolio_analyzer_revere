'use strict';

const { attachDerived } = require('../../db/derivedStore');
const { PARSER_VERSION } = require('./sources');

const DDL = `
CREATE TABLE IF NOT EXISTS sleepers_readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT 'sleepers',
    message_id INTEGER NOT NULL,
    discord_message_id TEXT NOT NULL DEFAULT '',
    posted_at TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL DEFAULT '',
    -- week | day | morning. A week is the book's own comparison.
    -- A morning is yesterday's index moves. Both are results.
    kind TEXT NOT NULL,
    as_of_date TEXT NOT NULL DEFAULT '',
    period_start TEXT NOT NULL DEFAULT '',
    period_end TEXT NOT NULL DEFAULT '',
    master_period_pct REAL,
    master_ytd_pct REAL,
    komplex_period_pct REAL,
    komplex_ytd_pct REAL,
    spy_period_pct REAL,
    spy_ytd_pct REAL,
    nasdaq_period_pct REAL,
    claim_kind TEXT NOT NULL DEFAULT 'reported',
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(message_id, kind, parser_version)
);
CREATE INDEX IF NOT EXISTS idx_sleepers_readings_date
    ON sleepers_readings(as_of_date, kind);
`;

function ensureSleepersSchema(db) {
  db.exec('PRAGMA busy_timeout = 60000');
  attachDerived(db);
  db.exec(DDL);
  return 1;
}

module.exports = {
  DDL,
  PARSER_VERSION,
  ensureSleepersSchema,
};

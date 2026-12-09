'use strict';

const { attachDerived } = require('../../db/derivedStore');
const { PARSER_VERSION } = require('./sources');

const DDL = `
CREATE TABLE IF NOT EXISTS rdt_live_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parser_version TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT 'rdt-live',
    message_id INTEGER NOT NULL,
    discord_message_id TEXT NOT NULL DEFAULT '',
    posted_at TEXT NOT NULL DEFAULT '',
    author_id TEXT NOT NULL DEFAULT '',
    author_name TEXT NOT NULL DEFAULT '',
    -- open | add | exit
    action TEXT NOT NULL,
    -- long | short | ''  (an exit often does not restate the side)
    side TEXT NOT NULL DEFAULT '',
    ticker TEXT NOT NULL,
    price REAL,
    -- equity | option. An option is recorded and not scored as a stock fill.
    kind TEXT NOT NULL DEFAULT 'equity',
    note TEXT NOT NULL DEFAULT '',
    evidence_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(message_id, ticker, action, parser_version)
);
CREATE INDEX IF NOT EXISTS idx_rdt_live_trades_ticker
    ON rdt_live_trades(ticker, posted_at);
CREATE INDEX IF NOT EXISTS idx_rdt_live_trades_author
    ON rdt_live_trades(author_id, posted_at);
`;

function ensureLiveTradesSchema(db) {
  db.exec('PRAGMA busy_timeout = 60000');
  attachDerived(db);
  db.exec(DDL);
  return 1;
}

module.exports = {
  DDL,
  PARSER_VERSION,
  ensureLiveTradesSchema,
};

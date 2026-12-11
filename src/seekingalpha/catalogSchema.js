'use strict';

/**
 * Columns added after the first Seeking Alpha crawl.
 *
 * schema.sql creates them on a fresh catalog. CREATE TABLE IF NOT EXISTS
 * does not add columns to a catalog that already has the table, so every
 * writer calls this before it touches the new fields.
 */

const ARTICLE_COLUMNS = [
  ['author_slug', "TEXT NOT NULL DEFAULT ''"],
  ['last_modified', "TEXT NOT NULL DEFAULT ''"],
  ['is_exclusive', 'INTEGER NOT NULL DEFAULT 0'],
  ['is_transcript', 'INTEGER NOT NULL DEFAULT 0'],
  ['is_mpw_locked', 'INTEGER NOT NULL DEFAULT 0'],
  ['sentiment_type', "TEXT NOT NULL DEFAULT ''"],
  ['sentiment_at', "TEXT NOT NULL DEFAULT ''"],
  ['summary_bullets', "TEXT NOT NULL DEFAULT ''"],
  ['themes', "TEXT NOT NULL DEFAULT ''"],
  ['primary_company', "TEXT NOT NULL DEFAULT ''"],
  ['primary_exchange', "TEXT NOT NULL DEFAULT ''"],
];

const TICKER_TABLE = `
CREATE TABLE IF NOT EXISTS seekingalpha_article_tickers (
    sa_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    exchange TEXT NOT NULL DEFAULT '',
    is_defunct INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (sa_id, symbol, role)
)`;

function ensureSeekingAlphaSchema(db) {
  const names = new Set(
    db.prepare('PRAGMA table_info(seekingalpha_articles)').all().map((row) => row.name),
  );
  for (const [name, decl] of ARTICLE_COLUMNS) {
    if (!names.has(name)) db.exec(`ALTER TABLE seekingalpha_articles ADD COLUMN ${name} ${decl}`);
  }
  db.exec(TICKER_TABLE);
  db.exec('CREATE INDEX IF NOT EXISTS idx_sa_articles_sentiment ON seekingalpha_articles(sentiment_type)');
}

module.exports = {
  ARTICLE_COLUMNS,
  ensureSeekingAlphaSchema,
};

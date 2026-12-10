'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { ensureSeekingAlphaSchema } = require('../src/seekingalpha/catalogSchema');
const { prepareArticleWriter, articleCatalogParams } = require('../src/seekingalpha/catalogWrite');

function oldCatalog() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE seekingalpha_articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sa_id TEXT NOT NULL,
      content_type TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      author_id TEXT NOT NULL DEFAULT '',
      publish_at TEXT NOT NULL DEFAULT '',
      publish_date TEXT NOT NULL DEFAULT '',
      symbol TEXT NOT NULL DEFAULT '',
      tickers TEXT NOT NULL DEFAULT '',
      is_paywalled INTEGER NOT NULL DEFAULT 0,
      is_locked_pro INTEGER NOT NULL DEFAULT 0,
      summary_text TEXT NOT NULL DEFAULT '',
      body_html TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      body_chars INTEGER NOT NULL DEFAULT 0,
      raw_path TEXT NOT NULL DEFAULT '',
      fetched_at TEXT NOT NULL DEFAULT '',
      parser_version TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(sa_id)
    )
  `);
  return db;
}

test('an existing catalog grows the metadata columns', () => {
  const db = oldCatalog();
  ensureSeekingAlphaSchema(db);
  const names = new Set(db.prepare('PRAGMA table_info(seekingalpha_articles)').all().map((row) => row.name));
  assert.equal(names.has('summary_bullets'), true);
  assert.equal(names.has('sentiment_type'), true);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'seekingalpha_article_tickers'").get().name,
    'seekingalpha_article_tickers');
});

test('an empty sentiment does not wipe one already stored', () => {
  const db = oldCatalog();
  const writer = prepareArticleWriter(db);
  const item = {
    sa_id: '1',
    title: 'Note',
    author_slug: 'ada',
    summary_bullets: 'The target is 40.',
    themes: 'growth',
    sentiment_type: 'bullish',
    sentiment_at: '2026-12-01',
    primary_company: 'Castellum, Inc.',
    primary_exchange: 'NYSE',
    ticker_tags: [{ symbol: 'CTM', role: 'primary', company: 'Castellum, Inc.', exchange: 'NYSE', is_defunct: 0 }],
  };
  writer.run(articleCatalogParams(item, {
    publish_date: '2026-12-01', symbol: 'CTM', summary_text: 'short', body_chars: 20,
    raw_path: 'data/seekingalpha/articles/1.json', fetched_at: '2026-12-10', parser_version: 'seekingalpha-full-1',
  }));
  writer.run(articleCatalogParams({ ...item, sentiment_type: '', sentiment_at: '', summary_bullets: '' }, {
    publish_date: '2026-12-01', symbol: 'CTM', summary_text: 'short', body_chars: 20,
    raw_path: 'data/seekingalpha/articles/1.json', fetched_at: '2026-12-10', parser_version: 'seekingalpha-full-1',
  }));
  const row = db.prepare('SELECT sentiment_type, summary_bullets, author_slug FROM seekingalpha_articles').get();
  assert.equal(row.sentiment_type, 'bullish');
  assert.equal(row.summary_bullets, 'The target is 40.');
  assert.equal(row.author_slug, 'ada');
  const tag = db.prepare('SELECT symbol, is_defunct FROM seekingalpha_article_tickers').get();
  assert.equal(tag.symbol, 'CTM');
  assert.equal(tag.is_defunct, 0);
  assert.equal(db.prepare('SELECT body_html, body_text FROM seekingalpha_articles').get().body_html, '');
});

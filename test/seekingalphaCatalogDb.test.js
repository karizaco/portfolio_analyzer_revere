'use strict';

// The Seeking Alpha index lives in its OWN database (data/seekingalpha/
// catalog.sqlite), written only by the Seeking Alpha crawl, so the catalog
// (state.sqlite) has one writer per computer-role and git never has to merge
// two sides of a SQLite file. See src/seekingalpha/catalogDb.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openCatalog, SCHEMA_PATH } = require('../src/db/catalog');
const { SA_DB_PATH, openSeekingAlphaDb } = require('../src/seekingalpha/catalogDb');
const { importSeekingAlpha } = require('../src/seekingalpha/catalogMigrate');

const ROOT = path.resolve(__dirname, '..');
const SA_TOOLS = [
  'fetchSeekingAlpha', 'rescanSeekingAlphaFull', 'backfillSeekingAlphaMeta',
  'backfillSeekingAlphaShorts', 'repairSeekingAlphaBodies', 'hygieneSeekingAlphaBodies',
];

function tmp(name) {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sa-db-')), name);
}

function saTables(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'seekingalpha%' ORDER BY name")
    .all().map((r) => r.name);
}

function article(overrides) {
  return {
    sa_id: '1', content_type: 'article', title: 'T', url: 'u', author_name: 'a', author_id: '9',
    publish_at: '2026-12-01T10:00:00-05:00', publish_date: '2026-12-01', symbol: 'AAPL', tickers: 'AAPL',
    is_paywalled: 0, is_locked_pro: 0, summary_text: 's', body_html: '', body_text: '', body_chars: 100,
    raw_path: 'data/seekingalpha/articles/1.json', fetched_at: '2026-12-01T12:00:00Z', parser_version: 'p1',
    author_slug: '', last_modified: '', is_exclusive: 0, is_transcript: 0, is_mpw_locked: 0,
    sentiment_type: '', sentiment_at: '', summary_bullets: '', themes: '', primary_company: '', primary_exchange: '',
    ...overrides,
  };
}

function insert(db, row) {
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO seekingalpha_articles (${cols.join(',')}) VALUES (${cols.map((c) => `@${c}`).join(',')})`).run(row);
}

/** A catalog of the old shape: the Seeking Alpha tables inside it. */
function legacyCatalog(rows, tags = []) {
  const db = openSeekingAlphaDb({ path: tmp('legacy.sqlite') });
  for (const row of rows) insert(db, row);
  for (const tag of tags) {
    db.prepare('INSERT INTO seekingalpha_article_tickers (sa_id, symbol, role, company, exchange, is_defunct) VALUES (?,?,?,?,?,?)')
      .run(tag.sa_id, tag.symbol, tag.role || '', tag.company || '', tag.exchange || '', 0);
  }
  return db;
}

test('the catalog schema no longer creates the Seeking Alpha tables', () => {
  assert.doesNotMatch(fs.readFileSync(SCHEMA_PATH, 'utf8'), /seekingalpha_/);
  const db = openCatalog({ path: tmp('state.sqlite') });
  assert.deepEqual(saTables(db), []);
  db.close();
});

test('the Seeking Alpha database opens with both tables and the enrichment columns', () => {
  const db = openSeekingAlphaDb({ path: tmp('catalog.sqlite') });
  assert.deepEqual(saTables(db), ['seekingalpha_article_tickers', 'seekingalpha_articles']);
  const cols = db.prepare('PRAGMA table_info(seekingalpha_articles)').all().map((r) => r.name);
  for (const col of ['sentiment_type', 'summary_bullets', 'primary_exchange']) assert.ok(cols.includes(col), col);
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  db.close();
});

test('the Seeking Alpha tools open their own database, never the catalog', () => {
  for (const name of SA_TOOLS) {
    const src = fs.readFileSync(path.join(ROOT, 'tools', `${name}.js`), 'utf8');
    assert.match(src, /openSeekingAlphaDb\(/, `${name} does not open the Seeking Alpha database`);
    assert.doesNotMatch(src, /openCatalog|schema\.sql/, `${name} still opens the catalog`);
  }
});

test('the migration copies every row and tag into an empty target, bodies left empty', () => {
  const from = legacyCatalog(
    [article({ sa_id: '1' }), article({ sa_id: '2', body_html: '<p>x</p>', body_text: 'x' })],
    [{ sa_id: '1', symbol: 'AAPL', role: 'primary' }],
  );
  const to = openSeekingAlphaDb({ path: tmp('catalog.sqlite') });
  const report = importSeekingAlpha(from, to);
  assert.equal(report.inserted, 2);
  assert.deepEqual(report.missing_after, []);
  assert.equal(report.tags_written, 1);
  const bodies = to.prepare("SELECT COUNT(*) AS n FROM seekingalpha_articles WHERE body_html <> '' OR body_text <> ''").get().n;
  assert.equal(bodies, 0);
});

test('an article both sides have: later metadata, longer body, enrichment filled, and a rerun changes nothing', () => {
  // The restore computer's case: git pull brought an OLDER target with a
  // LONGER body, and its own catalog holds the crawl's newer metadata.
  const to = openSeekingAlphaDb({ path: tmp('catalog.sqlite') });
  insert(to, article({
    title: 'old title', body_chars: 9000, summary_text: 'full', raw_path: 'p-long',
    fetched_at: '2026-12-01T00:00:00Z', themes: 'deep-value',
  }));
  const from = legacyCatalog([article({
    title: 'new title', body_chars: 500, summary_text: 'preview', raw_path: 'p-short',
    fetched_at: '2026-12-10T00:00:00Z', sentiment_type: 'bullish', themes: '',
  })]);

  const report = importSeekingAlpha(from, to);
  assert.equal(report.updated, 1);
  const row = to.prepare("SELECT * FROM seekingalpha_articles WHERE sa_id = '1'").get();
  assert.equal(row.title, 'new title');
  assert.equal(row.fetched_at, '2026-12-10T00:00:00Z');
  assert.equal(row.sentiment_type, 'bullish');
  assert.equal(row.body_chars, 9000);
  assert.equal(row.summary_text, 'full');
  assert.equal(row.raw_path, 'p-long');
  assert.equal(row.themes, 'deep-value');

  const again = importSeekingAlpha(from, to);
  assert.equal(again.updated, 0);
  assert.equal(again.unchanged, 1);
});

test('the shipped catalog holds no Seeking Alpha tables, and the index is its own file', (t) => {
  const catalog = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
  if (!fs.existsSync(catalog) || !fs.existsSync(SA_DB_PATH)) return t.skip('no catalog on this checkout');
  const db = new DatabaseSync(catalog, { readOnly: true });
  const left = saTables(db);
  db.close();
  assert.deepEqual(left, [], 'run: node tools/migrateSeekingAlphaCatalog.js --drop');
  const sa = new DatabaseSync(SA_DB_PATH, { readOnly: true });
  const n = sa.prepare('SELECT COUNT(*) AS n FROM seekingalpha_articles').get().n;
  sa.close();
  assert.ok(n > 0, 'the Seeking Alpha index is empty');
});

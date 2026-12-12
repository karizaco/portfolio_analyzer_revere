'use strict';

// tools/mergeCatalogs.js merges two copies of the tracked catalog written on
// two computers. Git keeps one parent's state.sqlite whole at every merge,
// which on 2026-12-09 dropped one side's rows three times in a row. The tool
// is the table-level merge git cannot do; these tests pin its ownership rules
// on two small synthetic catalogs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const TOOL = path.resolve(__dirname, '..', 'tools', 'mergeCatalogs.js');

const SA_DDL = `CREATE TABLE seekingalpha_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sa_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '', summary_text TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '', body_text TEXT NOT NULL DEFAULT '',
  body_chars INTEGER NOT NULL DEFAULT 0, raw_path TEXT NOT NULL DEFAULT '',
  UNIQUE(sa_id))`;

function makeDbs(dir) {
  const base = path.join(dir, 'base.sqlite');
  const other = path.join(dir, 'other.sqlite');
  const derived = path.join(dir, 'derived.sqlite');

  const b = new DatabaseSync(base);
  b.exec(SA_DDL);
  b.exec("CREATE TABLE x_crawl_windows (id INTEGER PRIMARY KEY AUTOINCREMENT, handle TEXT, window TEXT)");
  b.exec("CREATE TABLE source_calls (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT, ticker TEXT, UNIQUE(source_id, ticker))");
  b.exec("CREATE TABLE consensus_signals (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT)");
  const ins = b.prepare('INSERT INTO seekingalpha_articles (sa_id, title, body_html, body_text, body_chars, raw_path) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run('1', 'base title', '<p>a long full body from the base</p>', 'a long full body from the base', 30, 'raw/1.json'); // both; base longer
  ins.run('2', 'base title 2', '<p>teaser</p>', 'teaser', 6, 'raw/2.json'); // both; other longer
  ins.run('3', 'base only', '<p>only here</p>', 'only here', 9, 'raw/3.json'); // base only
  b.exec("INSERT INTO x_crawl_windows (handle, window) VALUES ('keith', '2026-01'), ('keith', '2026-02')");
  b.exec("INSERT INTO source_calls (source_id, ticker) VALUES ('t3live', 'NVDA'), ('x:keith', 'TSLA')");
  b.close();

  const o = new DatabaseSync(other);
  o.exec(SA_DDL);
  o.exec("ALTER TABLE seekingalpha_articles ADD COLUMN author_slug TEXT NOT NULL DEFAULT ''");
  o.exec('CREATE TABLE seekingalpha_article_tickers (sa_id TEXT NOT NULL, symbol TEXT NOT NULL, role TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (sa_id, symbol, role))');
  o.exec("CREATE TABLE x_crawl_windows (id INTEGER PRIMARY KEY AUTOINCREMENT, handle TEXT, window TEXT)");
  const oins = o.prepare("INSERT INTO seekingalpha_articles (sa_id, title, body_chars, raw_path, summary_text, author_slug) VALUES (?, ?, ?, ?, ?, ?)");
  oins.run('1', 'other title', 12, 'data/seekingalpha/articles/1.json', 'short', 'alice');
  oins.run('2', 'other title 2', 5000, 'data/seekingalpha/articles/2.json', 'full', 'bob');
  oins.run('4', 'other only', 800, 'data/seekingalpha/articles/4.json', 'four', 'carol');
  o.exec("INSERT INTO seekingalpha_article_tickers VALUES ('2', 'AAPL', 'primary')");
  o.exec("INSERT INTO x_crawl_windows (handle, window) VALUES ('keith', '2026-01')");
  o.close();

  const d = new DatabaseSync(derived);
  d.exec("CREATE TABLE source_calls (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT, ticker TEXT, UNIQUE(source_id, ticker))");
  d.exec("INSERT INTO source_calls (source_id, ticker) VALUES ('t3live', 'NVDA')");
  d.close();
  return { base, other, derived };
}

function run(dir, extra = []) {
  const { base, other, derived } = makeDbs(dir);
  const articles = path.join(dir, 'articles');
  fs.mkdirSync(articles);
  for (const id of ['2', '4']) fs.writeFileSync(path.join(articles, `${id}.json`), '{}');
  const out = path.join(dir, 'merged.sqlite');
  const derivedOut = path.join(dir, 'merged-derived.sqlite');
  const r = spawnSync(process.execPath, [TOOL, '--base', base, '--other', other, '--out', out,
    '--derived', derived, '--derived-out', derivedOut, '--articles-dir', articles, '--json', ...extra], { encoding: 'utf8' });
  const jsonStart = r.stdout.indexOf('{');
  return { r, out, derivedOut, articles, base, report: jsonStart >= 0 ? JSON.parse(r.stdout.slice(jsonStart)) : null };
}

test('Seeking Alpha is the union by sa_id, metadata from the other copy, the longer body wins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mergecat-'));
  const { r, out, articles } = run(dir, ['--write-articles']);
  assert.equal(r.status, 0, r.stderr);
  const db = new DatabaseSync(out, { readOnly: true });
  const rows = Object.fromEntries(db.prepare('SELECT * FROM seekingalpha_articles').all().map((x) => [x.sa_id, x]));
  assert.deepEqual(Object.keys(rows).sort(), ['1', '2', '3', '4']);

  // 1: base text is longer -> base body, written to JSON; other's metadata.
  assert.equal(rows['1'].title, 'other title');
  assert.equal(rows['1'].author_slug, 'alice');
  assert.equal(rows['1'].body_chars, 30);
  assert.equal(rows['1'].raw_path, 'data/seekingalpha/articles/1.json');
  const j1 = JSON.parse(fs.readFileSync(path.join(articles, '1.json'), 'utf8'));
  assert.equal(j1.body_text, 'a long full body from the base');
  assert.equal(j1.body_chars, 30);

  // 2: the other copy is longer -> its index row, no JSON written from base.
  assert.equal(rows['2'].body_chars, 5000);
  assert.equal(rows['2'].summary_text, 'full');
  assert.equal(fs.readFileSync(path.join(articles, '2.json'), 'utf8'), '{}');

  // 3: base only -> kept, text moved out of the catalog.
  assert.equal(rows['3'].body_chars, 9);
  assert.ok(fs.existsSync(path.join(articles, '3.json')));

  // No article text is left in the catalog.
  for (const row of Object.values(rows)) {
    assert.equal(row.body_html, '');
    assert.equal(row.body_text, '');
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM seekingalpha_article_tickers').get().n, 1);
  db.close();
});

test('every other table belongs to the base, and a derived shadow is moved, not lost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mergecat-'));
  const { r, out, derivedOut, report } = run(dir);
  assert.equal(r.status, 0, r.stderr);
  const db = new DatabaseSync(out, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM x_crawl_windows').get().n, 2, 'base rows kept');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((x) => x.name);
  assert.ok(!tables.includes('source_calls'), 'the populated shadow is dropped from the catalog');
  assert.ok(!tables.includes('consensus_signals'), 'the empty shadow is dropped');
  db.close();

  const d = new DatabaseSync(derivedOut, { readOnly: true });
  const calls = d.prepare('SELECT source_id, ticker FROM source_calls ORDER BY source_id').all().map((x) => `${x.source_id}:${x.ticker}`);
  assert.deepEqual(calls, ['t3live:NVDA', 'x:keith:TSLA'], 'the shadow row derived lacked was copied');
  d.close();
  assert.deepEqual(report.derived_shadows.find((s) => s.table === 'source_calls'), { table: 'source_calls', catalog_rows: 2, copied_to_derived: 1 });
  assert.equal(report.articles_written, 0, 'nothing written without --write-articles');
});

test('rows only the other copy has outside Seeking Alpha stop the merge unless allowed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mergecat-'));
  const { base, other } = makeDbs(dir);
  const o = new DatabaseSync(other);
  o.exec("INSERT INTO x_crawl_windows (handle, window) VALUES ('keith', '2026-03')");
  o.close();
  const out = path.join(dir, 'merged.sqlite');
  const r = spawnSync(process.execPath, [TOOL, '--base', base, '--other', other, '--out', out, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 3);
  const report = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  assert.deepEqual(report.unmerged, [{ table: 'x_crawl_windows', other_only_rows: 1 }]);
});

test('the inputs are never written, and an existing output is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mergecat-'));
  const { base, other, derived } = makeDbs(dir);
  const before = [base, other, derived].map((f) => fs.readFileSync(f));
  const out = path.join(dir, 'merged.sqlite');
  const args = [TOOL, '--base', base, '--other', other, '--out', out,
    '--derived', derived, '--derived-out', path.join(dir, 'merged-derived.sqlite'),
    '--articles-dir', path.join(dir, 'articles'), '--write-articles'];
  const first = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual([base, other, derived].map((f) => fs.readFileSync(f)), before);

  const again = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(again.status, 2);
  assert.match(again.stderr, /refusing to overwrite/);
});

test('a base without the Seeking Alpha tables (the new layout) does not get them back', () => {
  // Since 2026-12-12 the index is data/seekingalpha/catalog.sqlite. An
  // old-style catalog from the other computer must not put the tables back
  // into the catalog: its rows are reported, with the command that moves them.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mergecat-'));
  const { base, other } = makeDbs(dir);
  const b = new DatabaseSync(base);
  b.exec('DROP TABLE seekingalpha_articles');
  b.close();
  const out = path.join(dir, 'merged.sqlite');
  const r = spawnSync(process.execPath, [TOOL, '--base', base, '--other', other, '--out', out, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 3, r.stderr);
  const report = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  const sa = report.unmerged.find((u) => u.table === 'seekingalpha_articles');
  assert.equal(sa.other_only_rows, 3);
  assert.match(sa.note, /migrateSeekingAlphaCatalog\.js --from /);
  const merged = new DatabaseSync(out, { readOnly: true });
  const tables = merged.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'seekingalpha%'").all();
  merged.close();
  assert.deepEqual(tables, []);
});

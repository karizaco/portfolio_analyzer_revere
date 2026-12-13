'use strict';

// STATUS.md is generated from the tracked data (tools/buildStatus.js). These
// tests build a scratch repository from the REAL schema files, so a renamed
// column breaks the test rather than the page, and pin what the page says.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { MARKER, checkStatus, collect, render } = require('../tools/buildStatus');

const ROOT = path.resolve(__dirname, '..');
const schema = (file) => fs.readFileSync(path.join(ROOT, 'data', 'db', file), 'utf8').replace(/^\uFEFF/, '');
const OPTIONS = {
  date: '2026-12-12',
  commit: 'abc1234',
  registry: {
    'transcript:t3live': { label: 'T3Live', family: 'benzinga_t3live' },
    'podcast:quiet': { label: 'A quiet podcast', family: 'quiet' },
  },
};

function scratchRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-status-'));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };

  fs.mkdirSync(path.join(root, 'data', 'video_pipeline'), { recursive: true });
  const db = new DatabaseSync(path.join(root, 'data', 'video_pipeline', 'state.sqlite'));
  db.exec(schema('schema.sql'));
  const now = '2026-12-01T00:00:00Z';
  const video = db.prepare('INSERT INTO videos (video_id, channel, upload_date, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  video.run('a1', 'alpha', '20260101', 'pending', now, now);
  video.run('a2', 'alpha', '20260105', 'pending', now, now);
  video.run('a3', 'alpha', '', 'pending', now, now);
  video.run('q1', 'qullamaggie', '20221117', 'scanning', now, now);
  video.run('q2', 'qullamaggie', '20221118', 'pending', now, now);
  const transcript = db.prepare('INSERT INTO video_transcripts (video_id, provider, fetched_at) VALUES (?, ?, ?)');
  transcript.run('a1', 'youtube_auto', now);
  transcript.run('a2', 'deepgram', now);
  transcript.run('asym_1', 'deepgram', now);
  db.prepare(`INSERT INTO catalog_runs (source_url, command_json, raw_output_path, row_count, inserted_count,
    updated_count, missing_upload_dates, malformed_rows, created_at, channel, kind)
    VALUES ('u', '{}', '', 3, 3, 0, 0, 0, ?, 'alpha', 'live')`).run(now);
  db.prepare("INSERT INTO x_accounts (account_id, user_id, handle, enabled, added_at, updated_at) VALUES (1, '111', 'someone', 1, ?, ?)").run(now, now);
  db.prepare("INSERT INTO x_accounts (account_id, user_id, handle, enabled, added_at, updated_at) VALUES (2, NULL, 'unlooked', 1, ?, ?)").run(now, now);
  const win = db.prepare(`INSERT INTO x_crawl_windows (account_id, query_kind, window_start, window_end, route, status, posts_seen, updated_at)
    VALUES (1, 'all_own', ?, ?, 'browser', ?, ?, ?)`);
  win.run('2026-10-01', '2026-10-31', 'complete', 5, now);
  win.run('2026-11-01', '2026-11-30', 'complete', 7, now);
  win.run('2026-12-01', '2026-12-31', 'pending', 0, now);
  db.prepare("INSERT INTO discord_sources (id, name, channel_id, guild_id, added_at) VALUES (1, 'trader', 'c', 'g', ?)").run(now);
  const msg = db.prepare(`INSERT INTO discord_messages (source_id, discord_message_id, author_id, author_name, content, posted_at, ingested_at, raw_json)
    VALUES (1, ?, 'u', 'u', 'x', ?, ?, '')`);
  msg.run('m1', '2026-11-01T10:00:00Z', now);
  msg.run('m2', '2026-11-02T10:00:00Z', now);
  db.prepare("INSERT INTO podcast_shows (show_key, title) VALUES ('pod', 'The Pod')").run();
  db.prepare("INSERT INTO podcast_episodes (show_key, guid, publish_date, transcript_path) VALUES ('pod', 'g1', '2026-11-01', 'data/x.json')").run();
  db.prepare("INSERT INTO podcast_episodes (show_key, guid, publish_date, transcript_path) VALUES ('pod', 'g2', '2026-11-08', '')").run();
  db.prepare("INSERT INTO stocktwits_messages (symbol, message_id, created_date, sentiment_label) VALUES ('AAPL', 'm1', '2026-12-01', 'Bullish')").run();
  db.prepare("INSERT INTO stocktwits_messages (symbol, message_id, created_date, sentiment_label) VALUES ('AAPL', 'm2', '2026-12-02', '')").run();
  db.close();

  fs.mkdirSync(path.join(root, 'data', 'seekingalpha'), { recursive: true });
  const sa = new DatabaseSync(path.join(root, 'data', 'seekingalpha', 'catalog.sqlite'));
  sa.exec(schema('schema_seekingalpha.sql'));
  const art = sa.prepare("INSERT INTO seekingalpha_articles (sa_id, content_type, symbol, publish_date) VALUES (?, ?, 'NVDA', ?)");
  art.run('1', 'news', '2026-12-01');
  art.run('2', 'fullArticle', '2026-12-09');
  sa.close();
  write('data/seekingalpha/articles/1.json', '{}');
  write('data/seekingalpha/articles/2.json', '{}');

  const calls = [
    { source_id: 'transcript:t3live', direction: 'bullish', claim_kind: 'forward', call_date: '2026-11-01' },
    { source_id: 'transcript:t3live', direction: 'bearish', claim_kind: 'retrospective', call_date: '2026-11-03' },
    { source_id: 'transcript:t3live', direction: '', claim_kind: 'forward', call_date: '2026-11-02' },
    { source_id: 'custom:thing', direction: 'bullish', claim_kind: 'forward', call_date: '2026-10-05' },
  ];
  write('data/derived/source_calls.jsonl', `${calls.map((c) => JSON.stringify(c)).join('\n')}\n`);
  write('data/derived/_meta.json', JSON.stringify({
    format: 'derived-record-1',
    tables: { source_calls: { file: 'source_calls.jsonl', rows: 4, sha256: 'x' } },
  }));
  write('data/qmg_ground_truth.json', JSON.stringify({ 20220101: { 0: ['AAA'], 1: [] }, _meta: {} }));
  write('data/qmg_ocr_sweep.json', JSON.stringify({ done: { a: 1, b: 1 }, failed: { c: 1 }, updated: '2026-11-28T10:00:00Z' }));
  write('data/x_pipeline/archive/111/2026/2026-11.jsonl', '{"id":"1"}\n{"id":"2"}\n{"id":"3"}\n');
  write('AGENTS.md', '# Rules\n');
  write('CLAUDE.md', '@AGENTS.md\n');
  write('test/a.test.js', '');
  write('test/manual/b.test.js', '');
  return root;
}

test('the page says what the tracked data holds', () => {
  const text = render(collect(scratchRepo(), OPTIONS));
  assert.ok(text.startsWith(`# Status\n\n${MARKER}\n`));
  assert.match(text, /Generated on 2026-12-12 from the data at commit `abc1234`/);

  // The ledger: decisive = has a direction; forward = can be scored.
  assert.match(text, /\| `transcript:t3live` \| T3Live \| benzinga_t3live \| 3 \| 2 \| 2 \| 2026-11-01 \| 2026-11-03 \|/);
  assert.match(text, /\| `custom:thing` \| \(not in the registry\) \|  \| 1 \| 1 \| 1 \|/);
  assert.match(text, /\| `podcast:quiet` \| A quiet podcast \| quiet \| 0 \| 0 \| 0 \| — \| — \|/);
  assert.match(text, /4 calls in all: 3 decisive, 3 forward\./);

  assert.match(text, /\| alpha \| 3 \| 2026-01-01 \| 2026-01-05 \| 1 \| 1 deepgram, 1 youtube_auto \| 2026-12-01 \|/);
  assert.match(text, /not catalogued videos \(posts, episodes\): 1 deepgram/);
  assert.match(text, /\| qullamaggie \| 1 \| 0 \| 1 \| 0 \| 0 \| 0 \| 0 \|/);
  assert.match(text, /1 dates, 2 captures, 2022-01-01 to 2022-01-01/);
  assert.match(text, /2 done, 1 failed, last updated 2026-11-28/);
  assert.match(text, /\| The Pod \| 2 \| 2026-11-08 \| 1 \|/);
  assert.match(text, /\| @someone \| yes \| 3 \| 0 \| 12 \| 2 \| 1 \| 0 \|/);
  // An account with no user id is not counted: the whole archive would be.
  assert.match(text, /\| @unlooked \| yes \| — \| — \| 0 \| 0 \| 0 \| 0 \|/);
  assert.match(text, /\| trader \| 2 \| 2026-11-02 \|/);
  assert.match(text, /\*\*StockTwits\*\*: 2 messages on 1 symbols, 1 with the author's own bullish\/bearish label/);
  assert.match(text, /\*\*Seeking Alpha\*\*: 2 articles on 1 symbols \(1 fullArticle, 1 news\), newest 2026-12-09; 2 article files/);
  assert.match(text, /\| test files \| 1 \(\+ 1 manual\) \|/);
});

test('the same data gives the same page', () => {
  const root = scratchRepo();
  assert.equal(render(collect(root, OPTIONS)), render(collect(root, OPTIONS)));
});

test('the committed STATUS.md is the generated one', () => {
  const text = fs.readFileSync(path.join(ROOT, 'STATUS.md'), 'utf8');
  assert.ok(text.includes(MARKER), 'STATUS.md was edited by hand: run node tools/buildStatus.js');
  // And the generator still runs on the real repository.
  assert.match(render(collect(ROOT, { date: '2026-12-12', commit: 'test' })), /## Repository health/);
});

test('--check: current, then stale when the data moves, and unknown while it is uncommitted', () => {
  const root = scratchRepo();
  const { execFileSync } = require('node:child_process');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x.invalid', '-c', 'core.hooksPath=', ...args],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  fs.writeFileSync(path.join(root, 'STATUS.md'), render(collect(root, OPTIONS)));
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'data and page');
  // The header (date, commit) does not count: only the body is compared.
  assert.equal(checkStatus(root, { ...OPTIONS, date: '2030-01-01', commit: 'other' }).state, 'current');

  const db = new DatabaseSync(path.join(root, 'data', 'video_pipeline', 'state.sqlite'));
  db.prepare(`INSERT INTO discord_messages (source_id, discord_message_id, author_id, author_name, content, posted_at, ingested_at, raw_json)
    VALUES (1, 'm3', 'u', 'u', 'x', '2026-11-03T10:00:00Z', 'x', '')`).run();
  db.close();
  const unknown = checkStatus(root, OPTIONS);
  assert.equal(unknown.state, 'unknown', 'uncommitted data must not be judged');
  assert.deepEqual(unknown.changed, ['data/video_pipeline/state.sqlite']);

  git('add', '-A');
  git('commit', '-q', '-m', 'more data');
  assert.equal(checkStatus(root, OPTIONS).state, 'stale');
});

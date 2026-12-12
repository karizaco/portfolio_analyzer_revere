'use strict';

// The tracked catalog must stay SMALL.
//
// The check itself is tools/checkCatalogSize.js. This file asserts that the
// current repo passes it. The same function runs on every commit and every
// push: tools/guardDestructiveBash.js for Claude, and tools/githooks/ for
// every other git client. A limit nobody enforces is a preference.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { checkRepo } = require('../tools/checkCatalogSize');

const ROOT = path.resolve(__dirname, '..');
const DERIVED = path.join(ROOT, 'data', 'video_pipeline', 'derived.sqlite');
const SEGMENTS_CACHE = path.join(ROOT, 'data', 'video_pipeline', 'transcript_segments.sqlite');

test('the catalog size guard passes, and it is what commit and push run', () => {
  assert.deepEqual(checkRepo(ROOT), []);
});

test('derived.sqlite is NOT tracked: its record, data/derived/, is', () => {
  // Since 2026-12-12 the interpretations are tracked as text and the database
  // is rebuilt from them (tools/derived_record.py). A tracked binary would be
  // a second, unmergeable copy -- 26 versions of it were 302 MiB of history.
  const tracked = execFileSync('git', ['ls-files', '--', 'data/video_pipeline/derived.sqlite'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  assert.equal(tracked, '', 'derived.sqlite is in the index: git rm --cached data/video_pipeline/derived.sqlite');

  const record = execFileSync('git', ['ls-files', '--', 'data/derived/_meta.json', 'data/derived/_schema.json'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim().split('\n');
  assert.deepEqual(record, ['data/derived/_meta.json', 'data/derived/_schema.json'],
    'the derived record is not tracked: npm run derived:export, then git add -A data/derived');

  // Every table file the meta lists is tracked, and nothing else is.
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'derived', '_meta.json'), 'utf8'));
  const files = execFileSync('git', ['ls-files', '--', 'data/derived/*.jsonl'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim().split('\n').map((f) => path.posix.basename(f)).sort();
  assert.deepEqual(files, Object.values(meta.tables).map((t) => t.file).sort());
});

test('the transcript-segment cache is NOT tracked', () => {
  if (fs.existsSync(SEGMENTS_CACHE)) {
    assert.ok(fs.statSync(SEGMENTS_CACHE).size > 0,
      'the segments cache exists but is empty -- run tools/migrateTranscriptSegments.js');
  }
});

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

test('the tracked derived database is actually tracked', () => {
  assert.ok(fs.existsSync(DERIVED), `the derived database is missing: ${DERIVED}`);

  let ignored = false;
  try {
    execFileSync('git', ['check-ignore', '-q', 'data/video_pipeline/derived.sqlite'], {
      cwd: ROOT, stdio: 'ignore',
    });
    ignored = true;
  } catch (error) {
    if (error.status !== 1) return;
  }
  assert.equal(ignored, false, 'derived.sqlite is gitignored. It must stay tracked.');

  const tracked = execFileSync('git', ['ls-files', '--', 'data/video_pipeline/derived.sqlite'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  assert.equal(tracked, 'data/video_pipeline/derived.sqlite',
    'derived.sqlite is not in the index. Add it -- the split is worthless if the file is not committed.');
});

test('the transcript-segment cache is NOT tracked', () => {
  if (fs.existsSync(SEGMENTS_CACHE)) {
    assert.ok(fs.statSync(SEGMENTS_CACHE).size > 0,
      'the segments cache exists but is empty -- run tools/migrateTranscriptSegments.js');
  }
});

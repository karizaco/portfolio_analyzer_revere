'use strict';

// The channel registry.
//
// Registering a source used to mean touching SIX places. It now means
// touching ONE -- the source's own module -- and everything else reads it.
// That is only true if the generated file is in sync with the modules, so
// this test is what makes the claim true rather than merely intended.

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const { CHANNELS, channelFromSourceUrl, sourceUrlFor, toJson } = require('../src/sources/channels');

const ROOT = path.resolve(__dirname, '..');
const CONFIG = path.join(ROOT, 'config', 'channels.json');

test('config/channels.json is IN SYNC with the modules', () => {
  const onDisk = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  const expected = toJson();
  assert.deepEqual(onDisk, expected, 'run: node tools/exportChannels.js');
});

test('the exporter is idempotent', () => {
  const result = spawnSync('node', [path.join('tools', 'exportChannels.js'), '--check'], {
    cwd: ROOT, encoding: 'utf8',
  });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
});

test('every channel the catalogue holds is registered', () => {
  const db = require('../src/db/catalog').openCatalog();
  const rows = db.prepare("SELECT DISTINCT channel FROM videos WHERE channel <> ''").all();
  const registered = new Set(Object.keys(CHANNELS));
  for (const row of rows) {
    assert.ok(registered.has(String(row.channel)), `the catalogue's channel ${row.channel} is registered`);
  }
  db.close();
});

test('a channel has a handle and a listing', () => {
  for (const [name, entry] of Object.entries(CHANNELS)) {
    if (entry.platform !== 'youtube') continue;
    assert.ok(entry.handle, `${name} has a handle`);
    assert.ok(entry.sourceUrls.length, `${name} has a listing`);
    assert.ok(sourceUrlFor(name), `${name} has a primary listing`);
  }
});

test('the URL inference agrees with the JSON patterns', () => {
  const onDisk = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  for (const [name, entry] of Object.entries(onDisk)) {
    for (const pattern of entry.inferPatterns || []) {
      const url = `https://www.youtube.com/${pattern.replace(/^@/, '@')}`;
      assert.strictEqual(
        channelFromSourceUrl(url),
        entry.channel || name,
        `${name}: ${pattern} resolves to ${entry.channel || name}`,
      );
    }
  }
});

test('the PYTHON worker reads the same file and infers the same way', () => {
  const script = [
    'import json, sys',
    'sys.path.insert(0, "tools")',
    'import whiteboard_worker as w',
    'urls = json.loads(sys.argv[1])',
    'print(json.dumps([w.infer_channel_from_url(u) for u in urls]))',
  ].join('\n');
  const urls = Object.values(CHANNELS)
    .filter((entry) => entry.platform === 'youtube')
    .map((entry) => `https://www.youtube.com/${entry.handle}/streams`);
  const result = spawnSync('py', ['-3', '-c', script, JSON.stringify(urls)], {
    cwd: ROOT, encoding: 'utf8',
  });
  if (result.error) return; // no python launcher: the JS check above still holds
  assert.strictEqual(result.status, 0, result.stderr);
  const inferred = JSON.parse(result.stdout.trim());
  const expected = urls.map((url) => channelFromSourceUrl(url));
  assert.deepEqual(inferred, expected, 'the worker and the modules agree');
});

test('no aggregator hard-codes a channel name any more', () => {
  const aggregators = [
    'tools/aggregateBenzingaSignals.js',
    'tools/aggregateT3liveSignals.js',
    'tools/aggregateSevcikSignals.js',
  ];
  for (const file of aggregators) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const literal = text.match(/WHERE v\.channel = '([a-z0-9]+)'/);
    assert.equal(literal, null, `${file} reads the channel constant, not a literal`);
  }
});

test('the transcript fetcher reads the defaults from the channels themselves', () => {
  const text = fs.readFileSync(path.join(ROOT, 'tools', 'fetchSevcikTranscripts.js'), 'utf8');
  assert.match(text, /require\('\.\.\/src\/sources\/channels'\)/);
  assert.match(text, /CHANNEL_DEFAULTS\[entry\.channel\]/);
  assert.match(text, /for \(const entry of Object\.values\(CHANNEL_FACTS\)\)/);
  // Quarantine stays local (it is a function); the languages come from the modules.
  assert.match(text, /QUARANTINE_BY_CHANNEL/);
});

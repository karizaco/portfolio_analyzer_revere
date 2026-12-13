'use strict';

// Catalog migration 12: `video_transcripts.provider` accepts every
// speech-to-text provider, and every existing row and id survives the
// rebuild. Run on a SCRATCH catalog built here, never the tracked one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { DatabaseSync } = require('node:sqlite');

const { TRANSCRIPT_PROVIDERS } = require('../src/transcript/stt');
const { assertCatalogAcceptsProviders, catalogAcceptsProvider } = require('../src/transcript/stt/catalogProviders');

const ROOT = path.resolve(__dirname, '..');
const SCHEMA_PATH = path.join(ROOT, 'data', 'db', 'schema.sql');

/** A python launcher, mirroring tools/runWhiteboardWorker.js. */
function pythonLauncher() {
  const candidates = process.platform === 'win32'
    ? [{ cmd: 'py', args: ['-3'] }, { cmd: 'python', args: [] }, { cmd: 'python3', args: [] }]
    : [{ cmd: 'python3', args: [] }, { cmd: 'python', args: [] }];
  for (const c of candidates) {
    const r = spawnSync(c.cmd, [...c.args, '--version'], { encoding: 'utf8', shell: false });
    if (!r.error && r.status === 0) return c;
  }
  return null;
}
const PY = pythonLauncher();

const OLD_TABLE = `
CREATE TABLE video_transcripts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider IN ('youtube_auto', 'deepgram', 'manual')),
    language TEXT NOT NULL DEFAULT '',
    transcript_path TEXT NOT NULL DEFAULT '',
    segment_count INTEGER NOT NULL DEFAULT 0,
    quality_score REAL,
    checksum TEXT NOT NULL DEFAULT '',
    fetched_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(video_id)
);
CREATE INDEX idx_video_transcripts_provider ON video_transcripts(provider);
`;

/** A scratch catalog at version 11 whose transcript table has the OLD constraint. */
function oldCatalog() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stt-migration-'));
  const file = path.join(dir, 'state.sqlite');
  const db = new DatabaseSync(file);
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  db.exec('DROP TABLE video_transcripts;');
  db.exec(OLD_TABLE);
  for (let v = 1; v <= 11; v += 1) db.prepare('INSERT OR IGNORE INTO schema_version (version) VALUES (?)').run(v);
  const insert = db.prepare('INSERT INTO video_transcripts (id, video_id, provider, language, segment_count, quality_score, checksum, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insert.run(7, 'vidA', 'deepgram', 'cs', 881, 0.91, 'c1', '2026-11-04T00:00:00Z');
  insert.run(12, 'vidB', 'youtube_auto', 'en', 40, null, 'c2', '2026-11-05T00:00:00Z');
  db.close();
  return { dir, file };
}

test('the JS guard reads the constraint: an old catalog refuses a new provider before any audio is paid for', () => {
  const { dir, file } = oldCatalog();
  try {
    const db = new DatabaseSync(file);
    assert.equal(catalogAcceptsProvider(db, 'deepgram'), true);
    assert.equal(catalogAcceptsProvider(db, 'speechmatics'), false);
    assert.throws(() => assertCatalogAcceptsProviders(db, ['deepgram', 'gladia']), /gladia yet.*migration 12.*runWhiteboardWorker\.js init/s);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a fresh catalog (schema.sql) accepts every transcript provider', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  for (const provider of TRANSCRIPT_PROVIDERS) assert.equal(catalogAcceptsProvider(db, provider), true, provider);
  db.close();
});

test('migration 12 widens the constraint and keeps every row and id', { skip: PY ? false : 'no python launcher available' }, () => {
  const { dir, file } = oldCatalog();
  try {
    const snippet = path.join(dir, 'migrate.py');
    fs.writeFileSync(snippet, [
      'import sys',
      'from pathlib import Path',
      `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})`,
      'import whiteboard_worker as ww',
      'with ww.connect_database(Path(sys.argv[1])) as connection:',
      '    ww.initialize_schema(connection)',
      '    ww.initialize_schema(connection)  # a second run changes nothing',
      'print("ok")',
      '',
    ].join('\n'), 'utf8');
    const run = spawnSync(PY.cmd, [...PY.args, snippet, file], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);

    const db = new DatabaseSync(file);
    assert.equal(db.prepare('SELECT MAX(version) AS v FROM schema_version').get().v >= 12, true);
    const rows = db.prepare('SELECT id, video_id, provider, language, segment_count, quality_score, checksum FROM video_transcripts ORDER BY id').all()
      .map((row) => ({ ...row }));
    assert.deepEqual(rows, [
      { id: 7, video_id: 'vidA', provider: 'deepgram', language: 'cs', segment_count: 881, quality_score: 0.91, checksum: 'c1' },
      { id: 12, video_id: 'vidB', provider: 'youtube_auto', language: 'en', segment_count: 40, quality_score: null, checksum: 'c2' },
    ]);
    for (const provider of TRANSCRIPT_PROVIDERS) assert.equal(catalogAcceptsProvider(db, provider), true, provider);
    db.prepare("INSERT INTO video_transcripts (video_id, provider, fetched_at) VALUES ('vidC', 'speechmatics', 'now')").run();
    assert.throws(() => db.prepare("INSERT INTO video_transcripts (video_id, provider, fetched_at) VALUES ('vidD', 'whisperx', 'now')").run(), /CHECK/);
    // The new row continues the ids; the index is back.
    assert.equal(db.prepare("SELECT id FROM video_transcripts WHERE video_id = 'vidC'").get().id, 13);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_video_transcripts_provider'").get());
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

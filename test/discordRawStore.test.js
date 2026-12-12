'use strict';

// The Discord payloads (raw_json) live in data/discord_pipeline/raw, not in
// the catalog. tools/discord_pipeline/raw_store.py writes them; the readers
// go through src/discord/rawStore.js. These tests run the REAL Python writer
// against a scratch catalog and read the result back through the JS reader.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { createRawLookup } = require('../src/discord/rawStore');

const ROOT = path.resolve(__dirname, '..');
const PY = process.platform === 'win32' ? ['py', ['-3']] : ['python3', []];

function python(script, args) {
  const result = spawnSync(PY[0], [...PY[1], '-c', script, ...args], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, `python failed:\n${result.stderr}`);
  return result.stdout;
}

const SETUP = `
import sqlite3, sys, json
from data.discord_pipeline import bootstrap_schema, register_source
conn = sqlite3.connect(sys.argv[1])
bootstrap_schema(conn)
sid = register_source(conn, "drendel", "111", "222", "text")
rows = [
  ("1300000000000000002", "2025-08-02T10:00:00+00:00", {"id": "1300000000000000002", "content": "b", "attachments": [{"filename": "x.png"}]}),
  ("999000000000000001", "2025-08-01T09:00:00+00:00", {"id": "999000000000000001", "content": "a", "big": 12345678901234567890}),
  ("1400000000000000003", "2025-09-15T09:00:00+00:00", {"id": "1400000000000000003", "content": "c \\u017elut\\u00fd"}),
]
for mid, at, raw in rows:
    conn.execute("INSERT INTO discord_messages (source_id, discord_message_id, author_id, author_name, content, posted_at, ingested_at, has_tickers, ticker_list, raw_json) VALUES (?,?,?,?,?,?,?,0,'',?)",
                 (sid, mid, "1", "u", raw["content"], at, at, json.dumps(raw)))
conn.execute("INSERT INTO discord_messages (source_id, discord_message_id, author_id, author_name, content, posted_at, ingested_at, has_tickers, ticker_list, raw_json) VALUES (?,?,?,?,?,?,?,0,'',?)",
             (sid, "1500000000000000004", "1", "u", "d", "2025-09-16T09:00:00+00:00", "x", "{not json"))
conn.commit()
`;

const OFFLOAD = `
import sqlite3, sys, json
from tools.discord_pipeline.raw_store import offload_raw_json
conn = sqlite3.connect(sys.argv[1])
print(json.dumps(offload_raw_json(conn, raw_dir=sys.argv[2])))
`;

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-raw-'));
  const db = path.join(dir, 'state.sqlite');
  const raw = path.join(dir, 'raw');
  python(SETUP, [db]);
  return { dir, db, raw };
}

test('the offload moves raw_json into month files, sorted, and blanks the catalog', () => {
  const { db, raw } = scratch();
  const report = JSON.parse(python(OFFLOAD, [db, raw]));
  assert.equal(report.rows, 4);
  assert.equal(report.offloaded, 3);
  assert.deepEqual(report.unparsable, ['1500000000000000004']);
  assert.deepEqual(report.mismatched, []);

  const august = fs.readFileSync(path.join(raw, 'drendel', '2025-08.jsonl'), 'utf8').trim().split('\n');
  assert.equal(august.length, 2);
  // Sorted by posted_at, not by the order the rows were inserted.
  assert.equal(JSON.parse(august[0]).id, '999000000000000001');
  assert.ok(fs.existsSync(path.join(raw, 'drendel', '2025-09.jsonl')));

  const catalog = new DatabaseSync(db);
  const left = catalog.prepare("SELECT discord_message_id FROM discord_messages WHERE raw_json <> ''").all();
  // The unparsable payload is not thrown away: it stays where it was.
  assert.deepEqual(left.map((r) => r.discord_message_id), ['1500000000000000004']);
  catalog.close();
});

test('a second offload changes nothing, and the files stay byte-identical', () => {
  const { db, raw } = scratch();
  python(OFFLOAD, [db, raw]);
  const before = fs.readFileSync(path.join(raw, 'drendel', '2025-08.jsonl'));
  const report = JSON.parse(python(OFFLOAD, [db, raw]));
  assert.equal(report.offloaded, 0);
  assert.ok(before.equals(fs.readFileSync(path.join(raw, 'drendel', '2025-08.jsonl'))));
});

test('a refreshed payload in the catalog replaces the file entry', () => {
  const { db, raw } = scratch();
  python(OFFLOAD, [db, raw]);
  const catalog = new DatabaseSync(db);
  catalog.prepare("UPDATE discord_messages SET raw_json = ? WHERE discord_message_id = '1300000000000000002'")
    .run(JSON.stringify({ id: '1300000000000000002', content: 'b', attachments: [{ filename: 'y.png' }] }));
  catalog.close();
  python(OFFLOAD, [db, raw]);
  const lines = fs.readFileSync(path.join(raw, 'drendel', '2025-08.jsonl'), 'utf8').trim().split('\n');
  const entry = lines.map((l) => JSON.parse(l)).find((e) => e.id === '1300000000000000002');
  assert.equal(entry.raw.attachments[0].filename, 'y.png');
});

test('the JS reader returns the payload, and a non-empty catalog raw_json wins', () => {
  const { db, raw } = scratch();
  python(OFFLOAD, [db, raw]);
  const catalog = new DatabaseSync(db);
  const lookup = createRawLookup(catalog, { rawDir: raw });
  const rows = catalog.prepare('SELECT source_id, discord_message_id, raw_json FROM discord_messages ORDER BY posted_at').all();
  const payloads = rows.map((row) => lookup.jsonOf(row));
  assert.equal(JSON.parse(payloads[0]).content, 'a');
  assert.equal(JSON.parse(payloads[1]).attachments[0].filename, 'x.png');
  assert.equal(JSON.parse(payloads[2]).content, 'c žlutý');
  // Still in the catalog (unparsable): the catalog's own string is returned.
  assert.equal(payloads[3], '{not json');
  assert.equal(lookup.jsonOf({ source_id: rows[0].source_id, discord_message_id: '42' }), '');
  catalog.close();
});

test('the shipped catalog carries no Discord payloads', (t) => {
  // Every writer offloads after it commits; a non-empty raw_json here is a
  // writer that did not, and the catalog budget is what it costs.
  const file = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
  if (!fs.existsSync(file)) return t.skip('no catalog on this checkout');
  const catalog = new DatabaseSync(file, { readOnly: true });
  const { n } = catalog.prepare("SELECT COUNT(*) AS n FROM discord_messages WHERE coalesce(raw_json, '') <> ''").get();
  catalog.close();
  assert.equal(n, 0, `${n} Discord payloads are in the catalog: run py -3 -m tools.discord_pipeline.raw_store`);
});

'use strict';

// derived.sqlite is rebuilt from text: data/derived/ is the record
// (tools/derived_record.py). These tests run the REAL tool against scratch
// databases and pin the two things that matter: the round trip is EXACT, and
// the tool refuses the writes that would lose data.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TOOL = path.join(ROOT, 'tools', 'derived_record.py');
const PY = process.platform === 'win32' ? ['py', ['-3']] : ['python3', []];

function py(args, opts = {}) {
  return spawnSync(PY[0], [...PY[1], ...args], { cwd: ROOT, encoding: 'utf8', ...opts });
}

function tool(dir, command, extra = [], name = 'derived') {
  const args = [TOOL, command,
    '--db', path.join(dir, `${name}.sqlite`),
    '--record', path.join(dir, 'record'),
    '--sync', path.join(dir, `${name}.sync.json`), ...extra];
  const r = py(args);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { json = null; }
  return { status: r.status, json, stderr: r.stderr, stdout: r.stdout };
}

// Values JSON and a careless serializer would get wrong, a gap in an
// AUTOINCREMENT counter, a composite key, duplicate rows with no key, a view,
// and a trigger that must NOT fire while the rows are put back.
const FIXTURE = String.raw`
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.executescript('''
CREATE TABLE trade_signals (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT NOT NULL,
  price REAL, size INTEGER, note TEXT, raw BLOB, loose);
CREATE TABLE pairs (a TEXT NOT NULL, b INTEGER NOT NULL, v REAL, PRIMARY KEY (a, b));
CREATE TABLE bag (x TEXT, y INTEGER);
CREATE TABLE audit (n INTEGER);
CREATE INDEX idx_ts_ticker ON trade_signals(ticker);
CREATE VIEW v_ts AS SELECT ticker, price FROM trade_signals;
CREATE TRIGGER t_ts AFTER INSERT ON trade_signals BEGIN INSERT INTO audit VALUES (1); END;
''')
rows = [
  ('NVDA', 5.0, 2**62, 'zžluťoučký \U0001F40E', b'\x00\xff', 5),
  ('AAPL', 0.1, -5, 'line\nbreak and \x00 nul', None, '5'),
  ('TSLA', 1e-300, 0, None, None, 5.5),
  ('GONE', float('inf'), 1, 'deleted later', None, None),
]
c.executemany('INSERT INTO trade_signals (ticker, price, size, note, raw, loose) VALUES (?,?,?,?,?,?)', rows)
c.execute("DELETE FROM trade_signals WHERE ticker = 'GONE'")
c.execute("UPDATE trade_signals SET price = ? WHERE ticker = 'TSLA'", (float('-inf'),))
c.executemany('INSERT INTO pairs VALUES (?,?,?)', [('b', 2, 1.5), ('a', 9, None), ('a', 1, 2.0)])
c.executemany('INSERT INTO bag VALUES (?,?)', [('dup', 1), ('dup', 1), ('Dup', 1)])
c.execute('PRAGMA user_version = 7')
c.commit()
`;

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derived-record-'));
  const r = py(['-c', FIXTURE, path.join(dir, 'derived.sqlite')]);
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

function sqlite(file, script) {
  const r = py(['-c', `import sqlite3,sys\nc=sqlite3.connect(sys.argv[1])\n${script}\nc.commit()`, file]);
  assert.equal(r.status, 0, r.stderr);
}

test('the round trip is exact: types, counters, a view, and a trigger that does not fire', () => {
  const dir = scratch();
  const exp = tool(dir, 'export');
  assert.equal(exp.status, 0, exp.stderr);
  assert.equal(exp.json.state_before, 'no_record');

  const verify = tool(dir, 'verify');
  assert.equal(verify.status, 0, verify.stdout + verify.stderr);
  assert.deepEqual(verify.json, {
    rebuild_exports_to_record: true, db_exports_to_record: true, typeof_differences: [], ok: true,
  });

  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'record', '_meta.json'), 'utf8'));
  // The deleted row's id stays used: the counter is 4, not max(id) = 3.
  assert.equal(meta.sqlite_sequence.trade_signals, 4);
  assert.equal(meta.pragmas.user_version, 7);
  // The trigger fired 4 times in the original; a rebuild must not add more.
  assert.equal(meta.tables.audit.rows, 4);

  const lines = fs.readFileSync(path.join(dir, 'record', 'trade_signals.jsonl'), 'utf8').trim().split('\n');
  const nvda = JSON.parse(lines[0]);
  assert.equal(nvda.size, 2 ** 62); // a JS double, but the file holds the exact digits:
  assert.match(lines[0], /"size":4611686018427387904/);
  assert.match(lines[0], /"price":5\.0/);
  assert.deepEqual(nvda.raw, { $blob: 'AP8=' });
  assert.match(lines[1], /"loose":"5"/);
  assert.deepEqual(JSON.parse(lines[2]).price, { $real: '-inf' });
});

test('an export is deterministic, and a rebuilt database exports to the same bytes', () => {
  const dir = scratch();
  tool(dir, 'export');
  assert.deepEqual(tool(dir, 'export').json.changed_files, []);
  const rebuilt = tool(dir, 'rebuild', [], 'rebuilt');
  assert.equal(rebuilt.status, 0, rebuilt.stderr);
  assert.equal(rebuilt.json.state_before, 'missing_db');
  const again = tool(dir, 'export', [], 'rebuilt');
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(again.json.changed_files, []);
});

test('ahead: the database has new rows -> export works, a rebuild is refused', () => {
  const dir = scratch();
  tool(dir, 'export');
  sqlite(path.join(dir, 'derived.sqlite'), "c.execute(\"INSERT INTO bag VALUES ('new', 2)\")");
  assert.equal(tool(dir, 'status').json.state, 'ahead');
  const rebuild = tool(dir, 'rebuild');
  assert.equal(rebuild.status, 2);
  assert.match(rebuild.stderr, /refusing to rebuild: state ahead/);
  assert.equal(tool(dir, 'export').status, 0);
  assert.equal(tool(dir, 'status').json.state, 'in_sync');
});

test('behind: the record moved (a pull) -> export is refused, a rebuild works and keeps a backup', () => {
  const dir = scratch();
  tool(dir, 'export');
  // Another copy of the database moves the record on, as a pull would.
  fs.copyFileSync(path.join(dir, 'derived.sqlite'), path.join(dir, 'other.sqlite'));
  fs.copyFileSync(path.join(dir, 'derived.sync.json'), path.join(dir, 'other.sync.json'));
  sqlite(path.join(dir, 'other.sqlite'), "c.execute(\"INSERT INTO bag VALUES ('pulled', 3)\")");
  assert.equal(tool(dir, 'export', [], 'other').status, 0);

  assert.equal(tool(dir, 'status').json.state, 'behind');
  const exp = tool(dir, 'export');
  assert.equal(exp.status, 2);
  assert.match(exp.stderr, /refusing to export: state behind/);

  const rebuild = tool(dir, 'rebuild');
  assert.equal(rebuild.status, 0, rebuild.stderr);
  assert.ok(fs.existsSync(rebuild.json.backup), 'the replaced database was not backed up');
  assert.equal(tool(dir, 'status').json.state, 'in_sync');
});

test('diverged and unknown: both writes are refused', () => {
  const dir = scratch();
  tool(dir, 'export');
  fs.copyFileSync(path.join(dir, 'derived.sqlite'), path.join(dir, 'other.sqlite'));
  fs.copyFileSync(path.join(dir, 'derived.sync.json'), path.join(dir, 'other.sync.json'));
  sqlite(path.join(dir, 'other.sqlite'), "c.execute(\"INSERT INTO bag VALUES ('theirs', 1)\")");
  tool(dir, 'export', [], 'other');
  sqlite(path.join(dir, 'derived.sqlite'), "c.execute(\"INSERT INTO bag VALUES ('mine', 1)\")");
  assert.equal(tool(dir, 'status').json.state, 'diverged');
  assert.equal(tool(dir, 'export').status, 2);
  assert.equal(tool(dir, 'rebuild').status, 2);

  // A fresh, EMPTY database (what a tool would create on a new clone) can
  // never overwrite the record.
  sqlite(path.join(dir, 'empty.sqlite'), 'c.execute("CREATE TABLE bag (x TEXT, y INTEGER)")');
  assert.equal(tool(dir, 'status', [], 'empty').json.state, 'unknown');
  const exp = tool(dir, 'export', [], 'empty');
  assert.equal(exp.status, 2);
  assert.match(exp.stderr, /refusing to export: state unknown/);
});

test('a record whose files disagree with its _meta.json is refused for a rebuild', () => {
  const dir = scratch();
  tool(dir, 'export');
  fs.appendFileSync(path.join(dir, 'record', 'bag.jsonl'), '{"x":"edited by hand","y":1}\n');
  assert.equal(tool(dir, 'status').json.state, 'record_inconsistent');
  assert.equal(tool(dir, 'rebuild', ['--force']).status, 2);
});

function git(cwd, args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
    cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
}

test('the pre-commit check: the staged record must match the database, whole', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'derived-hook-'));
  git(root, ['init', '-q', '-b', 'main']);
  const vp = path.join(root, 'data', 'video_pipeline');
  fs.mkdirSync(vp, { recursive: true });
  py(['-c', FIXTURE, path.join(vp, 'derived.sqlite')]);
  const hook = () => py([TOOL, 'hook-pre-commit', '--root', root], { cwd: root });
  const run = (cmd) => py([TOOL, cmd, '--root', root], { cwd: root });

  assert.equal(run('export').status, 0);
  git(root, ['add', '-A', 'data/derived']);
  assert.equal(hook().status, 0, hook().stderr);

  // The database moved on after the record was staged.
  sqlite(path.join(vp, 'derived.sqlite'), "c.execute(\"INSERT INTO bag VALUES ('late', 1)\")");
  const stale = hook();
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /staged record does not match derived\.sqlite \(state ahead\)/);

  // Exported again, but only part of it staged.
  assert.equal(run('export').status, 0);
  const partial = hook();
  assert.equal(partial.status, 1);
  assert.match(partial.stderr, /only part of data\/derived\/ is staged/);

  git(root, ['add', '-A', 'data/derived']);
  assert.equal(hook().status, 0);

  // The binary itself may not come back.
  git(root, ['add', '-f', 'data/video_pipeline/derived.sqlite']);
  const binary = hook();
  assert.equal(binary.status, 1);
  assert.match(binary.stderr, /derived\.sqlite is not tracked any more/);
});

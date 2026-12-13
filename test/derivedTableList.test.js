'use strict';

// The derived-table list, and the failure it exists to prevent.
//
// A table that lives in the derived file and is not on the list lands in
// `main` when something creates it there, and an empty MAIN shadow WINS:
// the real rows are invisible. Measured on the shipped catalog:
// `monoszon_readings` and `martinklass_readings` were in the schema and
// not in the hand-kept list, so both had an empty shadow beside their
// real rows (0 rows in the catalog, 90 and 201 in the derived file).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { DERIVED_TABLES, DERIVED_SCHEMA_PATH, isDerivedTable } = require('../src/db/derivedStore');

const ROOT = path.resolve(__dirname, '..');

function tablesInSchema() {
  const sql = fs.readFileSync(DERIVED_SCHEMA_PATH, 'utf8');
  const create = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][A-Za-z0-9_]*)/g;
  const names = new Set();
  let match;
  while ((match = create.exec(sql)) !== null) names.add(match[1]);
  return names;
}

test('every table in the schema is a derived table', () => {
  for (const name of tablesInSchema()) {
    assert.ok(isDerivedTable(name), `${name} is in the derived schema, so it must be derived`);
  }
});

test('the hand-kept list has no duplicate', () => {
  assert.equal(new Set(DERIVED_TABLES).size, DERIVED_TABLES.length);
});

test('no table exists in BOTH files: an empty shadow wins over the real rows', () => {
  const derivedPath = path.join(ROOT, 'data', 'video_pipeline', 'derived.sqlite');
  if (!fs.existsSync(derivedPath)) return; // a fresh clone has no derived.sqlite
  // eslint-disable-next-line global-require
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(derivedPath);
  const inDerived = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
    .map((r) => r.name)
    // SQLite's own bookkeeping, not a table anyone reads.
    .filter((name) => !name.startsWith('sqlite_'));
  db.close();
  for (const name of inDerived) {
    assert.ok(isDerivedTable(name),
      `${name} exists in derived.sqlite, so it must be on the derived list -- `
      + 'otherwise a shadow in main would win over its rows');
  }
});

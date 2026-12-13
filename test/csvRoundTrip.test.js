'use strict';

// The CSV round trip: what is written is what is read back.
//
// Two defects, both invisible until a value was compared: a field
// containing a CARRIAGE RETURN was written unquoted and the reader
// DELETED it, so the value read back was not the value written; and a
// record with MORE cells than the header had its extra cells silently
// dropped, leaving a row with blank fields where its own values should
// be.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadCsvRows, parseCsvRecords } = require('../src/io/readCsv');
const { writeCsv } = require('../src/write/writeCsv');

function tempFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csv-round-trip-'));
  return { dir, file: path.join(dir, name) };
}

test('a field with a carriage return is written quoted and read back whole', async () => {
  const { dir, file } = tempFile('a.csv');
  try {
    await writeCsv(file, ['note', 'ticker'], [{ note: 'line1\rline2', ticker: 'NVDA' }]);
    const rows = await loadCsvRows(file);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].note, 'line1\rline2', 'the carriage return survives the round trip');
    assert.equal(rows[0].ticker, 'NVDA');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a record with more cells than the header is skipped, not truncated', async () => {
  const { dir, file } = tempFile('b.csv');
  try {
    fs.writeFileSync(file, 'a,b\nx,y\np,q,EXTRA\nu,v\n');
    const rows = await loadCsvRows(file);
    assert.deepEqual(rows.map((r) => r.a), ['x', 'u'],
      'the shifted record is dropped, and its neighbour survives');
    assert.equal(rows[1].b, 'v');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing trailing cell is legal CSV and is kept', async () => {
  const { dir, file } = tempFile('c.csv');
  try {
    fs.writeFileSync(file, 'a,b,c\nx,y\n');
    const rows = await loadCsvRows(file);
    assert.equal(rows.length, 1, 'a short record is not a malformed one');
    assert.equal(rows[0].c, '', 'the omitted trailing field is empty');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a quoted comma and a quoted newline survive', () => {
  const records = parseCsvRecords('a,b\n"one,two","three\nfour"\n');
  assert.deepEqual(records, [['a', 'b'], ['one,two', 'three\nfour']]);
});

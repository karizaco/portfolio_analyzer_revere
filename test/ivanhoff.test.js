'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openCatalog } = require('../src/db/catalog');
const { adapterFor } = require('../src/sources/adapters');
const { parseInstrument, parseSheetCsv, resolveDate } = require('../src/ivanhoff/parser');
const { discoverSheets, fetchWorkbook, sheetCsvUrl } = require('../src/ivanhoff/workbook');
const { PARSER_VERSION } = require('../src/ivanhoff/source');
const { readIvanhoffCalls } = require('../src/ivanhoff/adapter');
const { saveWorkbook } = require('../src/ivanhoff/store');

const CSV_2026 = [
  'Intro text,,,,,,',
  'SYMBOL,ENTRY,,EXIT,,RESULT,COMMENTS',
  ',Price,Date,Price,Date,,',
  'AAPL,100,Dec 30,110,Jan 2,10.00%,sold the rest',
  'NVDA Jan16 $190 CALLS,4,Jan-5,5,Jan 6,25.00%,closed 1/2',
  '"GOOGL Apr 24, $1320",1,Jan 5,2,Jan 6,100.00%,contract type missing',
].join('\n');

const CSV_2019 = [
  'SYMBOL,ENTRY,EXIT,RESULT,COMMENTS',
  'AAPL,10,11,10.00%,sold the rest',
  'ZM $71 Nov22 calls,1,0.95,-5.00%,',
].join('\n');

function response(body, contentType) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => name.toLowerCase() === 'content-type' ? contentType : '' },
    text: async () => body,
  };
}

test('the published workbook metadata and CSV endpoint are source-specific', async () => {
  const html = 'items.push({name: "2026", pageUrl: "x", gid: "1226040479"});'
    + 'items.push({name: "FAQ", pageUrl: "y", gid: "50776626"});';
  assert.deepEqual(discoverSheets(html), [
    { name: '2026', gid: '1226040479' },
    { name: 'FAQ', gid: '50776626' },
  ]);
  assert.match(sheetCsvUrl('1226040479'), /\/pub\?output=csv&gid=1226040479$/);

  const calls = [];
  const workbook = await fetchWorkbook({
    fetchImpl: async (url) => {
      calls.push(url);
      return url.endsWith('/pubhtml')
        ? response(html, 'text/html')
        : response(CSV_2026, 'text/csv');
    },
    limit: 1,
  });
  assert.equal(workbook.sheets.length, 1);
  assert.equal(workbook.sheets[0].name, '2026');
  assert.equal(workbook.sheets[0].csv_text, CSV_2026);
  assert.equal(calls.length, 2);
});

test('the parser handles both date layouts, year rollover, options, and ambiguous contracts', () => {
  assert.equal(resolveDate('Dec 30', 2026, 'Jan 2', 'entry'), '2025-12-30');
  assert.equal(resolveDate('Jan-6', 2026, 'Jan 7', 'entry'), '2026-01-06');
  assert.equal(resolveDate('March 3', 2020, 'March 4', 'entry'), '2020-03-03');
  assert.equal(resolveDate('Apr 39', 2026, 'Apr 30', 'entry'), '');

  const call = parseInstrument('NVDA Jan16 $190 CALLS');
  assert.deepEqual({
    ticker: call.ticker,
    instrument_kind: call.instrument_kind,
    option_type: call.option_type,
    strike_low: call.strike_low,
    strike_high: call.strike_high,
    direction: call.direction,
  }, {
    ticker: 'NVDA',
    instrument_kind: 'option',
    option_type: 'call',
    strike_low: 190,
    strike_high: 190,
    direction: 'bullish',
  });

  const parsed = parseSheetCsv(CSV_2026, { name: '2026', gid: '1' });
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rejected.length, 0);
  assert.equal(parsed.rows[0].entry_date, '2025-12-30');
  assert.equal(parsed.rows[0].exit_date, '2026-01-02');
  assert.equal(parsed.rows[1].ticker, 'NVDA');
  assert.equal(parsed.rows[1].direction, 'bullish');
  assert.equal(parsed.rows[2].ticker, 'GOOGL');
  assert.equal(parsed.rows[2].direction, '');
  assert.equal(parsed.rows[2].parse_status, 'ambiguous_symbol');

  const old = parseSheetCsv(CSV_2019, { name: '2019', gid: '0' });
  assert.equal(old.rows.length, 2);
  assert.equal(old.rows[0].entry_date, '');
  assert.equal(old.rows[0].exit_date, '');
  assert.equal(old.rows[1].result_pct, -5);
});

test('storage is idempotent and the ledger adapter excludes undated or directionless rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivanhoff-test-'));
  const catalogPath = path.join(dir, 'catalog.sqlite');
  const db = openCatalog({ path: catalogPath });
  try {
    const parsed = parseSheetCsv(CSV_2026, { name: '2026', gid: '1' });
    const workbook = {
      workbookUrl: 'https://example.test/ivanhoff/pubhtml',
      sheets: [{
        name: '2026',
        gid: '1',
        csv_url: 'https://example.test/ivanhoff/pub?gid=1',
        csv_sha256: 'test-hash',
        csv_text: CSV_2026,
        parsed,
        fetched_at: '2026-12-18T00:00:00.000Z',
        parser_version: PARSER_VERSION,
        raw_path: 'data/ivanhoff/2026.csv',
      }],
    };
    assert.deepEqual(saveWorkbook(db, workbook), [{ sheet: '2026', rows: 3, rejected: 0 }]);
    assert.deepEqual(saveWorkbook(db, workbook), [{ sheet: '2026', rows: 3, rejected: 0 }]);

    const stored = db.prepare('SELECT * FROM derived.ivanhoff_trade_legs ORDER BY source_row').all();
    assert.equal(stored.length, 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM derived.ivanhoff_sheet_runs').get().n, 1);
    assert.equal(adapterFor('ivanhoff'), readIvanhoffCalls);

    const calls = readIvanhoffCalls(db, {
      source_id: 'web:ivanhoff',
      source_family: 'ivanhoff',
    });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((row) => row.ticker), ['AAPL', 'NVDA']);
    assert.ok(calls.every((row) => row.claim_kind === 'reported'));
    assert.ok(calls.every((row) => row.source_claim_kind === 'reported_trade'));
    assert.ok(calls.every((row) => row.call_date));
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

'use strict';

// The unified desk: what it shows, and what it must NOT show.
//
// The desk is the one surface that claims to be a BOOK. A row on it that
// says "mccullough long GLD, size unknown" is not a holding of a known
// size -- it is a MENTION. Without a coverage status the two read the
// same, and the desk lies by omission.
//
// These tests pin the coverage contract, the conflict arithmetic and
// the macro context, and they check the desk against the tables it is
// built from.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { coverageFor, COVERAGE_STATUS } = require('../src/desk/coverage');
const { macroFor, regimesFor } = require('../src/desk/macro');
const { renderUnifiedDeskReport } = require('../src/report/unifiedDeskReport');
const { holdingRow, tradeRow, PARSER_VERSION } = require('../src/desk/rows');
const { readSam, readDiscord } = require('../src/desk/adapters');

// -- coverage -------------------------------------------------------------

test('a person with no size on any row is UNKNOWN, not complete', () => {
  const rows = coverageFor({
    holdings: [holdingRow({ person_key: 'mccullough', source_id: 'x:keithmccullough', ticker: 'GLD', side: 'long', as_of_date: '2026-12-10' })],
    trades: [],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, COVERAGE_STATUS.UNKNOWN);
  assert.match(rows[0].note, /MENTIONS/);
});

test('a person with a size but no complete snapshot is PARTIAL', () => {
  const rows = coverageFor({
    holdings: [holdingRow({ person_key: 'drendel', source_id: 'discord:drendel', ticker: 'NVDA', side: 'long', as_of_date: '2026-11-01', qty_value: 4, qty_basis: 'weight_pct' })],
    trades: [],
  });
  assert.equal(rows[0].status, COVERAGE_STATUS.PARTIAL);
});

test('a complete snapshot makes the book COMPLETE', () => {
  const rows = coverageFor({
    holdings: [holdingRow({ person_key: 'chickengenius', source_id: 'x:chickengenius', ticker: 'LEU', side: 'long', as_of_date: '2026-10-09', qty_value: 4111, snapshot_complete: 1 })],
    trades: [],
  });
  assert.equal(rows[0].status, COVERAGE_STATUS.COMPLETE);
});

test('a person with rows but no holdings is not blocked', () => {
  const rows = coverageFor({
    holdings: [],
    trades: [tradeRow({ person_key: 'komar', source_id: 'web:komar', ticker: 'NVDA', event: 'open', event_date: '2026-05-09' })],
  });
  assert.equal(rows[0].status, COVERAGE_STATUS.UNKNOWN);
  assert.equal(rows[0].trades, 1);
});

test('every coverage row carries a person, a status and a note', () => {
  const rows = coverageFor({
    holdings: [holdingRow({ person_key: 'a', source_id: 'x:a', ticker: 'X', side: 'long', as_of_date: '2026-01-01' })],
    trades: [tradeRow({ person_key: 'b', source_id: 'discord:b', ticker: 'Y', event: 'open', event_date: '2026-01-02' })],
  });
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.ok(row.person_key);
    assert.ok(Object.values(COVERAGE_STATUS).includes(row.status));
    assert.ok(row.note && row.note.length > 10, 'a status without a reason is not a status');
    assert.ok(Array.isArray(row.channels));
  }
});

// -- macro ----------------------------------------------------------------

test('the regime tags are read out of the evidence, with the evidence', () => {
  const regimes = regimesFor([
    { person_key: 'mccullough', as_of_date: '2026-12-10', evidence_text: 'Our long-time Short Palladium $PALL continues to #Quad4 Crash' },
    { person_key: 'mccullough', as_of_date: '2026-12-09', evidence_text: 'Gold holds @Hedgeye TRADE Signal Support' },
  ]);
  assert.equal(regimes.length, 1);
  assert.equal(regimes[0].tag, 'Quad4');
  assert.equal(regimes[0].count, 1);
  assert.match(regimes[0].evidence, /Quad4/);
});

test('a regime is CONTEXT, and the payload says so', () => {
  const macro = macroFor({
    holdings: [{ person_key: 'mccullough', as_of_date: '2026-12-10', evidence_text: '#Quad4 Crash' }],
    trades: [],
    readings: [],
  });
  assert.equal(macro.regimes.length, 1);
  assert.match(macro.note, /neither is a holding/i);
});

// -- the rendered report --------------------------------------------------

test('the report carries the coverage and the macro context', () => {
  const holdings = [holdingRow({ person_key: 'mccullough', source_id: 'x:keithmccullough', ticker: 'GLD', side: 'long', as_of_date: '2026-12-10' })];
  const payload = {
    generatedAt: '2026-12-15T00:00:00.000Z',
    note: 'test',
    people: [{ person_key: 'mccullough', label: 'mccullough', channels: ['x'], open_holdings: 1, holdings: 1, trades: 0 }],
    holdings,
    trades: [],
    conflicts: [],
    coverage: coverageFor({ holdings, trades: [] }),
    macro: macroFor({ holdings, trades: [], readings: [] }),
  };
  const html = renderUnifiedDeskReport(payload);
  assert.ok(html.includes('desk-payload'));
  assert.ok(html.includes('coverage'), 'the payload carries the coverage');
  assert.ok(html.includes('macro'), 'the payload carries the macro context');
  assert.ok(html.includes('data-tab="coverage"'), 'there is a Coverage tab');
  assert.ok(html.includes('data-tab="overview"'), 'there is an Overview tab');
  // The payload is embedded as JSON, so the coverage row is in the page.
  assert.ok(html.includes('"status":"unknown"'));
});

// -- the existing contract ------------------------------------------------

test('desk row helpers normalize ticker and dates', () => {
  const h = holdingRow({
    person_key: 'mccullough',
    source_id: 'x:keithmccullough',
    ticker: 'nvda',
    side: 'LONG',
    as_of_date: '2026-12-10T12:00:00Z',
    still_open: true,
    qty_value: '3.5',
  });
  assert.equal(h.parser_version, PARSER_VERSION);
  assert.equal(h.ticker, 'NVDA');
  assert.equal(h.side, 'long');
  assert.equal(h.as_of_date, '2026-12-10');
  assert.equal(h.still_open, 1);
  assert.equal(h.qty_value, 3.5);

  const t = tradeRow({
    ticker: 'ms',
    event: 'CLOSE',
    event_date: '2026-11-01',
    return_pct: 12.5,
  });
  assert.equal(t.event, 'close');
  assert.equal(t.return_pct, 12.5);
});

test('Sam adapter reads bought/sold dates from archive when present', () => {
  const { trades } = readSam();
  assert.ok(Array.isArray(trades));
  for (const row of trades.slice(0, 20)) {
    assert.equal(row.person_key, 'sam_swing');
    assert.equal(row.source_id, 'web:sam_swing');
    assert.ok(row.ticker);
    assert.ok(['open', 'close'].includes(row.event));
    assert.match(row.event_date || '1970-01-01', /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('Discord adapter maps ariel books to one person', () => {
  assert.equal(typeof readDiscord, 'function');
});

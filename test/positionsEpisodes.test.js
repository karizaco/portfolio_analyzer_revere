'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  directionOf,
  episodesFromSnapshots,
} = require('../src/positions/episodes');

test('shared episodes parameterize inverse instruments', () => {
  assert.equal(directionOf('short', 'SARK', { inverseInstruments: new Set(['SARK']) }), 1);
  assert.equal(directionOf('short', 'AAPL', { inverseInstruments: new Set(['SARK']) }), -1);
});

test('shared snapshot episodes match the Discord contract on basics', () => {
  const snaps = [
    { as_of_date: '2026-03-01', positions: [{ account: 'trading', sub_account: '', side: 'long', ticker: 'NBIS', weight_pct: 5, is_new: false }] },
    { as_of_date: '2026-03-02', positions: [{ account: 'trading', sub_account: '', side: 'long', ticker: 'NBIS', weight_pct: 5, is_new: false }] },
    { as_of_date: '2026-03-03', positions: [] },
  ];
  const episodes = episodesFromSnapshots(snaps);
  assert.equal(episodes.length, 1);
  assert.equal(episodes[0].entry_date, '2026-03-01');
  assert.equal(episodes[0].exit_date, '2026-03-03');
});

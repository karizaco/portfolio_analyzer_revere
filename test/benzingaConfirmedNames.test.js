'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isRejectedSpokenName,
  filterBenzingaNames,
  REJECT_SPOKEN,
} = require('../src/benzinga/confirmedNames');

test('conversational English words are rejected as tickers', () => {
  assert.equal(isRejectedSpokenName('Good'), true);
  assert.equal(isRejectedSpokenName('Okay'), true);
  assert.equal(isRejectedSpokenName('People'), true);
  assert.ok(REJECT_SPOKEN.has('chicago'));
});

test('filter drops unconfirmed SEC candidates and keeps explicit tickers', () => {
  const filtered = filterBenzingaNames([
    { spoken: 'Good', ticker: 'GTIM' },
    { spoken: 'Nvidia', ticker: 'NVDA', confirmed: true },
    { spoken: 'Something', ticker: 'XXXX' },
  ], new Map([['nvidia', 'NVDA']]));
  assert.deepEqual(filtered.map((n) => n.ticker), ['NVDA']);
});

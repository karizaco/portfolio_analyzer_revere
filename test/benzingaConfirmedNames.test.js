'use strict';

// The spoken-name gate of the Benzinga extractor.
//
// THE GATE'S PURPOSE
//
// A spoken company name ("Nvidia", "Goldman Sachs", "the S&P 500") is
// resolved to a ticker by the shared resolver
// (src/sevcik/companyNames.js), and that resolver only hands back a TICKER
// when the name came from a curated path -- the confirmed table, the
// curated non-US table, a confirmed spoken symbol, or the English index
// aliases. A name that resolves only through the GENERATED SEC table comes
// back as a CANDIDATE with no ticker, and a name that ties comes back with
// an `ambiguous` list and no ticker.
//
// So the gate has two jobs: refuse the conversational filler words, and
// refuse a name with no ticker.
//
// IT USED TO HAVE A THIRD JOB THAT REFUSED EVERYTHING. It tested
// `name.confirmed` -- a field the name finder never sets -- so every name
// was dropped and the whole spoken-name path published nothing.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isRejectedSpokenName,
  filterBenzingaNames,
  REJECT_SPOKEN,
} = require('../src/benzinga/confirmedNames');
const { findEnglishCompanyNames } = require('../src/t3live/englishNames');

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
    // The shape an unconfirmed SEC resolution actually has: a candidate,
    // and NO ticker.
    { spoken: 'Something', candidate: 'XXXX', candidateName: 'Something' },
  ], new Map([['nvidia', 'NVDA']]));
  assert.deepEqual(filtered.map((n) => n.ticker), ['NVDA']);
});

test('a confirmed spoken name reaches the publish path', () => {
  // The regression: the gate refused every name, so a source that says
  // company names published nothing at all.
  const lexicon = new Set(['NVDA', 'SPY', 'AAPL', 'QQQ']);
  const names = findEnglishCompanyNames('Nvidia is breaking out here', { lexicon });
  assert.ok(names.length, 'the name finder must find the name');
  assert.ok(names[0].ticker, 'a name that resolved through the confirmed table carries a ticker');
  const filtered = filterBenzingaNames(names);
  assert.ok(filtered.length,
    'a name the resolver confirmed must not be filtered away: the gate is for the '
    + 'filler words and the unconfirmed candidates, not for the names');
  assert.deepEqual(filtered.map((n) => n.ticker), names.map((n) => n.ticker));
});

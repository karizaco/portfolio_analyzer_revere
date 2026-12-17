'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  directionOf,
  episodesFromActions,
  episodesFromSnapshots,
  priceEpisode,
} = require('../src/positions/episodes');

test('a NEW OPENING while a position is live is a NEW TRADE', () => {
  // It used to be folded into the live episode, so the position kept its
  // FIRST entry date and its LAST exit: a name that was sold and bought
  // again looked like one long hold. Measured on the corpus
  // (2026-12-16): hariseldon had 168 openings of TSLA and 105 episodes,
  // and the merged ones averaged 65.9 days.
  const actions = [
    { ticker: 'NBIS', action: 'open', posted_at: '2025-09-18T14:00:00Z', session_date: '2025-09-18', size_pct: 15, price: 93.9 },
    { ticker: 'NBIS', action: 'open', posted_at: '2025-10-20T14:00:00Z', session_date: '2025-10-20', size_pct: 15, price: 110.55 },
  ];
  const episodes = episodesFromActions(actions, { account: 'trading', side: 'long' });
  assert.equal(episodes.length, 2, 'two trades, not one merged one');
  assert.deepEqual(episodes.map((e) => [e.entry_date, e.exit_date]), [
    ['2025-09-18', '2025-10-20'],
    ['2025-10-20', ''],
  ]);
  assert.equal(episodes[0].exit_action, 'reopened');
});

test('an ADDITION widens the position it is added to', () => {
  const actions = [
    { ticker: 'NBIS', action: 'open', posted_at: '2025-09-18T14:00:00Z', session_date: '2025-09-18', size_pct: 15, price: 93.9 },
    { ticker: 'NBIS', action: 'add', posted_at: '2025-09-19T14:00:00Z', session_date: '2025-09-19', size_pct: 5, price: 95.0 },
  ];
  const episodes = episodesFromActions(actions, { account: 'trading', side: 'long' });
  assert.equal(episodes.length, 1, 'an addition is not a new trade');
  assert.equal(episodes[0].entry_date, '2025-09-18');
  assert.equal(episodes[0].exit_date, '');
});

test('an exit_date means CLOSED, and a mark is not a close', () => {
  // `exit_date` used to be filled with the MARK date for a position that
  // was still open, so "exit_date is set" and "the position is closed"
  // were two different questions with the same answer -- and the Discord
  // report counts `exit_date <> ''` as CLOSED episodes.
  const [episode] = episodesFromActions([
    { ticker: 'NBIS', action: 'open', posted_at: '2026-01-05T14:00:00Z', session_date: '2026-01-05', size_pct: 5, price: 10 },
  ], { account: 'trading', side: 'long' });
  const prices = { '2026-01-05': 10, '2026-03-01': 11 };
  const priced = priceEpisode(episode, (ticker, date) => (prices[date] ?? null), '2026-03-01');
  assert.equal(priced.exit_date, '', 'a live position has no exit date');
  assert.equal(priced.still_open, true);
  assert.equal(priced.exit_price_at, 11, 'the MARK price is still there, in exit_price_at');
  assert.equal(priced.return_pct, 10, 'and the return is marked to the mark date');
});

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

'use strict';

// The four rules the X episode builder makes about a trade's LIFE.
//
// Each one was wrong, and each published a wrong holding: a re-entry was
// merged into the first episode (one trade silently became two, with the
// wrong entry date), and one exit closed BOTH the long and the short
// episode of the same ticker.

const test = require('node:test');
const assert = require('node:assert/strict');

const { episodesFromPartialSnapshots } = require('../src/x/positions');

function snap(date, positions) {
  return {
    as_of_date: date,
    positions: positions.map((p) => ({
      account: 'keith',
      sub_account: '',
      side: p.side || 'long',
      ticker: p.ticker,
      weight_pct: 10,
      is_new: false,
      source_post_id: date,
    })),
  };
}

function exit(date, ticker, side) {
  return { action: 'exit', ticker, side: side || '', handle: 'keith', as_of_date: date };
}

test('a re-entry after an exit is a NEW episode', () => {
  const episodes = episodesFromPartialSnapshots(
    [snap('2026-01-05', [{ ticker: 'NVDA' }]), snap('2026-01-20', [{ ticker: 'NVDA' }])],
    [exit('2026-01-10', 'NVDA')],
  );
  assert.equal(episodes.length, 2, 'the trade was opened, closed and opened again');
  assert.deepEqual(episodes.map((e) => [e.entry_date, e.exit_date]), [
    ['2026-01-05', '2026-01-10'],
    ['2026-01-20', ''],
  ]);
});

test('an exit that states its side closes that side only', () => {
  const episodes = episodesFromPartialSnapshots(
    [snap('2026-01-05', [{ ticker: 'NVDA', side: 'long' }, { ticker: 'NVDA', side: 'short' }])],
    [exit('2026-01-10', 'NVDA', 'short')],
  );
  const long = episodes.find((e) => e.side === 'long');
  const short = episodes.find((e) => e.side === 'short');
  assert.equal(long.exit_date, '', 'the long is untouched');
  assert.equal(short.exit_date, '2026-01-10', 'the short is the one that was closed');
});

test('an exit with no side and TWO open sides closes nothing', () => {
  const episodes = episodesFromPartialSnapshots(
    [snap('2026-01-05', [{ ticker: 'NVDA', side: 'long' }, { ticker: 'NVDA', side: 'short' }])],
    [exit('2026-01-10', 'NVDA')],
  );
  assert.deepEqual(episodes.map((e) => e.exit_date), ['', ''],
    'an ambiguous exit closes nothing: a wrong holding is worse than a missing one');
});

test('an exit with no side and ONE open side closes it', () => {
  const episodes = episodesFromPartialSnapshots(
    [snap('2026-01-05', [{ ticker: 'NVDA', side: 'long' }])],
    [exit('2026-01-10', 'NVDA')],
  );
  assert.equal(episodes.length, 1);
  assert.equal(episodes[0].exit_date, '2026-01-10');
});

test('a snapshot is read before an exit on the same day', () => {
  const episodes = episodesFromPartialSnapshots(
    [snap('2026-01-05', [{ ticker: 'NVDA' }])],
    [exit('2026-01-05', 'NVDA')],
  );
  assert.equal(episodes.length, 1, 'the exit closes what that day\'s post showed');
  assert.equal(episodes[0].exit_date, '2026-01-05');
});

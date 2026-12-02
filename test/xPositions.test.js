'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseHoldingsFromPost,
  snapshotsFromPositions,
} = require('../src/x/positions');
const { parseTradePost } = require('../src/x/tradeActions');
const { episodesFromSnapshots, episodesFromActions } = require('../src/positions/episodes');

const LEX = new Set(['NBIS', 'CRWD', 'AVGO', 'TSLA']);

test('holdings header list yields weighted rows', () => {
  const rows = parseHoldingsFromPost({
    id: '1',
    created_at: '2026-03-01T15:00:00Z',
    handle: 'boujeefinances',
    text: 'Portfolio:\nNBIS 5%\nCRWD 3%\n',
  }, { lexicon: LEX });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].ticker, 'NBIS');
  assert.equal(rows[0].weight_pct, 5);
  assert.equal(rows[1].ticker, 'CRWD');
});

test('long/short verbs create sides without inventing unknown tickers', () => {
  const rows = parseHoldingsFromPost({
    id: '2',
    created_at: '2026-03-02T15:00:00Z',
    text: "I'm long $NBIS and short $TSLA here",
  }, { lexicon: LEX });
  const by = Object.fromEntries(rows.map((r) => [r.ticker, r.side]));
  assert.equal(by.NBIS, 'long');
  assert.equal(by.TSLA, 'short');
});

test('snapshotsFromPositions groups by date for the episode engine', () => {
  const positions = parseHoldingsFromPost({
    id: '3', created_at: '2026-03-01T12:00:00Z', handle: 'x',
    text: 'Portfolio: NBIS 5%',
  }, { lexicon: LEX });
  const snaps = snapshotsFromPositions(positions);
  assert.equal(snaps.length, 1);
  const episodes = episodesFromSnapshots(snaps, { accountVibe: '__none__' });
  assert.equal(episodes.length, 1);
  assert.equal(episodes[0].ticker, 'NBIS');
});

test('trade action open/exit chain becomes an episode', () => {
  const open = parseTradePost({
    id: '10', created_at: '2026-04-01T14:00:00Z', text: 'Bought $NBIS today',
  }, { lexicon: LEX });
  const exit = parseTradePost({
    id: '11', created_at: '2026-04-05T14:00:00Z', text: 'Sold $NBIS for a gain',
  }, { lexicon: LEX });
  assert.equal(open[0].action, 'open');
  assert.equal(exit[0].action, 'exit');
  const episodes = episodesFromActions([
    { ...open[0], account: 'x' },
    { ...exit[0], account: 'x' },
  ], { account: 'x' });
  assert.ok(episodes.length >= 1);
  assert.equal(episodes[0].ticker, 'NBIS');
  assert.equal(episodes[0].exit_date, '2026-04-05');
});

test('intent-only text is not a trade action', () => {
  const rows = parseTradePost({
    id: '12', created_at: '2026-04-01T14:00:00Z',
    text: 'Might buy $NBIS if it holds',
  }, { lexicon: LEX });
  assert.equal(rows.length, 0);
});

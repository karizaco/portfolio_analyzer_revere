'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  HORIZON_1M_DAYS,
  HORIZON_1W_DAYS,
  scoreClaimOutcome,
  scoreClaims,
  aggregateByHandle,
} = require('../src/x/outcomes');
const { buildXReportPayload, renderXReportHtml } = require('../src/report/xReport');

test('claim outcome attaches excess vs SPY', () => {
  const row = scoreClaimOutcome({
    handle: 'reddogt3',
    post_id: '9',
    as_of_date: '2026-01-02',
    ticker: 'NBIS',
    bias: 'bullish',
    claim_kind: 'forward',
    evidence_text: 'long NBIS',
  }, {
    entry: 100, week: 110, month: 105,
    spyEntry: 100, spyWeek: 102, spyMonth: 101,
  });
  assert.equal(row.hit_1w, true);
  assert.ok(row.excess_aligned_1w != null);
  assert.ok(row.excess_aligned_1w > 0);
});

test('the excess is ALIGNED: a right BEARISH call is a positive excess', () => {
  // The ticker fell and SPY rose. The call was RIGHT.
  const row = scoreClaimOutcome({
    handle: 'keithmccullough',
    post_id: '10',
    as_of_date: '2026-02-02',
    ticker: 'TLT',
    bias: 'bearish',
    claim_kind: 'forward',
    evidence_text: 'short TLT',
  }, {
    entry: 100, week: 90, month: 95,
    spyEntry: 100, spyWeek: 105, spyMonth: 102,
  });
  assert.equal(row.hit_1w, true, 'the call was right');
  // Aligned: sign(-1) * (ticker -10% - spy +5%) = +15%. The short beat
  // the index by fifteen points, and that is what the excess has to say.
  assert.ok(Math.abs(row.excess_aligned_1w - 0.15) < 1e-6, `got ${row.excess_aligned_1w}`);
  // The RAW difference would be -15%, which is the bug this pins: a right
  // bearish call would read as a negative excess.
  assert.ok(row.excess_aligned_1w > 0);
});

test('the horizons are the CORPUS\'s: 7 and 30 calendar days', () => {
  assert.equal(HORIZON_1W_DAYS, 7);
  assert.equal(HORIZON_1M_DAYS, 30);
});

test('a claim is entered on the first session on or after the post', () => {
  // A Saturday post is traded on Monday, and the horizons are CALENDAR
  // days from there -- the same basis as every other source.
  const sessions = {
    '2026-01-05': 100,  // Monday
    '2026-01-12': 110,  // Monday, 7 calendar days later
    '2026-02-04': 105,  // Monday, 30 calendar days later
  };
  const priceAt = (ticker, date) => (ticker === 'NBIS' ? (sessions[date] ?? null) : null);
  const spy = {
    '2026-01-05': 100, '2026-01-12': 102, '2026-02-04': 101,
  };
  const spyAt = (ticker, date) => (ticker === 'SPY' ? (spy[date] ?? null) : null);
  const price = (ticker, date) => (ticker === 'SPY' ? spyAt(ticker, date) : priceAt(ticker, date));
  const [row] = scoreClaims([{
    handle: 'keithmccullough',
    post_id: '11',
    as_of_date: '2026-01-03', // a Saturday
    ticker: 'NBIS',
    bias: 'bullish',
    claim_kind: 'forward',
  }], price);
  assert.equal(row.return_1w, 0.1, 'entered Monday, exited 7 calendar days later');
  assert.equal(row.return_1m, 0.05);
});

test('aggregateByHandle groups rows', () => {
  const rows = [
    scoreClaimOutcome({ handle: 'a', post_id: '1', as_of_date: '2026-01-02', ticker: 'AAA', bias: 'bullish' }, { entry: 1, week: 1.1, month: 1.2, spyEntry: 1, spyWeek: 1, spyMonth: 1 }),
    scoreClaimOutcome({ handle: 'a', post_id: '2', as_of_date: '2026-01-03', ticker: 'BBB', bias: 'bearish' }, { entry: 1, week: 0.9, month: 0.8, spyEntry: 1, spyWeek: 1, spyMonth: 1 }),
  ];
  const agg = aggregateByHandle(rows);
  assert.equal(agg.length, 1);
  assert.equal(agg[0].handle, 'a');
  assert.equal(agg[0].n, 2);
});

test('x report payload and html render', () => {
  const payload = buildXReportPayload({
    accounts: [{ handle: 'reddogt3' }],
    claims: [{ handle: 'reddogt3', ticker: 'NBIS' }],
    setups: [],
    positions: [],
    episodes: [],
    outcomes: [{ handle: 'reddogt3', hit_1w: 1 }],
  });
  assert.equal(payload.summary.claims, 1);
  assert.equal(payload.accounts[0].handle, 'reddogt3');
  const html = renderXReportHtml(payload);
  assert.match(html, /@reddogt3/);
  assert.match(html, /X \(Twitter\)/);
});

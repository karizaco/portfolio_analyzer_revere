'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreClaimOutcome, aggregateByHandle } = require('../src/x/outcomes');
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
  assert.ok(row.excess_return_1w != null);
  assert.ok(row.excess_return_1w > 0);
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

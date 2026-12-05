'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MARKETSMITH_ERAS,
  isMarketSmithHeaderRow,
  marketSmithEraForDate,
  marketSmithRegionForFrame,
} = require('../src/komar/marketSmithLayout');
const { readKomarMarketSmith } = require('../src/komar/marketSmithReader');

test('MarketSmith era A is date-bounded and absent later', () => {
  assert.equal(marketSmithEraForDate('20221119').era, 'A');
  assert.equal(marketSmithEraForDate('20230529').era, 'A');
  assert.equal(marketSmithEraForDate('20250824'), null);
  assert.equal(marketSmithEraForDate(''), null);
  assert.ok(MARKETSMITH_ERAS.length >= 1);
});

test('MarketSmith region is a bottom band, not the TV right panel', () => {
  const region = marketSmithRegionForFrame('20221119', { width: 1920, height: 1080 });
  assert.ok(region);
  assert.equal(region.era, 'A');
  assert.ok(region.top > 1080 * 0.5, 'bottom half');
  assert.ok(region.left < 1920 * 0.1, 'near left edge');
  assert.ok(region.width > 1920 * 0.8, 'wide table');
  assert.ok(region.header.includes('Symbol'));
  assert.ok(region.header.includes('Ind Group Rank'));
  assert.equal(marketSmithRegionForFrame('20260101', { width: 1920, height: 1080 }), null);
});

test('MarketSmith header detection needs several column labels', () => {
  assert.equal(isMarketSmithHeaderRow(['Symbol', 'Name', 'Type', 'Ind Group Rank']), true);
  assert.equal(isMarketSmithHeaderRow(['Symbol', 'Last', 'Chg%']), false);
  assert.equal(isMarketSmithHeaderRow([]), false);
});

test('MarketSmith reader stub refuses non-era dates and does not invent rows', async () => {
  const miss = await readKomarMarketSmith('x.png', { dateKey: '20251005' });
  assert.equal(miss.rows.length, 0);
  assert.ok(miss.notes.some((n) => /outside MarketSmith/i.test(n)));

  const hit = await readKomarMarketSmith('x.png', {
    dateKey: '20221119',
    frameSize: { width: 1920, height: 1080 },
  });
  assert.equal(hit.era, 'A');
  assert.ok(hit.region);
  assert.equal(hit.rows.length, 0);
  assert.ok(hit.notes.some((n) => /not wired/i.test(n)));
});

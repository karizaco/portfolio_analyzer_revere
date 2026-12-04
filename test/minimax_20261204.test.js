'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculatePerformance } = require('../src/analysis/calculatePerformance');

function makePriceProvider() {
  return {
    async getPositionPrices(row) {
      const markDate = row.mark_date || row.entry_date;
      return {
        entryPrice: 100,
        entryPriceDate: row.entry_date,
        exitPrice: undefined,
        exitPriceDate: undefined,
        markDate,
        markPrice: 100,
        markPriceDate: markDate,
        priceSource: 'test',
        priceStatus: 'ok'
      };
    },
    async getPricePoint() {
      return { price: 100 };
    }
  };
}

test('baseline positions survive a metrics-only snapshot that sorts before the first holdings snapshot', async () => {
  const snapshots = [
    {
      as_of_date: '2026-01-01',
      sequence: 1,
      source_file: 'metrics-only.png',
      gro_holdings: [],
      gro_metric_scalar: '10',
      turbo_holdings: []
    },
    {
      as_of_date: '2026-01-05',
      sequence: 1,
      source_file: 'holdings.png',
      gro_holdings: ['AAPL'],
      gro_metric_scalar: '11',
      turbo_holdings: []
    }
  ];

  const result = await calculatePerformance({
    actionReviewRows: [],
    actionRows: [],
    events: [],
    priceProvider: makePriceProvider(),
    snapshots,
    whiteboardReviewRows: [],
    whiteboardRows: []
  });

  const groRows = result.positionRows.filter((row) => row.portfolio === 'GRO');
  assert.equal(groRows.length, 1, 'expected one baseline lifecycle for AAPL');
  assert.equal(groRows[0].entry_date, '2026-01-05');

  const curve = result.curveRows.filter((row) => row.portfolio === 'GRO');
  const baselineCurve = curve.find((row) => row.as_of_date === '2026-01-05');
  assert.ok(baselineCurve, 'expected a curve row for the holdings snapshot');
  assert.equal(
    baselineCurve.open_positions,
    1,
    'the baseline position must be carried in the curve at its own snapshot date'
  );
});

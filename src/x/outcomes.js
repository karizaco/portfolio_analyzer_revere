'use strict';

/**
 * X claim outcomes vs SPY (Phase 9).
 * Reuses Sevcik scoring primitives; pure when prices are injected.
 */

const {
  scoreSignalOutcome,
  summarizeOutcomes,
  toIsoDate,
  simpleReturn,
  directionHit,
  alignedReturn,
} = require('../sevcik/outcomeAnalysis');

const PARSER_VERSION = 'x-outcomes-1';

/**
 * @param {object} claim - x_signals row shape
 * @param {object} prices - { entry, day, week, month, spyEntry, spyWeek, spyMonth }
 */
function scoreClaimOutcome(claim, prices = {}) {
  const base = scoreSignalOutcome({
    ...claim,
    bias: claim.bias,
    ticker: claim.ticker,
    claim_kind: claim.claim_kind || 'forward',
    upload_date: (claim.as_of_date || '').replace(/-/g, ''),
    event_date: claim.as_of_date,
    evidence_text: claim.evidence_text || '',
  }, {
    entry: prices.entry,
    week: prices.week != null ? prices.week : prices.day,
    month: prices.month,
    meta: prices.meta || {},
  });

  const spy1w = simpleReturn(prices.spyEntry, prices.spyWeek);
  const spy1m = simpleReturn(prices.spyEntry, prices.spyMonth);
  const ret1w = base.return_1w;
  const excess1w = (ret1w != null && spy1w != null) ? Number((ret1w - spy1w).toFixed(6)) : null;
  const excess1m = (base.return_1m != null && spy1m != null)
    ? Number((base.return_1m - spy1m).toFixed(6))
    : null;

  return {
    ...base,
    source: 'x',
    handle: claim.handle || '',
    post_id: claim.post_id || '',
    parser_version: PARSER_VERSION,
    spy_return_1w: spy1w == null ? null : Number(spy1w.toFixed(6)),
    spy_return_1m: spy1m == null ? null : Number(spy1m.toFixed(6)),
    excess_return_1w: excess1w,
    excess_return_1m: excess1m,
    live_vs_backfill: claim.ingest_route || claim.route || 'unknown',
  };
}

function scoreClaims(claims, priceAt) {
  return (claims || []).map((claim) => {
    const date = toIsoDate(claim.as_of_date || claim.posted_at || '');
    const entry = typeof priceAt === 'function' ? priceAt(claim.ticker, date) : null;
    const week = typeof priceAt === 'function' ? priceAt(claim.ticker, shift(date, 5)) : null;
    const month = typeof priceAt === 'function' ? priceAt(claim.ticker, shift(date, 21)) : null;
    const spyEntry = typeof priceAt === 'function' ? priceAt('SPY', date) : null;
    const spyWeek = typeof priceAt === 'function' ? priceAt('SPY', shift(date, 5)) : null;
    const spyMonth = typeof priceAt === 'function' ? priceAt('SPY', shift(date, 21)) : null;
    return scoreClaimOutcome(claim, {
      entry, week, month, spyEntry, spyWeek, spyMonth,
    });
  });
}

function shift(iso, days) {
  if (!iso || iso.length < 10) return '';
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function aggregateByHandle(outcomes) {
  const by = new Map();
  for (const row of outcomes || []) {
    const key = row.handle || '(unknown)';
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(row);
  }
  const out = [];
  for (const [handle, rows] of by) {
    const summary = summarizeOutcomes(rows, { label: handle });
    out.push({ handle, ...summary, n: rows.length });
  }
  return out.sort((a, b) => b.n - a.n);
}

module.exports = {
  PARSER_VERSION,
  scoreClaimOutcome,
  scoreClaims,
  aggregateByHandle,
  shift,
};

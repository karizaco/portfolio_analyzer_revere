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

const PARSER_VERSION = 'x-outcomes-2';

function isScorableClaim(claim = {}) {
  const kind = claim.claim_kind || 'forward';
  return kind === 'forward' && (claim.bias === 'bullish' || claim.bias === 'bearish');
}

/**
 * @param {object} claim - x_signals row shape
 * @param {object} prices - { entry, day, week, month, spyEntry, spyWeek, spyMonth }
 */
function scoreClaimOutcome(claim, prices = {}) {
  const row = claim || {};
  const scorable = isScorableClaim(row);
  const scorePrices = scorable ? prices : {};
  const base = scoreSignalOutcome({
    ...row,
    bias: row.bias,
    ticker: row.ticker,
    claim_kind: row.claim_kind || 'forward',
    upload_date: (row.as_of_date || '').replace(/-/g, ''),
    event_date: row.as_of_date,
    evidence_text: row.evidence_text || '',
  }, {
    entry: scorePrices.entry,
    week: scorePrices.week != null ? scorePrices.week : scorePrices.day,
    month: scorePrices.month,
    meta: scorePrices.meta || {},
  });

  const spy1w = simpleReturn(scorePrices.spyEntry, scorePrices.spyWeek);
  const spy1m = simpleReturn(scorePrices.spyEntry, scorePrices.spyMonth);
  const ret1w = base.return_1w;
  const excess1w = (ret1w != null && spy1w != null) ? Number((ret1w - spy1w).toFixed(6)) : null;
  const excess1m = (base.return_1m != null && spy1m != null)
    ? Number((base.return_1m - spy1m).toFixed(6))
    : null;

  return {
    ...base,
    source: 'x',
    handle: row.handle || '',
    post_id: row.post_id || '',
    is_prediction: scorable ? base.is_prediction : 0,
    parser_version: PARSER_VERSION,
    spy_return_1w: spy1w == null ? null : Number(spy1w.toFixed(6)),
    spy_return_1m: spy1m == null ? null : Number(spy1m.toFixed(6)),
    excess_return_1w: excess1w,
    excess_return_1m: excess1m,
    live_vs_backfill: row.ingest_route || row.route || 'unknown',
  };
}

function scoreClaims(claims, priceAt) {
  return (claims || []).map((claim) => {
    const date = toIsoDate(claim.as_of_date || claim.posted_at || '');
    if (!isScorableClaim(claim)) return scoreClaimOutcome(claim, {});
    if (typeof priceAt !== 'function' || !date) return scoreClaimOutcome(claim, {});

    // Use SPY's cached trading dates as the common calendar. The event date
    // maps to the first available close on or after the post; the horizons
    // are 5 and 21 subsequent sessions, not calendar-day offsets.
    const entryDate = sessionDateAtOffset(priceAt, 'SPY', date, 0);
    const weekDate = entryDate ? sessionDateAtOffset(priceAt, 'SPY', entryDate, 5) : '';
    const monthDate = entryDate ? sessionDateAtOffset(priceAt, 'SPY', entryDate, 21) : '';
    const entry = entryDate ? priceAt(claim.ticker, entryDate) : null;
    const week = weekDate ? priceAt(claim.ticker, weekDate) : null;
    const month = monthDate ? priceAt(claim.ticker, monthDate) : null;
    const spyEntry = entryDate ? priceAt('SPY', entryDate) : null;
    const spyWeek = weekDate ? priceAt('SPY', weekDate) : null;
    const spyMonth = monthDate ? priceAt('SPY', monthDate) : null;
    return scoreClaimOutcome(claim, {
      entry, week, month, spyEntry, spyWeek, spyMonth,
    });
  });
}

/** Return the date at a zero-based offset in available market sessions. */
function sessionDateAtOffset(priceAt, ticker, startDate, offset) {
  if (typeof priceAt !== 'function' || !startDate || !Number.isInteger(offset) || offset < 0) return '';
  let session = 0;
  const maxCalendarDays = Math.max(14, (offset + 1) * 3 + 14);
  for (let day = 0; day <= maxCalendarDays; day += 1) {
    const date = shift(startDate, day);
    if (!date) return '';
    if (!Number.isFinite(priceAt(ticker, date))) continue;
    if (session === offset) return date;
    session += 1;
  }
  return '';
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
  isScorableClaim,
  sessionDateAtOffset,
  aggregateByHandle,
  shift,
};

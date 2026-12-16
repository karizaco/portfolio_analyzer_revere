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

/**
 * The horizons, and they are the CORPUS'S.
 *
 * Every other source is scored at 7 and 30 calendar days
 * (`src/sources/outcomes.js`: HORIZON_1W_DAYS, HORIZON_1M_DAYS). An X
 * call scored on a different horizon is not comparable with any other
 * row in the ledger, and a head-to-head table is exactly where that
 * matters.
 */
const HORIZON_1W_DAYS = 7;
const HORIZON_1M_DAYS = 30;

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
  const ret1m = base.return_1m;
  // THE EXCESS IS ALIGNED, like every other source's.
  //
  // The corpus stores `excess_aligned_1w` as `sign * (tickerReturn -
  // spyReturn)`, where the sign is the DIRECTION of the claim
  // (`tools/analyzeBenzingaOutcomes.js:397` and the same line in every
  // other outcome tool). Without the sign, a BEARISH call that was RIGHT
  // -- the ticker fell while SPY rose -- reads as a NEGATIVE excess, and
  // the column quietly measures the wrong thing.
  const sign = row.bias === 'bullish' ? 1 : row.bias === 'bearish' ? -1 : 0;
  const excess1w = (ret1w != null && spy1w != null && sign !== 0)
    ? Number((sign * (ret1w - spy1w)).toFixed(6))
    : null;
  const excess1m = (ret1m != null && spy1m != null && sign !== 0)
    ? Number((sign * (ret1m - spy1m)).toFixed(6))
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
    excess_aligned_1w: excess1w,
    excess_aligned_1m: excess1m,
    live_vs_backfill: row.ingest_route || row.route || 'unknown',
  };
}

function scoreClaims(claims, priceAt) {
  return (claims || []).map((claim) => {
    const date = toIsoDate(claim.as_of_date || claim.posted_at || '');
    if (!isScorableClaim(claim)) return scoreClaimOutcome(claim, {});
    if (typeof priceAt !== 'function' || !date) return scoreClaimOutcome(claim, {});

    // Use SPY's cached trading dates as the common calendar. The event date
    // maps to the first available close on or after the post -- a tweet on
    // Saturday is traded on Monday -- and that close is the entry.
    //
    // THE HORIZONS ARE THE CORPUS'S: 7 and 30 CALENDAR DAYS.
    //
    // This used to be 5 and 21 SUBSEQUENT SESSIONS, which is not the same
    // thing: a trading session is 7 calendar days on average but not
    // exactly, and 21 sessions is 29 calendar days on average but not
    // exactly. Every other source in this corpus is scored on 7 and 30
    // calendar days (`src/sources/outcomes.js`, `src/analysis/`), so an
    // X claim scored on a different horizon is not comparable with any
    // other row in the ledger.
    //
    // Measured on Keith McCullough's 371 forward claims (2026-12-16), the
    // horizon moves the answer more than the source does: the excess over
    // SPY runs +0.66 pp at 7 days (95 % CI -0.29 to +1.60) and +2.03 pp
    // at 21 days (0.48 to 3.59). So the horizon is stated with the
    // number, every time.
    const entryDate = sessionDateAtOffset(priceAt, 'SPY', date, 0);
    const weekDate = entryDate ? sessionDateOnOrBefore(priceAt, 'SPY', calendarDateAfter(entryDate, HORIZON_1W_DAYS)) : '';
    const monthDate = entryDate ? sessionDateOnOrBefore(priceAt, 'SPY', calendarDateAfter(entryDate, HORIZON_1M_DAYS)) : '';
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

/**
 * A date, some calendar days after another.
 *
 * @param {string} iso
 * @param {number} days
 * @returns {string}
 */
function calendarDateAfter(iso, days) {
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The last session on or before a date.
 *
 * A horizon of seven CALENDAR days lands on a weekend about one time in
 * seven, and there is no close on a Saturday. The shared price provider
 * resolves a date to the last close on or before it
 * (`src/analysis/priceProvider.js`, `selectPricePoint`), and this does
 * the same thing with the cached closes.
 *
 * @param {Function} priceAt
 * @param {string} ticker
 * @param {string} calendarDate
 * @returns {string}
 */
function sessionDateOnOrBefore(priceAt, ticker, calendarDate) {
  if (typeof priceAt !== 'function' || !calendarDate) return '';
  for (let back = 0; back <= 10; back += 1) {
    const d = new Date(`${calendarDate}T12:00:00Z`);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() - back);
    const iso = d.toISOString().slice(0, 10);
    if (priceAt(ticker, iso) != null) return iso;
  }
  return '';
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
  HORIZON_1M_DAYS,
  HORIZON_1W_DAYS,
  PARSER_VERSION,
  calendarDateAfter,
  scoreClaimOutcome,
  scoreClaims,
  isScorableClaim,
  sessionDateAtOffset,
  sessionDateOnOrBefore,
  aggregateByHandle,
  shift,
};

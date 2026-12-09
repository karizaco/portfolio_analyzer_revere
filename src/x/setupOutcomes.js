'use strict';

/**
 * Score X setups on daily bars: trigger hit, R-multiple (Phase 8.3).
 * Synthetic-friendly — prices injected by the caller.
 */

const { simpleReturn, directionHit, toIsoDate } = require('../sevcik/outcomeAnalysis');

const PARSER_VERSION = 'x-setup-out-1';

/**
 * @param {object} setup
 * @param {object} bars - { entry, triggerDay, week, month, stopHit?, targetHit? }
 */
function scoreSetupBars(setup, bars = {}) {
  const bias = setup.bias || (setup.side === 'short' ? 'bearish' : 'bullish');
  const entry = bars.entry != null ? bars.entry : setup.trigger_price;
  const week = bars.week;
  const month = bars.month;
  const ret1w = simpleReturn(entry, week);
  const ret1m = simpleReturn(entry, month);
  const stop = setup.stop_price;
  const target = setup.target_price;
  let rMultiple = null;
  if (entry != null && stop != null && Math.abs(entry - stop) > 1e-9 && week != null) {
    const risk = Math.abs(entry - stop);
    const move = bias === 'bearish' ? (entry - week) : (week - entry);
    rMultiple = Number((move / risk).toFixed(3));
  }
  return {
    parser_version: PARSER_VERSION,
    post_id: setup.post_id || '',
    handle: setup.handle || '',
    ticker: setup.ticker || '',
    bias,
    as_of_date: toIsoDate(setup.as_of_date || ''),
    state: setup.final_state || setup.state || 'open',
    trigger_price: setup.trigger_price != null ? setup.trigger_price : null,
    stop_price: stop != null ? stop : null,
    target_price: target != null ? target : null,
    entry_price: entry != null ? entry : null,
    return_1w: ret1w == null ? null : Number(ret1w.toFixed(6)),
    return_1m: ret1m == null ? null : Number(ret1m.toFixed(6)),
    hit_1w: directionHit(bias, ret1w),
    hit_1m: directionHit(bias, ret1m),
    r_multiple: rMultiple,
    triggered: Boolean(bars.triggered) || setup.state === 'triggered' || setup.final_state === 'triggered',
  };
}

function scoreSetups(setups, priceAt) {
  return (setups || []).map((setup) => {
    const date = setup.as_of_date || '';
    const entry = setup.trigger_price != null
      ? setup.trigger_price
      : (typeof priceAt === 'function' ? priceAt(setup.ticker, date) : null);
    const week = typeof priceAt === 'function' ? priceAt(setup.ticker, shiftDate(date, 5)) : null;
    const month = typeof priceAt === 'function' ? priceAt(setup.ticker, shiftDate(date, 21)) : null;
    return scoreSetupBars(setup, { entry, week, month });
  });
}

function shiftDate(iso, days) {
  if (!iso || iso.length < 10) return '';
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

module.exports = {
  PARSER_VERSION,
  scoreSetupBars,
  scoreSetups,
  shiftDate,
};

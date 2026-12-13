'use strict';

const { shiftIsoDate } = require('./isoDate');
const { finitePrice } = require('./priceProvider');

/**
 * The prices a claim is scored against.
 *
 * WHAT IT IS
 *
 * The entry price, and the two horizons the corpus scores at, fetched for
 * ONE claim. The horizon guard is the important part: a horizon that has
 * not elapsed yet is NOT a missing price, it is a claim that cannot be
 * scored yet, and the status says so.
 *
 * The prices come back as NUMBERS (or null), which is the shape the
 * scoring engine takes -- a missing price is null, never 0.
 *
 * WHY IT IS HERE
 *
 * The loop was written NINE times -- in the outcome tools of six sources,
 * in the ledger's scorer and in the Discord readings -- and every copy
 * fetched the entry, fetched the two horizons, guarded the horizons that
 * had not elapsed, and joined the three statuses into one string. It is
 * the hottest path in the project: it decides whether a claim is scored
 * at all.
 *
 * Two of the nine did not even have the missing-date branch, and they
 * did not miss it by accident: `shiftIsoDate('')` is '', and `'' <=
 * asOfDate` is TRUE in JavaScript (a string comparison), so they asked
 * the provider for the price of a date that does not exist.
 *
 * @param {object} provider - the price provider (see src/analysis/priceProvider.js)
 * @param {object} claim
 * @param {string} claim.symbol - the Yahoo symbol
 * @param {string} claim.eventDate - YYYY-MM-DD
 * @param {{weekDays:number, monthDays:number, asOfDate:string}} horizons
 * @returns {Promise<{entry:number|null, week:number|null, month:number|null, meta:{status:string}}>}
 */
async function pricesForClaim(provider, { symbol, eventDate, horizons }) {
  if (!eventDate) {
    return { entry: null, week: null, month: null, meta: { status: 'missing_event_date' } };
  }
  const weekDate = shiftIsoDate(eventDate, horizons.weekDays);
  const monthDate = shiftIsoDate(eventDate, horizons.monthDays);
  const entry = await provider.getPricePoint(symbol, eventDate);
  const week = weekDate && weekDate <= horizons.asOfDate
    ? await provider.getPricePoint(symbol, weekDate)
    : { price: '', priceStatus: 'horizon_not_elapsed' };
  const month = monthDate && monthDate <= horizons.asOfDate
    ? await provider.getPricePoint(symbol, monthDate)
    : { price: '', priceStatus: 'horizon_not_elapsed' };
  const status = [entry.priceStatus, week.priceStatus, month.priceStatus]
    .filter((value) => value && !String(value).startsWith('ok'))
    .join('|') || 'ok';
  return {
    entry: finitePrice(entry.price),
    week: finitePrice(week.price),
    month: finitePrice(month.price),
    meta: { status },
  };
}

module.exports = {
  pricesForClaim,
};

'use strict';

/**
 * The dates, in one place.
 *
 * WHY IT IS HERE
 *
 * There were SEVEN copies of `toIsoDate` and two of `shiftIsoDate`, and
 * they did not agree. The corpus writes a date four ways: `YYYYMMDD` (the
 * session dates), `YYYY-MM-DD` (the episode entries), an ISO instant with
 * an offset (the Discord posts), and the occasional empty string.
 *
 * Two of the copies disagreed about the ISO instant:
 *
 *   src/sources/callRow.js     took the first ten characters -- so a
 *                               Discord post's instant became a date.
 *   src/sevcik/outcomeAnalysis.js
 *                               required an EXACT `YYYY-MM-DD` and returned
 *                               '' for the same string -- so the ledger
 *                               kept the call and the outcome scorer
 *                               dropped it, silently, as a row with no
 *                               price.
 *
 * One implementation, one behaviour, and every caller reads it.
 */

/**
 * A date as YYYY-MM-DD, from the shapes the corpus uses.
 *
 * @param {unknown} value
 * @returns {string} '' when there is no date
 */
function toIsoDate(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  if (!text) return '';
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  // An ISO instant carries a time and an offset; the date is the first
  // ten characters.
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  return '';
}

/**
 * A date some days later.
 *
 * @param {string} iso YYYY-MM-DD
 * @param {number} days
 * @returns {string} '' when the date cannot be read
 */
function shiftIsoDate(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

module.exports = {
  shiftIsoDate,
  toIsoDate,
};

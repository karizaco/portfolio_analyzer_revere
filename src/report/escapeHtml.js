'use strict';

/**
 * Escape a value for HTML.
 *
 * WHY IT IS HERE
 *
 * There were SIXTEEN copies of this, in four variants, and two of them
 * did not escape the APOSTROPHE. The HTML in this project is built by
 * string concatenation, so a `'` inside an evidence excerpt or a ticker
 * name lands raw in an attribute -- and the reports are built from the
 * corpus's own words, which contain apostrophes.
 *
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = {
  escapeHtml,
};

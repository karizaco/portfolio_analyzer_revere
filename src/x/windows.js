'use strict';

/**
 * Date windows: the unit of crawl work on BOTH routes.
 *
 * WHY WINDOWS
 *
 * Neither route can walk an account's whole history in one go. The API's
 * user timeline stops at the 3,200 newest posts, so a backfill uses
 * full-archive search with a date range; the web profile stops scrolling
 * early, so the browser uses the search page with since:/until:. Cutting
 * the history into windows makes every crawl RESUMABLE (a window remembers
 * its pagination token and its state) and AUDITABLE (a window is complete or
 * it is not), and it lets one route finish a window the other could not.
 *
 * Window ends are EXCLUSIVE ISO dates: [2025-01-01, 2025-02-01).
 */

const { normalizeHandle } = require('./postRecord');

/**
 * The API queries, one per kind of own post the policy keeps.
 *
 * Splitting them is the cost lever: `from:h` alone would also return (and
 * bill) every reply to somebody else, which the policy then throws away.
 *
 * `from:` takes the numeric user id (it survives a rename), but `to:` MUST
 * take the HANDLE. Measured 2026-11-21 on @RedDogT3, October 2026:
 * `from:455824771 is:reply to:455824771` counted 0, while
 * `from:RedDogT3 is:reply to:RedDogT3` counted 8 (of 48 replies in all).
 * X's docs say `to:` accepts an id; it silently matches nothing. Every
 * tweetstorm would have been lost, for all four accounts, without an error.
 *
 * @type {{[kind: string]: (from: string, handle?: string) => string}}
 */
const API_QUERY_KINDS = {
  originals: (from) => `from:${from} -is:retweet -is:reply`,
  self_replies: (from, handle) => `from:${from} is:reply to:${normalizeHandle(handle || from)}`,
};

/** The browser uses one search per window; the importer applies the policy. */
const BROWSER_QUERY_KIND = 'all_own';

/**
 * The browser's search queries, by query kind.
 *
 * `all_own` is every post of the account, and its replies to OTHER people
 * come with it -- the importer then drops them (the reply policy). That
 * costs search allowance for posts that are thrown away: measured on
 * @BoujeeFinances (2026-11-22), 1,205 of 1,448 own posts in five weeks
 * were replies to others, 83 %.
 *
 * The SPLIT queries ask only for what is kept, the way the API route
 * does: the originals (quotes included, replies excluded) and the
 * account's replies to ITSELF -- its threads. `to:` takes the HANDLE:
 * `to:<numeric id>` silently matches nothing (measured 2026-11-21).
 */
const BROWSER_SPLIT_KINDS = ['originals', 'self_replies'];
const BROWSER_QUERIES = {
  all_own: (h) => `from:${h}`,
  originals: (h) => `from:${h} -filter:replies`,
  self_replies: (h) => `from:${h} filter:replies to:${h}`,
};

/**
 * The expected count over which a browser window is split.
 *
 * A long scroll is where the challenges and the rate limits bite, so a
 * dense window is cut into shorter ones. The plan's figure is "about
 * 400 posts".
 */
const DENSE_WINDOW_POSTS = 400;

function toDate(value) {
  const text = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`not a date: ${value}`);
  const parsed = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    throw new Error(`not a date: ${value}`);
  }
  return text;
}

function addUnit(isoDate, unit) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (unit === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1, 0, 1);
  else if (unit === 'month') d.setUTCMonth(d.getUTCMonth() + 1, 1);
  else if (unit === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else if (unit === 'day') d.setUTCDate(d.getUTCDate() + 1);
  else throw new Error(`unknown unit ${unit}`);
  return d.toISOString().slice(0, 10);
}

function alignStart(isoDate, unit) {
  if (unit === 'year') return `${isoDate.slice(0, 4)}-01-01`;
  if (unit === 'month') return `${isoDate.slice(0, 7)}-01`;
  if (unit === 'week') {
    const d = new Date(`${isoDate}T00:00:00Z`);
    const daysSinceMonday = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - daysSinceMonday);
    return d.toISOString().slice(0, 10);
  }
  return isoDate;
}

/**
 * Split [since, until) into calendar-aligned windows, newest first.
 *
 * @param {object} options
 * @param {string} options.since - ISO date (inclusive)
 * @param {string} options.until - ISO date (exclusive)
 * @param {'year'|'month'|'week'|'day'} [options.unit]
 * @returns {Array<{start: string, end: string}>}
 */
function planWindows(options) {
  const since = toDate(options.since);
  const until = toDate(options.until);
  const unit = options.unit || 'month';
  if (since >= until) return [];
  const out = [];
  let cursor = alignStart(since, unit);
  while (cursor < until) {
    const next = addUnit(cursor, unit);
    out.push({ start: cursor < since ? since : cursor, end: next > until ? until : next });
    cursor = next;
  }
  return out.reverse();
}

/**
 * Split one window into smaller ones (a dense month becomes weeks).
 *
 * @param {{start: string, end: string}} window
 * @param {'week'|'day'} unit
 * @returns {Array<{start: string, end: string}>}
 */
function splitWindow(window, unit = 'week') {
  return planWindows({ since: window.start, until: window.end, unit });
}

/**
 * The browser search URL for a window. The window is widened by one day on
 * each side, because X does not document the timezone of since:/until:;
 * duplicates are removed by post id.
 *
 * @param {string} handle
 * @param {{start: string, end: string}} window
 * @returns {string}
 */
function browserSearchUrl(handle, window, kind = BROWSER_QUERY_KIND) {
  const h = normalizeHandle(handle);
  const since = shift(window.start, -1);
  const until = shift(window.end, 1);
  const build = BROWSER_QUERIES[kind];
  if (!build) throw new Error(`unknown browser query kind: ${kind}`);
  const query = `${build(h)} since:${since} until:${until}`;
  return `https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query&f=live`;
}

function shift(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The parts of [start, end) that no existing window already covers.
 *
 * WHY THIS EXISTS
 *
 * A window is the unit of work and a COMPLETE window is never crawled
 * again. So a re-plan must be REDUCED to the part that is not covered
 * yet -- otherwise extending the end of a backfill by one day creates a
 * NEW window for the whole period, and the crawler re-reads (and
 * re-bills) every post in it. The API costs $0.005 a post, so "re-plan
 * tomorrow" is not a free operation.
 *
 * The covered ranges are the ranges of the windows that already exist for
 * the account and the query kind -- complete ones AND the ones still in
 * progress, because a window being resumed is covering its own range.
 *
 * @param {Array<{start: string, end: string}>} existing
 * @param {string} start
 * @param {string} end
 * @returns {Array<{start: string, end: string}>}
 */
function uncoveredRanges(existing, start, end) {
  if (!(start < end)) return [];
  const ranges = (existing || [])
    .filter((range) => range && range.start < range.end)
    .map((range) => ({ start: range.start, end: range.end }))
    .sort((a, b) => (a.start < b.start ? -1 : (a.start > b.start ? 1 : 0)));
  const out = [];
  let cursor = start;
  for (const range of ranges) {
    if (range.end <= cursor) continue;
    if (range.start >= end) break;
    if (range.start > cursor) out.push({ start: cursor, end: range.start < end ? range.start : end });
    if (range.end > cursor) cursor = range.end;
    if (cursor >= end) break;
  }
  if (cursor < end) out.push({ start: cursor, end });
  return out.filter((range) => range.start < range.end);
}

/**
 * The posts a window is expected to hold, from a density in posts a day.
 *
 * The browser route has no count endpoint, so its expected count comes
 * from the density of the windows around it -- the only estimate there
 * is.
 *
 * @param {{start: string, end: string}} window
 * @param {number} postsPerDay
 * @returns {number|null}
 */
function expectedForDensity(window, postsPerDay) {
  const days = (Date.parse(`${window.end}T00:00:00Z`) - Date.parse(`${window.start}T00:00:00Z`)) / 86400000;
  if (!(days > 0)) return null;
  return Math.round(postsPerDay * days);
}

/**
 * Split the windows whose expected count is over the threshold.
 *
 * A long scroll is where the challenges and the rate limits bite, so a
 * dense window is cut into shorter ones. The threshold is the plan's:
 * about 400 posts.
 *
 * @param {Array<{start: string, end: string}>} plan
 * @param {object} options
 * @param {number} [options.postsPerDay] - 0 means "no estimate", and nothing is split
 * @param {number} [options.threshold]
 * @param {'week'|'day'} [options.unit]
 * @returns {Array<{start: string, end: string}>}
 */
function splitDenseWindows(plan, options = {}) {
  const postsPerDay = Number(options.postsPerDay) || 0;
  const threshold = Number.isFinite(options.threshold) ? options.threshold : 400;
  const unit = options.unit || 'week';
  if (!(postsPerDay > 0)) return plan;
  const out = [];
  for (const window of plan) {
    const expected = expectedForDensity(window, postsPerDay);
    if (expected === null || expected <= threshold) {
      out.push(window);
      continue;
    }
    out.push(...splitWindow(window, unit));
  }
  return out;
}

/**
 * Is a window complete? (The rule both routes share.)
 *
 * THREE THINGS MUST HOLD
 *
 * 1. The route reached the window's NATURAL END -- the API ran out of
 *    pages, the browser scrolled past the window's start.
 * 2. NO STOP SIGNAL was raised. ANY stop reason means the window is not
 *    complete: only a list of five known reasons used to be treated as
 *    stops, so a reason outside that list (`no_graphql`, `selector_drift`,
 *    `x_error_page`) could still yield a "complete" window -- and a
 *    window that is complete is never crawled again.
 * 3. The seen count AGREES with the expected count, when one is known.
 *    The agreement is TWO-SIDED: a shortfall means posts were missed, and
 *    a surplus means the count and the crawl disagree about the window.
 *    Both are a reason to look again.
 *
 * @param {object} input
 * @param {'api'|'browser'|'agent'} input.route
 * @param {boolean} input.reachedEnd - API: no next page; browser: scrolled past the window start
 * @param {string} [input.stopReason] - any stop signal means NOT complete
 * @param {number} input.seen
 * @param {number|null} [input.expected] - from the counts endpoint, when known
 * @param {number} [input.tolerance] - allowed disagreement, as a fraction
 * @returns {'complete'|'partial'|'blocked'}
 */
function windowVerdict(input) {
  if (input.stopReason) {
    // A stop that still reached the end is 'partial'; one that did not is
    // 'blocked', so a caller can tell "we stopped early" from "we stopped
    // at the boundary".
    return input.reachedEnd ? 'partial' : 'blocked';
  }
  if (!input.reachedEnd) return 'partial';
  if (Number.isFinite(input.expected) && input.expected > 0) {
    const tolerance = Number.isFinite(input.tolerance) ? input.tolerance : 0.02;
    const drift = Math.abs(input.seen - input.expected);
    if (drift > input.expected * tolerance) return 'partial';
  }
  return 'complete';
}

module.exports = {
  API_QUERY_KINDS,
  BROWSER_QUERIES,
  BROWSER_QUERY_KIND,
  BROWSER_SPLIT_KINDS,
  DENSE_WINDOW_POSTS,
  addUnit,
  browserSearchUrl,
  expectedForDensity,
  planWindows,
  shift,
  splitDenseWindows,
  splitWindow,
  uncoveredRanges,
  windowVerdict,
};

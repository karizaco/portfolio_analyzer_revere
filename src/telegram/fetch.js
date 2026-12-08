'use strict';

/**
 * Fetch a Telegram channel's public preview.
 *
 * WHY A PLAIN GET
 *
 * The preview needs no login, no token and no cookie, so there is nothing
 * to store and nothing to expire. It is also the only read Telegram offers
 * without an account, and it is what a browser shows when a channel link
 * is opened in public mode.
 *
 * THE PACING
 *
 * One GET per page, and a pause between pages. The preview is a page of
 * HTML, twenty posts at a time, and walking a channel's history is dozens
 * of them. The pause is the difference between reading a channel and
 * hammering one.
 */

const { channelUrl } = require('./channel');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const REQUEST_TIMEOUT_MS = 25000;

/**
 * The pause between two preview requests, in milliseconds.
 */
const REQUEST_PAUSE_MS = 1500;

/**
 * Fetch one preview page.
 *
 * @param {string} handle - without the leading @
 * @param {object} [options]
 * @param {string} [options.before] - the cursor of the page to fetch
 * @returns {Promise<{status: number, html: string}>}
 */
async function fetchPreview(handle, options = {}) {
  const base = channelUrl(handle);
  const url = options.before ? `${base}?before=${encodeURIComponent(options.before)}` : base;
  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`telegram preview returned HTTP ${response.status} for ${url}`);
  const type = String(response.headers.get('content-type') || '');
  if (!type.includes('text/html')) throw new Error(`unexpected content type from telegram: ${type}`);
  return { status: response.status, html: await response.text() };
}

/**
 * Wait, so that a walk over a channel's history is not a burst.
 *
 * @param {number} [ms]
 * @returns {Promise<void>}
 */
function pause(ms = REQUEST_PAUSE_MS) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  REQUEST_PAUSE_MS,
  REQUEST_TIMEOUT_MS,
  USER_AGENT,
  fetchPreview,
  pause,
};

'use strict';

/**
 * Read the StockTwits API from a browser.
 *
 * WHY A BROWSER AND NOT A FETCH
 *
 * Measured 2026-12-08: `api.stocktwits.com` answers a plain HTTP GET with
 * HTTP 403 and a Cloudflare challenge page -- "Just a moment...". The same
 * URL, asked from INSIDE a page the browser has already loaded, answers
 * HTTP 200 with the JSON, because the browser holds the clearance cookie
 * the challenge set.
 *
 * So the reader loads a StockTwits page once and then asks for the API from
 * that page's context. The alternative -- a Cloudflare-circumvention
 * library -- is a dependency the project does not have and a moving part
 * that breaks without warning.
 *
 * THE CONTEXT IS SHARED
 *
 * One browser serves the whole run: the clearance is paid for once and
 * every symbol is read from the same page. A browser per symbol would be
 * slow and would hammer the site.
 */

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const API_BASE = 'https://api.stocktwits.com/api/2/streams/symbol/';
const SITE_BASE = 'https://stocktwits.com/';

const PAGE_TIMEOUT_MS = 60000;
const API_TIMEOUT_MS = 30000;

/**
 * The pause between two symbols, in milliseconds.
 */
const SYMBOL_PAUSE_MS = 1200;

/**
 * Open a browser and run a function inside a StockTwits page.
 *
 * @param {(page: import('playwright').Page) => Promise<unknown>} fn
 * @returns {Promise<unknown>}
 */
async function withStockTwitsPage(fn) {
  // eslint-disable-next-line global-require
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ userAgent: USER_AGENT, locale: 'en-US' });
    const page = await context.newPage();
    // The clearance cookie is set by loading the site; the API answers only
    // after it exists.
    await page.goto(SITE_BASE, { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT_MS });
    const result = await fn(page);
    await context.close();
    return result;
  } finally {
    await browser.close();
  }
}

/**
 * The URL of a symbol's stream.
 *
 * `filter` is the PLATFORM'S OWN SENTIMENT FILTER, and it is how the
 * platform's label is obtained. Measured 2026-12-08: the v2 payload does
 * NOT carry a `sentiment` field on a message -- but
 * `/streams/symbol/<SYM>.json?filter=bullish` returns only the messages
 * the platform tagged Bullish, and `?filter=bearish` only the Bearish
 * ones. The filter IS the label.
 *
 * `max` walks BACK: the payload's `cursor.max` is the OLDEST id on the
 * page, and `?max=<that id>` returns the page BEFORE it. Measured
 * 2026-12-08: `?cursor=<id>` is IGNORED -- it returns the same page -- and
 * `?limit=` is ignored too, so the window is 30 messages a page.
 *
 * @param {string} symbol
 * @param {object} [options]
 * @param {string} [options.filter] - 'bullish' | 'bearish'
 * @param {string|number} [options.max] - the oldest id of the current page
 * @returns {string}
 */
function streamUrl(symbol, options = {}) {
  const query = [];
  if (options.filter) query.push(`filter=${encodeURIComponent(options.filter)}`);
  if (options.max) query.push(`max=${encodeURIComponent(options.max)}`);
  return `${API_BASE}${encodeURIComponent(symbol)}.json${query.length ? `?${query.join('&')}` : ''}`;
}

/**
 * The symbol's stream, as the API serves it.
 *
 * @param {import('playwright').Page} page
 * @param {string} symbol
 * @param {object} [options]
 * @param {string} [options.filter] - 'bullish' | 'bearish'
 * @param {string|number} [options.max] - the oldest id of the current page
 * @returns {Promise<object>}
 */
async function fetchSymbolStream(page, symbol, options = {}) {
  const result = await page.evaluate(async ({ url, timeout }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, { headers: { accept: 'application/json' }, signal: controller.signal });
      const text = await response.text();
      if (!response.ok) return { status: response.status, error: text.slice(0, 300) };
      return { status: response.status, json: JSON.parse(text) };
    } catch (error) {
      return { status: 0, error: error.message };
    }
  }, { url: streamUrl(symbol, options), timeout: API_TIMEOUT_MS });

  if (result.error) throw new Error(`stocktwits ${symbol}: ${result.error}`);
  return result.json;
}

/**
 * The symbols StockTwits itself is watching most.
 *
 * @param {import('playwright').Page} page
 * @returns {Promise<object[]>}
 */
async function fetchTrendingSymbols(page) {
  const result = await page.evaluate(async () => {
    try {
      const response = await fetch('https://api.stocktwits.com/api/2/streams/trending.json', { headers: { accept: 'application/json' } });
      if (!response.ok) return [];
      const json = await response.json();
      return json.symbols || [];
    } catch (error) {
      return [];
    }
  });
  return result || [];
}

/**
 * Wait, so a run over many symbols is not a burst.
 *
 * @param {number} [ms]
 * @returns {Promise<void>}
 */
function pause(ms = SYMBOL_PAUSE_MS) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  API_BASE,
  API_TIMEOUT_MS,
  PAGE_TIMEOUT_MS,
  SITE_BASE,
  SYMBOL_PAUSE_MS,
  USER_AGENT,
  fetchSymbolStream,
  fetchTrendingSymbols,
  streamUrl,
  pause,
  withStockTwitsPage,
};



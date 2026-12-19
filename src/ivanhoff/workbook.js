'use strict';

const crypto = require('node:crypto');

const {
  PUBLISHED_BASE_URL,
  PUBLISHED_URL,
} = require('./source');

const USER_AGENT = 'portfolio-analyzer/1.0 (public spreadsheet import)';

function decodeJsString(value) {
  try {
    return JSON.parse('"' + String(value || '').replace(/"/g, '\\"') + '"');
  } catch (_) {
    return String(value || '');
  }
}

/**
 * Read the published workbook's tab metadata.
 *
 * Google publishes the tab list as JavaScript in /pubhtml rather than as a
 * JSON endpoint. GIDs are discovered at runtime because republishing a
 * workbook can change them.
 *
 * @param {string} html
 * @returns {Array<{name: string, gid: string}>}
 */
function discoverSheets(html) {
  const sheets = [];
  const pattern = /items\.push\(\{name:\s*"((?:\\.|[^"\\])*)"[\s\S]*?gid:\s*"(-?\d+)"/g;
  let match;
  while ((match = pattern.exec(String(html || ''))) !== null) {
    const name = decodeJsString(match[1]).trim();
    const gid = String(match[2]);
    if (!name || sheets.some((sheet) => sheet.gid === gid)) continue;
    sheets.push({ name, gid });
  }
  if (!sheets.length) throw new Error('Ivanhoff workbook contains no published sheet metadata');
  return sheets;
}

/**
 * The CSV endpoint for a published-only workbook.
 *
 * The normal /export endpoint is for editable spreadsheet ids. Ivanhoff's
 * link is a /d/e/.../pubhtml link, whose public export is /pub?output=csv.
 *
 * @param {string} gid
 * @returns {string}
 */
function sheetCsvUrl(gid) {
  return `${PUBLISHED_BASE_URL}/pub?output=csv&gid=${encodeURIComponent(String(gid || ''))}`;
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

async function getText(url, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('fetch is unavailable; use Node.js 18 or newer');
  const response = await fetchImpl(url, {
    headers: {
      'user-agent': USER_AGENT,
      accept: options.accept || 'text/plain,text/html;q=0.9,*/*;q=0.8',
    },
    signal: options.signal,
  });
  if (!response || !response.ok) {
    throw new Error(`Ivanhoff request failed: HTTP ${response && response.status != null ? response.status : 'unknown'} ${url}`);
  }
  const contentType = response.headers && typeof response.headers.get === 'function'
    ? String(response.headers.get('content-type') || '')
    : '';
  if (options.expectedContentType && contentType
      && !contentType.toLowerCase().includes(options.expectedContentType)) {
    throw new Error(`Ivanhoff response was ${contentType}, expected ${options.expectedContentType}: ${url}`);
  }
  return response.text();
}

/**
 * Fetch the workbook tab list and each tab's public CSV.
 *
 * @param {object} [options]
 * @returns {Promise<{workbookUrl: string, sheets: Array<object>}>
 */
async function fetchWorkbook(options = {}) {
  const workbookUrl = options.workbookUrl || PUBLISHED_URL;
  const html = await getText(workbookUrl, {
    ...options, accept: 'text/html', expectedContentType: 'text/html',
  });
  const discovered = discoverSheets(html);
  const wanted = options.sheetName ? String(options.sheetName).toLowerCase() : '';
  const selected = wanted
    ? discovered.filter((sheet) => sheet.name.toLowerCase() === wanted)
    : discovered;
  if (wanted && !selected.length) throw new Error(`Ivanhoff workbook has no sheet named ${options.sheetName}`);

  const limit = Number(options.limit) > 0 ? Number(options.limit) : 0;
  const sheets = [];
  for (const sheet of selected.slice(0, limit || selected.length)) {
    // The workbook is small, but serial fetches keep the public endpoint
    // polite and make a run reproducible.
    // eslint-disable-next-line no-await-in-loop
    const csvText = await getText(sheetCsvUrl(sheet.gid), {
      ...options, accept: 'text/csv', expectedContentType: 'text/csv',
    });
    if (/^\s*<!doctype\s+html/i.test(csvText)) {
      throw new Error(`Ivanhoff CSV endpoint returned HTML for sheet ${sheet.name}`);
    }
    sheets.push({
      ...sheet,
      csv_url: sheetCsvUrl(sheet.gid),
      csv_text: csvText,
      csv_sha256: sha256(csvText),
    });
  }
  return { workbookUrl, sheets };
}

module.exports = {
  discoverSheets,
  fetchWorkbook,
  getText,
  sha256,
  sheetCsvUrl,
};

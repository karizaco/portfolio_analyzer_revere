'use strict';

/**
 * Resolve non-US standing-watchlist rows to SA-usable symbols.
 *
 * Prefer OTC/ADR tickers when SA's US symbol API is the fetch path.
 * Strategy:
 *   1. Known manual map (config/sa_global_to_otc.json) when present
 *   2. Live SA search/symbol endpoints for the local symbol / company slug
 */

const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('./client');
const { loadStandingWatchlist } = require('./watchlist');

const ROOT = path.resolve(__dirname, '../..');
const MAP_PATH = path.join(ROOT, 'config', 'sa_global_to_otc.json');

function loadManualMap() {
  if (!fs.existsSync(MAP_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Try to resolve one global row to a US/OTC SA slug.
 *
 * @param {import('./client').createClient extends Function ? any : any} client
 * @param {{exchange:string, symbol:string}} row
 */
async function resolveGlobalSymbol(client, row) {
  const key = `${row.exchange}:${row.symbol}`;
  const manual = loadManualMap();
  if (manual[key]) return { saSymbol: manual[key], method: 'manual', key };
  if (manual[row.symbol]) return { saSymbol: manual[row.symbol], method: 'manual_symbol', key };

  // Try the bare symbol (sometimes already the ADR: BYDDY, IMPUY…)
  let r = await client.api(`/api/v3/symbols/${encodeURIComponent(row.symbol.toLowerCase())}`);
  if (r.ok && r.json && r.json.data && r.json.data.attributes) {
    const slug = r.json.data.attributes.slug || row.symbol;
    return { saSymbol: String(slug).toUpperCase(), method: 'direct_symbol', key };
  }

  // Search endpoint variants
  for (const q of [row.symbol, `${row.exchange} ${row.symbol}`]) {
    for (const pathTry of [
      `/api/v3/searches?filter[query]=${encodeURIComponent(q)}&page[size]=5`,
      `/api/v3/symbols?filter[query]=${encodeURIComponent(q)}&page[size]=5`,
    ]) {
      r = await client.api(pathTry);
      if (!r.ok || !r.json) continue;
      const data = Array.isArray(r.json.data) ? r.json.data : [];
      for (const hit of data) {
        const attrs = hit.attributes || {};
        const slug = (attrs.slug || attrs.name || '').toUpperCase();
        const exch = String(attrs.exchange || attrs.exchangeName || '').toUpperCase();
        if (!slug) continue;
        // Prefer OTC / NYSE / NASDAQ hits
        if (/OTC|NASDAQ|NYSE|AMEX|ARCA/.test(exch) || !exch) {
          return { saSymbol: slug, method: `search:${pathTry.split('?')[0]}`, key, exchange: exch };
        }
      }
      if (data[0]) {
        const attrs = data[0].attributes || {};
        const slug = (attrs.slug || attrs.name || '').toUpperCase();
        if (slug) return { saSymbol: slug, method: 'search_first', key };
      }
    }
  }
  return { saSymbol: '', method: 'unresolved', key };
}

/**
 * Build OTC/ADR map for all global standing-watchlist rows.
 *
 * @param {object} [options]
 */
async function buildGlobalOtcMap(options = {}) {
  const client = createClient({ cookiesPath: options.cookiesPath });
  const wl = loadStandingWatchlist(options.filePath);
  const sleepMs = options.sleepMs || 500;
  const out = { ...(options.merge === false ? {} : loadManualMap()) };
  const report = [];
  for (const row of wl.globalRows) {
    const res = await resolveGlobalSymbol(client, row);
    report.push({ ...row, ...res });
    if (res.saSymbol) out[`${row.exchange}:${row.symbol}`] = res.saSymbol;
    await new Promise((r) => setTimeout(r, sleepMs));
  }
  return { map: out, report };
}

module.exports = {
  MAP_PATH,
  loadManualMap,
  resolveGlobalSymbol,
  buildGlobalOtcMap,
};

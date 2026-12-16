'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Read the POSITIONS of the copy traders, with the stored session.
//
// eToro's portfolio is behind a login, so this uses the session the login
// tool stored (`npm run etoro:login`).
//
// THE RAW PAYLOAD IS SAVED
//
// The portfolio is a React page that fetches its data from an API the
// logged-in session is allowed to call. Which endpoint carries the
// positions is not written down anywhere, so this tool CAPTURES every JSON
// response the page makes, writes them next to the data, and reads the
// positions out of the one that carries them.
//
// That is deliberate: a parser written against a payload nobody has seen
// is a guess, and a guess that cannot be checked is not a measurement.
// The captured payload is there so the parse can be CHECKED, and tightened
// against what the platform actually serves.
//
// Usage:
//   node tools/fetchEToroPositions.js
//   node tools/fetchEToroPositions.js --username marineladobreva --json

const fs = require('node:fs');
const path = require('node:path');

const { USER_AGENT, readSession } = require('../src/copytrading/etoro');
const { usernames } = require('../src/copytrading/sources');
const { openCatalog, savePositions } = require('../src/copytrading/store');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'copytrading', 'raw');

const PARSER_VERSION = 'etoro-positions-1';

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  only: (readFlag('--username') || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  json: argv.includes('--json'),
};

/**
 * The positions in a captured payload.
 *
 * The shape is not documented, so the reader looks for the OBJECT that
 * carries a ticker and a weight, rather than for a fixed path.
 *
 * @param {unknown} payload
 * @returns {object[]}
 */
function findPositions(payload) {
  const out = [];
  const seen = new Set();

  const walk = (node, depth) => {
    if (depth > 8 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    const ticker = String(node.symbol || node.ticker || node.instrumentSymbol || '').toUpperCase();
    const hasWeight = node.weight !== undefined || node.equity !== undefined
      || node.percentage !== undefined || node.allocations !== undefined;
    if (ticker && hasWeight) {
      const key = `${ticker}|${node.since || node.openedAt || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          ticker,
          name: String(node.name || node.instrumentName || ''),
          state: String(node.state || node.positionState || ''),
          side: String(node.side || (node.isBuy ? 'long' : '') || ''),
          weight_pct: numberOf(node.weight ?? node.equity ?? node.percentage),
          open_price: numberOf(node.openPrice ?? node.price ?? node.currentPrice),
          close_price: numberOf(node.closePrice ?? node.sellPrice),
          pnl_pct: numberOf(node.netPnlPercentage ?? node.pnlPercentage ?? node.profitPercentage),
          opened_at: String(node.since || node.openedAt || ''),
          evidence_text: JSON.stringify(node).slice(0, 400),
          parser_version: PARSER_VERSION,
        });
      }
    }
    for (const value of Object.values(node)) walk(value, depth + 1);
  };

  walk(payload, 0);
  return out;
}

/**
 * A number, or null.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function numberOf(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function main() {
  const session = readSession();
  if (!session) {
    console.error('No eToro session found. Run `npm run etoro:login` first.');
    process.exit(1);
  }

  // eslint-disable-next-line global-require
  const { chromium } = require('playwright');
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const wanted = options.only.length ? options.only : usernames();
  const summary = [];

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ storageState: session, userAgent: USER_AGENT, locale: 'en-US' });
    const page = await context.newPage();
    const captured = [];
    page.on('response', async (response) => {
      const url = response.url();
      if (!/etoro\.com\/api\//.test(url)) return;
      const type = String(response.headers()['content-type'] || '');
      if (!type.includes('json')) return;
      try {
        captured.push({ url: url.replace('https://www.etoro.com', ''), body: await response.json() });
      } catch (error) {
        // A body that is not JSON is not worth capturing.
      }
    });

    for (const username of wanted) {
      captured.length = 0;
      try {
        await page.goto(`https://www.etoro.com/people/${username}/portfolio`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForTimeout(6000);
      } catch (error) {
        summary.push({ username, status: 'error', reason: error.message, positions: 0 });
        continue;
      }

      fs.mkdirSync(RAW_DIR, { recursive: true });
      const rawFile = path.join(RAW_DIR, `${username}.json`);
      fs.writeFileSync(rawFile, JSON.stringify(captured, null, 2), 'utf8');

      const positions = [];
      const seen = new Set();
      for (const entry of captured) {
        for (const position of findPositions(entry.body)) {
          if (seen.has(position.ticker)) continue;
          seen.add(position.ticker);
          positions.push(position);
        }
      }

      const observedAt = new Date().toISOString();
      if (positions.length) {
        const asOf = observedAt.slice(0, 10);
        savePositions(db, username, positions.map((position) => ({ ...position, as_of_date: asOf })), observedAt);
      }
      summary.push({
        username,
        status: positions.length ? 'ok' : 'empty',
        reason: positions.length ? '' : 'no position object was found in the captured payloads',
        positions: positions.length,
        captured: captured.length,
        raw: rawFile,
      });
    }
    await context.close();
  } finally {
    await browser.close();
  }

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    for (const row of summary) {
      console.log(`${row.username.padEnd(18)} ${String(row.status).padEnd(8)} positions=${row.positions} captured=${row.captured}`);
      if (row.reason) console.log(`    ${row.reason}`);
    }
    console.log(`raw payloads written to ${RAW_DIR}`);
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

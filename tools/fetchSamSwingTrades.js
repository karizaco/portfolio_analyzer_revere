'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { parseTradeDetailsPage, parseTradesPage, SOURCE_PAGE_URL } = require('../src/samSwingTrades/parser');
const { saveTrades } = require('../src/samSwingTrades/store');
const { attachDerived, DERIVED_DB_PATH } = require('../src/db/derivedStore');

const ROOT = path.resolve(__dirname, '..');
const CATALOG_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const ARCHIVE_PATH = path.join(ROOT, 'data', 'sam_swing_trades', 'trades.jsonl');

function openCatalog() {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(CATALOG_DB_PATH);
  db.exec('PRAGMA busy_timeout = 60000');
  attachDerived(db, { createSchema: !fs.existsSync(DERIVED_DB_PATH) });
  return db;
}

function readArchive(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const [index, line] of fs.readFileSync(file, 'utf8').split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch (error) {
      throw new Error('invalid JSONL at ' + file + ':' + (index + 1) + ': ' + error.message);
    }
  }
  return out;
}

function mergeTrades(existing, incoming) {
  const byId = new Map(existing.map((row) => [String(row.trade_id), row]));
  for (const row of incoming) {
    const previous = byId.get(String(row.trade_id));
    byId.set(String(row.trade_id), {
      ...(previous || {}),
      ...row,
      first_observed_at: previous ? previous.first_observed_at : row.first_observed_at,
      bought_date: row.detail_verified ? row.bought_date : ((previous && previous.bought_date) || row.bought_date || ''),
      detail_verified: row.detail_verified || Boolean(previous && previous.detail_verified),
      detail_evidence: row.detail_verified ? row.detail_evidence : ((previous && previous.detail_evidence) || row.detail_evidence || ''),
      detail_parser_version: row.detail_verified
        ? row.detail_parser_version
        : ((previous && previous.detail_parser_version) || row.detail_parser_version || ''),
    });
  }
  return [...byId.values()].sort((a, b) => b.sold_date.localeCompare(a.sold_date)
    || a.trade_id.localeCompare(b.trade_id));
}

function writeArchive(file, trades) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = trades.map((row) => JSON.stringify(row)).join('\n') + (trades.length ? '\n' : '');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (next === current) return false;
  const temp = file + '.tmp';
  fs.writeFileSync(temp, next, 'utf8');
  fs.renameSync(temp, file);
  return true;
}

async function fetchTradesPage() {
  const response = await fetch(SOURCE_PAGE_URL, {
    headers: { 'user-agent': 'portfolio-analyzer/1.0 (public-trade-log import)', accept: 'text/html' },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('Sam Swing Trades returned HTTP ' + response.status);
  const type = String(response.headers.get('content-type') || '');
  if (!type.includes('text/html')) throw new Error('unexpected content type from source: ' + type);
  return response.text();
}

async function fetchTradeDetails(trade) {
  const response = await fetch(trade.trade_url, {
    headers: { 'user-agent': 'portfolio-analyzer/1.0 (public-trade-log import)', accept: 'text/html' },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('trade page returned HTTP ' + response.status);
  const type = String(response.headers.get('content-type') || '');
  if (!type.includes('text/html')) throw new Error('unexpected trade-page content type: ' + type);
  return parseTradeDetailsPage(await response.text(), trade);
}

async function enrichTradeDetails(trades, options = {}) {
  const concurrency = Math.max(1, Math.min(3, Number(options.concurrency) || 3));
  const queue = trades.map((trade, index) => ({ trade, index }))
    .filter(({ trade }) => !trade.detail_verified && !trade.bought_date);
  const result = [...trades];
  const failures = [];
  let next = 0;
  async function worker() {
    while (next < queue.length) {
      const current = queue[next];
      next += 1;
      try {
        // The small worker pool keeps this public-site enrichment bounded.
        // eslint-disable-next-line no-await-in-loop
        result[current.index] = await fetchTradeDetails(current.trade);
      } catch (error) {
        failures.push({ trade_id: current.trade.trade_id, url: current.trade.trade_url, error: error.message });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
  return { trades: result, attempted: queue.length, failures };
}

function importArchiveOnly() {
  const trades = readArchive(ARCHIVE_PATH);
  if (!trades.length) throw new Error('archive is empty: ' + ARCHIVE_PATH);
  const db = openCatalog();
  try {
    const result = saveTrades(db, trades);
    console.log(JSON.stringify({ mode: 'archive-import', archive: path.relative(ROOT, ARCHIVE_PATH), ...result }, null, 2));
  } finally {
    db.close();
  }
}

async function syncFromWeb(options = {}) {
  const page = await fetchTradesPage();
  const observedAt = new Date().toISOString().slice(0, 10);
  const fetched = parseTradesPage(page, { observedAt });
  const existing = readArchive(ARCHIVE_PATH);
  let merged = mergeTrades(existing, fetched);
  const detailResult = options.includeDetails === false
    ? { trades: merged, attempted: 0, failures: [] }
    : await enrichTradeDetails(merged);
  merged = mergeTrades(merged, detailResult.trades);
  const archiveChanged = writeArchive(ARCHIVE_PATH, merged);
  const db = openCatalog();
  try {
    const result = saveTrades(db, merged);
    console.log(JSON.stringify({
      mode: 'web-sync',
      source: SOURCE_PAGE_URL,
      page_rows: fetched.length,
      archive_rows: merged.length,
      detail_pages_attempted: detailResult.attempted,
      detail_pages_failed: detailResult.failures.length,
      detail_failures: detailResult.failures.slice(0, 5),
      archive_changed: archiveChanged,
      database: result,
    }, null, 2));
  } finally {
    db.close();
  }
}

async function main() {
  if (process.argv.includes('--import-archive')) importArchiveOnly();
  else await syncFromWeb({ includeDetails: !process.argv.includes('--skip-details') });
}

main().catch((error) => {
  console.error('[sam-swing-trades] ' + error.message);
  process.exitCode = 1;
});

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { parseTradesPage, SOURCE_PAGE_URL } = require('../src/samSwingTrades/parser');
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
      ...row,
      first_observed_at: previous ? previous.first_observed_at : row.first_observed_at,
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

async function syncFromWeb() {
  const page = await fetchTradesPage();
  const observedAt = new Date().toISOString().slice(0, 10);
  const fetched = parseTradesPage(page, { observedAt });
  const merged = mergeTrades(readArchive(ARCHIVE_PATH), fetched);
  const archiveChanged = writeArchive(ARCHIVE_PATH, merged);
  const db = openCatalog();
  try {
    const result = saveTrades(db, fetched);
    console.log(JSON.stringify({
      mode: 'web-sync',
      source: SOURCE_PAGE_URL,
      page_rows: fetched.length,
      archive_rows: merged.length,
      archive_changed: archiveChanged,
      database: result,
    }, null, 2));
  } finally {
    db.close();
  }
}

async function main() {
  if (process.argv.includes('--import-archive')) importArchiveOnly();
  else await syncFromWeb();
}

main().catch((error) => {
  console.error('[sam-swing-trades] ' + error.message);
  process.exitCode = 1;
});

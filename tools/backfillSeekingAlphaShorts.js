'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Backfill Seeking Alpha rows that only got LIST TEASERS (~200-300 chars).
// Premium is fine; the bug was skipping /articles/:id for type fullArticle.
//
// Usage:
//   node tools/backfillSeekingAlphaShorts.js
//   node tools/backfillSeekingAlphaShorts.js --max 50 --sleep-ms 800

const fs = require('node:fs');
const path = require('node:path');
// The Seeking Alpha index has its own database, never state.sqlite:
// see src/seekingalpha/catalogDb.js.
const { openSeekingAlphaDb } = require('../src/seekingalpha/catalogDb');
const { createClient, articleItem } = require('../src/seekingalpha/client');
const { htmlToText } = require('../src/seekingalpha/htmlText');
const { writeArticle } = require('../src/seekingalpha/articleStore');
const { PARSER_VERSION } = require('../src/seekingalpha/channel');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'seekingalpha', 'raw');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }

const options = {
  max: Number(readFlag('--max') || 0) || 0,
  sleepMs: Number(readFlag('--sleep-ms') || 800) || 800,
  minChars: Number(readFlag('--min-chars') || 800) || 800,
  dryRun: argv.includes('--dry-run'),
};

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  const client = createClient();
  console.log('[sa-backfill] hasPaid', client.auth.hasPaid);
  const db = openSeekingAlphaDb();

  let sql = `
    SELECT sa_id, symbol, title, body_chars, content_type
    FROM seekingalpha_articles
    WHERE body_chars < ?
    ORDER BY body_chars ASC, sa_id
  `;
  const params = [options.minChars];
  if (options.max > 0) {
    sql += ' LIMIT ?';
    params.push(options.max);
  }
  const rows = db.prepare(sql).all(...params);
  console.log(`[sa-backfill] candidates=${rows.length} minChars=${options.minChars}`);
  if (options.dryRun) {
    console.log(rows.slice(0, 20));
    db.close();
    return;
  }

  fs.mkdirSync(RAW_DIR, { recursive: true });
  const upd = db.prepare(`
    UPDATE seekingalpha_articles SET
      body_html = ?, body_text = ?, body_chars = ?, summary_text = ?,
      is_paywalled = ?, is_locked_pro = ?, raw_path = ?, fetched_at = ?,
      parser_version = ?, content_type = COALESCE(NULLIF(?, ''), content_type),
      title = COALESCE(NULLIF(?, ''), title),
      url = COALESCE(NULLIF(?, ''), url),
      author_name = COALESCE(NULLIF(?, ''), author_name)
    WHERE sa_id = ?
  `);

  let ok = 0; let fail = 0; let stillShort = 0;
  for (const row of rows) {
    const res = await client.articleById(row.sa_id);
    await sleep(options.sleepMs);
    if (!res.ok || res.captcha) {
      console.warn(`[sa-backfill] FAIL ${row.sa_id} status=${res.status} captcha=${res.captcha}`);
      fail += 1;
      continue;
    }
    const art = articleItem(res.json, row.symbol);
    const html = (art && art.body_html) || '';
    const text = htmlToText(html);
    const attrs = (res.json && res.json.data && res.json.data.attributes) || {};
    const rawPath = path.join(RAW_DIR, `${row.sa_id}.json`);
    fs.writeFileSync(rawPath, JSON.stringify(res.json, null, 2), 'utf8');
    if (text.length <= row.body_chars) {
      stillShort += 1;
      console.warn(`[sa-backfill] no improvement ${row.sa_id} ${row.symbol} ${text.length}<=${row.body_chars}`);
    } else {
      ok += 1;
      console.log(`[sa-backfill] ${row.symbol} ${row.sa_id} ${row.body_chars} -> ${text.length} ${((art && art.title) || row.title || '').slice(0, 50)}`);
    }
    upd.run(
      '',
      '',
      text.length,
      text.slice(0, 400),
      attrs.isPaywalled ? 1 : 0,
      attrs.isLockedPro ? 1 : 0,
      writeArticle(row.sa_id, html, text),
      new Date().toISOString(),
      PARSER_VERSION,
      (art && art.content_type) || '',
      (art && art.title) || '',
      (art && art.url) || '',
      (art && art.author_name) || '',
      row.sa_id,
    );
  }
  db.close();
  console.log(JSON.stringify({ candidates: rows.length, improved: ok, stillShort, fail }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });

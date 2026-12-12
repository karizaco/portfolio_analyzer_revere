'use strict';

// Repair Seeking Alpha rows after two bugs:
//  1) fullArticle list teasers stored without /articles/:id full body
//  2) news ids wrongly fetched via /articles/:id → UNRELATED transcripts
//
//   node tools/repairSeekingAlphaBodies.js --dry-run
//   node tools/repairSeekingAlphaBodies.js --sleep-ms 700

const fs = require('node:fs');
const path = require('node:path');
// The Seeking Alpha index has its own database, never state.sqlite:
// see src/seekingalpha/catalogDb.js.
const { openSeekingAlphaDb } = require('../src/seekingalpha/catalogDb');
const { createClient, articleItem, listItems } = require('../src/seekingalpha/client');
const { htmlToText } = require('../src/seekingalpha/htmlText');
const { writeArticle, bodyTextOf } = require('../src/seekingalpha/articleStore');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'seekingalpha', 'raw');
const PARSER = 'seekingalpha-full-1';
const argv = process.argv.slice(2);
function flag(n) { const i = argv.indexOf(n); return i === -1 ? null : (argv[i + 1] || ''); }
const sleepMs = Number(flag('--sleep-ms') || 700) || 700;
const dryRun = argv.includes('--dry-run');
const max = Number(flag('--max') || 0) || 0;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function looksCorrupted(row, text, title) {
  const sym = String(row.symbol || '').toUpperCase();
  const t = `${title || ''} ${text || ''}`.toUpperCase();
  // Earnings call title for a different ticker: "Foo, Inc. (OTHER) Q4 2023 Earnings"
  const m = /\(([A-Z][A-Z0-9.-]{0,10})\)\s+Q[1-4]\s+20\d{2}\s+Earnings/i.exec(title || '');
  if (m && m[1].toUpperCase() !== sym && m[1].toUpperCase() !== sym.replace(/\./g, '')) return true;
  // body mentions other company earnings call heavily and not our symbol near start
  if (/earnings call transcript/i.test(title || '') && !(new RegExp(`\\b${sym}\\b`)).test(title || '')) return true;
  return false;
}

async function main() {
  const client = createClient();
  const db = openSeekingAlphaDb();
  fs.mkdirSync(RAW_DIR, { recursive: true });

  // Candidates: short bodies OR likely corrupted earnings-call hijacks
  let rows = db.prepare(`
    SELECT sa_id, symbol, title, body_chars, content_type, body_text
    FROM seekingalpha_articles
    WHERE body_chars < 1500
       OR title LIKE '%Earnings Call Transcript%'
       OR title LIKE '%Q4 2023 Earnings%'
       OR title LIKE '%Q1 2024 Earnings%'
       OR title LIKE '%Q2 2024 Earnings%'
       OR title LIKE '%Q3 2023 Earnings%'
    ORDER BY body_chars ASC
  `).all();
  if (max > 0) rows = rows.slice(0, max);
  console.log(`[sa-repair] candidates=${rows.length} hasPaid=${client.auth.hasPaid}`);
  if (dryRun) {
    console.log(rows.slice(0, 25).map((r) => ({ id: r.sa_id, s: r.symbol, c: r.body_chars, t: (r.title || '').slice(0, 60) })));
    db.close();
    return;
  }

  const upd = db.prepare(`
    UPDATE seekingalpha_articles SET
      body_html=?, body_text=?, body_chars=?, summary_text=?,
      is_paywalled=?, is_locked_pro=?, raw_path=?, fetched_at=?, parser_version=?,
      content_type=COALESCE(NULLIF(?,''), content_type),
      title=COALESCE(NULLIF(?,''), title),
      url=COALESCE(NULLIF(?,''), url),
      author_name=COALESCE(NULLIF(?,''), author_name)
    WHERE sa_id=?
  `);

  let improved = 0; let fail = 0; let unchanged = 0; let fixedCorrupt = 0;
  for (const row of rows) {
    const type = String(row.content_type || '').toLowerCase();
    const isNews = type === 'news' || type === 'warning';
    const res = isNews ? await client.newsById(row.sa_id) : await client.articleById(row.sa_id);
    await sleep(sleepMs);
    if (!res.ok || res.captcha) {
      console.warn(`FAIL ${row.sa_id} ${row.symbol} status=${res.status}`);
      fail += 1;
      continue;
    }
    let art = articleItem(res.json, row.symbol);
    // news payload shape uses listItems
    if ((!art || !(art.body_html || '').length) && res.json && res.json.data) {
      const items = listItems({ data: [res.json.data], included: res.json.included || [] }, row.symbol);
      art = items[0] || art;
    }
    const html = (art && art.body_html) || '';
    const text = htmlToText(html);
    const title = (art && art.title) || row.title || '';
    const attrs = (res.json && res.json.data && res.json.data.attributes) || {};
    const rawPath = path.join(RAW_DIR, `${isNews ? 'news' : 'article'}_${row.sa_id}.json`);
    fs.writeFileSync(rawPath, JSON.stringify(res.json, null, 2), 'utf8');

    const corrupt = looksCorrupted(row, bodyTextOf(row), row.title || '');
    if (text.length > row.body_chars || corrupt) {
      if (corrupt) fixedCorrupt += 1;
      else improved += 1;
      console.log(`OK ${row.symbol} ${row.sa_id} ${row.body_chars}->${text.length} ${(title || '').slice(0, 55)}`);
      upd.run(
        '', '', text.length, text.slice(0, 400),
        attrs.isPaywalled ? 1 : 0, attrs.isLockedPro ? 1 : 0,
        writeArticle(row.sa_id, html, text), new Date().toISOString(), PARSER,
        (art && art.content_type) || type,
        title,
        (art && art.url) || '',
        (art && art.author_name) || '',
        row.sa_id,
      );
    } else {
      unchanged += 1;
    }
  }
  db.close();
  console.log(JSON.stringify({ candidates: rows.length, improved, fixedCorrupt, unchanged, fail }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });

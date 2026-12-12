'use strict';
/**
 * Final SA body hygiene:
 * 1) DELETE rows that are earnings-call hijacks (title ticker != symbol)
 * 2) For remaining short fullArticle, refetch /articles/:id and keep only if symbol matches
 * 3) For short news, refetch /news/:id
 */
const fs = require('node:fs');
const path = require('node:path');
// The Seeking Alpha index has its own database, never state.sqlite:
// see src/seekingalpha/catalogDb.js.
const { openSeekingAlphaDb } = require('../src/seekingalpha/catalogDb');
const { createClient, articleItem, listItems } = require('../src/seekingalpha/client');
const { htmlToText } = require('../src/seekingalpha/htmlText');
const { writeArticle, bodyTextOf, deleteArticle } = require('../src/seekingalpha/articleStore');

const ROOT = path.resolve(__dirname, '..');
const RAW = path.join(ROOT, 'data/seekingalpha/raw');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const argv = process.argv.slice(2);
const dry = argv.includes('--dry-run');
const sleepMs = Number((() => { const i = argv.indexOf('--sleep-ms'); return i >= 0 ? argv[i+1] : 650; })()) || 650;

function titleTicker(title) {
  const m = /\(([A-Z][A-Z0-9.-]{1,10})\)/.exec(title || '');
  return m ? m[1].toUpperCase() : '';
}

function symbolOk(symbol, title, text) {
  const sym = String(symbol || '').toUpperCase();
  if (!sym) return false;
  const blob = `${title || ''}\n${(text || '').slice(0, 800)}`.toUpperCase();
  if (blob.includes(sym)) return true;
  // allow company-only titles without ticker if no conflicting (OTHER)
  const tt = titleTicker(title);
  if (tt && tt !== sym) return false;
  return false;
}

function isHijack(row) {
  const title = row.title || '';
  if (/earnings call transcript/i.test(title)) {
    const tt = titleTicker(title);
    if (tt && tt !== String(row.symbol || '').toUpperCase()) return true;
  }
  // classic 2023 Q4 dump pattern from wrong article namespace
  if (/\bQ[1-4]\s+202[34]\s+Earnings Call/i.test(title)) {
    const tt = titleTicker(title);
    if (tt && tt !== String(row.symbol || '').toUpperCase()) return true;
  }
  return false;
}

async function main() {
  const db = openSeekingAlphaDb();
  const client = createClient();
  fs.mkdirSync(RAW, { recursive: true });

  const all = db.prepare('SELECT sa_id, symbol, title, body_chars, content_type, body_text FROM seekingalpha_articles').all()
    .map((row) => ({ ...row, body_text: bodyTextOf(row) }));
  const hijacks = all.filter(isHijack);
  console.log(`[sa-hygiene] total=${all.length} hijacks=${hijacks.length}`);
  if (!dry) {
    const del = db.prepare('DELETE FROM seekingalpha_articles WHERE sa_id = ?');
    const delTags = db.prepare('DELETE FROM seekingalpha_article_tickers WHERE sa_id = ?');
    for (const h of hijacks) {
      console.log(`DELETE hijack ${h.symbol} ${h.sa_id} ${(h.title || '').slice(0, 70)}`);
      delTags.run(h.sa_id);
      del.run(h.sa_id);
      deleteArticle(h.sa_id);
    }
  } else {
    console.log('dry hijacks sample', hijacks.slice(0, 10).map(h => [h.symbol, h.sa_id, (h.title||'').slice(0,50)]));
  }

  // short remaining fullArticles
  const shorts = db.prepare(`
    SELECT sa_id, symbol, title, body_chars, content_type
    FROM seekingalpha_articles
    WHERE body_chars < 1000
    ORDER BY body_chars ASC
  `).all();
  console.log(`[sa-hygiene] short remaining=${shorts.length}`);
  if (dry) { db.close(); return; }

  const upd = db.prepare(`
    UPDATE seekingalpha_articles SET
      body_html=?, body_text=?, body_chars=?, summary_text=?,
      is_paywalled=?, is_locked_pro=?, raw_path=?, fetched_at=?, parser_version=?,
      content_type=COALESCE(NULLIF(?,''), content_type),
      title=COALESCE(NULLIF(?,''), title),
      url=COALESCE(NULLIF(?,''), url)
    WHERE sa_id=?
  `);

  let improved = 0, rejected = 0, fail = 0;
  for (const row of shorts) {
    const type = String(row.content_type || '').toLowerCase();
    const isNews = type === 'news' || type === 'warning';
    const res = isNews ? await client.newsById(row.sa_id) : await client.articleById(row.sa_id);
    await sleep(sleepMs);
    if (!res.ok || res.captcha) { fail++; continue; }
    let art = articleItem(res.json, row.symbol);
    if ((!art || !art.body_html) && res.json?.data) {
      art = listItems({ data: [res.json.data], included: res.json.included || [] }, row.symbol)[0] || art;
    }
    const html = art?.body_html || '';
    const text = htmlToText(html);
    const title = art?.title || row.title || '';
    if (!symbolOk(row.symbol, title, text)) {
      // try the other endpoint once
      const res2 = isNews ? await client.articleById(row.sa_id) : await client.newsById(row.sa_id);
      await sleep(sleepMs);
      let art2 = articleItem(res2.json, row.symbol);
      if ((!art2 || !art2.body_html) && res2.json?.data) {
        art2 = listItems({ data: [res2.json.data], included: res2.json.included || [] }, row.symbol)[0] || art2;
      }
      const html2 = art2?.body_html || '';
      const text2 = htmlToText(html2);
      const title2 = art2?.title || '';
      if (symbolOk(row.symbol, title2, text2) && text2.length > text.length) {
        art = art2; 
        // fall through with art2 data
        const attrs = res2.json?.data?.attributes || {};
        const rawPath = path.join(RAW, `fix_${row.sa_id}.json`);
        fs.writeFileSync(rawPath, JSON.stringify(res2.json, null, 2));
        upd.run('', '', text2.length, text2.slice(0,400), attrs.isPaywalled?1:0, attrs.isLockedPro?1:0, writeArticle(row.sa_id, html2, text2), new Date().toISOString(), 'seekingalpha-full-1', art2.content_type||'', title2, art2.url||'', row.sa_id);
        improved++;
        console.log(`ALT ${row.symbol} ${row.sa_id} ${row.body_chars}->${text2.length} ${title2.slice(0,50)}`);
        continue;
      }
      rejected++;
      console.warn(`REJECT ${row.symbol} ${row.sa_id} title=${title.slice(0,60)}`);
      // if it's a clear hijack after fetch, delete
      if (isHijack({ ...row, title, body_text: text })) {
        db.prepare('DELETE FROM seekingalpha_articles WHERE sa_id=?').run(row.sa_id);
        console.log(`DELETE after reject ${row.sa_id}`);
      }
      continue;
    }
    if (text.length <= row.body_chars) { rejected++; continue; }
    const attrs = res.json?.data?.attributes || {};
    const rawPath = path.join(RAW, `fix_${row.sa_id}.json`);
    fs.writeFileSync(rawPath, JSON.stringify(res.json, null, 2));
    upd.run('', '', text.length, text.slice(0,400), attrs.isPaywalled?1:0, attrs.isLockedPro?1:0, writeArticle(row.sa_id, html, text), new Date().toISOString(), 'seekingalpha-full-1', art.content_type||'', title, art.url||'', row.sa_id);
    improved++;
    console.log(`OK ${row.symbol} ${row.sa_id} ${row.body_chars}->${text.length}`);
  }

  const left = db.prepare('SELECT COUNT(1) AS c FROM seekingalpha_articles').get().c;
  const shortLeft = db.prepare('SELECT COUNT(1) AS c FROM seekingalpha_articles WHERE body_chars < 300').get().c;
  const hijackLeft = db.prepare(`SELECT COUNT(1) AS c FROM seekingalpha_articles WHERE title LIKE '%Earnings Call Transcript%'`).get().c;
  console.log(JSON.stringify({ improved, rejected, fail, left, shortLeft, hijackLeft }, null, 2));
  db.close();
}
main().catch((e) => { console.error(e); process.exit(1); });

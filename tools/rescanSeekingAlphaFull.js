'use strict';

// Captcha-aware full-text rescan for Seeking Alpha.
//
// - Always uses newsById / articleById (never trusts list teasers alone)
// - Stops cold on captcha so we do not dig the rate-limit hole deeper
// - Default: re-pull short/teaser rows already in DB; optional --all-watchlist
//
// Usage:
//   node tools/rescanSeekingAlphaFull.js --dry-run
//   node tools/rescanSeekingAlphaFull.js --limit 40 --sleep-ms 1200
//   node tools/rescanSeekingAlphaFull.js --all-watchlist --chunk 15 --sleep-ms 1200

const fs = require('node:fs');
const path = require('node:path');
const { openCatalog } = require('../src/db/catalog');
const { createClient, articleItem, listItems } = require('../src/seekingalpha/client');
const { htmlToText } = require('../src/seekingalpha/htmlText');
const { saSymbolsFromWatchlist } = require('../src/seekingalpha/watchlist');

const ROOT = path.resolve(__dirname, '..');
const RAW = path.join(ROOT, 'data/seekingalpha/raw');
const argv = process.argv.slice(2);
function flag(n) { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1] || ''; }
const options = {
  dryRun: argv.includes('--dry-run'),
  allWatchlist: argv.includes('--all-watchlist'),
  limit: Number(flag('--limit') || 0) || 0,
  chunk: Number(flag('--chunk') || 20) || 20,
  sleepMs: Number(flag('--sleep-ms') || 1200) || 1200,
  minChars: Number(flag('--min-chars') || 1500) || 1500,
};

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function titleTicker(title) {
  const m = /\(([A-Z][A-Z0-9.-]{1,10})\)/.exec(title || '');
  return m ? m[1].toUpperCase() : '';
}

function symbolOk(symbol, title, text) {
  const sym = String(symbol || '').toUpperCase();
  const blob = `${title || ''}\n${(text || '').slice(0, 1200)}`.toUpperCase();
  if (blob.includes(sym)) return true;
  const tt = titleTicker(title);
  if (tt && tt !== sym) return false;
  return false;
}

async function main() {
  const client = createClient();
  console.log('[sa-rescan] hasPaid', client.auth.hasPaid);

  // Probe before spending a full run
  const probe = await client.symbolNews('SPOT', 1);
  if (!probe.ok || probe.captcha) {
    console.error('[sa-rescan] BLOCKED: captcha/403 on probe. Re-export saCookies.txt after solving captcha in browser, then retry.');
    console.error(JSON.stringify({ status: probe.status, captcha: probe.captcha }));
    process.exit(2);
  }

  const db = openCatalog();
  db.exec(fs.readFileSync(path.join(ROOT, 'data/db/schema.sql'), 'utf8'));
  fs.mkdirSync(RAW, { recursive: true });

  let work = [];
  if (options.allWatchlist) {
    const syms = saSymbolsFromWatchlist({ scope: 'us' });
    // include OTC map
    try {
      const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/sa_global_to_otc.json'), 'utf8'));
      for (const v of Object.values(map)) if (v) syms.push(String(v).toUpperCase());
    } catch (_) { /* optional */ }
    const unique = [...new Set(syms)].sort();
    work = unique.map((symbol) => ({ mode: 'symbol', symbol }));
  } else {
    // Short / teaser rows in DB
    work = db.prepare(`
      SELECT sa_id, symbol, title, body_chars, content_type
      FROM seekingalpha_articles
      WHERE body_chars < ?
      ORDER BY body_chars ASC
    `).all(options.minChars).map((r) => ({ mode: 'id', ...r }));
  }
  if (options.limit > 0) work = work.slice(0, options.limit);
  console.log(`[sa-rescan] work=${work.length} mode=${options.allWatchlist ? 'watchlist' : 'short-ids'}`);
  if (options.dryRun) {
    console.log(work.slice(0, 20));
    db.close();
    return;
  }

  const upsert = db.prepare(`
    INSERT INTO seekingalpha_articles (
      sa_id, content_type, title, url, author_name, author_id,
      publish_at, publish_date, symbol, tickers,
      is_paywalled, is_locked_pro, summary_text, body_html, body_text, body_chars,
      raw_path, fetched_at, parser_version
    ) VALUES (
      @sa_id, @content_type, @title, @url, @author_name, @author_id,
      @publish_at, @publish_date, @symbol, @tickers,
      @is_paywalled, @is_locked_pro, @summary_text, @body_html, @body_text, @body_chars,
      @raw_path, @fetched_at, @parser_version
    )
    ON CONFLICT(sa_id) DO UPDATE SET
      title=excluded.title,
      url=excluded.url,
      content_type=excluded.content_type,
      body_html=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_html ELSE seekingalpha_articles.body_html END,
      body_text=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_text ELSE seekingalpha_articles.body_text END,
      body_chars=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_chars ELSE seekingalpha_articles.body_chars END,
      summary_text=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.summary_text ELSE seekingalpha_articles.summary_text END,
      is_paywalled=excluded.is_paywalled,
      is_locked_pro=excluded.is_locked_pro,
      raw_path=excluded.raw_path,
      fetched_at=excluded.fetched_at,
      parser_version=excluded.parser_version
  `);

  const stats = { improved: 0, skipped: 0, fail: 0, captcha_stop: false };

  async function store(symbol, art, raw, isNews) {
    const html = art.body_html || '';
    const text = htmlToText(html);
    if (!symbolOk(symbol, art.title || '', text)) {
      stats.skipped += 1;
      return;
    }
    if (text.length < 200) {
      stats.skipped += 1;
      return;
    }
    const rawPath = path.join(RAW, `${isNews ? 'news' : 'article'}_${art.sa_id}.json`);
    fs.writeFileSync(rawPath, JSON.stringify(raw, null, 2));
    const pub = String(art.publish_at || '');
    upsert.run({
      sa_id: art.sa_id,
      content_type: art.content_type || (isNews ? 'news' : 'fullArticle'),
      title: art.title || '',
      url: art.url || `https://seekingalpha.com/${isNews ? 'news' : 'article'}/${art.sa_id}`,
      author_name: art.author_name || '',
      author_id: art.author_id || '',
      publish_at: art.publish_at || '',
      publish_date: /^\d{4}-\d{2}-\d{2}/.test(pub) ? pub.slice(0, 10) : '',
      symbol,
      tickers: (art.tickers || [symbol]).join('|'),
      is_paywalled: art.is_paywalled ? 1 : 0,
      is_locked_pro: art.is_locked_pro ? 1 : 0,
      summary_text: text.slice(0, 400),
      body_html: html,
      body_text: text,
      body_chars: text.length,
      raw_path: rawPath,
      fetched_at: new Date().toISOString(),
      parser_version: 'seekingalpha-full-1',
    });
    stats.improved += 1;
    console.log(`[sa-rescan] ${symbol} ${art.sa_id} chars=${text.length} ${(art.title || '').slice(0, 55)}`);
  }

  // Process in chunks so captcha stops cleanly
  for (let i = 0; i < work.length; i += options.chunk) {
    const chunk = work.slice(i, i + options.chunk);
    console.log(`[sa-rescan] chunk ${i / options.chunk + 1} size=${chunk.length}`);
    for (const job of chunk) {
      if (job.mode === 'id') {
        const isNews = /news|warning/i.test(job.content_type || '');
        const res = isNews ? await client.newsById(job.sa_id) : await client.articleById(job.sa_id);
        await sleep(options.sleepMs);
        if (res.captcha || res.status === 403) {
          stats.captcha_stop = true;
          console.error('[sa-rescan] captcha — stopping. Re-export cookies and resume.');
          break;
        }
        if (!res.ok) { stats.fail += 1; continue; }
        let art = articleItem(res.json, job.symbol);
        if ((!art || !art.body_html) && res.json?.data) {
          art = listItems({ data: [res.json.data], included: res.json.included || [] }, job.symbol)[0];
        }
        if (!art) { stats.fail += 1; continue; }
        await store(job.symbol, art, res.json, isNews);
      } else {
        // symbol mode: list then full-fetch each id
        for (const kind of ['news', 'analysis']) {
          const listRes = kind === 'news'
            ? await client.symbolNews(job.symbol, 2)
            : await client.symbolAnalysis(job.symbol, 2);
          await sleep(options.sleepMs);
          if (listRes.captcha || listRes.status === 403) {
            stats.captcha_stop = true;
            console.error('[sa-rescan] captcha on list — stopping');
            break;
          }
          if (!listRes.ok) { stats.fail += 1; continue; }
          const items = listItems(listRes.json, job.symbol);
          for (const item of items) {
            const isNews = /news|warning/i.test(item.content_type || '') || kind === 'news';
            const res = isNews ? await client.newsById(item.sa_id) : await client.articleById(item.sa_id);
            await sleep(options.sleepMs);
            if (res.captcha || res.status === 403) {
              stats.captcha_stop = true;
              console.error('[sa-rescan] captcha on body — stopping');
              break;
            }
            if (!res.ok) { stats.fail += 1; continue; }
            let art = articleItem(res.json, job.symbol);
            if ((!art || !art.body_html) && res.json?.data) {
              art = listItems({ data: [res.json.data], included: res.json.included || [] }, job.symbol)[0] || item;
            }
            if (!art) continue;
            if (!art.body_html) art.body_html = item.body_html || '';
            await store(job.symbol, { ...item, ...art }, res.json, isNews);
          }
          if (stats.captcha_stop) break;
        }
      }
      if (stats.captcha_stop) break;
    }
    if (stats.captcha_stop) break;
  }

  const shortLeft = db.prepare('SELECT COUNT(1) AS c FROM seekingalpha_articles WHERE body_chars < 300').get().c;
  db.close();
  console.log(JSON.stringify({ ...stats, shortLeft }, null, 2));
  if (stats.captcha_stop) process.exit(2);
}

main().catch((e) => { console.error(e); process.exit(1); });

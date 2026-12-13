'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Fetch full Seeking Alpha articles for the current portfolio tickers.
//
// Requires Premium cookies at data/seekingalpha/saCookies.txt (Cookie-Editor JSON).
// Full bodies come from /api/v3/articles/:id — RSS is not used for content.
//
// Usage:
//   node tools/fetchSeekingAlpha.js --dry-run
//   node tools/fetchSeekingAlpha.js --limit-tickers 5 --per-symbol 2
//   node tools/fetchSeekingAlpha.js --symbols NVDA,AAPL --per-symbol 3
//   node tools/fetchSeekingAlpha.js --portfolio-db
//   node tools/fetchSeekingAlpha.js --watchlist config/standing_watchlist.txt --limit-tickers 20
//   node tools/fetchSeekingAlpha.js --kinds news,analysis --sleep-ms 800

const fs = require('node:fs');
const path = require('node:path');

// The Seeking Alpha index has its own database, never state.sqlite:
// see src/seekingalpha/catalogDb.js.
const { openSeekingAlphaDb } = require('../src/seekingalpha/catalogDb');
const { loadPortfolioTickers } = require('../src/seekingalpha/portfolioTickers');
const { saSymbolsFromWatchlist, loadStandingWatchlist } = require('../src/seekingalpha/watchlist');
const { createClient, listItems, articleItem } = require('../src/seekingalpha/client');
const { htmlToText } = require('../src/seekingalpha/htmlText');
const { writeArticle } = require('../src/seekingalpha/articleStore');
const { prepareArticleWriter, articleCatalogParams } = require('../src/seekingalpha/catalogWrite');
const { PARSER_VERSION } = require('../src/seekingalpha/channel');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'seekingalpha', 'raw');
// The parser version lives in the source's own module
// (`src/seekingalpha/channel.js`). It was written out here, in
// `backfillSeekingAlphaShorts.js` and as a bare literal in
// `rescanSeekingAlphaFull.js` -- four copies of the string the purge keys
// on.

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  cookiesPath: readFlag('--cookies') || '',
  symbols: (readFlag('--symbols') || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
  limitTickers: Number(readFlag('--limit-tickers') || 0) || 0,
  perSymbol: Number(readFlag('--per-symbol') || 3) || 3,
  kinds: (readFlag('--kinds') || 'news,analysis').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  sleepMs: Number(readFlag('--sleep-ms') || 750) || 750,
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
  trader: readFlag('--trader') || '',
  watchlist: !argv.includes('--portfolio-db'),
  watchlistPath: readFlag('--watchlist') || '',
  scope: readFlag('--scope') || 'us',
  fromSymbol: (readFlag('--from-symbol') || '').toUpperCase(),
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function publishDate(iso) {
  const t = String(iso || '');
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  return '';
}

async function main() {
  const client = createClient({ cookiesPath: options.cookiesPath || undefined });
  if (!client.auth.hasPaid) {
    console.warn('[seekingalpha] warning: has_paid_subscription cookie is not true — full pro content may truncate');
  } else {
    console.log('[seekingalpha] Premium cookie present');
  }

  let tickers = options.symbols;
  let portfolioMeta = null;
  // Default universe: config/standing_watchlist.txt (US symbols for SA).
  // --portfolio-db uses trader_exposures latest holdings instead.
  // --symbols wins over both.
  if (!tickers.length) {
    if (options.watchlist) {
      const wl = loadStandingWatchlist(options.watchlistPath || undefined);
      tickers = saSymbolsFromWatchlist({
        filePath: options.watchlistPath || undefined,
        scope: options.scope,
      });
      portfolioMeta = {
        source: 'standing_watchlist:' + wl.path,
        asOfByTrader: {},
        us: wl.usSymbols.length,
        global: wl.globalRows.length,
        total_rows: wl.rows.length,
      };
    } else {
      portfolioMeta = loadPortfolioTickers({ trader: options.trader });
      tickers = portfolioMeta.tickers;
    }
  }
  if (options.limitTickers > 0) tickers = tickers.slice(0, options.limitTickers);
  if (options.fromSymbol) {
    const start = tickers.indexOf(options.fromSymbol);
    if (start < 0) throw new Error(`--from-symbol ${options.fromSymbol} is not in the ticker list`);
    tickers = tickers.slice(start);
  }

  console.log(`[seekingalpha] tickers=${tickers.length} per-symbol=${options.perSymbol} kinds=${options.kinds.join(',')}`);
  if (portfolioMeta) {
    console.log(`[seekingalpha] portfolio source=${portfolioMeta.source}`);
    if (portfolioMeta.asOfByTrader && Object.keys(portfolioMeta.asOfByTrader).length) {
      console.log(`[seekingalpha] as_of ${JSON.stringify(portfolioMeta.asOfByTrader)}`);
    }
    if (portfolioMeta.us != null) {
      console.log(`[seekingalpha] watchlist rows=${portfolioMeta.total_rows} us=${portfolioMeta.us} global=${portfolioMeta.global} scope=${options.scope}`);
    }
  }

  if (options.dryRun) {
    const out = { tickers, count: tickers.length, asOfByTrader: portfolioMeta?.asOfByTrader || {}, hasPaid: client.auth.hasPaid };
    console.log(options.json ? JSON.stringify(out, null, 2) : `[seekingalpha] dry-run: would fetch for ${tickers.length} tickers`);
    if (!options.json) console.log(tickers.slice(0, 40).join(', ') + (tickers.length > 40 ? ' ...' : ''));
    return;
  }

  fs.mkdirSync(RAW_DIR, { recursive: true });
  const db = openSeekingAlphaDb();
  const writer = prepareArticleWriter(db);

  const summary = {
    tickers: tickers.length,
    listed: 0,
    fetched: 0,
    stored: 0,
    skipped_short: 0,
    skipped_mpw: 0,
    errors: [],
    stop: null,
  };

  // Captcha/403 stops the run. isMpwLocked is often a one-response lie
  // (measured 2026-12-09: 4974525 and 4975437 flagged locked, then returned
  // 11k–17k HTML on the next fetch, and the control article did too).
  // Retry the body, then the control article, before declaring the session dead.
  const CONTROL_ID = '4972285';
  function captchaWall(res) {
    if (!res) return false;
    return !!(res.captcha || res.status === 403);
  }
  async function readArticle(id, symbol) {
    const res = await client.articleById(id);
    await sleep(options.sleepMs);
    if (captchaWall(res)) return { res, stop: 'captcha' };
    if (!res.ok) return { res, fail: true };
    const got = articleItem(res.json, symbol);
    const html = String(got && got.body_html || '');
    const locked = !!(got && got.is_mpw_locked && html.length < 4000);
    return { res, got, locked, html };
  }
  async function readArticleRetry(id, symbol, attempts) {
    let last = null;
    for (let i = 0; i < attempts; i++) {
      last = await readArticle(id, symbol);
      if (last.stop || last.fail || !last.locked) return last;
      if (i < attempts - 1) {
        console.warn(`[seekingalpha] mpw on ${symbol} ${id} html=${last.html.length} — retry ${i + 1}`);
        await sleep(2500);
      }
    }
    return last;
  }
  async function sessionStillOpen() {
    const probe = await readArticleRetry(CONTROL_ID, 'SPOT', 2);
    if (probe.stop) return false;
    if (probe.fail || probe.locked) return false;
    return String(probe.got && probe.got.body_html || '').length > 3000;
  }

  let symbolIndex = 0;
  for (const symbol of tickers) {
    if (summary.stop) break;
    const seen = new Set();
    const queue = [];

    if (options.kinds.includes('news')) {
      const res = await client.symbolNews(symbol, options.perSymbol);
      await sleep(options.sleepMs);
      if (captchaWall(res)) {
        summary.stop = 'captcha';
        summary.errors.push({ symbol, step: 'news', status: res.status, captcha: res.captcha, stop: 'captcha' });
        console.error(`[seekingalpha] STOP captcha on ${symbol} news status=${res.status}`);
        break;
      }
      if (!res.ok) {
        summary.errors.push({ symbol, step: 'news', status: res.status, captcha: res.captcha });
        console.warn(`[seekingalpha] ${symbol} news failed status=${res.status} captcha=${res.captcha}`);
        continue;
      }
      for (const item of listItems(res.json, symbol)) {
        queue.push(item);
      }
    }

    if (options.kinds.includes('analysis')) {
      const res = await client.symbolAnalysis(symbol, options.perSymbol);
      await sleep(options.sleepMs);
      if (captchaWall(res)) {
        summary.stop = 'captcha';
        summary.errors.push({ symbol, step: 'analysis', status: res.status, captcha: res.captcha, stop: 'captcha' });
        console.error(`[seekingalpha] STOP captcha on ${symbol} analysis status=${res.status}`);
        break;
      }
      if (!res.ok) {
        summary.errors.push({ symbol, step: 'analysis', status: res.status, captcha: res.captcha });
        console.warn(`[seekingalpha] ${symbol} analysis failed status=${res.status} captcha=${res.captcha}`);
      } else {
        for (const item of listItems(res.json, symbol)) queue.push(item);
      }
    }

    summary.listed += queue.length;

    for (const item of queue.slice(0, options.perSymbol * options.kinds.length)) {
      if (summary.stop) break;
      if (seen.has(item.sa_id)) continue;
      seen.add(item.sa_id);

      let full = item;
      // ALWAYS hit the typed endpoint. List `content` is a teaser for analysis
      // (type fullArticle, ~2k HTML). News ids MUST use /news/:id — /articles/:id
      // is a different namespace and returns unrelated docs.
      const type = String(full.content_type || '').toLowerCase();
      const isNews = type === 'news' || type === 'warning';
      let res;
      let got;
      if (isNews) {
        res = await client.newsById(item.sa_id);
        await sleep(options.sleepMs);
        if (captchaWall(res)) {
          summary.stop = 'captcha';
          summary.errors.push({ symbol, sa_id: item.sa_id, step: 'newsById', status: res.status, captcha: true, stop: 'captcha' });
          console.error(`[seekingalpha] STOP captcha on ${symbol} ${item.sa_id}`);
          break;
        }
        if (!res.ok) {
          summary.errors.push({ symbol, sa_id: item.sa_id, step: 'newsById', status: res.status, captcha: res.captcha });
          continue;
        }
        got = articleItem(res.json, symbol);
      } else {
        const fetched = await readArticleRetry(item.sa_id, symbol, 3);
        if (fetched.stop === 'captcha') {
          summary.stop = 'captcha';
          summary.errors.push({ symbol, sa_id: item.sa_id, step: 'articleById', stop: 'captcha' });
          console.error(`[seekingalpha] STOP captcha on ${symbol} ${item.sa_id}`);
          break;
        }
        if (fetched.fail) {
          summary.errors.push({ symbol, sa_id: item.sa_id, step: 'articleById', status: fetched.res && fetched.res.status });
          continue;
        }
        if (fetched.locked) {
          let open = false;
          for (let w = 0; w < 5 && !open; w++) {
            const waitMs = 15000 * (w + 1);
            console.warn(`[seekingalpha] session looks locked after ${symbol} ${item.sa_id} — wait ${waitMs / 1000}s (${w + 1}/5)`);
            await sleep(waitMs);
            open = await sessionStillOpen();
          }
          if (!open) {
            summary.stop = 'mpw';
            summary.errors.push({ symbol, sa_id: item.sa_id, step: 'body', stop: 'mpw' });
            console.error(`[seekingalpha] STOP mpw — control article still locked after ${symbol} ${item.sa_id}`);
            break;
          }
          const again = await readArticleRetry(item.sa_id, symbol, 2);
          if (again.stop === 'captcha') {
            summary.stop = 'captcha';
            console.error(`[seekingalpha] STOP captcha on ${symbol} ${item.sa_id}`);
            break;
          }
          if (again.fail || again.locked || !again.got) {
            summary.skipped_mpw += 1;
            summary.errors.push({ symbol, sa_id: item.sa_id, step: 'body', skipped: 'mpw' });
            console.warn(`[seekingalpha] skip mpw ${symbol} ${item.sa_id} after session recovered`);
            continue;
          }
          res = again.res;
          got = again.got;
        } else {
          res = fetched.res;
          got = fetched.got;
        }
      }
      if ((!got || !(got.body_html || '').length) && res.json && res.json.data) {
        const fromList = listItems({ data: [res.json.data], included: res.json.included || [] }, symbol);
        got = fromList[0] || got;
      }
      if (got) {
        const nextHtml = got.body_html || '';
        // Prefer longer body; never replace a long DB body via upsert of a teaser.
        full = {
          ...item,
          ...got,
          body_html: nextHtml.length >= (item.body_html || '').length ? nextHtml : (item.body_html || nextHtml),
        };
      }
      const rawPath = path.join(RAW_DIR, `${isNews ? 'news' : 'article'}_${item.sa_id}.json`);
      fs.writeFileSync(rawPath, JSON.stringify(res.json, null, 2), 'utf8');
      full.raw_path = rawPath;

      const bodyText = htmlToText(full.body_html);
      if (bodyText.length < 200) {
        summary.skipped_short += 1;
        console.warn(`[seekingalpha] ${symbol} ${full.sa_id} short body (${bodyText.length} chars) paywall=${full.is_paywalled}`);
        continue;
      }

      summary.fetched += 1;
      const url = full.url || (full.path
        ? (full.path.startsWith('http') ? full.path : `https://seekingalpha.com${full.path.startsWith('/') ? '' : '/'}${full.path}`)
        : `https://seekingalpha.com/article/${full.sa_id}`);

      writer.run(articleCatalogParams(full, {
        url,
        publish_date: publishDate(full.publish_at),
        symbol: full.symbol || symbol,
        summary_text: bodyText.slice(0, 400),
        body_chars: bodyText.length,
        raw_path: writeArticle(full.sa_id, full.body_html || '', bodyText),
        fetched_at: new Date().toISOString(),
        parser_version: PARSER_VERSION,
      }));
      summary.stored += 1;
      console.log(`[seekingalpha] stored ${symbol} ${full.sa_id} ${full.content_type} chars=${bodyText.length} ${full.title.slice(0, 60)}`);
    }
    symbolIndex += 1;
    if (!summary.stop && symbolIndex % 5 === 0) {
      console.log(`[seekingalpha] cooldown after ${symbol} (${symbolIndex}/${tickers.length})`);
      await sleep(20000);
    }
  }

  db.close();
  if (options.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`[seekingalpha] done listed=${summary.listed} fetched=${summary.fetched} stored=${summary.stored} short=${summary.skipped_short} skipped_mpw=${summary.skipped_mpw} errors=${summary.errors.length} stop=${summary.stop || 'none'}`);
  }
  if (summary.stop) process.exit(2);
}

main().catch((err) => {
  console.error(`[seekingalpha] failed: ${err.message}`);
  process.exit(1);
});

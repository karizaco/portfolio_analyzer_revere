'use strict';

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

const { openCatalog } = require('../src/db/catalog');
const { loadPortfolioTickers } = require('../src/seekingalpha/portfolioTickers');
const { saSymbolsFromWatchlist, loadStandingWatchlist } = require('../src/seekingalpha/watchlist');
const { createClient, listItems, articleItem } = require('../src/seekingalpha/client');
const { htmlToText } = require('../src/seekingalpha/htmlText');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'seekingalpha', 'raw');
const PARSER_VERSION = 'seekingalpha-full-1';

const argv = process.argv.slice(2);
function readFlag(name) {
  const i = argv.indexOf(name);
  if (i === -1) return null;
  return argv[i + 1] || '';
}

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
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function publishDate(iso) {
  const t = String(iso || '');
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  return '';
}

function ensureSchema(db) {
  const schema = fs.readFileSync(path.join(ROOT, 'data', 'db', 'schema.sql'), 'utf8');
  db.exec(schema);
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
  const db = openCatalog();
  ensureSchema(db);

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
      content_type=excluded.content_type,
      title=excluded.title,
      url=excluded.url,
      author_name=excluded.author_name,
      author_id=excluded.author_id,
      publish_at=excluded.publish_at,
      publish_date=excluded.publish_date,
      symbol=excluded.symbol,
      tickers=excluded.tickers,
      is_paywalled=excluded.is_paywalled,
      is_locked_pro=excluded.is_locked_pro,
      body_html=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_html ELSE seekingalpha_articles.body_html END,
      body_text=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_text ELSE seekingalpha_articles.body_text END,
      body_chars=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.body_chars ELSE seekingalpha_articles.body_chars END,
      summary_text=CASE WHEN excluded.body_chars >= seekingalpha_articles.body_chars THEN excluded.summary_text ELSE seekingalpha_articles.summary_text END,
      raw_path=excluded.raw_path,
      fetched_at=excluded.fetched_at,
      parser_version=excluded.parser_version
  `);

  const summary = {
    tickers: tickers.length,
    listed: 0,
    fetched: 0,
    stored: 0,
    skipped_short: 0,
    errors: [],
  };

  for (const symbol of tickers) {
    const seen = new Set();
    const queue = [];

    if (options.kinds.includes('news')) {
      const res = await client.symbolNews(symbol, options.perSymbol);
      await sleep(options.sleepMs);
      if (res.captcha || !res.ok) {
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
      if (res.captcha || !res.ok) {
        summary.errors.push({ symbol, step: 'analysis', status: res.status, captcha: res.captcha });
        console.warn(`[seekingalpha] ${symbol} analysis failed status=${res.status} captcha=${res.captcha}`);
      } else {
        for (const item of listItems(res.json, symbol)) queue.push(item);
      }
    }

    summary.listed += queue.length;

    for (const item of queue.slice(0, options.perSymbol * options.kinds.length)) {
      if (seen.has(item.sa_id)) continue;
      seen.add(item.sa_id);

      let full = item;
      // ALWAYS hit the typed endpoint. List `content` is a teaser for analysis
      // (type fullArticle, ~2k HTML). News ids MUST use /news/:id — /articles/:id
      // is a different namespace and returns unrelated docs.
      const type = String(full.content_type || '').toLowerCase();
      const isNews = type === 'news' || type === 'warning';
      const res = isNews
        ? await client.newsById(item.sa_id)
        : await client.articleById(item.sa_id);
      await sleep(options.sleepMs);
      if (!res.ok || res.captcha) {
        summary.errors.push({
          symbol,
          sa_id: item.sa_id,
          step: isNews ? 'newsById' : 'articleById',
          status: res.status,
          captcha: res.captcha,
        });
        continue;
      }
      let got = articleItem(res.json, symbol);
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

      upsert.run({
        sa_id: full.sa_id,
        content_type: full.content_type || '',
        title: full.title || '',
        url,
        author_name: full.author_name || '',
        author_id: full.author_id || '',
        publish_at: full.publish_at || '',
        publish_date: publishDate(full.publish_at),
        symbol: full.symbol || symbol,
        tickers: (full.tickers || [symbol]).join('|'),
        is_paywalled: full.is_paywalled ? 1 : 0,
        is_locked_pro: full.is_locked_pro ? 1 : 0,
        summary_text: bodyText.slice(0, 400),
        body_html: full.body_html || '',
        body_text: bodyText,
        body_chars: bodyText.length,
        raw_path: full.raw_path || '',
        fetched_at: new Date().toISOString(),
        parser_version: PARSER_VERSION,
      });
      summary.stored += 1;
      console.log(`[seekingalpha] stored ${symbol} ${full.sa_id} ${full.content_type} chars=${bodyText.length} ${full.title.slice(0, 60)}`);
    }
  }

  db.close();
  if (options.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`[seekingalpha] done listed=${summary.listed} fetched=${summary.fetched} stored=${summary.stored} short=${summary.skipped_short} errors=${summary.errors.length}`);
  }
}

main().catch((err) => {
  console.error(`[seekingalpha] failed: ${err.message}`);
  process.exit(1);
});

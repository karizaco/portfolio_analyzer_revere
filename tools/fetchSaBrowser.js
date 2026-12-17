'use strict';

/**
 * Browser (Playwright) full-text fetch for Seeking Alpha using Premium cookies.
 *
 * WHY BROWSER, NOT API
 * The JSON API often returns teaser HTML with isMpwLocked=true even when
 * has_paid_subscription is true. The logged-in site renders the full article
 * in the DOM. Cookies come from Cookie-Editor JSON (gitignored).
 *
 * Headless by default (no window). Use --headed only if debugging captcha UI.
 *
 * Usage:
 *   node tools/fetchSaBrowser.js --url "https://seekingalpha.com/article/4972285"
 *   node tools/fetchSaBrowser.js --sa-id 4972285 --symbol SPOT
 *   node tools/fetchSaBrowser.js --from-db-short --limit 20
 */

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { loadSaCookies } = require('../src/seekingalpha/cookies');
const { htmlToText } = require('../src/seekingalpha/htmlText');
// The Seeking Alpha index has its own database, never state.sqlite:
// see src/seekingalpha/catalogDb.js.
const { openSeekingAlphaDb } = require('../src/seekingalpha/catalogDb');

const ROOT = path.resolve(__dirname, '..');
const RAW = path.join(ROOT, 'data/seekingalpha/raw');

const argv = process.argv.slice(2);
function flag(n) {
  const i = argv.indexOf(n);
  return i === -1 ? null : argv[i + 1] || '';
}

const options = {
  url: flag('--url') || '',
  saId: flag('--sa-id') || '',
  symbol: (flag('--symbol') || '').toUpperCase(),
  fromDbShort: argv.includes('--from-db-short'),
  limit: Number(flag('--limit') || 10) || 10,
  headed: argv.includes('--headed'),
  sleepMs: Number(flag('--sleep-ms') || 1500) || 1500,
  cookiesPath: flag('--cookies') || '',
  dryRun: argv.includes('--dry-run'),
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function toPlaywrightCookies(rawCookies) {
  return rawCookies.map((c) => {
    const domain = c.domain || '.seekingalpha.com';
    const item = {
      name: c.name,
      value: String(c.value ?? ''),
      domain: domain.startsWith('.') ? domain : domain,
      path: c.path || '/',
      httpOnly: !!c.httpOnly,
      secure: c.secure !== false,
      sameSite: c.sameSite === 'no_restriction' || c.sameSite === 'None' ? 'None'
        : c.sameSite === 'lax' || c.sameSite === 'Lax' ? 'Lax'
          : c.sameSite === 'strict' || c.sameSite === 'Strict' ? 'Strict'
            : 'Lax',
    };
    if (c.expirationDate) item.expires = Math.floor(Number(c.expirationDate));
    return item;
  }).filter((c) => c.name && c.value !== undefined);
}

function detectBlock(pageContent, title) {
  const t = `${title || ''}\n${pageContent || ''}`.toLowerCase();
  if (/px-captcha|press & hold|why did this happen|captcha/i.test(t)) return 'captcha';
  if (/sign in to read|create a free account|subscribe to unlock|become a pro/i.test(t) && /sign in/i.test(t)) return 'login_wall';
  return '';
}

async function extractArticle(page) {
  const title = await page.title().catch(() => '');
  const block = detectBlock(await page.content().catch(() => ''), title);
  if (block) return { block, title, bodyHtml: '', bodyText: '', url: page.url() };

  // Prefer main article containers used by SA
  const bodyHtml = await page.evaluate(() => {
    const sels = [
      '[data-test-id="article-content"]',
      'div[data-id="article-content"]',
      'div#content-container',
      'article div.paywall-full-content',
      'div.sa-art',
      'div#a-body',
      'article',
    ];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (el && (el.innerText || '').trim().length > 400) return el.innerHTML;
    }
    // fallback: largest text block
    let best = '';
    for (const el of document.querySelectorAll('article, main, div')) {
      const t = (el.innerText || '').trim();
      if (t.length > best.length) best = el.innerHTML;
    }
    return best;
  });

  const bodyText = htmlToText(bodyHtml || '');
  // Also try plain innerText extraction if HTML strip is short
  let plain = bodyText;
  if (plain.length < 500) {
    plain = await page.evaluate(() => {
      const sels = [
        '[data-test-id="article-content"]',
        'div[data-id="article-content"]',
        'article',
        'main',
      ];
      for (const s of sels) {
        const el = document.querySelector(s);
        if (el && (el.innerText || '').trim().length > 400) return el.innerText.trim();
      }
      return (document.body && document.body.innerText) || '';
    });
  }

  return {
    block: '',
    title: await page.evaluate(() => {
      const h = document.querySelector('h1');
      return (h && h.innerText) || document.title || '';
    }).catch(() => title),
    bodyHtml: bodyHtml || '',
    bodyText: (plain || bodyText || '').trim(),
    url: page.url(),
  };
}

async function main() {
  const auth = loadSaCookies(options.cookiesPath || undefined);
  console.log('[sa-browser] cookies', auth.path, 'hasPaid', auth.hasPaid, 'headed', options.headed);

  const jobs = [];
  if (options.url) {
    jobs.push({ url: options.url, sa_id: options.saId || '', symbol: options.symbol || '' });
  } else if (options.saId) {
    jobs.push({
      url: `https://seekingalpha.com/article/${options.saId}`,
      sa_id: options.saId,
      symbol: options.symbol || '',
    });
  } else if (options.fromDbShort) {
    const db = openSeekingAlphaDb();
    const rows = db.prepare(`
      SELECT sa_id, symbol, title, body_chars, content_type, url
      FROM seekingalpha_articles
      WHERE body_chars < 1500 AND content_type LIKE '%Article%'
      ORDER BY body_chars ASC
      LIMIT ?
    `).all(options.limit);
    db.close();
    for (const r of rows) {
      const url = r.url && r.url.includes('seekingalpha.com')
        ? r.url
        : `https://seekingalpha.com/article/${r.sa_id}`;
      jobs.push({ url, sa_id: r.sa_id, symbol: r.symbol, prev: r.body_chars });
    }
  } else {
    console.error('Need --url, --sa-id, or --from-db-short');
    process.exit(1);
  }

  console.log('[sa-browser] jobs', jobs.length);
  if (options.dryRun) {
    console.log(jobs.slice(0, 15));
    return;
  }

  const browser = await chromium.launch({
    headless: !options.headed,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
    viewport: { width: 1400, height: 900 },
    locale: 'en-US',
  });
  await context.addCookies(toPlaywrightCookies(auth.cookies));

  const page = await context.newPage();
  fs.mkdirSync(RAW, { recursive: true });

  // Session check
  await page.goto('https://seekingalpha.com/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(1500);
  const home = await page.content();
  const homeBlock = detectBlock(home, await page.title());
  if (homeBlock === 'captcha') {
    console.error('[sa-browser] CAPTCHA on homepage. Solve in browser, re-export cookies, or re-run with --headed and tell me when clear.');
    await browser.close();
    process.exit(2);
  }

  const db = openSeekingAlphaDb();
  const upd = db.prepare(`
    UPDATE seekingalpha_articles SET
      title=COALESCE(NULLIF(?, ''), title),
      url=COALESCE(NULLIF(?, ''), url),
      body_html=CASE WHEN ? >= body_chars THEN ? ELSE body_html END,
      body_text=CASE WHEN ? >= body_chars THEN ? ELSE body_text END,
      body_chars=CASE WHEN ? >= body_chars THEN ? ELSE body_chars END,
      summary_text=CASE WHEN ? >= body_chars THEN ? ELSE summary_text END,
      raw_path=?, fetched_at=?, parser_version='seekingalpha-browser-1'
    WHERE sa_id=?
  `);

  let ok = 0; let fail = 0;
  for (const job of jobs) {
    console.log(`[sa-browser] goto ${job.symbol || ''} ${job.url}`);
    try {
      const resp = await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await sleep(options.sleepMs);
      // wait for article text
      await page.waitForTimeout(1000);
      const extracted = await extractArticle(page);
      if (extracted.block === 'captcha') {
        console.error('[sa-browser] CAPTCHA on article. Stopping so you can clear it.');
        console.error('url', job.url);
        await browser.close();
        db.close();
        process.exit(2);
      }
      const text = extracted.bodyText || '';
      console.log(`[sa-browser] status=${resp && resp.status()} chars=${text.length} title=${(extracted.title || '').slice(0, 70)}`);
      if (text.length < 400) {
        fail += 1;
        const shot = path.join(RAW, `browser_fail_${job.sa_id || 'x'}.html`);
        fs.writeFileSync(shot, await page.content(), 'utf8');
        console.warn('[sa-browser] short body; dumped', shot);
        continue;
      }
      ok += 1;
      const rawPath = path.join(RAW, `browser_${job.sa_id || Date.now()}.json`);
      fs.writeFileSync(rawPath, JSON.stringify({
        url: extracted.url,
        title: extracted.title,
        body_chars: text.length,
        body_text: text.slice(0, 2000),
      }, null, 2));
      if (job.sa_id) {
        const n = text.length;
        const sum = text.slice(0, 400);
        upd.run(
          extracted.title || '',
          extracted.url || job.url,
          n, extracted.bodyHtml || '',
          n, text,
          n, n,
          n, sum,
          rawPath,
          new Date().toISOString(),
          job.sa_id,
        );
      }
      console.log(`[sa-browser] stored ${job.symbol} ${job.sa_id} ${job.prev || 0}->${text.length}`);
    } catch (e) {
      fail += 1;
      console.warn('[sa-browser] error', e.message);
    }
  }

  await browser.close();
  db.close();
  console.log(JSON.stringify({ jobs: jobs.length, ok, fail }, null, 2));
}

main().catch((e) => {
  console.error('[sa-browser] failed', e.message);
  process.exit(1);
});

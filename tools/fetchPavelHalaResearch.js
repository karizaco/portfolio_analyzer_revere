'use strict';

const path = require('node:path');
const { openCatalog } = require('../src/db/catalog');
const { fetchResearchArticle, fetchResearchPage } = require('../src/pavelhala/client');
const { extractArticleReadings } = require('../src/pavelhala/articleReadings');
const { PARSER_VERSION, RESEARCH_URL, SOURCE_ID } = require('../src/pavelhala/source');
const {
  beginResearchRun,
  finishResearchRun,
  saveResearchPage,
} = require('../src/pavelhala/store');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const MAX_PAGES = 100;
const MAX_ARTICLES = 1000;
const DETAIL_REQUEST_GAP_MS = 250;

function flag(name) {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : '';
}

function boundedInteger(name, fallback, maximum) {
  const raw = flag(name);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be an integer between 1 and ${maximum}`);
  }
  return value;
}

function usage() {
  return [
    'Usage: node tools/fetchPavelHalaResearch.js [options]',
    '  --dry-run             fetch and summarize without writing',
    '  --include-details     fetch each article public excerpt (images are not stored)',
    '  --page-limit N        maximum listing pages (1..100; default 100)',
    '  --article-limit N     maximum articles (1..1000; default 1000)',
    '  --json                print a machine-readable summary',
  ].join('\n');
}

async function collectResearch(options = {}) {
  const pagesLimit = options.pageLimit || boundedInteger('--page-limit', MAX_PAGES, MAX_PAGES);
  const articlesLimit = options.articleLimit || boundedInteger('--article-limit', MAX_ARTICLES, MAX_ARTICLES);
  const includeDetails = options.includeDetails === undefined ? argv.includes('--include-details') : options.includeDetails;
  const fetchOptions = options.fetchOptions || {};
  const onPage = options.onPage || (() => {});
  const seenIds = new Set();
  let detailsAttempted = 0;
  const summary = {
    parser_version: PARSER_VERSION,
    source: SOURCE_ID,
    source_url: RESEARCH_URL,
    pages_fetched: 0,
    articles_listed: 0,
    articles_saved: 0,
    details_fetched: 0,
    details_failed: 0,
    readings_extracted: 0,
    paywalled: 0,
    charts_omitted: 0,
    truncated: false,
    last_page: 0,
    dry_run: Boolean(options.dryRun),
  };

  for (let page = 1; page <= pagesLimit; page += 1) {
    // eslint-disable-next-line no-await-in-loop
    const listed = await fetchResearchPage(page, fetchOptions);
    summary.pages_fetched += 1;
    summary.last_page = page;
    if (!listed.length) break;
    summary.articles_listed += listed.length;

    const available = articlesLimit - seenIds.size;
    if (available <= 0) {
      summary.truncated = true;
      break;
    }
    const pageArticles = [];
    for (const item of listed) {
      if (seenIds.has(item.article_id)) continue;
      if (seenIds.size >= articlesLimit) {
        summary.truncated = true;
        break;
      }
      seenIds.add(item.article_id);
      let article = { ...item, detail_status: 'not_fetched', access_status: 'not_fetched' };
      if (includeDetails) {
        if (detailsAttempted > 0) {
          // Keep per-article requests serial and give the public endpoint a brief pause.
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => setTimeout(resolve, DETAIL_REQUEST_GAP_MS));
        }
        detailsAttempted += 1;
        try {
          // Serial requests keep the anonymous public endpoint at a low rate.
          // eslint-disable-next-line no-await-in-loop
          const detail = await fetchResearchArticle(item.article_id, fetchOptions);
          article = {
            ...item,
            ...detail,
            description: detail.description || item.description,
            tags_json: detail.tags_json || item.tags_json,
            listing_page: page,
            detail_status: detail.access_status,
          };
          article.readings = extractArticleReadings(article);
          summary.details_fetched += 1;
          summary.readings_extracted += article.readings.length;
          if (detail.access_status === 'paywalled') summary.paywalled += 1;
          summary.charts_omitted += detail.chart_image_count;
        } catch (error) {
          article.detail_status = 'error';
          article.access_status = 'error';
          article.detail_error = error.message;
          summary.details_failed += 1;
        }
      }
      pageArticles.push(article);
    }
    summary.articles_saved += pageArticles.length;
    // eslint-disable-next-line no-await-in-loop
    await onPage(pageArticles, page, summary);
    if (summary.truncated) break;
  }
  if (!summary.truncated && summary.pages_fetched === pagesLimit) summary.truncated = true;
  return summary;
}

async function main() {
  if (argv.includes('--help')) {
    console.log(usage());
    return;
  }
  const dryRun = argv.includes('--dry-run');
  const pageLimit = boundedInteger('--page-limit', MAX_PAGES, MAX_PAGES);
  const articleLimit = boundedInteger('--article-limit', MAX_ARTICLES, MAX_ARTICLES);
  let db = null;
  let runId = null;
  const runStats = { pages_fetched: 0, articles_listed: 0, articles_saved: 0, details_fetched: 0, details_failed: 0, readings_extracted: 0, last_page: 0, truncated: false };

  try {
    if (!dryRun) {
      db = openCatalog();
      runId = beginResearchRun(db);
    }
    const summary = await collectResearch({
      dryRun,
      pageLimit,
      articleLimit,
      includeDetails: argv.includes('--include-details'),
      onPage: async (articles, page, progress) => {
        if (db) saveResearchPage(db, articles, runId);
        Object.assign(runStats, progress, { last_page: page });
      },
    });
    Object.assign(runStats, summary);
    if (db) {
      finishResearchRun(db, runId, {
        ...runStats,
        status: summary.details_failed ? 'partial' : 'completed',
      });
    }
    if (argv.includes('--json')) console.log(JSON.stringify(summary, null, 2));
    else {
      console.log(`pavelhala articles=${summary.articles_saved} pages=${summary.pages_fetched} details=${summary.details_fetched} readings=${summary.readings_extracted} detail_errors=${summary.details_failed} paywalled=${summary.paywalled} chart_images_omitted=${summary.charts_omitted}`);
      if (summary.truncated) console.log('(run reached an import limit; rerun with a higher limit to continue)');
      if (dryRun) console.log('(dry-run: nothing written)');
    }
  } catch (error) {
    if (db && runId !== null) {
      finishResearchRun(db, runId, { ...runStats, status: 'failed', error_text: error.message });
    }
    throw error;
  } finally {
    if (db) db.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[pavelhala] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { collectResearch, main, usage };

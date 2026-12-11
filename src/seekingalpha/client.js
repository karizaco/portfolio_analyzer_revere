'use strict';

/**
 * Seeking Alpha HTTP client (Premium cookie session).
 *
 * Full article bodies: GET /api/v3/articles/:id
 * Symbol news list (often includes content): GET /api/v3/symbols/:sym/news
 * Symbol analysis list (metadata): GET /api/v3/symbols/:sym/analysis
 */

const { loadSaCookies } = require('./cookies');

const BASE = 'https://seekingalpha.com';
const INCLUDE = 'author,sentiments,primaryTickers,secondaryTickers';

function withInclude(pathAndQuery) {
  const sep = pathAndQuery.includes('?') ? '&' : '?';
  return `${pathAndQuery}${sep}include=${INCLUDE}`;
}

/**
 * @param {object} [options]
 */
function createClient(options = {}) {
  const auth = loadSaCookies(options.cookiesPath);
  const userAgent = options.userAgent
    || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';

  /**
   * @param {string} pathAndQuery
   * @param {object} [opts]
   */
  async function api(pathAndQuery, opts = {}) {
    const url = pathAndQuery.startsWith('http') ? pathAndQuery : `${BASE}${pathAndQuery}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': userAgent,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: opts.referer || `${BASE}/`,
        Origin: BASE,
        Cookie: auth.header,
      },
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* captcha html */ }
    return {
      ok: res.ok,
      status: res.status,
      json,
      text,
      captcha: !!(json && (json.blockScript || json.appId === 'PXxgCxM9By'))
        || /px-captcha|PerimeterX/i.test(text.slice(0, 500)),
    };
  }

  async function symbolNews(symbol, pageSize = 5) {
    const sym = encodeURIComponent(String(symbol).toLowerCase());
    return api(
      withInclude(`/api/v3/symbols/${sym}/news?page[size]=${pageSize}`),
      { referer: `${BASE}/symbol/${String(symbol).toUpperCase()}` },
    );
  }

  async function symbolAnalysis(symbol, pageSize = 5) {
    const sym = encodeURIComponent(String(symbol).toLowerCase());
    return api(
      withInclude(`/api/v3/symbols/${sym}/analysis?page[size]=${pageSize}`),
      { referer: `${BASE}/symbol/${String(symbol).toUpperCase()}` },
    );
  }

  async function articleById(id) {
    return api(
      withInclude(`/api/v3/articles/${encodeURIComponent(id)}`),
      { referer: `${BASE}/` },
    );
  }

  /**
   * News IDs and article IDs are DIFFERENT namespaces that can collide.
   * Fetching a news id via /articles/:id returns an UNRELATED fullArticle
   * (measured 2026-12-09: Adeia news 4677919 -> Petco WOOF transcript).
   */
  async function newsById(id) {
    return api(
      withInclude(`/api/v3/news/${encodeURIComponent(id)}`),
      { referer: `${BASE}/` },
    );
  }

  return {
    auth,
    api,
    symbolNews,
    symbolAnalysis,
    articleById,
    newsById,
  };
}

function includedRow(included, rel) {
  if (!rel) return null;
  return included.get(`${rel.type}:${rel.id}`)
    || included.get(`tag:${rel.id}`)
    || included.get(`author:${rel.id}`)
    || included.get(`sentiment:${rel.id}`)
    || null;
}

function relList(rel) {
  if (!rel) return [];
  return Array.isArray(rel) ? rel : [rel];
}

function tickerTag(included, rel, role) {
  const inc = includedRow(included, rel);
  const attrs = inc?.attributes || {};
  const symbol = String(attrs.name || attrs.slug || '').toUpperCase();
  if (!symbol) return null;
  return {
    symbol,
    role,
    company: String(attrs.company || ''),
    exchange: String(attrs.exchange || ''),
    is_defunct: attrs.isDefunct ? 1 : 0,
  };
}

function sentimentOf(row, included) {
  const types = [];
  let at = '';
  for (const rel of relList(row.relationships?.sentiments?.data)) {
    const inc = includedRow(included, rel);
    const attrs = inc?.attributes || {};
    const type = String(attrs.type || attrs.sentiment || attrs.name || '').toLowerCase();
    if (type && !types.includes(type)) types.push(type);
    if (!at) at = String(attrs.createdAt || attrs.publishOn || attrs.created_at || '');
  }
  return { sentiment_type: types.join('|'), sentiment_at: at };
}

function summaryBullets(attrs) {
  const summary = attrs.summary;
  if (Array.isArray(summary)) return summary.map((line) => String(line || '').trim()).filter(Boolean).join('\n');
  return String(summary || '');
}

function themeSlugs(attrs) {
  const themes = attrs.themes;
  if (!themes || typeof themes !== 'object' || Array.isArray(themes)) return '';
  return Object.keys(themes).sort().join('|');
}

/**
 * Flatten a JSON:API list response into article-ish records.
 *
 * @param {object} payload
 * @param {string} symbol
 * @returns {object[]}
 */
function listItems(payload, symbol) {
  if (!payload || !Array.isArray(payload.data)) return [];
  const included = new Map();
  for (const row of payload.included || []) {
    included.set(`${row.type}:${row.id}`, row);
  }
  return payload.data.map((row) => {
    const attrs = row.attributes || {};
    const authorRel = row.relationships?.author?.data;
    let authorName = '';
    let authorId = '';
    let authorSlug = '';
    if (authorRel) {
      authorId = String(authorRel.id || '');
      const a = includedRow(included, authorRel);
      authorName = a?.attributes?.nick || a?.attributes?.name || '';
      authorSlug = String(a?.attributes?.slug || '');
    }
    const tickerTags = [];
    for (const [role, key] of [['primary', 'primaryTickers'], ['secondary', 'secondaryTickers']]) {
      for (const rel of relList(row.relationships?.[key]?.data)) {
        const tag = tickerTag(included, rel, role);
        if (tag) tickerTags.push(tag);
      }
    }
    const tickers = new Set([String(symbol || '').toUpperCase()].filter(Boolean));
    for (const tag of tickerTags) tickers.add(tag.symbol);
    const primary = tickerTags.find((tag) => tag.role === 'primary') || null;
    const sentiment = sentimentOf(row, included);
    return {
      sa_id: String(row.id),
      content_type: String(row.type || ''),
      title: String(attrs.title || ''),
      publish_at: String(attrs.publishOn || ''),
      is_paywalled: attrs.isPaywalled ? 1 : 0,
      is_locked_pro: attrs.isLockedPro ? 1 : 0,
      is_mpw_locked: attrs.isMpwLocked ? 1 : 0,
      is_exclusive: attrs.isExclusive ? 1 : 0,
      is_transcript: attrs.isTranscript ? 1 : 0,
      last_modified: String(attrs.lastModified || ''),
      body_html: String(attrs.content || ''),
      author_name: authorName,
      author_id: authorId,
      author_slug: authorSlug,
      symbol: String(symbol || '').toUpperCase(),
      tickers: [...tickers].filter(Boolean).sort(),
      ticker_tags: tickerTags,
      primary_company: primary ? primary.company : '',
      primary_exchange: primary ? primary.exchange : '',
      summary_bullets: summaryBullets(attrs),
      themes: themeSlugs(attrs),
      sentiment_type: sentiment.sentiment_type,
      sentiment_at: sentiment.sentiment_at,
      path: attrs.path || attrs.slug || '',
    };
  });
}

/**
 * Normalize a single /articles/:id payload.
 *
 * @param {object} payload
 * @param {string} symbol
 */
function articleItem(payload, symbol) {
  const row = payload?.data;
  if (!row) return null;
  const list = listItems({ data: [row], included: payload.included || [] }, symbol);
  const item = list[0];
  if (!item) return null;
  const attrs = row.attributes || {};
  item.body_html = String(attrs.content || item.body_html || '');
  item.path = attrs.uri || attrs.path || item.path || '';
  if (item.path && !item.path.startsWith('http')) {
    item.url = `https://seekingalpha.com${item.path.startsWith('/') ? '' : '/'}${item.path}`;
  } else {
    item.url = item.path || `https://seekingalpha.com/article/${item.sa_id}`;
  }
  return item;
}

module.exports = {
  INCLUDE,
  withInclude,
  createClient,
  listItems,
  articleItem,
};

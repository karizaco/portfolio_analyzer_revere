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
      `/api/v3/symbols/${sym}/news?page[size]=${pageSize}&include=author,primaryTickers,secondaryTickers`,
      { referer: `${BASE}/symbol/${String(symbol).toUpperCase()}` },
    );
  }

  async function symbolAnalysis(symbol, pageSize = 5) {
    const sym = encodeURIComponent(String(symbol).toLowerCase());
    return api(
      `/api/v3/symbols/${sym}/analysis?page[size]=${pageSize}&include=author,primaryTickers,secondaryTickers`,
      { referer: `${BASE}/symbol/${String(symbol).toUpperCase()}` },
    );
  }

  async function articleById(id) {
    return api(
      `/api/v3/articles/${encodeURIComponent(id)}?include=author,primaryTickers,secondaryTickers`,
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
      `/api/v3/news/${encodeURIComponent(id)}?include=author,primaryTickers,secondaryTickers`,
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
    if (authorRel) {
      authorId = String(authorRel.id || '');
      const a = included.get(`author:${authorRel.id}`) || included.get(`${authorRel.type}:${authorRel.id}`);
      authorName = a?.attributes?.nick || a?.attributes?.name || '';
    }
    const tickers = new Set([String(symbol || '').toUpperCase()].filter(Boolean));
    for (const key of ['primaryTickers', 'secondaryTickers']) {
      const rel = row.relationships?.[key]?.data;
      const list = Array.isArray(rel) ? rel : (rel ? [rel] : []);
      for (const t of list) {
        const inc = included.get(`tag:${t.id}`) || included.get(`ticker:${t.id}`) || included.get(`${t.type}:${t.id}`);
        const name = inc?.attributes?.name || inc?.attributes?.slug || '';
        if (name) tickers.add(String(name).toUpperCase());
      }
    }
    return {
      sa_id: String(row.id),
      content_type: String(row.type || ''),
      title: String(attrs.title || ''),
      publish_at: String(attrs.publishOn || ''),
      is_paywalled: attrs.isPaywalled ? 1 : 0,
      is_locked_pro: attrs.isLockedPro ? 1 : 0,
      is_mpw_locked: attrs.isMpwLocked ? 1 : 0,
      body_html: String(attrs.content || ''),
      author_name: authorName,
      author_id: authorId,
      symbol: String(symbol || '').toUpperCase(),
      tickers: [...tickers].filter(Boolean).sort(),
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
  createClient,
  listItems,
  articleItem,
};

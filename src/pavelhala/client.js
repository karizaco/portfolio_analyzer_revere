'use strict';

const crypto = require('node:crypto');
const { API_URL, LANGUAGE } = require('./source');

const USER = Object.freeze({ id: -1, email: '', token: '', sub: false });
const USER_AGENT = 'portfolio-analyzer/1.0 (public SpreadCharts research importer)';
const MAX_RESPONSE_BYTES = 24 * 1024 * 1024;
const PREMIUM_GATE = 'get the premium version to continue reading the article';

function apiRequest(page, articleId) {
  const method = articleId ? 'getArticle' : 'getResearch';
  const key = articleId ? 'researchDetail' : 'researchData';
  const request = { user: USER, lang: LANGUAGE, method };
  if (articleId) request.article_id = String(articleId);
  else request.page = Number(page);
  return {
    robj: {
      user: USER,
      rkeys: [key],
      chain: [{ i: 0, dkey: key, action: 'research', request }],
    },
  };
}

async function readBoundedBody(response, limit = MAX_RESPONSE_BYTES) {
  const declared = Number(response.headers && response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    throw new Error(`SpreadCharts response exceeds ${limit} bytes`);
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > limit) throw new Error(`SpreadCharts response exceeds ${limit} bytes`);
    return buffer.toString('utf8');
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error(`SpreadCharts response exceeds ${limit} bytes`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

async function requestData(payload, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('fetch is unavailable; use Node.js 18 or newer');
  const response = await fetchImpl(options.apiUrl || API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      origin: 'https://app.spreadcharts.com',
      referer: 'https://app.spreadcharts.com/research',
      'user-agent': USER_AGENT,
    },
    body: JSON.stringify(payload),
    signal: options.signal || AbortSignal.timeout(30_000),
  });
  if (!response || !response.ok) {
    throw new Error(`SpreadCharts request failed: HTTP ${response && response.status != null ? response.status : 'unknown'}`);
  }
  const contentType = response.headers && response.headers.get
    ? String(response.headers.get('content-type') || '').toLowerCase() : '';
  // SpreadCharts currently labels its JSON API response as text/html.
  // Accept that known response type, then validate the JSON shape below.
  if (contentType && !contentType.includes('application/json') && !contentType.includes('text/html')) {
    throw new Error(`SpreadCharts returned ${contentType}, expected JSON`);
  }
  const text = await readBoundedBody(response, options.maxResponseBytes || MAX_RESPONSE_BYTES);
  let json;
  try {
    json = JSON.parse(text);
  } catch (_) {
    throw new Error(`SpreadCharts returned invalid JSON (${contentType || 'unknown content type'})`);
  }
  if (json.check !== true || !json.data || typeof json.data !== 'object') {
    throw new Error('SpreadCharts API response did not contain the expected public data');
  }
  return json.data;
}

function stringValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function validIsoDate(value) {
  const date = stringValue(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
}

function parseResearchPage(data, page) {
  const listing = data && data.researchData;
  if (!listing || typeof listing !== 'object' || Array.isArray(listing)) {
    throw new Error(`SpreadCharts page ${page} is missing researchData`);
  }
  return Object.entries(listing)
    .map(([id, item]) => {
      const date = stringValue(item && item.date);
      const slug = stringValue(item && item.slug);
      const title = stringValue(item && item.title);
      if (!validIsoDate(date) || !/^\d{8}$/.test(id) || id !== date.replace(/-/g, '') || !slug || !title) {
        throw new Error(`SpreadCharts page ${page} contains an invalid article record (${id})`);
      }
      const tags = item.tags && typeof item.tags === 'object' && !Array.isArray(item.tags)
        ? item.tags : {};
      return {
        article_id: id,
        date,
        description: stringValue(item.description),
        slug,
        tags_json: JSON.stringify(tags),
        title,
        listing_page: Number(page),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.article_id.localeCompare(b.article_id));
}

function decodeEntities(value) {
  return String(value || '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, code) => {
    const lower = code.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'nbsp') return ' ';
    const numeric = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : Number(lower.slice(1));
    return Number.isFinite(numeric) && numeric > 0 && numeric <= 0x10ffff
      ? String.fromCodePoint(numeric) : whole;
  });
}

function articleHtmlToPublicText(html) {
  const source = String(html || '');
  const imageAlt = [];
  let chartImageCount = 0;
  const withoutImages = source.replace(/<img\b([^>]*)>/gi, (_tag, attributes) => {
    chartImageCount += 1;
    const match = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
    const alt = decodeEntities(match ? (match[1] || match[2] || '').trim() : '').trim();
    if (alt) imageAlt.push(alt);
    return ' [chart image] ';
  });
  let text = withoutImages
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote|tr)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  text = decodeEntities(text).replace(/\r/g, '').replace(/[\t ]+/g, ' ')
    .replace(/ *\n+ */g, '\n').trim();

  const gateIndex = text.toLowerCase().indexOf(PREMIUM_GATE);
  const paywalled = gateIndex >= 0;
  if (paywalled) text = text.slice(0, gateIndex).trim();
  return {
    public_text: text,
    access_status: paywalled ? 'paywalled' : 'public',
    paywall_gate: paywalled ? 1 : 0,
    chart_image_count: chartImageCount,
    image_alt_json: JSON.stringify(imageAlt),
    text_sha256: crypto.createHash('sha256').update(text, 'utf8').digest('hex'),
  };
}

async function fetchResearchPage(page, options = {}) {
  const data = await requestData(apiRequest(page), options);
  return parseResearchPage(data, page);
}

async function fetchResearchArticle(articleId, options = {}) {
  const data = await requestData(apiRequest(0, articleId), options);
  const item = data.researchDetail;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error(`SpreadCharts article ${articleId} is missing researchDetail`);
  }
  const date = stringValue(item.date);
  const slug = stringValue(item.slug);
  const title = stringValue(item.title);
  const html = stringValue(item.text);
  if (!validIsoDate(date) || !slug || !title || !html) {
    throw new Error(`SpreadCharts article ${articleId} has an invalid detail record`);
  }
  return {
    article_id: String(articleId),
    date,
    description: stringValue(item.description),
    slug,
    tags_json: JSON.stringify(item.tags && typeof item.tags === 'object' && !Array.isArray(item.tags) ? item.tags : {}),
    title,
    ...articleHtmlToPublicText(html),
  };
}

module.exports = {
  MAX_RESPONSE_BYTES,
  PREMIUM_GATE,
  articleHtmlToPublicText,
  fetchResearchArticle,
  fetchResearchPage,
  parseResearchPage,
  requestData,
  validIsoDate,
};

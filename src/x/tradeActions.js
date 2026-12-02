'use strict';

/**
 * X trade actions from post text (Phase 7).
 * Narrow verb+ticker rules — false actions are worse than misses.
 */

const PARSER_VERSION = 'x-actions-1';

const VERB_PATTERNS = [
  { action: 'open', re: /\b(?:bought|buying|long(?:ed)?|entered|added(?:\s+to)?|initiated)\b/i, side: 'long' },
  { action: 'open', re: /\b(?:shorted|shorting|short\s+sold)\b/i, side: 'short' },
  { action: 'add', re: /\b(?:added|adding|topped\s+up|increased)\b/i, side: null },
  { action: 'trim', re: /\b(?:trimmed|trimming|reduced|reducing|cut)\b/i, side: null },
  { action: 'exit', re: /\b(?:sold|selling|exited|exiting|closed|closing|out\s+of|flat)\b/i, side: null },
  { action: 'stop_out', re: /\b(?:stopped\s+out|stop(?:ped)?\s+out)\b/i, side: null },
];

const TICKER_RE = /\$([A-Z]{1,5})\b|(?<![A-Z])([A-Z]{2,5})(?![A-Z])/g;
const INTENT = /\b(?:watching|might|may|if|want|planning|considering|thinking|would|could|should|maybe)\b/i;
const NOT_TRADE = /\b(?:portfolio|watchlist|setups?|recap)\s*:/i;

function findTickers(text, lexicon) {
  const out = [];
  const seen = new Set();
  TICKER_RE.lastIndex = 0;
  let m;
  while ((m = TICKER_RE.exec(text)) !== null) {
    const t = (m[1] || m[2] || '').toUpperCase();
    if (!t || seen.has(t)) continue;
    if (lexicon && lexicon.size && !lexicon.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/**
 * @param {object} post
 * @param {object} [options]
 * @param {Set<string>} [options.lexicon]
 */
function parseTradePost(post, options = {}) {
  const text = String((post && (post.text || post.full_text || post.body)) || '').trim();
  if (!text || NOT_TRADE.test(text)) return [];
  if (INTENT.test(text) && !/\b(?:bought|sold|shorted|trimmed|exited|closed)\b/i.test(text)) {
    return [];
  }
  const lexicon = options.lexicon instanceof Set ? options.lexicon : new Set(options.lexicon || []);
  const tickers = findTickers(text, lexicon.size ? lexicon : null);
  if (!tickers.length) return [];

  let matched = null;
  for (const pattern of VERB_PATTERNS) {
    if (pattern.re.test(text)) {
      matched = pattern;
      break;
    }
  }
  if (!matched) return [];

  const asOf = String((post && (post.created_at || post.posted_at)) || '').slice(0, 10);
  const postId = String((post && (post.id || post.post_id)) || '');
  const handle = (post && (post.handle || options.handle)) || '';

  return tickers.slice(0, 3).map((ticker, index) => ({
    parser_version: PARSER_VERSION,
    handle,
    post_id: postId,
    message_id: postId,
    as_of_date: asOf,
    session_date: asOf,
    posted_at: (post && (post.created_at || post.posted_at)) || '',
    ticker,
    action: matched.action,
    side: matched.side || (matched.action === 'open' ? 'long' : 'long'),
    price: null,
    size_pct: null,
    fraction: null,
    fraction_basis: '',
    evidence_text: text.slice(0, 280),
    evidence_index: index,
  }));
}

function parseTradePosts(posts, options = {}) {
  const out = [];
  for (const post of posts || []) out.push(...parseTradePost(post, options));
  return out;
}

module.exports = {
  PARSER_VERSION,
  parseTradePost,
  parseTradePosts,
  findTickers,
};

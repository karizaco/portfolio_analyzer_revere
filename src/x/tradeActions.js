'use strict';

/**
 * X trade actions from post text (Phase 7).
 * Narrow verb+ticker rules — false actions are worse than misses.
 */

const PARSER_VERSION = 'x-actions-2';

const VERB_PATTERNS = [
  { action: 'stop_out', re: /\b(?:stopped\s+out|stop(?:ped)?\s+out)\b/i, side: null },
  { action: 'open', re: /\b(?:bought|buy(?:ing)?|long(?:ed)?|entered|initiated)\b/i, side: 'long' },
  { action: 'open', re: /\b(?:shorted|shorting|short\s+sold)\b/i, side: 'short' },
  { action: 'add', re: /\b(?:added|adding|topped\s+up|increased)\b/i, side: null },
  { action: 'trim', re: /\b(?:trimmed|trimming|reduced|reducing|cut)\b/i, side: null },
  { action: 'exit', re: /\b(?:sold|selling|exited|exiting|closed|closing|out\s+of|flat)\b/i, side: null },
];

const TICKER_RE = /\$([A-Z]{1,5})\b|(?<![A-Z])([A-Z]{2,5})(?![A-Z])/g;
const INTENT_PREFIX = /\b(?:watching|might|may|if|want(?:s|ed)?\s+to|planning\s+to|considering|thinking\s+(?:about|of)|would|could|should|maybe)\b(?:\s+\w+){0,4}\s*$/i;
const NOT_TRADE = /\b(?:portfolio|watchlist|setups?|recap)\s*:/i;
const ACTION_CLAUSE_BREAK = /\b(?:but|however|whereas|although|though|then)\b/ig;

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

function sentenceBounds(text, index) {
  const before = text.slice(0, index);
  const start = Math.max(before.lastIndexOf('.'), before.lastIndexOf('!'), before.lastIndexOf('?'), before.lastIndexOf(';'), before.lastIndexOf('\n')) + 1;
  const after = text.slice(index);
  const endMatch = /[.!?;\n]/.exec(after);
  return { start, end: endMatch ? index + endMatch.index : text.length };
}

function actionClauseBounds(text, index) {
  const sentence = sentenceBounds(text, index);
  const before = text.slice(sentence.start, index);
  const after = text.slice(index, sentence.end);
  ACTION_CLAUSE_BREAK.lastIndex = 0;
  let start = sentence.start;
  let match;
  while ((match = ACTION_CLAUSE_BREAK.exec(before)) !== null) {
    start = sentence.start + match.index + match[0].length;
  }
  ACTION_CLAUSE_BREAK.lastIndex = 0;
  const next = ACTION_CLAUSE_BREAK.exec(after);
  return { start, end: next ? index + next.index : sentence.end };
}

function collectMatches(text, regex) {
  const flags = `${regex.flags.replace(/g/g, '')}g`;
  const scanner = new RegExp(regex.source, flags);
  const out = [];
  let match;
  while ((match = scanner.exec(text)) !== null) {
    out.push({ index: match.index, end: match.index + match[0].length, text: match[0] });
  }
  return out;
}

function findActionMatches(text) {
  return VERB_PATTERNS.flatMap((pattern) => collectMatches(text, pattern.re)
    .map((match) => ({ ...match, action: pattern.action, side: pattern.side })))
    .sort((a, b) => a.index - b.index || a.end - b.end);
}

function isIntentAction(text, action) {
  const { start } = actionClauseBounds(text, action.index);
  const before = text.slice(Math.max(start, action.index - 60), action.index);
  return INTENT_PREFIX.test(before);
}

function tickerMatches(text, lexicon) {
  const matches = [];
  TICKER_RE.lastIndex = 0;
  let match;
  while ((match = TICKER_RE.exec(text)) !== null) {
    const ticker = (match[1] || match[2] || '').toUpperCase();
    if (!ticker || (lexicon && lexicon.size && !lexicon.has(ticker))) continue;
    matches.push({ ticker, index: match.index, end: match.index + match[0].length });
  }
  return matches;
}

function nearestActionForTicker(text, ticker, actions) {
  const bounds = actionClauseBounds(text, ticker.index);
  const candidates = actions.filter((action) => (
    action.index >= bounds.start
    && action.index < bounds.end
  ));
  let best = null;
  for (const action of candidates) {
    const distance = ticker.index >= action.end
      ? ticker.index - action.end
      : (action.index >= ticker.end ? action.index - ticker.end : 0);
    if (!best || distance < best.distance
      || (distance === best.distance && action.index <= ticker.index && best.action.index > ticker.index)) {
      best = { action, distance };
    }
  }
  if (!best || best.distance > 80 || isIntentAction(text, best.action)) return null;
  return best.action;
}

function nearestTickerForAction(text, action, symbols) {
  const bounds = actionClauseBounds(text, action.index);
  const candidates = symbols.filter((symbol) => symbol.index >= bounds.start && symbol.index < bounds.end);
  let best = null;
  for (const symbol of candidates) {
    const distance = symbol.index >= action.end
      ? symbol.index - action.end
      : (action.index >= symbol.end ? action.index - symbol.end : 0);
    if (!best || distance < best.distance) best = { symbol, distance };
  }
  return best && best.distance <= 80 ? best.symbol : null;
}

function isIntentTicker(text, symbol, actions) {
  const bounds = actionClauseBounds(text, symbol.index);
  const beforeTicker = text.slice(bounds.start, symbol.index);
  const commaStart = Math.max(beforeTicker.lastIndexOf(','), beforeTicker.lastIndexOf(':')) + 1;
  const previousAction = actions
    .filter((action) => action.index >= bounds.start && action.end <= symbol.index)
    .sort((a, b) => b.end - a.end)[0];
  const before = text.slice(Math.max(bounds.start + commaStart, previousAction ? previousAction.end : symbol.index - 40), symbol.index);
  const afterAll = text.slice(symbol.end, Math.min(bounds.end, symbol.end + 40));
  const nextComma = Math.min(...[afterAll.indexOf(','), afterAll.indexOf(':')].filter((index) => index >= 0), afterAll.length);
  const after = afterAll.slice(0, nextComma);
  const intentCue = /\b(?:watching|might|may|maybe|if|considering|thinking\s+(?:about|of)|planning\s+to|could|would|should|want(?:s|ed)?\s+to)\b/i;
  return intentCue.test(before) || intentCue.test(after);
}

/**
 * @param {object} post
 * @param {object} [options]
 * @param {Set<string>} [options.lexicon]
 */
function parseTradePost(post, options = {}) {
  const text = String((post && (post.text || post.full_text || post.body)) || '').trim();
  if (!text || NOT_TRADE.test(text)) return [];
  const lexicon = options.lexicon instanceof Set ? options.lexicon : new Set(options.lexicon || []);
  const symbols = tickerMatches(text, lexicon.size ? lexicon : null).slice(0, 3);
  const actionMatches = findActionMatches(text);
  if (!symbols.length || !actionMatches.length) return [];

  const asOf = String((post && (post.created_at || post.posted_at)) || '').slice(0, 10);
  const postId = String((post && (post.id || post.post_id)) || '');
  const handle = (post && (post.handle || options.handle)) || '';

  const pairs = new Map();
  const addPair = (symbol, action) => {
    if (!symbol || !action || isIntentAction(text, action) || isIntentTicker(text, symbol, actionMatches)) return;
    pairs.set(`${symbol.ticker}|${action.index}|${action.action}`, { symbol, action });
  };
  for (const symbol of symbols) {
    const action = nearestActionForTicker(text, symbol, actionMatches);
    addPair(symbol, action);
  }
  for (const action of actionMatches) {
    addPair(nearestTickerForAction(text, action, symbols), action);
  }

  return [...pairs.values()]
    .sort((a, b) => a.action.index - b.action.index || a.symbol.index - b.symbol.index)
    .map(({ symbol, action }, index) => ({
      parser_version: PARSER_VERSION,
      handle,
      post_id: postId,
      message_id: postId,
      as_of_date: asOf,
      session_date: asOf,
      posted_at: (post && (post.created_at || post.posted_at)) || '',
      ticker: symbol.ticker,
      action: action.action,
      side: action.side || '',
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

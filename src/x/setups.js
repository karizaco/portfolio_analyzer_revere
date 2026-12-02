'use strict';

/**
 * X setup extraction (Phase 8).
 * Trigger / stop / target language from setup-oriented posts.
 */

const PARSER_VERSION = 'x-setups-1';

const SETUP_CUE = /\b(?:setup|idea|watching|trigger|breakout|breakdown|long\s+above|short\s+below|entry|stop|target|risk)\b/i;
const TICKER_RE = /\$([A-Z]{1,5})\b|(?<![A-Z])([A-Z]{2,5})(?![A-Z])/g;
const LEVEL = /(?:\$)?(\d{1,5}(?:\.\d{1,4})?)/g;
const TRIGGER = /\b(?:trigger|entry|break(?:ing|s)?\s+(?:above|below)|long\s+above|short\s+below|buy\s+above|sell\s+below)\b[^.\n]{0,40}?(\$?\d{1,5}(?:\.\d{1,4})?)/i;
const STOP = /\b(?:stop|stops|invalid(?:ation)?|risk)\b[^.\n]{0,40}?(\$?\d{1,5}(?:\.\d{1,4})?)/i;
const TARGET = /\b(?:target|tgt|pt|objective|take\s*profit|tp)\b[^.\n]{0,40}?(\$?\d{1,5}(?:\.\d{1,4})?)/i;
const BULL = /\b(?:long|bullish|breakout|above)\b/i;
const BEAR = /\b(?:short|bearish|breakdown|below)\b/i;
const TIMEFRAME = /\b((?:daily|weekly|monthly|intraday|\d+\s*(?:min|m|h|hour|day|week)s?))\b/i;
const PATTERN = /\b(flag|wedge|triangle|cup(?:\s+and\s+handle)?|hs|head\s+and\s+shoulders|range|channel|base)\b/i;

function firstTicker(text, lexicon) {
  TICKER_RE.lastIndex = 0;
  let m;
  while ((m = TICKER_RE.exec(text)) !== null) {
    const t = (m[1] || m[2] || '').toUpperCase();
    if (!t) continue;
    if (lexicon && lexicon.size && !lexicon.has(t)) continue;
    return t;
  }
  return '';
}

function num(match) {
  if (!match) return null;
  const n = Number(String(match).replace(/\$/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {object} post
 * @param {object} [options]
 */
function extractSetupFromPost(post, options = {}) {
  const text = String((post && (post.text || post.full_text || post.body)) || '').trim();
  if (!text || !SETUP_CUE.test(text)) return null;
  const lexicon = options.lexicon instanceof Set ? options.lexicon : new Set(options.lexicon || []);
  const ticker = firstTicker(text, lexicon.size ? lexicon : null);
  if (!ticker) return null;

  let bias = 'neutral';
  if (BULL.test(text) && !BEAR.test(text)) bias = 'bullish';
  else if (BEAR.test(text) && !BULL.test(text)) bias = 'bearish';
  else if (BULL.test(text) && BEAR.test(text)) {
    bias = text.toLowerCase().indexOf('short') < text.toLowerCase().indexOf('long') ? 'bearish' : 'bullish';
  }

  const triggerM = text.match(TRIGGER);
  const stopM = text.match(STOP);
  const targetM = text.match(TARGET);
  const tf = text.match(TIMEFRAME);
  const pat = text.match(PATTERN);

  return {
    parser_version: PARSER_VERSION,
    handle: (post && (post.handle || options.handle)) || '',
    post_id: String((post && (post.id || post.post_id)) || ''),
    as_of_date: String((post && (post.created_at || post.posted_at)) || '').slice(0, 10),
    ticker,
    bias,
    side: bias === 'bearish' ? 'short' : 'long',
    trigger_price: num(triggerM && triggerM[1]),
    stop_price: num(stopM && stopM[1]),
    target_price: num(targetM && targetM[1]),
    pattern: pat ? pat[1].toLowerCase().replace(/\s+/g, '_') : '',
    timeframe: tf ? tf[1].toLowerCase() : '',
    state: 'open',
    evidence_text: text.slice(0, 280),
  };
}

function extractSetupsFromPosts(posts, options = {}) {
  const out = [];
  for (const post of posts || []) {
    const setup = extractSetupFromPost(post, options);
    if (setup) out.push(setup);
  }
  return out;
}

module.exports = {
  PARSER_VERSION,
  extractSetupFromPost,
  extractSetupsFromPosts,
};

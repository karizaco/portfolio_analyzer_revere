'use strict';

/**
 * X setup extraction (Phase 8).
 * Trigger / stop / target language from setup-oriented posts.
 */

const PARSER_VERSION = 'x-setups-3';

const TICKER_RE = /\$([A-Z]{1,5})\b|(?<![A-Z])([A-Z]{2,5})(?![A-Z])/g;
const SETUP_CUES = /\b(?:setup|idea|watching|trigger|breakout|breakdown|long\s+above|short\s+below|entry|stop|target|risk)\b/gi;
const DIRECTION_CUES = [
  { bias: 'bullish', re: /\b(?:long|bullish|breakout|break(?:ing|s)?\s+above|buy\s+above)\b/gi },
  { bias: 'bearish', re: /\b(?:short|bearish|breakdown|break(?:ing|s)?\s+below|sell\s+below)\b/gi },
];
const TRIGGER = /\b(?:trigger|entry|break(?:ing|s)?\s+(?:above|below)|long\s+above|short\s+below|buy\s+above|sell\s+below)\b[^.\n]{0,40}?(\$?\d{1,5}(?:\.\d{1,4})?)/i;
const STOP = /\b(?:stop|stops|invalid(?:ation)?|risk)\b[^.\n]{0,40}?(\$?\d{1,5}(?:\.\d{1,4})?)/i;
const TARGET = /\b(?:target|tgt|pt|objective|take\s*profit|tp)\b[^.\n]{0,40}?(\$?\d{1,5}(?:\.\d{1,4})?)/i;
const TIMEFRAME = /\b((?:daily|weekly|monthly|intraday|\d+\s*(?:min|m|h|hour|day|week)s?))\b/i;
const PATTERN = /\b(flag|wedge|triangle|cup(?:\s+and\s+handle)?|hs|head\s+and\s+shoulders|range|channel|base)\b/i;
const DIRECTION_NEGATION = /\b(?:not|never|no\s+longer|isn't|is\s+not|aren't|are\s+not|wasn't|was\s+not|don't|do\s+not|didn't|did\s+not|cannot|can't)\b(?:\s+\w+){0,3}\s*$/i;
const SETUP_CLAUSE_BREAK = /\b(?:but|however|whereas|although|though|while|then)\b|,\s*(?=(?:long|short|bullish|bearish|breakout|breakdown|buy|sell)\b)/ig;

function collectMatches(text, regex) {
  const scanner = new RegExp(regex.source, `${regex.flags.replace(/g/g, '')}g`);
  const matches = [];
  let match;
  while ((match = scanner.exec(text)) !== null) {
    matches.push({
      index: match.index,
      end: match.index + match[0].length,
      text: match[0],
      value: match[1] || match[0],
    });
  }
  return matches;
}

function tickerMatches(text, lexicon) {
  return collectMatches(text, TICKER_RE)
    .map((match) => ({ ...match, ticker: String(match.value).toUpperCase() }))
    .filter((match) => !lexicon || !lexicon.size || lexicon.has(match.ticker));
}

function sentenceBounds(text, index) {
  const before = text.slice(0, index);
  const start = Math.max(before.lastIndexOf('.'), before.lastIndexOf('!'), before.lastIndexOf('?'), before.lastIndexOf(';'), before.lastIndexOf('\n')) + 1;
  const after = text.slice(index);
  const endMatch = /[.!?;\n]/.exec(after);
  return { start, end: endMatch ? index + endMatch.index : text.length };
}

function setupClauseBounds(text, index) {
  const sentence = sentenceBounds(text, index);
  const before = text.slice(sentence.start, index);
  const after = text.slice(index, sentence.end);
  SETUP_CLAUSE_BREAK.lastIndex = 0;
  let start = sentence.start;
  let match;
  while ((match = SETUP_CLAUSE_BREAK.exec(before)) !== null) {
    start = sentence.start + match.index + match[0].length;
  }
  SETUP_CLAUSE_BREAK.lastIndex = 0;
  const next = SETUP_CLAUSE_BREAK.exec(after);
  return { start, end: next ? index + next.index : sentence.end };
}

function cueIsNegated(text, index, clauseStart) {
  const before = text.slice(Math.max(clauseStart, index - 50), index);
  if (/\bnot\s+only\b/i.test(before)) return false;
  return DIRECTION_NEGATION.test(before);
}

function biasNearTicker(text, ticker, bounds) {
  const sentence = text.slice(bounds.start, bounds.end);
  const cues = DIRECTION_CUES.flatMap(({ bias, re }) => collectMatches(sentence, re)
    .map((match) => ({ ...match, bias, absoluteIndex: bounds.start + match.index })))
    .filter((cue) => !cueIsNegated(text, cue.absoluteIndex, bounds.start))
    .map((cue) => ({ ...cue, distance: Math.abs(cue.absoluteIndex - ticker.index) }))
    .filter((cue) => cue.distance <= 80)
    .sort((a, b) => a.distance - b.distance || a.absoluteIndex - b.absoluteIndex);

  if (!cues.length) return { bias: 'neutral', conflict: false };
  const closest = cues.filter((cue) => cue.distance === cues[0].distance);
  const biases = new Set(closest.map((cue) => cue.bias));
  return biases.size === 1
    ? { bias: closest[0].bias, conflict: false }
    : { bias: 'neutral', conflict: true };
}

function nearestLevel(text, regex, tickerIndex, bounds) {
  const sentence = text.slice(bounds.start, bounds.end);
  const matches = collectMatches(sentence, regex)
    .map((match) => ({ ...match, absoluteIndex: bounds.start + match.index }))
    .filter((match) => match.value)
    .map((match) => ({ ...match, distance: Math.abs(match.absoluteIndex - tickerIndex) }))
    .filter((match) => match.distance <= 100)
    .sort((a, b) => a.distance - b.distance || a.absoluteIndex - b.absoluteIndex);
  return matches.length ? matches[0].value : null;
}

function nearestTextMatch(text, regex, tickerIndex, bounds) {
  const sentence = text.slice(bounds.start, bounds.end);
  const matches = collectMatches(sentence, regex)
    .map((match) => ({ ...match, absoluteIndex: bounds.start + match.index }))
    .sort((a, b) => Math.abs(a.absoluteIndex - tickerIndex) - Math.abs(b.absoluteIndex - tickerIndex));
  return matches.length ? matches[0].value : '';
}

function num(match) {
  if (!match) return null;
  const n = Number(String(match).replace(/\$/g, ''));
  return Number.isFinite(n) ? n : null;
}

function extractSetupsFromPost(post, options = {}) {
  const text = String((post && (post.text || post.full_text || post.body)) || '').trim();
  if (!text) return [];
  const lexicon = options.lexicon instanceof Set ? options.lexicon : new Set(options.lexicon || []);
  const symbols = tickerMatches(text, lexicon.size ? lexicon : null);
  const candidates = [];

  for (const ticker of symbols) {
    const bounds = setupClauseBounds(text, ticker.index);
    const sentence = text.slice(bounds.start, bounds.end);
    const setupCues = collectMatches(sentence, SETUP_CUES)
      .map((match) => Math.abs(bounds.start + match.index - ticker.index));
    if (!setupCues.length || Math.min(...setupCues) > 80) continue;

    const biasResult = biasNearTicker(text, ticker, bounds);
    const bias = biasResult.bias;
    const trigger = nearestLevel(text, TRIGGER, ticker.index, bounds);
    const stop = nearestLevel(text, STOP, ticker.index, bounds);
    const target = nearestLevel(text, TARGET, ticker.index, bounds);
    const timeframe = nearestTextMatch(text, TIMEFRAME, ticker.index, bounds);
    const pattern = nearestTextMatch(text, PATTERN, ticker.index, bounds);
    candidates.push({
      parser_version: PARSER_VERSION,
      handle: (post && (post.handle || options.handle)) || '',
      post_id: String((post && (post.id || post.post_id)) || ''),
      as_of_date: String((post && (post.created_at || post.posted_at)) || '').slice(0, 10),
      ticker: ticker.ticker,
      bias,
      side: bias === 'bullish' ? 'long' : (bias === 'bearish' ? 'short' : ''),
      trigger_price: num(trigger),
      stop_price: num(stop),
      target_price: num(target),
      pattern: String(pattern || '').toLowerCase().replace(/\s+/g, '_'),
      timeframe: String(timeframe || '').toLowerCase(),
      _biasConflict: biasResult.conflict,
      state: 'open',
      evidence_text: text.slice(0, 280),
    });
  }

  const byTicker = new Map();
  for (const candidate of candidates) {
    const existing = byTicker.get(candidate.ticker);
    if (!existing) {
      byTicker.set(candidate.ticker, candidate);
      continue;
    }
    if (existing._biasConflict || candidate._biasConflict) {
      existing.bias = 'neutral';
      existing.side = '';
      existing._biasConflict = true;
    }
    if ((existing.bias === 'bullish' && candidate.bias === 'bearish')
      || (existing.bias === 'bearish' && candidate.bias === 'bullish')) {
      existing.bias = 'neutral';
      existing.side = '';
      existing._directionConflict = true;
    } else if (!existing._directionConflict && !existing._biasConflict
      && existing.bias === 'neutral' && candidate.bias !== 'neutral') {
      existing.bias = candidate.bias;
      existing.side = candidate.side;
    }
    for (const field of ['trigger_price', 'stop_price', 'target_price']) {
      existing._conflicts ||= new Set();
      if (existing._conflicts.has(field)) continue;
      if (existing[field] == null) existing[field] = candidate[field];
      else if (candidate[field] != null && existing[field] !== candidate[field]) {
        existing[field] = null;
        existing._conflicts.add(field);
      }
    }
    for (const field of ['pattern', 'timeframe']) {
      existing._conflicts ||= new Set();
      if (existing._conflicts.has(field)) continue;
      if (!existing[field]) existing[field] = candidate[field];
      else if (candidate[field] && existing[field] !== candidate[field]) {
        existing[field] = '';
        existing._conflicts.add(field);
      }
    }
  }
  return [...byTicker.values()].map((candidate) => {
    delete candidate._biasConflict;
    delete candidate._directionConflict;
    delete candidate._conflicts;
    return candidate;
  });
}

function extractSetupFromPost(post, options = {}) {
  return extractSetupsFromPost(post, options)[0] || null;
}

function extractSetupsFromPosts(posts, options = {}) {
  return (posts || []).flatMap((post) => extractSetupsFromPost(post, options));
}

module.exports = {
  PARSER_VERSION,
  extractSetupFromPost,
  extractSetupsFromPost,
  extractSetupsFromPosts,
};

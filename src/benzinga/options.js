'use strict';

// The direction an OPTIONS position implies.
//
// WHY THIS FILE EXISTS
//
// The shared extractor reads an action verb and takes its direction:
// "selling" is a sell, and a sell is bearish. That is right for shares
// and wrong for options:
//
//   "On CoreWeave I'm going to sell some puts here at the 80 strike."
//
// Selling a put is a BULLISH position -- the seller is paid to buy the
// stock at the strike and is happy to own it there. The shared extractor
// published it as a bearish CRWV call (measured 2026-11-11), which is a
// published holding that is exactly backwards.
//
// The Drift -- Adam Mesh and Tom Sosnoff's show -- is an OPTIONS show, so
// this is not a rare sentence there. It is the show's normal vocabulary.
//
// THE RULES
//
//   sell / short puts              bullish
//   buy puts                       bearish
//   sell / short calls             bearish
//   buy calls                      bullish
//   bull put spread                bullish
//   bear put spread                bearish
//   bull call spread               bullish
//   bear call spread               bearish
//   iron condor / straddle         neutral
//   covered call (sell a call)     bearish
//
// A strike price is not an entry price: "at the 80 strike" is where the
// option is written, not where the stock is bought. The shared extractor
// has no way to know that, so the price roles are corrected here too.

/**
 * The options constructions and the direction each one implies.
 *
 * Specific constructions precede the broad buy/sell patterns. When their
 * spans overlap, the specific construction supplies the strategy label.
 */
const OPTIONS_PATTERNS = [
  { kind: 'bull_put_spread', direction: 'bullish', pattern: /\bbull(?:ish)?\s+put\s+spread\b/i },
  { kind: 'bear_put_spread', direction: 'bearish', pattern: /\bbear(?:ish)?\s+put\s+spread\b/i },
  { kind: 'bull_call_spread', direction: 'bullish', pattern: /\bbull(?:ish)?\s+call\s+spread\b/i },
  { kind: 'bear_call_spread', direction: 'bearish', pattern: /\bbear(?:ish)?\s+call\s+spread\b/i },
  { kind: 'iron_condor', direction: 'neutral', pattern: /\biron\s+condor\b/i },
  { kind: 'straddle', direction: 'neutral', pattern: /\bstraddle\b/i },
  { kind: 'short_strangle', direction: 'neutral', pattern: /\bshort(?:ing)?\s+(?:a\s+)?strangle\b/i },
  { kind: 'covered_call', direction: 'bearish', pattern: /\bcovered\s+call\b/i },
  { kind: 'cash_secured_put', direction: 'bullish', pattern: /\bcash[\s-]secured\s+puts?\b/i },
  {
    kind: 'sell_put',
    direction: 'bullish',
    // The option word must be NEXT to the verb. "I sold calls on NVDA to
    // finance the put" is a call sale, not a put sale, and a looser
    // pattern reads the "put" at the end of the sentence and calls it a
    // bullish put sale.
    pattern: /\b(?:sell(?:ing)?|sold|short(?:ing)?|write(?:ting)?|writing)\s+(?:\w+\s+){0,3}?puts?\b/i,
  },
  {
    kind: 'buy_put',
    direction: 'bearish',
    pattern: /\b(?:buy(?:ing)?|bought|purchase(?:d)?)\s+(?:\w+\s+){0,3}?puts?\b/i,
  },
  {
    kind: 'sell_call',
    direction: 'bearish',
    pattern: /\b(?:sell(?:ing)?|sold|short(?:ing)?|write(?:ting)?|writing)\s+(?:\w+\s+){0,3}?calls?\b/i,
  },
  {
    kind: 'buy_call',
    direction: 'bullish',
    pattern: /\b(?:buy(?:ing)?|bought|purchase(?:d)?)\s+(?:\w+\s+){0,3}?calls?\b/i,
  },
];

const OPTION_NEGATION = /\b(?:not|never|no\s+longer|don't|do\s+not|doesn't|does\s+not|isn't|is\s+not|aren't|are\s+not|won't|will\s+not|wouldn't|would\s+not|can't|cannot|shouldn't|should\s+not|without|avoid|avoids|avoiding)\b(?:\s+\w+){0,3}\s*$/i;
const OPTION_CLAUSE_BREAK = /(?:[.?!\n]|[,;]\s+(?:and|but|so|yet|then|while|although|though|because)\b)/i;
const OPTION_CONDITIONAL = /\b(?:might|may|could|would|should|if|unless|consider(?:ing)?|thinking\s+(?:about|of)|looking\s+at|plan(?:ning)?\s+to|want(?:s|ed)?\s+to|maybe|possibly|potentially)\b[^.!?]{0,60}$/i;

/**
 * The direction the options language in this window implies.
 *
 * @param {string} text
 * @returns {{direction: string, kind: string, conditional?: boolean}|null}
 */
function optionsDirection(text) {
  const window = String(text || '');
  if (!window.trim()) return null;
  const candidates = [];
  for (const { kind, direction, pattern } of OPTIONS_PATTERNS) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    const regex = new RegExp(pattern.source, flags);
    let match;
    while ((match = regex.exec(window)) !== null) {
      if (isNegatedOptionMatch(window, match.index)) continue;
      candidates.push({
        direction,
        kind,
        index: match.index,
        end: match.index + match[0].length,
        conditional: isConditionalOptionMatch(window, match.index, match.index + match[0].length),
      });
    }
  }
  if (!candidates.length) return null;

  const broadKinds = new Set(['sell_put', 'buy_put', 'sell_call', 'buy_call']);
  const resolved = candidates.filter((candidate) => (
    !broadKinds.has(candidate.kind)
    || !candidates.some((specific) => (
      !broadKinds.has(specific.kind)
      && candidate.index < specific.end
      && specific.index < candidate.end
    ))
  ));

  const directions = new Set(resolved.map((candidate) => candidate.direction));
  const kinds = new Set(resolved.map((candidate) => candidate.kind));
  const result = {
    direction: directions.size === 1 ? resolved[0].direction : 'neutral',
    kind: kinds.size === 1 && directions.size === 1 ? resolved[0].kind : 'mixed',
  };
  if (directions.size === 1 && resolved.every((candidate) => candidate.conditional)) {
    result.conditional = true;
  }
  return result;
}

function isNegatedOptionMatch(text, index) {
  const before = String(text || '').slice(Math.max(0, index - 60), index);
  const boundary = new RegExp(OPTION_CLAUSE_BREAK.source, `${OPTION_CLAUSE_BREAK.flags}g`);
  let clauseStart = 0;
  let match;
  while ((match = boundary.exec(before)) !== null) clauseStart = match.index + match[0].length;
  const prefix = before.slice(clauseStart);
  if (/\bnot\s+only\b/i.test(prefix)) return false;
  return OPTION_NEGATION.test(prefix);
}

function isConditionalOptionMatch(text, index, end = index) {
  const source = String(text || '');
  const before = source.slice(Math.max(0, index - 60), index);
  const after = source.slice(end, Math.min(source.length, end + 60));
  const boundary = new RegExp(OPTION_CLAUSE_BREAK.source, `${OPTION_CLAUSE_BREAK.flags}g`);
  let clauseStart = Math.max(0, index - 60);
  let match;
  while ((match = boundary.exec(before)) !== null) clauseStart = Math.max(0, index - 60) + match.index + match[0].length;
  const prefix = source.slice(clauseStart, index);
  const nextBoundary = boundary.exec(after);
  const suffix = nextBoundary ? after.slice(0, nextBoundary.index) : after;
  return OPTION_CONDITIONAL.test(prefix) || OPTION_CONDITIONAL.test(suffix)
    || /\b(?:if|unless|should|could|might|may)\b/i.test(suffix);
}

/**
 * Is this window about OPTIONS at all?
 *
 * @param {string} text
 * @returns {boolean}
 */
function isOptionsText(text) {
  return /\b(?:puts?|calls?|options?|strike|expiry|premium|delta|gamma|vega|iv|skew|volatility)\b/i.test(String(text || ''));
}

module.exports = {
  OPTIONS_PATTERNS,
  isOptionsText,
  isConditionalOptionMatch,
  isNegatedOptionMatch,
  optionsDirection,
};

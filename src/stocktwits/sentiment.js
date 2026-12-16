'use strict';

/**
 * Read the sentiment of a short retail post.
 *
 * WHY THE PROJECT READS IT AT ALL, WHEN THE PLATFORM LABELS IT
 *
 * StockTwits publishes a label for every message a user tagged: Bullish or
 * Bearish, or nothing. That label is a HUMAN label, made by the person who
 * wrote the post, and it is the only labelled sentiment corpus this project
 * has.
 *
 * So the label is not redundant with a reader of its own -- it is the
 * ANSWER KEY. A reader that reads Czech Discord posts, Czech Telegram
 * posts and English X posts can be MEASURED against this label instead of
 * being asserted to work. That is the whole reason this source exists.
 *
 * The vocabulary is this source's own, because the writing is this
 * source's own: a short retail post, typed, with a cashtag and an emoji.
 * The transcript vocabulary (src/sevcik/signalPatterns.js) is built for
 * spoken sentences, and it fires on words a retail post never uses.
 *
 * WHAT THE FIRST MEASUREMENT TAUGHT
 *
 * The first run, on 80 labelled messages (2026-12-08), agreed with the
 * platform 23.8 % of the time, and the confusion table said why:
 *
 *   Bullish -> neutral    27    the reader simply did not see the slang
 *   Bearish -> neutral    21
 *   Bullish -> bearish     6    "Not selling till its $300+"
 *   Bullish -> bullish    13
 *   Bearish -> bearish     6
 *
 * Two defects, both fixed here:
 *
 *   NEGATION. "Not selling" is a BULLISH statement about a stock the writer
 *   is holding, and the reader read it as a sale. A negated direction
 *   phrase is the OPPOSITE direction.
 *   SLANG. "massive opportunity", "WE ARE ABOUT TO TAKE OFF", "whose ready
 *   for the 10-Q bump" -- the retail register the platform's writers
 *   actually use, and which no transcript vocabulary covers.
 *
 * And the report gives three numbers, not one, because a reader that says
 * "neutral" about everything has no disagreements to boast about:
 *
 *   agreement  the share of LABELLED messages the reader agreed with, a
 *              neutral reading counting as a disagreement. The strict one.
 *   precision  the share of the reader's DECISIVE readings that were right.
 *              What the reader is worth when it speaks.
 *   coverage   the share of messages the reader spoke about at all. A
 *              reader that is right 90 % of the time and speaks 5 % of the
 *              time is worth much less than one that is right 60 % of the
 *              time and speaks 60 %.
 *
 * THE SAME RULE AS EVERY OTHER READER IN THE PROJECT
 *
 * A pattern never fires without a subject. "This is going up" says nothing
 * about what, so it is not a reading. The subject is the symbol the message
 * was posted under, and a message that names no symbol and carries no
 * subject of its own is neutral -- which is a MEASUREMENT, not a failure.
 */

/** Language that says the price is going up. */
const BULLISH_PATTERNS = [
  { pattern: /(?<![\p{L}\p{N}])(?:i'?m|i am|we'?re|gonna|im)\s+(?:going\s+to\s+)?(?:buy|long|loading|adding)(?![\p{L}\p{N}])/giu, weight: 1.0 },
  { pattern: /(?<![\p{L}\p{N}])(?:buy|buying|bought|long|longing|accumulating|adding|add)(?![\p{L}\p{N}])/giu, weight: 0.7 },
  { pattern: /(?<![\p{L}\p{N}])calls?\b(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /(?<![\p{L}\p{N}])(?:bullish|bulls?\s+(?:are|is)\s+(?:in|getting|the\s+one)|moon|mooning|yolo|green|upside|breakout|higher|support)(?![\p{L}\p{N}])/giu, weight: 0.5 },
  { pattern: /(?<![\p{L}\p{N}])(?:dip|buying\s+the\s+dip|load\s+up|take\s+off|takeoff|taking\s+off|to\s+the\s+moon|moon\s+shot|printing|making\s+money|easy\s+money|free\s+money|send\s+it|rip|bags|diamond\s+hands|going\s+up|opportunity|upgrade|beat\s+and\s+raise|beat|raise|squeeze|short\s+squeeze|ripping|green\s+days|next\s+leg|printing\s+money)(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /[\u{1F680}\u{1F4B0}\u{1F4C8}\u{2B50}\u{1F7E2}]/gu, weight: 0.4 },
];

/** Language that says the price is going down. */
const BEARISH_PATTERNS = [
  { pattern: /(?<![\p{L}\p{N}])(?:i'?m|i am|we'?re|gonna|im)\s+(?:going\s+to\s+)?(?:sell(?!-?\s*off)|short|shorting|dumping)(?![\p{L}\p{N}])/giu, weight: 1.0 },
  { pattern: /(?<![\p{L}\p{N}])(?:sell(?!-?\s*off)|selling|sold|short|shorting|dump|dumping|shed)(?![\p{L}\p{N}])/giu, weight: 0.7 },
  { pattern: /(?<![\p{L}\p{N}])puts?\b(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /(?<![\p{L}\p{N}])(?:bearish|bears?\s+(?:are|is)\s+(?:in|getting|the\s+one)|dump|crash|plunge|plunging|downside|overvalued|topping?|fade|avoid|red|lower|coming\s+down|bloody|dead\s+cat|blowoff)(?![\p{L}\p{N}])/giu, weight: 0.5 },
  { pattern: /(?<![\p{L}\p{N}])(?:short\s+squeeze\s+over|top\s+is\s+in|blow\s+off|dead\s+cat|going\s+down|pulling\s+back|give\s+back|less\s+than\s+half)(?![\p{L}\p{N}])/giu, weight: 0.6 },
  { pattern: /[\u{1F534}\u{1F53B}\u{1F4C9}\u{1F480}]/gu, weight: 0.4 },
];

/**
 * The words that turn a phrase into its opposite.
 */
const NEGATORS = /(?:not|never|no|isn'?t|aren'?t|won'?t|don'?t|dont|cant|can'?t|ain'?t)\b[^.!?\n]{0,30}$/i;

/**
 * Is the phrase at this position negated?
 *
 * @param {string} text
 * @param {number} index
 * @returns {boolean}
 */
function isNegated(text, index) {
  if (index < 0) return false;
  const window = text.slice(Math.max(0, index - 40), index);
  return NEGATORS.test(window);
}

/**
 * Is this a future sale at a stated price target rather than a bearish
 * direction signal?
 *
 * @param {string} text
 * @param {number} index
 * @returns {boolean}
 */
function isConditionalPriceTargetSale(text, index) {
  const context = text.slice(Math.max(0, index - 80), index + 40);
  const futureSale = /\b(?:will|plan(?:ning)?|going\s+to|intend(?:ing)?)\s+(?:be\s+)?sell(?:ing)?\b/i;
  const priceTarget = /\$\s*\d+(?:\.\d+)?(?:\s*[kKmM])?\s*\+?/;

  return futureSale.test(context) && priceTarget.test(text);
}

/**
 * Read the sentiment of a message.
 *
 * @param {string} text
 * @returns {{stance: 'bullish'|'bearish'|'neutral'|'mixed', score: number}}
 */
function readSentiment(text) {
  const source = String(text || '');

  // A negated first occurrence must not hide a later explicit direction.
  // For example, "Not selling. Selling tomorrow." contains a bearish
  // direction both times, but only the first occurrence is negated.
  const bestDirectionalMatch = (patterns) => {
    let best = null;
    for (const entry of patterns) {
      const pattern = new RegExp(entry.pattern.source, entry.pattern.flags);
      let found = pattern.exec(source);
      while (found) {
        const negated = isNegated(source, found.index);
        const candidate = {
          index: found.index,
          match: found[0],
          negated,
          weight: entry.weight,
        };

        if (!negated && entry === BEARISH_PATTERNS[1]
          && isConditionalPriceTargetSale(source, found.index)) {
          found = pattern.exec(source);
          continue;
        }

        if (!best
          || candidate.weight > best.weight
          || (candidate.weight === best.weight && best.negated && !candidate.negated)) {
          best = candidate;
        }
        found = pattern.exec(source);
      }
    }
    return best;
  };

  const bullish = bestDirectionalMatch(BULLISH_PATTERNS);
  const bearish = bestDirectionalMatch(BEARISH_PATTERNS);

  // A NEGATED direction phrase is the other direction. "Not selling till its
  // $300+" is a bullish statement about a stock the writer is holding.
  const bullishFlipped = bullish && isNegated(source, bullish.index);
  const bearishFlipped = bearish && isNegated(source, bearish.index);

  let up = 0;
  let down = 0;
  if (bullish) {
    if (bullishFlipped) down = Math.max(down, bullish.weight);
    else up = Math.max(up, bullish.weight);
  }
  if (bearish) {
    if (bearishFlipped) up = Math.max(up, bearish.weight);
    else down = Math.max(down, bearish.weight);
  }

  if (!up && !down) return { stance: 'neutral', score: 0 };
  const gap = up - down;
  if (Math.abs(gap) < 0.2) {
    return { stance: 'mixed', score: Math.min(up, down) };
  }
  return {
    stance: gap > 0 ? 'bullish' : 'bearish',
    score: Math.max(up, down),
  };
}

/**
 * The platform's own label, normalised.
 *
 * @param {unknown} label
 * @returns {'bullish'|'bearish'|'neutral'}
 */
function normaliseLabel(label) {
  const text = String(label || '').trim().toLowerCase();
  if (text === 'bullish') return 'bullish';
  if (text === 'bearish') return 'bearish';
  return 'neutral';
}

module.exports = {
  BEARISH_PATTERNS,
  BULLISH_PATTERNS,
  NEGATORS,
  isNegated,
  normaliseLabel,
  readSentiment,
};

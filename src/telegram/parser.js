'use strict';

/**
 * Read the calls out of a Telegram post.
 *
 * WHAT A POST CAN BE
 *
 *   a CALL     an instrument and a side: "XMR/USDT BUY", "#BEAMX ... proražení".
 *   a PLAN     a call with levels: entry, take profit, stop, leverage.
 *   a READING  a statement about the market itself: the crypto Fear & Greed
 *              index at a level. Not a call on anything.
 *
 * The three are kept apart, because the report's value is that a signal
 * means something: a reading that was published as a call would be scored
 * against a price it never claimed.
 *
 * THE ABSOLUTE RULE
 *
 * No instrument, no signal. "I am bullish" says nothing about what to buy.
 *
 * THE CONSERVATIVE DIRECTION
 *
 * The bias is the STRONGEST phrase, not the sum of the phrases. A post that
 * says both "pokles" and "proražení" -- which the measured corpus does --
 * is a post that describes a market in transition, and it is published as
 * `mixed` with a low confidence rather than as a call in one direction.
 * Summing would let a post that mentions both sides once each land on
 * whichever side it mentions last.
 */

const { findSymbols, loadKnownSymbols } = require('./symbols');
const {
  ACTION_PATTERNS,
  BULLISH_PATTERNS,
  BEARISH_PATTERNS,
  CONDITIONAL_PATTERNS,
  LEVEL_LABELS,
  LEVEL_PATTERNS,
  READING_PATTERNS,
  REPORTED_PATTERNS,
  RETROSPECTIVE_PATTERNS,
  stanceForFearGreed,
} = require('./patterns');

/**
 * A number as the channels write it: "507.42", "507,42", "1 234,5".
 *
 * @param {string} raw
 * @returns {number|null}
 */
function parseNumber(raw) {
  let text = String(raw || '').trim().replace(/\s+/g, '');
  if (!text) return null;
  if (text.includes(',') && !text.includes('.')) text = text.replace(',', '.');
  else text = text.replace(/,/g, '');
  if (!/^\d*\.?\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * The strongest matching pattern of a list, by weight.
 *
 * @param {string} text
 * @param {{pattern: RegExp, weight: number}[]} patterns
 * @returns {{weight: number, match: string}}
 */
function strongestMatch(text, patterns) {
  let best = { weight: 0, match: '' };
  for (const entry of patterns) {
    const pattern = new RegExp(entry.pattern.source, entry.pattern.flags);
    const found = pattern.exec(text);
    if (found && entry.weight > best.weight) best = { weight: entry.weight, match: found[0] };
  }
  return best;
}

/**
 * Whether a text matches any of a list of patterns.
 *
 * @param {string} text
 * @param {RegExp[]} patterns
 * @returns {boolean}
 */
function matches(text, patterns) {
  return patterns.some((pattern) => new RegExp(pattern.source, pattern.flags).test(text));
}

/**
 * The levels a post states.
 *
 * @param {string} text
 * @returns {{entry: number|null, targets: number[], stop: number|null, leverage: number|null}}
 */
function parseLevels(text) {
  const read = (patterns) => {
    for (const entry of patterns) {
      const pattern = new RegExp(entry.pattern.source, entry.pattern.flags);
      const found = pattern.exec(text);
      if (found) {
        const value = parseNumber(found[1]);
        if (value !== null) return value;
      }
    }
    return null;
  };

  const targets = [];
  for (const entry of LEVEL_PATTERNS.target) {
    const pattern = new RegExp(entry.pattern.source, entry.pattern.flags);
    let found = pattern.exec(text);
    while (found) {
      const value = parseNumber(found[1]);
      if (value !== null) targets.push(value);
      found = pattern.exec(text);
    }
  }

  let leverage = null;
  for (const entry of LEVEL_PATTERNS.leverage) {
    const pattern = new RegExp(entry.pattern.source, entry.pattern.flags);
    const found = pattern.exec(text);
    if (found) {
      const value = Number(found[1]);
      if (Number.isFinite(value)) {
        leverage = value;
        break;
      }
    }
  }

  return {
    entry: read(LEVEL_PATTERNS.entry),
    targets: targets.sort((left, right) => left - right),
    stop: read(LEVEL_PATTERNS.stop),
    leverage,
  };
}

/**
 * The bias a post states, and how strongly.
 *
 * @param {string} text
 * @returns {{bias: 'bullish'|'bearish'|'neutral'|'mixed', score: number, bullish: number, bearish: number}}
 */
function parseDirection(text) {
  const bullish = strongestMatch(text, BULLISH_PATTERNS);
  const bearish = strongestMatch(text, BEARISH_PATTERNS);
  const gap = bullish.weight - bearish.weight;

  if (!bullish.weight && !bearish.weight) {
    return { bias: 'neutral', score: 0, bullish: 0, bearish: 0 };
  }
  if (Math.abs(gap) < 0.2) {
    return { bias: 'mixed', score: Math.min(bullish.weight, bearish.weight), bullish: bullish.weight, bearish: bearish.weight };
  }
  const winner = gap > 0 ? bullish : bearish;
  return {
    bias: gap > 0 ? 'bullish' : 'bearish',
    score: winner.weight,
    bullish: bullish.weight,
    bearish: bearish.weight,
  };
}

/**
 * The action a post states, if any.
 *
 * @param {string} text
 * @param {string} bias
 * @returns {string}
 */
function parseAction(text, bias) {
  for (const entry of ACTION_PATTERNS) {
    const pattern = new RegExp(entry.pattern.source, entry.pattern.flags);
    if (!pattern.test(text)) continue;
    if (entry.action === 'buy' && bias === 'bullish') return 'buy';
    if (entry.action === 'sell' && bias === 'bearish') return 'sell';
    return entry.action;
  }
  if (bias === 'bullish') return 'buy';
  if (bias === 'bearish') return 'sell';
  return '';
}

/**
 * The readings a post states.
 *
 * @param {string} text
 * @returns {{subject: string, label: string, scale: string, value: number, stance: string, evidence_text: string}[]}
 */
function parseReadings(text) {
  const out = [];
  for (const subject of READING_PATTERNS) {
    const pattern = new RegExp(subject.pattern.source, subject.pattern.flags);
    if (!pattern.test(text)) continue;
    for (const valuePattern of subject.value) {
      const valueRegex = new RegExp(valuePattern.source, valuePattern.flags);
      const found = valueRegex.exec(text);
      if (!found) continue;
      const value = Number(found[1]);
      if (!Number.isFinite(value)) continue;
      out.push({
        subject: subject.subject,
        label: subject.label,
        scale: subject.scale,
        value,
        stance: subject.subject === 'crypto_fear_greed' ? stanceForFearGreed(value) : 'neutral',
        evidence_text: text.slice(0, 400),
      });
      break;
    }
  }
  return out;
}

/**
 * Read one post.
 *
 * @param {string} text
 * @param {object} [options]
 * @param {Set<string>} [options.known] - the tokens a bare word may be
 * @returns {{signals: object[], readings: object[]}}
 */
function parsePost(text, options = {}) {
  const source = String(text || '');
  const readings = parseReadings(source);
  const universe = options.universe || 'equity';
  const symbols = findSymbols(source, { known: loadKnownSymbols({ universe }), names: universe === 'crypto' })
    .filter((found) => !LEVEL_LABELS.has(found.raw.replace(/[^A-Z0-9]/gi, '').toUpperCase()));
  if (!symbols.length) return { signals: [], readings };

  const levels = parseLevels(source);
  const direction = parseDirection(source);
  const conditional = matches(source, CONDITIONAL_PATTERNS);
  const retrospective = matches(source, RETROSPECTIVE_PATTERNS);
  const reported = matches(source, REPORTED_PATTERNS);
  const action = parseAction(source, direction.bias);

  // THE CLAIM KIND.
  //
  //   forward       a call being made NOW.
  //   reported      the call was made and the channel is REPORTING it
  //                 ("nakoupil jsem další akcie"). The action happened, so
  //                 the claim is about the past -- and it is scored from
  //                 the day the post was written, which is the day the
  //                 action happened.
  //   retrospective a call being GRADED ("loni jsem byl bullish na X"),
  //                 which the outcome scoring excludes.
  const claimKind = reported ? 'reported' : (retrospective ? 'retrospective' : 'forward');

  // A post with no side and no action is not a call. It is commentary, and
  // commentary that is published as a signal is what turns a report into a
  // wall of noise.
  if (!direction.score && !action) return { signals: [], readings };


  // ONE SIGNAL PER TICKER.
  //
  // A post can name the same instrument two ways -- "XMR/USDT" and
  // "Monero" -- and those are ONE call, not two. The trade-signal contract
  // is one ticker per row, so the forms are MERGED: the explicit form wins
  // (it is the writer's own mark) and the quote is kept.
  const merged = new Map();
  for (const found of symbols) {
    const existing = merged.get(found.symbol);
    if (!existing) {
      merged.set(found.symbol, { ...found });
      continue;
    }
    if (found.explicit && !existing.explicit) {
      merged.set(found.symbol, { ...found, quote: found.quote || existing.quote });
    } else if (found.quote && !existing.quote) {
      merged.set(found.symbol, { ...existing, quote: found.quote });
    }
  }

  const signals = [...merged.values()].map((found) => {
    const explicit = found.explicit;
    let confidence = direction.score;
    if (!explicit) confidence -= 0.1;
    if (conditional) confidence -= 0.2;
    if (direction.bias === 'mixed') confidence = Math.min(confidence, 0.3);
    if (claimKind !== 'forward') confidence = Math.min(confidence, 0.4);
    if (!levels.entry && !levels.targets.length && !levels.stop) confidence -= 0.05;

    return {
      ticker: found.symbol,
      quote: found.quote,
      symbol_kind: found.kind,
      explicit_symbol: explicit ? 1 : 0,
      action,
      bias: direction.bias,
      confidence_score: Math.max(0, Math.min(1, Number(confidence.toFixed(3)))),
      entry_price: levels.entry,
      target_price_low: levels.targets.length ? levels.targets[0] : null,
      target_price_high: levels.targets.length ? levels.targets[levels.targets.length - 1] : null,
      stop_price: levels.stop,
      leverage: levels.leverage,
      conditional: conditional ? 1 : 0,
      claim_kind: claimKind,
      evidence_text: source,
    };
  });

  return { signals, readings };
}

/**
 * This source's own words for the ledger's shared vocabulary.
 *
 * `reported` here means the channel is reporting ITS OWN action ("nakoupil
 * jsem dals akcie" -- "I bought shares"), so it is a scorable claim, dated
 * the day the post was written. It is NOT the same word as KryptoSpace's
 * `reported`, which is somebody else's view.
 *
 * @type {Record<string, string>}
 */
const CLAIM_KIND_MAP = {
  forward: 'forward',
  reported: 'reported',
  retrospective: 'retrospective',
};

module.exports = {
  CLAIM_KIND_MAP,
  matches,
  parseAction,
  parseDirection,
  parseLevels,
  parseNumber,
  parsePost,
  parseReadings,
  strongestMatch,
};





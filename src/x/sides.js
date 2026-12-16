'use strict';

/**
 * The side of a position an X post states.
 *
 * WHY THIS IS ITS OWN MODULE
 *
 * A ticker says WHICH instrument. It says nothing about WHOSE position it
 * is or WHICH WAY it points, and the two rules that were missing are the
 * two that published wrong holdings:
 *
 *   "some of them are long $BIRK because they wear them"
 *       -- a joke about OTHER people. It was published as an open long.
 *
 *   "Our long-time Short Palladium $PALL continues to #Quad4 Crash"
 *       -- the verb "long-time" was read as a long verb, so a SHORT was
 *       published as a LONG.
 *
 *   "We're NO LONGER SHORT Gold. Buying Gold could be NEXT."
 *       -- the short was over. It was published as an open short, from
 *       the same post that says he is buying.
 *
 * A position is only published when the post says the SIDE and the
 * HOLDER. A call is not a position, and the repo's rule holds here too:
 * a call never becomes a holding without an explicit holding basis.
 */

/** The speaker, or the speaker's book. */
const FIRST_PERSON = /\b(?:i|i'm|im|i've|i'll|my|me|we|we're|were|we've|our|ours|us|the fam'?s|the fam|my portfolio|our portfolio)\b/i;

/** Somebody else. Their position is not this account's position. */
const THIRD_PERSON = /\b(?:they|them|their|those|these|he|she|his|her|someone|somebody|people|others|investors|traders|whoever|anyone|some of them|retail|crowd|everyone)\b/i;

/**
 * "Long" as a VERB. "long-time", "long term", "longer-term" and
 * "along" are not verbs.
 */
const LONG_CUE = /\b(?:long|longed|longs|bought|buy(?:ing)?|own(?:ing|s)?|held|holding|add|added|adds|adding|picked\s+up|accumulated)\b(?!\s*-?\s?(?:term|time))/i;

/** "Short" as a VERB. "Short End" and "short term" are not verbs. */
const SHORT_CUE = /\b(?:short(?:ed|ing|s)?|sold\s+short|selling\s+short|bearish|bear)\b(?!\s*-?\s?(?:end|term|time|dated|position\s+in))/i;

/**
 * The post says the position is over, or was never there.
 *
 * "no longer short Gold" -- the short is CLOSED. Publishing a short
 * there is the exact opposite of what the post says.
 *
 * "we don't have our community long of this big time loser $BMNR" --
 * the long is CLOSED, and the negation is a clause away from the cue.
 */
const OVER = /\bno\s+longer\b|\bnot\s+(?:long|short)\b|\bnever\s+(?:long|short)\b|\b(?:do|does|did)\s*n[o']?t\b[^.!?]{0,40}?\b(?:long|short)\b|\bdon'?t\s+have\b[^.!?]{0,40}?\b(?:long|short)\b/i;

/**
 * "instead of" -- the ticker after it is the one the author is NOT in.
 *
 * "OIL: we remain long of Brent instead of WTI and its +60% for us in
 * the last month $BNO" -- the WTI mention is the instrument he is NOT
 * in, and the $BNO mention is the one he is. The clause alone cannot
 * tell them apart; the position of the ticker in it can.
 */
const INSTEAD_OF = /\binstead\s+of\s*$/i;

/**
 * The post says the side in the other direction, and the position is
 * gone.
 */
const CLOSED_WORD = /\b(?:closed|exited|sold\s+out|flattened|flat)\b/i;

/**
 * The clause around a character index.
 *
 * A clause is a sentence, split further on the separators that end a
 * thought. The `?` matters: "Long $SPY Down? $SPDN yep" is a question
 * and an answer, and neither is a position.
 *
 * TWO THINGS ARE NOT SENTENCE ENDS:
 *
 *   - a period BETWEEN DIGITS, which is a decimal: "towards $77.14 WTI"
 *     is one clause, and splitting it at "77." put the cue "Signal" in
 *     a different clause from the ticker;
 *   - an ELLIPSIS, which is one pause: "all over this today on $MSFT...
 *     but in case you care (my Bearish TREND Signal does)".
 *
 * @param {string} text
 * @param {number} index
 * @returns {{start: number, end: number, text: string}}
 */
function clauseAround(text, index) {
  const str = String(text || '');
  const at = Math.max(0, Math.min(str.length, index));
  const before = str.slice(0, at);
  let start = 0;
  for (const mark of sentenceBreaks(before, true)) {
    if (mark + 1 > start) start = mark + 1;
  }
  const after = str.slice(at);
  let end = str.length;
  for (const mark of sentenceBreaks(after, false)) {
    // The terminator is part of the clause: "Long $SPY Down?" is a
    // QUESTION, and a clause that dropped the '?' would read as a
    // statement.
    if (at + mark < end) end = at + mark + 1;
  }
  const comma = after.indexOf(',');
  if (comma >= 0 && comma <= 40) end = Math.min(end, at + comma);
  return { start, end, text: str.slice(start, end) };
}

/**
 * The offsets of the sentence ends in a piece of text.
 *
 * @param {string} text
 * @param {boolean} leading - the text is the part BEFORE the ticker, so a
 *   break at the very end does not count.
 * @returns {number[]}
 */
function sentenceBreaks(text, leading) {
  const out = [];
  const str = String(text || '');
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '\n' && ch !== ';') continue;
    if (ch === '.') {
      // A decimal point is not a sentence end.
      if (/\d/.test(str[i - 1] || '') && /\d/.test(str[i + 1] || '')) continue;
      // An ellipsis is ONE pause, not three: all three dots belong to it.
      if (str[i + 1] === '.' && str[i + 2] === '.') { i += 2; continue; }
    }
    if (leading && i === str.length - 1) continue;
    out.push(i);
  }
  return out;
}

/**
 * Is the instrument the one named after "instead of"?
 *
 * "OIL: we remain long of Brent instead of WTI and its +60% for us in
 * the last month $BNO" -- the WTI mention is the instrument he is NOT
 * in, and the $BNO mention is the one he is. The clause alone cannot
 * tell them apart; the position of the ticker in it can.
 *
 * The contrastive phrase may hold a couple of words ("Instead of Bag
 * Holding $XLK, We Are Long Cyclicals"), so the window is a few words
 * wide -- but it may not hold a COMMA, a new SUBJECT ("instead of $SPY
 * we're long Sectors of $SPY") or another statement, because then the
 * ticker belongs to what comes after.
 *
 * @param {string} body - the clause
 * @param {number} at - the instrument's offset inside the clause
 * @returns {boolean}
 */
function isInsteadOf(body, at) {
  const before = String(body || '').slice(Math.max(0, at - 45), at);
  const match = /\binstead\s+of\b/i.exec(before);
  if (!match) return false;
  const bridge = before.slice(match.index + match[0].length);
  if (/[,;]/.test(bridge)) return false;
  if (bridge.length > 30) return false;
  // A new subject means a new statement: "instead of $SPY we're long
  // Sectors of $SPY" -- the second $SPY is his.
  if (/\b(?:we|our|us|i|my|me)\b/i.test(bridge)) return false;
  return true;
}

/**
 * The cue that binds to a ticker: the one IMMEDIATELY before it.
 *
 * "I'm long $NBIS and short $TSLA here" has both cues in one clause,
 * and the nearest cue to a ticker is not the right test -- the cue
 * BEFORE the ticker is. "long $NBIS" is long; "short $TSLA" is short.
 *
 * Only a few words may sit between the cue and the ticker, or the cue
 * belongs to something else: "our Long Only was UP ... $XLU" is a
 * different statement.
 */
const CUE_GAP = 25;

/**
 * The side a post states for an instrument.
 *
 * @param {object} post
 * @param {object} hit - a row from `resolveTickers`: { ticker, index }
 * @returns {{side: string, basis: string, clause: string}}
 *   `side` is 'long', 'short', or '' when the post does not state one.
 *   `basis` says WHY, so a wrong side can be traced.
 */
function sideFor(post, hit) {
  const text = String((post && (post.text || post.full_text || post.body)) || '');
  const index = hit && hit.index != null ? hit.index : -1;
  if (index < 0) return { side: '', basis: 'no_position_in_text', clause: '' };
  const clause = clauseAround(text, index);
  const body = clause.text;
  const at = index - clause.start;

  // A question is not a statement.
  if (body.includes('?')) return { side: '', basis: 'question', clause: body };

  // The ticker named after "instead of" is the one the author is NOT in.
  if (isInsteadOf(body, at)) return { side: '', basis: 'instead_of', clause: body };

  // The position is over, or was never there.
  if (OVER.test(body)) return { side: '', basis: 'position_over', clause: body };

  // Somebody else's position.
  if (THIRD_PERSON.test(body) && !FIRST_PERSON.test(body)) {
    return { side: '', basis: 'third_person', clause: body };
  }

  const before = bindingCue(body.slice(0, at), 'before');
  const after = before ? null : bindingCue(body.slice(at), 'after');
  const cue = before || after;
  if (cue) {
    return {
      side: cue.kind === 'long' ? 'long' : 'short',
      basis: cue.kind === 'long' ? 'long_cue' : 'short_cue',
      clause: body,
    };
  }

  // The direction of the instrument itself: "$X remains Bearish TREND".
  if (/\bbearish\b/i.test(body)) return { side: 'short', basis: 'bearish_trend', clause: body };
  if (/\bbullish\b/i.test(body)) return { side: 'long', basis: 'bullish_trend', clause: body };

  return { side: '', basis: 'no_cue', clause: body };
}

/**
 * The cue that binds to a ticker in a piece of a clause.
 *
 * @param {string} part - the clause before or after the ticker
 * @param {string} where - 'before' or 'after'
 * @returns {{kind: string, index: number}|null}
 */
function bindingCue(part, where) {
  const str = String(part || '');
  const matches = [];
  for (const [kind, re] of [['long', LONG_CUE], ['short', SHORT_CUE]]) {
    const scanner = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    let m;
    while ((m = scanner.exec(str)) !== null) {
      matches.push({ kind, index: m.index, end: m.index + m[0].length });
      if (m.index === scanner.lastIndex) scanner.lastIndex += 1;
    }
  }
  if (!matches.length) return null;
  matches.sort((a, b) => a.index - b.index);
  if (where === 'before') {
    // The LAST cue before the ticker, and it must reach it.
    const last = matches[matches.length - 1];
    const bridge = str.slice(last.end);
    if (bridge.length > CUE_GAP) return null;
    return last;
  }
  // After the ticker: the FIRST cue, and it must be close.
  const first = matches[0];
  const bridge = str.slice(0, first.index);
  if (bridge.length > CUE_GAP) return null;
  return first;
}

/**
 * Does the post say the speaker holds it?
 *
 * TWO TESTS, AND THEY LOOK IN DIFFERENT PLACES:
 *
 *   the POST must speak in the first person -- this author writes "we",
 *   "my", "our", "The Fam's";
 *   the CLAUSE must not be about somebody else -- "some of them are long
 *   $BIRK" is their position, and "They're still long $INTC" is theirs.
 *
 * The post-level test is wide on purpose: "we're buying Energy on red
 * Oil ... Latest adds: XOP, OIH, KSA" states the position in a second
 * sentence, and the first person is in the first one.
 *
 * @param {object} post
 * @param {object} hit
 * @returns {boolean}
 */
function isOwnPosition(post, hit) {
  const text = String((post && (post.text || post.full_text || post.body)) || '');
  if (!FIRST_PERSON.test(text)) return false;
  const index = hit && hit.index != null ? hit.index : -1;
  if (index < 0) return false;
  const clause = clauseAround(text, index).text;
  if (THIRD_PERSON.test(clause) && !FIRST_PERSON.test(clause)) return false;
  return true;
}

module.exports = {
  CLOSED_WORD,
  FIRST_PERSON,
  INSTEAD_OF,
  LONG_CUE,
  OVER,
  SHORT_CUE,
  THIRD_PERSON,
  clauseAround,
  isInsteadOf,
  isOwnPosition,
  sentenceBreaks,
  sideFor,
};

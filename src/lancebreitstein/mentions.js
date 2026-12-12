'use strict';

/**
 * Ticker mentions in the report cards' prose.
 *
 * The trade blocks (`DXC: +$80k`) name the headline trades. The prose
 * names many more -- OVERVIEW, MISSED ("ABMD... was busy with the weeds"),
 * the segment comments -- and those are worth an index. But the prose is
 * also full of capitals that are not tickers. Measured 2026-12-12 over the
 * 187 cards: 650 distinct all-caps tokens, of which 269 are confirmed by
 * neither arbiter below (DRC, PNL, VWAP, NOT, MUST...) and many of the
 * SEC-listed ones are English or desk jargon (A, RM = Risk Monitor, MA,
 * PM, IT, ALL, GOOD).
 *
 * THE RULE
 *
 * A token is a mention when it is NOT on the stoplist below, is at least
 * two characters, and is confirmed by one of two arbiters:
 *
 *   1. the corpus itself: a subject of a trade block in any card. He
 *      traded it, so in his prose it is that ticker. This is the arbiter
 *      for the 2018-19 names the SEC snapshot no longer lists (TLRY's
 *      peers, TVIX, AABA, CELG...).
 *   2. the SEC registrant list (`src/normalize/marketTickers.js`) -- used
 *      here as an arbiter for a token already in all caps, never to invent
 *      a ticker from a word.
 *
 * A SINGLE LETTER IS NEVER A PROSE MENTION. "I" appears 4,549 times; the
 * real single-letter tickers (I, S, X, C, F, T) are still captured where
 * the position is structural -- a trade block's subject, a document
 * heading. That is a measured, accepted gap.
 */

/** Capitals in his prose that collide with a listed symbol. */
const STOPLIST = new Set([
  // desk jargon and abbreviations
  'RM', 'PM', 'AM', 'MA', 'ADV', 'IMO', 'MO', 'BP', 'PR', 'API', 'OPP', 'TV', 'IE', 'NYC',
  'NYT', 'FT', 'MLP', 'CEF', 'ETF', 'MED', 'PRE', 'MAX', 'BIT', 'BOX', 'WTF', 'ON',
  // "SI articles": Seeking Alpha, not Silvergate (measured 2026-12-12)
  'SI',
  // English words written in capitals for emphasis
  'WAY', 'SO', 'IT', 'BE', 'EVER', 'FOR', 'ALL', 'GOOD', 'ARE', 'OUT', 'OR', 'AS', 'KEY',
  'YOU', 'FUN', 'UNIT', 'RUN', 'AN', 'APT', 'MAIN', 'LINE', 'HELP', 'LOT', 'GO', 'STEP',
  'BAR', 'HOUR', 'BOOM', 'IRON', 'HERE', 'ICE', 'NOW', 'BIG', 'REAL', 'SEE', 'WELL',
  'LOVE', 'TRUE', 'FAST', 'PLAY', 'CASH', 'LIVE', 'NEXT', 'SAFE', 'SHOP', 'CAR', 'LIFE',
  'TEAM', 'PEAK', 'MIND', 'FREE', 'OPEN', 'BEST', 'GAIN', 'HOLD', 'TURN', 'EDGE',
]);

/** Instruments the SEC company list omits (ETFs), named in the cards. */
const EXTRA_INSTRUMENTS = new Set(['IWM', 'SMH', 'SPY', 'QQQ', 'TLT', 'XBI', 'XLE', 'XOP', 'GDX', 'GDXJ', 'USO', 'UVXY', 'VXX', 'TQQQ', 'SQQQ']);

const TOKEN = /(?<![A-Za-z0-9$.])\$?([A-Z]{2,5}(?:\.[A-Z]{1,2})?)(?![A-Za-z0-9])/g;

/**
 * Who confirms a token, or '' when nobody does.
 *
 * @param {string} token
 * @param {{subjects: Set<string>, market: Set<string>}} arbiters
 * @returns {'trade_subject'|'sec'|'instrument'|''}
 */
function confirmedBy(token, arbiters) {
  if (token.length < 2 || STOPLIST.has(token)) return '';
  if (arbiters.subjects.has(token)) return 'trade_subject';
  if (EXTRA_INSTRUMENTS.has(token)) return 'instrument';
  if (arbiters.market.has(token)) return 'sec';
  return '';
}

/**
 * The confirmed tickers in a text, with a count and the first context.
 *
 * @param {string} text
 * @param {{subjects: Set<string>, market: Set<string>}} arbiters
 * @returns {Array<{ticker: string, count: number, confirmed_by: string, context: string}>}
 */
function findMentions(text, arbiters) {
  const source = String(text || '');
  const found = new Map();
  for (const match of source.matchAll(TOKEN)) {
    const ticker = match[1];
    const by = confirmedBy(ticker, arbiters);
    if (!by) continue;
    if (!found.has(ticker)) {
      const start = Math.max(0, match.index - 80);
      const end = Math.min(source.length, match.index + match[0].length + 80);
      found.set(ticker, {
        confirmed_by: by,
        context: source.slice(start, end).replace(/\s+/g, ' ').trim(),
        count: 0,
        ticker,
      });
    }
    found.get(ticker).count += 1;
  }
  return [...found.values()];
}

module.exports = { EXTRA_INSTRUMENTS, STOPLIST, confirmedBy, findMentions };

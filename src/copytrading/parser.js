'use strict';

/**
 * Read the theses a copy trader states about themselves.
 *
 * WHAT THE TEXT LOOKS LIKE
 *
 * eToro's public profile carries the trader's own words about their
 * strategy. Measured 2026-12-08, Marinela Dobreva's profile says:
 *
 *   📍 Being an early investor in NVIDIA (2022), before its 10x surge
 *   📍 Investing in Palantir (2024), before its 3x run
 *   📍 Buying the dip in CrowdStrike (2024) after the outage, leading to
 *      over 2x returns
 *   📍 Outperforming the S&P 500 by nearly 3x in 2023
 *
 * Three of those are CLAIMS on named stocks and one is a claim on the
 * INDEX. Each claim carries a YEAR, and that is what makes it worth
 * having: a claim with a company and a year is a dated call, and it can be
 * scored against the price -- "the trader who says they were into NVIDIA
 * in 2022, did they actually make that money?"
 *
 * WHY THE COMPANY NAME IS RESOLVED WITH THE SHARED MATCHER
 *
 * The name in the text is a COMPANY ("CrowdStrike"), not a ticker
 * ("CRWD"). The project already has the matcher for that -- the SEC's
 * registrant table, with the share-class and the ambiguity rules -- and
 * this source uses it rather than writing its own. A name that resolves
 * to two tickers is refused, exactly as it is everywhere else.
 *
 * THE CLAIM KIND
 *
 *   forward       no year: a call the trader is making now.
 *   reported      the current year: a call made this year, being reported.
 *   retrospective an earlier year: a call being GRADED. The outcome
 *                 scoring excludes it -- but the year is recorded, so a
 *                 scorer can anchor it on that year's price instead of
 *                 the day the profile was read.
 */

const { matchCompanyName } = require('../sevcik/companyNames');

const PARSER_VERSION = 'etoro-theses-1';

/**
 * A capitalised phrase, which may be a company name.
 */
const NAME_CANDIDATE = /\b([A-Z][A-Za-z0-9&.'’-]*(?:\s+(?:of|the|and)?\s*[A-Z][A-Za-z0-9&.'’-]*){0,3})\b/g;

/**
 * The phrases that are never a company.
 */
const NOT_COMPANIES = new Set([
  'S&P', 'P', 'I', 'Ive', 'Im', 'My', 'Some', 'Most', 'Always', 'Never',
  'Consistently', 'Early', 'Being', 'Investing', 'Buying', 'Outperforming',
  'The', 'This', 'And', 'But', 'For', 'When', 'While', 'Since', 'After',
  'Before', 'During', 'Without', 'With', 'Long', 'Short', 'LongTerm',
  'Ticker', 'USD', 'IPO', 'ETF', 'SEC', 'AI', 'GDP', 'CEO', 'CFO',
]);

/**
 * The language that says the trader is on the long side.
 */
const BULLISH_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:investor\s+in|investing\s+in|invested\s+in|buying\s+the\s+dip\s+in|buying|added|adding|own(?:er|s|ing)?\s+of|holder\s+of|bullish\s+on|love\s+(?:of\s+)?|loading\s+up|early\s+investor\s+in)(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])(?:before\s+its\s+\d+x\s+surge|before\s+its\s+\d+x\s+run|leading\s+to\s+over)(?![\p{L}\p{N}])/iu,
];

/**
 * The language that says the trader is on the short side.
 */
const BEARISH_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:short(?:ing)?\s+in|shorted|sold|selling|avoiding|bearish\s+on|underweight|faded|avoid)(?![\p{L}\p{N}])/iu,
];

/**
 * The language that says the claim is about the index rather than a stock.
 */
const INDEX_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:S&P\s*500|S&P|SPX|the\s+index|the\s+market)(?![\p{L}\p{N}])/iu,
];

/**
 * The year a line is about.
 *
 * @param {string} line
 * @returns {number|null}
 */
function findYear(line) {
  const match = String(line || '').match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
}

/**
 * The companies a line names, as tickers.
 *
 * @param {string} line
 * @param {object} [options]
 * @returns {{ticker: string, name: string}[]}
 */
function findCompanies(line, options = {}) {
  const found = new Map();
  for (const match of String(line || '').matchAll(NAME_CANDIDATE)) {
    const phrase = String(match[1] || '').trim();
    if (!phrase || phrase.length < 3) continue;
    if (NOT_COMPANIES.has(phrase)) continue;
    if (/(?:^|\s)(?:S&P|SPX)$/.test(phrase)) continue;

    const result = matchCompanyName(phrase, options);
    if (!result.ticker) continue;
    // A name that matches two tickers is refused, the way it is everywhere
    // else in the project.
    if (result.ambiguous && result.ambiguous.length > 1) continue;
    if (found.has(result.ticker)) continue;
    found.set(result.ticker, { ticker: result.ticker, name: phrase });
  }
  return [...found.values()];
}

/**
 * Read the theses of a profile.
 *
 * @param {string} text - the trader's own words
 * @param {object} [options]
 * @returns {{claims: object[], readings: object[]}}
 */
function parseTheses(text, options = {}) {
  const source = String(text || '');
  if (!source.trim()) return { claims: [], readings: [] };

  const thisYear = new Date().getUTCFullYear();
  const claims = [];
  const readings = [];

  // A thesis is a BULLET: the profiles write them as 📍 lines, and they
  // also break on newlines. Both are split on.
  const lines = source.split(/[\n\r]+|(?=📍)/).map((line) => line.replace(/^📍\s*/, '').trim()).filter(Boolean);

  for (const line of lines) {
    const year = findYear(line);
    const companies = findCompanies(line, options);
    const isIndex = INDEX_PATTERNS.some((pattern) => pattern.test(line));

    const bullish = BULLISH_PATTERNS.some((pattern) => pattern.test(line));
    const bearish = BEARISH_PATTERNS.some((pattern) => pattern.test(line));
    const bias = bullish && !bearish ? 'bullish' : (bearish && !bullish ? 'bearish' : 'neutral');
    const action = bias === 'bullish' ? 'buy' : (bias === 'bearish' ? 'sell' : '');

    const claimKind = year === null ? 'forward' : (year < thisYear ? 'retrospective' : 'reported');

    if (isIndex && !companies.length) {
      readings.push({
        subject: 'spy',
        label: 'S&P 500',
        stance: bullish ? 'bullish' : (bearish ? 'bearish' : 'neutral'),
        value: null,
        claim_year: year,
        claim_kind: claimKind,
        evidence_text: line,
      });
      continue;
    }

    for (const company of companies) {
      claims.push({
        ticker: company.ticker,
        company_name: company.name,
        action,
        bias,
        claim_year: year,
        claim_kind: claimKind,
        confidence_score: bias === 'neutral' ? 0.3 : 0.7,
        evidence_text: line,
      });
    }
  }

  return { claims, readings };
}

module.exports = {
  BEARISH_PATTERNS,
  BULLISH_PATTERNS,
  INDEX_PATTERNS,
  NOT_COMPANIES,
  PARSER_VERSION,
  findCompanies,
  findYear,
  parseTheses,
};

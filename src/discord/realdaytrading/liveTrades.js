'use strict';

const { JARGON } = require('../symbols');
const { PARSER_VERSION, SOURCE_NAME } = require('./sources');

const VERB = /^(long|short|exit|scratch(?:ed)?|out|closed?|close|tl|added)\b/i;
const TICKER = /\$([A-Z]{1,5})\b|(?<![A-Za-z])([A-Z]{2,5})\b/;
const NUMBER = /\$?\s*(\d[\d,]*\.?\d*|\.\d+)/;
const OPTION = /\b\d+[CP]\b|\b(?:puts?|calls?|PDS|CDS)\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i;

const OPEN = new Set(['long', 'short']);
const ADD = new Set(['added']);

function actionOf(verb) {
  const word = verb.toLowerCase();
  if (OPEN.has(word)) return 'open';
  if (ADD.has(word)) return 'add';
  return 'exit';
}

function sideOf(verb, line) {
  const word = verb.toLowerCase();
  if (word === 'long') return 'long';
  if (word === 'short') return 'short';
  if (/\blong\b/i.test(line)) return 'long';
  if (/\bshort\b/i.test(line)) return 'short';
  return '';
}

/**
 * The first number after the ticker, unless it is a percent or a profit.
 *
 * @param {string} after
 * @returns {number|null}
 */
function priceAfter(after) {
  const match = after.match(NUMBER);
  if (!match) return null;
  const tail = after.slice(match.index + match[0].length, match.index + match[0].length + 12);
  // "0.98 profit" is a result. "540.59 - hit stop loss" is a fill: the
  // word loss is about the stop, and it does not follow the number.
  if (/^\s*%/.test(tail) || /^\s*(?:profit|loss|gain)\b/i.test(tail)) return null;
  const value = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(value) ? value : null;
}

/**
 * One live-trades line, or null when the line is not a fill.
 *
 * @param {string} content
 * @param {object} [message]
 * @returns {object|null}
 */
function parseLine(content, message = {}) {
  const line = String(content || '').trim().split('\n')[0].trim();
  if (!line || line.includes('?') || /\bmaybe\b/i.test(line)) return null;
  const verb = line.match(VERB);
  if (!verb) return null;
  const rest = line.slice(verb[0].length);
  // The ticker stands next to the verb. A capitals word later in the
  // sentence is a remark ("pure JUNK", "no RW", "better to SOMH"), and
  // publishing it would be a wrong holding.
  const near = rest.slice(0, 16);
  const tick = near.match(TICKER);
  if (!tick) return null;
  const ticker = tick[1] || tick[2];
  if (JARGON.has(ticker)) return null;
  const after = rest.slice(tick.index + tick[0].length);
  const option = OPTION.test(after) || OPTION.test(line.slice(verb[0].length));
  const price = option ? null : priceAfter(after);
  return {
    parser_version: PARSER_VERSION,
    source_name: SOURCE_NAME,
    message_id: message.message_id ?? null,
    discord_message_id: message.discord_message_id || '',
    posted_at: message.posted_at || '',
    author_id: message.author_id || '',
    author_name: message.author_name || '',
    action: actionOf(verb[1]),
    side: sideOf(verb[1], line),
    ticker,
    price,
    kind: option ? 'option' : 'equity',
    note: /\bnot a dt\b/i.test(line) ? 'not_a_daytrade' : '',
    evidence_text: line.slice(0, 500),
  };
}

module.exports = {
  parseLine,
};

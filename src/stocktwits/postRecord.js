'use strict';

/**
 * The StockTwits records, in the shape this project stores.
 *
 * WHAT THE API SERVES
 *
 * Measured 2026-12-08, `GET /api/2/streams/symbol/<SYMBOL>.json` answers:
 *
 *   { symbol: { symbol, title, exchange, region, watchlist_count, ... },
 *     messages: [ { id, body, tokenized_body, created_at, user, sentiment,
 *                   likes, entities, ... } ] }
 *
 * TWO THINGS IN IT THAT NO OTHER SOURCE HAS
 *
 *   `sentiment.basic`  the LABEL THE PLATFORM GAVE THE MESSAGE: Bullish or
 *                       Bearish, chosen by the person who wrote it. It is
 *                       human ground truth, and it is the reason this source
 *                       is worth building -- see src/stocktwits/sentiment.js.
 *   `tokenized_body`   the body already split into cashtags and text, so
 *                       the symbols a message names are given rather than
 *                       guessed.
 *
 * THE SYMBOL A MESSAGE WAS POSTED UNDER IS NOT THE ONLY SYMBOL IN IT
 *
 * A message posted under AAPL names $TSLA and $NVDA. The row keeps both:
 * the symbol it was posted under, and the symbols it tagged.
 */

const { readSentiment } = require('./sentiment');

/**
 * The symbols a message names, in order, without repeats.
 *
 * @param {object} message
 * @returns {string[]}
 */
function taggedSymbols(message) {
  const out = [];
  for (const part of message.tokenized_body || []) {
    if (!part || part.type !== 'cashTag') continue;
    const symbol = String(part.data && part.data.symbol ? part.data.symbol : '').toUpperCase();
    if (symbol && !out.includes(symbol)) out.push(symbol);
  }
  return out;
}

/**
 * The symbol's own record.
 *
 * @param {object} payload - the API's payload
 * @returns {object}
 */
function normalizeSymbol(payload) {
  const symbol = payload.symbol || {};
  return {
    symbol: String(symbol.symbol || '').toUpperCase(),
    name: String(symbol.title || ''),
    exchange: String(symbol.exchange || ''),
    region: String(symbol.region || ''),
    instrument_class: String(symbol.instrument_class || ''),
    watchers: Number(symbol.watchlist_count || 0) || null,
    watchlist_count: Number(symbol.watchlist_count || 0) || null,
    source_url: `https://stocktwits.com/${String(symbol.symbol || '').toUpperCase()}`,
  };
}

/**
 * One message, as a row.
 *
 * @param {string} symbol - the symbol it was posted under
 * @param {object} message - the API's message
 * @param {string} [label] - the PLATFORM'S label for this message, when
 *   the caller knows it. The v2 payload does not carry the label on the
 *   message; it is obtained by reading the FILTERED streams and labelling
 *   the messages that appear in them. See src/stocktwits/browser.js.
 * @returns {object}
 */
function normalizeMessage(symbol, message, label) {
  const body = String(message.body || '');
  const createdAt = String(message.created_at || '');
  const reading = readSentiment(body);
  return {
    symbol: String(symbol || '').toUpperCase(),
    message_id: Number(message.id || 0),
    created_at: createdAt,
    created_date: createdAt ? createdAt.slice(0, 10) : '',
    author: String((message.user && message.user.username) || ''),
    body,
    tagged_symbols: taggedSymbols(message).join(','),
    sentiment_label: String(label || (message.sentiment && message.sentiment.basic) || ''),
    sentiment_own: reading.stance,
    likes: message.likes && Number.isFinite(Number(message.likes.total))
      ? Number(message.likes.total)
      : null,
    evidence_text: body,
  };
}

module.exports = {
  normalizeMessage,
  normalizeSymbol,
  taggedSymbols,
};


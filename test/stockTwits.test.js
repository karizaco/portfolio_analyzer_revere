'use strict';

// What a StockTwits message is read as.
//
// Two things are pinned here. The first is the NEGATION rule, which was
// the reader's worst defect on its first measured run: "Not selling till
// its $300+" is a BULLISH statement about a stock the writer is holding,
// and the reader called it a sale. The second is the SENTIMENT LABEL: the
// platform's own label is not in the v2 payload, and it is obtained from
// the FILTERED streams -- so the URL builder has to produce them.

const test = require('node:test');
const assert = require('node:assert/strict');

const { readSentiment, normaliseLabel, isNegated } = require('../src/stocktwits/sentiment');
const { normalizeMessage, normalizeSymbol, taggedSymbols } = require('../src/stocktwits/postRecord');
const { streamUrl } = require('../src/stocktwits/browser');

test('a plain call is read', () => {
  assert.equal(readSentiment('$AAPL to the moon, buying calls').stance, 'bullish');
  assert.equal(readSentiment('selling, overvalued, top').stance, 'bearish');
  assert.equal(readSentiment('nothing interesting here').stance, 'neutral');
});

test('a NEGATED direction is the other direction', () => {
  // The defect the first measurement found: "Not selling till its $300+"
  // is a bullish statement about a stock the writer is holding.
  assert.equal(readSentiment('$NVDA Not selling till its $300+').stance, 'bullish');
  assert.equal(readSentiment('$NVDA not buying this one').stance, 'bearish');
  assert.equal(isNegated('not selling', 4), true);
  assert.equal(isNegated('selling', 0), false);
});

test('the retail register is read', () => {
  assert.equal(readSentiment('$NVDA massive opportunity to invest here').stance, 'bullish');
  assert.equal(readSentiment('WE ARE ABOUT TO TAKE OFF!!!!').stance, 'bullish');
  assert.equal(readSentiment('$SPY this is a massive opportunity').stance, 'bullish');
});

test('the platform label is normalised', () => {
  assert.equal(normaliseLabel('Bullish'), 'bullish');
  assert.equal(normaliseLabel('Bearish'), 'bearish');
  assert.equal(normaliseLabel(''), 'neutral');
  assert.equal(normaliseLabel(null), 'neutral');
});

test('a message keeps the symbols it names, and the one it was posted under', () => {
  const message = {
    id: 671078614,
    body: '$TSLA $SPCX some words',
    created_at: '2026-12-08T11:55:55Z',
    tokenized_body: [
      { type: 'cashTag', data: { symbol: 'TSLA' } },
      { type: 'text', data: { text: ' ' } },
      { type: 'cashTag', data: { symbol: 'SPCX' } },
      { type: 'text', data: { text: ' some words' } },
    ],
    user: { username: 'someone' },
    likes: { total: 3 },
  };
  const row = normalizeMessage('AAPL', message, 'Bullish');
  assert.equal(row.symbol, 'AAPL');
  assert.equal(row.message_id, 671078614);
  assert.equal(row.author, 'someone');
  assert.equal(row.tagged_symbols, 'TSLA,SPCX');
  assert.equal(row.sentiment_label, 'Bullish');
  assert.equal(row.likes, 3);
  assert.equal(row.created_date, '2026-12-08');
  assert.deepEqual(taggedSymbols(message), ['TSLA', 'SPCX']);
});

test('the symbol record is read', () => {
  const record = normalizeSymbol({
    symbol: { symbol: 'aapl', title: 'Apple Inc', exchange: 'NASDAQ', region: 'US', watchlist_count: 1006328, instrument_class: 'Stock' },
  });
  assert.equal(record.symbol, 'AAPL');
  assert.equal(record.name, 'Apple Inc');
  assert.equal(record.watchers, 1006328);
  assert.equal(record.source_url, 'https://stocktwits.com/AAPL');
});

test('the label is obtained from the FILTERED stream, and the page from ?max', () => {
  assert.equal(
    streamUrl('AAPL'),
    'https://api.stocktwits.com/api/2/streams/symbol/AAPL.json',
  );
  assert.equal(
    streamUrl('AAPL', { filter: 'bullish' }),
    'https://api.stocktwits.com/api/2/streams/symbol/AAPL.json?filter=bullish',
  );
  assert.equal(
    streamUrl('AAPL', { max: 671061673 }),
    'https://api.stocktwits.com/api/2/streams/symbol/AAPL.json?max=671061673',
  );
  assert.equal(
    streamUrl('AAPL', { filter: 'bearish', max: 671061673 }),
    'https://api.stocktwits.com/api/2/streams/symbol/AAPL.json?filter=bearish&max=671061673',
  );
});

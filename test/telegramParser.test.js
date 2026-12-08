'use strict';

// What a Telegram post is read as.
//
// The parser is the part of this source that decides what a post MEANS, and
// every decision it makes is a claim about how these channels write. So the
// decisions are pinned here, including the ones that were WRONG on the first
// measured run and had to be fixed:
//
//   EMA      a moving average that the market table also lists as a ticker
//   VIP      the paid-membership word that surrounds every result
//            announcement in a crypto channel
//   USA      a country in a sentence about the American market
//   TP, SL   the labels of the levels, which the market table also carries
//   GAP      a price gap in a crypto channel

const test = require('node:test');
const assert = require('node:assert/strict');

const { parsePost, parseNumber, parseLevels } = require('../src/telegram/parser');
const { findSymbols, loadKnownSymbols } = require('../src/telegram/symbols');

const crypto = { universe: 'crypto' };
const equity = { universe: 'equity' };

test('a machine-shaped post is read as a plan', () => {
  const { signals } = parsePost(
    'XMR/USDT 📈 BUY\n\n🛫Entry zone: 507.42\n\n💰TP1 567\n✖️SL 438.56\n\n〽Leverage: 10x',
    crypto,
  );
  assert.equal(signals.length, 1);
  const signal = signals[0];
  assert.equal(signal.ticker, 'XMR');
  assert.equal(signal.quote, 'USDT');
  assert.equal(signal.action, 'buy');
  assert.equal(signal.bias, 'bullish');
  assert.equal(signal.entry_price, 507.42);
  assert.equal(signal.target_price_low, 567);
  assert.equal(signal.stop_price, 438.56);
  assert.equal(signal.leverage, 10);
  assert.equal(signal.claim_kind, 'forward');
  assert.ok(signal.confidence_score > 0.5);
});

test('a cashtag is an explicit instrument', () => {
  const { signals } = parsePost('#BEAMX BEAMX proráží rezistenci.', crypto);
  assert.equal(signals.length, 1);
  assert.equal(signals[0].ticker, 'BEAMX');
  assert.equal(signals[0].symbol_kind, 'cashtag');
  assert.equal(signals[0].explicit_symbol, 1);
});

test('a bare word is an instrument only when the channel\'s universe knows it', () => {
  const known = loadKnownSymbols({ universe: 'crypto' });
  assert.ok(!known.has('GAP'), 'GAP is a US listing and this is a crypto channel');
  const cryptoHits = findSymbols('GAP se prorazila', { known });
  assert.deepEqual(cryptoHits, []);

  const equityHits = findSymbols('akcie SOFI a GAP', { known: loadKnownSymbols({ universe: 'equity' }) });
  assert.deepEqual(equityHits.map((hit) => hit.symbol).sort(), ['GAP', 'SOFI']);
});

test('trading jargon is never an instrument', () => {
  const known = loadKnownSymbols({ universe: 'equity' });
  for (const word of ['EMA', 'VIP', 'USA', 'RSI', 'ATR']) {
    assert.deepEqual(findSymbols(`${word} je tady`, { known }), [], `${word} is jargon`);
  }
});

test('a level label is never an instrument', () => {
  const { signals } = parsePost('XMR/USDT 📈 BUY\n\n💰TP1 567\n✖️SL 438.56', crypto);
  assert.equal(signals.length, 1);
  assert.equal(signals[0].ticker, 'XMR');
});

test('one post about one instrument makes one signal, however it names it', () => {
  const { signals } = parsePost('Monero XMR/USDT 📈 BUY', crypto);
  assert.equal(signals.length, 1);
  assert.equal(signals[0].ticker, 'XMR');
  assert.equal(signals[0].quote, 'USDT');
});

test('a post with no instrument makes no signal', () => {
  const { signals } = parsePost('Jsme bullish na trh, příležitosti jsou.', crypto);
  assert.deepEqual(signals, []);
});

test('a post that says both sides is published as mixed', () => {
  const { signals } = parsePost('#BEAMX se stáčí po rally do poklesu, proráží support.', crypto);
  assert.equal(signals.length, 1);
  assert.equal(signals[0].bias, 'mixed');
  assert.ok(signals[0].confidence_score <= 0.3);
});

test('a conditional call is a weaker call', () => {
  const plain = parsePost('XMR/USDT 📈 BUY', crypto).signals[0];
  const conditional = parsePost('XMR/USDT 📈 BUY, jestliže prorazíme rezistenci', crypto).signals[0];
  assert.equal(conditional.conditional, 1);
  assert.ok(conditional.confidence_score < plain.confidence_score);
});

test('a past action is a reported claim, and a graded call is retrospective', () => {
  const reported = parsePost('Nakoupil jsem další akcie SOFI a GAP', equity).signals[0];
  assert.equal(reported.claim_kind, 'reported');

  const retrospective = parsePost('Loni jsem byl bullish na XMR', crypto).signals[0];
  assert.equal(retrospective.claim_kind, 'retrospective');

  const forward = parsePost('XMR/USDT 📈 BUY', crypto).signals[0];
  assert.equal(forward.claim_kind, 'forward');
});

test('a market reading is a reading, not a call', () => {
  const { signals, readings } = parsePost('Crypto Fear & Greed Index klesl na úroveň 10. 👀', crypto);
  assert.deepEqual(signals, []);
  assert.equal(readings.length, 1);
  assert.equal(readings[0].subject, 'crypto_fear_greed');
  assert.equal(readings[0].value, 10);
  assert.equal(readings[0].stance, 'bearish');
  assert.equal(readings[0].scale, '0-100');
});

test('a number is read the way the channels write it', () => {
  assert.equal(parseNumber('507.42'), 507.42);
  assert.equal(parseNumber('507,42'), 507.42);
  assert.equal(parseNumber('1 234,5'), 1234.5);
  assert.equal(parseNumber('abc'), null);
});

test('the levels are read from their labels', () => {
  const levels = parseLevels('Entry zone: 507.42\nTP1 567\nTP2 600\nSL 438.56\nLeverage: 10x');
  assert.equal(levels.entry, 507.42);
  assert.deepEqual(levels.targets, [567, 600]);
  assert.equal(levels.stop, 438.56);
  assert.equal(levels.leverage, 10);
});

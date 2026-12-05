'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { parseLine } = require('../src/discord/realdaytrading/liveTrades');

test('a bare ticker after the verb is a fill, with or without a dollar sign', () => {
  const bare = parseLine('long PLD 127.65');
  assert.equal(bare.action, 'open');
  assert.equal(bare.side, 'long');
  assert.equal(bare.ticker, 'PLD');
  assert.equal(bare.price, 127.65);
  assert.equal(bare.kind, 'equity');

  const signed = parseLine('Short ADBE $228.83  - also not a dt');
  assert.equal(signed.ticker, 'ADBE');
  assert.equal(signed.price, 228.83);
  assert.equal(signed.side, 'short');
  assert.equal(signed.note, 'not_a_daytrade');
});

test('a scratch and a stop are exits, and the price is the fill', () => {
  const scratch = parseLine('Scratch EBAY 108.82');
  assert.equal(scratch.action, 'exit');
  assert.equal(scratch.ticker, 'EBAY');
  assert.equal(scratch.price, 108.82);

  const stop = parseLine('TL LITE 540.59 - hit stop loss.');
  assert.equal(stop.action, 'exit');
  assert.equal(stop.ticker, 'LITE');
  assert.equal(stop.price, 540.59);
});

test('a percent is a result, not a price', () => {
  const row = parseLine('close MRNA long for +41%');
  assert.equal(row.action, 'exit');
  assert.equal(row.ticker, 'MRNA');
  assert.equal(row.side, 'long');
  assert.equal(row.price, null);
});

test('a profit figure is not the stock price', () => {
  const row = parseLine('Exit $NKE with .98 profit per share');
  assert.equal(row.ticker, 'NKE');
  assert.equal(row.action, 'exit');
  assert.equal(row.price, null);
});

test('a line with no ticker is dropped, because the room cannot inherit one', () => {
  assert.equal(parseLine('Closed at $.14 for $6.16 profit in 7 days'), null);
  assert.equal(parseLine('out at $48.11, normally would give it some more room'), null);
  assert.equal(parseLine('Added at 88.46, shaping up to be a nice short'), null);
  assert.equal(parseLine('TL quickly'), null);
  assert.equal(parseLine('Scratched 244.70'), null);
  assert.equal(parseLine('Exit $286.11'), null);
});

test('an intent and a comment are not fills', () => {
  assert.equal(parseLine('EBAY entry maybe'), null);
  assert.equal(parseLine('GOOG looking interesting.'), null);
  assert.equal(parseLine('Good morning'), null);
  assert.equal(parseLine("that's a rough D1 chart to long on"), null);
});

test('a remark later in the sentence is not the ticker', () => {
  assert.equal(parseLine('out at $48.11, normally would give it some more room but today is pure JUNK'), null);
  assert.equal(parseLine('exit criteria fulfilled; confirmed no RW'), null);
  assert.equal(parseLine('Scratched out $18.30 (.06 minimal gain) formed some support. Probably better to SOMH today'), null);
  assert.equal(parseLine('added at $33.27. Aiming at $37 if the day turns bullish. Otherwise I exit on weakness.'), null);
  assert.equal(parseLine('closed at B/E'), null);
  assert.equal(parseLine("Scratched at $43.10 - I still have a positive outlook"), null);
});

test('a spread is an option, not a stock fill at the strike', () => {
  const row = parseLine('Short $SPY PDS $730/$720 for $3.08 - 10 Contract');
  assert.equal(row.ticker, 'SPY');
  assert.equal(row.kind, 'option');
  assert.equal(row.price, null);
});

test('an option is recorded and is not a stock fill', () => {
  const row = parseLine('Long $PANW 410C at 1311 and exited at 1319 for $1.25 gain');
  assert.equal(row.ticker, 'PANW');
  assert.equal(row.kind, 'option');
  assert.equal(row.price, null);
});

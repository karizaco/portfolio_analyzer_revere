'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { readSentiment } = require('../src/stocktwits/sentiment');

test('a later explicit direction is not hidden by an earlier negated direction', () => {
  const result = readSentiment('Not selling. Selling tomorrow.');

  assert.equal(result.stance, 'bearish');
  assert.equal(result.score, 0.7);
});

test('a negated direction with no later explicit direction remains opposite', () => {
  const result = readSentiment('Not selling until it reaches $300.');

  assert.equal(result.stance, 'bullish');
  assert.equal(result.score, 0.7);
});

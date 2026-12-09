'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { extractSetupFromPost, extractSetupsFromPosts } = require('../src/x/setups');
const { linkSetupLifecycles, stateFromText } = require('../src/x/setupLifecycle');
const { scoreSetupBars } = require('../src/x/setupOutcomes');

const LEX = new Set(['NBIS', 'CRWD']);

test('setup levels parse from plain English', () => {
  const setup = extractSetupFromPost({
    id: '1',
    created_at: '2026-05-01T12:00:00Z',
    text: '$NBIS long above 42, stop 39, target 50. Daily flag setup.',
  }, { lexicon: LEX });
  assert.ok(setup);
  assert.equal(setup.ticker, 'NBIS');
  assert.equal(setup.bias, 'bullish');
  assert.equal(setup.trigger_price, 42);
  assert.equal(setup.stop_price, 39);
  assert.equal(setup.target_price, 50);
  assert.match(setup.pattern, /flag/);
});

test('lifecycle reply updates final state', () => {
  const posts = [
    { id: '1', created_at: '2026-05-01T12:00:00Z', text: '$NBIS setup long above 42 stop 39' },
    { id: '2', created_at: '2026-05-02T12:00:00Z', text: 'triggered', in_reply_to_post_id: '1' },
    { id: '3', created_at: '2026-05-10T12:00:00Z', text: 'target hit', in_reply_to_post_id: '1' },
  ];
  const setups = extractSetupsFromPosts([posts[0]], { lexicon: LEX });
  const linked = linkSetupLifecycles(setups, posts);
  assert.equal(linked[0].final_state, 'target');
  assert.equal(linked[0].history.length, 3);
});

test('stateFromText classifies stop-out', () => {
  assert.equal(stateFromText('stopped out on the open'), 'stopped');
});

test('R-multiple scores from synthetic bars', () => {
  const scored = scoreSetupBars({
    post_id: '1', ticker: 'NBIS', bias: 'bullish',
    trigger_price: 100, stop_price: 90, target_price: 130, as_of_date: '2026-05-01',
  }, { entry: 100, week: 120, month: 125 });
  assert.equal(scored.r_multiple, 2);
  assert.equal(scored.hit_1w, true);
});

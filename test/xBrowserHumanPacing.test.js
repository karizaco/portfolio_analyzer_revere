'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_PROFILE,
  HUMAN_PROFILE,
  resolveBrowserPacing,
  pair,
} = require('../src/x/browser/humanProfile');

test('pair parses min,max ranges', () => {
  assert.deepEqual(pair('5000,14000'), [5000, 14000]);
  assert.deepEqual(pair('2-5'), [2, 5]);
  assert.equal(pair('9,1'), null);
  assert.equal(pair('nope'), null);
});

test('default profile stays moderate and allows multi-tab', () => {
  const p = resolveBrowserPacing({});
  assert.equal(p.profile, 'default');
  assert.equal(p.human, false);
  assert.equal(p.headless, true);
  assert.equal(p.concurrency, 1);
  assert.deepEqual(p.pauseMs, DEFAULT_PROFILE.pauseMs);
  assert.ok(p.pauseMs[1] < HUMAN_PROFILE.pauseMs[0]);
});

test('--human forces one headed tab and slower pacing', () => {
  const p = resolveBrowserPacing({ human: true, concurrency: 2 });
  assert.equal(p.profile, 'human');
  assert.equal(p.human, true);
  assert.equal(p.concurrency, 1, 'human never fans out');
  assert.equal(p.headless, false, 'human defaults headed');
  assert.ok(p.pauseMs[0] >= 5000);
  assert.ok(p.cooldownMs[0] >= 60000);
  assert.ok(p.rateReserve >= 20);
  assert.ok(p.mouseWiggle);
  assert.ok(p.readingEveryScrolls >= 4);
  assert.ok(p.scrollDeltaPx[1] < DEFAULT_PROFILE.scrollDeltaPx[0]);
});

test('--headless under --human still forces headless', () => {
  const p = resolveBrowserPacing({ human: true, headless: true });
  assert.equal(p.headless, true);
  assert.equal(p.concurrency, 1);
});

test('explicit pause-ms overrides human defaults', () => {
  const p = resolveBrowserPacing({ human: true, 'pause-ms': '9000,10000' });
  assert.deepEqual(p.pauseMs, [9000, 10000]);
});

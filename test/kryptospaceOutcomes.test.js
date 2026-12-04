'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { sameCallStats } = require('../src/discord/readingsAnalysis');
const {
  canonicalPerson,
  episodeTags,
  isScorable,
  trustTier,
} = require('../src/kryptospace/outcomes');

test('only a named forward call on a priceable instrument is scored', () => {
  const base = { claim_kind: 'forward', stance: 'bullish', person: 'Petr Lukáč', subject_from: 'window', proxy_ticker: 'BTC-USD' };
  assert.equal(isScorable(base), true);
  assert.equal(isScorable({ ...base, claim_kind: 'position' }), false);
  assert.equal(isScorable({ ...base, person: '' }), false);
  assert.equal(isScorable({ ...base, subject_from: 'anaphora' }), false);
  assert.equal(isScorable({ ...base, proxy_ticker: 'ALTS' }), false);
});

test('a roster form becomes the canonical name, and an unknown guest does not', () => {
  assert.equal(canonicalPerson('Kracík'), 'Adam Kracík');
  assert.equal(canonicalPerson('Homer'), 'Pavel Přecechtěl');
  assert.equal(canonicalPerson('David Tilšer'), 'David Tilšer');
});

test('the caption model and a solo format are different trust tiers', () => {
  assert.equal(trustTier('solo_format'), 'solo');
  assert.equal(trustTier('solo_inferred'), 'solo');
  assert.equal(trustTier('turn_model'), 'caption');
  assert.equal(trustTier('addressed+addresses'), 'caption');
  assert.equal(trustTier('voice_evidence'), 'deepgram');
  assert.equal(trustTier(''), 'unattributed');
});

test('a Bybit episode is sponsored and still included, and an interview is tagged', () => {
  assert.deepEqual(episodeTags({ affiliations_json: '["bybit"]', kind: 'market' }), {
    sponsored: true, founder_interview: false, sponsor: 'bybit',
  });
  assert.equal(episodeTags({ affiliations_json: '[]', kind: 'interview' }).founder_interview, true);
  assert.equal(episodeTags({ affiliations_json: '[]', kind: 'news' }).sponsored, false);
});

test('the SPY column names stay the default, and a BTC baseline reads its own columns', () => {
  const rows = [
    { hit_1w: true, spy_same_call_hit_1w: false, excess_aligned_1w: 0.02, btc_same_call_hit_1w: true, btc_excess_aligned_1w: 0 },
    { hit_1w: false, spy_same_call_hit_1w: false, excess_aligned_1w: -0.01, btc_same_call_hit_1w: false, btc_excess_aligned_1w: 0 },
  ];
  const spy = sameCallStats(rows, '1w');
  assert.equal(spy.n, 2);
  assert.equal(spy.hit_rate, 0.5);
  assert.equal(spy.edge_pp, 50);
  const btc = sameCallStats(rows, '1w', { baselineHitKey: 'btc_same_call_hit_1w', excessKey: 'btc_excess_aligned_1w' });
  assert.equal(btc.mean_excess_aligned, 0);
  assert.equal(btc.edge_pp, 0);
});

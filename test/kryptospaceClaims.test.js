'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { findSubjects } = require('../src/kryptospace/subjects');
const { readClaims, SCORED_KINDS } = require('../src/kryptospace/claims');
const { VERDICTS, precisionOf } = require('./fixtures/kryptospace/claimVerdicts');

const SAMPLE = path.join(__dirname, 'fixtures', 'kryptospace', 'claim_labels.json');

test('a Czech case ending still finds the coin, and a collision does not', () => {
  const text = 'Bitcoinu se daří, na Solaně taky, a Cardano je otázka. Adam se ptal na Chainlinku.';
  const found = findSubjects(text).map((h) => h.subject.subject);
  assert.deepEqual(found, ['bitcoin', 'solana', 'cardano', 'chainlink']);
});

test('the tickers that are also Czech words are matched only in capitals', () => {
  // "dotaz" and "doteď" are not Polkadot; "Adam" is not Cardano; "link" is a link.
  const text = 'Mám dotaz, co se dělo doteď, a Adam poslal link na článek.';
  assert.deepEqual(findSubjects(text), []);
  const caps = findSubjects('DOT a ADA a LINK jsou v portfoliu.');
  assert.deepEqual(caps.map((h) => h.subject.subject), ['polkadot', 'cardano', 'chainlink']);
});

test('a name and its ticker in the same word are one mention', () => {
  // "Chainlinku" contains "LINK" in capitals, so both patterns match it, and
  // "kryptotrh" is one word that is also "trh". Each is one mention.
  const hits = findSubjects('Chainlinku se daří a kryptotrh je slabý.');
  assert.deepEqual(hits.map((h) => h.subject.subject), ['chainlink', 'krypto']);
});

test('a perfective present is a forward call and a past form is not', () => {
  const forward = readClaims('Myslím, že Bitcoin spadne pod 60 tisíc.');
  assert.equal(forward.length, 1);
  assert.equal(forward[0].claim_kind, 'forward');
  assert.equal(forward[0].stance, 'bearish');
  assert.equal(forward[0].subject, 'bitcoin');

  const past = readClaims('Bitcoin spadl pod 60 tisíc.');
  assert.equal(past.length, 1);
  assert.equal(past[0].claim_kind, 'retrospective');
});

test('a verb inside an IF clause is the condition, and the consequence is the call', () => {
  const cond = readClaims('Pokud Bitcoin klesne pod 50 tisíc, bude to problém.');
  assert.equal(cond.find((c) => c.direction_word.startsWith('klesne')).claim_kind, 'condition');

  const call = readClaims('Pokud prorazí support, tak Bitcoin půjde dolů.');
  const down = call.find((c) => c.direction_word.includes('dolů'));
  assert.equal(down.claim_kind, 'forward');
  assert.equal(down.modality, 'if');
});

test('somebody else\'s view is reported, not his call', () => {
  const claims = readClaims('JP Morgan říká, že Bitcoin poroste nejvíc ze všech.');
  assert.equal(claims.length, 1);
  assert.equal(claims[0].claim_kind, 'reported');
});

test('a negation reverses the direction', () => {
  const claims = readClaims('Bitcoin nepůjde nahoru.');
  assert.equal(claims.length, 1);
  assert.equal(claims[0].stance, 'bearish');
  assert.equal(claims[0].negated, 1);
});

test('a verb about a quantity is not a call about the price', () => {
  // "desítky tisíc assetů neporostou" is about the number of assets.
  const claims = readClaims('Těch assetů je desítky tisíc, takže je jasný, že neporostou.');
  assert.equal(claims.filter((c) => c.claim_kind === 'forward').length, 0);
});

test('the market readings are scored on bitcoin, and an altcoin basket is not priced yet', () => {
  const market = readClaims('Myslím, že krypto půjde dolů.');
  assert.equal(market[0].scope, 'crypto_market');
  assert.equal(market[0].proxy_ticker, 'BTC-USD');

  const alts = readClaims('Alty se podívají níž.');
  assert.equal(alts[0].subject, 'altcoiny');
  assert.equal(alts[0].proxy_ticker, 'ALTS');
});

test('the measured precision of the hand-labelled sample holds', () => {
  const sample = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
  const keys = sample.rows.map((r) => `${r.episode}|${r.bucket}|${r.subject}`);
  // Every drawn row has a verdict, and every verdict is about a drawn row.
  assert.deepEqual(keys.slice().sort(), Object.keys(VERDICTS).slice().sort());

  const all = precisionOf(keys);
  const decidable = all.correct + all.wrong;
  // 34 of 43 decided rows are what the speaker said. The floor is below the
  // measurement, so a small re-reading does not fail the suite, and a reader
  // that got worse would.
  assert.ok(decidable >= 40, `only ${decidable} decided rows`);
  assert.ok(all.correct / decidable >= 0.7, `precision ${(all.correct / decidable).toFixed(2)} below 0.70`);

  // The position verbs were measured at 60 % and are recorded, not scored:
  // the scored set is the forward claims.
  const positions = precisionOf(keys.filter((k) => k.includes('|position|')));
  assert.ok(positions.rows > 0);
  assert.equal(SCORED_KINDS.has('position'), false);
  assert.equal(SCORED_KINDS.has('forward'), true);
});

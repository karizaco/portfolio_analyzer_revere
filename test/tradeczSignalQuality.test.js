'use strict';

// TradeCZ evidence quality gate.
//
// Pinned against the 2026-12-08 audit: long-form Czech podcast language
// mostly is NOT a personal call, and consensus must not treat it as one.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyTradeczEvidence,
  applyTradeczQuality,
} = require('../src/tradecz/signalQuality');

test('community / smart-money screens are other_person or screen', () => {
  const a = classifyTradeczEvidence('komunita nakupuje, prodává Google, Netflix. 750 veřejných portfolií');
  assert.equal(a.personal, false);
  assert.ok(['other_person', 'screen'].includes(a.kind), a.kind);

  const b = classifyTradeczEvidence('Smart Money nám tady ukazujou, že se tady prodává Palo Alto');
  assert.equal(b.personal, false);
});

test('named third parties are other_person', () => {
  const a = classifyTradeczEvidence('Microsoft, taková klasika. GMZach prodával téměř úplně 90 %');
  assert.equal(a.kind, 'other_person');
  const b = classifyTradeczEvidence('Chce shortovat CrowdStrike');
  assert.equal(b.kind, 'other_person');
  const c = classifyTradeczEvidence('Pelosivá co kupovat teďkon Intel');
  assert.equal(c.kind, 'other_person');
});

test('first-person portfolio language is personal', () => {
  const a = classifyTradeczEvidence('Určitě mě zajímá AMDčko, po kterém už jsem sahal, že bych si dokoupil minimálně do risky portfolia.');
  assert.equal(a.personal, true);
  const b = classifyTradeczEvidence('já osobně nakupuju, až půjdeme níž u Bitcoinu. mám nakoupeno, co jsem chtěl');
  assert.equal(b.personal, true);
  const c = classifyTradeczEvidence('mám Nike v portfoliu včera plus 5 %');
  assert.equal(c.personal, true);
});

test('applyTradeczQuality retags claim_kind for non-personal rows', () => {
  const out = applyTradeczQuality({
    ticker: 'MSFT',
    action: 'sell',
    bias: 'bearish',
    claim_kind: 'forward',
    evidence_text: 'GMZach prodával téměř úplně 90 % Microsoft',
  });
  assert.equal(out.claim_kind, 'other_person');
  assert.equal(out.ticker, 'MSFT');
});

test('personal rows stay forward/retrospective', () => {
  const out = applyTradeczQuality({
    ticker: 'NFLX',
    action: 'buy',
    bias: 'bullish',
    claim_kind: 'forward',
    evidence_text: 'Netflix, pokud by dál korigoval, dokoupím si další, aktuálně držím to co chci',
  });
  assert.ok(out.claim_kind === 'forward' || out.claim_kind === 'retrospective', out.claim_kind);
});

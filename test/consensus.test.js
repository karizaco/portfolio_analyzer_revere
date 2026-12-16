'use strict';

// The consensus, and the ledger's row shape.
//
// The clustering is a PURE function, so it can be pinned without a
// database and without a network -- and it is the part of the ledger
// where a mistake silently changes a verdict, so it is the part that most
// needs pinning.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildConsensus, callKey, withinWindow } = require('../src/sources/consensus');
const { callRow, normaliseTicker, toClaimKind, toIsoDate } = require('../src/sources/callRow');
const { readXCalls } = require('../src/sources/adapters/x');

test('the X adapter gives the ledger a NUMBER, not the label', () => {
  // The X rows carry the engine's LABEL in `confidence` and its SCORE in
  // `confidence_score`. The ledger wants a number: the label was read as
  // one once, became NaN, and every X call landed in the ledger with no
  // confidence at all -- the only source in the corpus with none.
  const row = {
    id: 1,
    handle: 'keithmccullough',
    ticker: 'NVDA',
    bias: 'bullish',
    action: 'buy',
    confidence: 'medium',
    confidence_score: 0.55,
    claim_kind: 'forward',
    as_of_date: '2026-01-05',
    evidence_text: 'long $NVDA',
    person_key: 'mccullough',
  };
  const db = {
    prepare: (sql) => ({
      all: () => (sql.includes('FROM derived.x_signals') ? [row] : []),
    }),
  };
  const rows = readXCalls(db, {
    source_id: 'x:keithmccullough',
    handle: 'keithmccullough',
    source_family: 'mccullough',
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].confidence, 0.55, 'the SCORE, not the label');
  assert.equal(typeof rows[0].confidence, 'number');
});

/**
 * A call, in the ledger's shape.
 */
function call(source_id, source_family, ticker, direction, call_date, extra = {}) {
  return {
    source_id,
    source_family,
    ticker,
    direction,
    call_date,
    call_kind: 'call',
    action: 'buy',
    claim_kind: 'forward',
    source_claim_kind: 'forward',
    confidence: null,
    evidence_text: `${ticker} ${direction}`,
    ref_table: 'test',
    ref_id: Math.random(),
    ...extra,
  };
}

test('two independent families that agree make a cluster', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05'),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-06'),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 1);
  assert.equal(built.signals[0].family_count, 2);
  assert.equal(built.signals[0].source_count, 2);
  assert.equal(built.signals[0].direction, 'bullish');
});

test('two sources of the SAME family are one voice, not a consensus', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05'),
    call('b', 'famA', 'NVDA', 'bullish', '2026-01-05'),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 0, 'one family cannot confirm itself');
});

test('a lone call is not a consensus', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05'),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 0);
});

test('calls that are too far apart do not cluster', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05'),
    call('b', 'famB', 'NVDA', 'bullish', '2026-03-05'),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 0);
});

test('a call belongs to at most one cluster', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05'),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-05'),
    call('c', 'famC', 'NVDA', 'bullish', '2026-01-06'),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 1, 'the three calls are ONE cluster, not two');
  assert.equal(built.signals[0].family_count, 3);
});

test('a disagreement inside the window is a conflict, not a discarded row', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05'),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-05'),
    call('c', 'famC', 'NVDA', 'bearish', '2026-01-05'),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 1);
  assert.equal(built.signals[0].conflicting_families, 1);
  assert.equal(built.stats.conflicts, 1);
});

test('a RETROSPECTIVE claim is excluded: it is a call being graded', () => {
  const calls = [
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05'),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-05'),
  ];
  assert.equal(buildConsensus(calls, { windowDays: 5 }).signals.length, 1);

  const graded = calls.map((row) => ({ ...row, claim_kind: 'retrospective' }));
  const built = buildConsensus(graded, { windowDays: 5 });
  assert.equal(built.signals.length, 0, 'a graded call cannot be scored');
  assert.equal(built.stats.calls_excluded, 2);
});

test('an undecided call is not a side', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'neutral', '2026-01-05'),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-05'),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 0);
  assert.equal(built.stats.calls_considered, 1, 'only the decisive one is considered');
});

test('an idea is not a call', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05', { call_kind: 'idea' }),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-05'),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 0);
});

test('the window is in days, both ways', () => {
  assert.equal(withinWindow({ call_date: '2026-01-05' }, { call_date: '2026-01-10' }, 5), true);
  assert.equal(withinWindow({ call_date: '2026-01-05' }, { call_date: '2026-01-11' }, 5), false);
});

test('a call\'s identity includes its evidence, so two calls can be told apart', () => {
  const a = call('a', 'famA', 'NVDA', 'bullish', '2026-01-05', { ref_id: 1 });
  const b = call('a', 'famA', 'NVDA', 'bullish', '2026-01-05', { ref_id: 2 });
  assert.notEqual(callKey(a), callKey(b));
});

test('the ledger writes one instrument three ways', () => {
  assert.equal(normaliseTicker('BTC-USD'), 'BTC');
  assert.equal(normaliseTicker('BTC.X'), 'BTC');
  assert.equal(normaliseTicker('btc'), 'BTC');
  // A share class keeps its dot: BRK and BRK.B are different instruments.
  assert.equal(normaliseTicker('BRK.B'), 'BRK.B');
});

test('a date is read from the shapes the corpus uses', () => {
  assert.equal(toIsoDate('20261104'), '2026-11-04');
  assert.equal(toIsoDate('2026-11-04'), '2026-11-04');
  assert.equal(toIsoDate('2026-11-04T12:00:00.000Z'), '2026-11-04');
  assert.equal(toIsoDate(''), '');
});

test('the claim kinds are the corpus\'s own vocabulary, kept', () => {
  assert.equal(toClaimKind('forward'), 'forward');
  assert.equal(toClaimKind('retrospective'), 'retrospective');
  assert.equal(toClaimKind('reported'), 'reported');
  // A `plan` is an INTENTION and a `present` is a POSITION HELD RIGHT
  // NOW. They used to be flattened into 'forward' here, which is how they
  // became live, scorable calls. The source's own word survives in
  // `source_claim_kind`, and the shared kind says what it is.
  assert.equal(toClaimKind('plan'), 'plan');
  assert.equal(toClaimKind('present'), 'present');
});

test('a source\'s own word maps onto the SHARED vocabulary', () => {
  // The map is the source's own (src/<source>/...), and it is needed
  // because two sources used the same word for two opposite things.
  const telegram = { forward: 'forward', reported: 'reported', retrospective: 'retrospective' };
  const kryptospace = { forward: 'forward', reported: 'attributed' };
  assert.equal(toClaimKind('reported', telegram), 'reported',
    'the channel reporting its OWN action is a scorable call');
  assert.equal(toClaimKind('reported', kryptospace), 'attributed',
    "somebody ELSE's view is not a call at all");
  assert.equal(toClaimKind('plan', { plan: 'plan' }), 'plan');
});

test('a word nobody mapped is kept, and it is not scored', () => {
  // Nothing is lost: the row still carries the word, and the ledger does
  // not score it -- because the ledger scores the SHARED kinds.
  const row = callRow({ source_id: 'x', source_family: 'x', ticker: 'NVDA', direction: 'bullish', claim_kind: 'brand_new_kind' });
  assert.equal(row.claim_kind, 'brand_new_kind');
  assert.equal(row.source_claim_kind, 'brand_new_kind');
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05', { claim_kind: 'brand_new_kind' }),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-05', { claim_kind: 'brand_new_kind' }),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 0, 'an unmapped kind is not a scorable call');
});

test('a row keeps the source\'s own claim kind', () => {
  const row = callRow({ source_id: 'x', source_family: 'x', ticker: 'NVDA', direction: 'bullish', claim_kind: 'plan' });
  assert.equal(row.claim_kind, 'plan');
  assert.equal(row.source_claim_kind, 'plan');
});

test('a PLAN is not a call: an intention is not scored', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05', { claim_kind: 'plan' }),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-05', { claim_kind: 'plan' }),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 0, 'two families agreeing on an intention is not a consensus');
  assert.equal(built.stats.calls_excluded, 2);
});

test('a PRESENT position is not a call: he holds it now', () => {
  const built = buildConsensus([
    call('a', 'famA', 'NVDA', 'bullish', '2026-01-05', { claim_kind: 'present' }),
    call('b', 'famB', 'NVDA', 'bullish', '2026-01-05', { claim_kind: 'present' }),
  ], { windowDays: 5 });
  assert.equal(built.signals.length, 0, 'a position held right now is not a prediction');
});

test('TradeCZ quality tags survive toClaimKind (not collapsed to forward)', () => {
  for (const kind of ['other_person', 'screen', 'narrative', 'false_positive', 'ambiguous']) {
    assert.equal(toClaimKind(kind), kind);
    const row = callRow({
      source_id: 'transcript:tradecz',
      source_family: 'tradecz',
      ticker: 'NVDA',
      direction: 'bullish',
      claim_kind: kind,
      evidence_text: 'x',
    });
    assert.equal(row.claim_kind, kind);
    assert.equal(row.source_claim_kind, kind);
  }
});


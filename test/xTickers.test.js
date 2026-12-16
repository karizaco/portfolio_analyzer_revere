'use strict';

// The X instrument and side rules.
//
// The rules used to live in two regexes inside src/x/positions.js and
// they published wrong holdings: "still not long Gold" published a LONG
// on GOLD (Barrick Mining), "our long-time Short Palladium $PALL" was
// published as a LONG, and "some of them are long $BIRK because they
// wear them" was published as an open long.
//
// These tests pin the rules that replaced them, against the hand-
// labelled sample in test/fixtures/x_keith_tickers.json.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { resolveTickers, xAllowList } = require('../src/x/tickers');
const { sideFor, isOwnPosition } = require('../src/x/sides');
const { parseHoldingsFromPost } = require('../src/x/positions');
const { parseTradePost } = require('../src/x/tradeActions');
const { loadSevcikLexicon } = require('../src/sevcik/lexicon');
const { ENGLISH_SYMBOL_STOPLIST, findEnglishCompanyNames } = require('../src/t3live/englishNames');

const FIXTURE = path.join(__dirname, 'fixtures', 'x_keith_tickers.json');
const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));

const lexicon = loadSevcikLexicon();
for (const word of ENGLISH_SYMBOL_STOPLIST || []) lexicon.delete(word);
const allow = xAllowList({ lexicon });

function hitsFor(c) {
  return resolveTickers(c, { allow, nameFinderFn: findEnglishCompanyNames });
}

// -- the instruments ------------------------------------------------------

test('a cashtag is the instrument, and the word beside it is not', () => {
  const hits = hitsFor({ text: "Haven't heard any chirping about why I'm still not long Gold $GLD" });
  const tickers = hits.map((h) => h.ticker);
  assert.ok(tickers.includes('GLD'), 'the cashtag is GLD');
  assert.ok(!tickers.includes('GOLD'), 'Gold is not GOLD (Barrick Mining)');
});

test('a capitalised word that is not a cashtag is not an instrument', () => {
  const hits = hitsFor({ text: 'This isn\'t the PPT. It\'s Macro Aware investors buying ahead' });
  assert.deepEqual(hits.map((h) => h.ticker), []);
});

test('an English asset maps to the instrument the author uses', () => {
  const hits = hitsFor({ text: 'Gold / Signal Discipline Yesterday was Day 1 buying-SOME Gold' });
  const tickers = hits.map((h) => h.ticker);
  assert.ok(tickers.includes('GLD'));
  assert.ok(!tickers.includes('GOLD'));
});

test('a month followed by a number is a date', () => {
  const hits = hitsFor({ text: 'sentiment went from complacent on NOV 11th (implied vol discounts on $SPY)' });
  const tickers = hits.map((h) => h.ticker);
  assert.ok(tickers.includes('SPY'));
  assert.ok(!tickers.includes('NOV'), 'NOV 11th is the eleventh of November');
});

test('a bare token needs a trade cue', () => {
  const withCue = hitsFor({ text: 'OIL: not doing much so far on WTI which remains Bearish TREND @Hedgeye' });
  assert.ok(withCue.some((h) => h.ticker === 'WTI'));
  const withoutCue = hitsFor({ text: 'The FLOWS: we expect a big bullish contributor @t1alpha' });
  assert.ok(!withoutCue.some((h) => h.ticker === 'FLOWS'));
});

test('a run of capitalised tokens is a list of instruments', () => {
  const hits = hitsFor({ text: 'Latest adds: XOP, OIH, KSA. Panic is a CNBC feature' });
  const tickers = hits.map((h) => h.ticker);
  assert.ok(tickers.includes('XOP'));
  assert.ok(tickers.includes('OIH'));
  assert.ok(tickers.includes('KSA'));
});

// -- the side -------------------------------------------------------------

test('"long-time" is not a long verb: a short is a short', () => {
  const post = { text: 'Our long-time Short Palladium $PALL continues to #Quad4 Crash' };
  const hit = hitsFor(post).find((h) => h.ticker === 'PALL');
  assert.ok(hit);
  assert.equal(sideFor(post, hit).side, 'short');
});

test('a bare "short" opens a short', () => {
  const post = { text: 'Short Telecom Tom $GRNY is Core in #Quad4 too' };
  const hit = hitsFor(post).find((h) => h.ticker === 'GRNY');
  assert.ok(hit);
  assert.equal(sideFor(post, hit).side, 'short');
});

test('the cue before the ticker binds to it', () => {
  const post = { text: "I'm long $NBIS and short $TSLA here" };
  const nb = hitsFor(post).find((h) => h.ticker === 'NBIS');
  const ts = hitsFor(post).find((h) => h.ticker === 'TSLA');
  assert.equal(sideFor(post, nb).side, 'long');
  assert.equal(sideFor(post, ts).side, 'short');
});

test('a position that is over is not a position', () => {
  const post = { text: "We're NO LONGER SHORT Gold. Buying Gold could be NEXT." };
  const hit = hitsFor(post).find((h) => h.ticker === 'GLD');
  assert.ok(hit);
  assert.equal(sideFor(post, hit).side, '');
});

test('a question is not a position', () => {
  const post = { text: 'Long $SPY Down? $SPDN yep' };
  const hit = hitsFor(post).find((h) => h.ticker === 'SPY');
  assert.ok(hit);
  assert.equal(sideFor(post, hit).side, '');
});

test('somebody else\'s position is not this account\'s position', () => {
  const post = { text: 'Could be worse, some of them are long $BIRK because they wear them' };
  const hit = hitsFor(post).find((h) => h.ticker === 'BIRK');
  assert.ok(hit);
  assert.equal(isOwnPosition(post, hit), false);
  assert.equal(sideFor(post, hit).side, '');
});

test('a bearish trend is a short side', () => {
  const post = { text: 'OIL: not doing much so far on WTI which remains Bearish TREND @Hedgeye' };
  const hit = hitsFor(post).find((h) => h.ticker === 'WTI');
  assert.equal(sideFor(post, hit).side, 'short');
});

test('a cue binds only within its OWN bracket', () => {
  // "After going Bullish (from years of being bearish) Software $BUG is
  // printing new highs" -- the "bearish" is inside a parenthetical about
  // the PAST, and the last-cue-before-the-ticker rule made it the side,
  // so a BULLISH name was published as a SHORT.
  const post = { text: 'After going Bullish (from years of being bearish) Software $BUG is printing new highs for us today' };
  const hit = hitsFor(post).find((h) => h.ticker === 'BUG');
  assert.ok(hit, 'the cashtag is the instrument');
  assert.equal(sideFor(post, hit).side, 'long');
});

test('a word that is also a ticker may only be a ticker as a cashtag', () => {
  // The shared engine's ambiguous list -- ON, BE, ARM, ALL, TECH, AI --
  // is "all real tickers, and all words a speaker uses constantly". A
  // TRANSCRIPT may write them in capitals; a TWEET writes capitals for
  // EMPHASIS. "for ALL my Macro Shorts" is not Allstate.
  const word = hitsFor({ text: 'Another great day on the Short Side of Software with our $CIBR and $SKYY Shorts imploding (see ETF Pro for ALL my Macro [Shorts])' });
  assert.deepEqual(word.map((h) => h.ticker).sort(), ['CIBR', 'SKYY']);

  // The cashtag is still the instrument: Allstate $ALL is a long.
  const ticker = hitsFor({ text: "You've been in good hands if you're long Allstate $ALL with my Fam" });
  assert.deepEqual(ticker.map((h) => h.ticker), ['ALL']);
});

test('a cue and the instrument in the SAME bracket still bind', () => {
  // The other half of the rule: the parenthetical is where the side
  // lives here, and both the cue and the ticker are inside it.
  const post = { text: 'The squeeze is a feature, not a bug (although we are long of $BUG )' };
  const hit = hitsFor(post).find((h) => h.ticker === 'BUG');
  assert.ok(hit);
  assert.equal(sideFor(post, hit).side, 'long');
});

// -- the published rows ---------------------------------------------------

test('a joke about other people publishes no position', () => {
  const rows = parseHoldingsFromPost({
    id: '1', created_at: '2026-12-10T00:00:00Z', handle: 'keithmccullough',
    text: 'Could be worse, some of them are long $BIRK because they wear them',
  }, { lexicon, allow });
  assert.deepEqual(rows, []);
});

test('a stated position publishes one row, with its side', () => {
  const rows = parseHoldingsFromPost({
    id: '2', created_at: '2026-12-09T00:00:00Z', handle: 'keithmccullough',
    text: 'Our long-time Short Palladium $PALL continues to #Quad4 Crash',
  }, { lexicon, allow });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ticker, 'PALL');
  assert.equal(rows[0].side, 'short');
});

test('the trade action for a short is an open, and it is short', () => {
  const rows = parseTradePost({
    id: '3', created_at: '2026-12-09T00:00:00Z', handle: 'keithmccullough',
    text: 'Our long-time Short Palladium $PALL continues to #Quad4 Crash',
  }, { lexicon, allow });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ticker, 'PALL');
  assert.equal(rows[0].action, 'open');
  assert.equal(rows[0].side, 'short');
});

// -- the labelled sample --------------------------------------------------

test('the labelled sample: the instruments are right', () => {
  const cases = fixture.cases || [];
  let checked = 0;
  const wrong = [];
  for (const c of cases) {
    const truth = new Set(c.expect.tickers || []);
    const found = new Set(hitsFor(c).map((h) => h.ticker));
    for (const ticker of found) {
      checked += 1;
      if (!truth.has(ticker)) wrong.push(`${c.post_id}: ${ticker} (truth: ${[...truth].join(',') || 'none'})`);
    }
  }
  assert.deepEqual(wrong, [], `wrong instruments published: ${wrong.join(' | ')}`);
});

test('the labelled sample: the sides are right', () => {
  const cases = fixture.cases || [];
  const wrong = [];
  let checked = 0;
  for (const c of cases) {
    if (!c.expect.side) continue;
    checked += 1;
    const hit = hitsFor(c).find((h) => h.ticker === c.expect.tickers[0]);
    const side = hit ? sideFor(c, hit).side : '';
    if (side !== c.expect.side) wrong.push(`${c.post_id}: want ${c.expect.side}, got ${side}`);
  }
  assert.deepEqual(wrong, [], `wrong sides: ${wrong.join(' | ')}`);
  assert.ok(checked >= 5, 'the sample has sides to check');
});

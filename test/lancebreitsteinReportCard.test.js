'use strict';

// The Daily Report Card parser. Each header case is one of the variants
// measured over the 187 real cards (2026-12-12); the bodies are short
// excerpts in the cards' own layout, one cell per line as the text layer
// emits them.

const assert = require('node:assert/strict');
const test = require('node:test');

const { parseAmounts, parseReportCard } = require('../src/lancebreitstein/reportCard');

function header(text) {
  return parseReportCard([`${text}\nGOAL: Stay selective.\n`]).header;
}

test('the standard header: date | grade | P&L', () => {
  const h = header('7/11/2018 | F- | -$175k');
  assert.equal(h.date, '20180711');
  assert.equal(h.grade, 'F-');
  assert.equal(h.pnl_usd, -175000);
});

test('the header is read by token shape, so the swapped order and odd amounts still parse', () => {
  assert.deepEqual(pick(header('3/11/2019 | +$5k | B')), { grade: 'B', pnl_usd: 5000 });
  assert.deepEqual(pick(header('4/10/2019 | C | - $15k')), { grade: 'C', pnl_usd: -15000 });
  assert.deepEqual(pick(header('8/8/2018 | A | +20k')), { grade: 'A', pnl_usd: 20000 });
  assert.deepEqual(pick(header('5/15/2019 | B | +$0')), { grade: 'B', pnl_usd: 0 });
  assert.equal(header('Daily Report Card\n10/13/2020 | D | -$85k').date, '20201013');
});

test('an empty, unknown or doubtful header is recorded as such, never guessed', () => {
  assert.deepEqual(pick(header('6/12/2019 | |')), { grade: '', pnl_usd: null });
  const unknown = header('12/23/2019 | A | ???');
  assert.equal(unknown.pnl_usd, null);
  assert.equal(unknown.pnl_note, 'unknown');
  const doubt = header('1/9/2020 | B? | +$10k');
  assert.equal(doubt.grade, 'B');
  assert.equal(doubt.grade_uncertain, true);
  const split = header('6/20/2019 | C/A | -$60k => $110k');
  assert.equal(split.grade, '');
  assert.equal(split.grade_raw, 'C/A');
  assert.equal(split.pnl_usd, null);
  assert.equal(split.pnl_note, 'multiple_amounts');
});

test('a P&L wrapped over two lines is rejoined, and two amounts are not summed', () => {
  const h = parseReportCard(['9/26/2019 | A++ | (-$80k swing, +$40k\nintraday)\nGOAL: x\n']).header;
  assert.equal(h.grade, 'A++');
  assert.equal(h.raw, '9/26/2019 | A++ | (-$80k swing, +$40k intraday)');
  assert.equal(h.pnl_usd, null);
  assert.equal(h.pnl_note, 'multiple_amounts');
});

test('a bare number is not an amount; a $ or a unit makes it one', () => {
  assert.deepEqual(parseAmounts('3 trades per segment'), []);
  assert.deepEqual(parseAmounts('+$1.5m and -2k'), [1500000, -2000]);
});

test('the labelled sections are read in order, and GRADE fills a header with no grade', () => {
  const card = parseReportCard([
    '6/4/2019 | |\n'
      + 'GOAL: Become obsessed with two-minute bars.\n'
      + 'SOLUTION: Track every stop.\n'
      + 'PREMARKET MENTAL STATE: Rested.\n'
      + 'GRADE: B\n'
      + 'MISSED: None\n'
      + 'OVERVIEW: A slow day.\n'
      + 'WHAT I LEARNED / IMPROVED UPON TODAY:\nGameplan earlier.\n'
      + 'CHANGES I NEED TO MAKE FROM TODAY:\nLess size off the open.\n',
  ]);
  assert.deepEqual(card.sections.map((s) => s.key),
    ['goal', 'solution', 'premarket_mental_state', 'grade', 'missed', 'overview', 'learned', 'changes']);
  assert.equal(card.sections.find((s) => s.key === 'learned').text, 'Gameplan earlier.');
  assert.equal(card.header.grade, 'B');
  assert.equal(card.header.grade_source, 'grade_section');
});

test('the segment table: columns from its own header, a word wrapped mid-word, and "close" inside a comment', () => {
  const card = parseReportCard([
    '1/24/2020 | B | +$5k\nGOAL: Take a knee.\n'
      + 'Segment\nGrad\ne\nPTD Only\nSizin\ng\nIn My\nFavor\nComments\n'
      + 'Temp\n-B\n-\n-\n-\n-A bit better sleep but still\nexhausted.\n'
      + '9:30-11\n-A\n-A\n-B\n-C\n-No meaningful trades.\n'
      + '2-4\n-\n-\n-\n-\n-Stayed mostly hands off into the\nclose\n'
      + 'www.theonelanceb.com\n1\n\n'
      + 'OVERVIEW:\nCame in tired.\n',
  ]);
  assert.deepEqual(card.segments.columns, ['grade', 'ptd_only', 'sizing', 'in_my_favor']);
  assert.deepEqual(card.segments.rows.map((r) => r.segment), ['Temp', '9:30-11', '2-4']);
  assert.deepEqual(card.segments.rows[1].cells, { grade: 'A', in_my_favor: 'C', ptd_only: 'A', sizing: 'B' });
  assert.equal(card.segments.rows[0].comment, 'A bit better sleep but still exhausted.');
  assert.equal(card.segments.rows[2].comment, 'Stayed mostly hands off into the close');
  assert.deepEqual(card.issues, []);
  // The footer and its page number never reach the text.
  assert.ok(!card.sections.some((s) => /theonelanceb|^1$/m.test(s.text)));
});

test('the other era names its middle column Selectivity', () => {
  const card = parseReportCard([
    '5/15/2019 | B | +$0\nGOAL: x\nSegment\nGrade\nSelectivity\nSizing\nIn My\nFavor\nComments\n'
      + 'Temp\n-A\n-\n-\n-\n-Feeling good.\nOVERVIEW: ok\n',
  ]);
  assert.deepEqual(card.segments.columns, ['grade', 'selectivity', 'sizing', 'in_my_favor']);
});

test('a trade block carries its subject, its P&L and the prose under it', () => {
  const card = parseReportCard([
    '10/24/2018 | A | +$85k\n'
      + 'GOAL: Focus on risk management.\n'
      + 'SOLUTION: New rules.\nB | $5k\nA+ | $50k\n'
      + 'OVERVIEW: Traded exceptionally well.\n'
      + 'MAIN TRADES:\n'
      + 'DXC: +$80k\nLike I said, traded this perfectly.\n'
      + 'BMY/CELG: -$5k\nMerger arb went wrong.\n'
      + 'OIL: +$3k\nThe inventory number.\n'
      + 'TICKER: +$Xk\n'
      + 'BYND: +$0k....\nUgh.\n',
  ]);
  const subjects = card.trades.map((t) => [t.subject, t.pnl_usd]);
  assert.deepEqual(subjects, [['DXC', 80000], ['BMY/CELG', -5000], ['OIL', 3000], ['BYND', 0]]);
  assert.equal(card.trades[0].text, 'Like I said, traded this perfectly.');
  assert.deepEqual(card.trades[1].tickers, ['BMY', 'CELG']);
  assert.deepEqual(card.trades[2].tickers, []);
  assert.deepEqual(card.trades[2].themes, ['OIL']);
  // The template's unfilled "TICKER:" line stays prose of the block above it.
  assert.match(card.trades[2].text, /TICKER/);
  assert.equal(card.trades[3].text, 'Ugh.');
  assert.ok(card.trades.every((t) => t.section === 'main_trades'));
});

test('a capitalised line inside GOAL or SOLUTION is not a trade', () => {
  const card = parseReportCard(['3/1/2019 | A | +$1k\nGOAL: Size up.\nRISK: cap it at $15k\nOVERVIEW: fine\n']);
  assert.deepEqual(card.trades, []);
  assert.match(card.sections[0].text, /RISK: cap it/);
});

function pick(h) {
  return { grade: h.grade, pnl_usd: h.pnl_usd };
}

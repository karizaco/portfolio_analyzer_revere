'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { budgetForDurationSeconds } = require('../tools/runQmgOcrBatch.js');
const { columnsFromHeader, matchHeaderWord } = require('../src/komar/panelReader');
const { readCardGrid, isTickerToken, parsePercent } = require('../src/discord/plechac/cardGridReader');
const { isNonCallSentence, parseMessage } = require('../src/discord/monoszon/parser');
const { extractClaimsFromPost, PARSER_VERSION } = require('../src/x/textClaims');
const { parseArgs } = require('../src/video/ocrScanArgs');

test('chart-stream defaults to easyocr when engine is not named', () => {
  const options = parseArgs(['--chart-stream-parser', '--video', 'x.mp4']);
  assert.equal(options.ocrEngine, 'easyocr');
});

test('explicit tesseract still wins on chart-stream', () => {
  const options = parseArgs(['--chart-stream-parser', '--ocr-engine', 'tesseract', '--video', 'x.mp4']);
  assert.equal(options.ocrEngine, 'tesseract');
});

test('whiteboard stays on tesseract by default', () => {
  const options = parseArgs(['--video', 'x.mp4']);
  assert.equal(options.ocrEngine, 'tesseract');
});

test('card grid pairs a ticker with the percent below it', () => {
  const ocr = {
    words: [
      { text: 'AAPL', left: 100, top: 40, width: 50, height: 18 },
      { text: '3.2%', left: 105, top: 70, width: 40, height: 16 },
      { text: 'MSFT', left: 300, top: 40, width: 50, height: 18 },
      { text: '2.1%', left: 305, top: 72, width: 40, height: 16 },
      { text: 'NVDA', left: 500, top: 40, width: 50, height: 18 },
      { text: '1.5%', left: 505, top: 68, width: 40, height: 16 },
    ],
  };
  const read = readCardGrid(ocr);
  assert.equal(read.positions.length, 3);
  assert.deepEqual(read.positions.map((p) => p.ticker).sort(), ['AAPL', 'MSFT', 'NVDA']);
  assert.ok(Math.abs(read.weight_sum - 6.8) < 0.01);
});

test('card grid helpers reject junk tokens', () => {
  assert.equal(isTickerToken('ETF'), false);
  assert.equal(isTickerToken('AAPL'), 'AAPL');
  assert.equal(parsePercent('3,25 %'), 3.25);
  assert.equal(parsePercent('0'), null);
});

test('monoszon skips commentary and vehicle recommendations', () => {
  assert.equal(isNonCallSentence('pouzijte SPY, tam si muzete koupit jeden spread za 100usd'), true);
  assert.equal(isNonCallSentence('netusim, kolik kusu akcie MSFT musel nekdo nakoupit aby takhle vyhnal cenu nahoru'), true);
  const rows = parseMessage('Takze budu vyhlizet kupce na SPX 6200', {
    posted_at: '2026-01-02T10:00:00Z',
  });
  // May or may not parse depending on vocabulary/encoding; commentary must stay empty:
  const bad = parseMessage('pouzijte SPY, tam si muzete koupit jeden spread za 100usd', {
    posted_at: '2026-01-02T10:00:00Z',
  });
  assert.equal(bad.length, 0);
});

test('x text claims extractor is versioned', () => {
  // 2 (2026-12-13): the shared engine's two changes -- a stated certainty is
  // not a direction, and a role keyword governs the current-price marker.
  assert.equal(PARSER_VERSION, 'x-claims-2');
  const empty = extractClaimsFromPost({ text: '', id: '1' }, { lexicon: new Set(['AAPL']) });
  assert.deepEqual(empty, []);
});

test('near header match still works from panel reader exports', () => {
  const columns = columnsFromHeader([
    { left: 10, text: 'Symbo', width: 40 },
    { left: 80, text: 'Last', width: 30 },
    { left: 140, text: 'Chg%', width: 30 },
  ]);
  assert.ok(columns.some((c) => c.field === 'symbol'));
  assert.equal(matchHeaderWord([{ text: 'Symbo' }], 'symbol').text, 'Symbo');
});

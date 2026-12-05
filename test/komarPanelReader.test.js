'use strict';

// The Komar PANEL reader's rules, without the OCR.
//
// The reader itself is scored in `test/manual/komarPanelReader.test.js`
// -- it runs the real OCR over the pinned frames and takes minutes --
// and this file pins the rules the score depends on, so that a change
// to the rules is caught without the OCR.
//
// THE THREE DEFECTS ITERATION 3 FIXED
//
//   (a) THE ICON WAS READ AS THE SYMBOL. The panel draws a coloured
//       icon before every symbol and Tesseract reads some of them as
//       letters ("VPOWLE", the US flag as "C", the "S" logo as "S").
//       The icon is now REMOVED -- painted white in the OCR's own box
//       for it -- rather than cut away, because a cut lands on the
//       icon's antialiased edge and one pixel of pale blue is enough
//       for Tesseract to read a letter out of it.
//   (b) THE DETAIL CARD WAS READ AS ROWS, because the CHART'S PRICE
//       AXIS bridges the gap between the table and the card. Only the
//       panel's own columns are read now.
//   (c) THE THEME GROUP HEADERS WERE NOT RECOGNISED, because the
//       author's theme names (MEDICAL, DRONES, OIL / GAS / COAL) are
//       not an enumerable set. A group header is a row with NO
//       NUMBERS -- and a row whose numbers could not be read is still
//       a position when the lexicon knows its symbol.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  cleanSymbolToken,
  clusterLooksLikeDetailCard,
  clusterLooksLikePanelContinuation,
  clusterRows,
  isAcceptablePanelSymbol,
  panelScaleForFrame,
  symbolsFromCluster,
  columnsFromHeader,
  joinSymbolPieces,
  looksNumeric,
  matchHeaderWord,
  ocrNormalizeSymbol,
  parseNumber,
  resolveSymbolToken,
  symbolFromWords,
} = require('../src/komar/panelReader');

test('a number is a number, and the panel\'s other text is not', () => {
  // The whole-region read is loose: "418.08" comes back as "a18.08",
  // and "1.86%" as "1.86%".
  assert.equal(looksNumeric('216.09'), true);
  assert.equal(looksNumeric('a18.08'), true);
  assert.equal(looksNumeric('-3.77%'), true);
  assert.equal(looksNumeric('25276'), true);
  assert.equal(looksNumeric('0.0195'), true);
  // And the panel's other text is not a number.
  assert.equal(looksNumeric('Symbol'), false);
  assert.equal(looksNumeric('CLOSED'), false);
  assert.equal(looksNumeric('Market'), false);
  assert.equal(looksNumeric('TER'), false);
  // The detail card's own values ARE numbers ("418.23x100"); what
  // keeps them out of the table is their POSITION -- they are not in
  // the panel's columns -- and not this test.
  assert.equal(looksNumeric('418.23x100'), true);
});

test('a number is read without its punctuation', () => {
  assert.equal(parseNumber('216.09'), 216.09);
  assert.equal(parseNumber('-3.77%'), -3.77);
  assert.equal(parseNumber('1.86%'), 1.86);
  assert.equal(parseNumber('none'), null);
});

test('the header says "Symbol", not "Sym", and the columns come from it', () => {
  const columns = columnsFromHeader([
    { left: 54, text: 'Symbol', width: 48 },
    { left: 141, text: 'Last', width: 30 },
    { left: 233, text: 'Chg%', width: 35 },
  ]);
  assert.deepEqual(columns.map((column) => column.field), ['symbol', 'last', 'chg_pct']);
  assert.equal(columns[0].left, 54);
});

test('a near header match recovers dropped letters on 720p', () => {
  // Tesseract drops a letter on short 720p labels ("Symbo", "Chg").
  const columns = columnsFromHeader([
    { left: 54, text: 'Symbo', width: 48 },
    { left: 141, text: 'Last', width: 30 },
    { left: 233, text: 'Chg', width: 35 },
  ]);
  assert.deepEqual(columns.map((column) => column.field), ['symbol', 'last', 'chg']);
  assert.equal(matchHeaderWord([{ text: 'Symbo' }], 'symbol').text, 'Symbo');
  assert.equal(matchHeaderWord([{ text: 'Market' }], 'symbol'), null);
});


test('the rows are clusters, and a row\'s words do not share a top', () => {
  const clusters = clusterRows([
    { bottom: 66, height: 10, left: 72, text: 'DELL', top: 39 },
    { bottom: 66, height: 8, left: 129, text: '216.09', top: 41 },
    { bottom: 92, height: 10, left: 72, text: 'TER', top: 72 },
  ], 25);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].words.length, 2);
  assert.equal(clusters[1].words[0].text, 'TER');
});

test('the symbol is a token of its own, and the icon is not one', () => {
  // The whole-region read gives the icon as a WORD of its own, so the
  // ticker is a separate token. The panel's trailing dot is not part
  // of the ticker.
  assert.equal(symbolFromWords([{ text: 'MU' }, { text: '»' }], null), 'MU');
  assert.equal(symbolFromWords([{ text: '©' }, { text: 'TER»' }], null), 'TER');
  assert.equal(symbolFromWords([{ text: 'DELL' }, { text: '»' }], null), 'DELL');
});

test('the lexicon arbitrates when it knows the ticker', () => {
  const lexicon = new Set(['MU', 'APLD']);
  // The lexicon knows MU, so MU wins over the icon's letter.
  assert.equal(symbolFromWords([{ text: 'O' }, { text: 'MU»' }], lexicon), 'MU');
  // And it knows APLD.
  assert.equal(symbolFromWords([{ text: '@®' }, { text: 'APLD »' }], lexicon), 'APLD');
});

test('a word that is not ticker-shaped is not a symbol', () => {
  assert.equal(symbolFromWords([{ text: 'Market' }, { text: 'closed' }], null), '');
  assert.equal(symbolFromWords([{ text: '4.2160' }], null), '');
});


test('overlapping OCR pieces join into a known ticker', () => {
  const lexicon = new Set(['CRWD', 'NBIS']);
  assert.deepEqual(joinSymbolPieces(['CR', 'WD'], lexicon), ['CRWD']);
  assert.deepEqual(joinSymbolPieces(['NB', 'IS'], lexicon), ['NBIS']);
  // Unknown join stays as pieces.
  assert.deepEqual(joinSymbolPieces(['AB', 'CD'], lexicon), ['AB', 'CD']);
});

test('symbolFromWords prefers a lexicon join over stray pieces', () => {
  const lexicon = new Set(['CRWD']);
  const symbol = symbolFromWords(
    [{ text: 'CR' }, { text: 'WD' }],
    lexicon,
  );
  assert.equal(symbol, 'CRWD');
});

test('resolveSymbolToken cleans OCR junk against the lexicon', () => {
  const lexicon = new Set(['US02', 'TIP', 'DELL', 'IWM', 'VAL', 'IXIC', 'DIA', 'ARKK', 'US01Y', 'MU', 'GME', 'XAUL', 'XAUUS', 'XAGU', 'XAUJ']);
  assert.equal(cleanSymbolToken('ARKK-'), 'ARKK');
  assert.equal(ocrNormalizeSymbol('USO2'), 'US02');
  assert.equal(resolveSymbolToken('USO2', lexicon), 'US02');
  assert.equal(resolveSymbolToken('ITIP', lexicon), 'TIP');
  assert.equal(resolveSymbolToken('ITIPe', lexicon), 'TIP');
  assert.equal(resolveSymbolToken('ITIP e', lexicon), 'TIP');
  assert.equal(resolveSymbolToken('YDELL', lexicon), 'DELL');
  assert.equal(resolveSymbolToken('VALE', lexicon), 'VAL');
  assert.equal(resolveSymbolToken('IXICP', lexicon), 'IXIC');
  assert.equal(resolveSymbolToken('US0D1Y', lexicon), 'US01Y');
  // IWM OCR as wMe must not become GME; map the known damaged form to IWM.
  assert.equal(resolveSymbolToken('wMe', lexicon), 'IWM');
  assert.equal(resolveSymbolToken('WM', lexicon), 'IWM');
  assert.equal(resolveSymbolToken('IWM', lexicon), 'IWM');
  // Gold row XAUUe is XAUL, not the false friend XAUUS.
  assert.equal(resolveSymbolToken('XAUUe', lexicon), 'XAUL');
    assert.equal(resolveSymbolToken('XAUUS', lexicon), 'XAUUS');
  // Weak-panel OCR cleanups (r70/r160/r189/eraB).
  assert.equal(resolveSymbolToken('ONS', new Set(['ON','IONS','SE'])), 'IONS');
  assert.equal(resolveSymbolToken('8TCUS', new Set(['BTCUS','ETHUS'])), 'BTCUS');
  assert.equal(resolveSymbolToken('ATCUS', new Set(['BTCUS','ETHUS'])), 'BTCUS');
  assert.equal(resolveSymbolToken('NG(e', new Set(['NGD','NG'])), 'NGD');
  assert.equal(resolveSymbolToken('yso1e', new Set(['US01','US02'])), 'US01');
  assert.equal(resolveSymbolToken('UTE', new Set(['LITE','UTE'])), 'UTE');
  assert.equal(resolveSymbolToken('UTE', new Set(['LITE'])), 'LITE');
  assert.equal(resolveSymbolToken('IWQ', new Set(['IWO','IWM'])), 'IWO');
  assert.notEqual(resolveSymbolToken('USO', new Set(['USO','UCO','US01'])), 'UCO');
  assert.notEqual(resolveSymbolToken('avese', new Set(['SE','AAPL'])), 'SE');
  assert.equal(resolveSymbolToken('JYVE', new Set(['MU','DELL'])), 'MU');
  assert.equal(resolveSymbolToken('serve', new Set(['SRFM','JOBY'])), 'SRFM');
  assert.equal(resolveSymbolToken('Avaas', new Set(['AMBA','AMSC'])), 'AMBA');
  assert.equal(resolveSymbolToken('AFHRS', new Set(['AEHR','ALAB'])), 'AEHR');
  assert.equal(resolveSymbolToken('XIC', new Set(['IXIC','DIA'])), 'IXIC');
  assert.equal(resolveSymbolToken('oxre', new Set(['OXY','DXY'])), 'OXY');
  assert.notEqual(resolveSymbolToken('ase', new Set(['SE','AAPL'])), 'SE');
  assert.notEqual(resolveSymbolToken('OXR', new Set(['ON','OXY'])), 'ON');
  assert.equal(resolveSymbolToken('CRWLe', new Set(['CRWI','CRWV'])), 'CRWI');
  assert.equal(resolveSymbolToken('ccie', new Set(['CCI','CCJ'])), 'CCJ');
  assert.equal(resolveSymbolToken('CCI', new Set(['CCI','CCJ'])), 'CCI');
  assert.equal(resolveSymbolToken('RHNe', new Set(['RHM'])), 'RHM');
  assert.equal(resolveSymbolToken('ose', new Set(['QS','SE'])), 'QS');
  assert.equal(resolveSymbolToken('wNe', new Set(['IWN','IWM'])), 'IWN');
  assert.equal(resolveSymbolToken('rc', new Set(['FIG'])), 'FIG');


  // Bond OCR junk must not collapse into unrelated short tickers.
  assert.equal(resolveSymbolToken('USOT', new Set(['US01','US02','SOL','UCO','SSO'])), 'US01');
  assert.equal(resolveSymbolToken('USOT', new Set(['US02','SOL','UCO','SSO'])), 'USOT');
  assert.notEqual(resolveSymbolToken('USOT', new Set(['US01','US02','SOL','UCO','SSO'])), 'SOL');
  assert.equal(resolveSymbolToken('USQ2', new Set(['US02','US01','SOL'])), 'US02');
  assert.equal(symbolFromWords([{ text: 'USO2' }], lexicon), 'US02');
  assert.equal(symbolFromWords([{ text: 'YDELL' }], lexicon), 'DELL');
  assert.equal(symbolFromWords([{ text: 'ITIP e' }], lexicon), 'TIP');
});


test('detail-card detection stops the holdings list', () => {
  assert.equal(clusterLooksLikeDetailCard({ words: [{ text: "DAY'S RANGE" }] }), true);
  assert.equal(clusterLooksLikeDetailCard({ words: [{ text: 'Broadcom Inc.' }] }), true);
  assert.equal(clusterLooksLikeDetailCard({ words: [{ text: '83.93 (11.52%) CLOSED' }] }), true);
  assert.equal(clusterLooksLikeDetailCard({ words: [{ text: 'COMMODITIES & BONDS' }] }), false);
  assert.equal(clusterLooksLikePanelContinuation({ words: [{ text: 'COMMODITIES' }, { text: 'BONDS' }] }, null, [], new Set()), true);
});

test('panel symbols respect the lexicon allow-list and multi-ticker bands', () => {
  const lexicon = new Set(['BTCUS', 'ETHUS', 'IWM', 'NB', 'VOLUME']);
  assert.equal(panelScaleForFrame({ height: 720 }), 6);
  assert.equal(panelScaleForFrame({ height: 1080 }), 4);
  assert.deepEqual(symbolsFromCluster([{ text: 'BTCUS' }, { text: 'ETHUS' }], lexicon), ['BTCUS', 'ETHUS']);
  assert.equal(isAcceptablePanelSymbol('VOLUME', new Set(['IWM'])), false);
  assert.equal(isAcceptablePanelSymbol('IWM', lexicon), true);
  assert.equal(isAcceptablePanelSymbol('AR', lexicon), false);
});

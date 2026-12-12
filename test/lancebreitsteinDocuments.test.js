'use strict';

// Phase 2: the Top Opps summaries, the case notes and the prose mentions.
// The excerpts are in the documents' own text-layer layout (a bullet
// glyph on its own line; a '-' bullet; one heading per line).

const assert = require('node:assert/strict');
const test = require('node:test');

const { datesIn, parseCaseNotes, parseTopOpps } = require('../src/lancebreitstein/documentItems');
const { findMentions } = require('../src/lancebreitstein/mentions');
const { buildMentionRows, linkItemsToVideos } = require('../tools/catalogLancebreitstein');

const TOP_OPPS = [
  'July ’24 Top Opps Dissected – Summary \n'
    + 'TSLA (00:55-15:00) \n• \nImportant to take good notes on catalysts (4/5/24 TSLA moved higher on Robotaxi \nevent tweet). \n'
    + '• \n7/11 offers best intraday opp of month. \n'
    + 'QQQ / IWM after 7/11 CPI Release (25:05-33:55) \n• \nCPI release on 7/11 leads to relative strength. \n'
    + 'X 9/4/24 (01:19-03:05) \n• \nPending merger with Japan’s Nippon Steel. \n'
    + 'China 9/30/24 (14:00-14:25) \n• \nCovered in the next video. \n',
];

test('a Top Opps heading yields its tickers, its date and its video time range', () => {
  const { title, items } = parseTopOpps(TOP_OPPS, { month: '202407' });
  assert.equal(title, 'July ’24 Top Opps Dissected – Summary');
  assert.deepEqual(items.map((i) => i.tickers), [['TSLA'], ['QQQ', 'IWM'], ['X'], []]);
  assert.deepEqual(items[3].themes, ['China']);
  assert.equal(items[0].event_date, '');
  assert.equal(items[1].event_date, '20240711');
  assert.equal(items[2].event_date, '20240904');
  assert.deepEqual([items[0].video_start_sec, items[0].video_end_sec], [55, 900]);
  assert.deepEqual([items[1].video_start_sec, items[1].video_end_sec], [1505, 2035]);
});

test('bullets are split on the glyph and their wrapped lines rejoined; their dates take the month\'s year', () => {
  const { items } = parseTopOpps(TOP_OPPS, { month: '202407' });
  assert.equal(items[0].bullet_count, 2);
  assert.equal(items[0].text.split('\n')[0],
    'Important to take good notes on catalysts (4/5/24 TSLA moved higher on Robotaxi event tweet).');
  assert.deepEqual(items[0].dates, ['20240405', '20240711']);
  assert.deepEqual(datesIn('2/30 and 13/1 are not dates; 7/3 is', 2024), ['20240703']);
});

test('case notes: the heading carries the case date, and the title month is not trusted', () => {
  const { title, items } = parseCaseNotes([
    'SUNDAY SESSION APRIL 2019\nTNDM – 11/8/2019\n-News of adverse event on FDA site.\n-Box looked hugely bearish,\nseller steadily drives this down.\n\n'
      + 'I – 11/18/2019\n-Chairman Pai tweets.\n',
  ]);
  assert.equal(title, 'SUNDAY SESSION APRIL 2019');
  assert.deepEqual(items.map((i) => [i.tickers.join('/'), i.event_date, i.bullet_count]),
    [['TNDM', '20191108', 2], ['I', '20191118', 1]]);
  assert.equal(items[0].text.split('\n')[1], 'Box looked hugely bearish, seller steadily drives this down.');
});

const ARBITERS = { market: new Set(['LITE', 'AAPL', 'MAR', 'SI', 'ALL', 'A', 'RM']), subjects: new Set(['TLRY', 'MBOT', 'I', 'ON']) };

test('a prose mention needs an arbiter and must not be stoplisted or a single letter', () => {
  const found = findMentions(
    'LITE, an AAPL supplier, cut guidance. No MBOT or TLRY locate. ALL day the RM was on. '
      + 'I lost in MAR. ON the turn. SI articles. ZAYO broke down. VWAP held. $AAPL again. A trade.',
    ARBITERS
  );
  const byTicker = Object.fromEntries(found.map((m) => [m.ticker, m]));
  assert.deepEqual(Object.keys(byTicker).sort(), ['AAPL', 'LITE', 'MAR', 'MBOT', 'TLRY']);
  assert.equal(byTicker.AAPL.count, 2);
  assert.equal(byTicker.TLRY.confirmed_by, 'trade_subject');
  assert.equal(byTicker.LITE.confirmed_by, 'sec');
  assert.match(byTicker.MBOT.context, /No MBOT or TLRY locate/);
});

test('a trade block does not mention its own subject', () => {
  const rows = buildMentionRows({
    cards: [{ card_date: '20190515', doc_id: 'd1' }],
    sections: [{ doc_id: 'd1', ord: 0, section: 'overview', text: 'I really liked the BYND breakout.' }],
    segments: [{ comment: 'My big loser was TDG.', doc_id: 'd1', ord: 1 }],
    trades: [
      { doc_id: 'd1', ord: 0, text: 'BYND held up while TDG faded.', tickers: 'BYND' },
      { doc_id: 'd1', ord: 1, text: '', tickers: 'TDG' },
    ],
  }, new Set());
  assert.deepEqual(rows.map((r) => [r.origin, r.ticker, r.card_date]), [
    ['section:0:overview', 'BYND', '20190515'],
    ['trade:0', 'TDG', '20190515'],
    ['segment:1', 'TDG', '20190515'],
  ]);
});

test('a Top Opps item links to the shortest canonical dissection of its month that covers it', () => {
  const items = [
    { doc_id: 'july', doc_kind: 'top_opps', month: '202407', video_end_sec: 900, video_id: '' },
    { doc_id: 'july', doc_kind: 'top_opps', month: '202407', video_end_sec: 2405, video_id: '' },
    { doc_id: 'case', doc_kind: 'case_notes', month: '', video_end_sec: null, video_id: '' },
  ];
  linkItemsToVideos(items, [
    { duplicate_of: '', duration_sec: 6804, kind: 'top_opps', session_date: '202407', video_id: 'stream' },
    { duplicate_of: '', duration_sec: 2433, kind: 'top_opps', session_date: '202407', video_id: 'dissection' },
    { duplicate_of: 'dissection', duration_sec: 2421, kind: 'top_opps', session_date: '202407', video_id: 'webm' },
    { duplicate_of: '', duration_sec: 2500, kind: 'top_opps', session_date: '202406', video_id: 'june' },
  ]);
  assert.deepEqual(items.map((i) => i.video_id), ['dissection', 'dissection', '']);
});

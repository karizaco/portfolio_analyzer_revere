'use strict';

// The Lance Breitstein catalog: ids, the filename date grammar, the
// classification, the duplicate grouping, and the whole-table rewrite.
// Every case below is a real file name from the corpus (measured
// 2026-12-12); the corpus itself is not needed.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');

const { lancebDocId, lancebVideoId } = require('../src/lancebreitstein/channel');
const {
  classifyDocument,
  classifyVideo,
  compactDateCandidates,
  findDuplicates,
  parseNameDate,
} = require('../src/lancebreitstein/corpusCatalog');
const { ensureLancebSchema } = require('../src/lancebreitstein/schema');
const { buildVideoRows, writeRows } = require('../tools/catalogLancebreitstein');

test('ids are namespaced by entity and kind, and an unknown kind is refused', () => {
  assert.equal(lancebDocId('report_card', '20180711'), 'lanceb_doc_report_card_20180711');
  assert.equal(lancebVideoId('top_opps', "Feb ‘24 Top Opps"), 'lanceb_vid_top_opps_feb-24-top-opps');
  assert.throws(() => lancebDocId('video', 'x'), /Unknown/);
  assert.throws(() => lancebVideoId('top_opps', '   '), /needs a key/);
});

test('the day-precision grammars: underscore, dash, and the U+29F8 slash', () => {
  assert.deepEqual(
    pick(parseNameDate('Daily Report Card - Evernote - 7_11_2018.pdf')),
    { date: '20180711', grammar: 'underscore', precision: 'day' }
  );
  assert.deepEqual(pick(parseNameDate('DRC - 10_13_20.pdf')), { date: '20201013', grammar: 'underscore', precision: 'day' });
  assert.deepEqual(pick(parseNameDate('12-15-2019.pdf.pdf')), { date: '20191215', grammar: 'dash', precision: 'day' });
  assert.deepEqual(
    pick(parseNameDate('HUBS 7\u29f810\u29f824 M&A Move Dissected.mkv')),
    { date: '20240710', grammar: 'slash', precision: 'day' }
  );
});

test('a month name with any apostrophe or separator is a MONTH, never a day', () => {
  const cases = {
    'April 2024 Top Opps Dissected.mp4': '202404',
    "Feb ‘24 Top Opps Dissected.webm": '202402',
    "AUGUST '24 AMA.mkv": '202408',
    'August-2025-top-opps-dissected.mp4': '202508',
    'november 2023- Top Opps Dissected.mp4': '202311',
    'july24-top-opps.pdf': '202407',
    'Reading the Tape The One Lance Bs Magnum Opus_Jul2026.mp4': '202607',
    'Top Opps Strategies Real-World Application The One Lance Bs Magn(October2026).mp4': '202610',
  };
  for (const [name, date] of Object.entries(cases)) {
    const parsed = parseNameDate(name);
    assert.equal(parsed.date, date, name);
    assert.equal(parsed.precision, 'month', name);
  }
  assert.equal(parseNameDate('Timely Market Prep The One Lance Bs Magnum Opus_october2026_w2.mp4').week, 2);
});

test('a compact code is resolved only when exactly one calendar date fits', () => {
  assert.deepEqual(compactDateCandidates('4524'), ['20240405']);
  assert.deepEqual(compactDateCandidates('111224'), ['20241112']);
  assert.deepEqual(compactDateCandidates('102124'), ['20241021']);
  // 12/1/24 and 1/21/24 are both real (and both Sundays): never guessed.
  const vvos = parseNameDate('VVOS Deep Dive A Trade or Hindsight 12124.mp4');
  assert.equal(vvos.date, '');
  assert.equal(vvos.precision, '');
  assert.deepEqual(vvos.candidates, ['20240121', '20241201']);
  // Three digits carry no year: a month-day candidate only.
  assert.deepEqual(parseNameDate('$CRCL 619 Gameplan Prep.mp4').candidates, ['--0619']);
});

test('a download counter and a lesson number are not dates', () => {
  assert.equal(parseNameDate('New Releases The One Lance Bs Magnum Opus(3).mp4').date, '');
  assert.equal(parseNameDate('Timely Market Prep The One Lance Bs Magnum Opus(15).mp4').date, '');
  assert.equal(parseNameDate('137 Finding a Broker.mp4', { allowCompact: false }).date, '');
});

test('documents and videos are classified by their names and folder', () => {
  assert.equal(classifyDocument('report_cards/Daily Report Card - Evernote - 1_3_2020.pdf'), 'report_card');
  assert.equal(classifyDocument('DRC - 10_13_20.pdf'), 'report_card');
  assert.equal(classifyDocument('2-9-2020.pdf.pdf'), 'case_notes');
  assert.equal(classifyDocument('september24-top-opps.pdf'), 'top_opps');
  assert.equal(classifyDocument('theonelanceb_Easy Money Trades.pdf'), 'handout');
  assert.equal(classifyDocument('Carl Icahn Had Some Hidden Loans - Bloomberg.pdf'), 'third_party');

  assert.deepEqual(classifyVideo('magnum_opus/24 What is Edge.mp4'), { kind: 'course_lesson', lessonNumber: 24 });
  assert.equal(classifyVideo('Top Opps Strategies Real-World Application The One Lance Bs Magn.mkv').kind, 'strategies');
  assert.equal(classifyVideo('JULY ‘24 TOP OPPS.mkv').kind, 'top_opps');
  assert.equal(classifyVideo('$CRCL 619 Gameplan Prep.mp4').kind, 'market_prep');
  assert.equal(classifyVideo('SMCI CHARITY TRADE REVIEW!.mkv').kind, 'stream');
  assert.equal(classifyVideo('magnum_opus/GME No Mans Land Debate 51224.mp4').kind, 'trade_review');
  assert.equal(classifyVideo('Case Study Volume Breaking News.mp4').kind, 'lesson');
  // A numbered name outside magnum_opus is not a course lesson.
  assert.notEqual(classifyVideo('26 99 is Noise.mp4').kind, 'course_lesson');
});

test('copies of one recording are grouped and the best copy is canonical', () => {
  const rows = buildVideoRows([
    video('ACB Breakout Dissected 4524.mp4', 386.43, 1280, 720),
    video('magnum_opus/ACB Breakout Dissected 4524.mp4', 386.43, 1920, 1080),
    video("July ‘24 Top Opps Dissected.webm", 2421.09, 1920, 1080),
    video('July 2024 - Top Opps Dissected.mp4', 2433.34, 1920, 1080),
    // The livestream of the same month is not a copy: 113 minutes.
    video('JULY ‘24 TOP OPPS.mkv', 6804, 2880, 1824),
    // Same length, different month: not a copy.
    video('June 2024 - Top Opps Dissected.mp4', 2433.34, 1920, 1080),
  ]);
  const byPath = Object.fromEntries(rows.map((r) => [r.rel_path, r]));
  assert.equal(byPath['ACB Breakout Dissected 4524.mp4'].duplicate_of, byPath['magnum_opus/ACB Breakout Dissected 4524.mp4'].video_id);
  assert.equal(byPath["July ‘24 Top Opps Dissected.webm"].duplicate_of, byPath['July 2024 - Top Opps Dissected.mp4'].video_id);
  assert.equal(byPath['JULY ‘24 TOP OPPS.mkv'].duplicate_of, '');
  assert.equal(byPath['June 2024 - Top Opps Dissected.mp4'].duplicate_of, '');
  assert.equal(byPath['magnum_opus/ACB Breakout Dissected 4524.mp4'].duplicate_of, '');
});

test('an identical file is told apart from a re-encode by its fingerprint', () => {
  const dups = findDuplicates([
    { duration_sec: 1369.89, fingerprint: 'f1', height: 720, kind: 'strategies', rel_path: 'a.mp4', session_date: '', video_id: 'a', width: 1280 },
    { duration_sec: 1369.89, fingerprint: 'f1', height: 720, kind: 'strategies', rel_path: 'a(October2026).mp4', session_date: '202610', video_id: 'b', width: 1280 },
  ]);
  assert.deepEqual(dups.get('b'), { duplicateOf: 'a', how: 'identical' });
});

test('the writer replaces every table whole, so a second run changes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanceb-'));
  const catalog = path.join(dir, 'state.sqlite');
  new DatabaseSync(catalog).close();
  const db = new DatabaseSync(catalog);
  try {
    ensureLancebSchema(db);
    const rows = {
      cards: [{ card_date: '20180711', doc_id: 'd1', parser_version: 'v', pnl_usd: -175000 }],
      documents: [{ doc_id: 'd1', kind: 'report_card', rel_path: 'x.pdf' }],
      sections: [{ doc_id: 'd1', ord: 0, section: 'goal', text: 'Take all four breaks.' }],
      segments: [],
      trades: [{ card_date: '20180711', doc_id: 'd1', ord: 0, pnl_usd: -175000, subject: 'FPI', tickers: 'FPI' }],
      videos: [{ kind: 'lesson', rel_path: 'v.mp4', video_id: 'v1' }],
    };
    writeRows(db, rows);
    writeRows(db, rows);
    for (const [table, n] of [['lanceb_documents', 1], ['lanceb_report_cards', 1], ['lanceb_card_trades', 1], ['lanceb_videos', 1]]) {
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM derived.${table}`).get().n, n, table);
    }
    writeRows(db, { ...rows, trades: [] });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM derived.lanceb_card_trades').get().n, 0);
  } finally {
    db.close();
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

test('a catalog rerun keeps the evidence tables and marks evidence from a changed file stale', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanceb-'));
  const catalog = path.join(dir, 'state.sqlite');
  new DatabaseSync(catalog).close();
  const db = new DatabaseSync(catalog);
  try {
    ensureLancebSchema(db);
    const base = { cards: [], documents: [], sections: [], segments: [], trades: [] };
    const videos = (fp) => [
      { fingerprint: fp, kind: 'market_prep', rel_path: 'a.mp4', video_id: 'a' },
      { fingerprint: 'g1', kind: 'market_prep', rel_path: 'b.mp4', video_id: 'b' },
    ];
    writeRows(db, { ...base, videos: videos('f1') });
    const insert = db.prepare(`INSERT INTO derived.lanceb_video_dates
      (video_id, fingerprint, disposition, reader_version) VALUES (?, ?, 'verified', 'v')`);
    insert.run('a', 'f1');
    insert.run('b', 'g1');
    db.prepare(`INSERT INTO derived.lanceb_frame_dates
      (frame_id, video_id, fingerprint, frame_sec, region, reader_version)
      VALUES ('a@60#top_bar', 'a', 'f1', 60, 'top_bar', 'v')`).run();
    const status = () => Object.fromEntries(db.prepare(
      `SELECT video_id, status FROM derived.lanceb_video_dates
       UNION ALL SELECT frame_id, status FROM derived.lanceb_frame_dates ORDER BY 1`
    ).all().map((r) => [r.video_id, r.status]));

    assert.equal(writeRows(db, { ...base, videos: videos('f1') }).staleChanged, 0);
    assert.deepEqual(status(), { a: 'current', 'a@60#top_bar': 'current', b: 'current' });

    // an unprobed run proves nothing; a removed video and a changed file do
    writeRows(db, { ...base, videos: [{ ...videos('')[0] }] });
    assert.deepEqual(status(), { a: 'current', 'a@60#top_bar': 'current', b: 'stale' });
    assert.equal(writeRows(db, { ...base, videos: videos('f2') }).staleChanged, 3);
    assert.deepEqual(status(), { a: 'stale', 'a@60#top_bar': 'stale', b: 'current' });

    // the original file restored makes the same evidence current again
    writeRows(db, { ...base, videos: videos('f1') });
    assert.deepEqual(status(), { a: 'current', 'a@60#top_bar': 'current', b: 'current' });
  } finally {
    db.close();
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

function pick(parsed) {
  return { date: parsed.date, grammar: parsed.grammar, precision: parsed.precision };
}

function video(relPath, duration, width, height) {
  return {
    bytes: 1,
    name: path.posix.basename(relPath),
    probe: { duration, hasAudio: true, height, videoCodec: 'h264', width },
    rel_path: relPath,
  };
}

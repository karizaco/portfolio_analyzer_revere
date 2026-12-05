'use strict';

// The Komar PANEL extract writer: fixture jobs + replace semantics.
//
// OCR itself is scored elsewhere (measureKomarPanel / manual panel tests).
// This file pins the production-trust wiring: load the measurement set,
// write komar_panel_positions with delete-then-insert, and clear a frame
// that re-reads empty.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');

const { ensureDerivedSchema } = require('../src/db/derivedStore');
const { ensureKomarSchema } = require('../src/komar/schema');
const {
  PARSER_VERSION,
  loadFixtureJobs,
  storedFramePath,
  writeRows,
} = require('../tools/extractKomarPanel');
const { buildKomarReportHtml } = require('../src/report/komarReport');

function isolatedDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'komar-panel-extract-'));
  const derivedPath = path.join(dir, 'derived.sqlite');
  const db = new DatabaseSync(path.join(dir, 'state.sqlite'));
  ensureDerivedSchema(derivedPath);
  db.prepare('ATTACH DATABASE ? AS derived').run(derivedPath);
  ensureKomarSchema(db, { derivedPath });
  return {
    db,
    derivedPath,
    cleanup() {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function sampleRows(framePath, tickers) {
  return tickers.map((ticker, index) => ({
    video_id: '',
    session_date: '20260509',
    frame_path: framePath,
    frame_ts: 100,
    era: 'C',
    mode: 'portfolio',
    row_index: index,
    group_name: index === 0 ? 'CLOSED' : '',
    ticker,
    last: 10 + index,
    chg: null,
    chg_pct: 1.5,
    occluded: 0,
    parser_version: PARSER_VERSION,
  }));
}

test('fixture jobs load the twelve measurement-set frames with modes', () => {
  const jobs = loadFixtureJobs();
  assert.equal(jobs.length, 12);
  assert.ok(jobs.every((job) => fs.existsSync(job.framePath)));
  assert.ok(jobs.some((job) => job.mode === 'watchlist'));
  assert.ok(jobs.some((job) => job.mode === 'portfolio'));
  assert.equal(loadFixtureJobs({ limit: 3 }).length, 3);
  const first = jobs[0];
  assert.equal(first.sessionDate, '20221119');
  assert.equal(typeof first.ts, 'number');
});

test('stored frame paths are repo-relative with forward slashes', () => {
  const jobs = loadFixtureJobs({ limit: 1 });
  const stored = storedFramePath(jobs[0].framePath);
  assert.match(stored, /^test\/fixtures\/komar_panel\/sessions\//);
  assert.ok(!stored.includes('\\'));
});

test('writeRows replaces a frame, including with an empty reading', () => {
  const ctx = isolatedDb();
  try {
    const framePath = 'test/fixtures/komar_panel/sessions/20260509_r226.png';
    writeRows(ctx.db, sampleRows(framePath, ['NVDA', 'TSLA', 'META']), {
      videoId: '',
      framePath,
    });
    const count = () => ctx.db.prepare('SELECT COUNT(*) AS n FROM komar_panel_positions').get().n;
    assert.equal(count(), 3);

    writeRows(ctx.db, sampleRows(framePath, ['NVDA']), { videoId: '', framePath });
    assert.equal(count(), 1);
    assert.equal(
      ctx.db.prepare('SELECT ticker FROM komar_panel_positions').get().ticker,
      'NVDA',
    );

    writeRows(ctx.db, [], { videoId: '', framePath });
    assert.equal(count(), 0, 'empty re-read must clear prior rows');

    writeRows(ctx.db, sampleRows(framePath, ['AAPL']), { videoId: '', framePath });
    const row = ctx.db.prepare('SELECT * FROM komar_panel_positions').get();
    assert.equal(row.parser_version, PARSER_VERSION);
    assert.equal(row.session_date, '20260509');
    assert.equal(row.mode, 'portfolio');
  } finally {
    ctx.cleanup();
  }
});

test('the report surfaces panel positions when present', () => {
  const empty = buildKomarReportHtml({});
  assert.match(empty, /Panel positions not loaded yet|not loaded yet|No on-screen panel/i);
  assert.match(empty, /id="positions"/);

  const html = buildKomarReportHtml({
    panel_positions_total: 2,
    panel_tickers: 2,
    panel_positions: [
      {
        session_date: '20260509',
        mode: 'portfolio',
        group_name: 'CLOSED',
        ticker: 'XYZ',
        last: 12.5,
        chg_pct: -1.2,
        occluded: 0,
      },
      {
        session_date: '20260509',
        mode: 'portfolio',
        group_name: '',
        ticker: 'ABC',
        last: 9,
        chg_pct: 2,
        occluded: 1,
      },
    ],
  });
  assert.match(html, /production-trusted panel reader/);
  assert.match(html, />XYZ</);
  assert.match(html, />ABC</);
  assert.match(html, /Panel position rows/);
});

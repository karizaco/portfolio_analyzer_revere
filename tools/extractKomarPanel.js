'use strict';

/**
 * Extract Komar on-screen panel positions into komar_panel_positions.
 *
 * The panel reader is production-trusted on the pinned measurement set
 * (eras 52/52 in-order, sessions 179/182 in-order / 182/182 found as of
 * 2026-12-02). This tool is the writer that feeds the dashboard funnel
 * and Positions tab.
 *
 * Sources:
 *   1. pinned measurement fixtures under test/fixtures/komar_panel/sessions/
 *   2. optional extra frame paths via --frame
 *
 * It does NOT sample live videos -- that is tools/extractKomarPanels.js.
 * Fixture extract is the path that proves DB + report wiring.
 *
 * A frame's rows always REPLACE whatever was stored for that
 * (video_id, frame_path). A reading that goes to zero clears the old
 * rows (same rule as extractKomarWatchlist / extractRunner).
 *
 * Usage:
 *   node tools/extractKomarPanel.js --fixtures
 *   node tools/extractKomarPanel.js --fixtures --dry-run
 *   node tools/extractKomarPanel.js --frame path.png --session-date YYYYMMDD [--video-id V] [--mode watchlist|portfolio]
 *   node tools/extractKomarPanel.js --fixtures --json
 *   node tools/extractKomarPanel.js --fixtures --limit 2
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { attachDerived } = require('../src/db/derivedStore');
const { ensureKomarSchema } = require('../src/komar/schema');
const { loadKomarLexicon } = require('../src/komar/lexicon');
const { readKomarPanel } = require('../src/komar/panelReader');
const { closeWorker } = require('../src/table/tableReader');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'komar_panel');
const PARSER_VERSION = 'komar-panel-1';

function readFlag(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return null;
  const next = args[index + 1];
  if (!next || next.startsWith('--')) return '';
  return next;
}

function openDb(options = {}) {
  const dbPath = options.dbPath || DB_PATH;
  const db = new DatabaseSync(dbPath);
  attachDerived(db, { derivedPath: options.derivedPath });
  ensureKomarSchema(db, { derivedPath: options.derivedPath });
  return db;
}

/**
 * Jobs from the pinned measurement set.
 *
 * sessions/manifest.json names the PNG and timestamp; sessions.json
 * carries mode and the expected rows (used only as metadata here).
 *
 * @param {{limit?: number}} [opts]
 * @returns {object[]}
 */
function loadFixtureJobs(opts = {}) {
  const manifestPath = path.join(FIXTURES, 'sessions', 'manifest.json');
  const sessionsPath = path.join(FIXTURES, 'sessions.json');
  if (!fs.existsSync(manifestPath)) return [];
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const sessions = fs.existsSync(sessionsPath)
    ? JSON.parse(fs.readFileSync(sessionsPath, 'utf8'))
    : { frames: {} };
  const framesMeta = sessions.frames && typeof sessions.frames === 'object' && !Array.isArray(sessions.frames)
    ? sessions.frames
    : {};

  const frames = Array.isArray(manifest.frames) ? manifest.frames : [];
  const jobs = [];
  for (const frame of frames) {
    const key = frame.session_date + '_r' + frame.report_number;
    const meta = framesMeta[key] || {};
    const framePath = path.join(FIXTURES, 'sessions', frame.file);
    if (!fs.existsSync(framePath)) continue;
    jobs.push({
      framePath,
      sessionDate: frame.session_date || meta.session_date || '',
      videoId: frame.video_id || meta.video_id || '',
      mode: meta.mode || frame.mode || '',
      ts: frame.at_sec != null ? Number(frame.at_sec) : null,
      reportNumber: frame.report_number != null ? Number(frame.report_number) : null,
      source: 'fixture',
    });
  }
  if (opts.limit > 0) return jobs.slice(0, opts.limit);
  return jobs;
}

/**
 * Resolve a catalog video_id from report number when the job left it blank.
 *
 * @param {object|null} db
 * @param {number|null} reportNumber
 * @returns {string}
 */
function lookupVideoId(db, reportNumber) {
  if (!db || reportNumber == null || !Number.isFinite(Number(reportNumber))) return '';
  try {
    const row = db.prepare(
      'SELECT video_id FROM komar_videos WHERE report_number = ? ORDER BY video_id LIMIT 1',
    ).get(Number(reportNumber));
    return row && row.video_id ? String(row.video_id) : '';
  } catch {
    return '';
  }
}

/**
 * Relative frame path stored in the DB (portable, forward slashes).
 *
 * @param {string} framePath
 * @returns {string}
 */
function storedFramePath(framePath) {
  const abs = path.resolve(framePath);
  const rel = path.relative(ROOT, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return abs.replace(/\\/g, '/');
  }
  return rel.replace(/\\/g, '/');
}

/**
 * Read one frame and map rows for the panel positions table.
 *
 * @param {object} job
 * @param {object} lexicon
 * @param {object|null} [db]
 * @returns {Promise<{reading: object, rows: object[], videoId: string, framePath: string}>}
 */
async function readOne(job, lexicon, db = null) {
  const videoId = job.videoId || lookupVideoId(db, job.reportNumber) || '';
  const reading = await readKomarPanel(job.framePath, {
    lexicon,
    mode: job.mode || '',
    dateKey: job.sessionDate || undefined,
  });
  const framePath = storedFramePath(job.framePath);
  const rows = (reading.rows || []).map((row, index) => ({
    video_id: videoId,
    session_date: job.sessionDate || '',
    frame_path: framePath,
    frame_ts: job.ts,
    era: reading.era || '',
    mode: reading.mode || job.mode || '',
    row_index: index,
    group_name: row.group || '',
    ticker: row.symbol || '',
    last: row.last == null ? null : row.last,
    chg: row.chg == null ? null : row.chg,
    chg_pct: row.chg_pct == null ? null : row.chg_pct,
    occluded: row.occluded ? 1 : 0,
    parser_version: PARSER_VERSION,
  })).filter((row) => row.ticker);
  return { reading, rows, videoId, framePath };
}

/**
 * Replace every stored row for this frame, then insert the new batch.
 *
 * Delete-then-insert even when the batch is empty: a corrected empty
 * reading must not leave phantom tickers behind.
 *
 * @param {object} db
 * @param {object[]} rows
 * @param {{videoId?: string, framePath: string, dryRun?: boolean}} key
 * @returns {number} rows written
 */
function writeRows(db, rows, key) {
  if (key.dryRun) return rows.length;
  if (!key.framePath) throw new Error('writeRows requires framePath');
  const videoId = key.videoId || '';
  const insert = db.prepare(`
    INSERT INTO komar_panel_positions (
      video_id, session_date, frame_path, frame_ts, era, mode,
      row_index, group_name, ticker, last, chg, chg_pct, occluded, parser_version
    ) VALUES (
      @video_id, @session_date, @frame_path, @frame_ts, @era, @mode,
      @row_index, @group_name, @ticker, @last, @chg, @chg_pct, @occluded, @parser_version
    )
  `);
  db.exec('BEGIN');
  try {
    db.prepare(
      'DELETE FROM komar_panel_positions WHERE video_id = ? AND frame_path = ?',
    ).run(videoId, key.framePath);
    for (const row of rows) {
      insert.run({
        ...row,
        video_id: row.video_id || videoId,
        frame_path: row.frame_path || key.framePath,
      });
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return rows.length;
}

/** @deprecated use writeRows -- kept for callers that still pass a flat batch */
function upsertRows(db, rows, dryRun) {
  if (dryRun) return rows.length;
  if (!rows.length) return 0;
  const byFrame = new Map();
  for (const row of rows) {
    const mapKey = (row.video_id || '') + '\\0' + (row.frame_path || '');
    if (!byFrame.has(mapKey)) byFrame.set(mapKey, []);
    byFrame.get(mapKey).push(row);
  }
  let n = 0;
  for (const batch of byFrame.values()) {
    n += writeRows(db, batch, {
      dryRun: false,
      framePath: batch[0].frame_path,
      videoId: batch[0].video_id || '',
    });
  }
  return n;
}

async function main() {
  const argv = process.argv.slice(2);
  const options = {
    dryRun: argv.includes('--dry-run'),
    fixtures: argv.includes('--fixtures'),
    json: argv.includes('--json'),
    frame: readFlag(argv, '--frame') || '',
    sessionDate: readFlag(argv, '--session-date') || '',
    videoId: readFlag(argv, '--video-id') || '',
    mode: readFlag(argv, '--mode') || '',
    limit: Number(readFlag(argv, '--limit')) || 0,
    ts: readFlag(argv, '--ts'),
  };

  const jobs = [];
  if (options.fixtures) jobs.push(...loadFixtureJobs({ limit: options.limit }));
  if (options.frame) {
    jobs.push({
      framePath: path.resolve(options.frame),
      sessionDate: options.sessionDate,
      videoId: options.videoId,
      mode: options.mode,
      ts: options.ts != null && options.ts !== '' ? Number(options.ts) : null,
      reportNumber: null,
      source: 'frame',
    });
  }
  if (!jobs.length) {
    console.error('Usage: node tools/extractKomarPanel.js --fixtures | --frame path.png [--session-date YYYYMMDD]');
    process.exit(1);
  }

  const lexicon = loadKomarLexicon();
  const db = options.dryRun ? null : openDb();
  const allRows = [];
  const summaries = [];

  try {
    for (const job of jobs) {
      const { reading, rows, videoId, framePath } = await readOne(job, lexicon, db);
      allRows.push(...rows);
      if (db) {
        writeRows(db, rows, { videoId, framePath, dryRun: false });
      }
      summaries.push({
        frame: path.basename(job.framePath),
        frame_path: framePath,
        session_date: job.sessionDate,
        mode: reading.mode || job.mode || '',
        era: reading.era || '',
        symbols: rows.map((r) => r.ticker),
        notes: reading.notes || [],
        row_count: rows.length,
      });
      if (!options.json) {
        console.log(
          path.basename(job.framePath) + ': ' + rows.length + ' row(s) [' + rows.map((r) => r.ticker).join(', ') + ']',
        );
      }
    }
  } finally {
    await closeWorker().catch(() => {});
    if (db) db.close();
  }

  if (options.json) {
    console.log(JSON.stringify({
      parser_version: PARSER_VERSION,
      production_trusted: true,
      summaries,
      rows: allRows,
      total: allRows.length,
    }, null, 2));
  } else {
    console.log(
      'Wrote ' + allRows.length + ' panel position row(s) across ' + summaries.length + ' frame(s)'
      + (options.dryRun ? ' (dry-run)' : '') + '.',
    );
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = {
  PARSER_VERSION,
  loadFixtureJobs,
  lookupVideoId,
  readOne,
  storedFramePath,
  upsertRows,
  writeRows,
  openDb,
};

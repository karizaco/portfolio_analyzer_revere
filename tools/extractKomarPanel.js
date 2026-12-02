'use strict';

/**
 * Extract Komar on-screen panel positions into komar_panel_positions.
 *
 * The reader is measured but was unwired (docs/TODO.md). This tool writes
 * rows from:
 *   1. pinned measurement fixtures under test/fixtures/komar_panel/sessions/
 *   2. optional extra frame paths via --frame
 *
 * It does NOT sample live videos yet -- frame sampling is a separate stage
 * (tools/extractKomarPanels.js). Wiring the DB + report is the first step so
 * a measured multi-session set can feed the dashboard Positions tab.
 *
 * Usage:
 *   node tools/extractKomarPanel.js --fixtures
 *   node tools/extractKomarPanel.js --fixtures --dry-run
 *   node tools/extractKomarPanel.js --frame path.png --session-date 20260509 --video-id V
 *   node tools/extractKomarPanel.js --fixtures --json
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

function openDb() {
  const db = new DatabaseSync(DB_PATH);
  attachDerived(db);
  ensureKomarSchema(db);
  return db;
}

function loadFixtureJobs() {
  const sessionsPath = path.join(FIXTURES, 'sessions.json');
  if (!fs.existsSync(sessionsPath)) return [];
  const sessions = JSON.parse(fs.readFileSync(sessionsPath, 'utf8'));
  const list = Array.isArray(sessions) ? sessions : (sessions.sessions || []);
  return list.map((entry) => {
    const file = entry.file || entry.frame || entry.path || '';
    const framePath = path.isAbsolute(file)
      ? file
      : path.join(FIXTURES, 'sessions', path.basename(file));
    return {
      framePath,
      sessionDate: entry.session_date || entry.date || '',
      videoId: entry.video_id || entry.videoId || '',
      mode: entry.mode || '',
      ts: entry.ts != null ? Number(entry.ts) : null,
    };
  }).filter((job) => job.framePath && fs.existsSync(job.framePath));
}

async function readOne(job, lexicon) {
  const reading = await readKomarPanel(job.framePath, {
    lexicon,
    mode: job.mode || '',
    dateKey: job.sessionDate || undefined,
  });
  const rows = (reading.rows || []).map((row, index) => ({
    video_id: job.videoId || '',
    session_date: job.sessionDate || '',
    frame_path: path.relative(ROOT, job.framePath).replace(/\\/g, '/'),
    frame_ts: job.ts,
    era: reading.era || '',
    mode: reading.mode || job.mode || '',
    row_index: index,
    group_name: row.group || '',
    ticker: row.symbol || '',
    last: row.last,
    chg: row.chg,
    chg_pct: row.chg_pct,
    occluded: row.occluded ? 1 : 0,
    parser_version: PARSER_VERSION,
  })).filter((row) => row.ticker);
  return { reading, rows };
}

function upsertRows(db, rows, dryRun) {
  if (dryRun || !rows.length) return rows.length;
  const stmt = db.prepare(`
    INSERT INTO komar_panel_positions (
      video_id, session_date, frame_path, frame_ts, era, mode,
      row_index, group_name, ticker, last, chg, chg_pct, occluded, parser_version
    ) VALUES (
      @video_id, @session_date, @frame_path, @frame_ts, @era, @mode,
      @row_index, @group_name, @ticker, @last, @chg, @chg_pct, @occluded, @parser_version
    )
    ON CONFLICT(video_id, frame_path, row_index, ticker) DO UPDATE SET
      session_date = excluded.session_date,
      frame_ts = excluded.frame_ts,
      era = excluded.era,
      mode = excluded.mode,
      group_name = excluded.group_name,
      last = excluded.last,
      chg = excluded.chg,
      chg_pct = excluded.chg_pct,
      occluded = excluded.occluded,
      parser_version = excluded.parser_version
  `);
  const tx = db.transaction((batch) => {
    for (const row of batch) stmt.run(row);
  });
  tx(rows);
  return rows.length;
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
  };

  const jobs = [];
  if (options.fixtures) jobs.push(...loadFixtureJobs());
  if (options.frame) {
    jobs.push({
      framePath: path.resolve(options.frame),
      sessionDate: options.sessionDate,
      videoId: options.videoId,
      mode: options.mode,
      ts: null,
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
      const { reading, rows } = await readOne(job, lexicon);
      allRows.push(...rows);
      if (db) upsertRows(db, rows, false);
      summaries.push({
        frame: path.basename(job.framePath),
        session_date: job.sessionDate,
        symbols: rows.map((r) => r.ticker),
        notes: reading.notes || [],
      });
      if (!options.json) {
        console.log(`${path.basename(job.framePath)}: ${rows.length} row(s) [${rows.map((r) => r.ticker).join(', ')}]`);
      }
    }
  } finally {
    await closeWorker().catch(() => {});
    if (db) db.close();
  }

  if (options.json) {
    console.log(JSON.stringify({ parser_version: PARSER_VERSION, summaries, rows: allRows }, null, 2));
  } else {
    console.log(`Wrote ${allRows.length} panel position row(s)${options.dryRun ? ' (dry-run)' : ''}.`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { PARSER_VERSION, loadFixtureJobs, readOne, upsertRows };

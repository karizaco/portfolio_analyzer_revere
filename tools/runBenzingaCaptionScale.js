'use strict';

/**
 * Bounded Benzinga caption-scale worklist + optional probe.
 *
 * Builds the next N unknown-caption priority videos and can probe them
 * with the existing probeCaptionCoverage path. Prefer small --limit
 * batches; YouTube rate-limits unbounded catalog/fetch.
 *
 *   node tools/runBenzingaCaptionScale.js --limit 25
 *   node tools/runBenzingaCaptionScale.js --limit 10 --probe
 *   node tools/runBenzingaCaptionScale.js --report-only
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const PRIORITY = path.join(ROOT, 'data', 'catalog_flat', 'benzinga_caption_priority.tsv');
const WORKLIST = path.join(ROOT, 'data', 'catalog_flat', 'benzinga_caption_scale_worklist.tsv');
const IDS = path.join(ROOT, 'data', 'catalog_flat', 'benzinga_caption_scale_ids.txt');
const STATE_DB = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');

const argv = process.argv.slice(2);
function flag(name, fallback = null) {
  const i = argv.indexOf(name);
  if (i === -1) return fallback;
  const next = argv[i + 1];
  if (!next || next.startsWith('--')) return true;
  return next;
}

const limit = Math.max(1, Number(flag('--limit', '25')) || 25);
const probe = argv.includes('--probe');
const reportOnly = argv.includes('--report-only');
const shows = String(flag('--shows', 'premarket_playbook,the_drift,options') || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function loadCaptionKnown() {
  const known = new Set();
  if (!fs.existsSync(STATE_DB)) return known;
  const db = new DatabaseSync(STATE_DB, { readOnly: true });
  const has = Boolean(db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='video_caption_availability'",
  ).get());
  if (has) {
    for (const row of db.prepare(
      "SELECT video_id FROM video_caption_availability WHERE status IN ('available','unavailable','refused')",
    ).all()) {
      known.add(row.video_id);
    }
  }
  // Already transcribed counts as covered for scale priorities.
  for (const row of db.prepare(`
    SELECT video_id FROM videos
    WHERE channel='benzinga'
      AND (COALESCE(transcript_segment_count,0) > 0 OR video_id IN (
        SELECT video_id FROM video_transcripts
      ))
  `).all()) {
    known.add(row.video_id);
  }
  db.close();
  return known;
}

function loadPriorityRows() {
  if (!fs.existsSync(PRIORITY)) {
    // Rebuild priority list offline first.
    spawnSync(process.execPath, [path.join(ROOT, 'tools', 'buildBenzingaCaptionList.js')], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  }
  if (!fs.existsSync(PRIORITY)) {
    throw new Error('missing ' + PRIORITY);
  }
  const lines = fs.readFileSync(PRIORITY, 'utf8').split(/\r?\n/).filter(Boolean);
  const rows = [];
  for (const line of lines) {
    if (/^video_id\b/i.test(line)) continue;
    const parts = line.split('\t');
    const video_id = parts[0];
    const upload_date = parts[1] || '';
    const show = parts[2] || '';
    const title = parts.slice(3).join('\t');
    if (!video_id) continue;
    rows.push({ video_id, upload_date, show, title });
  }
  return rows;
}

function main() {
  if (reportOnly) {
    spawnSync(process.execPath, [path.join(ROOT, 'tools', 'reportBenzingaCoverage.js')], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    return;
  }

  const known = loadCaptionKnown();
  const priority = loadPriorityRows();
  const filtered = priority.filter((row) => {
    if (known.has(row.video_id)) return false;
    if (shows.length && !shows.includes(row.show)) return false;
    return true;
  }).slice(0, limit);

  fs.mkdirSync(path.dirname(WORKLIST), { recursive: true });
  const body = ['video_id\tupload_date\tshow\ttitle']
    .concat(filtered.map((r) => [r.video_id, r.upload_date, r.show, r.title].join('\t')))
    .join('\n') + '\n';
  fs.writeFileSync(WORKLIST, body, 'utf8');
  fs.writeFileSync(IDS, filtered.map((r) => r.video_id).join('\n') + (filtered.length ? '\n' : ''), 'utf8');

  const summary = {
    priority_rows: priority.length,
    already_known_or_transcribed: known.size,
    show_filter: shows,
    selected: filtered.length,
    worklist: path.relative(ROOT, WORKLIST).replace(/\\/g, '/'),
    ids: path.relative(ROOT, IDS).replace(/\\/g, '/'),
    probe,
  };
  console.log(JSON.stringify(summary, null, 2));

  if (probe && filtered.length) {
    const child = spawnSync(process.execPath, [
      path.join(ROOT, 'tools', 'probeCaptionCoverage.js'),
      '--ids-file', IDS,
      '--limit', String(filtered.length),
    ], { cwd: ROOT, stdio: 'inherit' });
    process.exitCode = child.status || 0;
  }
}

main();

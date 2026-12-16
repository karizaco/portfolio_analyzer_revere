'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const sharp = require('sharp');
const { createWorker } = require('tesseract.js');

const { DERIVED_DB_PATH } = require('../src/db/derivedStore');
const { lancebSourceDir } = require('../src/lancebreitstein/channel');
const {
  READER_VERSION,
  readRegion,
  resolveVideoDate,
} = require('../src/lancebreitstein/screenDate');
const { resolveFfmpegBin } = require('../src/video/ffmpegBin');

const SECONDARY_FRAME_FRACTIONS = [0.4, 0.75];
const RETRY_DISPOSITIONS = new Set(['ambiguous', 'error', 'no_date_observed', 'partial']);
const EVERGREEN_KINDS = new Set(['lesson', 'course_lesson']);

function isEvergreenKind(kind) {
  return EVERGREEN_KINDS.has(kind);
}

function filenameHint(video) {
  return video.session_date
    ? { date: video.session_date, precision: video.session_date_precision }
    : null;
}

/**
 * Resolve the frames read so far. The sampling loop must omit `evergreen`:
 * that disposition is not retried, so applying it after the first empty
 * frame would skip the 40% and 75% samples. The final call applies it only
 * for a lesson kind, and a date found on any sampled frame still wins.
 *
 * @param {object} video
 * @param {Array<{frame_id: string, candidates: object[]}>} frames
 * @param {{evergreen?: boolean}} [options]
 * @returns {object}
 */
function resolveSampledDate(video, frames, { evergreen = false } = {}) {
  return resolveVideoDate({
    evergreen: evergreen && isEvergreenKind(video.kind),
    filename: filenameHint(video),
    frames,
  });
}
const DATE_COLUMNS = [
  'video_id',
  'fingerprint',
  'disposition',
  'recording_date',
  'recording_precision',
  'replay_date',
  'year_source',
  'evidence_json',
  'conflicts_json',
  'manual_reason',
  'error',
  'reader_version',
  'status',
];

function parseArgs(argv) {
  const options = {
    dryRun: false,
    kinds: [],
    limit: null,
    noWrite: false,
    onlyIds: [],
    refresh: false,
    replayIds: [],
    review: false,
    sourceDir: lancebSourceDir(),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--no-write') options.noWrite = true;
    else if (arg === '--refresh') options.refresh = true;
    else if (arg === '--review') options.review = true;
    else if (['--only-ids', '--kind', '--limit', '--source-dir', '--replay-ids'].includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value`);
      if (arg === '--only-ids') options.onlyIds = value.split(',').map((v) => v.trim()).filter(Boolean);
      if (arg === '--kind') options.kinds = value.split(',').map((v) => v.trim()).filter(Boolean);
      if (arg === '--limit') {
        options.limit = Number(value);
        if (!Number.isInteger(options.limit) || options.limit < 1) throw new Error('--limit must be a positive integer');
      }
      if (arg === '--source-dir') options.sourceDir = value;
      if (arg === '--replay-ids') options.replayIds = value.split(',').map((v) => v.trim()).filter(Boolean);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function selectVideos(videos, options, existing = new Map()) {
  let selected = videos;
  if (options.onlyIds.length) {
    const ids = new Set(options.onlyIds);
    const found = new Set(videos.filter((v) => ids.has(v.video_id)).map((v) => v.video_id));
    const missing = options.onlyIds.filter((id) => !found.has(id));
    if (missing.length) throw new Error(`Unknown video id(s): ${missing.join(', ')}`);
    selected = selected.filter((v) => ids.has(v.video_id));
  }
  if (options.kinds.length) {
    const kinds = new Set(options.kinds);
    selected = selected.filter((v) => kinds.has(v.kind));
  }
  if (!options.refresh) {
    selected = selected.filter((v) => {
      const prior = existing.get(v.video_id);
      return !prior || prior.fingerprint !== v.fingerprint || prior.status === 'stale';
    });
  }
  return options.limit == null ? selected : selected.slice(0, options.limit);
}

function frameTimes(duration) {
  const length = Number(duration);
  if (!Number.isFinite(length) || length <= 0) return [];
  const primary = length < 60 ? Math.max(0.1, length * 0.25) : 60;
  return [...new Set([primary, ...SECONDARY_FRAME_FRACTIONS.map((fraction) => length * fraction)
    .filter((time) => time > 0 && time < length - 0.25)
    .map((time) => Math.round(time * 1000) / 1000)])];
}

function findContentRect(raw, info) {
  const { width, height, channels } = info;
  const isActive = (index) => {
    const offset = index * channels;
    return Math.max(raw[offset], raw[offset + 1], raw[offset + 2]) > 24;
  };
  const rowActive = (y) => {
    let active = 0;
    let sampled = 0;
    for (let x = 0; x < width; x += 4) {
      sampled += 1;
      if (isActive(y * width + x)) active += 1;
    }
    return active / sampled >= 0.005;
  };
  const colActive = (x) => {
    let active = 0;
    let sampled = 0;
    for (let y = 0; y < height; y += 4) {
      sampled += 1;
      if (isActive(y * width + x)) active += 1;
    }
    return active / sampled >= 0.01;
  };
  let top = 0;
  let bottom = height - 1;
  let left = 0;
  let right = width - 1;
  while (top < bottom && !rowActive(top)) top += 1;
  while (bottom > top && !rowActive(bottom)) bottom -= 1;
  while (left < right && !colActive(left)) left += 1;
  while (right > left && !colActive(right)) right -= 1;
  if ((right - left + 1) * (bottom - top + 1) < width * height * 0.2) {
    return { height, left: 0, top: 0, width, bottom: height - 1, right: width - 1 };
  }
  return { left, top, width: right - left + 1, height: bottom - top + 1, right, bottom };
}

function normalizedCrop(rect, spec, frame) {
  const originLeft = spec.fromFrame ? 0 : rect.left;
  const originTop = spec.fromFrame ? 0 : rect.top;
  const spanWidth = spec.fromFrame ? frame.width : rect.width;
  const spanHeight = spec.fromFrame ? frame.height : rect.height;
  const left = Math.max(0, Math.min(spanWidth - 1, Math.floor(spec.x * spanWidth)));
  const top = Math.max(0, Math.min(spanHeight - 1, Math.floor(spec.y * spanHeight)));
  const width = Math.min(spanWidth - left, Math.max(Math.floor(spec.width * spanWidth), spec.minWidth || 1));
  let height = Math.max(1, Math.min(spanHeight - top, Math.floor(spec.height * spanHeight)));
  // Title-bar chrome is ~18px, so 2.5% of 720p (17px) clips the clock glyphs.
  if (spec.minHeight) height = Math.min(spanHeight - top, Math.max(height, spec.minHeight));
  return { left: originLeft + left, top: originTop + top, width, height };
}

const OCR_REGIONS = Object.freeze({
  // The clock sits just right of the "Connected | Realtime data" status, about
  // 270px from the window's left edge. Measured from the content rectangle it
  // moves with the black-border trim and lands past the month. Start left of
  // the month so a one-glyph trim cannot eat it.
  top_bar: { x: 0.1, y: 0, width: 0.16, minWidth: 320, height: 0.025, minHeight: 22, fromFrame: true, psm: 7, scale: 6, kernel: 'nearest' },
  chart_header: { x: 0.12, y: 0.075, width: 0.62, height: 0.115, psm: 11 },
  taskbar: { x: 0.76, y: 0.92, width: 0.24, height: 0.08, psm: 11 },
  ondemand: { x: 0.83, y: 0.035, width: 0.17, height: 0.11, psm: 11 },
});

async function prepareCrop(framePath, crop, scale = 3, kernel = 'lanczos3') {
  const targetWidth = Math.max(180, Math.round(crop.width * scale));
  return sharp(framePath)
    .extract(crop)
    .resize({ width: targetWidth, kernel, withoutEnlargement: false })
    .greyscale()
    .normalize()
    .png()
    .toBuffer();
}

async function recognize(worker, buffer, psm) {
  await worker.setParameters({
    tessedit_pageseg_mode: String(psm),
    user_defined_dpi: '300',
  });
  const result = await worker.recognize(buffer);
  return {
    confidence: Math.round(Number(result.data.confidence) || 0),
    text: String(result.data.text || '').trim(),
  };
}

function extractFrame(ffmpeg, videoPath, second, framePath) {
  const result = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-ss', String(second), '-i', videoPath,
    '-frames:v', '1', framePath,
  ], { encoding: 'utf8', timeout: 120000, windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0 || !fs.existsSync(framePath) || fs.statSync(framePath).size === 0) {
    const detail = String(result.stderr || '').trim();
    throw new Error(`ffmpeg failed at ${second}s${detail ? `: ${detail}` : ''}`);
  }
}

async function readFrame(worker, ffmpeg, videoPath, video, second, tempDir, replay) {
  const framePath = path.join(tempDir, `${video.video_id.replace(/[^a-zA-Z0-9_-]/g, '_')}-${second}.png`);
  extractFrame(ffmpeg, videoPath, second, framePath);
  const { data, info } = await sharp(framePath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rect = findContentRect(data, info);
  const reads = [];
  for (const [region, spec] of Object.entries(OCR_REGIONS)) {
    const crop = normalizedCrop(rect, spec, info);
    const buffer = await prepareCrop(framePath, crop, spec.scale, spec.kernel);
    const ocr = await recognize(worker, buffer, spec.psm);
    const candidates = region === 'top_bar'
      ? readRegion(region, ocr.text, { ondemand: replay })
      : region === 'chart_header' || region === 'taskbar'
        ? readRegion(region, ocr.text)
        : [];
    reads.push({
      candidates,
      crop_json: JSON.stringify({ ...crop, confidence: ocr.confidence, content_rect: rect }),
      debug_text: ocr.text,
      frame_sec: second,
      ocr_engine: 'tesseract.js',
      raw_text: candidates.map((candidate) => candidate.raw).filter(Boolean).join(' | ').slice(0, 120),
      reader_version: READER_VERSION,
      region,
    });
  }

  const gotDate = reads.some((read) => read.candidates.length > 0);
  if (!gotDate || video.kind === 'top_opps') {
    const full = await recognize(worker, await sharp(framePath)
      .resize({ width: Math.min(1600, info.width), withoutEnlargement: true })
      .greyscale().normalize().png().toBuffer(), 11);
    const candidates = [
      ...readRegion('post', full.text),
      // The title-bar crop misses the clock when the window is shifted; the
      // full frame still has it. Only a clock on ONE line counts: across a
      // line break the month and the day belong to different widgets.
      ...(gotDate ? [] : full.text.split(/\n+/).flatMap((line) => readRegion('top_bar', line))),
    ];
    reads.push({
      candidates,
      crop_json: JSON.stringify({ confidence: full.confidence, full_frame: true, content_rect: rect }),
      debug_text: full.text,
      frame_sec: second,
      ocr_engine: 'tesseract.js',
      raw_text: candidates.map((candidate) => candidate.raw).filter(Boolean).join(' | ').slice(0, 120),
      reader_version: READER_VERSION,
      region: 'post',
    });
  }
  return reads;
}

function insertFrameRows(db, rows) {
  const stmt = db.prepare(`
    INSERT INTO lanceb_frame_dates
      (frame_id, video_id, fingerprint, frame_sec, region, crop_json,
       ocr_engine, raw_text, candidates_json, reader_version, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'current')
    ON CONFLICT(frame_id) DO UPDATE SET
      video_id = excluded.video_id,
      fingerprint = excluded.fingerprint,
      frame_sec = excluded.frame_sec,
      region = excluded.region,
      crop_json = excluded.crop_json,
      ocr_engine = excluded.ocr_engine,
      raw_text = excluded.raw_text,
      candidates_json = excluded.candidates_json,
      reader_version = excluded.reader_version,
      status = 'current'
  `);
  for (const row of rows) {
    const frameId = `${row.video_id}@${row.frame_sec}#${row.region}`;
    stmt.run(
      frameId,
      row.video_id,
      row.fingerprint,
      row.frame_sec,
      row.region,
      row.crop_json,
      row.ocr_engine,
      row.raw_text,
      JSON.stringify(row.candidates),
      row.reader_version,
    );
  }
}

function upsertDate(db, video, result, error = '') {
  const values = {
    conflicts_json: JSON.stringify(result.conflicts || []),
    disposition: result.disposition,
    error,
    evidence_json: JSON.stringify(result.evidence || []),
    fingerprint: video.fingerprint,
    manual_reason: '',
    reader_version: READER_VERSION,
    recording_date: result.recording_date || '',
    recording_precision: result.recording_precision || '',
    replay_date: result.replay_date || '',
    status: 'current',
    video_id: video.video_id,
    year_source: result.year_source || '',
  };
  db.prepare(`
    INSERT INTO lanceb_video_dates (${DATE_COLUMNS.join(', ')})
    VALUES (${DATE_COLUMNS.map((column) => `@${column}`).join(', ')})
    ON CONFLICT(video_id) DO UPDATE SET
      ${DATE_COLUMNS.filter((column) => column !== 'video_id').map((column) => `${column} = excluded.${column}`).join(', ')}
  `).run(values);
}

function mediaPath(sourceDir, relPath) {
  const root = path.resolve(sourceDir);
  const fullPath = path.resolve(root, ...String(relPath).split(/[\\/]/));
  const prefix = `${root}${path.sep}`;
  if (fullPath.toLowerCase() !== root.toLowerCase() && !fullPath.toLowerCase().startsWith(prefix.toLowerCase())) {
    throw new Error(`Video path escapes the configured corpus root: ${relPath}`);
  }
  return fullPath;
}

async function processVideo(db, worker, ffmpeg, video, options, tempDir) {
  if (!video.fingerprint) throw new Error(`${video.video_id} has no probed fingerprint; run the catalog without --no-probe`);
  const fullPath = mediaPath(options.sourceDir, video.rel_path);
  if (!fs.existsSync(fullPath)) throw new Error(`Missing video: ${video.rel_path}`);
  const replay = new Set(options.replayIds).has(video.video_id);
  const times = frameTimes(video.duration_sec);
  if (!times.length) throw new Error(`${video.video_id} has no usable duration`);
  const frames = [];
  const storedReads = [];
  for (const second of times) {
    const reads = await readFrame(worker, ffmpeg, fullPath, video, second, tempDir, replay);
    storedReads.push(...reads.map((read) => ({ ...read, fingerprint: video.fingerprint, video_id: video.video_id })));
    frames.push({
      candidates: reads.flatMap((read) => read.candidates),
      frame_id: `${video.video_id}@${second}`,
    });
    const interim = resolveSampledDate(video, frames);
    if (!RETRY_DISPOSITIONS.has(interim.disposition)) break;
  }
  const result = resolveSampledDate(video, frames, { evergreen: true });
  result.evidence = storedReads.map((read) => `${read.video_id}@${read.frame_sec}#${read.region}`);
  return { frames: storedReads, result };
}

function listReview(db) {
  return db.prepare(`
    SELECT video_id, disposition, recording_date, recording_precision,
           replay_date, year_source, evidence_json, conflicts_json, error, status,
           (SELECT group_concat(
             frame_sec || 's ' || region || ' [' || raw_text || '] conf=' ||
             COALESCE(json_extract(crop_json, '$.confidence'), 0), ' | ')
            FROM lanceb_frame_dates f WHERE f.video_id = d.video_id) AS frame_evidence
    FROM lanceb_video_dates
    AS d WHERE disposition IN ('ambiguous', 'partial', 'no_date_observed', 'error')
       OR status = 'stale'
    ORDER BY d.disposition, d.video_id
  `).all();
}

async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`[lanceb-date] ${error.message}`);
    return 2;
  }
  const db = new DatabaseSync(DERIVED_DB_PATH);
  let worker = null;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanceb-date-'));
  try {
    db.exec('PRAGMA busy_timeout = 60000');
    if (options.review) {
      console.log(JSON.stringify(listReview(db), null, 2));
      return 0;
    }
    const videos = db.prepare('SELECT * FROM lanceb_videos ORDER BY kind, video_id').all();
    const priorRows = db.prepare('SELECT video_id, fingerprint, status FROM lanceb_video_dates').all();
    const existing = new Map(priorRows.map((row) => [row.video_id, row]));
    const selected = selectVideos(videos, options, existing);
    if (options.dryRun) {
      console.log(JSON.stringify({
        selected: selected.length,
        videos: selected.map(({ video_id, kind, rel_path, duration_sec, fingerprint }) => ({
          video_id, kind, rel_path, duration_sec, fingerprint,
        })),
      }, null, 2));
      return 0;
    }
    if (!selected.length) {
      console.log(JSON.stringify({ processed: 0, skipped: 'no videos selected' }));
      return 0;
    }

    const ffmpeg = resolveFfmpegBin();
    worker = await createWorker('eng');
    let processed = 0;
    let failed = 0;
    for (const [index, video] of selected.entries()) {
      process.stderr.write(`[lanceb-date] ${index + 1}/${selected.length} ${video.video_id}\n`);
      try {
        const { frames, result } = await processVideo(db, worker, ffmpeg, video, options, tempDir);
        if (!options.noWrite) {
          db.exec('BEGIN IMMEDIATE');
          try {
            insertFrameRows(db, frames);
            upsertDate(db, video, result);
            db.exec('COMMIT');
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        }
        processed += 1;
        console.log(JSON.stringify({
          video_id: video.video_id,
          ...result,
          ...(options.noWrite ? {
            frame_reads: frames.map(({ frame_sec, region, debug_text, candidates, crop_json }) => ({
              frame_sec,
              region,
              raw_text: debug_text,
              candidates,
              crop: JSON.parse(crop_json),
            })),
          } : {}),
        }));
      } catch (error) {
        if (/database is (?:locked|busy)/i.test(error.message)) throw error;
        failed += 1;
        const result = {
          conflicts: [],
          disposition: 'error',
          evidence: [],
          recording_date: '',
          recording_precision: '',
          replay_date: '',
          year_source: '',
        };
        if (!options.noWrite) upsertDate(db, video, result, error.message);
        console.error(`[lanceb-date] ${video.video_id}: ${error.message}`);
      }
    }
    console.log(JSON.stringify({ failed, processed, selected: selected.length }));
    return failed ? 1 : 0;
  } finally {
    if (worker) await worker.terminate();
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(`[lanceb-date] ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  findContentRect,
  frameTimes,
  insertFrameRows,
  main,
  mediaPath,
  normalizedCrop,
  parseArgs,
  processVideo,
  resolveSampledDate,
  selectVideos,
  isEvergreenKind,
};

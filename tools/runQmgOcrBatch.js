'use strict';

/**
 * QMG EasyOCR batch runner.
 *
 * Runs scanVideoWithOcr.js on QMG videos with EasyOCR engine, designed for
 * the 22+ unscanned/poorly-scanned QMG dates. Uses a worker pool with
 * configurable parallelism. Each video gets a generous timeout since
 * EasyOCR takes ~60-90s/frame.
 *
 * Usage:
 *   node tools/runQmgOcrBatch.js --dates 20220218,20220318,20220321,20220323,20220330 --parallel 4
 *   node tools/runQmgOcrBatch.js --chunk 1 --parallel 4
 *   node tools/runQmgOcrBatch.js --all-unscanned --parallel 4
 *
 *   --max-frames <n>    EasyOCR frames per video (default 12). Lower it to retry
 *                       a video that hit the 40-minute timer.
 *   --max-captures <n>  captures kept per video (default 2, production profile).
 *
 *   --cluster-rule shipped|corroborated|corroborated-strict|supported
 *                  |supported+corroborated|video-supported
 *                  |video-supported+corroborated|swallowed
 *                  |corroborated+swallowed
 *     Which canonical-selection rule the clusterer runs. The names are the
 *     ones `tools/evalParserReplay.js --cluster-rule` uses, so a measurement
 *     and the scan that follows it are named the same way. Default
 *     `corroborated+swallowed` (the current production default). Use `corroborated`
 *     to omit the swallowed-holdings recovery, or `shipped` only
 *     when reproducing pre-2026-11-03 output.
 */

const fs = require('node:fs');
const path = require('path');
const { isRightSidebarDate } = require('../src/video/chartStreamCrop');
const {
  PROFILE_ID,
  QMG_PRODUCTION_OCR_PROFILE,
  productionScanFlags,
} = require('../src/video/qmgProductionOcrProfile');
const {
  recordOcrScanOutcome,
  resolveOutcomeVideoId,
} = require('../src/video/ocrScanOutcomeStore');
const { videoIdFromMediaPath } = require('../src/video/analysisState');
const {
  findMedia,
  findMediaForDate,
  resolveMediaPath,
} = require('../src/video/mediaRoots');
// The child supervisor lives in the shared daemon-support module, so every
// tool that spawns the scan tool drains its stdout the same way. It was
// duplicated here first, and the three sibling daemons still had the
// stderr-only drain that causes the deadlock.
const {
  checkFreeSpace,
  superviseChild,
  STDOUT_TAIL_CHARS,
} = require('./qmg_scan_daemon_support');
const { mediaDirs } = require('./mediaRoot.js');

const ROOT = path.resolve(__dirname, '..');
// The out-of-tree media root when this machine has one, otherwise the
// machine's own media_roots.json (tools/mediaRoot.js has the order). The
// search covers both, so a video is found wherever this machine keeps it.
const MEDIA = mediaDirs();
const VIDEO_DIR_1080 = MEDIA.dir1080;
const VIDEO_DIR_HIRES = MEDIA.dir720;
const OUT_ROOT = path.join(ROOT, 'data', 'video_scan_test', '_rerun');

// Per-video timeout: EasyOCR at ~60-90s/frame Ã— 6 frames = 360-540s; give 40 min for longer videos
const PER_VIDEO_TIMEOUT_MS = 40 * 60 * 1000;

// Locked production defaults. Overrides still work via --max-frames /
// --max-captures / --cluster-rule; the profile id is what outcomes record.
const BASE_FLAGS = productionScanFlags();
const DEFAULT_MAX_CAPTURES = QMG_PRODUCTION_OCR_PROFILE.maxCaptures;
const DEFAULT_CLUSTER_RULE = QMG_PRODUCTION_OCR_PROFILE.clusterRule;
const DEFAULT_PROFILE_ID = PROFILE_ID;

// Batch-snapshot mode extracts N frames within a window of the PREFILTER'S
// BEST-SCORING FRAME and REPLACES the uniform selection with them. That is
// only sound when the best-scoring frame is the frame the position list is
// visible on â€” and MEASURED, it is not.
//
// On 20230609 (production scan, 2026-11-02) the prefilter's best frame was
// ts=3100, score 25.9, and it read ZERO holdings. The frame that read the
// date's 13 ground-truth holdings exactly was ts=1944, whose prefilter score
// was -3.36 â€” near the bottom of the six candidates. Batch mode would have
// centred on ts=3100 and OCR'd a window around it, and because it REPLACES
// the selected rows, the good frame would never have been read at all.
//
// The 2022-era measurement says the same thing: on 20220218 the best-scoring
// prefilter frame (t=40) read 7 tickers while t=912 read 12.
//
// So the uniform selection is what actually finds the list, and batch mode
// is what would throw it away. It stays OFF for every era. The 2023 measurement
// is above; the 2022 confirmation is 20220421 (2026-11-04), where the window
// OCR'd 8 frames and kept 1 capture of a list that changes during the video.
const BATCH_SNAPSHOT_FLAGS = [
  '--batch-snapshots',
  '--batch-count', '8',
  '--batch-window', '4',
];

// 2022-era (pre-mid-2023): position lists appear early in the stream (ts=40-390).
// 2023-era (mid-2023+): position lists appear later (ts=1940-5627).
// Use --temporal-decay 1800 for 2022-era (boost early frames) and
// --temporal-decay 0 for 2023-era (no bias, let prefilter score decide).
//
// The CROP is no longer set here. It used to be, with a hand-listed set of
// 29 dates and the rectangle `0.83,0.55,0.17,0.45` â€” but that list missed
// 20231201 and 20231215, whose ticker column starts further LEFT still (source
// x 1586-1613, so x=0.83 shaves the first glyph off every ticker). The crop is
// now derived from the upload date inside the scan tool itself
// (src/video/chartStreamCrop.js), so the era rule lives in ONE place and a
// date cannot be mis-classified by a stale list.
//
// The era question here comes from the SAME function the crop uses, so a date
// can never get the sidebar crop and the floating-panel flags. An unknown
// date is the sidebar era for both â€” the safer of the two, because the
// sidebar rectangle still contains the 2022-era floating panel.
function getFlagsForDate(dateKey) {
  const extraFlags = [];
  if (isRightSidebarDate(dateKey)) {
    extraFlags.push('--temporal-decay', '0'); // 2023-era: position list appears late
  }
  // 2022-era gets the default --temporal-decay 1800, which is the tool's own
  // default (src/video/ocrScanArgs.js) rather than something set here.
  return extraFlags;
}

// The cluster rules the batch runner can ask the scan tool for.
//
// The NAMES are the ones `tools/evalParserReplay.js --cluster-rule` uses, so
// the measurement and the production scan are named the same way and cannot
// drift apart. The default is the currently selected production rule;
// experimental alternatives stay available by explicit name.
//
// The corroboration rule and threshold-4 swallowed-holdings recovery are the
// production default now. The older named rules turn both features OFF
// explicitly where needed, so a named measurement cannot silently inherit a
// newer default.
const CLUSTER_RULE_FLAGS = {
  shipped: ['--no-cluster-corroboration', '--no-cluster-swallowed-holdings'],
  corroborated: ['--no-cluster-swallowed-holdings'],
  'corroborated-strict': ['--cluster-strict-corroboration', '--no-cluster-swallowed-holdings'],
  supported: ['--cluster-supported', '--no-cluster-corroboration', '--no-cluster-swallowed-holdings'],
  'supported+corroborated': ['--cluster-supported', '--no-cluster-swallowed-holdings'],
  'video-supported': ['--cluster-video-supported', '--no-cluster-corroboration', '--no-cluster-swallowed-holdings'],
  'video-supported+corroborated': ['--cluster-video-supported', '--no-cluster-swallowed-holdings'],
  swallowed: ['--cluster-swallowed-holdings', '--no-cluster-corroboration'],
  'corroborated+swallowed': ['--cluster-swallowed-holdings'],
};

// Replace the value that follows `flag` in a flag list.
function setFlagValue(flags, flag, value) {
  const i = flags.indexOf(flag);
  if (i === -1 || i + 1 >= flags.length) throw new Error(`${flag} is not in the base flag list`);
  flags[i + 1] = String(value);
}

// Duration-aware OCR budget.
//
// Long 2020-era QMG streams are 1.5-3 h. At the default 12-frame EasyOCR
// budget they hit the 40-minute kill timer and write no probe log
// (handoff 2026-11-17). The duration budget keeps long videos inside the
// timer without requiring a hand-built command: fewer frames, same
// capture count unless the video is very long, and a slightly longer
// timeout so a slow frame still finishes.
//
// Explicit CLI --max-frames / --max-captures / --timeout-minutes always win.
// No ffprobe (or unknown duration) leaves the production defaults alone.
const LONG_VIDEO_SECONDS = 90 * 60;       // 1.5 h
const VERY_LONG_VIDEO_SECONDS = 150 * 60; // 2.5 h
const LONG_MAX_FRAMES = 8;
const VERY_LONG_MAX_FRAMES = 6;
const VERY_LONG_MAX_CAPTURES = 1;
const LONG_TIMEOUT_MS = 50 * 60 * 1000;
const VERY_LONG_TIMEOUT_MS = 55 * 60 * 1000;

/**
 * @param {number|null|undefined} durationSec
 * @param {{maxFrames?: number|null, maxCaptures?: number|null, timeoutMs?: number|null}} [overrides]
 * @returns {{maxFrames: number|null, maxCaptures: number|null, timeoutMs: number|null, reason: string}}
 */
function budgetForDurationSeconds(durationSec, overrides = {}) {
  const out = {
    maxFrames: overrides.maxFrames != null ? overrides.maxFrames : null,
    maxCaptures: overrides.maxCaptures != null ? overrides.maxCaptures : null,
    timeoutMs: overrides.timeoutMs != null ? overrides.timeoutMs : null,
    reason: 'default',
  };
  const hasExplicit = overrides.maxFrames != null
    || overrides.maxCaptures != null
    || overrides.timeoutMs != null;
  if (hasExplicit) {
    out.reason = 'cli-override';
    return out;
  }
  const sec = Number(durationSec);
  if (!Number.isFinite(sec) || sec <= 0) {
    out.reason = 'unknown-duration';
    return out;
  }
  if (sec >= VERY_LONG_VIDEO_SECONDS) {
    out.maxFrames = VERY_LONG_MAX_FRAMES;
    out.maxCaptures = VERY_LONG_MAX_CAPTURES;
    out.timeoutMs = VERY_LONG_TIMEOUT_MS;
    out.reason = 'very-long-video';
    return out;
  }
  if (sec >= LONG_VIDEO_SECONDS) {
    out.maxFrames = LONG_MAX_FRAMES;
    out.timeoutMs = LONG_TIMEOUT_MS;
    out.reason = 'long-video';
    return out;
  }
  out.reason = 'short-or-normal';
  return out;
}

/**
 * Probe the media duration in seconds. Returns null when ffprobe is missing
 * or the file cannot be read -- the batch then keeps production defaults.
 *
 * @param {string} videoPath
 * @returns {number|null}
 */
function probeDurationSeconds(videoPath) {
  if (!videoPath || !fs.existsSync(videoPath)) return null;
  try {
    const { resolveFfprobeBin } = require('../src/video/ffmpegBin');
    const { execFileSync } = require('node:child_process');
    const ffprobe = resolveFfprobeBin(null);
    if (!ffprobe) return null;
    const out = execFileSync(ffprobe, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      videoPath,
    ], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    const sec = Number(String(out || '').trim());
    return Number.isFinite(sec) && sec > 0 ? sec : null;
  } catch {
    return null;
  }
}

// The full flag list for one date.
//

// `budget` lowers the per-video OCR budget: `maxFrames` is
// `--prefilter-max-frames` (EasyOCR frames per video) and `maxCaptures` is
// `--max-captures`. The defaults (12 / 2) take ~25-40 min per video on the
// low-CPU path and can hit the 40-minute kill timer: 20230601 did, on
// 2026-11-04, and wrote no probe log. A smaller budget is a retry that fits.
function flagsForDate(dateKey, clusterRule = DEFAULT_CLUSTER_RULE, budget = {}) {
  const base = [...BASE_FLAGS];
  if (budget.maxFrames != null) setFlagValue(base, '--prefilter-max-frames', budget.maxFrames);
  if (budget.maxCaptures != null) setFlagValue(base, '--max-captures', budget.maxCaptures);
  const flags = [...base, ...getFlagsForDate(dateKey)];
  // Batch-snapshot mode is OFF for every era. It replaces the uniform
  // frame spread with a window around the prefilter's best frame, and that
  // frame is not where the list is. Measured: on 20230609 the best frame
  // read zero holdings, and on 20220421 the window OCR'd 8 frames and kept
  // 1 capture, so a list that changes during the video was read at one
  // moment. BATCH_SNAPSHOT_FLAGS remains for a deliberate one-off.
  flags.push(...(CLUSTER_RULE_FLAGS[clusterRule] || []));
  return flags;
}

function parsePositiveInt(flag, raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`${flag} needs a positive integer, got: ${raw === undefined ? '(nothing)' : raw}`);
  }
  return n;
}

function parseArgs(argv) {
  const args = {
    parallel: 1,
    dates: null,
    chunk: null,
    allUnscanned: false,
    dryRun: false,
    // Production EasyOCR path defaults to low-cpu (AGENTS.md). Opt out with --no-low-cpu.
    lowCpu: QMG_PRODUCTION_OCR_PROFILE.lowCpu,
    runTag: null,
    clusterRule: DEFAULT_CLUSTER_RULE,
    maxFrames: null,
    maxCaptures: null,
    timeoutMinutes: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--parallel') args.parallel = Math.max(1, parseInt(argv[++i] || '1', 10));
    else if (a === '--dates') args.dates = (argv[++i] || '').split(',').filter(Boolean);
    else if (a === '--chunk') args.chunk = parseInt(argv[++i] || '1', 10);
    else if (a === '--all-unscanned') args.allUnscanned = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--low-cpu') args.lowCpu = true;
    else if (a === '--no-low-cpu') args.lowCpu = false;
    else if (a === '--run-tag') args.runTag = argv[++i] || null;
    else if (a === '--cluster-rule') args.clusterRule = argv[++i] || DEFAULT_CLUSTER_RULE;
    else if (a === '--max-frames') args.maxFrames = parsePositiveInt(a, argv[++i]);
    else if (a === '--max-captures') args.maxCaptures = parsePositiveInt(a, argv[++i]);
    else if (a === '--timeout-minutes') args.timeoutMinutes = parsePositiveInt(a, argv[++i]);
  }
  if (!Object.prototype.hasOwnProperty.call(CLUSTER_RULE_FLAGS, args.clusterRule)) {
    throw new Error(
      `unknown --cluster-rule: ${args.clusterRule} `
      + `(expected one of: ${Object.keys(CLUSTER_RULE_FLAGS).join(', ')})`
    );
  }
  return args;
}

/**
 * Catalog map dateKey -> { video_id, download_path } for QMG (and any channel).
 * Lets findVideo resolve files that live only on an extra drive via download_path.
 */
let _catalogByDate = null;
function loadCatalogByDate() {
  if (_catalogByDate) return _catalogByDate;
  _catalogByDate = new Map();
  const dbPath = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
  if (!fs.existsSync(dbPath)) return _catalogByDate;
  try {
    process.removeAllListeners('warning');
    // eslint-disable-next-line global-require
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare(
      `SELECT video_id, upload_date, download_path FROM videos
       WHERE upload_date IS NOT NULL AND upload_date != '' AND upload_date != 'NA'`
    ).all();
    db.close();
    for (const row of rows) {
      const key = String(row.upload_date).trim();
      if (!key) continue;
      // Prefer a row whose download_path resolves on disk; otherwise keep first.
      const prev = _catalogByDate.get(key);
      const resolved = row.download_path ? resolveMediaPath(row.download_path) : null;
      const onDisk = resolved && fs.existsSync(resolved);
      if (!prev) {
        _catalogByDate.set(key, row);
      } else if (onDisk) {
        const prevResolved = prev.download_path ? resolveMediaPath(prev.download_path) : null;
        if (!(prevResolved && fs.existsSync(prevResolved))) {
          _catalogByDate.set(key, row);
        }
      }
    }
  } catch (err) {
    console.warn(`[runQmgOcrBatch] catalog load failed: ${err.message}`);
  }
  return _catalogByDate;
}

function findVideo(dateKey) {
  const catalog = loadCatalogByDate().get(String(dateKey));
  const hit = findMedia({
    dateKey,
    videoId: catalog && catalog.video_id,
    downloadPath: catalog && catalog.download_path,
    dirs: MEDIA.searchDirs,
  }) || findMediaForDate(dateKey, {
    downloadPath: catalog && catalog.download_path,
    dirs: MEDIA.searchDirs,
  });
  if (!hit) return null;
  return {
    file: hit.file,
    dir: hit.dir,
    resolution: hit.resolution,
    path: hit.path,
    videoId: hit.videoId || (catalog && catalog.video_id) || null,
  };
}


function loadGT() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'qmg_ground_truth.json'), 'utf8'));
}

function getUnscannedDates(gt) {
  // Dates that have files on disk but no EasyOCR scan
  const scanDirs = [];
  try {
    walkDir(OUT_ROOT, scanDirs);
  } catch {}

  const scanned = new Set();
  for (const dir of scanDirs) {
    const logsDir = path.join(dir, 'ocr_probe', 'logs');
    if (fs.existsSync(logsDir)) {
      for (const f of fs.readdirSync(logsDir)) {
        if (f.endsWith('.json')) {
          const m = f.match(/^(\d{8})_/);
          if (m) scanned.add(m[1]);
        }
      }
    }
  }

  return Object.keys(gt)
    .filter(k => !k.startsWith('_') && !scanned.has(k))
    .filter(k => findVideo(k) !== null)
    .sort();
}

function walkDir(dir, out) {
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walkDir(path.join(dir, e.name), out);
      else if (e.name.endsWith('.json') && e.name.includes('_snapshot.json')) {
        out.push(path.dirname(path.join(dir, e.name)));
      }
    }
  } catch {}
}

function scoreResult(log, gtEntry) {
  const gtTickers = [];
  if (Array.isArray(gtEntry)) {
    gtTickers.push(...gtEntry);
  } else if (gtEntry && typeof gtEntry === 'object') {
    // Ground truth has both legacy capture arrays and the newer capture
    // objects ({ tickers, crop }). Never include crop coordinates as tickers.
    for (const capture of Object.values(gtEntry)) {
      if (Array.isArray(capture)) gtTickers.push(...capture);
      else if (capture && Array.isArray(capture.tickers)) gtTickers.push(...capture.tickers);
    }
  }
  const gtSet = new Set(gtTickers);
  const merged = new Set(log.merged_position_list || []);
  const hit = [...merged].filter(t => gtSet.has(t));
  const miss = [...gtSet].filter(t => !merged.has(t));
  const fp = [...merged].filter(t => !gtSet.has(t));
  return {
    recall: hit.length + '/' + gtSet.size,
    recallPct: Math.round(100 * hit.length / gtSet.size),
    hit: hit.length,
    miss: miss.length,
    fp: fp.length,
    hitTickers: hit,
    missTickers: miss,
    fpTickers: fp,
  };
}

/**
 * Spawn a child and supervise it until it exits or the timeout fires.
 *
 * The child's stdout MUST be drained here. A Windows pipe holds about 64 KB,
 * and the scan tool prints its whole result object to stdout at the end --
 * hundreds of kilobytes. An undrained stdout blocks the child AFTER it has
 * written a complete probe log and BEFORE its `finally` block runs, so the
 * child never exits, `close` never fires, the kill timer fires instead, and
 * the batch records a TIMEOUT for a video that was read successfully.
 *
 * The implementation is shared with the other scan daemons -- see
 * tools/qmg_scan_daemon_support.js.
 *
 * Returns { status, code, stdoutTail, stderr }.
 */

async function runScan(dateKey, video, runTag, clusterRule = DEFAULT_CLUSTER_RULE, budget = {}) {
  const videoPath = path.join(video.dir, video.file);
  const env = {
    ...process.env,
    KMP_DUPLICATE_LIB_OK: 'TRUE',
    OMP_NUM_THREADS: '1',
    MKL_NUM_THREADS: '1',
  };

  // Resolve a per-video budget. CLI overrides win; otherwise long videos
  // get a reduced frame count so they finish inside the kill timer.
  const durationSec = probeDurationSeconds(videoPath);
  const resolved = budgetForDurationSeconds(durationSec, budget);
  if (resolved.reason === 'long-video' || resolved.reason === 'very-long-video') {
    const mins = durationSec != null ? (durationSec / 60).toFixed(0) : '?';
    console.log(`[${dateKey}] duration budget: ${resolved.reason} (~${mins} min) -> frames=${resolved.maxFrames} captures=${resolved.maxCaptures ?? 'default'} timeout=${Math.round((resolved.timeoutMs || PER_VIDEO_TIMEOUT_MS) / 60000)}m`);
  }

  const cmd = [
    'node',
    path.join(ROOT, 'tools', 'scanVideoWithOcr.js'),
    '--video', videoPath,
    '--date', dateKey,
    '--output-root', OUT_ROOT,
    '--run-tag', runTag,
    ...flagsForDate(dateKey, clusterRule, resolved),
  ];

  console.log(`[${dateKey}] Starting ${video.file} (${video.resolution})`);
  const start = Date.now();

  const timeoutMs = resolved.timeoutMs || PER_VIDEO_TIMEOUT_MS;
  const { status, code, stdoutTail, stderr } = await superviseChild(cmd, env, {
    timeoutMs,
    onTimeout: () => console.log(`[${dateKey}] TIMEOUT after ${timeoutMs/1000}s â€” killing`),
  });

  const elapsed = ((Date.now() - start) / 1000).toFixed(0);

  if (status !== 'OK') {
    console.log(`[${dateKey}] ${status} after ${elapsed}s (code=${code})`);
    const videoPathFailed = path.join(video.dir, video.file);
    const videoIdFailed = videoIdFromMediaPath(videoPathFailed) || '';
    const outcomeStatus = status === 'TIMEOUT' ? 'timeout' : 'error';
    recordOcrScanOutcome({
      videoId: videoIdFailed,
      uploadDate: dateKey,
      runTag,
      profileId: DEFAULT_PROFILE_ID,
      engine: QMG_PRODUCTION_OCR_PROFILE.engine,
      clusterRule,
      maxCaptures: resolved.maxCaptures != null ? resolved.maxCaptures : DEFAULT_MAX_CAPTURES,
      status: outcomeStatus,
      tickers: [],
      elapsedMs: Date.now() - start,
      detail: String(stderr || '').slice(0, 500),
    });
    return { dateKey, status, elapsed: parseInt(elapsed), error: stderr.slice(0, 200), stdoutTail: stdoutTail.slice(-2000), videoId: videoIdFailed };
  }

  // Read result
  const logFile = path.join(OUT_ROOT, runTag, 'ocr_probe', 'logs');
  let log = null;
  let logPath = '';
  try {
    const files = fs.readdirSync(logFile).filter(f => f.startsWith(dateKey + '_'));
    if (files.length) {
      logPath = path.join(logFile, files[0]);
      log = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    }
  } catch {}

  const videoIdOk = resolveOutcomeVideoId({ videoId: log && log.video_id }, videoPath);
  const tickers = Array.isArray(log && log.merged_position_list) ? log.merged_position_list : [];
  if (log && log.log_path) logPath = log.log_path;
  recordOcrScanOutcome({
    videoId: videoIdOk,
    uploadDate: dateKey,
    runTag,
    profileId: DEFAULT_PROFILE_ID,
    engine: (log && log.ocr_engine) || QMG_PRODUCTION_OCR_PROFILE.engine,
    clusterRule,
    maxCaptures: resolved.maxCaptures != null ? resolved.maxCaptures : DEFAULT_MAX_CAPTURES,
    status: 'ok',
    tickers,
    logPath,
    elapsedMs: Date.now() - start,
    detail: '',
  });

  console.log(`[${dateKey}] OK after ${elapsed}s | captures=${log?.captured_count || '?'}`);
  return { dateKey, status: 'OK', elapsed: parseInt(elapsed), log, videoId: videoIdOk };
}

// Semaphore-based worker pool
async function runPool(jobs, limit, mkJob) {
  const results = [];
  let cursor = 0;
  async function pump() {
    while (cursor < jobs.length) {
      const idx = cursor++;
      if (idx >= jobs.length) break;
      results[idx] = await mkJob(jobs[idx], idx);
    }
  }
  const pumps = [];
  for (let i = 0; i < Math.min(limit, jobs.length); i++) pumps.push(pump());
  await Promise.all(pumps);
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const gt = loadGT();

  // Build date list
  let dates;
  if (args.dates) {
    dates = args.dates;
  } else if (args.allUnscanned) {
    dates = getUnscannedDates(gt);
  } else if (args.chunk) {
    const unscanned = getUnscannedDates(gt);
    const chunkSize = 5;
    const start = (args.chunk - 1) * chunkSize;
    dates = unscanned.slice(start, start + chunkSize);
  } else {
    console.error('Usage: node runQmgOcrBatch.js --dates d1,d2 [--parallel N]');
    console.error('   or: node runQmgOcrBatch.js --all-unscanned [--parallel N]');
    console.error('   or: node runQmgOcrBatch.js --chunk N [--parallel N]');
    console.error('   or: node runQmgOcrBatch.js --low-cpu --chunk N [--parallel N]');
    console.error('   --run-tag <tag>   names the output directory (default qmg-easyocr-<date>)');
    process.exit(1);
  }

  // Cap parallelism when --low-cpu is set (single-threaded EasyOCR can't benefit from more)
  const parallel = args.lowCpu
    ? Math.min(args.parallel, 2)
    : args.parallel;

  // The run tag names the RUN, and a re-run with different parameters has to
  // be distinguishable from the one it supersedes without opening the
  // directory (docs/infra/media-and-downloads.md § 'Scan output directories'). The default is the
  // date; `--run-tag` overrides it for a run whose parameters differ.
  const runTag = args.runTag || `qmg-easyocr-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  console.log(`\n=== QMG EasyOCR Batch ===`);
  console.log(`Production profile: ${DEFAULT_PROFILE_ID}`);
  console.log(`Media 1080p: ${VIDEO_DIR_1080}`);
  console.log(`Media hires: ${VIDEO_DIR_HIRES}`);
  console.log(`Media search (${MEDIA.source}): ${MEDIA.searchDirs.join('; ')}`);
  console.log(`Run tag: ${runTag}`);
  console.log(`Dates: ${dates.join(', ')}`);
  console.log(`Parallelism: ${parallel}${args.lowCpu ? ' (low-cpu mode)' : ''}`);
  const budget = {
    maxFrames: args.maxFrames,
    maxCaptures: args.maxCaptures,
    timeoutMs: args.timeoutMinutes ? args.timeoutMinutes * 60 * 1000 : null,
  };
  if (budget.maxFrames != null || budget.maxCaptures != null) {
    console.log(`Budget: ${budget.maxFrames ?? 'default'} frames, ${budget.maxCaptures ?? 'default'} captures`);
  }
  console.log(`Output: ${OUT_ROOT}/${runTag}/\n`);

  if (args.dryRun) {
    for (const d of dates) {
      const v = findVideo(d);
      console.log(`  ${d}: ${v ? v.file + ' (' + v.resolution + ')' : 'NOT FOUND'}`);
    }
    return;
  }

  // Ensure output dir exists
  fs.mkdirSync(path.join(OUT_ROOT, runTag), { recursive: true });

  // Preflight the disk. A volume that fills mid-run kills ffmpeg with
  // "No space left on device", which surfaces as a misleading per-video
  // failure rather than as a disk problem. This is the shared guard
  // (`tools/qmg_scan_daemon_support.js`) every scan daemon must use.
  checkFreeSpace(path.join(OUT_ROOT, runTag));

  const jobs = dates.map(d => ({ date: d, video: findVideo(d) }))
    .filter(j => j.video !== null);

  const results = await runPool(jobs, parallel, async ({ date, video }, idx) => {
    return runScan(date, video, runTag, args.clusterRule, budget);
  });

  // Report
  console.log(`\n=== Results ===`);
  let totalHit = 0, totalGt = 0, totalFp = 0;
  for (const r of results) {
    if (r.status !== 'OK' || !r.log) {
      console.log(`  ${r.dateKey}: ${r.status}`);
      continue;
    }
    const gtEntry = gt[r.dateKey];
    if (!gtEntry) continue;
    const s = scoreResult(r.log, gtEntry);
    totalHit += s.hit;
    totalGt += s.hit + s.miss;
    totalFp += s.fp;
    console.log(`  ${r.dateKey}: recall=${s.recall} (${s.recallPct}%) | miss=${s.missTickers.join(',') || 'none'} | FP=${s.fpTickers.join(',') || 'none'} | time=${r.elapsed}s`);
  }
  console.log(`\nOverall: ${totalHit}/${totalGt} = ${Math.round(100*totalHit/totalGt)}% recall, ${totalFp} FPs`);
}

// Only run the batch when this file is the entry point. A test that requires
// the module to reach `superviseChild` must not start a scan.
if (require.main === module) {
  main().catch(e => { console.error(e); process.exit(1); });
}

module.exports = { superviseChild, STDOUT_TAIL_CHARS, scoreResult, flagsForDate, parseArgs, budgetForDurationSeconds, probeDurationSeconds, BASE_FLAGS, DEFAULT_PROFILE_ID, DEFAULT_MAX_CAPTURES, LONG_VIDEO_SECONDS, VERY_LONG_VIDEO_SECONDS, findVideo, VIDEO_DIR_1080, VIDEO_DIR_HIRES };


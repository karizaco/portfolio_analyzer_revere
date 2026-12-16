'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Fetch the YouTube Czech auto-captions of every KryptoSpace episode -- the FALLBACK route.
//
// WHY BOTH ROUTES
//
// Speech-to-text (tools/fetchKryptospaceTranscripts.js, any provider of
// src/transcript/stt) is the primary: it is diarized, so a call can be
// attributed to a person. But a paid account has limits, and the user's rule
// (2026-12-03) is to ALWAYS fetch the captions as well, so the corpus is
// complete even when the accounts are exhausted. A caption transcript is
// registered as the episode's transcript ONLY when no speech-to-text
// transcript exists, and that replaces it the moment it arrives. A caption
// transcript has no speakers, so its calls are kept but are not scored to a
// person until a diarized transcript reads it.
//
// YOUTUBE THROTTLING -- THE RULES THIS TOOL KEEPS
//
// * ONE yt-dlp invocation per video, both Czech tracks asked for in it
//   (`cs-orig,cs`), so an episode costs one request, not two.
// * A LONG pause between invocations, with jitter (default 45-75 s), and a
//   SMALL default batch (15). The subtitle endpoint throttles the IP, and
//   the IP's budget is shared with every other source's YouTube jobs.
// * ANY sign of throttling STOPS THE RUN at once -- 429, "rate-limited",
//   "sign in to confirm", "not a bot", "page needs to be reloaded" -- and
//   prints the time after which YouTube may be touched again (60 minutes).
// * The run refuses to start while another yt-dlp process is running, or
//   within the quiet hour after a recorded throttle.
//
// "NO CAPTIONS" IS ONLY BELIEVED WHEN YOUTUBE SAYS IT, AND NOT ALWAYS THEN
//
// yt-dlp prints "has no automatic captions" ALSO when the captions are
// there but were not offered because a PO token was missing -- measured on
// this channel's newest upload (2026-12-03), whose twin copy listed
// `cs-orig`. So yt-dlp's warnings are NOT silenced here: a PO-token warning
// turns a "no captions" verdict into a failed REQUEST, and the episode's
// next YouTube copy is tried. A wrong "no captions" is permanent and costly
// (this project measured 119 such entries on T3Live), so `no_captions` is
// recorded only when every copy got YouTube's own answer.
//
// WHAT IT WRITES, per episode
//
//   data/video_pipeline/transcripts/<id>.captions.json   the caption transcript (tracked)
//   kryptospace_episodes.caption_*                       the route's state
//   video_transcripts + transcript_segments              only when no speech-to-text transcript is registered
//
// Usage:
//   node tools/fetchKryptospaceCaptions.js --dry-run
//   node tools/fetchKryptospaceCaptions.js --limit 5
//   node tools/fetchKryptospaceCaptions.js --video-id kryptospace_<uuid>

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { isSttProvider } = require('../src/transcript/stt/providers');
const { attachSegments } = require('../src/transcript/segmentStore');
const { loadEnv } = require('../src/transcript/loadEnv');
const { normalizeVtt } = require('../src/transcript/transcriptNormalize');
const { classifyCaptionFetch } = require('../src/transcript/captionVerdicts');
const { takeDownloadLock } = require('../src/asym/mediaStore');
const { KRYPTOSPACE_CAPTION_LANGS, KRYPTOSPACE_CHANNEL } = require('../src/kryptospace/channel');

loadEnv();

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const SCHEMA_PATH = path.join(ROOT, 'data', 'db', 'schema.sql');
const TRANSCRIPTS_DIR = process.env.KRYPTOSPACE_TRANSCRIPTS_DIR
  || path.join(ROOT, 'data', 'video_pipeline', 'transcripts');
const STATE_DIR = path.join(ROOT, 'data', 'video_pipeline', 'audio_kryptospace');
const THROTTLE_STAMP = path.join(STATE_DIR, '.youtube_throttled_at');
const DEFAULT_COOKIES = path.join(ROOT, 'data', 'video_pipeline', 'downloads_1080p', 'youtubeCookies.txt');
const PY = process.platform === 'win32' ? 'py' : 'python3';

/** The project's rule: 30-60 minutes of quiet after a throttle. This tool takes the long end. */
const QUIET_MINUTES = 60;

// NOT the shared RATE_LIMITED_PATTERN: its bare `429\b` matches any number
// that contains 429 -- a subtitle download line reading "429.12KiB" would
// stop a run that was never throttled. These are the phrases themselves.
const THROTTLE_PATTERN = /HTTP\s*Error\s*429|too many requests|rate.?limited|sign in to confirm|not a bot|page needs to be reloaded|try again later/i;
const PO_TOKEN_PATTERN = /PO token|po_token/i;
const COOKIE_PATTERN = /does not look like a Netscape format|cookies? (?:are|is) no longer valid/i;

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? path.resolve(readFlag('--db')) : DEFAULT_DB_PATH,
  segmentsPath: readFlag('--segments-db') ? path.resolve(readFlag('--segments-db')) : '',
  limit: readFlag('--limit') ? Number(readFlag('--limit')) || 0 : 15,
  videoIds: (readFlag('--video-id') || '').split(',').map((s) => s.trim()).filter(Boolean),
  delaySec: Number(readFlag('--delay-sec')) || 45,
  jitterSec: readFlag('--jitter-sec') ? Number(readFlag('--jitter-sec')) : 30,
  retryNoCaptions: argv.includes('--retry-no-captions'),
  ignoreQuiet: argv.includes('--ignore-quiet-hour'),
  cookies: readFlag('--cookies') || '',
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function clock(date) {
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function rel(absolute) {
  return path.relative(ROOT, absolute).replace(/\\/g, '/');
}

/** A usable cookie file: the flag, the environment, then the project's own export -- never an empty one. */
function cookiesPath() {
  for (const candidate of [options.cookies, String(process.env.YOUTUBE_COOKIES || '').trim(), DEFAULT_COOKIES]) {
    if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).size > 0) return candidate;
  }
  return '';
}

/**
 * Another yt-dlp job running would spend the same YouTube budget. Counted
 * from the process list, excluding this process (a count must not be able
 * to count itself).
 *
 * @returns {number}
 */
function otherYtDlpProcesses() {
  if (process.platform !== 'win32') return 0;
  const result = spawnSync('powershell', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'yt_dlp|yt-dlp' -and $_.Name -match 'python|py|yt-dlp' } | Measure-Object | Select-Object -ExpandProperty Count"],
  { encoding: 'utf8', timeout: 60000 });
  const n = Number(String(result.stdout || '').trim());
  return Number.isFinite(n) ? n : 0;
}

function quietUntil() {
  try {
    const at = new Date(fs.readFileSync(THROTTLE_STAMP, 'utf8').trim());
    if (Number.isNaN(at.getTime())) return null;
    const until = new Date(at.getTime() + QUIET_MINUTES * 60000);
    return until > new Date() ? until : null;
  } catch {
    return null;
  }
}

function recordThrottle() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(THROTTLE_STAMP, new Date().toISOString(), 'utf8');
}

function openCatalog() {
  const db = new DatabaseSync(options.dbPath);
  db.exec('PRAGMA busy_timeout = 30000');
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  attachDerived(db);
  attachSegments(db, options.segmentsPath ? { segmentsPath: options.segmentsPath } : {});
  return db;
}

function workList(db) {
  const skip = options.retryNoCaptions ? "('fetched')" : "('fetched', 'no_captions')";
  let rows = db.prepare(`
    SELECT e.video_id, e.episode_number, e.title, e.publish_date, e.youtube_ids_json, e.primary_provider, e.caption_status
      FROM kryptospace_episodes e JOIN videos v ON v.video_id = e.video_id
     WHERE v.channel = ? AND e.caption_status NOT IN ${skip}
     ORDER BY e.publish_date ASC, e.episode_number ASC
  `).all(KRYPTOSPACE_CHANNEL);
  if (options.videoIds.length) rows = rows.filter((r) => options.videoIds.includes(r.video_id));
  if (options.limit) rows = rows.slice(0, options.limit);
  return rows.map((r) => ({ ...r, youtube_ids: JSON.parse(r.youtube_ids_json || '[]') }));
}

function setEpisode(db, videoId, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE kryptospace_episodes SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE video_id = ?`)
    .run(...keys.map((k) => fields[k]), videoId);
}

/**
 * One yt-dlp invocation for one YouTube copy.
 *
 * @returns {{outcome: 'fetched'|'no_captions'|'failed'|'throttled', detail: string, vtt?: string, language?: string}}
 */
function fetchOne(episodeId, youtubeId) {
  const base = path.join(TRANSCRIPTS_DIR, `${episodeId}.captions.kryptospace`);
  for (const lang of KRYPTOSPACE_CAPTION_LANGS) { try { fs.unlinkSync(`${base}.${lang}.vtt`); } catch { /* none */ } }
  const args = [
    '-3', '-m', 'yt_dlp', '--no-update',
    '--write-auto-subs', '--write-subs', '--skip-download',
    '--sub-lang', KRYPTOSPACE_CAPTION_LANGS.join(','),
    '--convert-subs', 'vtt',
    '--js-runtimes', 'node',
    '--extractor-args', 'youtube:player_client=visios',
    '-o', `${base}.%(ext)s`,
  ];
  const cookies = cookiesPath();
  if (cookies) args.push('--cookies', cookies);
  args.push(`https://www.youtube.com/watch?v=${youtubeId}`);

  const result = spawnSync(PY, args, { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' }, timeout: 5 * 60 * 1000 });
  const stdout = String(result.stdout || '');
  const stderr = String(result.stderr || '');
  const both = `${stdout}\n${stderr}`;

  if (THROTTLE_PATTERN.test(both)) return { outcome: 'throttled', detail: lastLine(both) };
  if (COOKIE_PATTERN.test(both)) return { outcome: 'failed', detail: `cookies: ${lastLine(both)}` };

  for (const lang of KRYPTOSPACE_CAPTION_LANGS) {
    const vtt = `${base}.${lang}.vtt`;
    if (fs.existsSync(vtt) && fs.statSync(vtt).size > 0) return { outcome: 'fetched', detail: '', vtt, language: lang };
  }

  const verdict = classifyCaptionFetch(stdout, stderr, false);
  // A "no captions" said while a PO token was missing is a failed REQUEST.
  if (verdict.permanent && !PO_TOKEN_PATTERN.test(both)) return { outcome: 'no_captions', detail: verdict.detail };
  return { outcome: 'failed', detail: PO_TOKEN_PATTERN.test(both) ? 'po_token: captions withheld, not absent' : verdict.detail };
}

function lastLine(text) {
  return String(text || '').trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || '';
}

function registerAsPrimary(db, episode, segments, relPath, language) {
  const checksum = crypto.createHash('md5').update(segments.map((s) => s.text).join('\n')).digest('hex');
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO video_transcripts (video_id, provider, language, transcript_path, segment_count, checksum, fetched_at)
      VALUES (?, 'youtube_auto', ?, ?, ?, ?, ?)
      ON CONFLICT(video_id) DO UPDATE SET provider = excluded.provider, language = excluded.language,
        transcript_path = excluded.transcript_path, segment_count = excluded.segment_count,
        checksum = excluded.checksum, fetched_at = excluded.fetched_at, updated_at = datetime('now')
    `).run(episode.video_id, language, relPath, segments.length, checksum, now);
    const transcriptId = Number(db.prepare('SELECT id FROM video_transcripts WHERE video_id = ?').get(episode.video_id).id);
    db.prepare('DELETE FROM transcript_segments WHERE transcript_id = ?').run(transcriptId);
    const insert = db.prepare(
      'INSERT INTO transcript_segments (transcript_id, video_id, segment_index, start_sec, end_sec, text, confidence) VALUES (?, ?, ?, ?, ?, ?, NULL)',
    );
    segments.forEach((s, i) => insert.run(transcriptId, episode.video_id, i, s.start_sec, s.end_sec, s.text));
    db.prepare(`UPDATE videos SET transcript_path = ?, transcript_segment_count = ?, transcript_fetched_at = ?, updated_at = ?
                 WHERE video_id = ?`).run(relPath, segments.length, now, now, episode.video_id);
    setEpisode(db, episode.video_id, { primary_provider: 'youtube_auto' });
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  }
}

function main() {
  const db = openCatalog();
  const work = workList(db);
  const summary = { candidates: work.length, fetched: 0, no_captions: 0, failed: 0, no_youtube: 0, registered_as_primary: 0, stopped: '', rows: [] };

  console.log(`[kryptospace-captions] ${work.length} episode(s) to fetch; ${options.delaySec}-${options.delaySec + options.jitterSec}s between YouTube requests`
    + `${cookiesPath() ? ', with cookies' : ', without cookies'}`);
  if (options.dryRun || !work.length) {
    if (options.dryRun) console.log('[kryptospace-captions] dry run: YouTube was not contacted.');
    db.close();
    if (options.json) console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const quiet = quietUntil();
  if (quiet && !options.ignoreQuiet) {
    db.close();
    console.error(`[kryptospace-captions] YouTube throttled this IP recently: quiet until ${clock(quiet)}. Not starting.`);
    process.exit(3);
  }
  const others = otherYtDlpProcesses();
  if (others > 0) {
    db.close();
    console.error(`[kryptospace-captions] ${others} other yt-dlp process(es) are running and share the YouTube budget. Not starting.`);
    process.exit(3);
  }

  const lock = takeDownloadLock(path.join(STATE_DIR, 'captions'));
  let firstRequest = true;
  try {
    for (const episode of work) {
      const label = `#${episode.episode_number} ${episode.publish_date}`;
      if (!episode.youtube_ids.length) {
        summary.no_youtube += 1;
        setEpisode(db, episode.video_id, { caption_status: 'no_youtube_match', caption_error: '' });
        continue;
      }

      let final = null;
      const verdicts = [];
      for (const youtubeId of episode.youtube_ids) {
        if (!firstRequest) sleepSync((options.delaySec + Math.random() * options.jitterSec) * 1000);
        firstRequest = false;
        const got = fetchOne(episode.video_id, youtubeId);
        verdicts.push(`${youtubeId}:${got.outcome}${got.detail ? `(${got.detail})` : ''}`);
        if (got.outcome === 'throttled') { final = { ...got, youtubeId }; break; }
        if (got.outcome === 'fetched') { final = { ...got, youtubeId }; break; }
      }

      if (final && final.outcome === 'throttled') {
        recordThrottle();
        const until = new Date(Date.now() + QUIET_MINUTES * 60000);
        setEpisode(db, episode.video_id, { caption_status: 'rate_limited', caption_error: final.detail.slice(0, 500) });
        summary.stopped = `throttled at ${label}: ${final.detail}`;
        console.error(`[kryptospace-captions] ${label} THROTTLED by YouTube -- stopping. No YouTube requests before ${clock(until)}.`);
        break;
      }

      if (final && final.outcome === 'fetched') {
        const segments = normalizeVtt(fs.readFileSync(final.vtt, 'utf8'));
        try { fs.unlinkSync(final.vtt); } catch { /* ignore */ }
        for (const lang of KRYPTOSPACE_CAPTION_LANGS) {
          try { fs.unlinkSync(path.join(TRANSCRIPTS_DIR, `${episode.video_id}.captions.kryptospace.${lang}.vtt`)); } catch { /* none */ }
        }
        if (!segments.length) {
          summary.failed += 1;
          setEpisode(db, episode.video_id, { caption_status: 'failed', caption_error: 'captions were empty' });
          continue;
        }
        const file = path.join(TRANSCRIPTS_DIR, `${episode.video_id}.captions.json`);
        fs.writeFileSync(file, JSON.stringify({
          video_id: episode.video_id, provider: 'youtube_auto', language: final.language,
          youtube_id: final.youtubeId, fetched_at: new Date().toISOString(), segments,
        }, null, 2), 'utf8');
        setEpisode(db, episode.video_id, {
          caption_status: 'fetched', caption_error: '', caption_youtube_id: final.youtubeId,
          caption_language: final.language, caption_path: rel(file), caption_segments: segments.length,
          caption_at: new Date().toISOString(),
        });
        // The fallback becomes the registered transcript only where no
        // speech-to-text (voice) transcript has been registered.
        const current = db.prepare('SELECT primary_provider FROM kryptospace_episodes WHERE video_id = ?').get(episode.video_id);
        if (!current || !isSttProvider(current.primary_provider)) {
          registerAsPrimary(db, episode, segments, rel(file), final.language);
          summary.registered_as_primary += 1;
        }
        summary.fetched += 1;
        summary.rows.push({ video_id: episode.video_id, youtube_id: final.youtubeId, language: final.language, segments: segments.length });
        console.log(`[kryptospace-captions] ${label} fetched ${final.language} from ${final.youtubeId}: ${segments.length} cues`);
        continue;
      }

      const allAbsent = verdicts.length && verdicts.every((v) => /:no_captions/.test(v));
      if (allAbsent) summary.no_captions += 1; else summary.failed += 1;
      setEpisode(db, episode.video_id, {
        caption_status: allAbsent ? 'no_captions' : 'failed',
        caption_error: verdicts.join(' | ').slice(0, 500),
      });
      console.log(`[kryptospace-captions] ${label} ${allAbsent ? 'no captions (YouTube said so on every copy)' : 'failed'}: ${verdicts.join(' | ')}`);
    }
  } finally {
    lock.release();
    db.close();
  }

  if (options.json) console.log(JSON.stringify(summary, null, 2));
  console.log(`[kryptospace-captions] fetched=${summary.fetched} no_captions=${summary.no_captions} failed=${summary.failed}`
    + ` no_youtube=${summary.no_youtube} registered_as_primary=${summary.registered_as_primary}${summary.stopped ? ' (STOPPED: throttled)' : ''}`);
  if (summary.stopped) process.exitCode = 3;
}

main();

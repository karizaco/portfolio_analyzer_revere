'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Transcribe KryptoSpace episodes with speech-to-text -- the PRIMARY route.
//
// WHY SPEECH-TO-TEXT, AND WHY DIARIZED
//
// Every score in this source is PER PERSON (the user's rule, 2026-12-03),
// and on KryptoSpace the calls are made by the guests: Adam Kracík's market
// analysis, the HOPIUM panel, Bybit's David Zábranský. YouTube's captions
// carry no speakers at all; a diarizing provider labels every utterance
// with a voice (0, 1, 2 ...), and src/kryptospace/speakers.js names the
// voices. So this route is the one that makes a per-person score possible,
// and it runs on the publisher's own MP3 from the RSS enclosure -- no
// YouTube request, so no YouTube throttling.
//
// THE PROVIDER is configuration (src/transcript/stt: STT_PROVIDERS, or
// `--stt-provider`): Deepgram, Speechmatics, Gladia, AssemblyAI, or
// Cloudflare's nova-3. A provider that cannot label speakers (Cloudflare's
// Whisper) is never used while the run is diarized.
//
// THE LANGUAGE IS `cs`, PER CALL. It selects the provider's ACOUSTIC MODEL;
// the wrong one produces almost no transcript, not a worse one.
//
// THE COST. 182 hours is about 10,900 minutes; `--dry-run` prints the
// minutes and every usable provider's estimate before a cent is spent.
//
// WHEN THE ACCOUNTS ARE EXHAUSTED. An account that refuses (credit or key)
// is skipped and the SAME episode moves to the next account, then to the
// next provider. When every provider has refused, the run STOPS and says
// so -- the remaining episodes keep their YouTube captions as the
// registered transcript (tools/fetchKryptospaceCaptions.js), and a later
// run picks them up where this one stopped.
//
// WHAT IT WRITES, per episode
//
//   data/video_pipeline/transcripts/<id>.json   the transcript (tracked; the record),
//                                               every segment with its `speaker`
//   video_transcripts + transcript_segments     the index and the segment cache
//                                               (replacing a caption transcript)
//   videos.transcript_*                         the catalog's own pointer
//   kryptospace_episodes.deepgram_*             the voice route's state (the columns keep
//                                               their old name; `primary_provider` says
//                                               which provider made the transcript)
//
// The MP3 is downloaded to data/video_pipeline/audio_kryptospace/ (untracked),
// checked against the feed's duration, down-mixed to 16 kHz mono for the
// upload, and deleted afterwards: the feed can always serve it again.
//
// Usage:
//   node tools/fetchKryptospaceTranscripts.js --dry-run
//   node tools/fetchKryptospaceTranscripts.js --limit 5
//   node tools/fetchKryptospaceTranscripts.js --video-id kryptospace_<uuid>[,kryptospace_<uuid>...]
//   node tools/fetchKryptospaceTranscripts.js --series hopium --limit 3
//   node tools/fetchKryptospaceTranscripts.js --stt-provider speechmatics,gladia --limit 2

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { attachSegments } = require('../src/transcript/segmentStore');
const { loadEnv } = require('../src/transcript/loadEnv');
const { extractAudio } = require('../src/transcript/stt/audio');
const stt = require('../src/transcript/stt');
const { assertCatalogAcceptsProviders } = require('../src/transcript/stt/catalogProviders');
const { downloadTo, progressLine } = require('../src/media/httpDownload');
const { ensureFreeSpace, probeAudio, takeDownloadLock } = require('../src/asym/mediaStore');
const { KRYPTOSPACE_CHANNEL, KRYPTOSPACE_LANGUAGE } = require('../src/kryptospace/channel');

loadEnv();

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const SCHEMA_PATH = path.join(ROOT, 'data', 'db', 'schema.sql');
const TRANSCRIPTS_DIR = process.env.KRYPTOSPACE_TRANSCRIPTS_DIR
  || path.join(ROOT, 'data', 'video_pipeline', 'transcripts');
const AUDIO_DIR = process.env.KRYPTOSPACE_AUDIO_DIR
  || path.join(ROOT, 'data', 'video_pipeline', 'audio_kryptospace');

/**
 * The run's speech-to-text state: an account that refuses is skipped for the
 * rest of the run and the SAME episode is retried on the next account, then
 * the next provider; the run stops only when every provider has refused.
 * See src/transcript/stt/index.js.
 */
const STT_STATE = stt.createRunState((line) => console.error(`[kryptospace-stt] ${line}`));

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? path.resolve(readFlag('--db')) : DEFAULT_DB_PATH,
  segmentsPath: readFlag('--segments-db') ? path.resolve(readFlag('--segments-db')) : '',
  limit: Number(readFlag('--limit')) || 0,
  videoIds: (readFlag('--video-id') || '').split(',').map((s) => s.trim()).filter(Boolean),
  series: readFlag('--series') || '',
  order: readFlag('--order') === 'newest' ? 'DESC' : 'ASC',
  diarize: !argv.includes('--no-diarize'),
  sttProviders: readFlag('--stt-provider') || '',
  // Podcast hosts can insert ads, so the file may differ from the feed's
  // stated duration by more than the 2% the video pipeline allows.
  durationTolerance: Number(readFlag('--duration-tolerance')) || 0.05,
  pauseMs: Number(readFlag('--pause-ms')) || 2000,
  keepAudio: argv.includes('--keep-audio'),
  force: argv.includes('--force'),
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function rel(absolute) {
  return path.relative(ROOT, absolute).replace(/\\/g, '/');
}

function openCatalog() {
  const db = new DatabaseSync(options.dbPath);
  db.exec('PRAGMA busy_timeout = 30000');
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  attachDerived(db);
  attachSegments(db, options.segmentsPath ? { segmentsPath: options.segmentsPath } : {});
  return db;
}

/**
 * The episodes still to transcribe.
 *
 * @param {DatabaseSync} db
 * @returns {Array<object>}
 */
function workList(db) {
  const params = [KRYPTOSPACE_CHANNEL];
  let sql = `
    SELECT e.video_id, e.episode_number, e.title, e.publish_date, e.series, e.kind,
           e.duration_sec, e.enclosure_url, e.enclosure_bytes, e.deepgram_status
      FROM kryptospace_episodes e JOIN videos v ON v.video_id = e.video_id
     WHERE v.channel = ? AND e.enclosure_url <> ''`;
  if (!options.force) sql += " AND e.deepgram_status <> 'transcribed'";
  if (options.series) { sql += ' AND e.series = ?'; params.push(options.series); }
  sql += ` ORDER BY e.publish_date ${options.order}, e.episode_number ${options.order}`;
  let rows = db.prepare(sql).all(...params);
  if (options.videoIds.length) rows = rows.filter((r) => options.videoIds.includes(r.video_id));
  if (options.limit) rows = rows.slice(0, options.limit);
  return rows;
}

function setEpisode(db, videoId, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE kryptospace_episodes SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE video_id = ?`)
    .run(...keys.map((k) => fields[k]), videoId);
}

/**
 * Record the transcript: the index row, the segment cache, the catalog's
 * own pointer and the episode's route state. ONE transaction, so a crash
 * cannot leave the index pointing at segments that are not there.
 */
function registerTranscript(db, episode, segments, filePath, meta) {
  const relPath = rel(filePath);
  const checksum = crypto.createHash('md5').update(segments.map((s) => s.text || '').join('\n')).digest('hex');
  const confidences = segments.map((s) => s.confidence).filter((c) => Number.isFinite(c));
  const quality = confidences.length ? confidences.reduce((a, b) => a + b, 0) / confidences.length : null;
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO video_transcripts (video_id, provider, language, transcript_path, segment_count, quality_score, checksum, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(video_id) DO UPDATE SET
        provider = excluded.provider, language = excluded.language, transcript_path = excluded.transcript_path,
        segment_count = excluded.segment_count, quality_score = excluded.quality_score, checksum = excluded.checksum,
        fetched_at = excluded.fetched_at, updated_at = datetime('now')
    `).run(episode.video_id, meta.provider, meta.language, relPath, segments.length, quality, checksum, now);
    const transcriptId = Number(db.prepare('SELECT id FROM video_transcripts WHERE video_id = ?').get(episode.video_id).id);

    // A re-run, or a speech-to-text transcript replacing the caption one,
    // must not leave the old segments beside the new ones.
    db.prepare('DELETE FROM transcript_segments WHERE transcript_id = ?').run(transcriptId);
    const insert = db.prepare(
      'INSERT INTO transcript_segments (transcript_id, video_id, segment_index, start_sec, end_sec, text, confidence) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    segments.forEach((s, i) => insert.run(transcriptId, episode.video_id, i, s.start_sec, s.end_sec, s.text,
      s.confidence == null ? null : s.confidence));

    db.prepare(`UPDATE videos SET transcript_path = ?, transcript_segment_count = ?, transcript_fetched_at = ?, updated_at = ?
                 WHERE video_id = ?`).run(relPath, segments.length, now, now, episode.video_id);

    setEpisode(db, episode.video_id, {
      deepgram_status: 'transcribed',
      deepgram_error: '',
      deepgram_path: relPath,
      deepgram_segments: segments.length,
      deepgram_speakers: meta.speakers,
      deepgram_model: meta.model || '',
      deepgram_at: now,
      audio_bytes: meta.audioBytes,
      audio_duration_sec: meta.audioDuration,
      primary_provider: meta.provider,
    });
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  }
}

function safeUnlink(file) {
  try { fs.unlinkSync(file); } catch { /* gone already */ }
}

async function transcribeEpisode(db, episode, summary) {
  const label = `#${episode.episode_number} ${episode.publish_date} ${episode.video_id}`;
  const mp3 = path.join(AUDIO_DIR, `${episode.video_id}.mp3`);
  const partial = `${mp3}.part`;
  const upload = path.join(AUDIO_DIR, `${episode.video_id}.16k.mp3`);

  const space = ensureFreeSpace(AUDIO_DIR, Number(episode.enclosure_bytes || 0) * 2);
  if (!space.ok) throw Object.assign(new Error(`not enough disk space: ${space.reason}`), { stopRun: true });

  // 1. The publisher's MP3, resumable.
  if (!fs.existsSync(mp3)) {
    await downloadTo(episode.enclosure_url, partial, {
      headers: { 'User-Agent': 'Mozilla/5.0 (podcast-catalog)' },
      onProgress: options.json ? null : (info) => console.log(progressLine(`[kryptospace-stt] ${label}`, info)),
    });
    fs.renameSync(partial, mp3);
  }

  // 2. Is it all of it? A truncated MP3 still decodes, and a provider would
  //    transcribe it without complaint -- only the length gives it away.
  const probe = probeAudio(mp3);
  const expected = Number(episode.duration_sec) || 0;
  if (!probe || !probe.duration) throw new Error('the MP3 has no measurable audio stream');
  if (expected > 0) {
    const ratio = probe.duration / expected;
    if (ratio < 1 - options.durationTolerance || ratio > 1 + options.durationTolerance) {
      safeUnlink(mp3);
      throw new Error(`duration mismatch: ${probe.duration.toFixed(1)}s against the feed's ${expected}s`);
    }
  }

  // 3. 16 kHz mono for the upload -- a quarter of the bytes, the rate the
  //    providers recommend for speech.
  const extracted = extractAudio(mp3, upload);
  if (!extracted.ok) throw new Error(`audio down-mix failed: ${extracted.error}`);

  // 4. Speech-to-text, on the first provider and account that still has credit.
  const result = await stt.transcribe(upload, {
    language: KRYPTOSPACE_LANGUAGE,
    diarize: options.diarize,
    providers: options.sttProviders,
    state: STT_STATE,
    durationSec: probe.duration,
  });
  if (!result.ok) {
    const error = new Error(result.error || 'speech-to-text failed');
    // Every provider refused: that is the accounts, not this episode.
    if (result.allExhausted) error.stopRun = true;
    error.status = result.status;
    throw error;
  }
  const keyLabel = `${result.provider}:${result.keyName}`;
  summary.by_key[keyLabel] = (summary.by_key[keyLabel] || 0) + 1;
  const segments = result.segments;
  if (!segments.length) throw new Error(`${result.provider} returned no speech`);
  const speakers = new Set(segments.map((s) => s.speaker).filter((s) => s !== undefined)).size;

  // 5. The record, then the index.
  fs.mkdirSync(TRANSCRIPTS_DIR, { recursive: true });
  const filePath = path.join(TRANSCRIPTS_DIR, `${episode.video_id}.json`);
  fs.writeFileSync(filePath, JSON.stringify({
    video_id: episode.video_id,
    provider: result.provider,
    language: result.language || KRYPTOSPACE_LANGUAGE,
    model: result.model || '',
    diarize: Boolean(result.diarize),
    fetched_at: new Date().toISOString(),
    source: { enclosure_url: episode.enclosure_url, audio_duration_sec: Number(probe.duration.toFixed(3)) },
    segments,
  }, null, 2), 'utf8');
  registerTranscript(db, episode, segments, filePath, {
    provider: result.provider,
    language: result.language || KRYPTOSPACE_LANGUAGE,
    model: result.model,
    speakers,
    audioBytes: fs.statSync(mp3).size,
    audioDuration: Number(probe.duration.toFixed(3)),
  });

  if (!options.keepAudio) { safeUnlink(mp3); safeUnlink(upload); } else safeUnlink(upload);

  summary.transcribed += 1;
  summary.minutes += probe.duration / 60;
  summary.rows.push({ video_id: episode.video_id, episode: episode.episode_number, provider: result.provider, segments: segments.length, speakers });
  console.log(`[kryptospace-stt] ${label} transcribed by ${result.provider} ${result.model || ''}: ${segments.length} segments, ${speakers} speaker(s)`);
}

async function main() {
  const db = openCatalog();
  const work = workList(db);
  const minutes = work.reduce((s, e) => s + (Number(e.duration_sec) || 0), 0) / 60;
  const resolved = stt.resolveProviderChain({
    requested: options.sttProviders,
    needDiarize: options.diarize,
    language: KRYPTOSPACE_LANGUAGE,
  });
  const summary = {
    candidates: work.length,
    minutes_planned: Math.round(minutes),
    providers: resolved.chain,
    skipped_providers: resolved.skipped,
    estimate_usd: resolved.chain.map((name) => ({
      provider: name,
      usd_per_hour: stt.APPROX_USD_PER_HOUR[name],
      usd: Number(((minutes / 60) * stt.APPROX_USD_PER_HOUR[name]).toFixed(2)),
    })),
    diarize: options.diarize,
    transcribed: 0,
    failed: 0,
    stopped: '',
    minutes: 0,
    by_key: {},
    rows: [],
    failures: [],
  };

  console.log(`[kryptospace-stt] ${work.length} episode(s), ${summary.minutes_planned} min of audio`
    + `${options.diarize ? ' (diarized)' : ''}`);
  console.log(`[kryptospace-stt] ${stt.describeChain(resolved)}`);
  for (const estimate of summary.estimate_usd) {
    console.log(`[kryptospace-stt]   ${estimate.provider}: about $${estimate.usd} at ~$${estimate.usd_per_hour}/h (approximate list price, 2026-12-12)`);
  }

  if (options.dryRun || !work.length) {
    if (options.dryRun) console.log('[kryptospace-stt] dry run: nothing was downloaded or transcribed.');
    db.close();
    if (options.json) console.log(JSON.stringify(summary, null, 2));
    return;
  }
  if (!resolved.chain.length) {
    db.close();
    console.error('[kryptospace-stt] no speech-to-text provider can do this run (.env: DEEPGRAM_API_KEY, SPEECHMATICS_API_KEY,'
      + ' GLADIA_API_KEY, ASSEMBLYAI_API_KEY ...; see .env.example).');
    process.exit(1);
  }
  // A transcript the catalog would refuse is never paid for.
  assertCatalogAcceptsProviders(db, resolved.chain);

  const lock = takeDownloadLock(AUDIO_DIR);
  try {
    for (const episode of work) {
      try {
        await transcribeEpisode(db, episode, summary);
      } catch (error) {
        summary.failed += 1;
        const message = error && error.message ? error.message : String(error);
        summary.failures.push({ video_id: episode.video_id, error: message });
        setEpisode(db, episode.video_id, {
          deepgram_status: error.stopRun && error.status ? 'limit' : 'failed',
          deepgram_error: message.slice(0, 500),
        });
        console.error(`[kryptospace-stt] #${episode.episode_number} ${episode.video_id} failed: ${message}`);
        if (error.stopRun) {
          summary.stopped = message;
          console.error('[kryptospace-stt] STOPPING: every speech-to-text provider refused (credit or key), or the disk is full --'
            + ' not this episode. Add an account (e.g. DEEPGRAM_API_KEY_2, SPEECHMATICS_API_KEY ...) in .env and re-run;'
            + ' it resumes where it stopped. The YouTube captions stay the registered transcript meanwhile.');
          break;
        }
      }
      await sleep(options.pauseMs);
    }
  } finally {
    lock.release();
    db.close();
  }

  summary.minutes = Math.round(summary.minutes);
  if (options.json) console.log(JSON.stringify(summary, null, 2));
  console.log(`[kryptospace-stt] transcribed=${summary.transcribed} failed=${summary.failed}`
    + ` minutes=${summary.minutes}${summary.stopped ? ' (STOPPED)' : ''}`);
  if (summary.stopped) process.exitCode = 3;
}

main().catch((error) => {
  console.error(`[kryptospace-stt] failed: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
});

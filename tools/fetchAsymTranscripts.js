'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Transcribe the video of a free AsymTrading post with speech-to-text.
//
// WHY SPEECH-TO-TEXT IS NOT OPTIONAL HERE
//
// Every other transcript source in this project can fall back on YouTube's
// own auto-captions. This one cannot: the video is served from Substack's
// Mux CDN, not from YouTube, and Mux's assets carry
// `CLOSED-CAPTIONS=NONE` -- there are no captions to fetch. So there is
// exactly one path to a transcript, and it costs money. The provider is
// configuration (src/transcript/stt: STT_PROVIDERS, or `--stt-provider`).
//
// THE LANGUAGE IS `en`, AND IT IS A HARD FILTER
//
// The shared default is `cs` because the Sevcik channel is Czech. The
// language selects the ACOUSTIC MODEL, so pointing the Czech model at
// English audio produces no transcript rather than a bad one. The
// default is overridden per call.
//
// THE COST
//
// Deepgram nova-2 is roughly $0.0043 per minute of audio. The 24 free
// posts carry 16.8 hours of audio, so a full run is on the order of
// $4.30 (the other providers' approximate prices are in
// src/transcript/stt/providers.js). The audio is uploaded to the
// provider, which is a deliberate consequence of using a hosted
// transcription service.
//
// THE AUDIO-ONLY PATH
//
// The downloader has a mode that keeps only the audio -- a 16 kHz mono MP3
// of the whole free corpus is about 360 MB, against 8.51 GB of video --
// and the source's audio is then ALREADY in the shape the providers want.
// So when the media row says the file is an MP3, it is sent as it is, with
// no extraction step at all. When it says MP4, the audio is extracted
// first, and the extraction is temporary.
//
// WHAT IT WRITES
//
//   data/video_pipeline/transcripts/asym_<post_id>.json   the transcript
//   video_transcripts                                    the catalog row
//   transcript_segments                                  the segment rows
//   asym_media.transcript_path / segment_count           the join columns
//
// The transcript JSON is written in the SAME shape as every other
// transcript in the project, so the extractors' disk-registration path
// works on it unchanged.
//
// Usage:
//   node tools/fetchAsymTranscripts.js
//   node tools/fetchAsymTranscripts.js --limit 1
//   node tools/fetchAsymTranscripts.js --video-id asym_222466781
//   node tools/fetchAsymTranscripts.js --dry-run
//   node tools/fetchAsymTranscripts.js --json

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');

const { loadEnv } = require('../src/transcript/loadEnv');
const { extractAudio } = require('../src/transcript/stt/audio');
const stt = require('../src/transcript/stt');
const { assertCatalogAcceptsProviders } = require('../src/transcript/stt/catalogProviders');
const { attachSegments } = require('../src/transcript/segmentStore');
const { ASYM_MEDIA_STATUS, ensureAsymMediaSchema } = require('../src/asym/mediaStore');

// The credentials live in .env, which is gitignored. An environment
// variable that is already set wins over the file.
loadEnv();

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const SCHEMA_PATH = path.join(ROOT, 'data', 'db', 'schema.sql');
const TRANSCRIPTS_DIR = path.join(ROOT, 'data', 'video_pipeline', 'transcripts');
const AUDIO_DIR = path.join(ROOT, 'data', 'video_pipeline', 'audio_asym');

/**
 * The language of the source.
 *
 * AsymTrading's Market Pulse is English. It is passed per call rather
 * than set in the environment, because the environment default is `cs`
 * for the Czech channel and this process must not inherit it.
 */
const ASYM_LANGUAGE = 'en';

const argv = process.argv.slice(2);
const options = {
  limit: Number(readFlag(argv, '--limit')) || 0,
  videoId: readFlag(argv, '--video-id') || '',
  json: argv.includes('--json'),
  dryRun: argv.includes('--dry-run'),
  force: argv.includes('--force'),
  keepAudio: argv.includes('--keep-audio'),
  // The run's own speech-to-text order (overrides STT_PROVIDERS).
  sttProviders: readFlag(argv, '--stt-provider') || '',
};

/**
 * Read a flag's value.
 *
 * @param {string[]} args
 * @param {string} name
 * @returns {string|null}
 */
function readFlag(args, name) { return readFlagFrom(args, name); }


/**
 * Open the catalog with the segments database attached.
 *
 * @returns {DatabaseSync}
 */
function openCatalog() {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`No SQLite at ${DB_PATH}. Run 'npm run video:init' first.`);
  }
  const db = new DatabaseSync(DB_PATH);
  attachDerived(db);
  db.exec('PRAGMA busy_timeout = 30000');
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  attachSegments(db);
  return db;
}

/**
 * The posts whose media is on disk and ready to transcribe.
 *
 * @param {DatabaseSync} db
 * @returns {Array<object>}
 */
function workList(db) {
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT p.video_id, p.post_id, p.slug, p.title, p.upload_date, p.series,
             m.kind AS media_kind, m.file_path, m.file_bytes, m.duration_sec,
             m.status AS media_status,
             m.transcript_path AS already_transcribed,
             (SELECT COUNT(*) FROM video_transcripts t WHERE t.video_id = p.video_id) AS transcript_rows
        FROM asym_posts p
        JOIN asym_media m ON m.video_id = p.video_id
             AND m.kind = (SELECT k.kind FROM asym_media k
                            WHERE k.video_id = p.video_id AND k.status = ?
                            ORDER BY CASE k.kind WHEN 'audio' THEN 0 ELSE 1 END LIMIT 1)
       WHERE m.status = ?
       ORDER BY p.upload_date ASC, p.video_id ASC
    `).all(ASYM_MEDIA_STATUS.DOWNLOADED, ASYM_MEDIA_STATUS.DOWNLOADED);
  } catch {
    return [];
  }

  return rows.filter((row) => {
    if (options.videoId && row.video_id !== options.videoId) return false;
    // A post that already has a transcript row is done, unless the caller
    // insists. The transcript is not cheap, so the default is to skip.
    if (!options.force && Number(row.transcript_rows) > 0) return false;
    return true;
  });
}

/**
 * Write the transcript JSON.
 *
 * The shape is the project's: `{provider, model, language, fetched_at, segments}`.
 * The extractors' disk-registration reads exactly this, so a transcript
 * written here is picked up by the same code path as a YouTube one.
 *
 * @param {object} post
 * @param {Array<object>} segments
 * @param {{provider: string, model?: string, language?: string}} made - what made it
 * @returns {string} the path written
 */
function writeTranscriptJson(post, segments, made) {
  fs.mkdirSync(TRANSCRIPTS_DIR, { recursive: true });
  const filePath = path.join(TRANSCRIPTS_DIR, `${post.video_id}.json`);
  const body = {
    video_id: post.video_id,
    provider: made.provider,
    model: made.model || '',
    language: made.language || ASYM_LANGUAGE,
    fetched_at: new Date().toISOString(),
    segments,
  };
  fs.writeFileSync(filePath, JSON.stringify(body, null, 2), 'utf8');
  return filePath;
}

/**
 * Record the transcript in the catalog and in the segment store.
 *
 * @param {DatabaseSync} db
 * @param {object} post
 * @param {Array<object>} segments
 * @param {string} filePath
 * @param {{provider: string, language?: string}} made - what made it
 * @returns {number} the transcript id
 */
function registerTranscript(db, post, segments, filePath, made) {
  const relPath = path.relative(ROOT, filePath).replace(/\\/g, '/');
  const textBlob = segments.map((segment) => segment.text || '').join('\n');
  const checksum = crypto.createHash('md5').update(textBlob).digest('hex');
  const fetchedAt = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO video_transcripts (video_id, provider, language, transcript_path, segment_count, checksum, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(video_id) DO UPDATE SET
        provider = excluded.provider,
        language = excluded.language,
        transcript_path = excluded.transcript_path,
        segment_count = excluded.segment_count,
        checksum = excluded.checksum,
        fetched_at = excluded.fetched_at,
        updated_at = datetime('now')
    `).run(post.video_id, made.provider, made.language || ASYM_LANGUAGE, relPath, segments.length, checksum, fetchedAt);

    const transcriptId = Number(
      db.prepare('SELECT id FROM video_transcripts WHERE video_id = ?').get(post.video_id).id,
    );

    // A re-run replaces the segments rather than adding to them: the
    // transcript id is the same, and the old rows would otherwise
    // duplicate every sentence.
    db.prepare('DELETE FROM transcript_segments WHERE transcript_id = ?').run(transcriptId);

    const insertSegment = db.prepare(
      'INSERT INTO transcript_segments (transcript_id, video_id, segment_index, start_sec, end_sec, text, confidence) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    segments.forEach((segment, index) => {
      insertSegment.run(
        transcriptId,
        post.video_id,
        index,
        Number(segment.start_sec) || 0,
        Number(segment.end_sec) || 0,
        String(segment.text || ''),
        segment.confidence == null ? null : Number(segment.confidence),
      );
    });

    db.prepare(`
      UPDATE asym_media
         SET transcript_path = ?, segment_count = ?, transcribed_at = ?, updated_at = datetime('now')
       WHERE video_id = ? AND kind = ?
    `).run(relPath, segments.length, fetchedAt, post.video_id, post.media_kind || 'video');

    db.exec('COMMIT');
    return transcriptId;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }
}

async function main() {
  if (!fs.existsSync(DB_PATH)) {
    console.error(`No SQLite at ${DB_PATH}. Run 'npm run video:init' first.`);
    process.exit(1);
  }
  const resolved = stt.resolveProviderChain({ requested: options.sttProviders, language: ASYM_LANGUAGE });
  if (!options.dryRun && !resolved.chain.length) {
    console.error(`[asym-transcripts] no speech-to-text provider is configured -- ${stt.describeChain(resolved)}`);
    console.error('[asym-transcripts] Add a key to .env (see .env.example).');
    process.exit(1);
  }

  const db = openCatalog();
  ensureAsymMediaSchema(db);
  // A transcript the catalog would refuse is never paid for.
  if (!options.dryRun) assertCatalogAcceptsProviders(db, resolved.chain);
  console.log(`[asym-transcripts] ${stt.describeChain(resolved)}`);
  const sttState = stt.createRunState((line) => console.error(`[asym-transcripts] ${line}`));
  let work = workList(db);
  if (options.limit) work = work.slice(0, options.limit);

  const summary = {
    command: ['fetchAsymTranscripts.js', ...argv],
    candidates: work.length,
    transcribed: 0,
    skipped: 0,
    failed: 0,
    segments: 0,
    rows: [],
  };

  if (!work.length) {
    console.log('[asym-transcripts] nothing to do: no downloaded media without a transcript.');
    db.close();
    if (options.json) console.log(JSON.stringify(summary, null, 2));
    return;
  }

  for (const post of work) {
    const label = `${post.upload_date} ${post.video_id}`;
    const videoPath = path.join(ROOT, post.file_path || '');

    if (!fs.existsSync(videoPath)) {
      summary.failed += 1;
      console.error(`[asym-transcripts] ${label} media not found: ${post.file_path}`);
      continue;
    }

    if (options.dryRun) {
      summary.rows.push({
        video_id: post.video_id,
        upload_date: post.upload_date,
        media: post.file_path,
        duration_sec: post.duration_sec,
        action: 'would-transcribe',
      });
      console.log(`[asym-transcripts] ${label} would transcribe ${post.file_path}`
        + ` (${Math.round(Number(post.duration_sec) || 0)}s)`);
      continue;
    }

    // An audio-only download IS the speech-to-text input already, so there
    // is nothing to extract. A video download has to be extracted first.
    const isAudio = String(post.media_kind || '') === 'audio';
    const audioPath = isAudio ? videoPath : path.join(AUDIO_DIR, `${post.video_id}.mp3`);
    try {
      let audio = { ok: true, path: audioPath };
      if (!isAudio) {
        audio = extractAudio(videoPath, audioPath);
        if (!audio.ok) {
          summary.failed += 1;
          console.error(`[asym-transcripts] ${label} audio extraction failed: ${audio.error}`);
          continue;
        }
      }

      const result = await stt.transcribe(audio.path, {
        language: ASYM_LANGUAGE,
        providers: options.sttProviders,
        state: sttState,
        durationSec: Number(post.duration_sec) || undefined,
      });
      if (!result.ok) {
        summary.failed += 1;
        console.error(`[asym-transcripts] ${label} transcription failed: ${result.error}`);
        // Every provider out of credit is the accounts, not this post.
        if (result.allExhausted) {
          console.error('[asym-transcripts] stopping: every speech-to-text provider is out of credit or refused the key.');
          break;
        }
        continue;
      }

      const segments = result.segments;
      if (!segments.length) {
        summary.failed += 1;
        console.error(`[asym-transcripts] ${label} transcription by ${result.provider} produced no segments`);
        continue;
      }

      const made = { provider: result.provider, model: result.model, language: result.language };
      const filePath = writeTranscriptJson(post, segments, made);
      registerTranscript(db, post, segments, filePath, made);

      // Only the EXTRACTED audio is temporary. An audio-only download is
      // the artifact, and deleting it would mean re-downloading to
      // re-transcribe.
      if (!isAudio && !options.keepAudio) {
        try { fs.unlinkSync(audio.path); } catch { /* ignore */ }
      }

      summary.transcribed += 1;
      summary.segments += segments.length;
      summary.rows.push({
        video_id: post.video_id,
        upload_date: post.upload_date,
        transcript: path.relative(ROOT, filePath).replace(/\\/g, '/'),
        provider: result.provider,
        segments: segments.length,
        action: 'transcribed',
      });
      console.log(`[asym-transcripts] ${label} transcribed by ${result.provider}: ${segments.length} segment(s)`);
    } catch (error) {
      summary.failed += 1;
      console.error(`[asym-transcripts] ${label} failed: ${error && error.message ? error.message : error}`);
    }
  }

  db.close();

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`[asym-transcripts] transcribed=${summary.transcribed} failed=${summary.failed}`
    + ` segments=${summary.segments}`);
  if (options.dryRun) console.log('[asym-transcripts] dry run: nothing was transcribed.');
}

main().catch((error) => {
  console.error(`[asym-transcripts] failed: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
});
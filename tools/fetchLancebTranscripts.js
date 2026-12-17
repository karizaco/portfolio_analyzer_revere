'use strict';

/**
 * Transcribe Lance Breitstein videos, a pilot of the phase-4 tool.
 *
 * The audio is a paid course. The transcripts are the corpus and are tracked,
 * in data/video_pipeline/transcripts/, the same place as Komar's; the audio is
 * a byproduct and is deleted after every request.
 *
 *   node tools/fetchLancebTranscripts.js --dry-run --only-ids <id>
 *   node tools/fetchLancebTranscripts.js --stt-provider assemblyai,speechmatics --only-ids <id1>,<id2>
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { DERIVED_DB_PATH } = require('../src/db/derivedStore');
const { readFlag } = require('../src/io/readFlags');
const { lancebSourceDir } = require('../src/lancebreitstein/channel');
const { loadEnv } = require('../src/transcript/loadEnv');
const { extractAudio } = require('../src/transcript/stt/audio');
const stt = require('../src/transcript/stt');
const { transcriptChecksum } = require('../src/transcript/transcriptNormalize');

const ROOT = path.resolve(__dirname, '..');
const TRANSCRIPTS_DIR = path.join(ROOT, 'data', 'video_pipeline', 'transcripts');
const AUDIO_DIR = path.join(ROOT, 'data', 'lanceb_work', 'audio');
const LANGUAGE = 'en';

function parseArgs(argv) {
  return {
    dryRun: argv.includes('--dry-run'),
    force: argv.includes('--force'),
    keepAudio: argv.includes('--keep-audio'),
    limit: Number(readFlag(argv, '--limit')) || 0,
    onlyIds: String(readFlag(argv, '--only-ids') || '').split(',').map((id) => id.trim()).filter(Boolean),
    sourceDir: lancebSourceDir({ sourceDir: readFlag(argv, '--source-dir') }),
    sttProviders: readFlag(argv, '--stt-provider') || '',
  };
}

function listVideos(db, options) {
  const rows = db.prepare(`
    SELECT video_id, kind, title, duration_sec, rel_path
    FROM lanceb_videos
    WHERE duplicate_of = ''
    ORDER BY duration_sec ASC, video_id ASC
  `).all();
  const wanted = new Set(options.onlyIds);
  const missing = options.onlyIds.filter((id) => !rows.some((row) => row.video_id === id));
  if (missing.length) throw new Error(`Unknown video id(s): ${missing.join(', ')}`);
  const selected = (wanted.size ? rows.filter((row) => wanted.has(row.video_id)) : rows)
    .filter((row) => options.force || !fs.existsSync(path.join(TRANSCRIPTS_DIR, `${row.video_id}.json`)));
  return options.limit > 0 ? selected.slice(0, options.limit) : selected;
}

async function transcribeVideo(video, options, sttState) {
  const mediaPath = path.resolve(options.sourceDir, ...String(video.rel_path).split(/[\\/]/));
  if (!fs.existsSync(mediaPath)) return { ok: false, video_id: video.video_id, error: 'media not found' };

  const audioPath = path.join(AUDIO_DIR, `${video.video_id}.mp3`);
  const extracted = extractAudio(mediaPath, audioPath);
  if (!extracted.ok) return { ok: false, video_id: video.video_id, error: extracted.error };

  try {
    const result = await stt.transcribe(audioPath, {
      durationSec: Number(video.duration_sec) || undefined,
      language: LANGUAGE,
      providers: options.sttProviders,
      state: sttState,
    });
    if (!result.ok) return { ok: false, video_id: video.video_id, error: result.error, stopRun: Boolean(result.allExhausted) };
    if (!result.segments.length) {
      return { ok: false, video_id: video.video_id, error: `no segments from ${result.provider}` };
    }

    const covered = result.segments.reduce((max, segment) => Math.max(max, Number(segment.end_sec) || 0), 0);
    const duration = Number(video.duration_sec || 0);
    // A transcript that covers a sliver of the video is a failed request,
    // not a result: Speechmatics returned 5 seconds of a 3-hour stream.
    if (duration > 0 && covered < duration * 0.9) {
      return {
        error: `${result.provider} covered ${Math.round(covered)}s of ${Math.round(duration)}s`,
        ok: false,
        video_id: video.video_id,
      };
    }
    // Coverage is the TIME SPAN, so ten words spread over ten minutes would
    // pass it. Density is the second check: the lowest rate in the corpus is
    // 113 words a minute, and speech under 60 a minute is a failed request.
    const words = result.segments.reduce(
      (count, segment) => count + String(segment.text || '').split(/\s+/).filter(Boolean).length,
      0,
    );
    const wordsPerMinute = duration > 0 ? words / (duration / 60) : 0;
    if (duration > 0 && wordsPerMinute < 60) {
      return {
        error: `${result.provider} returned ${words} words for ${Math.round(duration / 60)} minutes`,
        ok: false,
        video_id: video.video_id,
      };
    }
    const record = {
      channel: 'lancebreitstein',
      checksum: transcriptChecksum(result.segments),
      covered_sec: Math.round(covered),
      duration_sec: Number(video.duration_sec || 0),
      fetched_at: new Date().toISOString(),
      kind: video.kind,
      language: result.language || LANGUAGE,
      model: result.model || '',
      provider: result.provider,
      segment_count: result.segments.length,
      segments: result.segments,
      title: video.title || '',
      video_id: video.video_id,
      word_count: words,
    };
    fs.mkdirSync(TRANSCRIPTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(TRANSCRIPTS_DIR, `${video.video_id}.json`), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    return {
      covered_sec: record.covered_sec,
      minutes: Number(video.duration_sec || 0) / 60,
      ok: true,
      provider: result.provider,
      segments: result.segments.length,
      video_id: video.video_id,
    };
  } finally {
    if (!options.keepAudio) {
      try { fs.unlinkSync(audioPath); } catch { /* best effort */ }
    }
  }
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  loadEnv();
  const db = new DatabaseSync(DERIVED_DB_PATH, { readOnly: true });
  let videos;
  try {
    videos = listVideos(db, options);
  } finally {
    db.close();
  }

  const minutes = videos.reduce((sum, video) => sum + Number(video.duration_sec || 0) / 60, 0);
  const resolved = stt.resolveProviderChain({ language: LANGUAGE, requested: options.sttProviders });
  const plan = {
    minutes: Math.round(minutes * 10) / 10,
    providers: resolved.chain,
    selected: videos.length,
    selected_cost_usd_by_provider: Object.fromEntries(resolved.chain.map((name) => [
      name,
      Number(((minutes / 60) * stt.APPROX_USD_PER_HOUR[name]).toFixed(2)),
    ])),
    skipped_providers: resolved.skipped,
    videos: videos.map(({ duration_sec, kind, video_id }) => ({ video_id, kind, minutes: Math.round(duration_sec / 60 * 10) / 10 })),
  };
  if (options.dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return 0;
  }
  if (!resolved.chain.length) {
    console.error(`no speech-to-text provider is configured -- ${stt.describeChain(resolved)}`);
    return 1;
  }

  const summary = { ...plan, failed: 0, failures: [], transcribed: 0 };
  const sttState = stt.createRunState((line) => console.error(`[lanceb-transcripts] ${line}`));
  for (const video of videos) {
    const outcome = await transcribeVideo(video, options, sttState);
    if (outcome.ok) {
      summary.transcribed += 1;
      console.log(`[${summary.transcribed}/${videos.length}] ${video.video_id}: ${outcome.provider}, ${outcome.segments} segments, ${outcome.covered_sec}s covered of ${Math.round(video.duration_sec)}s`);
    } else {
      summary.failed += 1;
      summary.failures.push({ error: outcome.error, video_id: video.video_id });
      console.log(`[failed] ${video.video_id}: ${outcome.error}`);
      if (outcome.stopRun) {
        console.log('stopping: every speech-to-text provider is out of credit or refused the key');
        break;
      }
    }
  }
  console.log(JSON.stringify({ failed: summary.failed, failures: summary.failures, transcribed: summary.transcribed }));
  return summary.failed ? 1 : 0;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(error && error.stack ? error.stack : String(error));
    process.exitCode = 1;
  });
}

module.exports = { listVideos, parseArgs };

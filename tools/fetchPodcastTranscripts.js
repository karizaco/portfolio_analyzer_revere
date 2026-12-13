'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Transcribe episodes of a podcast show with speech-to-text.
//
// WHY SPEECH-TO-TEXT, AND WHY DIARIZED
//
// A podcast has no captions. The publisher's own MP3 is the only audio, and
// a diarizing speech-to-text provider is the only transcriber that also says
// WHO spoke -- which matters here, because the claims in a podcast are made
// by the guests as often as by the host, and a score that does not know the
// difference is a score of the show. The provider is configuration
// (src/transcript/stt: STT_PROVIDERS or `--stt-provider`); a provider that
// cannot label speakers (Cloudflare's Whisper) is not used for a diarized run.
//
// THE COST, PRINTED BEFORE IT IS SPENT
//
// `--dry-run` prints the minutes and the estimate of every provider the run
// may use before a cent is spent, the way the KryptoSpace fetcher does.
//
// WHAT IT WRITES, per episode
//
//   data/video_pipeline/transcripts/<id>.json   the transcript (tracked; the record),
//                                               every segment with its `speaker`
//   video_transcripts + transcript_segments     the index and the segments
//   podcast_episodes.transcript_*               the route's state, and the provider
//
// The MP3 is downloaded, checked against the feed's duration, down-mixed to
// 16 kHz mono for the upload, and deleted afterwards: the feed can always
// serve it again.
//
// Usage:
//   node tools/fetchPodcastTranscripts.js --show tradecz-plechac --dry-run
//   node tools/fetchPodcastTranscripts.js --show tradecz-plechac --limit 2
//   node tools/fetchPodcastTranscripts.js --show tradecz-plechac --limit 2 --keep-audio
//   node tools/fetchPodcastTranscripts.js --show brokeria --stt-provider gladia,assemblyai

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
const { downloadTo, progressLine } = require('../src/media/httpDownload');
const { ensureFreeSpace, probeAudio } = require('../src/asym/mediaStore');
const { parseFeed } = require('../src/podcast/rssFeed');
const { SHOWS } = require('../src/podcasts/sources');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const TRANSCRIPTS_DIR = path.join(ROOT, 'data', 'video_pipeline', 'transcripts');
const AUDIO_DIR = path.join(ROOT, 'data', 'video_pipeline', 'audio_podcast');

loadEnv();

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const showKey = readFlag('--show') || 'tradecz-plechac';
const options = {
  show: showKey,
  limit: Number(readFlag('--limit') || 2),
  // The SHOW's language unless the run names one: the language selects the
  // acoustic model, and the shows are English, Czech and Slovak.
  language: readFlag('--language') || (SHOWS[showKey] && SHOWS[showKey].language) || 'cs',
  diarize: !argv.includes('--no-diarize'),
  sttProviders: readFlag('--stt-provider') || '',
  keepAudio: argv.includes('--keep-audio'),
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

/**
 * The episode id the transcript is filed under.
 *
 * A podcast episode has no YouTube id, so it gets its own: the show and
 * its number in the feed. The id has to be stable -- the transcript file
 * is named after it -- so it is built from the show and the episode
 * number, and falls back to the guid when the feed carries no number.
 *
 * @param {string} showKey
 * @param {object} episode
 * @returns {string}
 */
function episodeId(showKey, episode) {
  const number = Number(episode.episode_number || 0);
  if (number) return `podcast_${showKey}_${number}`;
  const guid = String(episode.guid || '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 24);
  return `podcast_${showKey}_${guid || 'episode'}`;
}

/**
 * The episodes of a show that have no transcript yet.
 *
 * @param {string} showKey
 * @returns {Promise<object[]>}
 */
async function workList(showKey) {
  const entry = SHOWS[showKey];
  if (!entry) throw new Error(`no such show: ${showKey}`);
  const response = await fetch(entry.feed, {
    headers: { 'user-agent': 'portfolio-analyzer podcast transcripts' },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`feed returned HTTP ${response.status}`);
  const feed = parseFeed(await response.text());
  const episodes = (feed.items || []).map((item) => ({
    guid: item.guid || item.link || '',
    episode_number: item.episode_number,
    title: item.title || '',
    link: item.link || '',
    published_at: item.published_at || '',
    publish_date: item.publish_date || '',
    duration_sec: item.duration_sec,
    enclosure_url: item.enclosure_url || '',
    enclosure_bytes: item.enclosure_bytes || 0,
    notes_text: item.notes_text || '',
  })).filter((episode) => episode.enclosure_url);
  // Newest first: the interesting end of a show is its recent end.
  episodes.sort((left, right) => String(right.published_at).localeCompare(String(left.published_at)));
  return episodes;
}

/**
 * The episode id of a podcast episode, in the catalogue.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} showKey
 * @param {string} id
 * @returns {object|undefined}
 */
function episodeRow(db, showKey, id) {
  return db.prepare('SELECT * FROM podcast_episodes WHERE show_key = ? AND guid = ?').get(showKey, id);
}

async function main() {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 60000');
  attachDerived(db);

  const episodes = await workList(options.show);
  const todo = [];
  for (const episode of episodes) {
    const id = episodeId(options.show, episode);
    const already = db.prepare('SELECT COUNT(*) AS n FROM video_transcripts WHERE video_id = ?').get(id).n;
    if (already) continue;
    todo.push({ ...episode, id });
    if (todo.length >= options.limit) break;
  }

  const minutes = todo.reduce((sum, episode) => sum + (Number(episode.duration_sec) || 0), 0) / 60;
  const resolved = stt.resolveProviderChain({ requested: options.sttProviders, needDiarize: options.diarize, language: options.language });
  console.log(`[podcast-transcripts] show ${options.show}  language ${options.language}  episodes ${todo.length}  audio ${minutes.toFixed(1)} min`);
  console.log(`  ${stt.describeChain(resolved)}`);
  for (const name of resolved.chain) {
    const rate = stt.APPROX_USD_PER_HOUR[name];
    console.log(`  ${name}: about $${((minutes / 60) * rate).toFixed(2)} at ~$${rate}/h (approximate list price, 2026-12-12)`);
  }
  for (const episode of todo) {
    console.log(`  ${episode.publish_date} ${episode.id}  ${Number(episode.duration_sec || 0) / 60 | 0} min  ${episode.title.slice(0, 60)}`);
  }
  if (options.dryRun) {
    console.log('  --dry-run: nothing was transcribed and nothing was spent');
    db.close();
    return;
  }
  if (!resolved.chain.length) throw new Error(`no speech-to-text provider can do this run -- ${stt.describeChain(resolved)}`);
  // A transcript the catalog would refuse is never paid for.
  assertCatalogAcceptsProviders(db, resolved.chain);

  // The run's state: which accounts and providers are known to be out of
  // credit, so one run does not upload to an account it already knows is empty.
  const sttState = stt.createRunState((line) => console.error(`[podcast-transcripts] ${line}`));
  let transcribed = 0;
  let spentMinutes = 0;

  for (const episode of todo) {
    const mp3 = path.join(AUDIO_DIR, `${episode.id}.mp3`);
    const upload = path.join(AUDIO_DIR, `${episode.id}.16k.mp3`);
    fs.mkdirSync(AUDIO_DIR, { recursive: true });

    if (!fs.existsSync(mp3)) {
      const space = ensureFreeSpace(AUDIO_DIR, Number(episode.enclosure_bytes || 0) * 2);
      if (!space.ok) throw new Error(`not enough disk space: ${space.reason}`);
      await downloadTo(episode.enclosure_url, `${mp3}.part`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (podcast-catalog)' },
        onProgress: options.json ? null : (info) => console.log(progressLine(`[podcast] ${episode.id}`, info)),
      });
      fs.renameSync(`${mp3}.part`, mp3);
    }

    const probe = probeAudio(mp3);
    if (!probe || !probe.duration) throw new Error('the MP3 has no measurable audio stream');
    const extracted = extractAudio(mp3, upload);
    if (!extracted.ok) throw new Error(`audio down-mix failed: ${extracted.error}`);

    const result = await stt.transcribe(upload, {
      language: options.language,
      diarize: options.diarize,
      providers: options.sttProviders,
      state: sttState,
      durationSec: probe.duration,
    });
    if (!result.ok) {
      const error = new Error(result.error || 'speech-to-text failed');
      if (result.allExhausted) error.stopRun = true;
      throw error;
    }

    const segments = result.segments;
    if (!segments.length) throw new Error(`${result.provider} returned no speech`);
    const speakers = new Set(segments.map((segment) => segment.speaker).filter((speaker) => speaker !== undefined)).size;

    const filePath = path.join(TRANSCRIPTS_DIR, `${episode.id}.json`);
    fs.mkdirSync(TRANSCRIPTS_DIR, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({
      video_id: episode.id,
      show_key: options.show,
      provider: result.provider,
      language: result.language || options.language,
      model: result.model || '',
      diarize: Boolean(result.diarize),
      fetched_at: new Date().toISOString(),
      source: { enclosure_url: episode.enclosure_url, audio_duration_sec: Number(probe.duration.toFixed(3)) },
      segments,
    }, null, 2), 'utf8');

    const checksum = crypto.createHash('md5').update(segments.map((segment) => segment.text || '').join('\n')).digest('hex');
    const confidences = segments.map((segment) => segment.confidence).filter((value) => Number.isFinite(value));
    const quality = confidences.length ? confidences.reduce((sum, value) => sum + value, 0) / confidences.length : null;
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
      `).run(episode.id, result.provider, result.language || options.language, path.relative(ROOT, filePath), segments.length, quality, checksum, now);
      const transcriptId = Number(db.prepare('SELECT id FROM video_transcripts WHERE video_id = ?').get(episode.id).id);
      db.prepare('DELETE FROM transcript_segments WHERE transcript_id = ?').run(transcriptId);
      const insert = db.prepare(
        'INSERT INTO transcript_segments (transcript_id, video_id, segment_index, start_sec, end_sec, text, confidence) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      segments.forEach((segment, index) => insert.run(transcriptId, episode.id, index, segment.start_sec, segment.end_sec, segment.text,
        segment.confidence == null ? null : segment.confidence));

      // The catalogue's own row, and the route's state on it.
      db.prepare(`
        UPDATE podcast_episodes SET
          transcript_status = 'transcribed', transcript_path = ?, transcript_segments = ?,
          transcript_speakers = ?, transcript_at = ?, transcript_provider = ?
        WHERE show_key = ? AND guid = ?
      `).run(path.relative(ROOT, filePath), segments.length, speakers, now, result.provider, options.show, episode.guid);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
      throw error;
    }

    if (!options.keepAudio) {
      try { fs.unlinkSync(mp3); } catch { /* gone already */ }
      try { fs.unlinkSync(upload); } catch { /* gone already */ }
    }

    transcribed += 1;
    spentMinutes += probe.duration / 60;
    console.log(`[podcast-transcripts] ${episode.id}: ${result.provider} ${result.model || ''}, ${segments.length} segments, ${speakers} speaker(s), ${(probe.duration / 60).toFixed(1)} min`);
  }

  console.log(`[podcast-transcripts] transcribed ${transcribed} episode(s), ${spentMinutes.toFixed(1)} minutes of audio`);
  db.close();
}

main().catch((error) => {
  console.error(`[podcast-transcripts] failed: ${error.message}`);
  process.exit(1);
});

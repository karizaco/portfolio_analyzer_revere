'use strict';

// Transcribe episodes of a podcast show with Deepgram.
//
// WHY DEEPGRAM, AND WHY DIARIZED
//
// A podcast has no captions. The publisher's own MP3 is the only audio, and
// Deepgram is the only transcriber that also says WHO spoke -- which
// matters here, because the claims in a podcast are made by the guests as
// often as by the host, and a score that does not know the difference is
// a score of the show.
//
// THE COST, PRINTED BEFORE IT IS SPENT
//
// `--dry-run` prints the minutes and both rate estimates before a cent is
// spent, the way the KryptoSpace fetcher does.
//
// WHAT IT WRITES, per episode
//
//   data/video_pipeline/transcripts/<id>.json   the transcript (tracked; the record),
//                                               every segment with its `speaker`
//   video_transcripts + transcript_segments     the index and the segments
//   podcast_episodes.deepgram_*                 the route's state
//
// The MP3 is downloaded, checked against the feed's duration, down-mixed to
// 16 kHz mono for the upload, and deleted afterwards: the feed can always
// serve it again.
//
// Usage:
//   node tools/fetchPodcastTranscripts.js --show tradecz-plechac --dry-run
//   node tools/fetchPodcastTranscripts.js --show tradecz-plechac --limit 2
//   node tools/fetchPodcastTranscripts.js --show tradecz-plechac --limit 2 --keep-audio

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { loadEnv } = require('../src/transcript/loadEnv');
const { extractAudio, transcribeAudio } = require('../src/transcript/deepgramClient');
const { deepgramKeyPool, transcribeWithKeyPool } = require('../src/transcript/deepgramKeys');
const { normalizeTranscript } = require('../src/transcript/transcriptNormalize');
const { downloadTo, progressLine } = require('../src/media/httpDownload');
const { ensureFreeSpace, probeAudio } = require('../src/asym/mediaStore');
const { parseFeed } = require('../src/podcast/rssFeed');
const { SHOWS } = require('../src/podcasts/sources');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const TRANSCRIPTS_DIR = path.join(ROOT, 'data', 'video_pipeline', 'transcripts');
const AUDIO_DIR = path.join(ROOT, 'data', 'video_pipeline', 'audio_podcast');

/** The rate the repository quotes for nova-2, per minute, in USD. */
const NOVA_2_RATE = 0.0043;
/** The rate docs/sources/komar.md quotes for the same model, per minute, in USD. */
const NOVA_2_RATE_ALT = 0.0077;

loadEnv();

const argv = process.argv.slice(2);
function readFlag(name) {
  const index = argv.indexOf(name);
  if (index === -1) return null;
  return argv[index + 1] || '';
}

const options = {
  show: readFlag('--show') || 'tradecz-plechac',
  limit: Number(readFlag('--limit') || 2),
  language: readFlag('--language') || 'cs',
  diarize: !argv.includes('--no-diarize'),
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
  console.log(`[podcast-transcripts] show ${options.show}  episodes ${todo.length}  audio ${minutes.toFixed(1)} min`);
  console.log(`  Deepgram nova-2 at $${NOVA_2_RATE}/min: about $${(minutes * NOVA_2_RATE).toFixed(2)}; at $${NOVA_2_RATE_ALT}/min: about $${(minutes * NOVA_2_RATE_ALT).toFixed(2)} (diarization may be billed on top)`);
  for (const episode of todo) {
    console.log(`  ${episode.publish_date} ${episode.id}  ${Number(episode.duration_sec || 0) / 60 | 0} min  ${episode.title.slice(0, 60)}`);
  }
  if (options.dryRun) {
    console.log('  --dry-run: nothing was transcribed and nothing was spent');
    db.close();
    return;
  }

  // The POOL's state: which accounts are known to be out of credit, so
  // one run does not upload to an account it already knows is empty.
  const keyPool = deepgramKeyPool();
  const keyState = { exhausted: new Set(), log: (line) => console.error(`[podcast-transcripts] ${line}`) };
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

    const result = await transcribeWithKeyPool(
      (apiKey) => transcribeAudio(upload, { apiKey, language: options.language, diarize: options.diarize }),
      keyPool,
      keyState,
    );
    if (!result.ok) {
      const error = new Error(result.error || 'Deepgram failed');
      if (result.allExhausted) error.stopRun = true;
      throw error;
    }

    const segments = normalizeTranscript(result.payload, 'deepgram');
    if (!segments.length) throw new Error('Deepgram returned no speech');
    const speakers = new Set(segments.map((segment) => segment.speaker).filter((speaker) => speaker !== undefined)).size;

    const filePath = path.join(TRANSCRIPTS_DIR, `${episode.id}.json`);
    fs.mkdirSync(TRANSCRIPTS_DIR, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({
      video_id: episode.id,
      show_key: options.show,
      provider: 'deepgram',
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
        VALUES (?, 'deepgram', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET
          provider = excluded.provider, language = excluded.language, transcript_path = excluded.transcript_path,
          segment_count = excluded.segment_count, quality_score = excluded.quality_score, checksum = excluded.checksum,
          fetched_at = excluded.fetched_at, updated_at = datetime('now')
      `).run(episode.id, result.language || options.language, path.relative(ROOT, filePath), segments.length, quality, checksum, now);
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
          transcript_speakers = ?, transcript_at = ?, transcript_provider = 'deepgram'
        WHERE show_key = ? AND guid = ?
      `).run(path.relative(ROOT, filePath), segments.length, speakers, now, options.show, episode.guid);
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
    console.log(`[podcast-transcripts] ${episode.id}: ${segments.length} segments, ${speakers} speaker(s), ${(probe.duration / 60).toFixed(1)} min`);
  }

  console.log(`[podcast-transcripts] transcribed ${transcribed} episode(s), ${spentMinutes.toFixed(1)} minutes of audio`);
  db.close();
}

main().catch((error) => {
  console.error(`[podcast-transcripts] failed: ${error.message}`);
  process.exit(1);
});

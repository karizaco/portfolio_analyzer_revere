'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Save who said what, for every KryptoSpace episode that has a transcript.
//
// For each episode it reads the REGISTERED route's transcript -- the
// speech-to-text one when it exists (diarized: every segment carries a
// voice), the YouTube caption one otherwise (turns cut at ">>") -- cuts it into
// turns (src/kryptospace/turns.js), names the speaker of each turn from the
// transcript's own evidence (src/kryptospace/speakers.js), and REPLACES the
// episode's rows in:
//
//   kryptospace_turns      one row per turn: the person, the method, the confidence
//   kryptospace_speakers   one row per diarized voice (speech-to-text episodes only)
//
// A turn that cannot be named is kept with `person = ''`, and its `method`
// says why. Every score downstream is per person, so an unnamed turn's
// calls are kept and are not scored to anyone.
//
// Usage:
//   node tools/attributeKryptospaceSpeakers.js
//   node tools/attributeKryptospaceSpeakers.js --video-id kryptospace_<uuid> --json
//   node tools/attributeKryptospaceSpeakers.js --style      # also learn each speaker's style
//   node tools/attributeKryptospaceSpeakers.js --dry-run

const fs = require('node:fs');
const path = require('node:path');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { buildTurns } = require('../src/kryptospace/turns');
const { PARSER_VERSION, attributeTurns } = require('../src/kryptospace/speakers');
const { isSttProvider } = require('../src/transcript/stt/providers');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? path.resolve(readFlag('--db')) : DEFAULT_DB_PATH,
  videoIds: (readFlag('--video-id') || '').split(',').map((s) => s.trim()).filter(Boolean),
  // The speaking-style features (turn length, questions) raise coverage and
  // lower accuracy; they are OFF until a measurement says otherwise
  // (tools/measureKryptospaceSpeakers.js).
  style: argv.includes('--style'),
  minPosterior: Number(readFlag('--min-posterior')) || 0.8,
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

/**
 * The transcript an episode is attributed from: the speech-to-text (voice)
 * route when it ran, the captions otherwise.
 *
 * The voice route's columns are still named `deepgram_*`; the provider that
 * actually made the transcript is `primary_provider` (Deepgram, Speechmatics
 * ...), and transcripts from before that column held a provider are Deepgram's.
 *
 * @param {object} ep - a kryptospace_episodes row
 * @returns {{provider: string, file: string}|null}
 */
function transcriptFor(ep) {
  if (ep.deepgram_status === 'transcribed' && ep.deepgram_path) {
    return { provider: isSttProvider(ep.primary_provider) ? ep.primary_provider : 'deepgram', file: ep.deepgram_path };
  }
  if (ep.caption_status === 'fetched' && ep.caption_path) return { provider: 'youtube_auto', file: ep.caption_path };
  return null;
}

function main() {
  const db = new DatabaseSync(options.dbPath, options.dryRun ? { readOnly: true } : {});
  db.exec('PRAGMA busy_timeout = 30000');
  attachDerived(db, options.dryRun ? { createSchema: false } : {});

  let episodes = db.prepare('SELECT * FROM kryptospace_episodes ORDER BY publish_date, episode_number').all();
  if (options.videoIds.length) episodes = episodes.filter((e) => options.videoIds.includes(e.video_id));

  const deleteTurns = db.prepare('DELETE FROM kryptospace_turns WHERE video_id = ?');
  const deleteVoices = db.prepare('DELETE FROM kryptospace_speakers WHERE video_id = ?');
  const insertTurn = db.prepare(`
    INSERT INTO kryptospace_turns (video_id, turn_index, provider, route, start_sec, end_sec, segment_start_index,
      segment_end_index, speaker_label, person, method, confidence, text_chars, parser_version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertVoice = db.prepare(`
    INSERT INTO kryptospace_speakers (video_id, speaker_label, person, role, method, confidence, evidence, talk_seconds,
      segment_count, parser_version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const summary = {
    parser_version: PARSER_VERSION,
    style: options.style,
    min_posterior: options.minPosterior,
    episodes: 0,
    without_transcript: 0,
    by_route: {},
    chars: 0,
    chars_attributed: 0,
    chars_by_method: {},
    chars_by_person: {},
    dry_run: options.dryRun,
  };

  for (const ep of episodes) {
    const source = transcriptFor(ep);
    if (!source) { summary.without_transcript += 1; continue; }
    let body;
    try {
      body = JSON.parse(fs.readFileSync(path.resolve(ROOT, source.file), 'utf8'));
    } catch (error) {
      console.error(`[kryptospace-speakers] #${ep.episode_number} unreadable transcript ${source.file}: ${error.message}`);
      continue;
    }
    const { turns, route } = buildTurns(body.segments || []);
    const episode = {
      participants: JSON.parse(ep.participants_json || '[]'),
      guests: JSON.parse(ep.guests_json || '[]'),
      series: ep.series,
      host_expected: ep.series !== 'hopium',
    };
    const res = attributeTurns(turns, route, episode, { minPosterior: options.minPosterior, noStyle: !options.style });

    summary.episodes += 1;
    summary.by_route[route] = (summary.by_route[route] || 0) + 1;
    res.turns.forEach((t, i) => {
      const chars = turns[i].text.length;
      summary.chars += chars;
      if (t.person) {
        summary.chars_attributed += chars;
        summary.chars_by_person[t.person] = (summary.chars_by_person[t.person] || 0) + chars;
      }
      const key = t.person ? (/^solo/.test(t.method) ? t.method : `${route}_model`) : t.method;
      summary.chars_by_method[key] = (summary.chars_by_method[key] || 0) + chars;
    });

    if (options.dryRun) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      deleteTurns.run(ep.video_id);
      deleteVoices.run(ep.video_id);
      res.turns.forEach((t, i) => {
        const turn = turns[i];
        insertTurn.run(ep.video_id, i, source.provider, route, turn.start_sec, turn.end_sec, turn.segment_start_index,
          turn.segment_end_index, turn.speaker_label || '', t.person, t.method, t.confidence, turn.text.length, PARSER_VERSION);
      });
      for (const v of res.voices) {
        insertVoice.run(ep.video_id, v.speaker_label, v.person, '', v.method, v.confidence, '', v.talk_seconds,
          turns.filter((t) => t.speaker_label === v.speaker_label).length, PARSER_VERSION);
      }
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
      throw error;
    }
  }
  db.close();

  const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`[kryptospace-speakers] ${summary.episodes} episode(s) attributed (${JSON.stringify(summary.by_route)}),`
    + ` ${summary.without_transcript} without a transcript yet; style=${options.style}, posterior>=${options.minPosterior}`);
  console.log(`[kryptospace-speakers] text attributed to a person: ${pct(summary.chars_attributed, summary.chars)}`);
  console.log(`[kryptospace-speakers] by method: ${Object.entries(summary.chars_by_method)
    .sort((a, b) => b[1] - a[1]).map(([m, c]) => `${m} ${pct(c, summary.chars)}`).join(', ')}`);
  console.log(`[kryptospace-speakers] by person: ${Object.entries(summary.chars_by_person)
    .sort((a, b) => b[1] - a[1]).map(([p, c]) => `${p} ${pct(c, summary.chars)}`).join(', ')}`);
  if (options.dryRun) console.log('[kryptospace-speakers] dry run: nothing was written.');
}

main();

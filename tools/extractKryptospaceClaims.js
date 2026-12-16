'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Read the calls out of every KryptoSpace transcript and save them.
//
// For each episode it reads the transcript the attribution used (Deepgram
// when it ran, the captions otherwise), cuts it into the SAME turns
// (src/kryptospace/turns.js), reads the claims (src/kryptospace/claims.js)
// and joins each claim to the person the turn was attributed to. It
// REPLACES the episode's rows, so a re-run cannot leave a stale claim.
//
// Only `forward` claims are scored, and a claim is scored to its person.
// A turn that could not be named keeps its claims with person = '' -- they
// are kept, and they are not scored to anyone.
//
// Usage:
//   node tools/extractKryptospaceClaims.js
//   node tools/extractKryptospaceClaims.js --video-id kryptospace_<uuid> --json
//   node tools/extractKryptospaceClaims.js --dry-run

const fs = require('node:fs');
const path = require('node:path');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { buildTurns } = require('../src/kryptospace/turns');
const { PARSER_VERSION, readClaims } = require('../src/kryptospace/claims');
const { isSttProvider } = require('../src/transcript/stt/providers');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? path.resolve(readFlag('--db')) : DEFAULT_DB_PATH,
  videoIds: (readFlag('--video-id') || '').split(',').map((s) => s.trim()).filter(Boolean),
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

/**
 * The transcript an episode is read from: the speech-to-text (voice) route
 * when it ran, the captions otherwise. The same choice the attribution made
 * (tools/attributeKryptospaceSpeakers.js), so a claim's turn index is the
 * turn index the person was saved under.
 *
 * @param {object} ep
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

  const turnsOf = db.prepare('SELECT turn_index, person, method, confidence FROM kryptospace_turns WHERE video_id = ?');
  const deleteClaims = options.dryRun ? null
    : db.prepare('DELETE FROM kryptospace_claims WHERE video_id = ? AND parser_version = ?');
  const insertClaim = options.dryRun ? null : db.prepare(`
    INSERT INTO kryptospace_claims (parser_version, video_id, episode_number, publish_date, turn_index, char_index,
      provider, route, person, attribution_method, attribution_confidence, subject, subject_form, subject_from,
      proxy_ticker, scope, stance, claim_kind, modality, negated, rule, direction_word, horizon_text, level_text,
      certainty, evidence_text)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const summary = {
    parser_version: PARSER_VERSION,
    episodes: 0,
    without_transcript: 0,
    without_attribution: 0,
    claims: 0,
    by_kind: {},
    by_person: {},
    scored_forward: 0,
    dry_run: options.dryRun,
  };

  for (const ep of episodes) {
    const source = transcriptFor(ep);
    if (!source) { summary.without_transcript += 1; continue; }
    const saved = turnsOf.all(ep.video_id);
    if (!saved.length) { summary.without_attribution += 1; continue; }

    let body;
    try {
      body = JSON.parse(fs.readFileSync(path.resolve(ROOT, source.file), 'utf8'));
    } catch (error) {
      console.error(`[kryptospace-claims] #${ep.episode_number} unreadable transcript: ${error.message}`);
      continue;
    }
    const { turns, route } = buildTurns(body.segments || []);
    // The attribution and this reader must see the SAME turns. A transcript
    // that changed under a saved attribution is skipped, not mis-joined.
    if (turns.length !== saved.length) {
      console.error(`[kryptospace-claims] #${ep.episode_number} has ${saved.length} attributed turns and ${turns.length} now; re-run the attribution.`);
      summary.without_attribution += 1;
      continue;
    }

    const people = new Map(saved.map((t) => [t.turn_index, t]));
    const claims = [];
    turns.forEach((turn, i) => {
      for (const claim of readClaims(turn.text, { turnIndex: i })) {
        const who = people.get(i);
        claims.push({ ...claim, person: who.person, method: who.method, confidence: who.confidence });
      }
    });

    summary.episodes += 1;
    for (const c of claims) {
      summary.claims += 1;
      summary.by_kind[c.claim_kind] = (summary.by_kind[c.claim_kind] || 0) + 1;
      if (c.claim_kind === 'forward' && c.person && c.subject_from === 'window') summary.scored_forward += 1;
      if (c.person && c.claim_kind === 'forward') summary.by_person[c.person] = (summary.by_person[c.person] || 0) + 1;
    }

    if (options.dryRun) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      deleteClaims.run(ep.video_id, PARSER_VERSION);
      for (const c of claims) {
        insertClaim.run(PARSER_VERSION, ep.video_id, ep.episode_number, ep.publish_date, c.turn_index, c.char_index,
          source.provider, route, c.person, c.method, c.confidence, c.subject, c.subject_form, c.subject_from,
          c.proxy_ticker, c.scope, c.stance, c.claim_kind, c.modality, c.negated, c.rule, c.direction_word,
          c.horizon_text, c.level_text, c.certainty, c.evidence_text);
      }
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
      throw error;
    }
  }
  db.close();

  if (options.json) { console.log(JSON.stringify(summary, null, 2)); return; }
  console.log(`[kryptospace-claims] ${summary.episodes} episode(s), ${summary.claims} claim(s);`
    + ` ${summary.without_transcript} without a transcript, ${summary.without_attribution} without an attribution.`);
  console.log(`[kryptospace-claims] by kind: ${Object.entries(summary.by_kind).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  console.log(`[kryptospace-claims] forward claims attributed to a person, subject in the window (the scored set): ${summary.scored_forward}`);
  console.log(`[kryptospace-claims] forward claims by person: ${Object.entries(summary.by_person).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} ${n}`).join(', ')}`);
  if (options.dryRun) console.log('[kryptospace-claims] dry run: nothing was written.');
}

main();

'use strict';

// KryptoSpace speaker attribution: turns, evidence, and the rules that keep
// a call from being scored to the wrong person. Every case is a shape
// measured on the real captions (2026-12-03) -- the cough that was given a
// turn of its own, the older captions with no ">>" at all, the guest whose
// first name only the host's introduction carries.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { buildTurns } = require('../src/kryptospace/turns');
const {
  attributeTurns,
  captionPosteriors,
  dialogueRate,
  evidenceIn,
  candidatesFor,
  isNonSpeech,
  secondVoiceEvidence,
} = require('../src/kryptospace/speakers');
const { scoreAgainstLabels } = require('../src/kryptospace/labelCheck');

const ROOT = path.resolve(__dirname, '..');

const seg = (start, text, extra = {}) => ({ start_sec: start, end_sec: start + 2, text, confidence: null, ...extra });

const PIVOT = { participants: ['Petr Lukáč', 'David Zábranský'], guests: [], series: 'pivot', host_expected: true };

test('caption turns are cut at YouTube\'s ">>" voice-change markers', () => {
  const { turns, route } = buildTurns([
    seg(0, 'Tak čau Davide. Vítám tě u 22. pivotu.'),
    seg(2, '>> Čau Petře, zdravím všechny.'),
    seg(4, 'Bitcoin je na supportu. >> A co Solana?'),
  ]);
  assert.equal(route, 'captions');
  assert.deepEqual(turns.map((t) => t.text), [
    'Tak čau Davide. Vítám tě u 22. pivotu.',
    'Čau Petře, zdravím všechny. Bitcoin je na supportu.',
    'A co Solana?',
  ]);
  assert.equal(turns[2].segment_start_index, 2);
});

test('diarized turns keep their voice label, so one piece of evidence names every turn of that voice', () => {
  const { turns, route } = buildTurns([
    seg(0, 'Mé jméno je Petr Lukáč a vítám vás.', { speaker: 0 }),
    seg(2, 'Dneska s Adamem Kracíkem.', { speaker: 0 }),
    seg(4, 'Ahoj Petře.', { speaker: 1 }),
    seg(6, 'Adame, kam půjde bitcoin?', { speaker: 0 }),
    seg(8, 'Myslím, že spadne.', { speaker: 1 }),
  ]);
  assert.equal(route, 'diarized');
  assert.deepEqual(turns.map((t) => t.speaker_label), ['0', '1', '0', '1']);
  const res = attributeTurns(turns, route, { participants: ['Petr Lukáč', 'Adam Kracík'], guests: [], host_expected: true });
  assert.deepEqual(res.turns.map((t) => t.person), ['Petr Lukáč', 'Adam Kracík', 'Petr Lukáč', 'Adam Kracík']);
});

test('an address is evidence about TWO turns: the speaker is not the addressee, and the next voice is', () => {
  const candidates = candidatesFor(PIVOT);
  const ev = evidenceIn({ text: 'Tak čau Davide. Vítám tě u 22. pivotu.' }, candidates);
  assert.ok(ev.some((e) => e.target === 'this' && e.person === 'David Zábranský' && e.sign === -1));
  assert.ok(ev.some((e) => e.target === 'next' && e.person === 'David Zábranský' && e.sign === 1));
});

test('"Davide" means the episode\'s own David: only the participants are candidates', () => {
  const interview = { participants: ['Petr Lukáč'], guests: [{ name: 'Tilšer' }], series: 'episode', host_expected: true };
  const { turns } = buildTurns([
    seg(0, 'Mé jméno je Petr Lukáč. Dneska po nějaké době s Davidem Tillšerem, dřívějším CTO.'),
    seg(2, '>> Tak čau Davide, vítám tě.'),
    seg(4, '>> Čau Petře, díky za pozvání.'),
  ]);
  const res = attributeTurns(turns, 'captions', interview);
  // The host's introduction taught the guest's first name ("Tillšerem" is
  // within two edits of "Tilšer"), and with it the vocative.
  assert.equal(res.turns[2].person, 'Tilšer');
  assert.ok(!res.candidates.includes('David Zábranský'));
});

test('a cough given its own turn does not flip every later attribution', () => {
  // The shape of PIVOT #369: anchors at both ends, and ">> [odkašlání] >>"
  // in the middle. Alternation alone made the anchors disagree.
  const texts = [
    'Tak čau Davide. Vítám tě.',                 // host
    'Čau Petře, zdravím.',                       // David
    'Jak vidíš bitcoin?',                        // host
    'Bitcoin je na supportu a čekám odraz.',     // David
    '[odkašlání]',                               // non-speech
    'Ethereum dokončilo svůj pattern.',          // David (same voice continues)
    'A co Solana?',                              // host
    'Solana je bez pohybu.',                     // David
    'Davide, díky ti.',                          // host
    'Čau Petře, mějte se.',                      // David
  ];
  const { turns } = buildTurns(texts.map((t, i) => seg(i * 2, i ? `>> ${t}` : t)));
  assert.ok(isNonSpeech(turns[4].text));
  const post = captionPosteriors(turns, [], ['Petr Lukáč', 'David Zábranský'], { noStyle: true });
  assert.equal(post.length, turns.length);
  const res = attributeTurns(turns, 'captions', PIVOT, { noStyle: true, minPosterior: 0.6 });
  // The non-speech turn is never attributed, and the turns after it keep
  // the parity the closing anchors say they have.
  assert.equal(res.turns[4].person, '');
  assert.equal(res.turns[5].person, 'David Zábranský');
  assert.equal(res.turns[6].person, 'Petr Lukáč');
  assert.equal(res.turns[7].person, 'David Zábranský');
});

test('older captions carry no ">>": a two-person episode is NOT given to the host', () => {
  const { turns } = buildTurns([seg(0, 'Mé jméno je Petr Lukáč. Dnes s Pavlem Přecechtělem. Bitcoin půjde dolů, říká Pavel.')]);
  const res = attributeTurns(turns, 'captions', {
    participants: ['Petr Lukáč', 'Pavel Přecechtěl'], guests: [], series: 'episode', host_expected: true,
  });
  assert.equal(res.turns[0].person, '');
  assert.equal(res.turns[0].method, 'no_turn_markers');
});

test('only a format that IS solo goes to the host whole; a hidden second voice keeps it unattributed', () => {
  const host = { participants: ['Petr Lukáč'], guests: [], host_expected: true };
  const one = (text) => buildTurns([seg(0, text)]).turns;

  const news = attributeTurns(one('Mé jméno je Petr Lukáč a vítám vás u Týdne v kryptu.'), 'captions', { ...host, series: 'tyden_v_kryptu' });
  assert.equal(news.turns[0].person, 'Petr Lukáč');
  assert.equal(news.turns[0].method, 'solo_format');

  const monologue = 'Mé jméno je Petr Lukáč a vítám vás. Dnes o regulaci. Evropská unie připravuje nová pravidla pro burzy a vy byste o nich měli vědět. '.repeat(20);
  const topic = attributeTurns(one(monologue), 'captions', { ...host, series: 'episode' });
  assert.equal(topic.turns[0].method, 'solo_inferred');

  const hidden = attributeTurns(one(`${monologue} Mým hostem je zakladatel burzy. Díky za pozvání.`), 'captions', { ...host, series: 'episode' });
  assert.equal(hidden.turns[0].person, '');
  assert.equal(hidden.turns[0].method, 'possible_dialogue');
  assert.ok(secondVoiceEvidence('Ahoj, díky za pozvání.'));
  assert.ok(secondVoiceEvidence('Dobrý den, pane Nováku.'));
});

test('a host-only episode that talks to ONE person in the second person is a conversation, not a monologue', () => {
  // The measured case: "topic" episodes whose guest the metadata did not
  // name were given to the host whole. Their second-person-singular rate was
  // a median 12.2 per 1,000 words against the news digest's 1.2.
  const host = { participants: ['Petr Lukáč'], guests: [], host_expected: true, series: 'episode' };
  const talk = 'A jak to vidíš ty? Myslíš, že bitcoin poroste? Ty jsi přece říkal, že víš, kam to půjde. '.repeat(10);
  assert.ok(dialogueRate(talk) >= 6, `rate ${dialogueRate(talk)}`);
  const res = attributeTurns(buildTurns([seg(0, talk)]).turns, 'captions', host);
  assert.equal(res.turns[0].person, '');
  assert.equal(res.turns[0].method, 'unnamed_voice');
  assert.ok(dialogueRate('Vítám vás u dalšího dílu. Dnes se podíváme na trh a vy uvidíte proč.') < 3);
});

test('a HOPIUM panel whose notes name nobody gets the regular panel as candidates, and nothing is attributed without evidence', () => {
  const { turns } = buildTurns([seg(0, 'Tak čau pánové.'), seg(2, '>> Čau všichni.'), seg(4, '>> Andy, jak to vidíš?'), seg(6, '>> Já myslím, že dobře.')]);
  const res = attributeTurns(turns, 'captions', { participants: [], guests: [], series: 'hopium', host_expected: false });
  assert.deepEqual(res.candidates, ['Andy Kalvoda', 'Pavel Přecechtěl', 'Ondra Surka']);
  assert.equal(res.turns[0].person, '', 'an unnamed opening is not guessed');
  const empty = attributeTurns(turns, 'captions', { participants: [], guests: [], series: 'episode', host_expected: false });
  assert.ok(empty.turns.every((t) => t.method === 'no_candidates'));
});

test('the HAND-LABELLED turns: the caption attribution stays at or above its measured precision', () => {
  // 86 turns in ten episodes, labelled from the tracked caption text
  // (test/fixtures/kryptospace/speaker_labels.json). Measured 2026-12-04:
  // 57 of 65 decidable turns right (87.7 %), and every one of the eight
  // wrong turns is YouTube's ">>" placed off the real change of voice.
  // The bar is the measurement: an improvement may raise it, nothing may
  // lower it, and a transcript that no longer cuts the labelled turns is a
  // failure of its own (prefix_mismatch), not a silent re-score.
  const r = scoreAgainstLabels(null, { noStyle: true, minPosterior: 0.8 });
  assert.equal(r.prefix_mismatch.length, 0, JSON.stringify(r.prefix_mismatch));
  assert.equal(r.decidable, 65);
  assert.ok(r.correct >= 57, `correct ${r.correct}`);
  assert.ok(r.wrong.length <= 8, `wrong ${JSON.stringify(r.wrong)}`);
});

test('the attribution tool replaces an episode\'s turns, and keeps an unnamed turn with its reason', () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kryptospace-speakers-'));
  const dbPath = path.join(scratch, 'state.sqlite');
  const feed = path.join(ROOT, 'test', 'fixtures', 'kryptospace', 'feed_sample.xml');
  const cat = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'catalogKryptospace.js'), '--feed-file', feed,
    '--db', dbPath, '--snapshot-dir', path.join(scratch, 'catalog'), '--kind', 'fixture', '--json'], { encoding: 'utf8' });
  assert.equal(cat.status, 0, cat.stderr);

  // A two-person episode (the PIVOT one) with a caption transcript carrying ">>".
  const captions = path.join(scratch, 'pivot.captions.json');
  fs.writeFileSync(captions, JSON.stringify({ provider: 'youtube_auto', segments: [
    seg(0, 'Tak čau Davide. Vítám tě u pivotu.'), seg(2, '>> Čau Petře, zdravím všechny.'),
    seg(4, '>> Davide, kam půjde bitcoin?'), seg(6, '>> Myslím, že spadne pod support.'),
  ] }));
  const db = new DatabaseSync(dbPath);
  db.prepare('ATTACH DATABASE ? AS derived').run(path.join(scratch, 'derived.sqlite'));
  db.prepare("UPDATE derived.kryptospace_episodes SET caption_status = 'fetched', caption_path = ? WHERE series = 'pivot'").run(captions);
  const pivotId = db.prepare("SELECT video_id FROM derived.kryptospace_episodes WHERE series = 'pivot'").get().video_id;
  db.close();

  const run = () => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'attributeKryptospaceSpeakers.js'), '--db', dbPath, '--json'], { encoding: 'utf8' });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).episodes, 1);
  const second = run();
  assert.equal(second.status, 0, second.stderr);

  const check = new DatabaseSync(dbPath);
  check.prepare('ATTACH DATABASE ? AS derived').run(path.join(scratch, 'derived.sqlite'));
  const turns = check.prepare('SELECT turn_index, person, method, provider, route FROM derived.kryptospace_turns WHERE video_id = ? ORDER BY turn_index').all(pivotId);
  check.close();
  assert.equal(turns.length, 4, 'a re-run replaces, it does not append');
  assert.deepEqual(turns.map((t) => t.person), ['Petr Lukáč', 'David Zábranský', 'Petr Lukáč', 'David Zábranský']);
  assert.ok(turns.every((t) => t.provider === 'youtube_auto' && t.route === 'captions'));
});

test('one named person among several voices: the other voices are unnamed, never given to him', () => {
  const { turns } = buildTurns([
    seg(0, 'Mé jméno je Petr Lukáč a vítám vás u podcastu.'),
    seg(2, '>> Ahoj, díky za pozvání, rád jsem tu a hned začnu s tím, jak dlouho už stavíme naši burzu.'),
    seg(4, '>> Jak dlouho to stavíte?'),
  ]);
  const res = attributeTurns(turns, 'captions', { participants: ['Petr Lukáč'], guests: [], series: 'episode', host_expected: true });
  assert.equal(res.turns[0].person, 'Petr Lukáč');
  assert.notEqual(res.turns[1].person, 'Petr Lukáč');
});

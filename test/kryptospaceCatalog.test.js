'use strict';

// The KryptoSpace podcast: the feed reader, the catalog id, the episode
// classification, the YouTube pairing, the catalog tool -- and the two
// shared-module changes it needed (the normalizer's stored-Deepgram path
// and its speaker labels, and Deepgram's per-call diarization).
//
// Every fixture is a trimmed copy of the real feed or listing (2026-12-03),
// so the shapes are the publisher's and not an invention.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');

const { parseFeed, parsePubDate, parseDuration, decodeEntities } = require('../src/podcast/rssFeed');
const {
  KRYPTOSPACE_CHANNEL,
  channelFromSourceUrl,
  kryptospaceEpisodeId,
} = require('../src/kryptospace/channel');
const { classifyEpisode, guestNamesFromTitle } = require('../src/kryptospace/contentFilter');
const { nameForms, rosterPerson, vocativeOf } = require('../src/kryptospace/people');
const { matchEpisodes, parseListing } = require('../src/kryptospace/youtubeMatch');
const { normalizeTranscript } = require('../src/transcript/transcriptNormalize');
const { requestParams } = require('../src/transcript/deepgramClient');
const { OCR_CHANNELS } = require('../src/video/videoStatus');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'kryptospace');
const FEED = path.join(FIXTURES, 'feed_sample.xml');
const TOOL = path.join(ROOT, 'tools', 'catalogKryptospace.js');
const WORKER = path.join(ROOT, 'tools', 'whiteboard_worker.py');

const PY = (() => {
  const candidates = process.platform === 'win32'
    ? [{ cmd: 'py', args: ['-3'] }, { cmd: 'python', args: [] }, { cmd: 'python3', args: [] }]
    : [{ cmd: 'python3', args: [] }, { cmd: 'python', args: [] }];
  for (const c of candidates) {
    const r = spawnSync(c.cmd, [...c.args, '--version'], { encoding: 'utf8' });
    if (r.status === 0) return c;
  }
  return null;
})();

function fixtureItems() {
  return parseFeed(fs.readFileSync(FEED, 'utf8')).items;
}

function byEpisode(items, n) {
  return items.find((item) => item.episode_number === n);
}

// -- the feed reader --------------------------------------------------------

test('the feed reader reads the publisher\'s own fields, CDATA and entities included', () => {
  const { channel, items } = parseFeed(fs.readFileSync(FEED, 'utf8'));
  assert.equal(channel.title, 'KryptoSpace');
  assert.equal(channel.language, 'cs');
  assert.equal(items.length, 8);

  const newest = byEpisode(items, 370);
  assert.equal(newest.title, 'Trump v problémech. Bitcoin padá a trh hledá dno');
  assert.match(newest.guid, /^kryptospace\.podbean\.com\/[0-9a-f-]{36}$/);
  assert.equal(newest.duration_sec, 2240);
  assert.equal(newest.enclosure_type, 'audio/mpeg');
  assert.match(newest.enclosure_url, /^https:\/\/mcdn\.podbean\.com\/.+\.mp3$/);
  assert.ok(newest.enclosure_bytes > 1e6);
  // The show notes are a CDATA section of HTML; the text has no tags.
  assert.match(newest.notes_text, /Adamem Kracíkem/);
  assert.doesNotMatch(newest.notes_text, /<p>|<\/span>/);
  // `<title>` is not `<itunes:title>`, and neither swallows the other.
  assert.equal(newest.itunes_title, newest.title);
});

test('the publish date is the date the PUBLISHER wrote, not the UTC date', () => {
  // 00:30 in Prague on 2 January is still 1 January in UTC.
  const late = parsePubDate('Mon, 02 Jan 2023 00:30:00 +0100');
  assert.equal(late.localDate, '20230102');
  assert.equal(late.iso, '2023-01-01T23:30:00.000Z');
  assert.equal(late.offsetMinutes, 60);
  assert.equal(parsePubDate('Thu, 03 Dec 2026 05:45:00 GMT').localDate, '20261203');
  assert.equal(parsePubDate('').iso, '');
});

test('a duration is read in all three shapes the wild uses', () => {
  assert.equal(parseDuration('1813'), 1813);
  assert.equal(parseDuration('30:13'), 1813);
  assert.equal(parseDuration('01:00:05'), 3605);
  assert.equal(parseDuration(''), null);
  assert.equal(decodeEntities('A &amp; B &#269; &#x10D;'), 'A & B č č');
});

// -- the catalog id ---------------------------------------------------------

test('the catalog id is the GUID\'s UUID, and it is a name the transcript runner registers', () => {
  const id = kryptospaceEpisodeId('kryptospace.podbean.com/9EA44B0D-E797-3F65-A827-E5AF0D92D77B');
  assert.equal(id, 'kryptospace_9ea44b0d-e797-3f65-a827-e5af0d92d77b');
  // registerDiskTranscripts only picks up `^[\w-]{6,}\.json$`.
  assert.match(`${id}.json`, /^[\w-]{6,}\.json$/);
  // A GUID in another host's shape still gets a deterministic, safe id.
  const other = kryptospaceEpisodeId('https://example.com/episodes/123?x=1');
  assert.match(`${other}.json`, /^[\w-]{6,}\.json$/);
  assert.equal(other, kryptospaceEpisodeId('https://example.com/episodes/123?x=1'));
  assert.throws(() => kryptospaceEpisodeId(''), /GUID/);
});

test('the source is recognised by every address it has, and it is not an OCR channel', () => {
  assert.equal(channelFromSourceUrl('https://feed.podbean.com/kryptospace/feed.xml'), KRYPTOSPACE_CHANNEL);
  assert.equal(channelFromSourceUrl('https://www.youtube.com/@KryptoSpaceCZ/videos'), KRYPTOSPACE_CHANNEL);
  assert.equal(channelFromSourceUrl('https://podcasts.apple.com/us/podcast/kryptospace/id1651669631'), KRYPTOSPACE_CHANNEL);
  assert.equal(channelFromSourceUrl('https://www.youtube.com/@revereasset/videos'), '');
  assert.ok(!OCR_CHANNELS.includes(KRYPTOSPACE_CHANNEL));
});

test('the catalog worker labels the feed kryptospace, never its revere default', { skip: !PY && 'no python' }, () => {
  const script = [
    'import sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})`,
    'import whiteboard_worker as w',
    "print(w.infer_channel_from_url('https://feed.podbean.com/kryptospace/feed.xml'))",
    "print(w.infer_channel_from_url('https://www.youtube.com/@KryptoSpaceCZ/streams'))",
  ].join('\n');
  const r = spawnSync(PY.cmd, [...PY.args, '-c', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split(/\r?\n/), ['kryptospace', 'kryptospace']);
  assert.ok(fs.existsSync(WORKER));
});

// -- the classification -----------------------------------------------------

test('every episode is classified, and nothing is quarantined', () => {
  const items = fixtureItems();
  const cls = (n) => classifyEpisode(byEpisode(items, n));

  assert.equal(cls(41).series, 'tyden_v_kryptu');
  assert.equal(cls(41).kind, 'news');
  assert.equal(cls(1).kind, 'intro');

  const hopium = cls(361);
  assert.equal(hopium.series, 'hopium');
  assert.equal(hopium.series_number, 39);
  assert.equal(hopium.kind, 'market');
  // The panel's notes name its three hosts; the show's host is not assumed.
  assert.equal(hopium.host_expected, false);
  for (const name of ['Andy Kalvoda', 'Pavel Přecechtěl', 'Ondra Surka']) {
    assert.ok(hopium.participants.includes(name), name);
  }

  const pivot = cls(369);
  assert.equal(pivot.series, 'pivot');
  assert.ok(pivot.affiliations.includes('bybit'), 'PIVOT is a Bybit series');

  const kracik = cls(370);
  assert.equal(kracik.kind, 'market');
  assert.deepEqual(kracik.participants, ['Petr Lukáč', 'Adam Kracík']);

  // "s A.Kracíkem" -- an initial glued to the surname, in the instrumental.
  assert.ok(cls(296).participants.includes('Adam Kracík'));

  // A founder/expert interview is KEPT and tagged (the user's rule).
  const interview = cls(368);
  assert.equal(interview.kind, 'interview');
  assert.deepEqual(interview.guests.map((g) => g.name), ['Tilšer']);

  const partner = cls(366);
  assert.equal(partner.kind, 'partner');
  assert.ok(partner.affiliations.includes('trezor_partner'));
  assert.deepEqual(partner.guests.map((g) => g.name), ['Miroslav Procházka']);
});

test('a guest is read from every title shape the corpus uses, and a news subject is not a guest', () => {
  // Each title is a real one (2026-12-03). The first versions of the reader
  // missed the middle three, and those episodes were then given to the host
  // whole -- the guest's calls scored to the wrong person.
  const g = (title, series = '') => guestNamesFromTitle(title, series);
  assert.deepEqual(g('Jedlinský: Vrchol tohoto bull-runu čekám příští rok na jaře'), ['Jedlinský']);
  assert.deepEqual(g('Larry Čermák: Velké firmy zajímá jen bitcoin, Ethereum je moc komplikované'), ['Larry Čermák']);
  assert.deepEqual(g('Bullish case na Solanu s Tomášem Fantou z Rockaway X'), ['Tomáš Fanta']);
  assert.deepEqual(g('Adopce bitcoinu, stablecoiny a CBDCs s Johnnym z Kryptoplebs'), ['Johnny']);
  assert.deepEqual(g('AI krypto nepotřebuje. Je to spíš naopak, říká Tilšer'), ['Tilšer']);
  // A topic word that opens a title with a colon is not a person.
  assert.deepEqual(g('Airdropy: nejbezpečnější cesta k penězům v kryptu nebo další zbytečná hra?'), []);
  // In the news digest, "s <Name>" is a news subject, never a guest.
  assert.deepEqual(g('TVK#23: Po Circle chce na burzu i Gemini, Elon se spojil s Polymarketem a krypto', 'tyden_v_kryptu'), []);
  assert.deepEqual(g('TÝDEN V KRYPTU #36: FTX likviduje aktiva, s Vitalikem a další', 'tyden_v_kryptu'), []);
});

test('Czech names are matched in every case a speaker uses, the vocative above all', () => {
  assert.equal(rosterPerson('Adame').name, 'Adam Kracík');
  assert.equal(rosterPerson('Kracíkem').name, 'Adam Kracík');
  assert.equal(rosterPerson('Homere').name, 'Pavel Přecechtěl');
  assert.equal(rosterPerson('Petra'), null, '"Petra" is a woman\'s name, not an address of Petr');
  assert.equal(vocativeOf('Adam'), 'Adame');
  assert.equal(vocativeOf('Pavel'), 'Pavle');
  assert.equal(vocativeOf('Ondra'), 'Ondro');
  assert.equal(vocativeOf('Petr'), 'Petře');
  const forms = nameForms('Josef Gattermayer');
  assert.ok(forms.forms.includes('Gattermayerem'));
  assert.deepEqual(forms.vocatives, ['Josefe']);
});

// -- the YouTube pairing ----------------------------------------------------

test('an episode pairs with BOTH of its YouTube copies, and an unpaired upload is reported', () => {
  const items = fixtureItems();
  const episodes = items.map((item) => ({
    video_id: kryptospaceEpisodeId(item.guid), title: item.title, duration_sec: item.duration_sec, n: item.episode_number,
  }));
  const rows = [
    ...parseListing(fs.readFileSync(path.join(FIXTURES, 'youtube_videos_sample.tsv'), 'utf8'), 'videos'),
    ...parseListing(fs.readFileSync(path.join(FIXTURES, 'youtube_streams_sample.tsv'), 'utf8'), 'streams'),
  ];
  const { matches, youtubeOnly } = matchEpisodes(episodes, rows);
  const idsOf = (n) => (matches.get(episodes.find((e) => e.n === n).video_id) || { ids: [] }).ids;

  assert.deepEqual(idsOf(370).sort(), ['9vEVo96Jju0', 'CePGJKIVT9s'].sort());
  assert.deepEqual(idsOf(369).sort(), ['YVPGKNRYyng', 'tDBWKdW-fkQ'].sort());
  assert.deepEqual(idsOf(1), ['sgbtQUxPF-Q']);
  assert.deepEqual(idsOf(361), ['xHFVYBugziE'], 'the live stream pairs by title and a close duration');
  // HOPIUM#40 has no podcast episode: it is reported, never forced onto one.
  assert.deepEqual(youtubeOnly.map((r) => r.id), ['fGf5Mb3sgVE']);
});

test('a listing with a literal "\\t" separator is read like a real tab', () => {
  const rows = parseListing('sgbtQUxPF-Q\\t374\\tNA\\tNA\\tIntro: KryptoSpace je tady!', 'videos');
  assert.deepEqual(rows, [{ id: 'sgbtQUxPF-Q', duration: 374, title: 'Intro: KryptoSpace je tady!', tab: 'videos' }]);
});

// -- the shared normalizer and the Deepgram client ---------------------------

test('a STORED Deepgram transcript normalizes to its segments (it used to normalize to none)', () => {
  const stored = {
    video_id: 'kryptospace_x', provider: 'deepgram', language: 'cs',
    segments: [
      { start_sec: 0, end_sec: 2.5, text: 'Ahoj Adame.', confidence: 0.9, speaker: 0 },
      { start_sec: 2.5, end_sec: 6, text: 'Ahoj Petře, díky za pozvání.', confidence: 0.95, speaker: 1 },
    ],
  };
  // The label the runner passes is the file's own `provider`.
  const segments = normalizeTranscript(stored, stored.provider);
  assert.equal(segments.length, 2);
  assert.equal(segments[1].speaker, 1);
});

test('a diarized response keeps its speakers; an undiarized one keeps its old shape exactly', () => {
  const diarized = { results: { utterances: [
    { start: 0, end: 1, transcript: 'Bitcoin půjde dolů.', confidence: 0.9, speaker: 2 },
  ] } };
  assert.deepEqual(normalizeTranscript(diarized, 'deepgram'),
    [{ start_sec: 0, end_sec: 1, text: 'Bitcoin půjde dolů.', confidence: 0.9, speaker: 2 }]);

  const plain = { results: { utterances: [{ start: 0, end: 1, transcript: 'Ahoj.', confidence: 0.8 }] } };
  assert.deepEqual(normalizeTranscript(plain, 'deepgram'),
    [{ start_sec: 0, end_sec: 1, text: 'Ahoj.', confidence: 0.8 }]);
  assert.ok(!('speaker' in normalizeTranscript(plain, 'deepgram')[0]));
});

test('a diarized word list splits where the voice changes, never mid-voice', () => {
  const words = (list) => ({ results: { channels: [{ alternatives: [{ words: list }] }] } });
  const segments = normalizeTranscript(words([
    { word: 'ahoj', punctuated_word: 'Ahoj', start: 0, end: 0.4, confidence: 0.9, speaker: 0 },
    { word: 'adame', punctuated_word: 'Adame', start: 0.4, end: 0.8, confidence: 0.9, speaker: 0 },
    { word: 'ahoj', punctuated_word: 'Ahoj', start: 1, end: 1.3, confidence: 0.9, speaker: 1 },
  ]), 'deepgram');
  assert.deepEqual(segments.map((s) => [s.text, s.speaker]), [['Ahoj Adame', 0], ['Ahoj', 1]]);
});

test('diarization is a per-call choice, OFF unless asked for', () => {
  assert.equal(requestParams().diarize, 'false');
  assert.equal(requestParams({ language: 'cs' }).diarize, 'false');
  assert.equal(requestParams({ language: 'cs', diarize: true }).diarize, 'true');
});

// -- the catalog tool, end to end on a scratch catalog ------------------------

test('the catalog tool writes the episodes, the audit row first, and is idempotent', () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kryptospace-catalog-'));
  const dbPath = path.join(scratch, 'state.sqlite');
  const run = () => spawnSync(process.execPath, [
    TOOL, '--feed-file', FEED, '--db', dbPath, '--snapshot-dir', path.join(scratch, 'catalog'),
    '--kind', 'fixture', '--json',
  ], { encoding: 'utf8', env: { ...process.env } });

  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const summary = JSON.parse(first.stdout);
  assert.equal(summary.items, 8);
  assert.equal(summary.inserted, 8);
  assert.equal(summary.updated, 0);

  const db = new DatabaseSync(dbPath);
  db.prepare('ATTACH DATABASE ? AS derived').run(path.join(scratch, 'derived.sqlite'));
  const videos = db.prepare("SELECT video_id, status, channel, upload_date FROM videos WHERE channel = 'kryptospace'").all();
  assert.equal(videos.length, 8);
  assert.ok(videos.every((v) => v.status === 'pending'));
  assert.ok(videos.every((v) => /^kryptospace_[0-9a-f-]{36}$/.test(v.video_id)));
  assert.ok(videos.every((v) => /^\d{8}$/.test(v.upload_date)));

  const episodes = db.prepare('SELECT * FROM derived.kryptospace_episodes').all();
  assert.equal(episodes.length, 8);
  const hopium = episodes.find((e) => e.series === 'hopium');
  assert.equal(hopium.kind, 'market');
  assert.ok(JSON.parse(hopium.participants_json).includes('Ondra Surka'));

  const runs = db.prepare("SELECT * FROM catalog_runs WHERE channel = 'kryptospace'").all();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].kind, 'fixture');
  assert.equal(runs[0].row_count, 8);
  assert.equal(runs[0].inserted_count, 8);
  assert.equal(runs[0].listing_complete, 1);
  assert.equal(runs[0].row_count_kind, 'listing_rows');

  // Another stage's columns must survive a re-run.
  const someId = videos[0].video_id;
  db.prepare("UPDATE videos SET status = 'done', download_path = 'x.mp3' WHERE video_id = ?").run(someId);
  db.prepare("UPDATE derived.kryptospace_episodes SET deepgram_status = 'transcribed', primary_provider = 'deepgram' WHERE video_id = ?").run(someId);
  db.close();

  const second = run();
  assert.equal(second.status, 0, second.stderr);
  const again = JSON.parse(second.stdout);
  assert.equal(again.inserted, 0);
  assert.equal(again.updated, 8);

  const db2 = new DatabaseSync(dbPath);
  db2.prepare('ATTACH DATABASE ? AS derived').run(path.join(scratch, 'derived.sqlite'));
  const kept = db2.prepare('SELECT status, download_path FROM videos WHERE video_id = ?').get(someId);
  assert.equal(kept.status, 'done');
  assert.equal(kept.download_path, 'x.mp3');
  const keptEp = db2.prepare('SELECT deepgram_status, primary_provider FROM derived.kryptospace_episodes WHERE video_id = ?').get(someId);
  assert.equal(keptEp.deepgram_status, 'transcribed');
  assert.equal(keptEp.primary_provider, 'deepgram');
  assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM catalog_runs WHERE channel = 'kryptospace'").get().n, 2);
  db2.close();

  // The tool attached the scratch catalog's OWN derived file, never the
  // committed one.
  assert.ok(fs.existsSync(path.join(scratch, 'derived.sqlite')));
});

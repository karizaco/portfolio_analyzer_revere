'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Catalog every KryptoSpace episode from the podcast's RSS feed.
//
// WHAT IT WRITES
//
//   videos                 one row per episode: channel 'kryptospace',
//                          status 'pending' (a transcript source -- the OCR
//                          downloaders never fetch it), upload_date = the
//                          date the publisher wrote
//   kryptospace_episodes   the episode's metadata, its show notes, its
//                          classification (series, kind, people, sponsors)
//   catalog_runs           the audit row, written FIRST
//
// THE AUDIT ROW IS WRITTEN BEFORE THE WORK, and its counters are filled in
// afterwards. Two tools in this repository wrote their audit row only at
// the end (or inside the transaction that wrote the rows), so an
// interrupted run kept its rows and lost its record. A run that is cut
// short must still leave a row saying what it did.
//
// IT NEVER TOUCHES `status`, `download_path` OR A TRANSCRIPT COLUMN. A
// re-run updates the title, the date and the metadata, and leaves alone
// everything another stage wrote.
//
// WHY NOT `runWhiteboardWorker.js catalog`
//
// The worker labels an unrecognised source URL 'revere' (its default), and
// Revere is an OCR channel, so the OCR downloader would then try to fetch
// the episodes. The worker now recognises this feed, but the podcast has
// its own catalog tool anyway: the worker is a yt-dlp front end and this is
// an RSS reader.
//
// Usage:
//   node tools/catalogKryptospace.js                    # fetch the feed and catalog it
//   node tools/catalogKryptospace.js --dry-run          # read and classify, write nothing
//   node tools/catalogKryptospace.js --feed-file f.xml  # a feed already on disk
//   node tools/catalogKryptospace.js --db scratch.sqlite --json

const fs = require('node:fs');
const path = require('node:path');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { parseFeed } = require('../src/podcast/rssFeed');
const {
  KRYPTOSPACE_CHANNEL,
  KRYPTOSPACE_FEED_URL,
  kryptospaceEpisodeId,
} = require('../src/kryptospace/channel');
const { classifyEpisode } = require('../src/kryptospace/contentFilter');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const SCHEMA_PATH = path.join(ROOT, 'data', 'db', 'schema.sql');

const argv = process.argv.slice(2);

function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? path.resolve(readFlag('--db')) : DEFAULT_DB_PATH,
  feedFile: readFlag('--feed-file') ? path.resolve(readFlag('--feed-file')) : '',
  snapshotDir: readFlag('--snapshot-dir') ? path.resolve(readFlag('--snapshot-dir')) : '',
  kind: readFlag('--kind') === 'fixture' ? 'fixture' : 'live',
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

/**
 * The repository-relative form of a path inside the repository, absolute
 * otherwise (the catalog's portable-path rule).
 *
 * @param {string} absolute
 * @returns {string}
 */
function portable(absolute) {
  const rel = path.relative(ROOT, absolute);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.replace(/\\/g, '/');
  return absolute;
}

/**
 * Read the feed: from a file, or over HTTP with a generic client name.
 *
 * @returns {Promise<{xml: string, sourceUrl: string}>}
 */
async function readFeed() {
  if (options.feedFile) {
    return { xml: fs.readFileSync(options.feedFile, 'utf8'), sourceUrl: KRYPTOSPACE_FEED_URL };
  }
  const response = await fetch(KRYPTOSPACE_FEED_URL, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 (podcast-catalog)' },
  });
  if (!response.ok) throw new Error(`feed fetch failed: HTTP ${response.status}`);
  return { xml: await response.text(), sourceUrl: KRYPTOSPACE_FEED_URL };
}

/**
 * Save the feed as fetched, so the run can be re-read later. The catalog
 * directory is untracked, like every other run snapshot.
 *
 * @param {string} xml
 * @returns {string} the absolute path written
 */
function writeSnapshot(xml) {
  const dir = options.snapshotDir
    || path.join(path.dirname(options.dbPath), 'catalog');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
  const file = path.join(dir, `kryptospace_feed_${stamp}.xml`);
  fs.writeFileSync(file, xml, 'utf8');
  return file;
}

/**
 * The episode numbers missing from 1..max -- reported, never guessed at.
 *
 * @param {Array<{episode_number: number|null}>} items
 * @returns {number[]}
 */
function missingEpisodeNumbers(items) {
  const numbers = items.map((item) => item.episode_number).filter((n) => Number.isInteger(n));
  if (!numbers.length) return [];
  const have = new Set(numbers);
  const max = Math.max(...numbers);
  const out = [];
  for (let n = 1; n <= max; n += 1) if (!have.has(n)) out.push(n);
  return out;
}

async function main() {
  const { xml, sourceUrl } = await readFeed();
  const { channel, items } = parseFeed(xml);
  if (!items.length) throw new Error('the feed holds no episodes');

  const episodes = items.map((item) => {
    const videoId = kryptospaceEpisodeId(item.guid);
    return { videoId, item, cls: classifyEpisode(item) };
  });

  const ids = new Set();
  const duplicates = [];
  for (const ep of episodes) {
    if (ids.has(ep.videoId)) duplicates.push(ep.videoId);
    ids.add(ep.videoId);
  }
  if (duplicates.length) {
    throw new Error(`two episodes share one catalog id: ${duplicates.slice(0, 5).join(', ')}`);
  }

  const missing = missingEpisodeNumbers(items);
  const summary = {
    command: ['catalogKryptospace.js', ...argv],
    channel: KRYPTOSPACE_CHANNEL,
    feed: { title: channel.title, language: channel.language, author: channel.author, source_url: sourceUrl },
    items: items.length,
    hours: Number((items.reduce((s, i) => s + (i.duration_sec || 0), 0) / 3600).toFixed(1)),
    enclosure_gb: Number((items.reduce((s, i) => s + (i.enclosure_bytes || 0), 0) / 1e9).toFixed(2)),
    first_date: items.map((i) => i.publish_date).filter(Boolean).sort()[0] || '',
    last_date: items.map((i) => i.publish_date).filter(Boolean).sort().pop() || '',
    missing_episode_numbers: missing,
    by_series: {},
    by_kind: {},
    inserted: 0,
    updated: 0,
    not_listed: [],
    dry_run: options.dryRun,
  };
  for (const ep of episodes) {
    summary.by_series[ep.cls.series] = (summary.by_series[ep.cls.series] || 0) + 1;
    summary.by_kind[ep.cls.kind] = (summary.by_kind[ep.cls.kind] || 0) + 1;
  }

  if (options.dryRun) {
    report(summary);
    return;
  }

  const db = new DatabaseSync(options.dbPath);
  db.exec('PRAGMA busy_timeout = 30000');
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  attachDerived(db);

  const snapshot = writeSnapshot(xml);
  const now = new Date().toISOString();

  // THE AUDIT ROW FIRST, in its own statement, before any data is written.
  // The listing is the publisher's whole feed (episode #1 is in it), so it
  // is complete; a missing episode number is reported in the summary.
  const run = db.prepare(`
    INSERT INTO catalog_runs (
      source_url, channel, command_json, raw_output_path, row_count,
      inserted_count, updated_count, missing_upload_dates, malformed_rows,
      created_at, kind, not_listed_count, listing_complete, row_count_kind
    ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, 0, ?, ?, 0, 1, 'listing_rows')
  `).run(
    sourceUrl,
    KRYPTOSPACE_CHANNEL,
    JSON.stringify(summary.command),
    portable(snapshot),
    items.length,
    items.filter((i) => !i.publish_date).length,
    now,
    options.kind,
  );
  const runId = Number(run.lastInsertRowid);

  const existing = new Set(
    db.prepare('SELECT video_id FROM videos WHERE channel = ?').all(KRYPTOSPACE_CHANNEL).map((r) => r.video_id),
  );

  const upsertVideo = db.prepare(`
    INSERT INTO videos (video_id, source_url, video_url, title, upload_date, status, channel, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET
      source_url = excluded.source_url,
      video_url = excluded.video_url,
      title = excluded.title,
      upload_date = excluded.upload_date,
      channel = excluded.channel,
      updated_at = excluded.updated_at
  `);
  const upsertEpisode = db.prepare(`
    INSERT INTO kryptospace_episodes (
      video_id, guid, episode_number, season_number, episode_type, title, link,
      published_at, publish_date, duration_sec, enclosure_url, enclosure_bytes, enclosure_type,
      notes_text, notes_links_json, series, series_number, kind, participants_json, guests_json,
      affiliations_json, sponsor_links_json, catalog_run_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(video_id) DO UPDATE SET
      guid = excluded.guid,
      episode_number = excluded.episode_number,
      season_number = excluded.season_number,
      episode_type = excluded.episode_type,
      title = excluded.title,
      link = excluded.link,
      published_at = excluded.published_at,
      publish_date = excluded.publish_date,
      duration_sec = excluded.duration_sec,
      enclosure_url = excluded.enclosure_url,
      enclosure_bytes = excluded.enclosure_bytes,
      enclosure_type = excluded.enclosure_type,
      notes_text = excluded.notes_text,
      notes_links_json = excluded.notes_links_json,
      series = excluded.series,
      series_number = excluded.series_number,
      kind = excluded.kind,
      participants_json = excluded.participants_json,
      guests_json = excluded.guests_json,
      affiliations_json = excluded.affiliations_json,
      sponsor_links_json = excluded.sponsor_links_json,
      catalog_run_id = excluded.catalog_run_id,
      updated_at = excluded.updated_at
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { videoId, item, cls } of episodes) {
      if (existing.has(videoId)) summary.updated += 1; else summary.inserted += 1;
      upsertVideo.run(videoId, sourceUrl, item.link, item.title, item.publish_date, KRYPTOSPACE_CHANNEL, now, now);
      upsertEpisode.run(
        videoId, item.guid, item.episode_number, item.season_number, item.episode_type, item.title, item.link,
        item.published_at, item.publish_date, item.duration_sec, item.enclosure_url, item.enclosure_bytes,
        item.enclosure_type, item.notes_text, JSON.stringify(item.notes_links), cls.series, cls.series_number,
        cls.kind, JSON.stringify(cls.participants), JSON.stringify(cls.guests),
        JSON.stringify(cls.affiliations), JSON.stringify(cls.sponsor_links), runId,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw error;
  }

  // An episode the catalog holds and the feed no longer lists is an
  // OBSERVATION (it may have been unpublished), never a reason to delete.
  summary.not_listed = [...existing].filter((id) => !ids.has(id));

  db.prepare(`
    UPDATE catalog_runs SET inserted_count = ?, updated_count = ?, not_listed_count = ? WHERE run_id = ?
  `).run(summary.inserted, summary.updated, summary.not_listed.length, runId);
  summary.catalog_run_id = runId;
  summary.snapshot = portable(snapshot);
  db.close();

  report(summary);
}

function report(summary) {
  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`[kryptospace-catalog] ${summary.items} episodes, ${summary.hours} h, ${summary.enclosure_gb} GB`
    + ` (${summary.first_date} .. ${summary.last_date})`);
  console.log(`[kryptospace-catalog] missing episode numbers: ${summary.missing_episode_numbers.join(', ') || 'none'}`);
  console.log(`[kryptospace-catalog] series: ${JSON.stringify(summary.by_series)}`);
  console.log(`[kryptospace-catalog] kind:   ${JSON.stringify(summary.by_kind)}`);
  if (summary.dry_run) {
    console.log('[kryptospace-catalog] dry run: nothing was written.');
    return;
  }
  console.log(`[kryptospace-catalog] inserted=${summary.inserted} updated=${summary.updated}`
    + ` not_listed=${summary.not_listed.length} run_id=${summary.catalog_run_id}`);
}

main().catch((error) => {
  console.error(`[kryptospace-catalog] failed: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
});

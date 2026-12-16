'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Pair every KryptoSpace episode with its YouTube copies (the caption fallback).
//
// YOUTUBE IS TOUCHED AT MOST TWICE, AND ONLY WHEN ASKED
//
// The pairing needs the channel's flat listing -- one yt-dlp invocation per
// tab (/videos, /streams), no per-video requests. By default the tool reads
// a listing ALREADY ON DISK (`--listing-dir`), so a re-run costs nothing.
// `--fetch` takes a fresh listing, and any sign of throttling stops the run:
// this machine's YouTube budget is shared with every other source's jobs,
// and the project's rule after a throttle is 30-60 minutes of quiet.
//
// WHAT IT WRITES
//
//   kryptospace_episodes.youtube_ids_json   the episode's YouTube ids, in
//                                           the order the caption fetcher
//                                           tries them
//   kryptospace_episodes.youtube_match      exact | prefix | retitled | ''
//   <listing-dir>/kryptospace_youtube_only.json
//                                           the uploads no episode claims
//                                           (live streams, YouTube-only
//                                           videos) -- reported, never forced
//
// Usage:
//   node tools/matchKryptospaceYoutube.js --listing-dir data/video_pipeline/catalog/kryptospace_youtube
//   node tools/matchKryptospaceYoutube.js --fetch
//   node tools/matchKryptospaceYoutube.js --dry-run --json

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { KRYPTOSPACE_CHANNEL, KRYPTOSPACE_YOUTUBE_URLS } = require('../src/kryptospace/channel');
const { matchEpisodes, parseListing } = require('../src/kryptospace/youtubeMatch');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const DEFAULT_LISTING_DIR = path.join(ROOT, 'data', 'video_pipeline', 'catalog', 'kryptospace_youtube');
const PY = process.platform === 'win32' ? 'py' : 'python3';

/**
 * Throttling, in every wording YouTube and yt-dlp use for it. Not the
 * shared RATE_LIMITED_PATTERN, whose bare `429\b` matches any number that
 * contains 429 (a duration, a byte count).
 */
const THROTTLE_PATTERN = /HTTP\s*Error\s*429|too many requests|rate.?limited|sign in to confirm|not a bot|page needs to be reloaded|try again later/i;

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? path.resolve(readFlag('--db')) : DEFAULT_DB_PATH,
  listingDir: readFlag('--listing-dir') ? path.resolve(readFlag('--listing-dir')) : DEFAULT_LISTING_DIR,
  fetch: argv.includes('--fetch'),
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

/**
 * Take a flat listing of one tab. UTF-8 output, written by yt-dlp itself
 * (`--print-to-file`), because the Windows console codepage mangles Czech
 * titles when the listing is read from stdout.
 *
 * @param {string} tab
 * @param {string} file
 */
function fetchListing(tab, file) {
  const url = KRYPTOSPACE_YOUTUBE_URLS[tab];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const partial = `${file}.part`;
  try { fs.unlinkSync(partial); } catch { /* none */ }
  const result = spawnSync(PY, [
    '-3', '-m', 'yt_dlp', '--no-update', '--flat-playlist', '--skip-download', '--ignore-errors',
    '--print-to-file', '%(id)s\t%(duration)s\t%(availability)s\t%(live_status)s\t%(title)s', partial,
    url,
  ], { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' }, timeout: 10 * 60 * 1000 });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  if (THROTTLE_PATTERN.test(output)) {
    throw new Error(`YouTube is throttling this IP (${tab} listing). Stop all YouTube activity for 30-60 minutes.`);
  }
  if (!fs.existsSync(partial) || fs.statSync(partial).size === 0) {
    throw new Error(`the ${tab} listing came back empty: ${output.trim().split('\n').slice(-2).join(' ')}`);
  }
  fs.renameSync(partial, file);
}

function main() {
  const files = { videos: path.join(options.listingDir, 'videos.tsv'), streams: path.join(options.listingDir, 'streams.tsv') };
  if (options.fetch) {
    for (const tab of ['videos', 'streams']) fetchListing(tab, files[tab]);
  }
  for (const [tab, file] of Object.entries(files)) {
    if (!fs.existsSync(file)) {
      throw new Error(`no ${tab} listing at ${file}; pass --listing-dir, or --fetch to take one`);
    }
  }
  const rows = [
    ...parseListing(fs.readFileSync(files.videos, 'utf8'), 'videos'),
    ...parseListing(fs.readFileSync(files.streams, 'utf8'), 'streams'),
  ];

  const db = new DatabaseSync(options.dbPath, options.dryRun ? { readOnly: true } : {});
  db.exec('PRAGMA busy_timeout = 30000');
  attachDerived(db);
  const episodes = db.prepare(`
    SELECT e.video_id, e.title, e.duration_sec, e.episode_number
      FROM kryptospace_episodes e JOIN videos v ON v.video_id = e.video_id
     WHERE v.channel = ?
  `).all(KRYPTOSPACE_CHANNEL);
  if (!episodes.length) throw new Error('no catalogued episodes: run tools/catalogKryptospace.js first');

  const { matches, unmatchedEpisodes, youtubeOnly } = matchEpisodes(episodes, rows);
  const how = {};
  for (const m of matches.values()) how[m.how] = (how[m.how] || 0) + 1;

  const summary = {
    youtube_rows: rows.length,
    episodes: episodes.length,
    matched: matches.size,
    by_how: how,
    episodes_with_two_or_more_copies: [...matches.values()].filter((m) => m.ids.length > 1).length,
    unmatched: unmatchedEpisodes.map((id) => {
      const ep = episodes.find((e) => e.video_id === id);
      return { video_id: id, episode_number: ep.episode_number, title: ep.title };
    }),
    youtube_only: youtubeOnly.map((r) => ({ id: r.id, tab: r.tab, duration: r.duration, title: r.title })),
  };

  if (!options.dryRun) {
    const update = db.prepare(`
      UPDATE kryptospace_episodes SET youtube_ids_json = ?, youtube_match = ?, updated_at = datetime('now')
       WHERE video_id = ?
    `);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const ep of episodes) {
        const m = matches.get(ep.video_id);
        update.run(JSON.stringify(m ? m.ids : []), m ? m.how : '', ep.video_id);
      }
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
      throw error;
    }
    fs.mkdirSync(options.listingDir, { recursive: true });
    fs.writeFileSync(path.join(options.listingDir, 'kryptospace_youtube_only.json'),
      JSON.stringify(summary.youtube_only, null, 2), 'utf8');
  }
  db.close();

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`[kryptospace-youtube] ${summary.matched}/${summary.episodes} episodes paired ${JSON.stringify(how)};`
    + ` ${summary.episodes_with_two_or_more_copies} have 2+ copies`);
  for (const u of summary.unmatched) console.log(`[kryptospace-youtube]   unpaired #${u.episode_number} ${u.title}`);
  console.log(`[kryptospace-youtube] ${summary.youtube_only.length} YouTube uploads belong to no episode`
    + ` (${summary.youtube_only.filter((r) => r.tab === 'streams').length} live streams)`);
  if (options.dryRun) console.log('[kryptospace-youtube] dry run: nothing was written.');
}

try {
  main();
} catch (error) {
  console.error(`[kryptospace-youtube] failed: ${error && error.message ? error.message : error}`);
  process.exit(1);
}

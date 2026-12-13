'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Catalogue the podcast shows this project follows.
//
// It reads each feed, records the episodes, and records what the feed
// actually serves: an episode whose enclosure is an MP3 can be
// transcribed, and an episode whose enclosure is a PAGE cannot. Both are
// catalogued, and the difference is recorded rather than discovered later.
//
// The measurement is the point of this tool: a show with 500 episodes and
// a page enclosure is a different proposition from a show with 120
// episodes and an MP3, and the difference decides what is worth
// transcribing.
//
// Usage:
//   node tools/catalogPodcasts.js
//   node tools/catalogPodcasts.js --show patria --json

const fs = require('node:fs');
const path = require('node:path');

const { parseFeed } = require('../src/podcast/rssFeed');
const { SHOWS, showKeys } = require('../src/podcasts/sources');
const { openCatalog } = require('../src/db/catalog');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'podcast_catalog.json');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  only: (readFlag('--show') || '').split(',').map((s) => s.trim()).filter(Boolean),
  out: readFlag('--out') ? path.resolve(readFlag('--out')) : DEFAULT_OUT,
  json: argv.includes('--json'),
};

/**
 * Whether an enclosure is MEDIA that can be fetched.
 *
 * @param {string} url
 * @returns {'audio'|'page'|''}
 */
function mediaKind(url) {
  const text = String(url || '').toLowerCase();
  if (!text) return '';
  if (/\.(mp3|m4a|aac|ogg|wav|opus)(\?|$)/.test(text)) return 'audio';
  return 'page';
}

async function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const wanted = options.only.length ? options.only : showKeys();
  const summary = [];

  for (const key of wanted) {
    const entry = SHOWS[key] || {};
    const fetchedAt = new Date().toISOString();
    const row = {
      show_key: key,
      title: entry.title || '',
      feed_url: entry.feed || '',
      language: entry.language || '',
      hosts: entry.hosts || '',
      description: '',
      publisher: entry.publisher || '',
      first_episode_at: '',
      last_episode_at: '',
      episodes_seen: 0,
      media_kind: '',
      status: 'pending',
      status_reason: '',
      last_fetch_at: fetchedAt,
    };

    try {
      const response = await fetch(entry.feed, {
        headers: { 'user-agent': 'Mozilla/5.0 (portfolio-analyzer podcast catalogue)' },
        redirect: 'follow',
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`feed returned HTTP ${response.status}`);
      const feed = parseFeed(await response.text());

      const episodes = feed.items || [];
      const kinds = new Set();
      const insert = db.prepare(`
        INSERT INTO podcast_episodes (
          show_key, guid, episode_number, title, link, published_at,
          publish_date, duration_sec, enclosure_url, enclosure_type,
          enclosure_bytes, media_kind, notes_text, first_observed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(show_key, guid) DO UPDATE SET
          title = excluded.title,
          media_kind = excluded.media_kind,
          enclosure_bytes = excluded.enclosure_bytes
      `);

      db.exec('BEGIN IMMEDIATE');
      try {
        for (const episode of episodes) {
          const kind = mediaKind(episode.enclosure_url);
          kinds.add(kind || 'none');
          insert.run(
            key,
            episode.guid || episode.link || String(episode.title || ''),
            episode.episode_number || null,
            episode.title || '',
            episode.link || '',
            episode.published_at || '',
            episode.publish_date || '',
            episode.duration_sec || null,
            episode.enclosure_url || '',
            episode.enclosure_type || '',
            episode.enclosure_bytes || 0,
            kind,
            episode.notes_text || '',
            fetchedAt,
          );
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }

      const times = episodes.map((episode) => episode.published_at || '').filter(Boolean).sort();
      row.episodes_seen = episodes.length;
      row.first_episode_at = times[0] || '';
      row.last_episode_at = times[times.length - 1] || '';
      row.media_kind = kinds.has('audio') ? 'audio' : 'page';
      row.description = String((feed.channel && feed.channel.title) || '').slice(0, 400);
      row.status = episodes.length ? 'ok' : 'empty';
      row.status_reason = episodes.length
        ? (row.media_kind === 'audio' ? '' : 'the enclosures are pages, so the episodes cannot be transcribed')
        : 'the feed served no episodes';
    } catch (error) {
      row.status = 'blocked';
      row.status_reason = error.message;
    }

    db.prepare(`
      INSERT INTO podcast_shows (
        show_key, title, feed_url, language, hosts, description, publisher,
        first_episode_at, last_episode_at, episodes_seen, media_kind, status,
        status_reason, last_fetch_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(show_key) DO UPDATE SET
        title = excluded.title,
        feed_url = excluded.feed_url,
        language = excluded.language,
        hosts = excluded.hosts,
        description = excluded.description,
        publisher = excluded.publisher,
        first_episode_at = excluded.first_episode_at,
        last_episode_at = excluded.last_episode_at,
        episodes_seen = excluded.episodes_seen,
        media_kind = excluded.media_kind,
        status = excluded.status,
        status_reason = excluded.status_reason,
        last_fetch_at = excluded.last_fetch_at
    `).run(
      row.show_key, row.title, row.feed_url, row.language, row.hosts, row.description,
      row.publisher, row.first_episode_at, row.last_episode_at, row.episodes_seen,
      row.media_kind, row.status, row.status_reason, row.last_fetch_at,
    );

    summary.push(row);
  }

  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    for (const row of summary) {
      console.log(
        `${row.show_key.padEnd(20)} ${String(row.status).padEnd(8)} eps=${String(row.episodes_seen).padStart(4)} `
        + `media=${row.media_kind.padEnd(6)} ${row.first_episode_at.slice(0, 10)}..${row.last_episode_at.slice(0, 10)}`,
      );
      if (row.status_reason) console.log(`    ${row.status_reason}`);
    }
    console.log(`catalogue written to ${options.out}`);
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});


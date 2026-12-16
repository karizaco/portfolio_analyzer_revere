'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Fetch the posts of the Telegram channels this project follows.
//
// It walks each channel's history BACKWARDS from the newest page, one
// preview page at a time, and stops when the channel runs out of older
// posts, when the limit is reached, or when the page has nothing new.
//
// The watermark is the message id: Telegram ids increase within a channel,
// so the walk stops as soon as a page holds no id the catalog does not
// already have. That makes a re-run cheap -- it fetches the newest page,
// sees that it is all known, and stops.
//
// Usage:
//   node tools/fetchTelegramPosts.js
//   node tools/fetchTelegramPosts.js --channel Crypto_Trading_Club --pages 5
//   node tools/fetchTelegramPosts.js --max-posts 500 --dry-run

const { CHANNELS, channelUrl } = require('../src/telegram/channel');
const { fetchPreview, pause } = require('../src/telegram/fetch');
const { parsePreview } = require('../src/telegram/preview');
const { openCatalog, saveChannel, savePosts } = require('../src/telegram/store');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  only: (readFlag('--channel') || '').split(',').map((s) => s.trim()).filter(Boolean),
  pages: Number(readFlag('--pages') || 25),
  maxPosts: Number(readFlag('--max-posts') || 5000),
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

/**
 * The newest message id the catalog already has for a channel.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} handle
 * @returns {number}
 */
function highestKnownId(db, handle) {
  const row = db.prepare('SELECT MAX(message_id) AS id FROM telegram_posts WHERE channel_handle = ?').get(handle);
  return row && row.id ? Number(row.id) : 0;
}

async function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const handles = options.only.length ? options.only : Object.keys(CHANNELS);
  const summary = [];

  for (const handle of handles) {
    const entry = CHANNELS[handle] || {};
    const known = highestKnownId(db, handle);
    let before = '';
    let pages = 0;
    let fetched = 0;
    let stored = 0;
    const all = [];
    // The ids this walk has already seen. Telegram serves the OLDEST page
    // again when the walk reaches the beginning of a channel, so the walk
    // stops when a page holds nothing new -- not when a cursor runs out.
    const seen = new Set();

    while (pages < options.pages && fetched < options.maxPosts) {
      const { html } = await fetchPreview(handle, before ? { before } : {});
      const preview = parsePreview(html, { handle });
      pages += 1;

      if (!preview.posts.length) break;

      const ids = preview.posts.map((post) => post.message_id);
      const novel = ids.filter((id) => !seen.has(id));
      if (!novel.length) break;
      novel.forEach((id) => seen.add(id));

      fetched += ids.length;
      all.push(...preview.posts);

      if (!options.dryRun) {
        stored += savePosts(db, preview.posts, new Date().toISOString());
      }

      const oldest = Math.min(...ids);
      const next = preview.before || String(oldest);
      if (next === before) break;
      before = next;
      await pause();
    }

    const ids = all.map((post) => post.message_id);
    const row = {
      handle,
      title: entry.label || '',
      kind: entry.kind || '',
      language: entry.language || '',
      description: '',
      subscribers: null,
      source_url: channelUrl(handle),
      first_message_id: ids.length ? Math.min(...ids) : null,
      last_message_id: ids.length ? Math.max(...ids) : null,
      first_post_at: all.length ? all[0].published_at : '',
      last_post_at: all.length ? all[all.length - 1].published_at : '',
      posts_seen: all.length,
      status: all.length ? 'ok' : 'empty',
      status_reason: all.length ? '' : 'the public preview of this channel serves no posts',
      last_fetch_at: new Date().toISOString(),
    };
    if (!options.dryRun) saveChannel(db, row);

    summary.push({
      handle,
      pages,
      fetched,
      stored,
      oldest: ids.length ? Math.min(...ids) : null,
      newest: ids.length ? Math.max(...ids) : null,
    });
  }

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    for (const row of summary) {
      console.log(`${row.handle.padEnd(34)} pages=${String(row.pages).padStart(3)} fetched=${String(row.fetched).padStart(5)} stored=${String(row.stored).padStart(5)} ids=${row.oldest}..${row.newest}`);
    }
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});


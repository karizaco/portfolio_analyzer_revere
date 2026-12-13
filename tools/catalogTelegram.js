'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Catalogue the Telegram channels this project follows.
//
// For every channel in src/telegram/channel.js it reads the public preview
// once, records what the channel IS (its title, its description, its
// subscriber count) and how much of it the preview serves, and writes the
// catalogue row.
//
// A channel whose preview serves NO posts is recorded with status `empty`
// and a reason. That is a MEASUREMENT, not a failure: the channel exists,
// it is reachable, and it publishes nothing the preview shows. It is the
// same contract the coverage funnel uses -- a stage that has not been
// checked is `unknown`, never zero.
//
// Usage:
//   node tools/catalogTelegram.js
//   node tools/catalogTelegram.js --channel TradeCZ
//   node tools/catalogTelegram.js --json

const { CHANNELS, channelUrl } = require('../src/telegram/channel');
const { fetchPreview } = require('../src/telegram/fetch');
const { parsePreview } = require('../src/telegram/preview');
const { openCatalog, saveChannel } = require('../src/telegram/store');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  only: (readFlag('--channel') || '').split(',').map((s) => s.trim()).filter(Boolean),
  json: argv.includes('--json'),
};

async function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const rows = [];
  const handles = options.only.length ? options.only : Object.keys(CHANNELS);

  for (const handle of handles) {
    const entry = CHANNELS[handle] || {};
    const fetchedAt = new Date().toISOString();
    let row = {
      handle,
      title: entry.label || '',
      kind: entry.kind || '',
      language: entry.language || '',
      description: '',
      subscribers: null,
      source_url: channelUrl(handle),
      first_message_id: null,
      last_message_id: null,
      first_post_at: '',
      last_post_at: '',
      posts_seen: 0,
      status: 'pending',
      status_reason: '',
      last_fetch_at: fetchedAt,
    };

    try {
      const { html } = await fetchPreview(handle);
      const preview = parsePreview(html, { handle });
      const posts = preview.posts;
      const ids = posts.map((post) => post.message_id);
      row.title = preview.channel.title || entry.label || '';
      row.description = preview.channel.description || '';
      row.subscribers = preview.channel.subscribers;
      row.posts_seen = posts.length;
      row.first_message_id = ids.length ? Math.min(...ids) : null;
      row.last_message_id = ids.length ? Math.max(...ids) : null;
      row.first_post_at = posts.length ? posts[0].published_at : '';
      row.last_post_at = posts.length ? posts[posts.length - 1].published_at : '';
      row.status = posts.length ? 'ok' : 'empty';
      row.status_reason = posts.length
        ? ''
        : 'the public preview of this channel serves no posts';
    } catch (error) {
      row.status = 'blocked';
      row.status_reason = error.message;
    }

    saveChannel(db, row);
    rows.push(row);
  }

  if (options.json) {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    for (const row of rows) {
      console.log(
        `${row.handle.padEnd(34)} ${String(row.status).padEnd(8)} `
        + `posts=${String(row.posts_seen).padStart(3)} `
        + `ids=${row.first_message_id ?? '-'}..${row.last_message_id ?? '-'} `
        + `${row.first_post_at.slice(0, 10)}..${row.last_post_at.slice(0, 10)} `
        + `subs=${row.subscribers ?? '-'}`,
      );
      if (row.status_reason) console.log(`    ${row.status_reason}`);
    }
  }
  db.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

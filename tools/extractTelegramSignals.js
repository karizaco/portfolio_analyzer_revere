'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Read the calls out of every Telegram post and save them.
//
// For each channel it reads the posts the ingest stored, parses each one
// (src/telegram/parser.js) and REPLACES that channel's rows, so a re-run
// cannot leave a stale call behind.
//
// A post that makes no call produces no row: a signal wall is worse than
// no signal, because the report's whole value is that a signal means
// something.
//
// Usage:
//   node tools/extractTelegramSignals.js
//   node tools/extractTelegramSignals.js --channel UltraTradingChannel
//   node tools/extractTelegramSignals.js --dry-run --json

const { CHANNELS, PARSER_VERSION } = require('../src/telegram/channel');
const { parsePost } = require('../src/telegram/parser');
const { openCatalog, replaceReadings, replaceSignals } = require('../src/telegram/store');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  only: (readFlag('--channel') || '').split(',').map((s) => s.trim()).filter(Boolean),
  dryRun: argv.includes('--dry-run'),
  json: argv.includes('--json'),
};

function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const handles = options.only.length ? options.only : Object.keys(CHANNELS);
  const summary = [];

  for (const handle of handles) {
    // The channel's INSTRUMENT UNIVERSE decides what a bare capitalised
    // word may be. It is the source's own decision, and it lives in
    // src/telegram/channel.js with the channel.
    const entry = CHANNELS[handle] || {};
    const posts = db.prepare(
      'SELECT channel_handle, message_id, published_at, published_date, text FROM telegram_posts WHERE channel_handle = ? ORDER BY message_id',
    ).all(handle);

    const signals = [];
    const readings = [];
    for (const post of posts) {
      const parsed = parsePost(post.text, { universe: entry.universe });
      for (const signal of parsed.signals) {
        signals.push({
          ...signal,
          parser_version: PARSER_VERSION,
          channel_handle: post.channel_handle,
          message_id: post.message_id,
          posted_at: post.published_at,
          posted_date: post.published_date,
        });
      }
      for (const reading of parsed.readings) {
        readings.push({
          ...reading,
          parser_version: PARSER_VERSION,
          channel_handle: post.channel_handle,
          message_id: post.message_id,
          posted_at: post.published_at,
          posted_date: post.published_date,
        });
      }
    }

    if (!options.dryRun) {
      replaceSignals(db, handle, signals);
      replaceReadings(db, handle, readings);
    }

    const tickers = new Set(signals.map((row) => row.ticker));
    summary.push({
      handle,
      posts: posts.length,
      signals: signals.length,
      readings: readings.length,
      tickers: tickers.size,
      forward: signals.filter((row) => row.claim_kind === 'forward').length,
      retrospective: signals.filter((row) => row.claim_kind === 'retrospective').length,
    });
  }

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    for (const row of summary) {
      console.log(`${row.handle.padEnd(34)} posts=${String(row.posts).padStart(5)} signals=${String(row.signals).padStart(4)} (fwd ${row.forward} / retro ${row.retrospective}) readings=${String(row.readings).padStart(3)} tickers=${row.tickers}`);
    }
  }
  db.close();
}

main();


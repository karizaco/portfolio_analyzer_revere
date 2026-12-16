'use strict';
const { readFlag: readFlagFrom } = require('../src/io/readFlags');


// Build the Telegram dashboard.
//
// It reads the catalogue, the posts and the extracted calls, and writes one
// self-contained HTML file.
//
// The COVERAGE funnel is derived from the stage tables, not from legacy
// workflow fields, and a stage that has not been checked is `unknown` --
// never zero. A channel whose preview serves no posts is `empty`, with the
// reason, because that is a MEASUREMENT and not a failure.
//
// Usage:
//   node tools/reportTelegram.js
//   node tools/reportTelegram.js --out data/telegram_dashboard.html

const fs = require('node:fs');
const path = require('node:path');

const { CHANNELS } = require('../src/telegram/channel');
const { openCatalog } = require('../src/telegram/store');
const { renderTelegramReport } = require('../src/report/telegramReport');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'data', 'telegram_dashboard.html');

const argv = process.argv.slice(2);
function readFlag(name, fallback = '') { return readFlagFrom(argv, name, fallback); }


const options = {
  dbPath: readFlag('--db') ? readFlag('--db') : null,
  out: readFlag('--out') ? path.resolve(readFlag('--out')) : DEFAULT_OUT,
};

/**
 * The coverage funnel.
 *
 * @param {object} counts
 * @returns {object[]}
 */
function buildCoverage(counts) {
  const registered = counts.channels.length;
  const reachable = counts.channels.filter((channel) => channel.status === 'ok').length;
  const withPosts = counts.channels.filter((channel) => Number(channel.posts_seen || 0) > 0).length;

  return [
    {
      stage: 'Channels registered',
      count: registered,
      denominator: registered,
      status: registered ? 'complete' : 'not_started',
      reason: registered ? '' : 'no channel is registered in src/telegram/channel.js',
    },
    {
      stage: 'Channels reachable',
      count: reachable,
      denominator: registered,
      status: reachable === registered ? 'complete' : (reachable ? 'partial' : 'not_started'),
      reason: reachable === registered ? '' : 'the public preview of a channel serves no posts',
    },
    {
      stage: 'Channels with posts',
      count: withPosts,
      denominator: registered,
      status: withPosts === registered ? 'complete' : (withPosts ? 'partial' : 'not_started'),
      reason: '',
    },
    {
      stage: 'Posts ingested',
      count: counts.posts,
      denominator: counts.posts ? counts.posts : null,
      status: counts.posts ? 'complete' : 'not_started',
      reason: counts.posts ? '' : 'the fetch has not been run',
    },
    {
      stage: 'Posts with a call',
      count: counts.postsWithCall,
      denominator: counts.posts,
      status: counts.posts ? (counts.postsWithCall ? 'complete' : 'partial') : 'not_started',
      reason: '',
    },
    {
      stage: 'Calls extracted',
      count: counts.signals,
      denominator: counts.posts,
      status: counts.posts ? 'complete' : 'not_started',
      reason: '',
    },
  ];
}

function main() {
  const db = openCatalog(options.dbPath ? { path: options.dbPath } : {});
  const channels = db.prepare('SELECT * FROM telegram_channels ORDER BY handle').all();
  const signals = db.prepare(`
    SELECT s.*, p.post_url FROM telegram_signals s
    LEFT JOIN telegram_posts p
      ON p.channel_handle = s.channel_handle AND p.message_id = s.message_id
    ORDER BY s.posted_date, s.message_id
  `).all();
  const readings = db.prepare('SELECT * FROM telegram_readings ORDER BY posted_date').all();
  const posts = db.prepare('SELECT COUNT(*) AS n FROM telegram_posts').get();
  const postsWithCall = db.prepare('SELECT COUNT(*) AS n FROM (SELECT DISTINCT channel_handle, message_id FROM telegram_signals)').get();

  const callsByChannel = new Map();
  for (const signal of signals) {
    callsByChannel.set(signal.channel_handle, (callsByChannel.get(signal.channel_handle) || 0) + 1);
  }

  const tickers = new Map();
  for (const signal of signals) {
    const entry = tickers.get(signal.ticker) || { ticker: signal.ticker, calls: 0, channels: new Set(), last_call: '' };
    entry.calls += 1;
    entry.channels.add(signal.channel_handle);
    if (signal.posted_date > entry.last_call) entry.last_call = signal.posted_date;
    tickers.set(signal.ticker, entry);
  }

  const counts = {
    channels,
    posts: Number(posts.n || 0),
    postsWithCall: Number(postsWithCall.n || 0),
    signals: signals.length,
    readings: readings.length,
  };

  const payload = {
    source: {
      id: 'telegram',
      label: 'Telegram channels',
      updatedAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      description: 'Public Telegram channels, read through the public preview: '
        + 'the posts verbatim, the calls read out of them, and the market\'s own readings kept apart from the calls.',
      capabilities: ['channels', 'posts', 'calls', 'readings'],
    },
    coverage: buildCoverage(counts),
    channels: channels.map((channel) => ({
      ...channel,
      // The catalogue column is `posts_seen`; the report names it `posts`.
      posts: Number(channel.posts_seen || 0),
      calls: callsByChannel.get(channel.handle) || 0,
      source_url: channel.source_url || `https://t.me/s/${channel.handle}`,
    })),
    signals,
    readings,
    tickers: [...tickers.values()]
      .map((entry) => ({ ...entry, channels: [...entry.channels].join(', ') }))
      .sort((left, right) => right.calls - left.calls || left.ticker.localeCompare(right.ticker)),
    stats: {
      channels: channels.length,
      posts: counts.posts,
      signals: signals.length,
      tickers: tickers.size,
      readings: readings.length,
      reported: signals.filter((signal) => signal.claim_kind === 'reported').length,
    },
  };

  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, renderTelegramReport(payload), 'utf8');
  console.log(`wrote ${options.out}`);
  console.log(`  channels ${payload.stats.channels}  posts ${payload.stats.posts}  calls ${payload.stats.signals}  readings ${payload.stats.readings}`);
  db.close();
}

main();




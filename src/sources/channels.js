'use strict';

/**
 * The channels, assembled from the sources' OWN modules.
 *
 * WHY THIS EXISTS
 *
 * Registering a source used to mean touching SIX places: the source's own
 * module, the Python worker's channel table, the worker's URL inference,
 * the transcript fetcher's defaults, a hard-coded `WHERE v.channel = '...'`
 * in the aggregator, and a batch of npm scripts. `docs/benzinga-source-plan.md`
 * §1.4 documented that in November 2025 and it was still true.
 *
 * The fix is not a bigger table. It is that the source's own module is the
 * ONE place a channel's identity lives, and everything else READS it:
 *
 *   the transcript fetcher   requires the source's module for its defaults
 *   the aggregators         require the source's module for the channel name
 *   the Python worker       reads config/channels.json, which is GENERATED
 *                            from the modules by tools/exportChannels.js
 *
 * The JSON exists only because the Python worker cannot require a JS
 * module. It is generated, committed, and pinned by a test -- so it cannot
 * drift from the modules without the test noticing.
 *
 * WHAT A CHANNEL FACT IS
 *
 *   channel     the logical name, as stored in `videos.channel`
 *   handle      the YouTube handle. NOT the same string as the channel.
 *   platform    youtube | podcast | telegram | web
 *   sourceUrls  the listings the channel publishes on
 *   transcript  how its transcripts are read, when it has any
 */

const SEVCIK = require('../sevcik/channel');
const T3LIVE = require('../t3live/channel');
const BENZINGA = require('../benzinga/channel');
const MARTINLUKKT = require('../martinlukkt/channel');
const FUNDEDMIND = require('../fundedmind/channel');
const KRYPTOSPACE = require('../kryptospace/channel');
const HEDGEYE = require('../hedgeye/channel');
const TELEGRAM = require('../telegram/channel');
const TRADECZ = require('../tradecz/channel');
const PAVELHALA = require('../pavelhala/channel');

/**
 * The listings of a channel, as a list.
 *
 * A channel module publishes its listings as an OBJECT keyed by the kind
 * of listing -- `{streams, videos, shorts, playlists}` -- and sometimes as
 * a plain array. The STREAM listing is the primary one for the transcript
 * channels (their most important content is live), so it comes first.
 *
 * @param {object|Array|string} value
 * @returns {string[]}
 */
function toUrlList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object') return [];
  const order = ['streams', 'videos', 'shorts', 'playlists'];
  const out = [];
  for (const key of order) {
    if (typeof value[key] === 'string' && value[key]) out.push(value[key]);
  }
  for (const entry of Object.values(value)) {
    if (typeof entry === 'string' && entry && !out.includes(entry)) out.push(entry);
  }
  return out;
}

/**
 * The channels, by logical name.
 *
 * The OCR channels are the two that have no module of their own -- their
 * URLs have only ever lived in the Python worker -- so their facts are
 * here, and that is the last of the six places to go.
 */
const CHANNELS = {
  revere: {
    inferPatterns: ['@revereasset', '/revereasset'],
    channel: 'revere',
    handle: '@revereasset',
    platform: 'youtube',
    sourceUrls: ['https://www.youtube.com/@revereasset/videos'],
    transcript: { subLangs: 'en', sttLanguage: 'en', vttSuffix: '' },
    note: 'An OCR channel: the whiteboard. It has no module of its own yet -- these facts are the only copy outside the Python worker. Its transcripts are English.',
  },
  qullamaggie: {
    inferPatterns: ['@qullamaggie', '/qullamaggie'],
    channel: 'qullamaggie',
    handle: '@Qullamaggie',
    platform: 'youtube',
    sourceUrls: ['https://www.youtube.com/@Qullamaggie/videos'],
    transcript: { subLangs: 'en', sttLanguage: 'en', vttSuffix: '' },
    note: 'An OCR channel: the chart stream. Same as revere -- no module of its own yet. Its transcripts are English, measured on 2026-12-17: 16 of 20 sampled videos carry YouTube automatic captions.',
  },
  davidsevcik: {
    channel: SEVCIK.SEVCIK_CHANNEL,
    handle: SEVCIK.SEVCIK_HANDLE,
    platform: 'youtube',
    inferPatterns: ['@davidsevcik-sved4697', '/davidsevcik-sved4697'],
    sourceUrls: toUrlList(SEVCIK.SEVCIK_SOURCE_URLS || SEVCIK.SEVCIK_SOURCE_URL),
    transcript: SEVCIK.TRANSCRIPT_DEFAULTS,
    infer: SEVCIK.channelFromSourceUrl,
  },
  t3live: {
    channel: T3LIVE.T3LIVE_CHANNEL,
    handle: T3LIVE.T3LIVE_HANDLE,
    platform: 'youtube',
    inferPatterns: ['@t3live', '/t3live'],
    sourceUrls: toUrlList(T3LIVE.T3LIVE_SOURCE_URLS || T3LIVE.T3LIVE_SOURCE_URL),
    transcript: T3LIVE.TRANSCRIPT_DEFAULTS,
    infer: T3LIVE.channelFromSourceUrl,
  },
  benzinga: {
    channel: BENZINGA.BENZINGA_CHANNEL,
    handle: BENZINGA.BENZINGA_HANDLE,
    platform: 'youtube',
    inferPatterns: ['@benzinga'],
    sourceUrls: toUrlList(BENZINGA.BENZINGA_SOURCE_URLS || BENZINGA.BENZINGA_SOURCE_URL),
    transcript: BENZINGA.TRANSCRIPT_DEFAULTS,
    infer: BENZINGA.channelFromSourceUrl,
  },
  martinlukkt: {
    channel: MARTINLUKKT.MARTINLUKKT_CHANNEL,
    handle: MARTINLUKKT.MARTINLUKKT_HANDLE,
    platform: 'youtube',
    inferPatterns: ['@martinlukkt'],
    sourceUrls: toUrlList(MARTINLUKKT.MARTINLUKKT_SOURCE_URLS || MARTINLUKKT.MARTINLUKKT_SOURCE_URL),
    transcript: MARTINLUKKT.TRANSCRIPT_DEFAULTS,
    infer: MARTINLUKKT.channelFromSourceUrl,
  },
  fundedmind: {
    channel: FUNDEDMIND.FUNDEDMIND_CHANNEL,
    handle: FUNDEDMIND.FUNDEDMIND_HANDLE,
    platform: 'youtube',
    inferPatterns: ['@fundedmind'],
    sourceUrls: toUrlList(FUNDEDMIND.FUNDEDMIND_SOURCE_URLS || FUNDEDMIND.FUNDEDMIND_SOURCE_URL),
    transcript: FUNDEDMIND.TRANSCRIPT_DEFAULTS,
    infer: FUNDEDMIND.channelFromSourceUrl,
  },
  tradecz: {
    channel: TRADECZ.TRADECZ_CHANNEL,
    handle: TRADECZ.TRADECZ_HANDLE,
    platform: 'youtube',
    sourceUrls: toUrlList(TRADECZ.TRADECZ_SOURCE_URLS || TRADECZ.TRADECZ_SOURCE_URL),
    transcript: TRADECZ.TRANSCRIPT_DEFAULTS,
    inferPatterns: ['@tradecz-petrplechac', '/tradecz-petrplechac'],
    infer: TRADECZ.channelFromSourceUrl,
    note: 'The TradeCZ podcast\'s YouTube mirror -- the SAME PERSON as the Discord and Telegram sources, so the tradecz family. The captions are FREE (cs-orig), which matters while the Deepgram account is out of credit.',
  },
  kryptospace: {
    inferPatterns: ['feed.podbean.com/kryptospace', '@kryptospacecz'],
    channel: KRYPTOSPACE.KRYPTOSPACE_CHANNEL,
    handle: KRYPTOSPACE.KRYPTOSPACE_YOUTUBE_HANDLE,
    platform: 'podcast',
    sourceUrls: [],
    transcript: null,
    infer: KRYPTOSPACE.channelFromSourceUrl,
    note: 'A PODCAST: the catalogue is its RSS feed, not a YouTube listing. The YouTube handle is only its mirror.',
  },
  hedgeye: {
    channel: HEDGEYE.HEDGEYE_CHANNEL,
    handle: HEDGEYE.HEDGEYE_HANDLE,
    platform: 'youtube',
    inferPatterns: ['@hedgeye', HEDGEYE.HEDGEYE_CHANNEL_ID.toLowerCase()],
    sourceUrls: toUrlList(HEDGEYE.HEDGEYE_SOURCE_URLS),
    transcript: HEDGEYE.TRANSCRIPT_DEFAULTS,
    infer: HEDGEYE.channelFromSourceUrl,
    note: 'Keith McCullough\'s firm. Measured 2026-12-15: 4,059 videos on /videos (2013-07-23..2026-12-12), 73 livestreams on /streams (oldest 2014-10-17), and English auto-captions (`en`, `en-orig`) on 7 of 7 sampled videos from 2013 to 2026. The SAME episodes as the podcast feed, so the same person and the same family.',
  },
  spreadcharts: {
    channel: PAVELHALA.PAVELHALA_CHANNEL,
    handle: PAVELHALA.PAVELHALA_HANDLE,
    platform: 'youtube',
    sourceUrls: toUrlList(PAVELHALA.PAVELHALA_SOURCE_URLS),
    transcript: PAVELHALA.TRANSCRIPT_DEFAULTS,
    inferPatterns: ['@spreadcharts'],
    infer: PAVELHALA.channelFromSourceUrl,
    note: 'Pavel Hala’s secondary YouTube source. His primary source is SpreadCharts Research; both belong to one author family.',
  },
  telegram: {
    channel: TELEGRAM.CHANEL_HANDLES ? 'telegram' : 'telegram',
    handle: '',
    platform: 'telegram',
    sourceUrls: [],
    transcript: null,
    note: 'Not a YouTube channel: the catalogue is the public preview at t.me/s/<handle>, per channel.',
  },
};

/**
 * The channel a source URL belongs to, or '' when it is not one of them.
 *
 * Each channel's OWN module answers this, because the rule for what
 * recognises a URL is the source's own. The OCR channels are matched on
 * their handle.
 *
 * @param {string} sourceUrl
 * @returns {string}
 */
function channelFromSourceUrl(sourceUrl) {
  const url = String(sourceUrl || '').toLowerCase();
  if (!url) return '';
  for (const entry of Object.values(CHANNELS)) {
    if (typeof entry.infer === 'function') {
      const channel = entry.infer(sourceUrl);
      if (channel) return channel;
    }
  }
  if (url.includes('@revereasset') || url.includes('/revereasset')) return 'revere';
  if (url.includes('@qullamaggie') || url.includes('/qullamaggie')) return 'qullamaggie';
  return '';
}

/**
 * The primary listing of a channel.
 *
 * @param {string} channel
 * @returns {string}
 */
function sourceUrlFor(channel) {
  const entry = CHANNELS[String(channel || '')];
  if (!entry) return '';
  return entry.sourceUrls[0] || '';
}

/**
 * The transcript defaults of a channel, or null.
 *
 * @param {string} channel
 * @returns {object|null}
 */
function transcriptDefaults(channel) {
  const entry = CHANNELS[String(channel || '')];
  return entry ? entry.transcript : null;
}

/**
 * The JSON shape that is written to `config/channels.json`.
 *
 * The functions cannot be serialised, so the JSON carries the FACTS and
 * the inference is re-derived from them -- and the exporter's test checks
 * that the JSON and the modules agree.
 *
 * @returns {object}
 */
function toJson() {
  const out = {};
  for (const [name, entry] of Object.entries(CHANNELS)) {
    out[name] = {
      channel: entry.channel,
      handle: entry.handle,
      platform: entry.platform,
      sourceUrls: entry.sourceUrls,
      transcript: entry.transcript,
      // The serialisable form of the inference: the strings a URL must
      // carry to belong to this channel. The module's own `infer` function
      // is the authority; the test says the two agree.
      inferPatterns: entry.inferPatterns || [],
      note: entry.note || '',
    };
  }
  return out;
}

module.exports = {
  CHANNELS,
  toUrlList,
  channelFromSourceUrl,
  sourceUrlFor,
  toJson,
  transcriptDefaults,
};



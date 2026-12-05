'use strict';

// The KryptoSpace podcast's identity.
//
// WHAT THE SOURCE IS (measured 2026-12-03, read-only)
//
// A CZECH crypto podcast by Petr Lukáč, hosted on Podbean. Its RSS feed is
// COMPLETE: 369 items, `itunes:episode` 1..370 with only #367 absent,
// 26 Oct 2022 -> today, 182 hours of MP3 (19.7 GB). There are no
// publisher transcripts and no chapters, so the text has to come from
// speech-to-text: Deepgram (`language=cs`, diarized) first, and YouTube's
// Czech auto-captions as the fallback -- the show mirrors 367 of its 369
// episodes on the YouTube channel @KryptoSpaceCZ.
//
// WHY THIS IS ITS OWN MODULE
//
// The logical name, the feed URL, the YouTube handle and the Apple id are
// four different strings, and none is derivable from another. Building an
// address from a name is how this project once stamped 1,582 rows with a
// DIFFERENT channel's URL, so every address is looked up here.
//
// THE CATALOG ID
//
// Podbean's GUID is `kryptospace.podbean.com/<uuid>` -- unique and stable,
// but it carries a dot and a slash, and the transcript runner only
// registers files named `^[\w-]{6,}\.json$`. The UUID alone is a legal
// filename and keeps the link to the GUID readable, so the id is
// `kryptospace_<uuid>`. A GUID that is not in Podbean's shape (the show
// could move hosts) falls back to a hash of the whole GUID, which is
// still deterministic and still filename-safe.

const crypto = require('node:crypto');

/** The logical channel name, as stored in `videos.channel`. */
const KRYPTOSPACE_CHANNEL = 'kryptospace';

/**
 * The RSS feed -- the catalog's spine.
 *
 * Overridable by the ENVIRONMENT so a test can point the catalog at a
 * fixture without rewriting this tracked file (the AsymTrading lesson: a
 * test that rewrote its channel module in place and was killed left the
 * real pipeline pointing at a dead localhost port).
 */
const KRYPTOSPACE_FEED_URL = process.env.KRYPTOSPACE_FEED_URL
  || 'https://feed.podbean.com/kryptospace/feed.xml';

/** Apple Podcasts listing (how the feed URL was found). */
const KRYPTOSPACE_APPLE_ID = 1651669631;
const KRYPTOSPACE_APPLE_URL = 'https://podcasts.apple.com/us/podcast/kryptospace/id1651669631';

/** The Czech podcast directory's page for the same feed. */
const KRYPTOSPACE_CESKEPODCASTY_URL = 'https://ceskepodcasty.cz/podcast/krypto-space';

/** The publisher's own site. */
const KRYPTOSPACE_SITE_URL = 'https://kryptospace.podbean.com';

/** The YouTube mirror -- the caption fallback. */
const KRYPTOSPACE_YOUTUBE_HANDLE = '@KryptoSpaceCZ';
const KRYPTOSPACE_YOUTUBE_URLS = {
  videos: `https://www.youtube.com/${KRYPTOSPACE_YOUTUBE_HANDLE}/videos`,
  streams: `https://www.youtube.com/${KRYPTOSPACE_YOUTUBE_HANDLE}/streams`,
};

/** The newsletter carrying the written "Týden v kryptu" (2023-04 .. 2024-05). */
const KRYPTOSPACE_SUBSTACK_URL = 'https://kryptospace.substack.com';

/** The language of the show. Passed PER CALL to Deepgram (it selects the acoustic model). */
const KRYPTOSPACE_LANGUAGE = 'cs';

/**
 * The YouTube caption track to ask for: the ORIGINAL Czech auto-captions.
 *
 * Only one. The listing also offers `cs`, but that is YouTube's Czech-to-
 * Czech "translation" of the same track, and asking for both makes yt-dlp
 * download both -- two requests to the throttled subtitle endpoint per
 * video for one transcript. (Measured 2026-12-03: `cs-orig`, `cs`, `en`
 * and `sk` are all listed, and no manual subtitles.)
 */
const KRYPTOSPACE_CAPTION_LANGS = ['cs-orig'];

const KRYPTOSPACE_ID_PREFIX = 'kryptospace_';

const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/i;

/**
 * The catalog id for an episode, from its RSS GUID.
 *
 * @param {string} guid
 * @returns {string} e.g. `kryptospace_9ea44b0d-e797-3f65-a827-e5af0d92d77b`
 */
function kryptospaceEpisodeId(guid) {
  const raw = String(guid == null ? '' : guid).trim();
  if (!raw) throw new Error('An episode needs a GUID to have a catalog id');
  const uuid = UUID_RE.exec(raw);
  if (uuid) return `${KRYPTOSPACE_ID_PREFIX}${uuid[1].toLowerCase()}`;
  const hash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 24);
  return `${KRYPTOSPACE_ID_PREFIX}g${hash}`;
}

/**
 * Is this catalog id one of ours?
 *
 * @param {string} videoId
 * @returns {boolean}
 */
function isKryptospaceId(videoId) {
  return String(videoId || '').startsWith(KRYPTOSPACE_ID_PREFIX);
}

/**
 * Does this source URL name the KryptoSpace podcast?
 *
 * @param {string} sourceUrl
 * @returns {boolean}
 */
function isKryptospaceSourceUrl(sourceUrl) {
  const lowered = String(sourceUrl || '').toLowerCase();
  return lowered.includes('feed.podbean.com/kryptospace')
    || lowered.includes('kryptospace.podbean.com')
    || lowered.includes('@kryptospacecz')
    || lowered.includes('podcasts.apple.com/us/podcast/kryptospace')
    || lowered.includes('ceskepodcasty.cz/podcast/krypto-space');
}

/**
 * The logical channel name for a source URL, or '' when it is not this source.
 *
 * @param {string} sourceUrl
 * @returns {string}
 */
function channelFromSourceUrl(sourceUrl) {
  return isKryptospaceSourceUrl(sourceUrl) ? KRYPTOSPACE_CHANNEL : '';
}

module.exports = {
  KRYPTOSPACE_APPLE_ID,
  KRYPTOSPACE_APPLE_URL,
  KRYPTOSPACE_CAPTION_LANGS,
  KRYPTOSPACE_CESKEPODCASTY_URL,
  KRYPTOSPACE_CHANNEL,
  KRYPTOSPACE_FEED_URL,
  KRYPTOSPACE_ID_PREFIX,
  KRYPTOSPACE_LANGUAGE,
  KRYPTOSPACE_SITE_URL,
  KRYPTOSPACE_SUBSTACK_URL,
  KRYPTOSPACE_YOUTUBE_HANDLE,
  KRYPTOSPACE_YOUTUBE_URLS,
  channelFromSourceUrl,
  isKryptospaceId,
  isKryptospaceSourceUrl,
  kryptospaceEpisodeId,
};

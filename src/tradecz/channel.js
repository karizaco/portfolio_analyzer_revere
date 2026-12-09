'use strict';

// The TradeCZ - Petr Plecháč channel's identity.
//
// WHY IT IS ITS OWN MODULE
//
// Because a channel's LOGICAL name and its YouTube HANDLE are different
// strings, and the project has already been bitten by that once: an early
// version of `fill-dates` built `https://www.youtube.com/@revere/videos` and
// stamped it on 1,582 Revere rows, and `@revere` is a DIFFERENT, unrelated
// channel. So a channel URL is never built by interpolating a slug -- it
// is looked up.
//
// THE CHANNEL IS THE PODCAST'S MIRROR
//
// Petr Plechac publishes the TradeCZ podcast, and the same episodes are on
// this YouTube channel. That matters twice over:
//
//   the captions are FREE. `cs-orig` -- Czech, original -- is an automatic
//   caption track, so a CZ podcast episode needs no transcription service
//   at all, and no credit. The Deepgram account this project has is out
//   of credit (measured 2026-12-08: HTTP 402 on the first request), and
//   the captions route does not need it.
//
//   the channel is the SAME HUMAN as the Discord and Telegram sources.
//   So every call read from it belongs to the `tradecz` family, and it is
//   one voice, not three.
//
// THE CONTENT IS CZECH TRADING
//
// Long-form episodes about the Czech and Slovak markets, equities, crypto
// and options, with guests. The transcript is read with the shared Czech
// extractor (src/sevcik/signalExtractor.js), which is what it was written
// for.

/** The logical channel name, as stored in `videos.channel`. */
const TRADECZ_CHANNEL = 'tradecz';

/** The YouTube handle. NOT the same string as the logical name. */
const TRADECZ_HANDLE = '@tradecz-petrplechac';

/** The channel's listing. */
const TRADECZ_SOURCE_URL = `https://www.youtube.com/${TRADECZ_HANDLE}/videos`;

/**
 * The two listings this channel publishes on.
 */
const TRADECZ_SOURCE_URLS = {
  /** Regular uploads: the podcast episodes and the interviews. */
  videos: TRADECZ_SOURCE_URL,
  /** Live streams, when there are any. */
  streams: `https://www.youtube.com/${TRADECZ_HANDLE}/streams`,
};

/**
 * How this channel's TRANSCRIPTS are read.
 *
 * Czech, with the original track first: `cs-orig` is the ORIGINAL caption
 * track and `cs` the automatic translation of it, and the original is the
 * one that carries the words. The VTT carries the channel in the name so
 * the intermediates stay untracked.
 */
const TRANSCRIPT_DEFAULTS = {
  subLangs: 'cs-orig,cs',
  deepgramLanguage: 'cs',
  vttSuffix: 'tradecz',
};

/**
 * Does this source URL name the TradeCZ channel?
 *
 * @param {string} sourceUrl
 * @returns {boolean}
 */
function isTradeczSourceUrl(sourceUrl) {
  const url = String(sourceUrl || '').toLowerCase();
  return url.includes('@tradecz-petrplechac') || url.includes('/tradecz-petrplechac');
}

/**
 * The channel a source URL names, or '' when it is not this one.
 *
 * @param {string} sourceUrl
 * @returns {string}
 */
function channelFromSourceUrl(sourceUrl) {
  return isTradeczSourceUrl(sourceUrl) ? TRADECZ_CHANNEL : '';
}

module.exports = {
  TRADECZ_CHANNEL,
  TRADECZ_HANDLE,
  TRADECZ_SOURCE_URL,
  TRADECZ_SOURCE_URLS,
  TRANSCRIPT_DEFAULTS,
  channelFromSourceUrl,
  isTradeczSourceUrl,
};

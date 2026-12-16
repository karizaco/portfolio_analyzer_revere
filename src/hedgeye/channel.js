'use strict';

// The Hedgeye channel's identity.
//
// WHAT THIS SOURCE IS (measured 2026-12-15, read-only)
//
// Hedgeye is Keith McCullough's firm, and it publishes the SAME PERSON in
// three places:
//
//   X           @KeithMcCullough  -- the daily calls, 7,602 posts indexed
//   YouTube     @hedgeye          -- 4,059 videos, 2013-07-23 .. 2026-12-12
//   Podcast     rss.buzzsprout.com/88009.rss -- 623 episodes, 2010-05-22 ..
//
// They are ONE voice, so they are ONE independence family
// (`src/sources/registry.js`, family `mccullough`). Counting them as three
// would manufacture consensus out of one man's morning.
//
// WHY THE YOUTUBE CHANNEL IS A SOURCE AND NOT A COPY
//
// The podcast and the YouTube channel carry THE SAME EPISODES -- "Did
// Anthropic Just Outmaneuver OpenAI? | Protect the Pile Episode 34" is
// Buzzsprout 20225243 (2026-12-05) AND YouTube 4AjbrpS-rXM. So YouTube
// is not more of the same; it is the same content with a deeper archive
// and a cheaper transcript:
//
//   - HISTORY. The podcast feed starts at 2010 and holds 623 episodes;
//     the YouTube channel starts 2013-07-23 and holds 4,059 videos. The
//     2013-2019 years -- the Quad 1/Quad 2 regime calls -- exist ONLY on
//     YouTube. That is where a "was he right in 2015?" question can be
//     answered at all.
//   - TRANSCRIPTS. Every sampled video has YouTube auto-captions in
//     English, `en` and `en-orig`, from 2013-07-23 to 2026-12-12
//     (7 of 7 sampled, 2013-07-23 / 2014-10-30 / 2016-03-10 / 2017-07-18
//     / 2018-11-02 / 2020-02-06 / 2026-12-12). The podcast needs
//     speech-to-text and a paid key; the captions are free and instant.
//   - VIDEO. A video can carry a CHART or a whiteboard, which the
//     podcast audio cannot. That is the same route Revere and Qullamaggie
//     take, and it is how a "Signal Strength" book would be read.
//
// WHAT IT COSTS
//
// 4,059 videos is a cataloguing job, not a crawl: the /videos tab is one
// yt-dlp listing, and the transcripts are per video. The corpus already
// holds 40,290 X posts and thousands of transcript hours; this source
// earns its place by HISTORY and by CAPTIONS, not by volume.
//
// WHY IT IS ITS OWN MODULE
//
// The logical name, the YouTube handle, the channel id and the podcast
// feed are four different strings, and none is derivable from another.
// Building an address from a name is how this project once stamped
// 1,582 rows with a DIFFERENT channel's URL, so every address is looked
// up here.

/** The logical channel name, as stored in `videos.channel`. */
const HEDGEYE_CHANNEL = 'hedgeye';

/** The independence family: one person, three media, one vote. */
const HEDGEYE_PERSON_KEY = 'mccullough';

/** The YouTube handle. NOT the same string as the logical name. */
const HEDGEYE_HANDLE = '@hedgeye';

/** The channel's id, as YouTube reports it. */
const HEDGEYE_CHANNEL_ID = 'UCkDxvN-bcxsKkvJ3yyiGSVQ';

/** The listings this channel publishes on. */
const HEDGEYE_SOURCE_URLS = {
  /** Prerecorded uploads: the 3-minute Macro Show cuts, interviews, explainers. */
  videos: `https://www.youtube.com/${HEDGEYE_HANDLE}/videos`,
  /** Livestreams: the daily show, 73 of them, the oldest 2014-10-17. */
  streams: `https://www.youtube.com/${HEDGEYE_HANDLE}/streams`,
  /** Shorts: not read. */
  shorts: `https://www.youtube.com/${HEDGEYE_HANDLE}/shorts`,
  /** The channel's playlist index. */
  playlists: `https://www.youtube.com/${HEDGEYE_HANDLE}/playlists`,
};

/** Primary catalog source (the videos listing -- it carries the archive). */
const HEDGEYE_SOURCE_URL = HEDGEYE_SOURCE_URLS.videos;

/** The podcast feed -- the same episodes, as audio. */
const HEDGEYE_PODCAST_FEED_URL = 'https://rss.buzzsprout.com/88009.rss';

/** Apple Podcasts listing (how the feed URL was found). */
const HEDGEYE_APPLE_ID = 1216703941;

/**
 * How this channel's TRANSCRIPTS are read.
 *
 * English, and the ORIGINAL English auto-captions first: `en-orig` is
 * the track YouTube's own ASR wrote, while `en` on a caption track is a
 * translation of it, and asking for both downloads both -- two requests
 * to a throttled endpoint for one transcript.
 */
const TRANSCRIPT_DEFAULTS = {
  subLangs: 'en-orig,en',
  sttLanguage: 'en',
  vttSuffix: 'hedgeye',
};

/**
 * Does this source URL name the Hedgeye channel?
 *
 * @param {string} sourceUrl
 * @returns {boolean}
 */
function isHedgeyeSourceUrl(sourceUrl) {
  const lowered = String(sourceUrl || '').toLowerCase();
  return lowered.includes('@hedgeye')
    || lowered.includes(HEDGEYE_CHANNEL_ID.toLowerCase());
}

/**
 * The logical channel name for a source URL, or '' when it is not ours.
 *
 * @param {string} sourceUrl
 * @returns {string}
 */
function channelFromSourceUrl(sourceUrl) {
  return isHedgeyeSourceUrl(sourceUrl) ? HEDGEYE_CHANNEL : '';
}

module.exports = {
  HEDGEYE_APPLE_ID,
  HEDGEYE_CHANNEL,
  HEDGEYE_CHANNEL_ID,
  HEDGEYE_HANDLE,
  HEDGEYE_PERSON_KEY,
  HEDGEYE_PODCAST_FEED_URL,
  HEDGEYE_SOURCE_URL,
  HEDGEYE_SOURCE_URLS,
  TRANSCRIPT_DEFAULTS,
  channelFromSourceUrl,
  isHedgeyeSourceUrl,
};

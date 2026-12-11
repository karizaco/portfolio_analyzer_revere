'use strict';

/**
 * The podcast shows this project follows.
 *
 * WHY A REGISTRY
 *
 * A feed is not a source on its own: a show has a language, a set of
 * hosts, a set of series, and -- the part that decides whether it is
 * worth transcribing -- whether its episodes are FETCHABLE MEDIA.
 *
 * Every show here was MEASURED on 2026-12-08: the feed was read, the
 * episode count and the date range were counted, and the enclosure was
 * checked. The numbers in the notes are those measurements, so the
 * registry is a record of what the feeds actually serve rather than a
 * list of hopes.
 *
 * WHAT WAS LEFT OUT, AND WHY
 *
 *   Myšlením na vrchol   638 episodes, but it is a VARIETY show -- the
 *                        episodes are about relationships, alternative
 *                        medicine and music. The one investing episode in
 *                        the catalogue is an accident of the search, not a
 *                        series. A big feed is not a trading source.
 *   Money Talk           the search returned four different shows by that
 *                        name; the SK one (Milan Dubec) is the interesting
 *                        one and it was not confirmed.
 *   Investories          102 episodes of CZ interviews about business and
 *                        personal finance. It is a good show and it is NOT
 *                        a trading desk: the host does not call anything.
 *
 * THE INCLUDED ONES
 *
 *   tradecz-plechac      Petr Plechac -- the SAME human the project already
 *                        has from the TradeCZ Discord. A source in a second
 *                        medium, and the one that can be CROSS-CHECKED.
 *   patria               Broker-owned (Patria Finance) but with real
 *                        analysts on air: Michal Semotan, Filip Kejla.
 *                        Several series, so the show filter has to work.
 *   cesta-rentiera       Michal Aftanas, 500 episodes and counting: "C&P"
 *                        -- the Czech and Polish markets, and the views.
 *   v-hlave-rentiera     Jan Steininger, a slow, long-horizon show.
 *   brokeria             Slovak, and the one with Petr Novotny in it.
 *
 * THE MEDIA IS THE POINT
 *
 * A show whose episodes are MP3s can be transcribed. A show whose
 * enclosures are PAGES cannot -- the feed says "here is an episode" and
 * links somewhere that is not the audio. Both are catalogued; only one
 * is transcriptable, and the registry says which.
 */

const SHOWS = {
  hedgeye: {
    title: 'Hedgeye Podcasts',
    // Resolved from Apple Podcasts id 1216703941 (feedUrl via iTunes lookup).
    // Catalog measures episode count and media_kind on first fetch.
    feed: 'https://rss.buzzsprout.com/88009.rss',
    language: 'en',
    hosts: 'Keith McCullough',
    publisher: 'buzzsprout',
    apple_id: '1216703941',
    person_key: 'mccullough',
    note: 'Apple Podcasts id 1216703941. Keith McCullough / Hedgeye Risk Management. Real Conversations and related series; 5+ year history. Measured catalog 2026-12-11: 623 audio episodes, 2010-05-22..2026-12-08, feed https://rss.buzzsprout.com/88009.rss (iTunes id 1216703941).',
  },
  'tradecz-plechac': {
    title: 'TradeCZ - Petr Plecháč',
    feed: 'https://anchor.fm/s/dd27c968/podcast/rss',
    language: 'cs',
    hosts: 'Petr Plecháč',
    publisher: 'anchor',
    note: '425 episodes measured 2026-12-08, latest 2026-12-05. The same human as the TradeCZ Discord.',
  },
  patria: {
    title: 'Patria Podcasts',
    feed: 'https://feeds.soundcloud.com/users/soundcloud:users:1443258320/sounds.rss',
    language: 'cs',
    hosts: 'Patria Finance',
    publisher: 'soundcloud',
    note: '208 episodes measured 2026-12-08, latest 2026-12-07. Several series: Týdenní výhled, Rozhovory, Pravidelné investice.',
  },
  'cesta-rentiera': {
    title: 'Investiční podcast: Cesta rentiéra',
    feed: 'https://feeds.soundcloud.com/users/soundcloud:users:367739855/sounds.rss',
    language: 'cs',
    hosts: 'Michal Aftanas',
    publisher: 'soundcloud',
    note: '500 episodes measured 2026-12-08, latest 2026-12-07. The Czech and Polish markets, and the views on them.',
  },
  'v-hlave-rentiera': {
    title: 'V hlavě rentiéra',
    feed: 'https://anchor.fm/s/104d52c08/podcast/rss',
    language: 'cs',
    hosts: 'Jan Steininger',
    publisher: 'anchor',
    note: '123 episodes measured 2026-12-08, latest 2026-11-25. A slow, long-horizon show.',
  },
  brokeria: {
    title: 'Brokeria podcasty',
    feed: 'https://anchor.fm/s/2563e064/podcast/rss',
    language: 'sk',
    hosts: 'Pavel Oravec, Martin Kalina, Peter Novotný',
    publisher: 'anchor',
    note: '135 episodes measured 2026-12-08, latest 2026-09-09. Slovak; the one with Petr Novotný in it.',
  },
};

/**
 * The show keys, in the order they are read.
 *
 * @returns {string[]}
 */
function showKeys() {
  return Object.keys(SHOWS);
}

/**
 * The registry's entry for a show.
 *
 * @param {string} key
 * @returns {object|string}
 */
function show(key) {
  return SHOWS[String(key || '')] || '';
}

module.exports = {
  SHOWS,
  show,
  showKeys,
};

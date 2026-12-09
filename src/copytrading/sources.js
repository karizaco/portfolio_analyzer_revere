'use strict';

/**
 * The copy traders this project follows.
 *
 * WHY A REGISTRY AND NOT A DISCOVERY CRAWL
 *
 * eToro's investor directory is behind a login: `/people/` redirects to
 * the sign-in page and the directory API answers "Authorization header is
 * required". So the universe cannot be discovered the way the other
 * sources' catalogues are -- it has to be named.
 *
 * And naming it is not a loss. The interesting question is not "what does
 * eToro's best copy trader look like" but "do the theses copy traders
 * publish -- in their own words, about their own trades -- actually
 * describe money they made". That is a question about PEOPLE, and a
 * registry of people answers it; a leaderboard of strangers does not.
 *
 * Every username here was VERIFIED against the public profile API on
 * 2026-12-08: each one answers HTTP 200 with a name, a country and a
 * strategy. A username that stops answering is recorded with a reason --
 * the trader renamed their account, or eToro closed the profile -- and
 * that is a MEASUREMENT, not a failure.
 */

const INVESTORS = {
  // The verified public profiles, with the label a report shows.
  marineladobreva: {
    label: 'Marinela Dobreva',
    note: 'Long-term investor; the profile states NVIDIA, Palantir and CrowdStrike theses with years.',
  },
  pavankp: {
    label: 'Pavan Kumar Pilla',
    note: 'eToro popular investor.',
  },
  willscuba: {
    label: 'William Featherstone',
    note: 'eToro investor profile.',
  },
  mantasdabk: {
    label: 'Mantas Dabkevicius',
    note: 'eToro investor; the portfolio page is public enough to be read by a search engine.',
  },
};

/**
 * The usernames, in the order they are read.
 *
 * @returns {string[]}
 */
function usernames() {
  return Object.keys(INVESTORS);
}

/**
 * The registry's entry for a username.
 *
 * @param {string} username
 * @returns {object|string}
 */
function investor(username) {
  return INVESTORS[String(username || '').toLowerCase()] || '';
}

module.exports = {
  INVESTORS,
  investor,
  usernames,
};


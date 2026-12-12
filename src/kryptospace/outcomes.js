'use strict';

/**
 * What may be scored for KryptoSpace, and how a score is labelled.
 *
 * THE SCORE IS PER PERSON
 *
 * A claim with no person is kept in the database and is not scored. Pooling
 * it into "the episode" would break the user's rule. A pool of named people
 * is a pool of people, and the tool says so; it is not an episode score.
 *
 * WHAT IS SCORED
 *
 * A forward claim, attributed to a person, whose subject sits in the verb's
 * own window, on an instrument Yahoo can price. Measured reasons for the
 * exclusions:
 *
 *   position     60 % on the hand-labelled sample -- recorded, not scored
 *   anaphora     the subject was guessed from earlier in the turn; most of
 *                the labelled rows were not calls at all
 *   ALTS         "the altcoins" has no price series
 *   no person    the captions could not say who spoke
 *
 * TRUST
 *
 * A solo format (the news digest, or a host-only episode) is the host, and
 * the caption model is a lower tier: its hand-labelled precision was 87.7 %,
 * and every error was a misplaced ">>". Deepgram's voice labels are their
 * own tier, and none have run yet.
 *
 * THE ENTRY DATE
 *
 * The publisher's date. The YouTube live date is not in the catalog, so it
 * is not used. Fetching it would be a YouTube request per episode, and the
 * user's rule is to be careful with that.
 *
 * CRYPTO'S WEEK
 *
 * The horizons are +7 and +30 calendar days, the same as every other source.
 * A crypto series has a bar on Saturday, so the seventh day is a crypto day.
 * SPY has no Saturday bar, so the same date snaps to the previous session.
 * That difference is the price series, not a second calendar.
 */

const { rosterPerson } = require('./people');

const UNPRICED = new Set(['ALTS', '']);

/**
 * The canonical name, when the roster knows this form.
 *
 * A guest the roster does not know is kept as written. Collapsing "Tilšer"
 * into "David Tilšer" needs a measured alias, and there is none yet.
 *
 * @param {string} name
 * @returns {string}
 */
function canonicalPerson(name) {
  const raw = String(name || '').trim();
  if (!raw) return '';
  const person = rosterPerson(raw);
  return person ? person.name : raw;
}

/**
 * solo | caption | deepgram | unattributed
 *
 * `deepgram` is the tier of an attribution made on a DIARIZED voice
 * (`voice_*`), whichever speech-to-text provider labelled the voices; the
 * value keeps its old name because the outcome files already carry it.
 *
 * @param {string} method
 * @returns {string}
 */
function trustTier(method) {
  const value = String(method || '');
  if (value.startsWith('solo')) return 'solo';
  if (value.startsWith('voice_')) return 'deepgram';
  if (value) return 'caption';
  return 'unattributed';
}

/**
 * A sponsored episode, and a founder interview.
 *
 * Both are INCLUDED in the corpus (the user's rule) and reported apart,
 * because a Bybit employee's call on bitcoin is not the same claim as the
 * host's.
 *
 * @param {object} episode
 * @returns {{sponsored: boolean, founder_interview: boolean, sponsor: string}}
 */
function episodeTags(episode) {
  let affiliations = [];
  try {
    affiliations = JSON.parse(episode.affiliations_json || '[]');
  } catch (_) {
    affiliations = [];
  }
  const sponsor = affiliations.find((item) => item === 'bybit' || item === 'trezor_partner'
    || String(item).startsWith('referral')) || '';
  return {
    sponsored: Boolean(sponsor),
    founder_interview: episode.kind === 'interview',
    sponsor,
  };
}

/**
 * Whether this claim enters the scored set.
 *
 * @param {object} claim
 * @returns {boolean}
 */
function isScorable(claim) {
  return claim.claim_kind === 'forward'
    && (claim.stance === 'bullish' || claim.stance === 'bearish')
    && Boolean(String(claim.person || '').trim())
    && claim.subject_from === 'window'
    && !UNPRICED.has(String(claim.proxy_ticker || ''));
}

/**
 * A normal-approximation interval for a hit rate. Empty when n is 0.
 *
 * @param {number} hits
 * @param {number} n
 * @returns {[number, number]|null}
 */
function hitRateInterval(hits, n) {
  if (!n) return null;
  const p = hits / n;
  const half = 1.96 * Math.sqrt((p * (1 - p)) / n);
  const round = (v) => Number(Math.min(1, Math.max(0, v)).toFixed(3));
  return [round(p - half), round(p + half)];
}

module.exports = {
  UNPRICED,
  canonicalPerson,
  episodeTags,
  hitRateInterval,
  isScorable,
  trustTier,
};

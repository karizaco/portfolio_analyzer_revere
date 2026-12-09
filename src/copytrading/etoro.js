'use strict';

/**
 * The copy-traders this project follows, and the eToro client that reads
 * them.
 *
 * WHAT IS PUBLIC AND WHAT IS NOT
 *
 * Measured 2026-12-08 against etoro.com:
 *
 *   PUBLIC, no login:
 *     GET /api/logininfo/v1.1/users/<username>
 *       the trader's name, their country, their strategy id, and -- the
 *       part this source is built on -- their OWN WORDS about their
 *       strategy and their theses.
 *   BEHIND A LOGIN:
 *     the portfolio, the performance, the equity curve, and the list of
 *     investors. `/people/` redirects to the sign-in page, and the
 *     portfolio API answers "Authorization header is required".
 *
 * So the PUBLIC layer is a source in its own right: a copy trader's
 * stated theses are DATED CALLS on named stocks, and the shared outcome
 * engine can score them against the price. "Being an early investor in
 * NVIDIA (2022), before its 10x surge" is a claim on NVDA from 2022, and
 * the question "did this trader actually make that money?" is answerable.
 *
 * The LOGGED-IN layer -- the positions -- is implemented too, and it needs
 * the user to sign in once (`npm run etoro:login`); the session is stored
 * the way the X browser session is stored, and it is never written into
 * the repository.
 */

const fs = require('node:fs');
const path = require('node:path');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PROFILE_API = 'https://www.etoro.com/api/logininfo/v1.1/users/';
const REQUEST_TIMEOUT_MS = 20000;

/**
 * Where the browser session is stored. It is OUTSIDE the repository, for
 * the same reason the X browser profile is: a session is a credential.
 */
const SESSION_PATH = path.join(
  process.env.LOCALAPPDATA || process.env.HOME || '.',
  'etoro-copytrading-session.json',
);

/**
 * The profile of a copy trader.
 *
 * @param {string} username - without the @
 * @returns {Promise<object>}
 */
async function fetchProfile(username) {
  const url = `${PROFILE_API}${encodeURIComponent(username)}`;
  const response = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`etoro returned HTTP ${response.status} for ${username}`);
  const type = String(response.headers.get('content-type') || '');
  if (!type.includes('application/json')) throw new Error(`unexpected content type from etoro: ${type}`);
  const json = await response.json();
  if (!json || !json.username) throw new Error(`etoro has no profile for ${username}`);
  return json;
}

/**
 * The profile as a row.
 *
 * @param {object} json - the API's profile
 * @returns {object}
 */
function normalizeProfile(json) {
  const username = String(json.username || '');
  return {
    username,
    display_name: [json.firstName, json.lastName].filter(Boolean).join(' '),
    country: Number(json.country || 0) || null,
    about_me: String(json.aboutMe || ''),
    about_me_short: String(json.aboutMeShort || ''),
    strategy_id: json.userBio && json.userBio.strategyID ? Number(json.userBio.strategyID) : null,
    verified: json.isVerified ? 1 : 0,
    account_status: Number(json.accountStatus || 0) || null,
    is_pro_investor: json.isProInvestor ? 1 : 0,
    profile_url: `https://www.etoro.com/people/${username}`,
    gcid: Number(json.gcid || 0) || null,
  };
}

/**
 * The browser session, if the user has signed in.
 *
 * @returns {object|null}
 */
function readSession() {
  if (!fs.existsSync(SESSION_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(SESSION_PATH, 'utf8'));
  } catch (error) {
    return null;
  }
}

/**
 * Save a browser session.
 *
 * @param {object} state - Playwright's storage state
 * @returns {string} where it was written
 */
function writeSession(state) {
  fs.mkdirSync(path.dirname(SESSION_PATH), { recursive: true });
  fs.writeFileSync(SESSION_PATH, JSON.stringify(state), 'utf8');
  return SESSION_PATH;
}

module.exports = {
  PROFILE_API,
  REQUEST_TIMEOUT_MS,
  SESSION_PATH,
  USER_AGENT,
  fetchProfile,
  normalizeProfile,
  readSession,
  writeSession,
};

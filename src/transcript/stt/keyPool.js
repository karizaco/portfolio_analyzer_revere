'use strict';

// A POOL of accounts per provider, for a corpus bigger than one account's
// credit.
//
// WHY
//
// A Deepgram account stops with HTTP 402 ("Project does not have enough
// credits ...") when its credit runs out -- measured on 2026-12-03, on the
// first request of the KryptoSpace corpus. A corpus of 180 hours can need
// more than one account, so a transcriber takes the keys IN ORDER and moves
// to the next one when an account refuses, retrying the SAME request there.
// Every provider works the same way, so the pool is shared.
//
// WHERE THE KEYS COME FROM (the environment, i.e. `.env`, never a file in
// the repository), for a provider whose prefix is P:
//
//   P_API_KEY          the first account
//   P_API_KEY_2 .. _9  further accounts, in order
//   P_API_KEYS         or a comma-separated list
//
// A KEY IS NEVER PRINTED. A key is named by the variable it came from
// ("DEEPGRAM_API_KEY_2"), and nothing here returns or logs its value except
// to the request itself.
//
// WHAT COUNTS AS AN EXHAUSTED ACCOUNT: by default 401 (the key is not
// valid), 402 (no credit), 403 (the key may not do this). Each of those is
// the ACCOUNT, not the request, so retrying it on the same key would only
// spend an upload. A provider whose refusal looks different (AssemblyAI
// says "account balance is negative" in the body) passes its own test.
// Anything else (a 5xx, a timeout) is the request's own failure and is
// returned as it is -- the next key would not fix it.

const ACCOUNT_STATUSES = new Set([401, 402, 403]);

/**
 * The configured keys of one provider, in order, without duplicates.
 *
 * @param {string} prefix - e.g. 'DEEPGRAM'
 * @param {NodeJS.ProcessEnv} [env]
 * @param {object} [options]
 * @param {string} [options.variable] - the key variable's suffix (default 'API_KEY')
 * @returns {Array<{name: string, key: string, index: number}>}
 *   `index` is the account's number (1 for P_API_KEY, 2 for P_API_KEY_2 ...,
 *   0 for a list entry), so a provider that pairs the key with a second
 *   variable (Cloudflare's account id) can find its partner.
 */
function providerKeyPool(prefix, env = process.env, options = {}) {
  const variable = options.variable || 'API_KEY';
  const out = [];
  const seen = new Set();
  const add = (name, value, index) => {
    const key = String(value || '').trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ name, key, index });
  };
  add(`${prefix}_${variable}`, env[`${prefix}_${variable}`], 1);
  for (let i = 2; i <= 9; i += 1) add(`${prefix}_${variable}_${i}`, env[`${prefix}_${variable}_${i}`], i);
  String(env[`${prefix}_${variable}S`] || '').split(',').forEach((value, i) => add(`${prefix}_${variable}S[${i}]`, value, 0));
  return out;
}

/**
 * The Deepgram pool (kept by name: the tools and tests use it).
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Array<{name: string, key: string}>}
 */
function deepgramKeyPool(env = process.env) {
  return providerKeyPool('DEEPGRAM', env).map(({ name, key }) => ({ name, key }));
}

/**
 * The default test for "this ACCOUNT refused", from the status alone.
 *
 * @param {{status?: number}} result
 * @returns {boolean}
 */
function isAccountStatus(result) {
  return ACCOUNT_STATUSES.has(Number(result && result.status));
}

/**
 * Transcribe with the first account that has credit, moving down the pool
 * when an account refuses.
 *
 * The pool's state (which keys are exhausted) lives in `state`, so one run
 * does not upload to an account it already knows is empty.
 *
 * @param {(apiKey: string, entry: object) => Promise<{ok: boolean, status?: number, error?: string}>} attempt
 *   performs the request with the given key
 * @param {Array<{name: string, key: string}>} pool
 * @param {{exhausted: Set<string>, log?: (line: string) => void}} state
 * @param {object} [options]
 * @param {(result: object) => boolean} [options.isAccountRefusal]
 * @param {string} [options.label] - the provider's name, for the messages
 * @returns {Promise<{ok: boolean, keyName?: string, allExhausted?: boolean, status?: number, error?: string}>}
 */
async function transcribeWithKeyPool(attempt, pool, state, options = {}) {
  const log = state.log || (() => {});
  const refused = options.isAccountRefusal || isAccountStatus;
  const label = options.label || 'Deepgram';
  let last = { ok: false, error: `no ${label} key is configured`, allExhausted: true };
  for (const entry of pool) {
    if (state.exhausted.has(entry.name)) continue;
    // eslint-disable-next-line no-await-in-loop
    const result = await attempt(entry.key, entry);
    if (result.ok) return { ...result, keyName: entry.name };
    if (!refused(result)) return { ...result, keyName: entry.name };
    state.exhausted.add(entry.name);
    const how = result.status ? `HTTP ${result.status}` : 'account refused';
    log(`${entry.name} refused (${how}): this account is out of credit or not authorised; trying the next key`);
    last = { ...result, keyName: entry.name };
  }
  return { ...last, allExhausted: true };
}

module.exports = {
  ACCOUNT_STATUSES,
  deepgramKeyPool,
  isAccountStatus,
  providerKeyPool,
  transcribeWithKeyPool,
};

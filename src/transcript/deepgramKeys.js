'use strict';

// A POOL of Deepgram accounts, for a corpus bigger than one account's credit.
//
// WHY
//
// A Deepgram account stops with HTTP 402 ("Project does not have enough
// credits ...") when its credit runs out -- measured on 2026-12-03, on the
// first request of the KryptoSpace corpus. A corpus of 180 hours can need
// more than one account, so a transcriber takes the keys IN ORDER and moves
// to the next one when an account refuses, retrying the SAME request there.
//
// WHERE THE KEYS COME FROM (the environment, i.e. `.env`, never a file in
// the repository):
//
//   DEEPGRAM_API_KEY          the first account (the one every tool used)
//   DEEPGRAM_API_KEY_2 .. _9  further accounts, in order
//   DEEPGRAM_API_KEYS         or a comma-separated list
//
// A KEY IS NEVER PRINTED. A key is named by the variable it came from
// ("DEEPGRAM_API_KEY_2"), and nothing here returns or logs its value except
// to the request itself.
//
// WHAT COUNTS AS AN EXHAUSTED ACCOUNT: 401 (the key is not valid), 402 (no
// credit), 403 (the key may not do this). Each of those is the ACCOUNT, not
// the request, so retrying it on the same key would only spend an upload.
// Anything else (a 5xx, a timeout) is the request's own failure and is
// returned as it is -- the next key would not fix it.

const ACCOUNT_STATUSES = new Set([401, 402, 403]);

/**
 * The configured keys, in order, without duplicates.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Array<{name: string, key: string}>}
 */
function deepgramKeyPool(env = process.env) {
  const out = [];
  const seen = new Set();
  const add = (name, value) => {
    const key = String(value || '').trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ name, key });
  };
  add('DEEPGRAM_API_KEY', env.DEEPGRAM_API_KEY);
  for (let i = 2; i <= 9; i += 1) add(`DEEPGRAM_API_KEY_${i}`, env[`DEEPGRAM_API_KEY_${i}`]);
  String(env.DEEPGRAM_API_KEYS || '').split(',').forEach((value, i) => add(`DEEPGRAM_API_KEYS[${i}]`, value));
  return out;
}

/**
 * Transcribe with the first account that has credit, moving down the pool
 * when an account refuses.
 *
 * The pool's state (which keys are exhausted) lives in `state`, so one run
 * does not upload to an account it already knows is empty.
 *
 * @param {(apiKey: string) => Promise<{ok: boolean, status?: number, error?: string}>} attempt
 *   performs the request with the given key
 * @param {Array<{name: string, key: string}>} pool
 * @param {{exhausted: Set<string>, log?: (line: string) => void}} state
 * @returns {Promise<{ok: boolean, keyName?: string, allExhausted?: boolean, status?: number, error?: string}>}
 */
async function transcribeWithKeyPool(attempt, pool, state) {
  const log = state.log || (() => {});
  let last = { ok: false, error: 'no Deepgram key is configured', allExhausted: true };
  for (const entry of pool) {
    if (state.exhausted.has(entry.name)) continue;
    // eslint-disable-next-line no-await-in-loop
    const result = await attempt(entry.key);
    if (result.ok) return { ...result, keyName: entry.name };
    if (!ACCOUNT_STATUSES.has(Number(result.status))) return { ...result, keyName: entry.name };
    state.exhausted.add(entry.name);
    log(`${entry.name} refused (HTTP ${result.status}): this account is out of credit or not authorised; trying the next key`);
    last = { ...result, keyName: entry.name };
  }
  return { ...last, allExhausted: true };
}

module.exports = {
  ACCOUNT_STATUSES,
  deepgramKeyPool,
  transcribeWithKeyPool,
};

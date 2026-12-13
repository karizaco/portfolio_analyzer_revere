'use strict';

// Deepgram: one synchronous request with the audio as its body.
//
// The request this sends is the one the project always sent (it was
// `src/transcript/deepgramClient.js`, which now re-exports this file):
// nova-2, utterances, smart formatting, the language per call, diarization
// per call, and the optional ticker terms.
//
// THE LANGUAGE IS NOT A HINT -- IT IS A HARD FILTER
//
// The default is `cs` (Czech), because the Sevcik channel is Czech. That
// is not a formality: the language selects the ACOUSTIC MODEL, and
// pointing the wrong one at Czech audio does not produce a worse
// transcript, it produces NO transcript.
//
// Measured on one real 50-minute stream (2026-11-04, UX1IRkmxIUo):
//
//   language=en   ->  15 segments, isolated words ("Earnings", "Netflix")
//   language=cs   -> 881 segments, full sentences
//
// The English run was not "less accurate Czech" -- it was the English
// acoustic model failing to find any speech in the audio, so it emitted
// the handful of words it could recognise as English. Every downstream
// measurement would have been made on that.
//
// THE API KEY
//
// Read from DEEPGRAM_API_KEY (or the pool, see keyPool.js). It is NEVER
// written to a file, never logged, and never included in an error message.
// The audio is uploaded to Deepgram, so a stream's audio leaves the machine.

const fs = require('node:fs');

const { normalizeDeepgram } = require('../transcriptNormalize');
const { DEFAULT_RETRIES, RETRY_WAIT_MS, fetchWithRetry, readJson, sanitizeErrorBody } = require('./http');
const { isAccountStatus, providerKeyPool } = require('./keyPool');

const DEEPGRAM_API_URL = 'https://api.deepgram.com/v1/listen';
const DEFAULT_MODEL = 'nova-2';
const DEFAULT_LANGUAGE = 'cs';

/**
 * The name of the parameter that carries the TERMS, which depends on
 * the MODEL.
 *
 * Deepgram's own error says it: "`keyterm` is only supported for
 * Nova-3 and Flux. Please use `keywords` instead." So a request that
 * sends `keyterm` to nova-2 is refused with HTTP 400.
 *
 * @param {string} [model]
 * @returns {string}
 */
function keytermParamName(model) {
  const name = String(model || '').toLowerCase();
  if (name.includes('nova-3') || name.includes('flux')) return 'keyterm';
  return 'keywords';
}

/**
 * The TERMS the request should favour, and why they are a PARAMETER.
 *
 * A ticker said out loud is the hardest thing in the corpus for a
 * speech model: "DFDV" is four letters that sound like a word. The
 * provider's terms parameter is the request-level answer, and it is a
 * PARAMETER and not a constant because the TERMS are a source's own.
 * The list is EMPTY by default (see test/deepgramKeyterms.test.js for
 * why a ticker list is a hallucination machine), so a request that says
 * nothing about terms is the request that was always sent.
 *
 * @param {object} [overrides]
 * @param {string[]|string} [overrides.keyterms] - the terms
 * @returns {string[]}
 */
function requestKeyterms(overrides = {}) {
  const raw = overrides.keyterms !== undefined
    ? overrides.keyterms
    : (process.env.DEEPGRAM_KEYTERMS || '');
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[,\s]+/);
  return list.map((term) => String(term || '').trim()).filter(Boolean);
}

/**
 * The language a request uses when the caller names none.
 *
 * @returns {string}
 */
function deepgramLanguage() {
  return process.env.DEEPGRAM_LANGUAGE || DEFAULT_LANGUAGE;
}

/**
 * The Deepgram request parameters, built AT CALL TIME.
 *
 * They were once a module-level const, which froze them at require time --
 * and the caller requires this module BEFORE it loads `.env`, so a
 * `DEEPGRAM_LANGUAGE` in `.env` was silently ignored.
 *
 * `utterances=true` groups the words into utterances, each with its own
 * start, end and confidence. `smart_format=true` gives punctuation and
 * casing, which the signal extractor's sentence boundaries rely on.
 * Diarization is a per-call choice and OFF by default, so a caller that
 * says nothing sends the request that was always sent.
 *
 * @param {{language?: string, diarize?: boolean}} [overrides]
 * @returns {Record<string, string>}
 */
function requestParams(overrides = {}) {
  return {
    model: process.env.DEEPGRAM_MODEL || DEFAULT_MODEL,
    // A per-call language wins over the environment: this process
    // transcribes channels that are not the same language.
    language: overrides.language || deepgramLanguage(),
    smart_format: 'true',
    punctuate: 'true',
    utterances: 'true',
    paragraphs: 'false',
    diarize: overrides.diarize ? 'true' : 'false',
  };
}

/**
 * Is a Deepgram key configured (any account of the pool)?
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
function hasDeepgramKey(env = process.env) {
  return providerKeyPool('DEEPGRAM', env).length > 0;
}

/**
 * Transcribe an audio file with Deepgram.
 *
 * @param {string} audioPath
 * @param {object} [options]
 * @param {string} [options.apiKey] - defaults to DEEPGRAM_API_KEY
 * @param {string} [options.language]
 * @param {boolean} [options.diarize]
 * @param {string[]|string} [options.keyterms]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.retries] - how many times to retry a transport failure
 * @param {number} [options.retryWaitMs]
 * @returns {Promise<{ok: boolean, payload?: object, status?: number, error?: string, transient?: boolean, language?: string, diarize?: boolean, model?: string}>}
 */
async function transcribeAudio(audioPath, options = {}) {
  const apiKey = String(options.apiKey || process.env.DEEPGRAM_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, error: 'DEEPGRAM_API_KEY is not set' };
  }
  if (!fs.existsSync(audioPath)) {
    return { ok: false, error: `audio file not found: ${audioPath}` };
  }

  const url = new URL(DEEPGRAM_API_URL);
  const params = requestParams({ language: options.language, diarize: options.diarize });
  if (options.model) params.model = options.model;
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  // The terms, one query parameter each; the PARAMETER'S NAME depends on
  // the model. An empty list adds nothing.
  const terms = requestKeyterms({ keyterms: options.keyterms });
  if (terms.length) {
    const param = keytermParamName(params.model);
    for (const term of terms) {
      url.searchParams.append(param, term);
    }
  }

  const audio = fs.readFileSync(audioPath);
  const sent = await fetchWithRetry(url, () => ({
    method: 'POST',
    headers: {
      Authorization: `Token ${apiKey}`,
      'Content-Type': 'audio/mpeg',
    },
    body: audio,
  }), {
    label: 'Deepgram',
    retries: Number.isInteger(options.retries) ? options.retries : DEFAULT_RETRIES,
    retryWaitMs: Number.isFinite(options.retryWaitMs) ? options.retryWaitMs : RETRY_WAIT_MS,
    timeoutMs: options.timeoutMs,
  });
  // The STATUS travels with the error, so a caller can tell an exhausted
  // account (401/402/403 -- stop the whole run) from a failure that is
  // only this request's.
  if (!sent.ok) return sent;

  const parsed = await readJson(sent.response, 'Deepgram');
  if (!parsed.ok) return { ok: false, error: parsed.error, transient: true };
  return {
    ok: true,
    payload: parsed.json,
    language: params.language,
    diarize: params.diarize === 'true',
    model: params.model,
  };
}

module.exports = {
  // The adapter (see providers.js for the contract).
  name: 'deepgram',
  label: 'Deepgram',
  keyPool: (env = process.env) => providerKeyPool('DEEPGRAM', env),
  defaultModel: (env = process.env) => env.DEEPGRAM_MODEL || DEFAULT_MODEL,
  supportsDiarization: () => true,
  chunkSeconds: () => null,
  isAccountRefusal: isAccountStatus,
  normalize: normalizeDeepgram,
  transcribeOnce: (audioPath, options, entry) => transcribeAudio(audioPath, { ...options, apiKey: entry.key }),

  // The module's own API, which deepgramClient.js re-exports.
  DEEPGRAM_API_URL,
  DEFAULT_LANGUAGE,
  DEFAULT_MODEL,
  DEFAULT_RETRIES,
  RETRY_WAIT_MS,
  deepgramLanguage,
  hasDeepgramKey,
  keytermParamName,
  requestKeyterms,
  requestParams,
  sanitizeErrorBody,
  transcribeAudio,
};

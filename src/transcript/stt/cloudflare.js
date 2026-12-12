'use strict';

// Cloudflare Workers AI: a synchronous model run, one request per chunk.
//
//   POST https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}
//   Authorization: Bearer <API token with the "Workers AI" permission>
//   -> { result: {...}, success, errors, messages }
//
// THE DEFAULT MODEL is `@cf/openai/whisper-large-v3-turbo`: JSON body with
// the audio as BASE64 and `language`, `vad_filter`, `initial_prompt`; it
// answers `text`, `segments[]` (seconds) and `transcription_info`. Czech is
// a Whisper language. Whisper NEVER labels speakers, so a run that needs
// diarization does not use it (see providers.js).
//
// `@cf/deepgram/nova-3` (Deepgram's model hosted by Cloudflare) can be
// chosen with CLOUDFLARE_STT_MODEL. It diarizes and answers in Deepgram's
// own shape. UNVERIFIED (2026-12-12): the docs do not show its REST body
// (sent here as the raw audio with the options as query parameters, the
// way Deepgram's own API takes them), nor whether it has Czech. The smoke
// test (tools/sttSmokeTest.js) is what settles it.
//
// LENGTH: no size limit is documented for the model, and Cloudflare's own
// Whisper tutorial cuts the audio into small pieces, so every file is cut
// into chunks of CLOUDFLARE_STT_CHUNK_SECONDS (default 600 s, about 3.6 MB
// of 48 kbps MP3, 4.8 MB as base64) by the caller.
//
// COST AND LIMITS: 10,000 free "neurons" a day on every plan (about 3.5
// hours of Whisper at 46.63 neurons per audio minute); past that, a Free
// plan's requests fail until 00:00 UTC and a Paid plan pays $0.011 per
// 1,000 neurons (about $0.03 per hour of Whisper). 720 requests a minute.
// Docs read 2026-12-12 (developers.cloudflare.com/workers-ai).

const fs = require('node:fs');

const { normalizeDeepgram, normalizeWhisper } = require('../transcriptNormalize');
const { fetchWithRetry, readJson } = require('./http');
const { providerKeyPool } = require('./keyPool');

const API_URL = 'https://api.cloudflare.com/client/v4';
const DEFAULT_MODEL = '@cf/openai/whisper-large-v3-turbo';
const DEFAULT_CHUNK_SECONDS = 600;
/** Whisper's prompt is a few hundred tokens; a term list longer than this is cut. */
const MAX_PROMPT_CHARS = 600;

function isDeepgramModel(model) {
  return /deepgram/i.test(String(model || ''));
}

/**
 * The accounts: each API token with the account id it belongs to.
 *
 *   CLOUDFLARE_API_TOKEN    + CLOUDFLARE_ACCOUNT_ID
 *   CLOUDFLARE_API_TOKEN_2  + CLOUDFLARE_ACCOUNT_ID_2 (or CLOUDFLARE_ACCOUNT_ID)
 *   CLOUDFLARE_API_TOKENS   (a list, all with CLOUDFLARE_ACCOUNT_ID)
 *
 * A token with no account id cannot be called, so it is left out.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Array<{name: string, key: string, accountId: string}>}
 */
function keyPool(env = process.env) {
  return providerKeyPool('CLOUDFLARE', env, { variable: 'API_TOKEN' })
    .map((entry) => ({
      ...entry,
      accountId: String((entry.index > 1 && env[`CLOUDFLARE_ACCOUNT_ID_${entry.index}`]) || env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
    }))
    .filter((entry) => entry.accountId);
}

/**
 * Did the ACCOUNT refuse (as opposed to this request)?
 *
 * A 401/403 is the token. A 429 that talks about the daily allocation is
 * the account's free neurons running out, which lasts until 00:00 UTC, so
 * it counts as the account refusing for the rest of the run; any other
 * 429 is only the request rate.
 *
 * @param {{status?: number, error?: string}} result
 * @returns {boolean}
 */
function isAccountRefusal(result) {
  const status = Number(result && result.status);
  if (status === 401 || status === 403) return true;
  return status === 429 && /neuron|daily|allocation|3036/i.test(String((result && result.error) || ''));
}

/**
 * The Whisper request body.
 *
 * `vad_filter` drops the silent and music-only stretches before decoding,
 * which is where Whisper invents text (in Czech, typically a subtitle
 * credit that was never said).
 *
 * @param {{audioBase64: string, language: string, keyterms?: string[]}} options
 * @returns {object}
 */
function whisperBody(options) {
  const body = {
    audio: options.audioBase64,
    task: 'transcribe',
    language: options.language,
    vad_filter: true,
  };
  const terms = options.keyterms || [];
  if (terms.length) body.initial_prompt = terms.join(', ').slice(0, MAX_PROMPT_CHARS);
  return body;
}

/**
 * Transcribe one chunk.
 *
 * @param {string} audioPath
 * @param {object} options - language, diarize, keyterms, model, retries, retryWaitMs
 * @param {{key: string, accountId: string}} entry - the account
 * @returns {Promise<object>}
 */
async function transcribeOnce(audioPath, options, entry) {
  const env = options.env || process.env;
  const model = options.model || DEFAULT_MODEL;
  const url = new URL(`${env.CLOUDFLARE_API_URL || API_URL}/accounts/${entry.accountId}/ai/run/${model}`);
  const auth = { Authorization: `Bearer ${entry.key}` };
  const http = { label: 'Cloudflare Workers AI', retries: options.retries, retryWaitMs: options.retryWaitMs };
  const audio = fs.readFileSync(audioPath);

  let sent;
  if (isDeepgramModel(model)) {
    url.searchParams.set('language', options.language);
    url.searchParams.set('punctuate', 'true');
    url.searchParams.set('smart_format', 'true');
    url.searchParams.set('utterances', 'true');
    url.searchParams.set('diarize', options.diarize ? 'true' : 'false');
    for (const term of options.keyterms || []) url.searchParams.append('keyterm', term);
    sent = await fetchWithRetry(url, () => ({
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'audio/mpeg' },
      body: audio,
    }), http);
  } else {
    const body = JSON.stringify(whisperBody({ ...options, audioBase64: audio.toString('base64') }));
    sent = await fetchWithRetry(url, () => ({
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body,
    }), http);
  }
  if (!sent.ok) return sent;

  const parsed = await readJson(sent.response, 'Cloudflare Workers AI');
  if (!parsed.ok) return { ok: false, error: parsed.error, transient: true };
  const envelope = parsed.json || {};
  if (envelope.success === false || !envelope.result) {
    const reasons = (envelope.errors || []).map((e) => `${e.code || ''} ${e.message || ''}`.trim()).join('; ');
    return { ok: false, error: `Cloudflare Workers AI refused: ${reasons || 'no result'}` };
  }
  return {
    ok: true,
    payload: envelope.result,
    model,
    language: options.language,
    diarize: isDeepgramModel(model) && Boolean(options.diarize),
  };
}

module.exports = {
  name: 'cloudflare',
  label: 'Cloudflare Workers AI',
  keyPool,
  defaultModel: (env = process.env) => env.CLOUDFLARE_STT_MODEL || DEFAULT_MODEL,
  supportsDiarization: (model) => isDeepgramModel(model),
  chunkSeconds: (env = process.env) => Number(env.CLOUDFLARE_STT_CHUNK_SECONDS) || DEFAULT_CHUNK_SECONDS,
  isAccountRefusal,
  normalize: (payload) => (payload && payload.results ? normalizeDeepgram(payload) : normalizeWhisper(payload)),
  transcribeOnce,
  whisperBody,
};

'use strict';

// Gladia: upload the audio, create a pre-recorded JOB, poll it.
//
//   POST https://api.gladia.io/v2/upload          multipart field `audio` -> { audio_url }
//   POST https://api.gladia.io/v2/pre-recorded    JSON -> { id, result_url }
//   GET  https://api.gladia.io/v2/pre-recorded/{id}   status: queued | processing | done | error
//
// The key goes in an `x-gladia-key` header.
//
// CZECH: `cs` works on `solaria-1` only (solaria-3 has no Czech). The
// language is always passed explicitly: without it Gladia detects the
// language ONCE, on the first utterance, and a stream that opens with music
// or English would be transcribed in the wrong language throughout.
//
// LENGTH: at most 135 minutes per file, so a longer stream is cut into
// chunks by the caller (`chunkSeconds`, src/transcript/stt/index.js).
//
// BILLING: every POST to /pre-recorded is billed, and Gladia does not
// de-duplicate, so a created job is never re-created -- only its polling is
// retried. Docs read 2026-12-12 (docs.gladia.io).
//
// OUT OF CREDIT: not documented (no 402 anywhere in the OpenAPI spec). A
// 401/402/403, or a refusal whose message is about credit, balance,
// payment or the wallet, is treated as the account refusing.

const fs = require('node:fs');
const path = require('node:path');

const { normalizeGladia } = require('../transcriptNormalize');
const { fetchWithRetry, jobFailure, jobTimeoutMs, pollJob, readJson } = require('./http');
const { isAccountStatus, providerKeyPool } = require('./keyPool');

const BASE_URL = 'https://api.gladia.io/v2';
const DEFAULT_MODEL = 'solaria-1';
/** Gladia's ceiling is 135 minutes; 130 leaves a margin for the MP3 cut. */
const DEFAULT_CHUNK_SECONDS = 130 * 60;

/**
 * Did the ACCOUNT refuse (as opposed to this request)?
 *
 * @param {{status?: number, error?: string}} result
 * @returns {boolean}
 */
function isAccountRefusal(result) {
  if (isAccountStatus(result)) return true;
  const status = Number(result && result.status);
  return status >= 400 && status < 500 && status !== 429
    && /credit|balance|payment|wallet|quota|top.?up/i.test(String(result.error || ''));
}

/**
 * The job's request body.
 *
 * @param {{audioUrl: string, language: string, diarize?: boolean, keyterms?: string[], model: string}} options
 * @returns {object}
 */
function jobBody(options) {
  const body = {
    audio_url: options.audioUrl,
    model: options.model,
    language_config: { languages: [options.language], code_switching: false },
    diarization: Boolean(options.diarize),
  };
  const terms = options.keyterms || [];
  if (terms.length) {
    body.custom_vocabulary = true;
    body.custom_vocabulary_config = { vocabulary: terms, default_intensity: 0.5 };
  }
  return body;
}

/**
 * Transcribe one audio file (of at most 135 minutes).
 *
 * @param {string} audioPath
 * @param {object} options - language, diarize, keyterms, model, durationSec, pollIntervalMs, retries, retryWaitMs, log
 * @param {{key: string}} entry - the account
 * @returns {Promise<object>}
 */
async function transcribeOnce(audioPath, options, entry) {
  const base = (options.env && options.env.GLADIA_URL) || BASE_URL;
  const model = options.model || DEFAULT_MODEL;
  const auth = { 'x-gladia-key': entry.key };
  const http = { label: 'Gladia', retries: options.retries, retryWaitMs: options.retryWaitMs };

  const blob = await fs.openAsBlob(audioPath, { type: 'audio/mpeg' });
  const uploaded = await fetchWithRetry(`${base}/upload`, () => {
    const form = new FormData();
    form.append('audio', blob, path.basename(audioPath));
    return { method: 'POST', headers: auth, body: form };
  }, http);
  if (!uploaded.ok) return uploaded;
  const upload = await readJson(uploaded.response, 'Gladia');
  if (!upload.ok || !upload.json || !upload.json.audio_url) {
    return { ok: false, error: upload.error || 'Gladia upload returned no audio_url', transient: true };
  }

  const created = await fetchWithRetry(`${base}/pre-recorded`, () => ({
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(jobBody({ ...options, model, audioUrl: upload.json.audio_url })),
  }), { ...http, only429: true });
  if (!created.ok) return created;
  const job = await readJson(created.response, 'Gladia');
  if (!job.ok || !job.json || !job.json.id) {
    return { ok: false, error: job.error || 'Gladia created no job', transient: true };
  }
  const id = job.json.id;
  if (options.log) options.log(`gladia job ${id} created`);

  let result = null;
  const finished = await pollJob(async () => {
    const polled = await fetchWithRetry(`${base}/pre-recorded/${id}`, () => ({ headers: auth }), http);
    if (!polled.ok) return { failed: true, ...polled };
    const state = await readJson(polled.response, 'Gladia');
    if (!state.ok) return { done: false };
    const status = state.json && state.json.status;
    if (status === 'done') {
      result = state.json;
      return { done: true };
    }
    if (status === 'error') {
      return {
        failed: true,
        ok: false,
        status: Number(state.json.error_code) || undefined,
        error: `Gladia job ${id} failed${state.json.error_code ? ` (${state.json.error_code})` : ''}`,
      };
    }
    return { done: false };
  }, {
    label: `Gladia job ${id}`,
    intervalMs: options.pollIntervalMs,
    timeoutMs: jobTimeoutMs(options.durationSec),
  });
  if (finished.failed) return jobFailure(finished);

  return {
    ok: true,
    payload: result,
    model,
    language: options.language,
    diarize: Boolean(options.diarize),
    job_id: id,
  };
}

module.exports = {
  name: 'gladia',
  label: 'Gladia',
  keyPool: (env = process.env) => providerKeyPool('GLADIA', env),
  defaultModel: (env = process.env) => env.GLADIA_MODEL || DEFAULT_MODEL,
  supportsDiarization: () => true,
  chunkSeconds: (env = process.env) => Number(env.GLADIA_CHUNK_SECONDS) || DEFAULT_CHUNK_SECONDS,
  isAccountRefusal,
  normalize: normalizeGladia,
  transcribeOnce,
  jobBody,
};

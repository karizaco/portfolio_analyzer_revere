'use strict';

// AssemblyAI: upload the audio, create a transcript JOB, poll it.
//
//   POST {base}/v2/upload               raw bytes -> { upload_url }
//   POST {base}/v2/transcript           JSON -> { id, status }
//   GET  {base}/v2/transcript/{id}      status: queued | processing | completed | error
//
// The base is `https://api.assemblyai.com`, or `https://api.eu.assemblyai.com`
// with ASSEMBLYAI_REGION=eu. The key goes in the `authorization` header
// WITHOUT a "Bearer" prefix (a Bearer prefix is a 401).
//
// CZECH: only the `universal-2` model has Czech (`assemblyai-stt-3-7`, the
// default for new accounts, does not), so a non-English request names
// universal-2 explicitly. Times in the result are MILLISECONDS.
//
// TERMS: `keyterms_prompt`, at most 200 on universal-2 and 1000 on
// stt-3-7, at most 6 words each.
//
// OUT OF CREDIT: the message is "Your current account balance is negative.
// Please top up to continue using the API." (no status is documented), and
// an invalid key is a 401. A 403 here is a burst limit (more than 20,000
// requests in five minutes), NOT the account, so it is not a refusal.
// Docs read 2026-12-12 (www.assemblyai.com/docs).

const fs = require('node:fs');

const { normalizeAssemblyAI } = require('../transcriptNormalize');
const { fetchWithRetry, jobFailure, jobTimeoutMs, pollJob, readJson } = require('./http');
const { providerKeyPool } = require('./keyPool');

const ENGLISH_MODEL = 'assemblyai-stt-3-7';
const MULTILINGUAL_MODEL = 'universal-2';

function baseUrl(env = process.env) {
  if (env.ASSEMBLYAI_URL) return String(env.ASSEMBLYAI_URL).replace(/\/+$/, '');
  return String(env.ASSEMBLYAI_REGION || '').trim().toLowerCase() === 'eu'
    ? 'https://api.eu.assemblyai.com'
    : 'https://api.assemblyai.com';
}

/**
 * The model for a language: the newest model for English, universal-2
 * (the one with Czech and Slovak) for everything else.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {string} [language]
 * @returns {string}
 */
function defaultModel(env = process.env, language) {
  if (env.ASSEMBLYAI_SPEECH_MODEL) return env.ASSEMBLYAI_SPEECH_MODEL;
  return String(language || '').toLowerCase().startsWith('en') ? ENGLISH_MODEL : MULTILINGUAL_MODEL;
}

/**
 * Did the ACCOUNT refuse (as opposed to this request)?
 *
 * @param {{status?: number, error?: string}} result
 * @returns {boolean}
 */
function isAccountRefusal(result) {
  const status = Number(result && result.status);
  if (status === 401 || status === 402) return true;
  return /balance is negative|top up|insufficient (funds|balance|credit)/i.test(String((result && result.error) || ''));
}

/**
 * The transcript request's body.
 *
 * @param {{audioUrl: string, language: string, diarize?: boolean, keyterms?: string[], model: string}} options
 * @returns {object}
 */
function transcriptBody(options) {
  const body = {
    audio_url: options.audioUrl,
    speech_models: [options.model],
    language_code: options.language,
    speaker_labels: Boolean(options.diarize),
    punctuate: true,
    format_text: true,
  };
  const cap = options.model === MULTILINGUAL_MODEL ? 200 : 1000;
  const terms = (options.keyterms || []).slice(0, cap);
  if (terms.length) body.keyterms_prompt = terms;
  return body;
}

/**
 * Transcribe one audio file.
 *
 * @param {string} audioPath
 * @param {object} options - language, diarize, keyterms, model, durationSec, pollIntervalMs, retries, retryWaitMs, log
 * @param {{key: string}} entry - the account
 * @returns {Promise<object>}
 */
async function transcribeOnce(audioPath, options, entry) {
  const env = options.env || process.env;
  const base = baseUrl(env);
  const model = options.model || defaultModel(env, options.language);
  const auth = { authorization: entry.key };
  const http = { label: 'AssemblyAI', retries: options.retries, retryWaitMs: options.retryWaitMs };

  // The upload is the raw bytes -- a JSON or form body "uploads" fine and
  // then fails at transcription with "Transcoding failed".
  const audio = fs.readFileSync(audioPath);
  const uploaded = await fetchWithRetry(`${base}/v2/upload`, () => ({
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/octet-stream' },
    body: audio,
  }), http);
  if (!uploaded.ok) return uploaded;
  const upload = await readJson(uploaded.response, 'AssemblyAI');
  if (!upload.ok || !upload.json || !upload.json.upload_url) {
    return { ok: false, error: upload.error || 'AssemblyAI upload returned no upload_url', transient: true };
  }

  const created = await fetchWithRetry(`${base}/v2/transcript`, () => ({
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(transcriptBody({ ...options, model, audioUrl: upload.json.upload_url })),
  }), { ...http, only429: true });
  if (!created.ok) return created;
  const job = await readJson(created.response, 'AssemblyAI');
  if (!job.ok || !job.json || !job.json.id) {
    return { ok: false, error: job.error || 'AssemblyAI created no transcript', transient: true };
  }
  const id = job.json.id;
  if (options.log) options.log(`assemblyai transcript ${id} created`);

  let result = null;
  const finished = await pollJob(async () => {
    const polled = await fetchWithRetry(`${base}/v2/transcript/${id}`, () => ({ headers: auth }), http);
    if (!polled.ok) return { failed: true, ...polled };
    const state = await readJson(polled.response, 'AssemblyAI');
    if (!state.ok) return { done: false };
    const status = state.json && state.json.status;
    if (status === 'completed') {
      result = state.json;
      return { done: true };
    }
    if (status === 'error') {
      return { failed: true, ok: false, error: `AssemblyAI transcript ${id} failed: ${String(state.json.error || '').slice(0, 300)}` };
    }
    return { done: false };
  }, {
    label: `AssemblyAI transcript ${id}`,
    intervalMs: options.pollIntervalMs,
    timeoutMs: jobTimeoutMs(options.durationSec),
  });
  if (finished.failed) return jobFailure(finished);

  return {
    ok: true,
    payload: result,
    model: typeof result.speech_model === 'string' && result.speech_model ? result.speech_model : model,
    language: options.language,
    diarize: Boolean(options.diarize),
    job_id: id,
  };
}

module.exports = {
  name: 'assemblyai',
  label: 'AssemblyAI',
  keyPool: (env = process.env) => providerKeyPool('ASSEMBLYAI', env),
  defaultModel,
  supportsDiarization: () => true,
  chunkSeconds: () => null,
  isAccountRefusal,
  normalize: normalizeAssemblyAI,
  transcribeOnce,
  baseUrl,
  transcriptBody,
};

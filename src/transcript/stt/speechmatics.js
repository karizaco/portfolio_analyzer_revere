'use strict';

// Speechmatics: a batch JOB. Upload the audio with its configuration, poll
// the job, fetch the transcript.
//
//   POST {base}/jobs                       multipart: `config` (JSON) + `data_file`
//   GET  {base}/jobs/{id}                  job.status: running | done | rejected | deleted | expired
//   GET  {base}/jobs/{id}/transcript?format=json-v2
//
// The base is regional (`https://eu1.asr.api.speechmatics.com/v2`) and the
// API KEY IS BOUND TO ITS REGION: a key made for eu1 answers 401 on us1.
// Every call of one job has to go to the host that created it.
//
// CZECH: `cs` is a batch language. The model is `standard` or `enhanced`;
// `melia-1` also covers Czech but takes no custom vocabulary. Diarization
// costs nothing extra. Docs read 2026-12-12 (docs.speechmatics.com).
//
// OUT OF CREDIT: not documented. The free tier "pauses API access" when
// the credit runs out; 401/402/403 are treated as the account refusing.

const fs = require('node:fs');
const path = require('node:path');

const { normalizeSpeechmatics } = require('../transcriptNormalize');
const { fetchWithRetry, jobFailure, jobTimeoutMs, pollJob, readJson } = require('./http');
const { isAccountStatus, providerKeyPool } = require('./keyPool');

const DEFAULT_REGION = 'eu1';
const DEFAULT_MODEL = 'enhanced';
/** Speechmatics recommends at most 1000 custom words; more is refused at 20,000. */
const MAX_VOCAB = 1000;

function baseUrl(env = process.env) {
  if (env.SPEECHMATICS_URL) return String(env.SPEECHMATICS_URL).replace(/\/+$/, '');
  const region = String(env.SPEECHMATICS_REGION || DEFAULT_REGION).trim().toLowerCase();
  return `https://${region}.asr.api.speechmatics.com/v2`;
}

/**
 * The job configuration.
 *
 * `standard` and `enhanced` go in `operating_point`, the field every
 * version of the batch API has read; any other model name (melia-1 ...)
 * goes in `model`.
 *
 * @param {{language: string, diarize?: boolean, keyterms?: string[], model: string}} options
 * @returns {object}
 */
function jobConfig(options) {
  const transcription = {
    language: options.language,
    diarization: options.diarize ? 'speaker' : 'none',
  };
  if (['standard', 'enhanced'].includes(options.model)) transcription.operating_point = options.model;
  else if (options.model) transcription.model = options.model;
  const terms = (options.keyterms || []).slice(0, MAX_VOCAB);
  if (terms.length) transcription.additional_vocab = terms.map((content) => ({ content }));
  return { type: 'transcription', transcription_config: transcription };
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
  const model = options.model || DEFAULT_MODEL;
  const auth = { Authorization: `Bearer ${entry.key}` };
  const http = { label: 'Speechmatics', retries: options.retries, retryWaitMs: options.retryWaitMs };
  const config = jobConfig({ ...options, model });

  const blob = await fs.openAsBlob(audioPath, { type: 'audio/mpeg' });
  const created = await fetchWithRetry(`${base}/jobs`, () => {
    const form = new FormData();
    form.append('config', JSON.stringify(config));
    form.append('data_file', blob, path.basename(audioPath));
    return { method: 'POST', headers: auth, body: form };
  }, http);
  if (!created.ok) return created;
  const job = await readJson(created.response, 'Speechmatics');
  if (!job.ok || !job.json || !job.json.id) {
    return { ok: false, error: job.error || 'Speechmatics created no job', transient: true };
  }
  const id = job.json.id;
  if (options.log) options.log(`speechmatics job ${id} created`);

  const finished = await pollJob(async () => {
    const polled = await fetchWithRetry(`${base}/jobs/${id}`, () => ({ headers: auth }), http);
    if (!polled.ok) return { failed: true, ...polled };
    const state = await readJson(polled.response, 'Speechmatics');
    if (!state.ok) return { done: false };
    const status = state.json && state.json.job ? state.json.job.status : '';
    if (status === 'done') return { done: true };
    if (status === 'running' || status === '') return { done: false };
    const reasons = ((state.json.job && state.json.job.errors) || [])
      .map((e) => e && e.message).filter(Boolean).join('; ');
    return { failed: true, ok: false, error: `Speechmatics job ${id} ${status}${reasons ? `: ${reasons}` : ''}` };
  }, {
    label: `Speechmatics job ${id}`,
    intervalMs: options.pollIntervalMs,
    timeoutMs: jobTimeoutMs(options.durationSec),
  });
  if (finished.failed) return jobFailure(finished);

  const fetched = await fetchWithRetry(`${base}/jobs/${id}/transcript?format=json-v2`, () => ({ headers: auth }), http);
  if (!fetched.ok) return fetched;
  const transcript = await readJson(fetched.response, 'Speechmatics');
  if (!transcript.ok) return { ok: false, error: transcript.error, transient: true };
  return {
    ok: true,
    payload: transcript.json,
    model,
    language: options.language,
    diarize: Boolean(options.diarize),
    job_id: id,
  };
}

module.exports = {
  name: 'speechmatics',
  label: 'Speechmatics',
  keyPool: (env = process.env) => providerKeyPool('SPEECHMATICS', env),
  defaultModel: (env = process.env) => env.SPEECHMATICS_MODEL || DEFAULT_MODEL,
  supportsDiarization: () => true,
  chunkSeconds: () => null,
  isAccountRefusal: isAccountStatus,
  normalize: normalizeSpeechmatics,
  transcribeOnce,
  baseUrl,
  jobConfig,
};

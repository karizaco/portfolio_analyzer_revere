'use strict';

// The HTTP plumbing every speech-to-text provider shares: one request with
// retries, and the polling loop of the providers that work as JOBS.
//
// WHAT IS RETRIED, AND WHAT IS NOT
//
// "fetch failed" is Node's message for a transport failure -- the connection
// dropped, DNS failed, the socket was reset. It is the commonest failure by
// far (4 of 12 videos on the first Deepgram corpus fetch, 2026-11-04) and it
// is ALWAYS worth retrying. A 429 or a 5xx is the SERVICE's problem and the
// same request usually succeeds a moment later. Any other 4xx is the
// REQUEST's problem -- a bad key, a bad parameter, an account out of credit
// -- and retrying it only spends another upload.
//
// A KEY NEVER REACHES A LOG
//
// The body of a failed request can carry the authorization header back if a
// proxy echoed it, and the error text goes into logs that get committed. So
// an error body is cut to its first 300 characters and anything shaped like
// a token is removed (`sanitizeErrorBody`).

const DEFAULT_RETRIES = 3;
const RETRY_WAIT_MS = 5000;
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
/** The longest a 429's Retry-After is honoured, so a bad header cannot stall a run. */
const MAX_RETRY_AFTER_MS = 120 * 1000;

/**
 * Wait, asynchronously.
 *
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => { setTimeout(resolve, Math.max(0, ms || 0)); });
}

/**
 * Make an error body safe to put in a log.
 *
 * @param {string} body
 * @returns {string}
 */
function sanitizeErrorBody(body) {
  return String(body || '')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[redacted]')
    .slice(0, 300);
}

/**
 * The wait a 429 asks for, in milliseconds, or null.
 *
 * @param {Response} response
 * @returns {number|null}
 */
function retryAfterMs(response) {
  const header = response && response.headers && response.headers.get
    ? response.headers.get('retry-after')
    : null;
  const seconds = Number(header);
  if (!header || !Number.isFinite(seconds) || seconds < 0) return null;
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
}

/**
 * One HTTP request, retried on a transport failure, a timeout, a 429 or a 5xx.
 *
 * `init` is a FUNCTION that builds the request options, because a request
 * body that is a stream can be sent only once: every attempt gets a fresh one.
 *
 * The result never throws:
 *
 *   { ok: true, response }                    a 2xx
 *   { ok: false, status, error, body }        a non-2xx (after the retries, when retriable)
 *   { ok: false, error, transient: true }     a transport failure or timeout, after the retries
 *
 * `transient` is true for every failure the SERVICE caused (429, 5xx,
 * transport, timeout) -- the chain uses it to move to the next provider
 * rather than give up on the video.
 *
 * @param {string|URL} url
 * @param {() => RequestInit} init
 * @param {object} [options]
 * @param {string} [options.label] - the provider's name, for the error text
 * @param {number} [options.retries]
 * @param {number} [options.retryWaitMs]
 * @param {number} [options.timeoutMs]
 * @param {boolean} [options.only429] - retry nothing but a 429: for a request
 *   that CREATES something billed, where a 5xx or a dropped connection may
 *   already have created it (a 429 is the one answer that certainly did not)
 * @returns {Promise<{ok: boolean, response?: Response, status?: number, error?: string, body?: string, transient?: boolean}>}
 */
async function fetchWithRetry(url, init, options = {}) {
  const label = options.label || 'request';
  const retries = Number.isInteger(options.retries) ? options.retries : DEFAULT_RETRIES;
  const waitMs = Number.isFinite(options.retryWaitMs) ? options.retryWaitMs : RETRY_WAIT_MS;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const only429 = options.only429 === true;

  let lastError = '';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // eslint-disable-next-line no-await-in-loop
      const response = await fetch(url, { ...init(), signal: controller.signal });
      if (response.ok) return { ok: true, response };

      // eslint-disable-next-line no-await-in-loop
      const body = sanitizeErrorBody(await response.text().catch(() => ''));
      const transient = response.status === 429 || response.status >= 500;
      const retriable = only429 ? response.status === 429 : transient;
      const error = `${label} HTTP ${response.status}: ${body}`;
      if (retriable && attempt < retries) {
        lastError = error;
        // eslint-disable-next-line no-await-in-loop
        await sleep(retryAfterMs(response) ?? waitMs * (attempt + 1));
        continue;
      }
      return { ok: false, status: response.status, error, body, transient };
    } catch (error) {
      lastError = error && error.name === 'AbortError'
        ? `${label} request timed out`
        : `${label} request failed: ${error && error.message ? error.message : String(error)}`;
      if (attempt < retries && !only429) {
        // eslint-disable-next-line no-await-in-loop
        await sleep(waitMs * (attempt + 1));
        continue;
      }
      return { ok: false, error: lastError, transient: true };
    } finally {
      clearTimeout(timeout);
    }
  }
  return { ok: false, error: lastError || `${label} request failed`, transient: true };
}

/**
 * Read a 2xx response as JSON, or say why it is not JSON.
 *
 * @param {Response} response
 * @param {string} label
 * @returns {Promise<{ok: boolean, json?: any, error?: string}>}
 */
async function readJson(response, label) {
  const text = await response.text().catch(() => '');
  try {
    return { ok: true, json: JSON.parse(text) };
  } catch {
    return { ok: false, error: `${label} answered with something that is not JSON: ${sanitizeErrorBody(text).slice(0, 120)}` };
  }
}

/**
 * Poll a JOB until it finishes.
 *
 * `check` is called every `intervalMs` and answers one of:
 *
 *   { done: true, value }     the job finished; `value` is returned
 *   { done: false }           still running
 *   { failed: true, ... }     the job failed; that object is returned as it is
 *
 * A job is NEVER re-created here. Gladia bills every creation, and the other
 * job providers queue a second copy of the same audio, so a transport failure
 * while polling only means "ask again" -- `check` is expected to use
 * `fetchWithRetry`, and a check that still fails after its own retries is
 * returned as the failure.
 *
 * @param {() => Promise<object>} check
 * @param {object} [options]
 * @param {string} [options.label]
 * @param {number} [options.intervalMs]
 * @param {number} [options.timeoutMs]
 * @param {(line: string) => void} [options.log]
 * @returns {Promise<object>}
 */
async function pollJob(check, options = {}) {
  const label = options.label || 'job';
  const intervalMs = Number.isFinite(options.intervalMs) ? options.intervalMs : 5000;
  const timeoutMs = options.timeoutMs || 4 * 60 * 60 * 1000;
  const started = Date.now();
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const state = await check();
    if (state && state.done) return state;
    if (state && state.failed) return state;
    if (Date.now() - started > timeoutMs) {
      return {
        failed: true,
        ok: false,
        transient: true,
        error: `${label} did not finish within ${Math.round(timeoutMs / 60000)} minutes`,
      };
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(intervalMs);
  }
}

/**
 * The failure `pollJob` returned, as a transcriber's result.
 *
 * @param {object} state
 * @returns {{ok: false, status?: number, error: string, transient?: boolean}}
 */
function jobFailure(state) {
  // eslint-disable-next-line no-unused-vars
  const { failed, done, ...rest } = state || {};
  return { ...rest, ok: false, error: rest.error || 'the job failed' };
}

/**
 * How long a job on `durationSec` of audio may take before it is given up.
 *
 * Every job provider finishes well under real time; twice the audio's
 * length, and never less than half an hour, is generous without letting a
 * stuck job hold a run for a day.
 *
 * @param {number|null} durationSec
 * @returns {number} milliseconds
 */
function jobTimeoutMs(durationSec) {
  const seconds = Number(durationSec) || 0;
  return Math.max(30 * 60 * 1000, seconds * 2 * 1000);
}

module.exports = {
  DEFAULT_RETRIES,
  DEFAULT_TIMEOUT_MS,
  RETRY_WAIT_MS,
  fetchWithRetry,
  jobFailure,
  jobTimeoutMs,
  pollJob,
  readJson,
  retryAfterMs,
  sanitizeErrorBody,
  sleep,
};

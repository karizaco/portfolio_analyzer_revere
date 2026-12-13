'use strict';

// The speech-to-text providers, and which of them a run may use, in what
// order.
//
// EVERY ADAPTER (deepgram.js, speechmatics.js, gladia.js, assemblyai.js,
// cloudflare.js) exports the same contract:
//
//   name, label                      'speechmatics', 'Speechmatics'
//   keyPool(env)                     the configured accounts, in order (keyPool.js)
//   defaultModel(env, language)      the model a request uses
//   supportsDiarization(model)       can it label speakers?
//   chunkSeconds(env)                the longest piece it takes, or null for any length
//   isAccountRefusal(result)         did the ACCOUNT refuse (credit, key)?
//   transcribeOnce(path, opts, acct) one request -> { ok, payload, model, language, diarize } or { ok:false, status, error, transient }
//   normalize(payload)               -> the canonical segments (transcriptNormalize.js)
//
// THE ORDER
//
// `STT_PROVIDERS` in `.env` (comma-separated) is the order a run tries them
// in; `--stt-provider` on a tool overrides it for one run. When neither is
// set, the order is DEFAULT_ORDER. A provider with no key configured is
// skipped, so listing a provider costs nothing until it has a key.
//
// The captions (`youtube_auto`) are NOT in this list: they are free and the
// fetch tools try them first, before any of these.

const assemblyai = require('./assemblyai');
const cloudflare = require('./cloudflare');
const deepgram = require('./deepgram');
const gladia = require('./gladia');
const speechmatics = require('./speechmatics');

const ADAPTERS = {
  deepgram,
  speechmatics,
  gladia,
  assemblyai,
  cloudflare,
};

/** Every speech-to-text provider, by name. */
const STT_PROVIDERS = Object.freeze(Object.keys(ADAPTERS));

/** The order when `STT_PROVIDERS` is not set: what the project always used first. */
const DEFAULT_ORDER = Object.freeze(['deepgram', 'assemblyai', 'speechmatics', 'gladia', 'cloudflare']);

/**
 * Every value `video_transcripts.provider` may hold: the captions, a
 * hand-made transcript, and every speech-to-text provider. The catalog's
 * CHECK constraint (data/db/schema.sql) lists the same names.
 */
const TRANSCRIPT_PROVIDERS = Object.freeze(['youtube_auto', 'manual', ...STT_PROVIDERS]);

/**
 * Approximate price per audio hour in USD, for a tool's cost estimate only.
 * Read from the providers' pricing pages on 2026-12-12; they change.
 */
const APPROX_USD_PER_HOUR = Object.freeze({
  deepgram: 0.26,
  speechmatics: 0.75,
  gladia: 0.31,
  assemblyai: 0.17,
  cloudflare: 0.03,
});

/**
 * Is this the name of a speech-to-text provider?
 *
 * @param {string} name
 * @returns {boolean}
 */
function isSttProvider(name) {
  return Object.prototype.hasOwnProperty.call(ADAPTERS, String(name || '').toLowerCase());
}

/**
 * The adapter of a provider.
 *
 * @param {string} name
 * @returns {object}
 */
function adapterFor(name) {
  const key = String(name || '').toLowerCase();
  if (!isSttProvider(key)) throw new Error(`unknown speech-to-text provider: ${name} (known: ${STT_PROVIDERS.join(', ')})`);
  return ADAPTERS[key];
}

/**
 * A comma-separated provider list, checked.
 *
 * An unknown name is an ERROR, not a skip: a typo in `.env` would otherwise
 * quietly remove a provider from every run.
 *
 * @param {string|string[]} value
 * @returns {string[]}
 */
function parseProviderList(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  const names = [];
  for (const raw of list) {
    const name = String(raw || '').trim().toLowerCase();
    if (!name) continue;
    adapterFor(name);
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * The providers a run will try, in order, and why the others are not tried.
 *
 * @param {object} [options]
 * @param {string|string[]} [options.requested] - the tool's `--stt-provider`
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {boolean} [options.needDiarize] - leave out what cannot label speakers
 * @param {string} [options.language] - for the model a provider would use
 * @returns {{chain: string[], skipped: Array<{name: string, reason: string}>}}
 */
function resolveProviderChain(options = {}) {
  const env = options.env || process.env;
  const requested = parseProviderList(options.requested || '');
  const configured = parseProviderList(env.STT_PROVIDERS || '');
  const order = requested.length ? requested : (configured.length ? configured : [...DEFAULT_ORDER]);

  const chain = [];
  const skipped = [];
  for (const name of order) {
    const adapter = ADAPTERS[name];
    if (!adapter.keyPool(env).length) {
      skipped.push({ name, reason: 'no key configured' });
      continue;
    }
    const model = adapter.defaultModel(env, options.language);
    if (options.needDiarize && !adapter.supportsDiarization(model)) {
      skipped.push({ name, reason: `${model} cannot label speakers` });
      continue;
    }
    chain.push(name);
  }
  return { chain, skipped };
}

/**
 * One line that says which providers a run would use -- for a tool's
 * "nothing configured" message. Never contains a key.
 *
 * @param {{chain: string[], skipped: Array<{name: string, reason: string}>}} resolved
 * @returns {string}
 */
function describeChain(resolved) {
  const used = resolved.chain.length ? resolved.chain.join(' -> ') : '(none)';
  const skipped = resolved.skipped.map((s) => `${s.name}: ${s.reason}`).join('; ');
  return `speech-to-text providers: ${used}${skipped ? ` [skipped: ${skipped}]` : ''}`;
}

module.exports = {
  ADAPTERS,
  APPROX_USD_PER_HOUR,
  DEFAULT_ORDER,
  STT_PROVIDERS,
  TRANSCRIPT_PROVIDERS,
  adapterFor,
  describeChain,
  isSttProvider,
  parseProviderList,
  resolveProviderChain,
};

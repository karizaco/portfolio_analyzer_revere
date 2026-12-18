'use strict';

// Transcribe audio with whichever speech-to-text provider is configured.
//
// WHY THIS EXISTS
//
// Every transcriber in the project went to Deepgram, and when Deepgram's
// accounts stopped (HTTP 402 on 2026-12-03, -08 and -11) every audio source
// stopped with them. This is the ONE place a tool asks for a transcript; the
// provider is configuration (providers.js), so a provider that is down or
// out of credit is a line in `.env`, not a change to six tools.
//
// THE CHAIN
//
// The providers are tried in order (STT_PROVIDERS, or the tool's
// `--stt-provider`). For each one, its accounts are tried in order
// (keyPool.js). Then:
//
//   success                          -> the transcript, labelled with the provider and model
//   every account of it refused      -> the provider is EXHAUSTED for the run; next provider
//   the service failed (5xx, 429,    -> next provider for this file (the provider is NOT
//     timeout, transport), after        marked exhausted: the next file tries it again)
//     its own retries
//   the answer is not a transcript   -> next provider for this file (see MIN_COVERAGE)
//   the request failed (400, 422,    -> returned for this file. Another provider's credit
//     a rejected job)                   is not spent on audio one provider already refused.
//
// `allExhausted` comes back when every provider in the chain is exhausted,
// or none is configured. That is when a tool STOPS the run: retrying every
// remaining video against empty accounts only fills the log.
//
// THE CANONICAL RESULT
//
// The segments are normalized here (transcriptNormalize.js), so a tool gets
// `{ start_sec, end_sec, text, confidence, speaker? }` whatever produced
// them, and stores `provider` and `model` beside them.
//
// LONG AUDIO
//
// A provider that cannot take a long file (Gladia: 135 minutes; Cloudflare:
// small requests) gets it in chunks (audio.js). Each chunk's segments are
// moved onto the original's clock, and each chunk's SPEAKERS are numbered
// apart (chunk * 1000 + label): a provider numbers the voices of each chunk
// afresh, so speaker 0 of chunk 2 is not known to be speaker 0 of chunk 1.
// One voice becomes two labels -- the safe direction, because a sentence
// attributed to nobody is better than one attributed to the wrong person.

const { probeDurationSec, removeChunks, splitAudio } = require('./audio');
const { transcribeWithKeyPool } = require('./keyPool');
const {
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
} = require('./providers');

/** The numbering gap between two chunks' speakers. */
const CHUNK_SPEAKER_STRIDE = 1000;

// A provider can answer 200 OK with something that is not a transcript.
// Measured on 2026-12-16: Speechmatics returned two sentences (5 s) for a
// three-hour stream, and once no segments at all, both after AssemblyAI had
// failed on the same file. A tool that stored either would have published
// the video as transcribed with almost none of its speech in it.
//
// So a result has to reach the END of the audio and carry SOME speech.
// Coverage alone is not enough: ten words spread over ten minutes passes a
// time-span check, which is why density is here too.
//
// THE FLOOR IS LOW ON PURPOSE. It is there to refuse an answer of a handful
// of words, not to judge how talkative a video is. Measured rates:
//   Lance, 108 transcripts              lowest 113 words a minute
//   Qullamaggie captions, 471 of them   lowest 65, median 154
//   Qullamaggie, two videos YouTube has no captions for: 17.7 and 28.3 a
//     minute, and Speechmatics agreed with AssemblyAI to within 3.5 % --
//     sparse speech is what a caption-less screen recording looks like.
// A floor of 60, set from the Lance corpus alone, refused both of those on
// every provider and would have refused the whole channel.
const MIN_COVERAGE = 0.9;
const MIN_WORDS_PER_MINUTE = 5;

/**
 * Why a transcript is not usable, or null when it is.
 *
 * An unknown duration (no ffprobe) cannot be judged, so only the empty case
 * is refused there.
 *
 * @param {Array<{end_sec?: number, text?: string}>} segments
 * @param {number|null} durationSec
 * @returns {string|null}
 */
function transcriptShortfall(segments, durationSec) {
  if (!Array.isArray(segments) || !segments.length) return 'no segments';
  const duration = Number(durationSec);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const covered = segments.reduce((max, segment) => Math.max(max, Number(segment.end_sec) || 0), 0);
  if (covered < duration * MIN_COVERAGE) return `covers ${Math.round(covered)}s of ${Math.round(duration)}s`;
  const words = segments.reduce(
    (count, segment) => count + String(segment.text || '').split(/\s+/).filter(Boolean).length,
    0,
  );
  if (words / (duration / 60) < MIN_WORDS_PER_MINUTE) {
    return `${words} words in ${Math.round(duration)}s`;
  }
  return null;
}

/**
 * A fresh run state: which accounts and providers are known to be empty.
 * One per run, passed to every `transcribe` call of that run.
 *
 * @param {(line: string) => void} [log]
 * @returns {{exhausted: Set<string>, exhaustedProviders: Set<string>, log: (line: string) => void}}
 */
function createRunState(log) {
  return { exhausted: new Set(), exhaustedProviders: new Set(), log: log || (() => {}) };
}

/**
 * Put one chunk's segments on the original's clock and number its speakers
 * apart from the other chunks'.
 *
 * @param {Array<object>} segments
 * @param {number} offsetSec
 * @param {number} chunkIndex
 * @returns {Array<object>}
 */
function shiftChunkSegments(segments, offsetSec, chunkIndex) {
  const offset = Number(offsetSec) || 0;
  return segments.map((segment) => {
    const shifted = {
      ...segment,
      start_sec: Number((segment.start_sec + offset).toFixed(3)),
      end_sec: Number((segment.end_sec + offset).toFixed(3)),
    };
    if (segment.speaker !== undefined && chunkIndex > 0) {
      shifted.speaker = Number.isInteger(segment.speaker)
        ? chunkIndex * CHUNK_SPEAKER_STRIDE + segment.speaker
        : `${chunkIndex}:${segment.speaker}`;
    }
    return shifted;
  });
}

/**
 * Transcribe a whole file with ONE provider and ONE account, cutting it into
 * chunks when the provider needs that.
 *
 * @param {object} adapter
 * @param {string} audioPath
 * @param {object} request - language, diarize, keyterms, model, durationSec, ...
 * @param {object} entry - the account
 * @param {object} [cache] - holds the cut, so a second account reuses it
 * @returns {Promise<object>}
 */
async function transcribeWhole(adapter, audioPath, request, entry, cache = {}) {
  const chunkSeconds = adapter.chunkSeconds(request.env);
  // An unmeasured file (no ffprobe) is cut too: a cut that yields one
  // chunk costs a second, and a too-long file costs the whole request.
  const needsChunks = Boolean(chunkSeconds)
    && (request.durationSec === null || request.durationSec === undefined || request.durationSec > chunkSeconds);

  if (!needsChunks) {
    const result = await adapter.transcribeOnce(audioPath, request, entry);
    if (!result.ok) return result;
    const segments = adapter.normalize(result.payload);
    return { ...result, segments };
  }

  if (!cache.split) {
    cache.split = splitAudio(audioPath, chunkSeconds);
    if (!cache.split.ok) return { ok: false, error: `could not cut the audio into chunks: ${cache.split.error}` };
  }
  const segments = [];
  let model = request.model;
  for (const [index, chunk] of cache.split.chunks.entries()) {
    // eslint-disable-next-line no-await-in-loop
    const result = await adapter.transcribeOnce(chunk.path, { ...request, durationSec: chunkSeconds }, entry);
    if (!result.ok) return { ...result, error: `chunk ${index + 1}/${cache.split.chunks.length}: ${result.error}` };
    model = result.model || model;
    segments.push(...shiftChunkSegments(adapter.normalize(result.payload), chunk.offsetSec, index));
  }
  return {
    ok: true,
    payload: null,
    segments,
    model,
    language: request.language,
    diarize: Boolean(request.diarize) && adapter.supportsDiarization(model),
    chunks: cache.split.chunks.length,
  };
}

/**
 * Transcribe an audio file with the first provider that can.
 *
 * @param {string} audioPath - a 16 kHz mono MP3 (audio.js `extractAudio`)
 * @param {object} [options]
 * @param {string} [options.language] - the language of the audio; it selects the
 *   acoustic model, so a source passes its own (default: STT_LANGUAGE, DEEPGRAM_LANGUAGE, 'cs')
 * @param {boolean} [options.diarize] - label the speakers; providers that cannot are skipped
 * @param {string[]} [options.keyterms] - terms to favour (off by default; see test/deepgramKeyterms.test.js)
 * @param {string|string[]} [options.providers] - the tool's `--stt-provider`
 * @param {object} [options.state] - from `createRunState`, shared by a run's calls
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {number} [options.pollIntervalMs]
 * @param {number} [options.retries]
 * @param {number} [options.retryWaitMs]
 * @param {number|null} [options.durationSec] - measured here when not given
 * @returns {Promise<{ok: boolean, provider?: string, model?: string, language?: string, diarize?: boolean,
 *   segments?: object[], payload?: object, keyName?: string, chunks?: number,
 *   allExhausted?: boolean, transient?: boolean, status?: number, error?: string, tried?: string[]}>}
 */
async function transcribe(audioPath, options = {}) {
  const env = options.env || process.env;
  const state = options.state || createRunState();
  if (!state.exhaustedProviders) state.exhaustedProviders = new Set();
  if (!state.exhausted) state.exhausted = new Set();
  const log = state.log || (() => {});

  const language = options.language || env.STT_LANGUAGE || env.DEEPGRAM_LANGUAGE || 'cs';
  const resolved = resolveProviderChain({
    requested: options.providers,
    env,
    needDiarize: Boolean(options.diarize),
    language,
  });
  const chain = resolved.chain.filter((name) => !state.exhaustedProviders.has(name));
  if (!chain.length) {
    return {
      ok: false,
      allExhausted: true,
      error: resolved.chain.length
        ? `every speech-to-text provider is out of credit or refused (${resolved.chain.join(', ')})`
        : `no speech-to-text provider is configured -- ${describeChain(resolved)}`,
    };
  }

  const durationSec = options.durationSec !== undefined ? options.durationSec : probeDurationSec(audioPath);
  const tried = [];
  let last = null;
  const caches = {};

  for (const name of chain) {
    const adapter = ADAPTERS[name];
    tried.push(name);
    const request = {
      env,
      language,
      diarize: Boolean(options.diarize),
      keyterms: options.keyterms,
      model: adapter.defaultModel(env, language),
      durationSec,
      pollIntervalMs: options.pollIntervalMs,
      retries: options.retries,
      retryWaitMs: options.retryWaitMs,
      log,
    };
    caches[name] = caches[name] || {};
    // eslint-disable-next-line no-await-in-loop
    const result = await transcribeWithKeyPool(
      (key, entry) => transcribeWhole(adapter, audioPath, request, entry, caches[name]),
      adapter.keyPool(env),
      state,
      { isAccountRefusal: adapter.isAccountRefusal, label: adapter.label },
    );

    if (result.ok) {
      const shortfall = transcriptShortfall(result.segments, durationSec);
      if (!shortfall) {
        Object.values(caches).forEach((cache) => removeChunks(cache.split));
        return { ...result, provider: name, tried };
      }
      // The provider answered, but not with a transcript. The next provider
      // gets the file; this one is not marked exhausted.
      log(`${adapter.label} returned an unusable transcript (${shortfall}); trying the next provider for this file`);
      last = {
        ok: false,
        transient: true,
        error: `${adapter.label} returned an unusable transcript: ${shortfall}`,
        provider: name,
      };
      continue;
    }
    last = { ...result, provider: name };
    if (result.allExhausted) {
      state.exhaustedProviders.add(name);
      log(`${adapter.label}: every account refused; it is not tried again this run`);
      continue;
    }
    if (result.transient) {
      log(`${adapter.label} failed (${result.error}); trying the next provider for this file`);
      continue;
    }
    // The REQUEST was refused: another provider would be paid for the same
    // audio, so this file stops here.
    break;
  }
  Object.values(caches).forEach((cache) => removeChunks(cache.split));

  const allExhausted = chain.every((name) => state.exhaustedProviders.has(name));
  return {
    ...(last || { ok: false, error: 'no provider answered' }),
    ok: false,
    allExhausted,
    tried,
  };
}

/**
 * Is any speech-to-text provider configured (has a key)?
 *
 * @param {object} [options] - env, needDiarize, providers
 * @returns {boolean}
 */
function hasSttProvider(options = {}) {
  return resolveProviderChain({
    requested: options.providers,
    env: options.env || process.env,
    needDiarize: Boolean(options.needDiarize),
  }).chain.length > 0;
}

module.exports = {
  ADAPTERS,
  APPROX_USD_PER_HOUR,
  CHUNK_SPEAKER_STRIDE,
  DEFAULT_ORDER,
  MIN_COVERAGE,
  MIN_WORDS_PER_MINUTE,
  STT_PROVIDERS,
  TRANSCRIPT_PROVIDERS,
  adapterFor,
  createRunState,
  describeChain,
  hasSttProvider,
  isSttProvider,
  parseProviderList,
  resolveProviderChain,
  shiftChunkSegments,
  transcribe,
  transcriptShortfall,
};

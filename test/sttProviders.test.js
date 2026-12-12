'use strict';

// Which providers a run tries, in what order, and what happens when one
// fails: an empty account moves to the next account, an exhausted provider
// to the next provider, a service failure to the next provider for this
// file only, and a refused REQUEST stops this file without paying another
// provider for the same audio.
//
// No network: `fetch` is a fake, every wait is zero.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { resolveFfmpegBin } = require('../src/video/ffmpegBin');
const {
  DEFAULT_ORDER,
  TRANSCRIPT_PROVIDERS,
  createRunState,
  isSttProvider,
  parseProviderList,
  resolveProviderChain,
  transcribe,
} = require('../src/transcript/stt');

const AUDIO = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stt-chain-')), 'clip.mp3');
fs.writeFileSync(AUDIO, Buffer.from('ID3 fake mp3 bytes'));
const FAST = { pollIntervalMs: 0, retryWaitMs: 0, retries: 0, durationSec: 60 };

const ALL_KEYS = {
  DEEPGRAM_API_KEY: 'dg-secret-1',
  ASSEMBLYAI_API_KEY: 'aai-secret-1',
  SPEECHMATICS_API_KEY: 'sm-secret-1',
  GLADIA_API_KEY: 'gl-secret-1',
  CLOUDFLARE_API_TOKEN: 'cf-secret-1',
  CLOUDFLARE_ACCOUNT_ID: 'acc',
};

async function withFetch(handler, body) {
  const saved = global.fetch;
  const calls = [];
  global.fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body };
    calls.push(call);
    return handler(call, calls);
  };
  try {
    return await body(calls);
  } finally {
    global.fetch = saved;
  }
}

function json(status, value) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

/** A fake AssemblyAI that transcribes "Ahoj." */
function assemblyOk(call) {
  if (call.url.endsWith('/v2/upload')) return json(200, { upload_url: 'u' });
  if (call.method === 'POST') return json(200, { id: 't1' });
  return json(200, {
    id: 't1', status: 'completed', audio_url: 'u', words: [], utterances: [{ speaker: 'A', start: 0, end: 900, text: 'Ahoj.', confidence: 0.9 }],
  });
}

test('the order: the tool asks, else STT_PROVIDERS, else the default; a provider with no key is skipped', () => {
  assert.deepEqual(resolveProviderChain({ env: ALL_KEYS }).chain, [...DEFAULT_ORDER]);
  assert.deepEqual(resolveProviderChain({ env: { ...ALL_KEYS, STT_PROVIDERS: 'gladia, speechmatics' } }).chain, ['gladia', 'speechmatics']);
  assert.deepEqual(resolveProviderChain({ env: { ...ALL_KEYS, STT_PROVIDERS: 'gladia' }, requested: 'cloudflare,assemblyai' }).chain, ['cloudflare', 'assemblyai']);

  const partial = resolveProviderChain({ env: { GLADIA_API_KEY: 'g' } });
  assert.deepEqual(partial.chain, ['gladia']);
  assert.ok(partial.skipped.some((s) => s.name === 'deepgram' && s.reason === 'no key configured'));
});

test('an unknown provider name is an error, not a silent skip', () => {
  assert.throws(() => parseProviderList('deepgram,speechmatic'), /unknown speech-to-text provider: speechmatic/);
  assert.throws(() => resolveProviderChain({ env: { ...ALL_KEYS, STT_PROVIDERS: 'whisperx' } }), /unknown/);
});

test('a run that needs speakers leaves out what cannot label them (Whisper), and keeps nova-3 on Cloudflare', () => {
  const resolved = resolveProviderChain({ env: ALL_KEYS, needDiarize: true });
  assert.equal(resolved.chain.includes('cloudflare'), false);
  assert.ok(resolved.skipped.some((s) => s.name === 'cloudflare' && /cannot label speakers/.test(s.reason)));
  const nova = resolveProviderChain({ env: { ...ALL_KEYS, CLOUDFLARE_STT_MODEL: '@cf/deepgram/nova-3' }, needDiarize: true });
  assert.equal(nova.chain.includes('cloudflare'), true);
});

test('every provider name is a valid transcript provider, beside the captions and manual', () => {
  assert.deepEqual(TRANSCRIPT_PROVIDERS, ['youtube_auto', 'manual', 'deepgram', 'speechmatics', 'gladia', 'assemblyai', 'cloudflare']);
  assert.equal(isSttProvider('Gladia'), true);
  assert.equal(isSttProvider('youtube_auto'), false);
});

test('an exhausted provider hands the file to the next one, and is not asked again this run', async () => {
  const env = { DEEPGRAM_API_KEY: 'dg-secret-1', DEEPGRAM_API_KEY_2: 'dg-secret-2', ASSEMBLYAI_API_KEY: 'aai-secret-1', STT_PROVIDERS: 'deepgram,assemblyai' };
  const lines = [];
  const state = createRunState((line) => lines.push(line));
  await withFetch((call) => {
    if (call.url.includes('deepgram.com')) return json(402, { err_msg: 'Project does not have enough credits' });
    return assemblyOk(call);
  }, async (calls) => {
    const first = await transcribe(AUDIO, { ...FAST, env, state, language: 'cs' });
    assert.equal(first.ok, true);
    assert.equal(first.provider, 'assemblyai');
    assert.equal(first.model, 'universal-2');
    assert.deepEqual(first.segments.map((s) => s.text), ['Ahoj.']);
    assert.equal(calls.filter((c) => c.url.includes('deepgram.com')).length, 2, 'both Deepgram accounts were tried once');
    assert.ok(state.exhaustedProviders.has('deepgram'));

    const before = calls.length;
    const second = await transcribe(AUDIO, { ...FAST, env, state, language: 'cs' });
    assert.equal(second.provider, 'assemblyai');
    assert.equal(calls.slice(before).some((c) => c.url.includes('deepgram.com')), false, 'Deepgram is not asked again');
  });
  const log = lines.join('\n');
  for (const secret of ['dg-secret-1', 'dg-secret-2', 'aai-secret-1']) assert.equal(log.includes(secret), false, 'a key is never logged');
  assert.match(log, /DEEPGRAM_API_KEY refused \(HTTP 402\)/);
});

test('a provider that is DOWN passes this file on, but is tried again for the next one', async () => {
  const env = { DEEPGRAM_API_KEY: 'dg', ASSEMBLYAI_API_KEY: 'aai', STT_PROVIDERS: 'deepgram,assemblyai' };
  const state = createRunState();
  await withFetch((call) => (call.url.includes('deepgram.com') ? json(503, { err: 'busy' }) : assemblyOk(call)), async () => {
    const result = await transcribe(AUDIO, { ...FAST, env, state, language: 'cs' });
    assert.equal(result.provider, 'assemblyai');
    assert.equal(state.exhaustedProviders.has('deepgram'), false);
  });
});

test('a REFUSED request stops this file: another provider is not paid for the same audio', async () => {
  const env = { DEEPGRAM_API_KEY: 'dg', ASSEMBLYAI_API_KEY: 'aai', STT_PROVIDERS: 'deepgram,assemblyai' };
  await withFetch((call) => (call.url.includes('deepgram.com') ? json(400, { err_msg: 'corrupt audio' }) : assemblyOk(call)), async (calls) => {
    const result = await transcribe(AUDIO, { ...FAST, env, state: createRunState(), language: 'cs' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(result.allExhausted, false);
    assert.equal(calls.some((c) => c.url.includes('assemblyai')), false);
  });
});

test('when every provider is exhausted, or none is configured, the run is told to stop', async () => {
  const env = { DEEPGRAM_API_KEY: 'dg', GLADIA_API_KEY: 'gl', STT_PROVIDERS: 'deepgram,gladia' };
  await withFetch((call) => (call.url.includes('deepgram.com') ? json(402, {}) : json(401, { message: 'gladia key not found' })), async () => {
    const result = await transcribe(AUDIO, { ...FAST, env, state: createRunState(), language: 'cs' });
    assert.equal(result.ok, false);
    assert.equal(result.allExhausted, true);
    assert.deepEqual(result.tried, ['deepgram', 'gladia']);
  });
  const none = await transcribe(AUDIO, { ...FAST, env: {}, language: 'cs' });
  assert.equal(none.allExhausted, true);
  assert.match(none.error, /no speech-to-text provider is configured/);
});

test('a run that needs speakers never sends the audio to Whisper', async () => {
  const env = { CLOUDFLARE_API_TOKEN: 'cf', CLOUDFLARE_ACCOUNT_ID: 'acc', STT_PROVIDERS: 'cloudflare' };
  await withFetch(() => json(500, {}), async (calls) => {
    const result = await transcribe(AUDIO, { ...FAST, env, diarize: true, language: 'cs' });
    assert.equal(result.ok, false);
    assert.equal(result.allExhausted, true);
    assert.match(result.error, /cannot label speakers/);
    assert.equal(calls.length, 0);
  });
});

/** ffmpeg, when this machine has one. */
function ffmpegOrNull() {
  try {
    const bin = resolveFfmpegBin();
    const r = spawnSync(bin, ['-version'], { encoding: 'utf8' });
    return r.status === 0 ? bin : null;
  } catch {
    return null;
  }
}
const FFMPEG = ffmpegOrNull();

test('long audio is cut into chunks, and every chunk lands on the original clock', { skip: FFMPEG ? false : 'no ffmpeg' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stt-chunks-'));
  try {
    // 70 seconds of tone, as the pipeline would send it.
    const long = path.join(dir, 'long.mp3');
    const made = spawnSync(FFMPEG, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=70', '-ac', '1', '-ar', '16000', '-b:a', '48k', long], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);

    const env = { CLOUDFLARE_API_TOKEN: 'cf', CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_STT_CHUNK_SECONDS: '30', STT_PROVIDERS: 'cloudflare' };
    await withFetch(() => json(200, {
      success: true,
      result: { text: 'tón.', transcription_info: { duration: 30 }, segments: [{ start: 1, end: 2, text: 'tón.' }] },
    }), async (calls) => {
      const result = await transcribe(long, { ...FAST, durationSec: undefined, env, language: 'cs' });
      assert.equal(result.ok, true, result.error);
      assert.equal(result.provider, 'cloudflare');
      assert.equal(result.chunks, 3);
      assert.equal(calls.length, 3, 'one request per chunk');
      // Each chunk's 1.0 s lands at 1, 31 and 61 s of the original (an MP3
      // cut is frame-aligned, so within a frame of that).
      const starts = result.segments.map((s) => s.start_sec);
      assert.equal(starts.length, 3);
      starts.forEach((start, i) => assert.ok(Math.abs(start - (1 + 30 * i)) < 0.2, `chunk ${i} starts at ${start}`));
    });
    // The pieces are removed afterwards.
    assert.equal(fs.existsSync(path.join(dir, 'long.chunks')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

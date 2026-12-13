'use strict';

// The request each provider adapter sends, and how it reads the answer.
//
// No network: `fetch` is replaced by a fake that plays the provider's
// documented API (docs read 2026-12-12) and records every request. Waits
// are zero, so the polling loops run instantly.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const assemblyai = require('../src/transcript/stt/assemblyai');
const cloudflare = require('../src/transcript/stt/cloudflare');
const deepgram = require('../src/transcript/stt/deepgram');
const gladia = require('../src/transcript/stt/gladia');
const speechmatics = require('../src/transcript/stt/speechmatics');

const AUDIO = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stt-adapters-')), 'clip.mp3');
fs.writeFileSync(AUDIO, Buffer.from('ID3 fake mp3 bytes'));

const FAST = { pollIntervalMs: 0, retryWaitMs: 0, retries: 1, durationSec: 60 };

/**
 * Replace global fetch with `handler(url, init, calls)` for the length of `body`.
 */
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

test('Deepgram: the request the project always sent, and an empty account comes back as its status', async () => {
  await withFetch((call) => (call.headers.Authorization === 'Token good'
    ? json(200, { results: { utterances: [{ start: 0, end: 1, transcript: 'Ahoj.', confidence: 0.9 }] } })
    : json(402, { err_msg: 'Project does not have enough credits' })), async (calls) => {
    const ok = await deepgram.transcribeOnce(AUDIO, { ...FAST, language: 'cs', diarize: true }, { key: 'good' });
    assert.equal(ok.ok, true);
    assert.equal(ok.model, 'nova-2');
    const url = new URL(calls[0].url);
    assert.equal(url.origin + url.pathname, 'https://api.deepgram.com/v1/listen');
    assert.equal(url.searchParams.get('language'), 'cs');
    assert.equal(url.searchParams.get('diarize'), 'true');
    assert.equal(deepgram.normalize(ok.payload)[0].text, 'Ahoj.');

    const empty = await deepgram.transcribeOnce(AUDIO, { ...FAST, language: 'cs' }, { key: 'empty' });
    assert.equal(empty.ok, false);
    assert.equal(empty.status, 402);
    assert.equal(deepgram.isAccountRefusal(empty), true);
  });
});

test('Speechmatics: one multipart job with its config, polled, then the json-v2 transcript', async () => {
  let polls = 0;
  await withFetch((call) => {
    if (call.method === 'POST' && call.url.endsWith('/v2/jobs')) return json(201, { id: 'job42' });
    if (call.url.endsWith('/v2/jobs/job42')) {
      polls += 1;
      return json(200, { job: { id: 'job42', status: polls < 2 ? 'running' : 'done' } });
    }
    if (call.url.includes('/v2/jobs/job42/transcript')) {
      return json(200, { format: '2.9', metadata: { transcription_config: { diarization: 'speaker' } }, results: [] });
    }
    return json(404, {});
  }, async (calls) => {
    const result = await speechmatics.transcribeOnce(AUDIO, { ...FAST, language: 'cs', diarize: true, model: 'enhanced', keyterms: ['NVDA'] }, { key: 'k' });
    assert.equal(result.ok, true);
    assert.equal(result.job_id, 'job42');
    assert.equal(calls[0].url, 'https://eu1.asr.api.speechmatics.com/v2/jobs');
    assert.equal(calls[0].headers.Authorization, 'Bearer k');
    const config = JSON.parse(calls[0].body.get('config'));
    assert.deepEqual(config, {
      type: 'transcription',
      transcription_config: { language: 'cs', diarization: 'speaker', operating_point: 'enhanced', additional_vocab: [{ content: 'NVDA' }] },
    });
    assert.ok(calls[0].body.get('data_file'), 'the audio goes in data_file');
    assert.match(calls.at(-1).url, /format=json-v2$/);
  });
});

test('Speechmatics: a rejected job is a failure of THIS request, with the reason', async () => {
  await withFetch((call) => {
    if (call.method === 'POST') return json(201, { id: 'bad' });
    return json(200, { job: { id: 'bad', status: 'rejected', errors: [{ message: 'unsupported audio' }] } });
  }, async () => {
    const result = await speechmatics.transcribeOnce(AUDIO, { ...FAST, language: 'cs' }, { key: 'k' });
    assert.equal(result.ok, false);
    assert.match(result.error, /rejected: unsupported audio/);
    assert.ok(!result.transient);
  });
});

test('Gladia: upload, one job in the language asked for, polled until done', async () => {
  let polls = 0;
  await withFetch((call) => {
    if (call.url.endsWith('/v2/upload')) return json(200, { audio_url: 'https://api.gladia.io/file/abc', audio_metadata: {} });
    if (call.method === 'POST' && call.url.endsWith('/v2/pre-recorded')) return json(201, { id: 'g1', result_url: 'x' });
    if (call.url.endsWith('/v2/pre-recorded/g1')) {
      polls += 1;
      return json(200, polls < 2 ? { status: 'processing' } : { status: 'done', result: { transcription: { utterances: [] } } });
    }
    return json(404, {});
  }, async (calls) => {
    const result = await gladia.transcribeOnce(AUDIO, { ...FAST, language: 'cs', diarize: true, model: 'solaria-1' }, { key: 'gk' });
    assert.equal(result.ok, true);
    assert.equal(calls[0].headers['x-gladia-key'], 'gk');
    assert.ok(calls[0].body.get('audio'), 'the audio goes in the multipart field `audio`');
    const job = JSON.parse(calls[1].body);
    assert.deepEqual(job, {
      audio_url: 'https://api.gladia.io/file/abc',
      model: 'solaria-1',
      language_config: { languages: ['cs'], code_switching: false },
      diarization: true,
    });
  });
});

test('Gladia: a job creation that fails with a 5xx is NOT re-sent (every creation is billed)', async () => {
  await withFetch((call) => {
    if (call.url.endsWith('/v2/upload')) return json(200, { audio_url: 'u' });
    return json(503, { message: 'busy' });
  }, async (calls) => {
    const result = await gladia.transcribeOnce(AUDIO, { ...FAST, retries: 3, language: 'cs' }, { key: 'gk' });
    assert.equal(result.ok, false);
    assert.equal(result.transient, true);
    assert.equal(calls.filter((c) => c.url.endsWith('/v2/pre-recorded')).length, 1);
  });
  assert.equal(gladia.isAccountRefusal({ status: 400, error: 'Gladia HTTP 400: insufficient credit in wallet' }), true);
  assert.equal(gladia.isAccountRefusal({ status: 400, error: 'Gladia HTTP 400: bad audio' }), false);
});

test('AssemblyAI: raw upload, universal-2 for Czech, the key without "Bearer", polled until completed', async () => {
  await withFetch((call) => {
    if (call.url.endsWith('/v2/upload')) return json(200, { upload_url: 'https://cdn.assemblyai.com/upload/1' });
    if (call.method === 'POST' && call.url.endsWith('/v2/transcript')) return json(200, { id: 't9', status: 'queued' });
    if (call.url.endsWith('/v2/transcript/t9')) {
      return json(200, { id: 't9', status: 'completed', audio_url: 'x', words: [], utterances: [] });
    }
    return json(404, {});
  }, async (calls) => {
    const result = await assemblyai.transcribeOnce(AUDIO, { ...FAST, language: 'cs', diarize: true }, { key: 'ak' });
    assert.equal(result.ok, true);
    assert.equal(result.model, 'universal-2');
    assert.equal(calls[0].headers.authorization, 'ak');
    assert.ok(Buffer.isBuffer(calls[0].body), 'the upload is the raw bytes');
    assert.deepEqual(JSON.parse(calls[1].body), {
      audio_url: 'https://cdn.assemblyai.com/upload/1',
      speech_models: ['universal-2'],
      language_code: 'cs',
      speaker_labels: true,
      punctuate: true,
      format_text: true,
    });
  });
  assert.equal(assemblyai.defaultModel({}, 'en'), 'assemblyai-stt-3-7');
  assert.equal(assemblyai.defaultModel({}, 'cs'), 'universal-2');
  assert.equal(assemblyai.baseUrl({ ASSEMBLYAI_REGION: 'eu' }), 'https://api.eu.assemblyai.com');
});

test('AssemblyAI: a failed transcript and an empty account are told apart', async () => {
  await withFetch((call) => {
    if (call.url.endsWith('/v2/upload')) return json(200, { upload_url: 'u' });
    if (call.method === 'POST') return json(200, { id: 't1' });
    return json(200, { id: 't1', status: 'error', error: 'The following models are not available in this language: speaker_labels' });
  }, async () => {
    const result = await assemblyai.transcribeOnce(AUDIO, { ...FAST, language: 'cs', diarize: true }, { key: 'ak' });
    assert.equal(result.ok, false);
    assert.match(result.error, /speaker_labels/);
    assert.equal(assemblyai.isAccountRefusal(result), false);
  });
  assert.equal(assemblyai.isAccountRefusal({ status: 400, error: 'Your current account balance is negative. Please top up to continue using the API.' }), true);
  // A 403 at AssemblyAI is a burst limit, not the account.
  assert.equal(assemblyai.isAccountRefusal({ status: 403, error: 'too many requests' }), false);
});

test('Cloudflare: Whisper gets base64 audio and the language; the result is unwrapped from the envelope', async () => {
  await withFetch(() => json(200, {
    success: true,
    errors: [],
    result: { text: 'Ahoj.', transcription_info: { language: 'cs' }, segments: [{ start: 0, end: 1, text: 'Ahoj.' }] },
  }), async (calls) => {
    const result = await cloudflare.transcribeOnce(AUDIO, { ...FAST, language: 'cs', model: '@cf/openai/whisper-large-v3-turbo' }, { key: 'tok', accountId: 'acc1' });
    assert.equal(result.ok, true);
    assert.equal(result.diarize, false);
    assert.equal(calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/acc1/ai/run/@cf/openai/whisper-large-v3-turbo');
    assert.equal(calls[0].headers.Authorization, 'Bearer tok');
    const body = JSON.parse(calls[0].body);
    assert.equal(Buffer.from(body.audio, 'base64').toString(), 'ID3 fake mp3 bytes');
    assert.equal(body.language, 'cs');
    assert.equal(body.vad_filter, true);
    assert.deepEqual(cloudflare.normalize(result.payload), [{ start_sec: 0, end_sec: 1, text: 'Ahoj.', confidence: null }]);
  });
});

test('Cloudflare: a token needs its account id, and the daily allocation running out is the account refusing', () => {
  const pool = cloudflare.keyPool({
    CLOUDFLARE_API_TOKEN: 't1',
    CLOUDFLARE_ACCOUNT_ID: 'a1',
    CLOUDFLARE_API_TOKEN_2: 't2',
    CLOUDFLARE_ACCOUNT_ID_2: 'a2',
  });
  assert.deepEqual(pool.map((e) => [e.name, e.accountId]), [['CLOUDFLARE_API_TOKEN', 'a1'], ['CLOUDFLARE_API_TOKEN_2', 'a2']]);
  assert.deepEqual(cloudflare.keyPool({ CLOUDFLARE_API_TOKEN: 't1' }), [], 'no account id, no account');
  assert.equal(cloudflare.isAccountRefusal({ status: 429, error: 'HTTP 429: {"errors":[{"code":3036,"message":"daily free allocation of neurons exceeded"}]}' }), true);
  assert.equal(cloudflare.isAccountRefusal({ status: 429, error: 'HTTP 429: too many requests' }), false);
  assert.equal(cloudflare.supportsDiarization('@cf/openai/whisper-large-v3-turbo'), false);
  assert.equal(cloudflare.supportsDiarization('@cf/deepgram/nova-3'), true);
});

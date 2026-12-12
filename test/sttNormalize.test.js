'use strict';

// Every provider's raw response becomes the ONE canonical segment shape,
// and a stored transcript is read back whatever provider made it.
//
// The fixtures are the providers' documented shapes, cut down to a few
// words (docs read 2026-12-12): Speechmatics json-v2, Gladia's pre-recorded
// job, AssemblyAI's transcript (milliseconds), Cloudflare's Whisper result.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeAssemblyAI,
  normalizeGladia,
  normalizeSpeechmatics,
  normalizeTranscript,
  normalizeWhisper,
  rawPayloadShape,
} = require('../src/transcript/transcriptNormalize');
const { shiftChunkSegments } = require('../src/transcript/stt');

function smWord(content, start, end, speaker, confidence = 0.9) {
  return { type: 'word', start_time: start, end_time: end, alternatives: [{ content, confidence, language: 'cs', speaker }] };
}
function smPunct(content, at, attachesTo = 'previous', speaker = 'S1') {
  return { type: 'punctuation', start_time: at, end_time: at, attaches_to: attachesTo, is_eos: content === '.', alternatives: [{ content, confidence: 1, speaker }] };
}

const SPEECHMATICS_DIARIZED = {
  format: '2.9',
  metadata: { transcription_config: { language: 'cs', diarization: 'speaker' } },
  results: [
    smWord('Kupuji', 0.5, 0.9, 'S2'),
    smWord('NVDA', 1.0, 1.4, 'S2'),
    smPunct('.', 1.4, 'previous', 'S2'),
    smWord('Já', 2.0, 2.2, 'S1'),
    smWord('ne', 2.2, 2.4, 'S1'),
    smPunct('.', 2.4, 'previous', 'S1'),
    smWord('hm', 3.0, 3.2, 'UU'),
  ],
};

test('Speechmatics: words are grouped into sentences, one voice per segment, speakers numbered from 0', () => {
  const segments = normalizeSpeechmatics(SPEECHMATICS_DIARIZED);
  assert.deepEqual(segments.map((s) => s.text), ['Kupuji NVDA.', 'Já ne.', 'hm']);
  // S2 speaks first, so it is 0; "UU" (unknown) keeps a label of its own.
  assert.deepEqual(segments.map((s) => s.speaker), [0, 1, 2]);
  assert.equal(segments[0].start_sec, 0.5);
  assert.equal(segments[0].end_sec, 1.4);
  assert.equal(segments[0].confidence, 0.9);
});

test('Speechmatics: punctuation that attaches to the NEXT word is put in front of it', () => {
  const body = {
    format: '2.9',
    metadata: { transcription_config: { diarization: 'none' } },
    results: [smWord('řekl', 0, 0.3, 'UU'), smPunct('"', 0.3, 'next', 'UU'), smWord('ano', 0.4, 0.6, 'UU'), smPunct('.', 0.6)],
  };
  const segments = normalizeSpeechmatics(body);
  assert.deepEqual(segments.map((s) => s.text), ['řekl "ano.']);
  // Not diarized: no speaker key at all, the shape every undiarized transcript has.
  assert.equal(Object.prototype.hasOwnProperty.call(segments[0], 'speaker'), false);
});

test('Gladia: the utterances, with their integer speakers', () => {
  const body = {
    id: 'job1',
    status: 'done',
    result: {
      metadata: { audio_duration: 10 },
      transcription: {
        full_transcript: 'Hello. Hi.',
        utterances: [
          { start: 0.1, end: 1.2, confidence: 0.95, speaker: 1, text: ' Buying TSLA here. ', words: [] },
          { start: 1.5, end: 2.0, confidence: 0.9, speaker: 0, text: 'Okay.', words: [] },
        ],
      },
    },
  };
  assert.equal(rawPayloadShape(body), 'gladia');
  const segments = normalizeGladia(body);
  assert.deepEqual(segments, [
    { start_sec: 0.1, end_sec: 1.2, text: 'Buying TSLA here.', confidence: 0.95, speaker: 0 },
    { start_sec: 1.5, end_sec: 2, text: 'Okay.', confidence: 0.9, speaker: 1 },
  ]);
});

test('AssemblyAI: milliseconds become seconds; speaker letters become numbers', () => {
  const body = {
    id: 't1',
    status: 'completed',
    audio_url: 'https://cdn.assemblyai.com/upload/x',
    language_code: 'cs',
    words: [],
    utterances: [
      { speaker: 'B', start: 250, end: 1830, confidence: 0.8, text: 'Short SPY.' },
      { speaker: 'A', start: 2000, end: 2500, confidence: 0.7, text: 'Proč?' },
      { speaker: 'B', start: 2600, end: 3000, confidence: 0.75, text: 'Protože.' },
    ],
  };
  assert.equal(rawPayloadShape(body), 'assemblyai');
  const segments = normalizeAssemblyAI(body);
  assert.deepEqual(segments.map((s) => [s.start_sec, s.end_sec, s.speaker]), [[0.25, 1.83, 0], [2, 2.5, 1], [2.6, 3, 0]]);
});

test('AssemblyAI without speaker labels: the word list is grouped into sentences', () => {
  const body = {
    status: 'completed',
    audio_url: 'https://cdn.assemblyai.com/upload/x',
    utterances: null,
    words: [
      { text: 'I', start: 0, end: 100, confidence: 0.9, speaker: null },
      { text: 'like', start: 100, end: 300, confidence: 0.8, speaker: null },
      { text: 'AMD.', start: 300, end: 700, confidence: 0.7, speaker: null },
      { text: 'Next.', start: 1000, end: 1200, confidence: 0.6, speaker: null },
    ],
  };
  const segments = normalizeAssemblyAI(body);
  assert.deepEqual(segments.map((s) => s.text), ['I like AMD.', 'Next.']);
  assert.equal(segments[0].end_sec, 0.7);
  assert.equal(Object.prototype.hasOwnProperty.call(segments[0], 'speaker'), false);
});

test('Whisper (Cloudflare): the segments, with no invented confidence and no speaker', () => {
  const body = {
    text: 'Dobrý den. Koupil jsem CEZ.',
    word_count: 5,
    transcription_info: { language: 'cs', duration: 4.2 },
    segments: [
      { start: 0, end: 1.5, text: ' Dobrý den.', avg_logprob: -0.2, words: [] },
      { start: 1.6, end: 4.2, text: ' Koupil jsem CEZ.', avg_logprob: -0.3, words: [] },
    ],
    vtt: 'WEBVTT',
  };
  assert.equal(rawPayloadShape(body), 'whisper');
  assert.deepEqual(normalizeWhisper(body), [
    { start_sec: 0, end_sec: 1.5, text: 'Dobrý den.', confidence: null },
    { start_sec: 1.6, end_sec: 4.2, text: 'Koupil jsem CEZ.', confidence: null },
  ]);
  // The REST envelope ({ result: ... }) is unwrapped too.
  assert.equal(normalizeWhisper({ result: body, success: true }).length, 2);
});

test('a raw response is normalized by its SHAPE, whatever label the caller passes', () => {
  assert.equal(normalizeTranscript(SPEECHMATICS_DIARIZED, 'deepgram').length, 3);
  assert.equal(rawPayloadShape(SPEECHMATICS_DIARIZED), 'speechmatics');
});

test('a STORED transcript reads back for every provider label -- the stored-Deepgram bug, for all of them', () => {
  for (const provider of ['deepgram', 'speechmatics', 'gladia', 'assemblyai', 'cloudflare', 'youtube_auto', 'manual']) {
    const stored = {
      video_id: 'v1',
      provider,
      segments: [
        { start_sec: 0, end_sec: 1, text: 'Koupil jsem.', confidence: 0.9, speaker: 0 },
        { start_ts: 1, end_ts: 2, text: 'Prodal.', confidence: null },
      ],
    };
    assert.equal(rawPayloadShape(stored), null, provider);
    const segments = normalizeTranscript(stored, provider);
    assert.equal(segments.length, 2, provider);
    assert.equal(segments[0].speaker, 0, provider);
    assert.equal(segments[1].start_sec, 1, provider);
  }
});

test('a chunk is moved onto the original clock, and its speakers are numbered apart from the other chunks', () => {
  const chunk = [
    { start_sec: 0, end_sec: 2, text: 'a', confidence: null, speaker: 0 },
    { start_sec: 2.5, end_sec: 3, text: 'b', confidence: null, speaker: 1 },
  ];
  assert.deepEqual(shiftChunkSegments(chunk, 0, 0).map((s) => [s.start_sec, s.speaker]), [[0, 0], [2.5, 1]]);
  assert.deepEqual(shiftChunkSegments(chunk, 600.25, 2).map((s) => [s.start_sec, s.end_sec, s.speaker]), [[600.25, 602.25, 2000], [602.75, 603.25, 2001]]);
  const undiarized = shiftChunkSegments([{ start_sec: 1, end_sec: 2, text: 'x', confidence: null }], 10, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(undiarized[0], 'speaker'), false);
});

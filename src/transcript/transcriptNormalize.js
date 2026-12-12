'use strict';

// One canonical transcript shape, whatever produced it.
//
// WHY THIS EXISTS
//
// The transcripts come from providers with completely different shapes:
//
//   YouTube auto-captions   WebVTT, or the JSON `tools/fetchCaptions.js`
//                           already writes: { start_ts, end_ts, text }
//   Deepgram                JSON with `results.utterances[]`, each with
//                           `start`, `end`, `transcript`, `confidence`
//   Speechmatics, Gladia,   each its own JSON (see the normalizer of each,
//   AssemblyAI, Whisper     and src/transcript/stt/ for the requests)
//
// Everything downstream -- the signal extractor, the database, the reports --
// has to be provider-agnostic, or the provider leaks into every consumer and
// a second provider means a second parser. So every one is normalized into
// ONE shape here:
//
//   { start_sec, end_sec, text, confidence, speaker? }
//
// `confidence` is null when the provider reports none. It is NOT invented:
// the YouTube auto-captions carry no per-cue confidence, so a fabricated one
// would be a number that means nothing.
//
// The canonical shape deliberately keeps `text` and the time span, because a
// signal is only checkable if it can be pointed back at the words it came
// from.
//
// `tools/fetchCaptions.js` has its own VTT parser inline. The one here is
// the shared one, and the existing tool was pointed at it -- the two had
// drifted apart in the past, and a drift here would mean the same video
// transcribed two different ways depending on which tool ran.

const crypto = require('node:crypto');

const SEGMENT_MIN_SECONDS = 0;
const SEGMENT_MAX_SECONDS = 600;

/**
 * Parse a WebVTT timestamp.
 *
 * WebVTT has TWO forms and they are told apart by the number of colons:
 *
 *   hh:mm:ss.mmm    two colons -- the hour is explicit
 *   mm:ss.mmm       one colon  -- the hour is implicit
 *
 * The form matters: "01:30.500" is 90.5 SECONDS, not 3630.5. Reading the
 * first field as hours when it is minutes is an hour of error in every
 * timestamp of a long video -- and a long video is exactly what this
 * pipeline reads.
 *
 * @param {string} stamp
 * @returns {number|null} seconds, or null when the stamp is unparsable
 */
function parseVttTimestamp(stamp) {
  const text = String(stamp || '').trim();
  const match = text.match(/^(.+?)[.,](\d{1,3})$/);
  if (!match) return null;

  const clock = match[1];
  const millis = Number(String(match[2]).padEnd(3, '0'));
  const parts = clock.split(':').map((part) => Number(part));

  if (parts.some((part) => !Number.isFinite(part))) return null;

  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  if (parts.length === 3) {
    [hours, minutes, seconds] = parts;
  } else if (parts.length === 2) {
    // ONE colon: the form is mm:ss, so the first field is MINUTES.
    [minutes, seconds] = parts;
  } else if (parts.length === 1) {
    [seconds] = parts;
  } else {
    return null;
  }

  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

/**
 * Strip the WebVTT styling tags from a cue's text.
 *
 * @param {string} text
 * @returns {string}
 */
function stripVttTags(text) {
  return String(text || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalize a WebVTT document into canonical segments.
 *
 * @param {string} vttText
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:null}>}
 */
function normalizeVtt(vttText) {
  const lines = String(vttText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const segments = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line.includes('-->')) {
      index += 1;
      continue;
    }

    const timing = line.match(/([^\s]+)\s+-->\s+([^\s]+)/);
    if (!timing) {
      index += 1;
      continue;
    }
    const startSec = parseVttTimestamp(timing[1]);
    const endSec = parseVttTimestamp(timing[2]);
    index += 1;

    const textLines = [];
    while (index < lines.length) {
      const next = lines[index].trim();
      if (next === '' || next.includes('-->')) break;
      textLines.push(next);
      index += 1;
    }
    // Consume the blank line that separates two cues.
    if (index < lines.length && lines[index].trim() === '') index += 1;

    const text = stripVttTags(textLines.join(' '));
    if (!text) continue;

    const start = Number.isFinite(startSec) ? startSec : 0;
    const end = Number.isFinite(endSec) ? endSec : start;
    segments.push({
      start_sec: round3(start),
      end_sec: round3(Math.max(end, start)),
      text,
      confidence: null,
    });
  }

  return segments;
}

/**
 * Normalize a Deepgram response into canonical segments.
 *
 * Deepgram is asked for `utterances=true`, so each utterance carries its own
 * start/end and its own confidence. The fallback path -- a response with
 * `results.channels[].alternatives[].words[]` but no utterances -- is
 * handled too, because the API's shape depends on the parameters and a
 * silent shape change would otherwise produce an empty transcript.
 *
 * @param {object|string} payload - the parsed response, or its JSON text
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:number|null}>}
 */
function normalizeDeepgram(payload) {
  const body = typeof payload === 'string' ? safeParseJson(payload) : payload;
  if (!body || typeof body !== 'object') return [];

  const results = body.results || {};
  const utterances = Array.isArray(results.utterances) ? results.utterances : [];

  if (utterances.length) {
    return utterances
      .map((utterance) => withSpeaker({
        start_sec: round3(Number(utterance.start) || 0),
        end_sec: round3(Number(utterance.end) || 0),
        text: stripVttTags(utterance.transcript || ''),
        confidence: Number.isFinite(Number(utterance.confidence))
          ? Number(utterance.confidence)
          : null,
      }, utterance.speaker))
      .filter((segment) => segment.text);
  }

  // The no-utterances shape: one alternative with a word list.
  const alternative = results.channels && results.channels[0]
    && results.channels[0].alternatives && results.channels[0].alternatives[0];
  if (!alternative || !Array.isArray(alternative.words)) return [];

  const words = alternative.words
    .filter((word) => word && typeof word.word === 'string')
    .map((word) => withSpeaker({
      start_sec: round3(Number(word.start) || 0),
      end_sec: round3(Number(word.end) || 0),
      text: String(word.word).trim(),
      confidence: Number.isFinite(Number(word.confidence)) ? Number(word.confidence) : null,
      punctuated: String(word.punctuated_word || word.word).trim(),
    }, word.speaker))
    .filter((word) => word.text);

  return groupWordsIntoSegments(words);
}

/**
 * Attach the provider's SPEAKER label to a segment, when there is one.
 *
 * Deepgram labels speakers only when it was asked to diarize, and the
 * label is an anonymous integer per recording (0, 1, 2 ...) -- it says
 * "the same voice", never WHO. Mapping a label to a person is a
 * source's own job (see src/kryptospace/speakers.js).
 *
 * The key is added ONLY when the provider gave a label. A transcript
 * that was never diarized keeps exactly the shape it always had, so
 * nothing that compares segments for equality can see the difference.
 *
 * @param {object} segment
 * @param {*} speaker
 * @returns {object}
 */
function withSpeaker(segment, speaker) {
  if (speaker === undefined || speaker === null || speaker === '') return segment;
  const numeric = Number(speaker);
  segment.speaker = Number.isInteger(numeric) ? numeric : String(speaker);
  return segment;
}

/**
 * Group a word list into segments, breaking on a sentence-ending punctuation
 * or a gap longer than a second.
 *
 * @param {Array<{start_sec:number,end_sec:number,text:string,confidence:number|null,punctuated:string}>} words
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:number|null}>}
 */
function groupWordsIntoSegments(words) {
  const segments = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const text = current.parts.join(' ').replace(/\s+/g, ' ').trim();
    if (text) {
      segments.push(withSpeaker({
        start_sec: round3(current.start),
        end_sec: round3(current.end),
        text,
        confidence: current.confidences.length
          ? round3(current.confidences.reduce((sum, value) => sum + value, 0) / current.confidences.length)
          : null,
      }, current.speaker));
    }
    current = null;
  };

  for (const word of words) {
    const endsSentence = /[.!?]$/.test(word.punctuated);
    // A change of SPEAKER ends the segment: one segment is one voice, or
    // a sentence would be attributed to the wrong person. Words without a
    // speaker label (an undiarized response) never trigger this.
    if (current && word.speaker !== undefined && word.speaker !== current.speaker) flush();
    if (!current) {
      current = {
        start: word.start_sec,
        end: word.end_sec,
        parts: [word.punctuated],
        confidences: word.confidence === null ? [] : [word.confidence],
        speaker: word.speaker,
      };
    } else {
      current.parts.push(word.punctuated);
      current.end = word.end_sec;
      if (word.confidence !== null) current.confidences.push(word.confidence);
    }
    if (endsSentence || word.end_sec - current.start > SEGMENT_MAX_SECONDS) flush();
  }
  flush();

  return segments;
}

/**
 * A function that turns a provider's speaker labels into 0, 1, 2 ... in the
 * order the voices first speak.
 *
 * Every provider labels a voice differently -- Deepgram and Gladia with an
 * integer, Speechmatics with "S1", AssemblyAI with "A" -- and the label only
 * ever means "the same voice within this recording". One numbering makes a
 * stored transcript look the same whoever diarized it, so
 * src/kryptospace/turns.js and speakers.js see one shape.
 *
 * @returns {(label: *) => number|undefined}
 */
function speakerIndexer() {
  const seen = new Map();
  return (label) => {
    if (label === undefined || label === null || label === '') return undefined;
    const key = String(label);
    if (!seen.has(key)) seen.set(key, seen.size);
    return seen.get(key);
  };
}

/**
 * Normalize a Speechmatics batch transcript (`format=json-v2`).
 *
 * The transcript is a flat list of items: `word`, `punctuation` and (only
 * when entities were asked for) `entity`. Each has `start_time`/`end_time`
 * in seconds and `alternatives[0]` with `content`, `confidence` and, when
 * diarized, `speaker` ("S1", "S2" ...; "UU" when the voice is unknown).
 * There is no utterance list, so the words are grouped here exactly as a
 * Deepgram word list is: on a sentence end, a speaker change or the
 * segment ceiling.
 *
 * Punctuation is an item of its own that says where it attaches
 * (`attaches_to`: previous / next / both / none). It is glued to the word
 * it belongs to, so a sentence-ending mark ends the segment.
 *
 * "UU" keeps a label of its own: it is never merged into a named voice,
 * because a sentence attributed to the wrong person is worse than one
 * attributed to nobody. A transcript that was not diarized carries "UU" on
 * every word, and gets no speaker at all.
 *
 * @param {object|string} payload
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:number|null}>}
 */
function normalizeSpeechmatics(payload) {
  const body = typeof payload === 'string' ? safeParseJson(payload) : payload;
  if (!body || !Array.isArray(body.results)) return [];

  const config = (body.metadata && body.metadata.transcription_config) || {};
  const diarized = config.diarization === 'speaker';
  const index = speakerIndexer();

  const words = [];
  let pendingPrefix = '';
  for (const item of body.results) {
    const alternative = item && Array.isArray(item.alternatives) ? item.alternatives[0] : null;
    if (!alternative) continue;
    const content = String(alternative.content || '').trim();
    if (!content) continue;

    if (item.type === 'punctuation') {
      if (item.attaches_to === 'next') {
        pendingPrefix += content;
      } else if (words.length) {
        words[words.length - 1].punctuated += content;
      }
      continue;
    }
    if (item.type !== 'word') continue;

    const confidence = Number(alternative.confidence);
    const word = {
      start_sec: round3(Number(item.start_time) || 0),
      end_sec: round3(Number(item.end_time) || 0),
      text: content,
      confidence: Number.isFinite(confidence) ? confidence : null,
      punctuated: `${pendingPrefix}${content}`,
    };
    pendingPrefix = '';
    if (diarized) {
      const speaker = index(alternative.speaker || 'UU');
      if (speaker !== undefined) word.speaker = speaker;
    }
    words.push(word);
  }

  return groupWordsIntoSegments(words);
}

/**
 * Normalize a Gladia pre-recorded job (`GET /v2/pre-recorded/{id}`).
 *
 * The utterances are at `result.transcription.utterances[]`, each with
 * `start`, `end` (seconds), `text`, `confidence` and, when diarized,
 * `speaker` (an integer).
 *
 * @param {object|string} payload
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:number|null}>}
 */
function normalizeGladia(payload) {
  const body = typeof payload === 'string' ? safeParseJson(payload) : payload;
  if (!body || typeof body !== 'object') return [];
  const transcription = (body.result && body.result.transcription) || body.transcription || {};
  const utterances = Array.isArray(transcription.utterances) ? transcription.utterances : [];
  const index = speakerIndexer();
  return utterances
    .map((utterance) => withSpeaker({
      start_sec: round3(Number(utterance.start) || 0),
      end_sec: round3(Number(utterance.end) || 0),
      text: stripVttTags(utterance.text || ''),
      confidence: Number.isFinite(Number(utterance.confidence)) ? Number(utterance.confidence) : null,
    }, index(utterance.speaker)))
    .filter((segment) => segment.text);
}

/**
 * Normalize an AssemblyAI transcript (`GET /v2/transcript/{id}`).
 *
 * Its times are MILLISECONDS, everywhere. With speaker labels the
 * transcript carries `utterances[]` (`start`, `end`, `text`, `confidence`,
 * `speaker` "A", "B" ...); without them, the `words[]` list is grouped
 * here the same way as every other word list.
 *
 * @param {object|string} payload
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:number|null}>}
 */
function normalizeAssemblyAI(payload) {
  const body = typeof payload === 'string' ? safeParseJson(payload) : payload;
  if (!body || typeof body !== 'object') return [];
  const ms = (value) => round3((Number(value) || 0) / 1000);
  const index = speakerIndexer();

  const utterances = Array.isArray(body.utterances) ? body.utterances : [];
  if (utterances.length) {
    return utterances
      .map((utterance) => withSpeaker({
        start_sec: ms(utterance.start),
        end_sec: ms(utterance.end),
        text: stripVttTags(utterance.text || ''),
        confidence: Number.isFinite(Number(utterance.confidence)) ? Number(utterance.confidence) : null,
      }, index(utterance.speaker)))
      .filter((segment) => segment.text);
  }

  const words = (Array.isArray(body.words) ? body.words : [])
    .filter((word) => word && typeof word.text === 'string' && word.text.trim())
    .map((word) => withSpeaker({
      start_sec: ms(word.start),
      end_sec: ms(word.end),
      text: word.text.trim(),
      confidence: Number.isFinite(Number(word.confidence)) ? Number(word.confidence) : null,
      punctuated: word.text.trim(),
    }, index(word.speaker)));
  return groupWordsIntoSegments(words);
}

/**
 * Normalize a Whisper transcript as Cloudflare's Workers AI returns it
 * (`@cf/openai/whisper-large-v3-turbo`: `text`, `segments[]` with `start`,
 * `end` in seconds and `text`, `transcription_info`, `vtt`).
 *
 * Whisper reports no confidence a reader could use (`avg_logprob` is a
 * log-probability of the decoder, not a word confidence), so `confidence`
 * stays null rather than being invented. It never labels a speaker.
 *
 * @param {object|string} payload - the model's result (the `result` of the REST envelope)
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:null}>}
 */
function normalizeWhisper(payload) {
  const body = typeof payload === 'string' ? safeParseJson(payload) : payload;
  if (!body || typeof body !== 'object') return [];
  const result = body.result && typeof body.result === 'object' && !Array.isArray(body.result) ? body.result : body;
  const segments = Array.isArray(result.segments) ? result.segments : [];
  if (!segments.length && typeof result.text === 'string' && result.text.trim()) {
    const duration = Number(result.transcription_info && result.transcription_info.duration) || 0;
    return [{ start_sec: 0, end_sec: round3(duration), text: stripVttTags(result.text), confidence: null }];
  }
  return segments
    .map((segment) => ({
      start_sec: round3(Number(segment.start) || 0),
      end_sec: round3(Number(segment.end) || 0),
      text: stripVttTags(segment.text || ''),
      confidence: null,
    }))
    .filter((segment) => segment.text);
}

/**
 * Which provider's RAW response this is, from its shape alone, or null.
 *
 * A stored transcript (the project's own JSON, a `segments` array) is not a
 * raw response and answers null -- whatever its `provider` label says.
 *
 * @param {object} body
 * @returns {'deepgram'|'speechmatics'|'gladia'|'assemblyai'|'whisper'|null}
 */
function rawPayloadShape(body) {
  if (!body || typeof body !== 'object') return null;
  if (body.results && !Array.isArray(body.results) && (body.results.utterances || body.results.channels)) {
    return 'deepgram';
  }
  if (Array.isArray(body.results)
    && (typeof body.format === 'string' || body.results.some((item) => item && Array.isArray(item.alternatives)))) {
    return 'speechmatics';
  }
  if ((body.result && body.result.transcription) || (body.transcription && Array.isArray(body.transcription.utterances))) {
    return 'gladia';
  }
  if (Array.isArray(body.words) && typeof body.audio_url === 'string') return 'assemblyai';
  const whisper = body.result && typeof body.result === 'object' && !Array.isArray(body.result) ? body.result : body;
  if (whisper.transcription_info || typeof whisper.vtt === 'string' || typeof whisper.word_count === 'number') {
    return 'whisper';
  }
  return null;
}

const RAW_NORMALIZERS = {
  deepgram: normalizeDeepgram,
  speechmatics: normalizeSpeechmatics,
  gladia: normalizeGladia,
  assemblyai: normalizeAssemblyAI,
  whisper: normalizeWhisper,
};

/**
 * Normalize the transcript JSON `tools/fetchCaptions.js` already writes.
 *
 * Its shape is `{ video_id, channel, title, segments: [{ start_ts, end_ts, text }] }`,
 * which is already close to canonical -- the field names differ and there is
 * no confidence.
 *
 * @param {object|string} payload
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:null}>}
 */
function normalizeTranscriptJson(payload) {
  const body = typeof payload === 'string' ? safeParseJson(payload) : payload;
  if (!body || typeof body !== 'object') return [];
  const segments = Array.isArray(body.segments) ? body.segments : [];
  return segments
    .map((segment) => withSpeaker({
      start_sec: round3(Number(segment.start_sec ?? segment.start_ts) || 0),
      end_sec: round3(Number(segment.end_sec ?? segment.end_ts) || 0),
      text: stripVttTags(segment.text || ''),
      confidence: Number.isFinite(Number(segment.confidence)) ? Number(segment.confidence) : null,
    }, segment.speaker))
    .filter((segment) => segment.text);
}

/**
 * Normalize a transcript from whichever provider produced it.
 *
 * THE SHAPE DECIDES, NOT THE LABEL. A STORED transcript says
 * `provider: 'deepgram'` (or any other provider) and carries the
 * already-normalized `segments` -- it is not a raw response, so it has no
 * `results`. Sending it to normalizeDeepgram returned an EMPTY list.
 * Measured 2026-12-03: all 334 Deepgram transcript files on disk
 * normalized to zero segments through that path, which is the path
 * `registerDiskTranscripts` and `loadSegments` take; on a fresh clone every
 * one of those transcripts would have produced no signals, silently. So a
 * raw response is recognised by its own shape (`rawPayloadShape`), and
 * everything else with a `segments` array is the project's own JSON --
 * whichever provider made it.
 *
 * @param {object|string} payload
 * @param {string} [provider] - the label the caller has; kept for the
 *   callers, never trusted over the shape
 * @returns {Array<{start_sec:number,end_sec:number,text:string,confidence:number|null}>}
 */
// eslint-disable-next-line no-unused-vars
function normalizeTranscript(payload, provider) {
  const body = typeof payload === 'string' ? safeParseJson(payload) : payload;
  if (!body || typeof body !== 'object') return [];

  const shape = rawPayloadShape(body);
  if (shape) return RAW_NORMALIZERS[shape](body);
  if (Array.isArray(body.segments)) return normalizeTranscriptJson(body);
  return [];
}

/**
 * The text of a transcript, with the segments joined by spaces.
 *
 * @param {Array<{text:string}>} segments
 * @returns {string}
 */
function transcriptText(segments) {
  return (segments || [])
    .map((segment) => String(segment.text || '').trim())
    .filter(Boolean)
    .join(' ');
}

/**
 * A stable fingerprint of a transcript's TEXT.
 *
 * Two runs of the same provider over the same video produce the same text,
 * so this is what makes a re-run idempotent: the second run recognises the
 * checksum and does not create a second transcript row. The timing is NOT
 * part of it, because a re-transcription can shift the timing slightly
 * without changing a single word.
 *
 * @param {Array<{text:string}>} segments
 * @returns {string}
 */
function transcriptChecksum(segments) {
  return crypto
    .createHash('md5')
    .update(transcriptText(segments).toLowerCase().replace(/\s+/g, ' ').trim())
    .digest('hex');
}

function round3(value) {
  return Number(Number(value || 0).toFixed(3));
}

function safeParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// YouTube's rolling caption cues
// ---------------------------------------------------------------------------
//
// YouTube auto-captions are not a list of sentences. They are a two-line
// display that scrolls, and the VTT records every state of the display:
//
//   "but the picture right now is not bullish"                      (old line alone)
//   "but the picture right now is not bullish BHC is very very very bullish probably"
//   "BHC is very very very bullish probably"                        (new line alone)
//   "BHC is very very very bullish probably reported earnings gapped up I like it"
//
// Read as separate segments, every line is said TWICE, and the line before a
// ticker lands in the same segment as the ticker. Two measured consequences:
//
//   * T3Live, Actionable Swing Trade Ideas (AQEvPMs2jXw): the BHC signal was
//     published as both bullish and bearish, because "not bullish" -- said
//     about MSTR -- shared a segment with "BHC is very very very bullish".
//   * Every evidence_text carried each line two or three times.
//
// It is not a T3Live problem. Sevcik's 378 caption transcripts have the same
// shape (consecutive-cue overlap 0.96-0.99); its 113 Deepgram transcripts do
// not (0.00). So the transcript is DETECTED as rolling before it is touched,
// and a clean transcript passes through unchanged.
//
// The stored transcripts are left exactly as fetched. This runs where the
// segments are USED, and every collapsed segment remembers the index it came
// from, so a signal's segment span still points at the stored segments.

/** Consecutive-cue overlap above which a transcript is read as rolling. */
const ROLLING_CUE_MIN_RATIO = 0.5;

/** Fewer cues than this is too little evidence to call a transcript rolling. */
const ROLLING_CUE_MIN_SEGMENTS = 6;

function cueWords(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean);
}

function cueWordKey(word) {
  return String(word || '').toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');
}

/**
 * How many leading words of `words` repeat the tail of `previousWords`.
 *
 * The LONGEST tail that is also a prefix wins, so a cue that is entirely a
 * repeat of the previous cue's last line overlaps by its whole length.
 *
 * @param {string[]} previousWords
 * @param {string[]} words
 * @returns {number}
 */
function cueOverlap(previousWords, words) {
  const max = Math.min(previousWords.length, words.length);
  for (let size = max; size > 0; size -= 1) {
    let matched = true;
    for (let k = 0; k < size; k += 1) {
      if (cueWordKey(previousWords[previousWords.length - size + k]) !== cueWordKey(words[k])) {
        matched = false;
        break;
      }
    }
    if (matched) return size;
  }
  return 0;
}

/**
 * Is this transcript YouTube's rolling-cue shape?
 *
 * A pair of consecutive cues counts as rolling when the second starts with
 * at least two words of the first's tail, or repeats a one-word tail in
 * full.
 *
 * @param {Array<{text: string}>} segments
 * @returns {boolean}
 */
function isRollingCaptionTranscript(segments) {
  const texts = (Array.isArray(segments) ? segments : [])
    .map((segment) => cueWords(segment && segment.text))
    .filter((words) => words.length);
  if (texts.length < ROLLING_CUE_MIN_SEGMENTS) return false;
  let rolling = 0;
  for (let i = 1; i < texts.length; i += 1) {
    const overlap = cueOverlap(texts[i - 1], texts[i]);
    if (overlap >= 2 || (overlap >= 1 && overlap === texts[i].length)) rolling += 1;
  }
  return rolling / (texts.length - 1) >= ROLLING_CUE_MIN_RATIO;
}

/**
 * Undo the rolling cues: each line once, in order.
 *
 * A cue is cut to the words the previous cue did not already show; a cue
 * that shows nothing new is dropped. Every returned segment carries
 * `source_index`, the index of the cue it came from.
 *
 * A transcript that is not rolling is returned with its text untouched
 * (each segment still gets its `source_index`).
 *
 * @param {Array<{text: string}>} segments
 * @param {{force?: boolean}} [options] - `force` skips the detection
 * @returns {Array<object>}
 */
function collapseRollingCues(segments, options = {}) {
  const list = Array.isArray(segments) ? segments : [];
  const rolling = options.force === true || isRollingCaptionTranscript(list);
  if (!rolling) return list.map((segment, index) => ({ ...segment, source_index: index }));

  const out = [];
  let previousWords = [];
  list.forEach((segment, index) => {
    const words = cueWords(segment && segment.text);
    if (!words.length) return;
    const overlap = cueOverlap(previousWords, words);
    previousWords = words;
    const fresh = words.slice(overlap);
    if (!fresh.length) return;
    out.push({ ...segment, text: fresh.join(' '), source_index: index });
  });
  return out;
}

/**
 * The source index of a (possibly collapsed) segment, or the index itself.
 *
 * @param {Array<object>} segments
 * @param {number} index
 * @returns {number}
 */
function sourceIndexOf(segments, index) {
  const segment = segments[index];
  return segment && Number.isInteger(segment.source_index) ? segment.source_index : index;
}

module.exports = {
  ROLLING_CUE_MIN_RATIO,
  SEGMENT_MAX_SECONDS,
  SEGMENT_MIN_SECONDS,
  collapseRollingCues,
  cueOverlap,
  groupWordsIntoSegments,
  isRollingCaptionTranscript,
  normalizeAssemblyAI,
  normalizeDeepgram,
  normalizeGladia,
  normalizeSpeechmatics,
  normalizeTranscript,
  normalizeTranscriptJson,
  normalizeVtt,
  normalizeWhisper,
  parseVttTimestamp,
  rawPayloadShape,
  sourceIndexOf,
  speakerIndexer,
  stripVttTags,
  transcriptChecksum,
  transcriptText,
};

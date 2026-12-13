'use strict';

// The Deepgram client, kept under its old name.
//
// The code lives in src/transcript/stt/deepgram.js (the request) and
// src/transcript/stt/audio.js (`extractAudio`). A tool that transcribes
// should ask src/transcript/stt (`transcribe`), which picks the configured
// provider -- Deepgram is one of several. This file only keeps the old
// require path working for the tests and the ad-hoc scripts that use it.

const deepgram = require('./stt/deepgram');
const { extractAudio } = require('./stt/audio');

module.exports = {
  DEFAULT_LANGUAGE: deepgram.DEFAULT_LANGUAGE,
  DEFAULT_MODEL: deepgram.DEFAULT_MODEL,
  DEFAULT_RETRIES: deepgram.DEFAULT_RETRIES,
  DEEPGRAM_API_URL: deepgram.DEEPGRAM_API_URL,
  RETRY_WAIT_MS: deepgram.RETRY_WAIT_MS,
  deepgramLanguage: deepgram.deepgramLanguage,
  extractAudio,
  hasDeepgramKey: deepgram.hasDeepgramKey,
  keytermParamName: deepgram.keytermParamName,
  requestParams: deepgram.requestParams,
  requestKeyterms: deepgram.requestKeyterms,
  sanitizeErrorBody: deepgram.sanitizeErrorBody,
  transcribeAudio: deepgram.transcribeAudio,
};

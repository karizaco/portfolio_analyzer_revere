'use strict';

// The Deepgram key pool, kept under its old name.
//
// The pool is shared by every speech-to-text provider now and lives in
// src/transcript/stt/keyPool.js; this file only keeps the old require path
// working.

const { ACCOUNT_STATUSES, deepgramKeyPool, transcribeWithKeyPool } = require('./stt/keyPool');

module.exports = {
  ACCOUNT_STATUSES,
  deepgramKeyPool,
  transcribeWithKeyPool,
};

'use strict';

// The old name of tools/fetchSttBatch.js, kept so existing commands and the
// `benzinga:transcripts:deepgram` script still work. The runner is no
// longer Deepgram's: it uses whichever speech-to-text provider is
// configured (src/transcript/stt).

require('./fetchSttBatch');

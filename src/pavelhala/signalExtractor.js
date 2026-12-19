'use strict';

const { extractSignals } = require('../sevcik/signalExtractor');
const { findEnglishCompanyNames, ENGLISH_SYMBOL_STOPLIST } = require('../t3live/englishNames');

const PARSER_VERSION = 'pavelhala-youtube-signals-1';

/**
 * Read English transcript segments with the shared extractor's English
 * symbol and company-name rules. Requiring capitalized symbol tokens keeps
 * ordinary English words out of this channel's ticker candidates.
 */
function extractPavelHalaSignals({ segments, video, lexicon }) {
  return extractSignals({
    segments,
    parserVersion: PARSER_VERSION,
    lexicon,
    confirmedSymbols: null,
    requireCapsSymbols: true,
    symbolStoplist: ENGLISH_SYMBOL_STOPLIST,
    nameFinderFn: findEnglishCompanyNames,
    videoId: video.video_id,
    transcriptId: video.transcript_id,
  });
}

module.exports = { PARSER_VERSION, extractPavelHalaSignals };

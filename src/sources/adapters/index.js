'use strict';

/**
 * The adapters, and the reader each one is.
 *
 * An adapter is the module that knows ONE source: which table it is in,
 * which of its rows are calls, what its direction is, and which of its
 * dates are the date of a CALL rather than the date of a post.
 *
 * That knowledge is the source's own, and it stays in the source's own
 * module -- the ledger asks each adapter for rows in one shape and never
 * reads a source table itself.
 */

const ADAPTERS = {
  transcript: require('./transcript').readTranscriptCalls,
  discord: require('./discord').readDiscordCalls,
  rdt: require('./rdt').readRdtCalls,
  podcast: require('./podcast').readPodcastCalls,
  telegram: require('./telegram').readTelegramCalls,
  komar: require('./komar').readKomarCalls,
  martinlukkt: require('./martinlukkt').readMartinLukktCalls,
  oconnell: require('./oconnell').readOconnellCalls,
  ivanhoff: require('../../ivanhoff/adapter').readIvanhoffCalls,
  x: require('./x').readXCalls,
};

/**
 * The reader for an adapter.
 *
 * @param {string} name
 * @returns {Function|null}
 */
function adapterFor(name) {
  return ADAPTERS[String(name || '')] || null;
}

module.exports = { ADAPTERS, adapterFor };

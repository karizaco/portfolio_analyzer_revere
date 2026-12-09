'use strict';

/**
 * Discord position episodes — thin wrapper over the shared engine in
 * src/positions/episodes.js, with Discord's inverse instruments and
 * account labels. Behaviour must stay identical to the pre-lift module
 * (pinned by test/discordEpisodes.test.js).
 */

const shared = require('../positions/episodes');
const {
  ACCOUNT_TRADING,
  ACCOUNT_VIBE,
  INVERSE_INSTRUMENTS,
} = require('./sources');

const DISCORD_DEFAULTS = Object.freeze({
  accountTrading: ACCOUNT_TRADING,
  accountVibe: ACCOUNT_VIBE,
  inverseInstruments: INVERSE_INSTRUMENTS,
});

function directionOf(side, ticker) {
  return shared.directionOf(side, ticker, DISCORD_DEFAULTS);
}

function episodesFromSnapshots(snapshots, options = {}) {
  return shared.episodesFromSnapshots(snapshots, { ...DISCORD_DEFAULTS, ...options });
}

function episodesFromActions(actions, options = {}) {
  return shared.episodesFromActions(actions, { ...DISCORD_DEFAULTS, ...options });
}

function priceEpisode(episode, priceAt, markDate) {
  return shared.priceEpisode(episode, priceAt, markDate, DISCORD_DEFAULTS);
}

function snapshotCurve(snapshots, priceAt) {
  return shared.snapshotCurve(snapshots, priceAt, DISCORD_DEFAULTS);
}

module.exports = {
  directionOf,
  episodesFromActions,
  episodesFromSnapshots,
  priceEpisode,
  snapshotCurve,
};

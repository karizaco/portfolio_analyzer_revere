'use strict';

/**
 * The Telegram channels this project follows.
 *
 * WHY A PUBLIC PREVIEW AND NOT A BOT
 *
 * Telegram serves a channel's messages as HTML at `https://t.me/s/<handle>`
 * with no login, no bot token and no API key. That is the whole reason this
 * source has the shape it has: the alternative -- a bot token -- would put
 * the project inside the same self-bot problem the Discord ingest already
 * has, for no extra reach.
 *
 * THE FOUR CHANNELS, AND WHAT EACH IS
 *
 *   PetrPlechacTradeczTraderInvestor  a DESK. Petr Plechac, the trader and
 *                                      analyst behind TradeCZ. The project
 *                                      already has him on Discord (the
 *                                      `plechac-*` sources), so this channel
 *                                      is the SAME human in a second medium
 *                                      -- which makes it the only channel
 *                                      whose readings can be CROSS-CHECKED
 *                                      against an existing source.
 *   UltraTradingChannel                a DESK. "Trading Elita CZ/SK" -- a Czech
 *                                      and Slovak crypto desk. Free-form
 *                                      analysis in Czech: a thesis per
 *                                      instrument, and the market's own
 *                                      readings (the Fear & Greed index).
 *   Crypto_Trading_Club                a SIGNAL channel. Its posts are
 *                                      MACHINE-SHAPED: symbol, side, entry
 *                                      zone, take profit, stop, leverage.
 *   TradeCZ                            the community's own channel. It is
 *                                      registered because it is the org the
 *                                      Discord guild belongs to, and it is
 *                                      MEASURED, not assumed: the preview
 *                                      serves no posts, so it is recorded
 *                                      with status `empty` and a reason.
 *
 * WHY THE CHANNELS ARE A REGISTRY AND NOT A LIST IN THE TOOL
 *
 * A source's identity lives in the source's own module (this one), the way
 * `src/<source>/channel.js` does for every other source. The tools read it
 * and never carry a channel name of their own.
 */

const PARSER_VERSION = 'telegram-1';

/**
 * The INSTRUMENT UNIVERSE of a channel.
 *
 * A crypto desk writes coins; an equity desk writes stocks. The universe
 * decides what a BARE capitalised word may be -- and that decision is the
 * source's own, which is why it is here and not in a shared module.
 *
 * It matters because the market table carries every US listing, and a
 * crypto channel that writes "gap" (a price gap) would otherwise publish a
 * call on whatever the market table calls GAP. Measured on the first run:
 * "EMA", "VIP" and "GAP" were all read as instruments before the universe
 * and the jargon list existed.
 *
 * A cashtag and a pair are the writer MARKING an instrument, so they are
 * read whatever the universe is.
 */
const UNIVERSES = {
  /** Coins and crypto instruments only. */
  CRYPTO: 'crypto',
  /** Listed equities, and the curated non-US names. */
  EQUITY: 'equity',
};

/** The kinds a channel can be. */
const CHANNEL_KINDS = {
  /** A desk: a person or a team that says what they think. */
  DESK: 'desk',
  /** A signal channel: a machine-shaped post per idea. */
  SIGNAL: 'signal',
  /** The organisation's own channel: announcements, links, community news. */
  COMMUNITY: 'community',
};

/**
 * The channels, by handle. The handle is the key: it is what the preview
 * URL is built from, and it is the identity the rows carry.
 */
const CHANNELS = {
  PetrPlechacTradeczTraderInvestor: {
    label: 'Petr Plecháč Tradecz',
    kind: CHANNEL_KINDS.DESK,
    universe: UNIVERSES.EQUITY,
    language: 'cs',
    note: 'The TradeCZ analyst. The same human as the Discord `plechac-*` sources.',
  },
  UltraTradingChannel: {
    label: 'Trading Elita CZ/SK',
    kind: CHANNEL_KINDS.DESK,
    universe: UNIVERSES.CRYPTO,
    language: 'cs',
    note: 'Free-form CZ analysis per instrument, plus the market\'s own readings.',
  },
  Crypto_Trading_Club: {
    label: 'Crypto Trading Club',
    kind: CHANNEL_KINDS.SIGNAL,
    universe: UNIVERSES.CRYPTO,
    language: 'en',
    note: 'Machine-shaped posts: symbol, side, entry zone, TP, stop, leverage.',
  },
  TradeCZ: {
    label: 'TradeCZ',
    kind: CHANNEL_KINDS.COMMUNITY,
    universe: UNIVERSES.EQUITY,
    language: 'cs',
    note: 'The community\'s own channel -- the same organisation as the Discord guild.',
  },
};

/**
 * The preview URL of a channel.
 *
 * @param {string} handle - without the leading @
 * @returns {string}
 */
function channelUrl(handle) {
  return `https://t.me/s/${String(handle || '').replace(/^@/, '')}`;
}

/**
 * The public URL of a single post.
 *
 * @param {string} handle
 * @param {number|string} messageId
 * @returns {string}
 */
function postUrl(handle, messageId) {
  return `https://t.me/${String(handle || '').replace(/^@/, '')}/${messageId}`;
}

/**
 * Is this handle one of the channels the project follows?
 *
 * @param {string} handle
 * @returns {boolean}
 */
function isKnownChannel(handle) {
  return Object.prototype.hasOwnProperty.call(CHANNELS, String(handle || '').replace(/^@/, ''));
}

/**
 * The registry's entry for a handle, or '' when the handle is not known.
 *
 * @param {string} handle
 * @returns {object|string}
 */
function channelEntry(handle) {
  return CHANNELS[String(handle || '').replace(/^@/, '')] || '';
}

module.exports = {
  CHANNELS,
  CHANNEL_KINDS,
  UNIVERSES,
  PARSER_VERSION,
  channelEntry,
  channelUrl,
  isKnownChannel,
  postUrl,
};


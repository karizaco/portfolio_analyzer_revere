'use strict';

/**
 * Sleepers — a Czech portfolio, published as numbers, not as a ticker list.
 *
 * The free channels this account can read are three:
 *
 *   ranní-souhrn-trhu-free   a daily market memo. What the indexes did
 *                            yesterday, and where his book stands year to date.
 *   výkonnost-portfolia      the weekly comparison: Master, Komplexní, and
 *                            the S&P 500, each with a week and a year-to-date.
 *   oznámení-free            video announcements. A video is not a holding.
 *
 * THE HOLDINGS ARE NOT IN THESE CHANNELS. The weekly post says the book
 * returned +1.95 % and the index returned +5.58 %. It does not say which
 * names. Most of the portfolio channel is a screenshot with no text. A
 * screenshot is not read here — inventing tickers from a picture that was
 * not opened would be a wrong book.
 *
 * EVERY NUMBER IN THESE POSTS IS A RESULT, not a call. "S&P 500 v pátek
 * přidal +1,6 %" has already happened. The rows are recorded and not
 * scored as predictions.
 *
 * The decimal mark is a comma. "1,95 %" is 1.95, not 195.
 */

const PARSER_VERSION = 'sleepers-readings-1';
const SOURCE_NAME = 'sleepers';
const GUILD_ID = '1409829982460575907';

const SOURCES = {
  'sleepers-morning': {
    channel_id: '1555982516295307344',
    kind: 'morning',
    label: 'ranní-souhrn-trhu-free',
  },
  'sleepers-portfolio': {
    channel_id: '1423594173550034976',
    kind: 'portfolio',
    label: 'výkonnost-portfolia',
  },
  'sleepers-announce': {
    channel_id: '1423593498413629440',
    kind: 'announce',
    label: 'oznámení-free',
  },
};

module.exports = {
  GUILD_ID,
  PARSER_VERSION,
  SOURCE_NAME,
  SOURCES,
};

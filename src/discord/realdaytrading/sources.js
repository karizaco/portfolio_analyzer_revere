'use strict';

/**
 * live-trades in /r/RealDayTrading — a ROOM, not HariSeldon's journal.
 *
 * The journal lives in `verified-traders` and is one account
 * (1058608380173889537) posting under four names. This channel is 38
 * people in the same server. The account that posts here as
 * `_hariseldon_` is a different Discord user (974379124967739462).
 * Folding this room into his episodes would publish other people's
 * fills as his, and would price a room as one book.
 *
 * WHAT A FILL IS
 *
 *   "long PLD 127.65"
 *   "Short ADBE $228.83"
 *   "Scratch EBAY 108.82"
 *   "Exit SNDK 89.14"
 *   "TL LITE 540.59 - hit stop loss"
 *   "close MRNA long for +41%"
 *
 * WHAT IS NOT
 *
 *   "Closed at $.14"          no ticker. A room cannot inherit one:
 *                             the previous line may be someone else.
 *   "out at $48.11"           the same.
 *   "Added at 88.46"          the same.
 *   "TL quickly"              the same.
 *   "EBAY entry maybe"        an intent.
 *   "GOOG looking interesting" commentary.
 *   "Long $PANW 410C at 1311" an option. The number is the option's,
 *                             not the stock's. Recorded, not scored
 *                             as a stock fill.
 *
 * The price is the first number after the ticker that is not a percent
 * and not a stated profit. "+41%" is a result. ".98 profit per share"
 * is a result.
 */

const PARSER_VERSION = 'rdt-live-1';
const SOURCE_NAME = 'rdt-live';
const GUILD_ID = '1058604837467607100';
const CHANNEL_ID = '1058604837467607103';
const CHANNEL_LABEL = 'live-trades';

/**
 * The journal's author. A post from this id in live-trades would be his.
 * The `_hariseldon_` that actually posts here is not this id, and the
 * parser does not special-case either of them.
 */
const JOURNAL_AUTHOR_ID = '1058608380173889537';

module.exports = {
  CHANNEL_ID,
  CHANNEL_LABEL,
  GUILD_ID,
  JOURNAL_AUTHOR_ID,
  PARSER_VERSION,
  SOURCE_NAME,
};

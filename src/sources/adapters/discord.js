'use strict';

/**
 * The Discord sources, read through their POSITION EPISODES.
 *
 * WHY THE EPISODES AND NOT THE ACTIONS
 *
 * `discord_trade_actions` records what someone said they did, and it
 * mixes the OPENING of a position with its closing. An exit is the
 * opposite of the decision that opened the position, so counting exits as
 * bearish calls is how a consensus comes out two-thirds bearish for no
 * reason but bookkeeping.
 *
 * `discord_episodes` is a position LIFECYCLE: it knows the side the
 * position was opened on, the date it was opened, and the price. That is
 * what a ledger needs.
 *
 * The measured difference, on the corpus as it stands: 1,885 episodes,
 * 1,477 long and 408 short.
 */

const { callRow } = require('../callRow');
const { READING, rowsForReading } = require('../readings');

/**
 * The calls of one Discord source, from its episodes.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} entry - the registry's entry for this source
 * @returns {object[]}
 */
function readDiscordCalls(db, entry) {
  const rows = db.prepare(`
    SELECT id, ticker, side, direction, entry_date, entry_weight, exit_date, basis
    FROM derived.discord_episodes
    WHERE source_name = ?
    ORDER BY id
  `).all(entry.episode_source || entry.source_id.replace(/^discord:/, ''));

  // ONE BASIS PER SOURCE, AND THE ONE THAT ANSWERS THIS QUESTION.
  //
  // Drendel's book is read TWICE: a daily "Portfolio" post (a state) and
  // his trade messages (events). They are kept apart by `basis` ON
  // PURPOSE, and reading both publishes every position twice -- 899
  // episodes for 435 positions, and ~174 duplicate holdings in the
  // ledger's vote.
  //
  // The EVENTS are the reading a CALL comes from, so that is the one --
  // and the policy that says so lives in `src/sources/readings.js`, with
  // the desk's opposite choice (the STATE reading, for the book) in the
  // same place, so the two cannot drift apart.
  const used = rowsForReading(rows, READING.CALL);

  return used.map((row) => callRow({
    source_id: entry.source_id,
    source_family: entry.source_family,
    call_kind: 'call',
    ticker: row.ticker,
    // The episode's DIRECTION, not its side: `direction` is +1 for a long
    // and -1 for a short, and it is the number the episode was built on.
    direction: Number(row.direction) > 0 ? 'bullish' : (Number(row.direction) < 0 ? 'bearish' : ''),
    action: row.side || 'open',
    call_date: row.entry_date,
    confidence: null,
    claim_kind: 'forward',
    evidence_text: `${row.ticker} ${row.side} opened ${row.entry_date}`,
    ref_table: 'discord_episodes',
    ref_id: row.id,
  }));
}

module.exports = { readDiscordCalls };

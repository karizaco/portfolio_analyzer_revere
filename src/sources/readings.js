'use strict';

/**
 * WHICH READING ANSWERS WHICH QUESTION.
 *
 * A source can publish the same position twice: once as a STATE ("my
 * portfolio: AAPL 5%, MSFT 3%") and once as EVENTS ("bought AAPL",
 * "sold MSFT"). They are the same book read two ways, and the two ways
 * answer different questions:
 *
 *   THE BOOK  -- "what does he hold, and how big is it?"  The desk, and
 *                the coverage report, want this.
 *   THE CALL  -- "what did he say, and when?"  The ledger and the
 *                consensus want this: a call is something he SAID, and an
 *                exit is the opposite of the decision that opened the
 *                position, so counting exits as bearish calls is how a
 *                consensus comes out two-thirds bearish for no reason but
 *                bookkeeping.
 *
 * WHY IT IS ONE MODULE
 *
 * Because it used to be three decisions in three files, and two of them
 * pointed in OPPOSITE directions for the SAME table:
 *
 *   the ledger's Discord adapter  -- the EVENTS reading, and says why
 *   the desk's Discord adapter    -- the STATE reading, and says why
 *   the Discord report           -- the STATE reading, for drendel
 *
 * Each was deliberate, and each was correct for its own question. But a
 * reader comparing the ledger's 464 drendel calls with the desk's 5
 * holdings had no way to know that the two came from different readings
 * of one table, and the next reader would have to rediscover it.
 *
 * So the policy is here, once, and the readers use it.
 */

/** The two questions. */
const READING = {
  /** What he holds, and how big it is. */
  BOOK: 'book',
  /** What he said, and when. */
  CALL: 'call',
};

/** The bases a source may publish its positions under. */
const BASIS = {
  /** A state: a portfolio post. */
  STATE: 'snapshots',
  /** Events: trade messages. */
  EVENTS: 'actions',
  /** A source with one basis only. */
  SINGLE: '',
};

/**
 * The rows that answer a question, from a source's rows.
 *
 * @param {object[]} rows - the source's rows, each with a `basis`
 * @param {string} reading - READING.BOOK or READING.CALL
 * @returns {object[]} the rows to read
 */
function rowsForReading(rows, reading) {
  const list = rows || [];
  const wanted = reading === READING.BOOK ? BASIS.STATE : BASIS.EVENTS;
  const preferred = list.filter((row) => String(row.basis || '') === wanted);
  if (preferred.length) return preferred;
  // A source with ONE basis answers both questions with it: plechac's
  // rows carry no basis at all, and his actions are the only reading he
  // has.
  const fallback = list.filter((row) => String(row.basis || '') === BASIS.SINGLE);
  if (fallback.length) return fallback;
  return list;
}

/**
 * The basis a source's rows are read under, for a question.
 *
 * @param {object[]} rows
 * @param {string} reading
 * @returns {string} the basis, or '' when the source has only one
 */
function basisForReading(rows, reading) {
  const list = rows || [];
  const wanted = reading === READING.BOOK ? BASIS.STATE : BASIS.EVENTS;
  if (list.some((row) => String(row.basis || '') === wanted)) return wanted;
  if (list.some((row) => String(row.basis || '') === BASIS.SINGLE)) return BASIS.SINGLE;
  return String((list[0] && list[0].basis) || '');
}

module.exports = {
  BASIS,
  READING,
  basisForReading,
  rowsForReading,
};

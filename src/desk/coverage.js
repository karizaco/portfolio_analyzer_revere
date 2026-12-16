'use strict';

/**
 * What the desk actually knows about each person's book.
 *
 * WHY THIS IS A PAYLOAD KEY AND NOT A COLUMN
 *
 * The plan (`docs/unified-positions-dashboard-plan.md` §3.4) says a call
 * never becomes a holding without an explicit holding basis, and §4.4
 * says "Missing is not zero (coverage status: complete | partial |
 * unknown | blocked)". A row on the Books tab that says "mccullough long
 * GLD, size unknown" is not a holding of a known size -- it is a
 * MENTION. Without a coverage status the two read the same, and the
 * desk lies by omission.
 *
 * So every person on the desk carries a status, and the status is
 * computed from the rows, not asserted:
 *
 *   complete  -- the source published a COMPLETE book (a snapshot that
 *                says it is complete, with sizes)
 *   partial   -- rows exist and at least one size is known, but the book
 *                is not a complete snapshot
 *   unknown   -- rows exist and NO size is known anywhere: every row is
 *                a mention, and the book is unknown
 *   blocked   -- the source is registered but has no rows at all
 *
 * THE KEITH CASE, AS AN EXAMPLE
 *
 * On 2026-12-13 the desk showed 130 open holdings for Keith, every one
 * with `qty_basis='unknown'`. That is not a book of 130 positions; it is
 * 130 mentions of a direction. The status says `unknown`, and the note
 * says why.
 */

/** The four statuses, and what each one means. */
const COVERAGE_STATUS = {
  COMPLETE: 'complete',
  PARTIAL: 'partial',
  UNKNOWN: 'unknown',
  BLOCKED: 'blocked',
};

/**
 * How recent a mention has to be to count as part of the CURRENT book.
 *
 * It is a window, not a rule: an open episode that has not been
 * mentioned for this long is not a position the source is describing
 * today. It is named here, and it travels in the payload, so a reader
 * can see the window the number was computed with instead of having to
 * guess it.
 */
const FRESHNESS_DAYS = 30;

/**
 * The coverage of one person, from their rows.
 *
 * @param {object} input
 * @param {object[]} input.holdings - the desk_holdings rows
 * @param {object[]} input.trades - the desk_trades rows
 * @param {number} [input.freshnessDays] - how recent a mention has to be
 *   to count as part of the CURRENT book (default 30)
 * @returns {object[]} one row per person
 */
function coverageFor(input = {}) {
  const holdings = input.holdings || [];
  const trades = input.trades || [];
  const freshnessDays = Number(input.freshnessDays) > 0 ? Number(input.freshnessDays) : FRESHNESS_DAYS;
  const people = new Map();

  const touch = (personKey) => {
    if (!personKey) return null;
    if (!people.has(personKey)) {
      people.set(personKey, {
        person_key: personKey,
        label: input.labels && input.labels[personKey] ? input.labels[personKey] : personKey,
        channels: new Set(),
        sources: new Set(),
        holdings: 0,
        open_holdings: 0,
        sized_holdings: 0,
        complete_holdings: 0,
        fresh_holdings: 0,
        trades: 0,
        lastEventAt: '',
        status: COVERAGE_STATUS.BLOCKED,
        note: '',
        _dates: [],
      });
    }
    return people.get(personKey);
  };

  for (const row of holdings) {
    const person = touch(row.person_key);
    if (!person) continue;
    person.holdings += 1;
    if (row.still_open) person.open_holdings += 1;
    if (row.qty_value != null) person.sized_holdings += 1;
    if (row.snapshot_complete) person.complete_holdings += 1;
    if (row.source_id) {
      person.sources.add(String(row.source_id));
      person.channels.add(String(row.source_id).split(':')[0]);
    }
    if (row.as_of_date && row.as_of_date > person.lastEventAt) person.lastEventAt = row.as_of_date;
    // The freshness count is only meaningful where the as-of date is a
    // LAST MENTION. The Discord reading dates a holding by its ENTRY,
    // so "mentioned in the last 30 days" would be false for every one of
    // them, and a false count is worse than no count.
    if (row.still_open && row.as_of_date && row.as_of_basis === 'last_mention') {
      person._dates.push(row.as_of_date);
    }
  }
  for (const row of trades) {
    const person = touch(row.person_key);
    if (!person) continue;
    person.trades += 1;
    if (row.source_id) {
      person.sources.add(String(row.source_id));
      person.channels.add(String(row.source_id).split(':')[0]);
    }
    if (row.event_date && row.event_date > person.lastEventAt) person.lastEventAt = row.event_date;
  }

  // THE AS-OF DATE OF THE WHOLE DESK: the newest thing anybody said.
  const asOf = [...people.values()].map((p) => p.lastEventAt).sort().pop() || '';
  const freshCutoff = asOf ? shiftDays(asOf, -freshnessDays) : '';

  const out = [];
  for (const person of people.values()) {
    const mentionCount = person._dates.length;
    person.fresh_holdings = freshCutoff
      ? person._dates.filter((date) => date >= freshCutoff).length
      : 0;
    delete person._dates;
    if (!person.holdings && !person.trades) {
      person.status = COVERAGE_STATUS.BLOCKED;
      person.note = 'the source is registered but has produced no rows';
    } else if (person.complete_holdings) {
      person.status = COVERAGE_STATUS.COMPLETE;
      person.note = `${person.complete_holdings} of ${person.holdings} holding rows come from a complete book`;
    } else if (person.sized_holdings) {
      person.status = COVERAGE_STATUS.PARTIAL;
      person.note = `${person.sized_holdings} of ${person.holdings} holding rows carry a size; the book is not a complete snapshot`;
    } else {
      person.status = COVERAGE_STATUS.UNKNOWN;
      person.note = person.holdings
        ? `no size on any of the ${person.holdings} holding rows: these are MENTIONS of a direction, not a book`
        : 'no holding rows: only trades';
    }
    // A MENTION IS NOT A POSITION, and the count says how far apart they
    // are: only the holdings mentioned in the last month are part of the
    // book the source is describing NOW.
    if (person.open_holdings && mentionCount && person.fresh_holdings < person.open_holdings) {
      person.note += `; ${person.fresh_holdings} of the ${person.open_holdings} open rows were mentioned in the last ${freshnessDays} days`;
    }
    out.push({
      person_key: person.person_key,
      label: person.label,
      channels: [...person.channels].sort(),
      sources: [...person.sources].sort(),
      holdings: person.holdings,
      open_holdings: person.open_holdings,
      fresh_holdings: person.fresh_holdings,
      sized_holdings: person.sized_holdings,
      trades: person.trades,
      lastEventAt: person.lastEventAt,
      status: person.status,
      note: person.note,
    });
  }
  return out.sort((a, b) => b.open_holdings - a.open_holdings || a.person_key.localeCompare(b.person_key));
}

/**
 * A date, shifted by a number of days.
 *
 * @param {string} iso
 * @param {number} days
 * @returns {string}
 */
function shiftDays(iso, days) {
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

module.exports = { COVERAGE_STATUS, FRESHNESS_DAYS, coverageFor };

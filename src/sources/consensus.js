'use strict';

/**
 * The consensus: the calls of two or more INDEPENDENT sources that agree.
 *
 * WHAT IT DOES
 *
 * A cluster is a group of calls, on the same instrument, in the same
 * direction, inside a window, from two or more INDEPENDENT families. Each
 * cluster becomes one consensus signal, and the consensus is then scored
 * like any other source -- which is the whole point: "two people said
 * buy" is a signal that can be measured.
 *
 * WHY INDEPENDENCE IS THE CONDITION AND NOT A COUNT
 *
 * "Three sources agree" is only evidence if the three are three
 * opinions. The Benzinga content filter already says the T3 Live
 * episodes feature people whose calls are ALSO in the t3live corpus, so
 * t3live and benzinga are one family and get ONE vote. The registry
 * (src/sources/registry.js) is where that is decided, and the reason for
 * every family is written down there.
 *
 * WHY ONLY THE OPENING COUNTS
 *
 * The adapters already decided that: an action table contributes its
 * OPENING actions and not its exits, because an exit is the opposite of
 * the decision that opened the position. What arrives here is already
 * filtered, and this module does not re-decide it.
 *
 * WHY A CALL IS USED ONCE
 *
 * A call belongs to at most ONE cluster. A source that says the same
 * thing twice inside the window must not turn one opinion into two, and
 * a cluster that re-used a call would count the same source twice.
 *
 * WHY A RETROSPECTIVE CALL DOES NOT COUNT
 *
 * A retrospective claim is a call being GRADED -- "I was bullish on X last
 * week" -- and the project already knows it cannot be scored: the shared
 * engine's `isScorableSetup` returns false for it, because the call
 * happened on a date the claim does not carry. Scored from the CLAIM
 * date, it is scored from the wrong day, and a consensus built on
 * retrospective calls would be scored by a different rule than it was
 * counted by.
 *
 * Measured 2026-12-08: 2,802 of the 19,086 decisive calls in the ledger
 * are retrospective. They stay in the ledger -- they are what the sources
 * said -- and they are EXCLUDED from the consensus, which is the scorable
 * subset. The count of what was excluded is reported, because a filter
 * that hides itself cannot be checked.
 *
 * WHY THE CONFLICTS ARE KEPT
 *
 * A ticker where two independent families disagree inside the window is
 * where the ledger earns its keep, and it is a MEASUREMENT: how often do
 * the sources see the same instrument differently?
 */

const { SCORED_CLAIM_KINDS } = require('../config/schema');

const DIRECTIONS = ['bullish', 'bearish'];

/**
 * A call's identity inside the clustering.
 *
 * @param {object} call
 * @returns {string}
 */
function callKey(call) {
  return [
    call.source_id,
    call.ticker,
    call.call_date,
    call.action,
    call.direction,
    call.ref_table,
    call.ref_id,
  ].join('|');
}

/**
 * How many days apart two calls may be and still agree.
 *
 * @param {object} left
 * @param {object} right
 * @param {number} windowDays
 * @returns {boolean}
 */
function withinWindow(left, right, windowDays) {
  const a = Date.parse(`${left.call_date}T00:00:00Z`);
  const b = Date.parse(`${right.call_date}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= windowDays * 86400000;
}

/**
 * The consensus of a set of calls.
 *
 * @param {object[]} calls - the rows of `source_calls`
 * @param {object} [options]
 * @param {number} [options.windowDays] - how close in time (default 5)
 * @param {number} [options.minFamilies] - how many independent families
 *   (default 2)
 * @param {string[]} [options.scoredClaimKinds] - the kinds that are scored
 * @returns {{signals: object[], stats: object}}
 */
function buildConsensus(calls, options = {}) {
  const windowDays = Number.isFinite(options.windowDays) ? options.windowDays : 5;
  const minFamilies = Number.isFinite(options.minFamilies) ? options.minFamilies : 2;
  // THE GATE IS AN INCLUSION LIST.
  //
  // It used to be an exclusion list -- "retrospective, plus the five
  // TradeCZ tags" -- and every kind the list did not name was SCORED.
  // That is how a `plan` (an intention) and a `present` (a position he
  // holds right now) became live, scorable calls: the ledger flattened
  // them into `forward` on the way in.
  //
  // Now the kinds are SHARED (`src/config/schema.js`), every source maps
  // its own words onto them (the map lives in the source's own module),
  // and the ledger scores the shared kinds that are calls and nothing
  // else. A kind nobody mapped is kept, so it cannot vanish, and it is
  // not scored.
  const scoredKinds = options.scoredClaimKinds || [...SCORED_CLAIM_KINDS];

  const decisive = (calls || []).filter((call) => call
    && call.call_kind === 'call'
    && DIRECTIONS.includes(call.direction)
    && call.call_date);
  const usable = decisive.filter((call) => scoredKinds.includes(call.claim_kind));

  const byTicker = new Map();
  for (const call of usable) {
    if (!byTicker.has(call.ticker)) byTicker.set(call.ticker, []);
    byTicker.get(call.ticker).push(call);
  }

  const signals = [];
  const pairs = new Map();
  const families = new Set();

  for (const [ticker, list] of byTicker) {
    const sorted = [...list].sort((left, right) => left.call_date.localeCompare(right.call_date));
    const used = new Set();

    for (const direction of DIRECTIONS) {
      const group = sorted.filter((call) => call.direction === direction);
      for (const anchor of group) {
        const anchorKey = callKey(anchor);
        if (used.has(anchorKey)) continue;

        const members = group.filter((other) => {
          const key = callKey(other);
          if (used.has(key)) return false;
          // The anchor's OWN family cannot be the second opinion.
          if (other.source_family === anchor.source_family) return false;
          return withinWindow(other, anchor, windowDays);
        });
        if (!members.length) continue;

        const cluster = [anchor, ...members];
        for (const member of cluster) used.add(callKey(member));

        // THE SIGNAL IS DATED WHEN THE AGREEMENT EXISTED -- and that is
        // the LATEST member, not the earliest.
        //
        // The window is symmetric, so a member can be up to `windowDays`
        // LATER than the anchor. The signal used to be dated at the
        // anchor, so a "two families agree" signal was entered up to five
        // days before the second family had said anything -- credit for a
        // move that happened before anyone agreed.
        const signalDate = cluster.reduce(
          (latest, call) => (call.call_date > latest ? call.call_date : latest),
          anchor.call_date,
        );

        const clusterFamilies = [...new Set(cluster.map((call) => call.source_family))];
        if (clusterFamilies.length < minFamilies) continue;

        // The families that disagreed, inside the same window. A conflict
        // is a MEASUREMENT, not a row to be discarded.
        const conflicting = [...new Set(sorted
          .filter((other) => other.direction !== direction && withinWindow(other, anchor, windowDays))
          .map((other) => other.source_family))];

        const sources = [...new Set(cluster.map((call) => call.source_id))];
        for (const family of clusterFamilies) families.add(family);
        for (const family of conflicting) families.add(family);

        for (const family of clusterFamilies) {
          for (const other of clusterFamilies) {
            if (family === other) continue;
            const key = [family, other].sort().join(' + ');
            pairs.set(key, (pairs.get(key) || 0) + 1);
          }
        }

        signals.push({
          ticker,
          signal_date: signalDate,
          direction,
          family_count: clusterFamilies.length,
          source_count: sources.length,
          conflicting_families: conflicting.length,
          members: cluster.map((call) => ({
            source_id: call.source_id,
            source_family: call.source_family,
            call_date: call.call_date,
            action: call.action,
            claim_kind: call.claim_kind,
            source_claim_kind: call.source_claim_kind,
            // The excerpt, not the whole thing: the members' full evidence
            // is in their own tables, and the derived database has a
            // budget.
            evidence_text: String(call.evidence_text || '').slice(0, 160),
            ref_table: call.ref_table,
            ref_id: call.ref_id,
          })),
          window_days: windowDays,
        });
      }
    }
  }

  signals.sort((left, right) => left.signal_date.localeCompare(right.signal_date)
    || left.ticker.localeCompare(right.ticker)
    || left.direction.localeCompare(right.direction));

  const sizes = {};
  for (const signal of signals) {
    const key = String(signal.family_count);
    sizes[key] = (sizes[key] || 0) + 1;
  }

  return {
    signals,
    stats: {
      window_days: windowDays,
      min_families: minFamilies,
      calls_considered: usable.length,
      calls_excluded: decisive.length - usable.length,
      scored_claim_kinds: scoredKinds,
      signals: signals.length,
      bullish: signals.filter((signal) => signal.direction === 'bullish').length,
      bearish: signals.filter((signal) => signal.direction === 'bearish').length,
      tickers: new Set(signals.map((signal) => signal.ticker)).size,
      families: families.size,
      conflicts: signals.filter((signal) => signal.conflicting_families > 0).length,
      cluster_sizes: sizes,
      pairs: [...pairs.entries()].sort((left, right) => right[1] - left[1]),
    },
  };
}

module.exports = {
  DIRECTIONS,
  buildConsensus,
  callKey,
  withinWindow,
};



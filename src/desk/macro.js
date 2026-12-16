'use strict';

/**
 * The macro context of the desk.
 *
 * WHY IT IS CONTEXT AND NOT HOLDINGS
 *
 * The plan (`docs/unified-positions-dashboard-plan.md` §2.3) keeps the
 * macro readings -- a stance on the market, a sector, a regime -- on a
 * separate surface from the books, because a stance is not a position.
 * The plan also names this one explicitly: "Keith McCullough: Quad /
 * growth-inflation regime tags when extracted".
 *
 * TWO THINGS, AND THEY ARE NOT THE SAME THING
 *
 *   REGIMES  -- the tags the source itself uses. Hedgeye calls its
 *               regimes "Quad 1".."Quad 4" and writes them as `#Quad4`.
 *               They are read out of the EVIDENCE the desk already
 *               holds, with the evidence attached, so a reader can see
 *               the tag in the author's own words.
 *   READINGS -- the market stances other sources publish (Benzinga's
 *               `market_readings`), which are the corpus's own macro
 *               layer and are NOT anyone's position.
 *
 * NEITHER IS A HOLDING, and neither may become one: a regime is a
 * description of the market, and a stance is an opinion about it.
 */

/**
 * The regime tags this source uses, and the pattern that finds them.
 *
 * Hedgeye's "Quad" is its own regime model: Quad 1 is deflation and a
 * falling market, Quad 4 is inflation and a rising one. The author
 * writes the tag as `#Quad4` and as "Quad 4".
 */
const REGIME_TAGS = [
  { tag: 'Quad1', re: /#\s*Quad\s*1\b|\bQuad\s*1\b/gi },
  { tag: 'Quad2', re: /#\s*Quad\s*2\b|\bQuad\s*2\b/gi },
  { tag: 'Quad3', re: /#\s*Quad\s*3\b|\bQuad\s*3\b/gi },
  { tag: 'Quad4', re: /#\s*Quad\s*4\b|\bQuad\s*4\b/gi },
];

/**
 * The regime tags in the desk's evidence, newest first.
 *
 * @param {object[]} rows - desk_holdings or desk_trades rows
 * @returns {Array<{tag: string, person_key: string, count: number, lastSeen: string, evidence: string}>}
 */
function regimesFor(rows = []) {
  const found = new Map();
  for (const row of rows) {
    const evidence = String(row.evidence_text || '');
    if (!evidence) continue;
    const date = String(row.as_of_date || row.event_date || '');
    for (const { tag, re } of REGIME_TAGS) {
      const scanner = new RegExp(re.source, re.flags);
      if (!scanner.test(evidence)) continue;
      const key = `${row.person_key || ''}|${tag}`;
      if (!found.has(key)) {
        found.set(key, {
          tag,
          person_key: row.person_key || '',
          count: 0,
          lastSeen: date,
          evidence: evidence.slice(0, 240),
        });
      }
      const entry = found.get(key);
      entry.count += 1;
      if (date > entry.lastSeen) {
        entry.lastSeen = date;
        entry.evidence = evidence.slice(0, 240);
      }
    }
  }
  return [...found.values()].sort((a, b) => (
    String(b.lastSeen).localeCompare(String(a.lastSeen)) || b.count - a.count
  ));
}

/**
 * The macro readings, as context.
 *
 * @param {object[]} readings - `market_readings` rows
 * @param {number} [limit]
 * @returns {Array<{date: string, subject: string, stance: string, ticker: string, source: string, evidence: string}>}
 */
function readingsFor(readings = [], limit = 12) {
  return (readings || [])
    .filter((row) => row && row.stance)
    .slice(0, limit)
    .map((row) => ({
      date: String(row.event_date || ''),
      subject: String(row.subject || ''),
      stance: String(row.stance || ''),
      ticker: String(row.proxy_ticker || ''),
      source: 'benzinga',
      evidence: String(row.evidence_text || '').slice(0, 240),
    }));
}

/**
 * The macro context of the desk.
 *
 * @param {object} input
 * @param {object[]} [input.holdings]
 * @param {object[]} [input.trades]
 * @param {object[]} [input.readings]
 * @returns {{regimes: object[], readings: object[], note: string}}
 */
function macroFor(input = {}) {
  const holdings = input.holdings || [];
  const trades = input.trades || [];
  const regimes = regimesFor([...holdings, ...trades]);
  const readings = readingsFor(input.readings || [], input.readingLimit || 12);
  return {
    regimes,
    readings,
    note: 'Context, not positions. A regime is how the source describes the market; a reading is another source\'s stance on it. Neither is a holding.',
  };
}

module.exports = { REGIME_TAGS, macroFor, readingsFor, regimesFor };

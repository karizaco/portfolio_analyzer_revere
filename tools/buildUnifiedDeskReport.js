'use strict';

/**
 * Build data/unified_desk.html from desk_holdings + desk_trades.
 *
 *   node tools/buildUnifiedDeskReport.js
 *   npm run desk:report
 */

const fs = require('node:fs');
const path = require('node:path');
const { openCatalog } = require('../src/db/catalog');
const { attachDerived, ensureDerivedSchema, derivedPathFor, tableHome } = require('../src/db/derivedStore');
const { renderUnifiedDeskReport } = require('../src/report/unifiedDeskReport');
const { coverageFor, FRESHNESS_DAYS } = require('../src/desk/coverage');
const { macroFor } = require('../src/desk/macro');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'data', 'unified_desk.html');

function main() {
  const db = openCatalog();
  attachDerived(db);
  ensureDerivedSchema(derivedPathFor(db));
  const hHome = tableHome(db, 'desk_holdings');
  const tHome = tableHome(db, 'desk_trades');
  if (!hHome || !tHome) {
    console.error('desk tables missing — run: node tools/buildUnifiedDesk.js');
    process.exit(1);
  }
  const holdings = db.prepare(`SELECT * FROM ${hHome}.desk_holdings ORDER BY as_of_date DESC, ticker`).all();
  const trades = db.prepare(`SELECT * FROM ${tHome}.desk_trades ORDER BY event_date DESC, ticker`).all();

  const byPerson = new Map();
  function touch(person, patch) {
    if (!person) return;
    if (!byPerson.has(person)) {
      byPerson.set(person, {
        person_key: person,
        label: person,
        channels: new Set(),
        open_holdings: 0,
        holdings: 0,
        trades: 0,
      });
    }
    const row = byPerson.get(person);
    Object.assign(row, patch(row));
  }
  for (const h of holdings) {
    touch(h.person_key, (row) => {
      row.holdings += 1;
      if (h.still_open) row.open_holdings += 1;
      if (h.source_id) row.channels.add(String(h.source_id).split(':')[0]);
      return row;
    });
  }
  for (const t of trades) {
    touch(t.person_key, (row) => {
      row.trades += 1;
      if (t.source_id) row.channels.add(String(t.source_id).split(':')[0]);
      return row;
    });
  }

  // Conflicts: same ticker, opposite sides, open-ish holdings from different people
  const byTicker = new Map();
  for (const h of holdings.filter((x) => x.still_open)) {
    const key = String(h.ticker || '').toUpperCase();
    if (!key) continue;
    if (!byTicker.has(key)) byTicker.set(key, { long: [], short: [] });
    byTicker.get(key)[h.side === 'short' ? 'short' : 'long'].push(h);
  }
  const conflicts = [];
  for (const [ticker, sides] of byTicker) {
    // ONE ROW PER PERSON. A person with three mentions of the same
    // ticker on the same side is ONE side, and a conflict that lists
    // them three times reads as three voices where there is one.
    const sidePeople = (rows) => {
      const byPerson = new Map();
      for (const row of rows) {
        const key = String(row.person_key || '');
        if (!byPerson.has(key)) {
          byPerson.set(key, { person_key: key, source_id: row.source_id, rows: 0 });
        }
        byPerson.get(key).rows += 1;
      }
      return [...byPerson.values()];
    };
    const longs = sidePeople(sides.long);
    const shorts = sidePeople(sides.short);
    const longPeople = new Set(longs.map((x) => x.person_key));
    const shortPeople = new Set(shorts.map((x) => x.person_key));
    // A conflict needs DIFFERENT people on opposite sides. A person who
    // is long and short the same ticker is not a conflict with the
    // world; it is a contradiction inside one desk, and it is reported
    // as such.
    const longOnly = longs.filter((x) => !shortPeople.has(x.person_key));
    const shortOnly = shorts.filter((x) => !longPeople.has(x.person_key));
    if (longOnly.length && shortOnly.length) {
      conflicts.push({
        ticker,
        as_of: 'open',
        longs: longOnly.map((x) => ({ person_key: x.person_key, source_id: x.source_id })),
        shorts: shortOnly.map((x) => ({ person_key: x.person_key, source_id: x.source_id })),
      });
    }
    const selfContradiction = longs.filter((x) => shortPeople.has(x.person_key));
    if (selfContradiction.length && shortOnly.length === 0 && longOnly.length === 0) {
      conflicts.push({
        ticker,
        as_of: 'open',
        longs: longOnly.map((x) => ({ person_key: x.person_key, source_id: x.source_id })),
        shorts: shortOnly.map((x) => ({ person_key: x.person_key, source_id: x.source_id })),
        contradiction: selfContradiction.map((x) => x.person_key),
      });
    }
  }

  const people = [...byPerson.values()]
    .map((p) => ({ ...p, channels: [...p.channels].sort() }))
    .sort((a, b) => b.open_holdings - a.open_holdings || b.trades - a.trades || a.person_key.localeCompare(b.person_key));

  // The macro context: the regimes the sources themselves name, and the
  // corpus's macro readings. NEITHER is a holding.
  let readings = [];
  try {
    const rHome = tableHome(db, 'market_readings');
    if (rHome) {
      readings = db.prepare(
        `SELECT event_date, subject, proxy_ticker, stance, evidence_text
         FROM ${rHome}.market_readings
         WHERE stance != '' AND claim_kind = 'forward'
         ORDER BY id DESC LIMIT 200`
      ).all();
    }
  } catch (_) {
    readings = [];
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    note: `Projected holdings=${holdings.length}, trades=${trades.length}, people=${people.length}. Rebuild with npm run desk:build then desk:report. QMG/Revere OCR books not yet adapted.`,
    people,
    holdings,
    trades,
    conflicts,
    coverage: coverageFor({ holdings, trades }),
    // The window the "fresh" count was computed with, so a reader can
    // see it instead of guessing it.
    freshnessDays: FRESHNESS_DAYS,
    macro: macroFor({ holdings, trades, readings }),
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, renderUnifiedDeskReport(payload), 'utf8');
  console.log(`wrote ${path.relative(ROOT, OUT).replace(/\\/g, '/')} people=${people.length} holdings=${holdings.length} trades=${trades.length} conflicts=${conflicts.length}`);
  db.close();
}

main();

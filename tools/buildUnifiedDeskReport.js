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
    const longPeople = new Set(sides.long.map((x) => x.person_key));
    const shortPeople = new Set(sides.short.map((x) => x.person_key));
    let cross = false;
    for (const p of longPeople) if (shortPeople.has(p) === false && shortPeople.size) cross = true;
    // conflict if different people on opposite sides
    if (sides.long.length && sides.short.length) {
      const longOnly = sides.long.filter((x) => !shortPeople.has(x.person_key));
      const shortOnly = sides.short.filter((x) => !longPeople.has(x.person_key));
      if (longOnly.length && shortOnly.length) {
        conflicts.push({
          ticker,
          as_of: 'open',
          longs: longOnly.map((x) => ({ person_key: x.person_key, source_id: x.source_id })),
          shorts: shortOnly.map((x) => ({ person_key: x.person_key, source_id: x.source_id })),
        });
      }
    }
  }

  const people = [...byPerson.values()]
    .map((p) => ({ ...p, channels: [...p.channels].sort() }))
    .sort((a, b) => b.open_holdings - a.open_holdings || b.trades - a.trades || a.person_key.localeCompare(b.person_key));

  const payload = {
    generatedAt: new Date().toISOString(),
    note: `Projected holdings=${holdings.length}, trades=${trades.length}, people=${people.length}. Rebuild with npm run desk:build then desk:report. QMG/Revere OCR books not yet adapted.`,
    people,
    holdings,
    trades,
    conflicts,
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, renderUnifiedDeskReport(payload), 'utf8');
  console.log(`wrote ${path.relative(ROOT, OUT).replace(/\\/g, '/')} people=${people.length} holdings=${holdings.length} trades=${trades.length} conflicts=${conflicts.length}`);
  db.close();
}

main();

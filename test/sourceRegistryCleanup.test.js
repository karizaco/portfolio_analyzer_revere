'use strict';

// saveRegistry used to insert the current sources and leave renamed ids in
// place, so the catalog listed both `komar` and `web:komar`. A stale id is
// dropped only when no call and no consensus member still names it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openCatalog } = require('../src/db/catalog');
const { saveRegistry } = require('../tools/buildSourceCalls');

test('a renamed source id is dropped, and one a consensus member still names is kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-cleanup-'));
  const db = openCatalog({ path: path.join(dir, 'state.sqlite') });
  try {
    const insert = db.prepare(`INSERT INTO source_registry (source_id, source_family, label, platform)
      VALUES (?, ?, ?, 'web')`);
    insert.run('komar', 'komar', 'old id');
    insert.run('oconnell', 'oconnell', 'still cited');
    db.prepare(`INSERT INTO derived.consensus_signals
      (parser_version, ticker, signal_date, direction, members_json)
      VALUES ('test', 'NVDA', '2026-01-01', 'bullish', ?)`).run(
      JSON.stringify([{ source_id: 'oconnell', source_family: 'oconnell' }]),
    );

    saveRegistry(db);

    const ids = db.prepare('SELECT source_id FROM source_registry ORDER BY source_id').all()
      .map((row) => row.source_id);
    assert.equal(ids.includes('komar'), false, 'an unreferenced old id must go');
    assert.equal(ids.includes('oconnell'), true, 'a cited old id must stay');
    assert.equal(ids.includes('web:komar'), true);
    assert.equal(ids.includes('web:oconnell'), true);
  } finally {
    db.close();
  }
});

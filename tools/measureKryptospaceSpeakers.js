'use strict';

// Measure the KryptoSpace speaker attribution -- no network, no writes.
//
// For every episode with a transcript it reports, per configuration:
//   coverage   the share of the spoken TEXT attributed to a person
//   accuracy   the leave-one-anchor-out check: each anchored turn is hidden,
//              the model is run without its evidence, and the answer is
//              compared with the evidence (speakers.leaveOneOutCheck)
//
// Usage:
//   node tools/measureKryptospaceSpeakers.js
//   node tools/measureKryptospaceSpeakers.js --json

const fs = require('node:fs');
const path = require('node:path');

process.removeAllListeners('warning');
process.on('warning', () => {});

const { DatabaseSync } = require('node:sqlite');
const { attachDerived } = require('../src/db/derivedStore');
const { buildTurns } = require('../src/kryptospace/turns');
const { attributeTurns, leaveOneOutCheck } = require('../src/kryptospace/speakers');

const ROOT = path.resolve(__dirname, '..');
const DB_PATH = path.join(ROOT, 'data', 'video_pipeline', 'state.sqlite');
const json = process.argv.includes('--json');

const CONFIGS = [
  { name: 'anchors only, p>=0.8', minPosterior: 0.8, noStyle: true },
  { name: 'anchors + style, p>=0.8', minPosterior: 0.8, noStyle: false },
  { name: 'anchors + style, p>=0.9', minPosterior: 0.9, noStyle: false },
];

function transcriptFor(ep) {
  const file = ep.deepgram_path || ep.caption_path;
  if (!file) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  } catch {
    return null;
  }
}

function main() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  attachDerived(db, { createSchema: false });
  const episodes = db.prepare(`
    SELECT * FROM kryptospace_episodes
     WHERE deepgram_status = 'transcribed' OR caption_status = 'fetched'
     ORDER BY publish_date
  `).all();
  db.close();

  const totals = CONFIGS.map(() => ({ chars: 0, attributed: 0, checked: 0, looAttributed: 0, correct: 0 }));
  const byKind = {};
  const rows = [];
  for (const ep of episodes) {
    const body = transcriptFor(ep);
    if (!body) continue;
    const { turns, route } = buildTurns(body.segments || []);
    const episode = {
      participants: JSON.parse(ep.participants_json || '[]'),
      guests: JSON.parse(ep.guests_json || '[]'),
      series: ep.series,
      host_expected: ep.series !== 'hopium',
    };
    const row = { episode: ep.episode_number, series: ep.series, kind: ep.kind, route, turns: turns.length, people: episode.participants.length + episode.guests.length, configs: [] };
    CONFIGS.forEach((cfg, c) => {
      const res = attributeTurns(turns, route, episode, cfg);
      let chars = 0; let attributed = 0;
      res.turns.forEach((t, i) => {
        const len = turns[i].text.length;
        chars += len;
        if (t.person) attributed += len;
        const key = t.person ? (/^solo/.test(t.method) ? t.method : 'turn_model') : t.method;
        totals[c].methods = totals[c].methods || {};
        totals[c].methods[key] = (totals[c].methods[key] || 0) + len;
      });
      const loo = leaveOneOutCheck(turns, route, episode, cfg);
      totals[c].chars += chars; totals[c].attributed += attributed;
      totals[c].checked += loo.checked; totals[c].looAttributed += loo.attributed; totals[c].correct += loo.correct;
      byKind[ep.kind] = byKind[ep.kind] || CONFIGS.map(() => ({ chars: 0, attributed: 0 }));
      byKind[ep.kind][c].chars += chars; byKind[ep.kind][c].attributed += attributed;
      row.configs.push({ coverage: chars ? attributed / chars : 0, loo });
    });
    rows.push(row);
  }

  const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
  const summary = CONFIGS.map((cfg, c) => ({
    config: cfg.name,
    coverage_of_text: pct(totals[c].attributed, totals[c].chars),
    loo_checked: totals[c].checked,
    loo_attributed: totals[c].looAttributed,
    loo_correct: totals[c].correct,
    loo_accuracy: pct(totals[c].correct, totals[c].looAttributed),
    text_by_method: Object.fromEntries(Object.entries(totals[c].methods || {}).map(([m, v]) => [m, pct(v, totals[c].chars)])),
    coverage_by_kind: Object.fromEntries(Object.entries(byKind).map(([kind, list]) => [kind, pct(list[c].attributed, list[c].chars)])),
  }));
  if (json) {
    console.log(JSON.stringify({ episodes: rows.length, summary, rows }, null, 2));
    return;
  }
  console.log(`[kryptospace-speakers] ${rows.length} episode(s) with a transcript`);
  for (const s of summary) {
    console.log(`  ${s.config.padEnd(26)} coverage ${s.coverage_of_text.padStart(6)}   leave-one-out: ${s.loo_attributed}/${s.loo_checked}`
      + ` anchors re-attributed, ${s.loo_correct} correct (${s.loo_accuracy})`);
    console.log(`  ${''.padEnd(26)} by kind   ${JSON.stringify(s.coverage_by_kind)}`);
    console.log(`  ${''.padEnd(26)} by method ${JSON.stringify(s.text_by_method)}`);
  }
}

main();

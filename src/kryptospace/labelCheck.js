'use strict';

// Score the speaker attribution against the HAND-LABELLED turns
// (test/fixtures/kryptospace/speaker_labels.json).
//
// The leave-one-out check (speakers.leaveOneOutCheck) asks the model to
// re-find its own anchors, so it measures the evidence against itself. The
// labels are independent of it: each turn was read from the text, with its
// neighbours, using what the model does not use -- who presents the charts,
// who is the journalist, who is going on holiday. Measured 2026-12-04 on 86
// labelled turns in ten episodes, leave-one-out said 90.8 % and the labels
// said 87.7 % (82.9 % on the two-person market shows) -- and every one of the
// eight wrong turns came from YouTube placing its ">>" off the real change
// of voice.
//
// The captions the labels were read from are TRACKED, so this check runs on
// a fresh clone. A label carries the opening text of its turn; a transcript
// that no longer cuts the turn there (a re-fetch, a changed turn builder) is
// reported as `prefix_mismatch` and not scored.

const fs = require('node:fs');
const path = require('node:path');

const { buildTurns } = require('./turns');
const { attributeTurns } = require('./speakers');

const ROOT = path.resolve(__dirname, '..', '..');
const LABELS_PATH = path.join(ROOT, 'test', 'fixtures', 'kryptospace', 'speaker_labels.json');

/**
 * The episode's catalog fields, as the fixture recorded them when it was
 * labelled -- so the check needs no database.
 *
 * @param {object} ep - a fixture episode
 * @returns {{participants: string[], guests: object[], series: string, host_expected: boolean}}
 */
function fixtureCatalog(ep) {
  const c = ep.catalog || {};
  return { participants: c.participants || [], guests: c.guests || [], series: c.series || '', host_expected: c.series !== 'hopium' };
}

/**
 * @param {Function|null} [catalogFor] - video_id -> catalog fields; defaults to the fixture's own
 * @param {object} [options] - passed to attributeTurns
 * @param {string} [labelsPath]
 * @returns {{labelled: number, decidable: number, attributed: number, correct: number,
 *            wrong: Array<object>, unattributed: number, prefix_mismatch: Array<object>}}
 */
function scoreAgainstLabels(catalogFor = null, options = {}, labelsPath = LABELS_PATH) {
  const fixture = JSON.parse(fs.readFileSync(labelsPath, 'utf8'));
  const result = { labelled: 0, decidable: 0, attributed: 0, correct: 0, wrong: [], unattributed: 0, prefix_mismatch: [] };
  for (const ep of fixture.episodes) {
    const body = JSON.parse(fs.readFileSync(path.resolve(ROOT, ep.transcript), 'utf8'));
    const { turns, route } = buildTurns(body.segments || []);
    const res = attributeTurns(turns, route, catalogFor ? catalogFor(ep.video_id) : fixtureCatalog(ep), options);
    for (const label of ep.turns) {
      result.labelled += 1;
      const turn = turns[label.turn];
      const prefix = turn ? turn.text.replace(/\s+/g, ' ').slice(0, 48) : '';
      if (prefix !== label.text_prefix) {
        result.prefix_mismatch.push({ episode: ep.episode_number, turn: label.turn });
        continue;
      }
      if (label.label === '?') continue;
      result.decidable += 1;
      const got = res.turns[label.turn];
      if (!got || !got.person) { result.unattributed += 1; continue; }
      result.attributed += 1;
      if (got.person === label.label) result.correct += 1;
      else result.wrong.push({ episode: ep.episode_number, turn: label.turn, said: got.person, is: label.label, method: got.method });
    }
  }
  return result;
}

module.exports = {
  LABELS_PATH,
  scoreAgainstLabels,
};

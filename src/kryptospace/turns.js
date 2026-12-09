'use strict';

// Cut a KryptoSpace transcript into TURNS -- one person speaking, start to end.
//
// A turn is the unit a person is attributed to, so it has to come from the
// transcript's own evidence of a change of voice, and the two routes carry
// that evidence differently:
//
//   Deepgram (diarized)   every segment has a `speaker` label (0, 1, 2 ...);
//                         a turn is a run of segments with one label, and
//                         the turn KEEPS the label -- two turns with the same
//                         label are the same voice, which is what lets one
//                         piece of evidence name every turn of that voice.
//
//   YouTube captions      no labels, but YouTube writes ">>" where the voice
//                         changes ("Čau Petře. >> Ahoj Davide."). A turn is
//                         the text between two markers. Nothing says that
//                         two caption turns are the same voice -- only that
//                         two CONSECUTIVE turns are not.
//
// The captions are cut AFTER the rolling cues are collapsed: YouTube shows
// every line twice, and a ">>" seen twice would invent a turn.

const { collapseRollingCues } = require('../transcript/transcriptNormalize');

/**
 * @typedef {object} Turn
 * @property {number} index
 * @property {string} text
 * @property {number} start_sec
 * @property {number} end_sec
 * @property {number} segment_start_index - index into the ORIGINAL segments
 * @property {number} segment_end_index
 * @property {string|null} speaker_label  - the diarized voice, or null (captions)
 */

/**
 * Turns from a diarized transcript.
 *
 * @param {Array<object>} segments
 * @returns {Turn[]}
 */
function turnsFromDiarized(segments) {
  const turns = [];
  segments.forEach((segment, index) => {
    const label = String(segment.speaker);
    const last = turns[turns.length - 1];
    if (last && last.speaker_label === label) {
      last.text = `${last.text} ${segment.text}`.trim();
      last.end_sec = segment.end_sec;
      last.segment_end_index = index;
      return;
    }
    turns.push({
      index: turns.length,
      text: String(segment.text || '').trim(),
      start_sec: segment.start_sec,
      end_sec: segment.end_sec,
      segment_start_index: index,
      segment_end_index: index,
      speaker_label: label,
    });
  });
  return turns;
}

/**
 * Turns from YouTube captions, cut at the ">>" voice-change markers.
 *
 * @param {Array<object>} segments
 * @returns {Turn[]}
 */
function turnsFromCaptions(segments) {
  const collapsed = collapseRollingCues(segments);
  const turns = [];
  let current = null;
  const open = (seg, text) => {
    current = {
      index: turns.length,
      text,
      start_sec: seg.start_sec,
      end_sec: seg.end_sec,
      segment_start_index: seg.source_index,
      segment_end_index: seg.source_index,
      speaker_label: null,
    };
    turns.push(current);
  };

  for (const seg of collapsed) {
    const parts = String(seg.text || '').split(/\s*>>\s*/);
    parts.forEach((part, i) => {
      const text = part.trim();
      if (i > 0 || !current) {
        // A ">>" (or the very first text) opens a new turn.
        if (!text && i > 0) { open(seg, ''); return; }
        open(seg, text);
        return;
      }
      if (text) current.text = `${current.text} ${text}`.trim();
      current.end_sec = seg.end_sec;
      current.segment_end_index = seg.source_index;
    });
  }
  return turns.filter((turn) => turn.text);
}

/**
 * Turns from either route: diarized when the segments carry speakers.
 *
 * @param {Array<object>} segments
 * @returns {{turns: Turn[], route: 'diarized'|'captions'}}
 */
function buildTurns(segments) {
  const list = Array.isArray(segments) ? segments : [];
  const diarized = list.length > 0 && list.every((s) => s.speaker !== undefined && s.speaker !== null);
  return diarized
    ? { turns: turnsFromDiarized(list).map((t, i) => ({ ...t, index: i })), route: 'diarized' }
    : { turns: turnsFromCaptions(list).map((t, i) => ({ ...t, index: i })), route: 'captions' };
}

module.exports = {
  buildTurns,
  turnsFromCaptions,
  turnsFromDiarized,
};

'use strict';

// The screen-date reader. The strings below are what the pilot frames
// showed (2026-12-12): thinkorswim's clock, the chart header's bar date
// (Tesseract reads its "D:" as "0:"), the Windows taskbar and a tweet card.

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  parseBarDate,
  parseClock,
  parseOsClock,
  parsePostDate,
  readRegion,
  resolveVideoDate,
  yearFromBar,
} = require('../src/lancebreitstein/screenDate');

const frame = (id, ...candidates) => ({ candidates, frame_id: id });
const clock = (month, day) => ({ day, month, role: 'clock' });
const bar = (year, month, day) => ({ day, month, role: 'bar', year });

test('the four regions parse the observed strings and refuse invalid or yearless ones', () => {
  assert.deepEqual(parseClock('Connected Realtime data Oct 5, 14:45:15 Account'), { day: 5, month: 10, raw: 'Oct 5, 14:45:15', role: 'clock' });
  assert.equal(parseClock('Nov, 9 22:28:00').month, 11);
  assert.equal(parseClock('Connected Realtime data lun 22 13:33:09').month, 6, 'Tesseract can read the J in Jun as an l');
  assert.equal(parseClock('Feb 30, 10:00:00'), null);
  assert.equal(parseClock('Oct, 5').month, 10, 'the top-bar crop can lose the time');
  assert.equal(parseClock('Oc, 5').month, 10, 'Tesseract can lose the t in Oct');
  assert.equal(parseClock('Xyz 5 07:37:31'), null, 'two wrong glyphs is not a month');
  const header = 'TLT1Y 10 [NASDAQ] | 0: 10/5/26 | O: 77.16 |H: 77.26';
  assert.deepEqual(parseBarDate(header), { day: 5, month: 10, raw: '0: 10/5/26', role: 'bar', year: 2026 });
  assert.equal(parseBarDate('C: 76.88 | R: 0.58'), null);
  assert.deepEqual(parseOsClock('4:05 PM 2/25/2024'), { day: 25, month: 2, raw: '2/25/2024', role: 'os_clock', year: 2024 });
  assert.equal(parseOsClock('2/30/2024'), null);
  assert.equal(parsePostDate('11:32 AM · Sep 3, 2024 · 21.1K Views').raw, 'Sep 3, 2024');
});

test('a bar gives the clock its year only when it trails the clock by 0-4 days', () => {
  assert.equal(yearFromBar(clock(10, 5), bar(2026, 10, 5)), 2026);
  assert.equal(yearFromBar(clock(6, 22), bar(2024, 6, 21)), 2024, 'a Saturday clock, the Friday bar');
  assert.equal(yearFromBar(clock(1, 2), bar(2025, 12, 31)), 2026, 'across New Year');
  assert.equal(yearFromBar(clock(2, 25), bar(2023, 8, 3)), null, 'the cursor on a historical bar');
  assert.equal(yearFromBar(clock(4, 5), bar(2024, 4, 9)), null, 'a bar after the clock');
});

test('OnDemand turns the clock into a replay date, never a recording date', () => {
  assert.deepEqual(readRegion('top_bar', 'Mar 12, 09:31:00', { ondemand: true }).map((c) => c.role), ['replay']);
  const r = resolveVideoDate({ frames: [frame('f1', { day: 12, month: 3, role: 'replay' }, bar(2020, 3, 12))] });
  assert.equal(r.disposition, 'replay_only');
  assert.equal(r.recording_date, '');
  assert.equal(r.replay_date, '--0312');
});

test('agreeing frames verify a date; the year comes from the bar or the taskbar', () => {
  const live = resolveVideoDate({
    frames: [frame('a', clock(10, 5), bar(2026, 10, 5)), frame('b', clock(10, 5), bar(2026, 10, 5))],
  });
  assert.equal(live.disposition, 'verified');
  assert.equal(live.recording_date, '20261005');
  assert.equal(live.year_source, 'chart_live');
  const acrossFrames = resolveVideoDate({
    frames: [frame('bar-frame', bar(2026, 10, 5)), frame('clock-frame', clock(10, 5))],
  });
  assert.equal(acrossFrames.disposition, 'verified');
  assert.equal(acrossFrames.recording_date, '20261005');
  assert.deepEqual(acrossFrames.evidence.sort(), ['bar-frame', 'clock-frame']);
  const oneFrameUnconfirmed = resolveVideoDate({ frames: [frame('a', clock(10, 5), bar(2026, 10, 5))] });
  assert.equal(oneFrameUnconfirmed.disposition, 'partial', 'a single clock/bar match needs another frame or an independent date');
  const smci = resolveVideoDate({
    frames: [frame('s', clock(2, 25), bar(2023, 8, 3), { day: 25, month: 2, role: 'os_clock', year: 2024 })],
  });
  assert.equal(smci.recording_date, '20240225');
  assert.equal(smci.year_source, 'os_clock');
});

test('month and day without a year stay partial unless the filename supplies the year', () => {
  const alone = resolveVideoDate({ frames: [frame('a', clock(2, 25), bar(2023, 8, 3))] });
  assert.equal(alone.disposition, 'partial');
  assert.equal(alone.recording_date, '--0225');
  const named = resolveVideoDate({ filename: { date: '20240405', precision: 'day' }, frames: [frame('a', clock(4, 5))] });
  assert.equal(named.disposition, 'verified');
  assert.equal(named.year_source, 'filename');
  const month = resolveVideoDate({ filename: { date: '202404', precision: 'month' }, frames: [frame('a', clock(4, 5))] });
  assert.equal(month.recording_date, '20240405');
  const otherMonth = resolveVideoDate({ filename: { date: '202405', precision: 'month' }, frames: [frame('a', clock(4, 5))] });
  assert.equal(otherMonth.disposition, 'partial');
});

test('disagreements go to review instead of being decided', () => {
  const frames = resolveVideoDate({ frames: [frame('a', clock(10, 5), bar(2026, 10, 5)), frame('b', clock(10, 6))] });
  assert.equal(frames.disposition, 'ambiguous');
  const named = resolveVideoDate({ filename: { date: '20240404', precision: 'day' }, frames: [frame('a', clock(4, 5), bar(2024, 4, 2))] });
  assert.equal(named.disposition, 'ambiguous');
  assert.deepEqual(named.conflicts, [{ value: '20240404', why: 'filename_disagrees' }]);
  const post = resolveVideoDate({
    frames: [frame('a', clock(8, 30), bar(2024, 8, 30)), frame('b', { day: 3, month: 9, role: 'post', year: 2024 })],
  });
  assert.equal(post.disposition, 'ambiguous', 'recorded before the tweet it shows');
});

test('nothing observed is unknown, and a lesson with nothing is evergreen', () => {
  assert.equal(resolveVideoDate({ frames: [frame('a')] }).disposition, 'no_date_observed');
  assert.equal(resolveVideoDate({ evergreen: true, frames: [] }).disposition, 'evergreen');
  assert.equal(resolveVideoDate({
    evergreen: true,
    frames: [frame('a', clock(10, 5), bar(2026, 10, 5)), frame('b', clock(10, 5), bar(2026, 10, 5))],
  }).disposition, 'verified');
});

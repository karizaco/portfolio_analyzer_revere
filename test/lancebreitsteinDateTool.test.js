'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  findContentRect,
  frameTimes,
  isEvergreenKind,
  mediaPath,
  parseArgs,
  resolveSampledDate,
  selectVideos,
} = require('../tools/dateLancebVideos');

test('frame sampling starts at 60 seconds, or 25% of a shorter video', () => {
  assert.deepEqual(frameTimes(240), [60, 96, 180]);
  assert.deepEqual(frameTimes(40), [10, 16, 30]);
  assert.deepEqual(frameTimes(0), []);
});

test('the content rectangle trims black letterboxing without hardcoded dimensions', () => {
  const width = 120;
  const height = 100;
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 12; y < 88; y += 1) {
    for (let x = 20; x < 110; x += 1) {
      const offset = (y * width + x) * channels;
      raw[offset] = 45;
      raw[offset + 1] = 45;
      raw[offset + 2] = 45;
    }
  }
  const rect = findContentRect(raw, { channels, height, width });
  assert.deepEqual(rect, { left: 20, top: 12, width: 90, height: 76, right: 109, bottom: 87 });
});

test('selection supports ids, kinds, existing evidence and bounded batches', () => {
  const videos = [
    { fingerprint: 'f1', kind: 'market_prep', video_id: 'a' },
    { fingerprint: 'f2', kind: 'lesson', video_id: 'b' },
  ];
  assert.deepEqual(selectVideos(videos, {
    kinds: ['lesson'], limit: null, onlyIds: [], refresh: false,
  }).map((row) => row.video_id), ['b']);
  assert.deepEqual(selectVideos(videos, {
    kinds: [], limit: 1, onlyIds: [], refresh: false,
  }).map((row) => row.video_id), ['a']);
  assert.deepEqual(selectVideos(videos, {
    kinds: [], limit: null, onlyIds: [], refresh: false,
  }, new Map([['a', { fingerprint: 'f1', status: 'current' }]])).map((row) => row.video_id), ['b']);
  assert.deepEqual(selectVideos(videos, {
    kinds: [], limit: null, onlyIds: ['a'], refresh: true,
  }).map((row) => row.video_id), ['a']);
  assert.throws(() => selectVideos(videos, {
    kinds: [], limit: null, onlyIds: ['missing'], refresh: true,
  }), /Unknown video id/);
});

test('CLI validates IDs and limits; media paths cannot escape the corpus root', () => {
  assert.deepEqual(parseArgs(['--only-ids', 'a,b', '--kind', 'market_prep,stream', '--limit', '3']).onlyIds, ['a', 'b']);
  assert.throws(() => parseArgs(['--limit', '0']), /positive integer/);
  assert.equal(mediaPath('C:\\media\\lanceb', 'folder\\video.mp4'), 'C:\\media\\lanceb\\folder\\video.mp4');
  assert.throws(() => mediaPath('C:\\media\\lanceb', '..\\outside.mp4'), /escapes/);
});

test('a lesson is evergreen only after sampling, and a found date still wins', () => {
  assert.equal(isEvergreenKind('lesson'), true);
  assert.equal(isEvergreenKind('course_lesson'), true);
  assert.equal(isEvergreenKind('trade_review'), false);
  const lesson = { kind: 'lesson', session_date: '20240529', session_date_precision: 'day' };
  const empty = [{ frame_id: 'a', candidates: [] }];
  assert.equal(resolveSampledDate(lesson, empty).disposition, 'no_date_observed');
  assert.equal(resolveSampledDate(lesson, empty, { evergreen: true }).disposition, 'evergreen');
  assert.equal(resolveSampledDate(lesson, empty, { evergreen: true }).recording_date, '');
  const trade = { kind: 'trade_review', session_date: '20240405', session_date_precision: 'day' };
  assert.equal(resolveSampledDate(trade, empty, { evergreen: true }).disposition, 'no_date_observed');
  const clock = { day: 5, month: 10, role: 'clock' };
  const bar = { day: 5, month: 10, role: 'bar', year: 2026 };
  const dated = resolveSampledDate({ kind: 'course_lesson', session_date: '', session_date_precision: '' }, [
    { frame_id: 'a', candidates: [clock, bar] },
    { frame_id: 'b', candidates: [clock, bar] },
  ], { evergreen: true });
  assert.equal(dated.disposition, 'verified');
  assert.equal(dated.recording_date, '20261005');
});

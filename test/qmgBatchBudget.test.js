'use strict';

// The batch runner's per-video OCR budget.
//
// 20230601 hit the batch's 40-minute kill timer on 2026-11-04 and wrote no
// probe log, so the only way to retry it with a smaller budget was to build
// the scan tool's command by hand. `--max-frames` and `--max-captures` make
// that a runner flag.
//
// No scan, no OCR, no video: these tests read the flag list the runner would
// hand to the scan tool.
//
//   node --test test/qmgBatchBudget.test.js

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { flagsForDate, parseArgs, budgetForDurationSeconds, LONG_VIDEO_SECONDS, VERY_LONG_VIDEO_SECONDS } = require(path.join(ROOT, 'tools', 'runQmgOcrBatch.js'));

function valueOf(flags, flag) {
  const i = flags.indexOf(flag);
  return i === -1 ? undefined : flags[i + 1];
}

test('the default budget is unchanged: 12 frames, 2 captures', () => {
  // 2, not 3. Commit 6eeea68 ("lock QMG production profile") moved the
  // default to 2 -- the profile header names the drift it ended
  // ("max-captures 2 vs 3") -- and this test still asserted the pre-lock 3,
  // so it has been failing since. The profile is the source of truth
  // (src/video/qmgProductionOcrProfile.js); this pins the value it holds.
  const flags = flagsForDate('20230601');
  assert.equal(valueOf(flags, '--prefilter-max-frames'), '12');
  assert.equal(valueOf(flags, '--max-captures'), '2');
});

test('a budget lowers the frame and capture counts, and only those', () => {
  const base = flagsForDate('20230601');
  const small = flagsForDate('20230601', 'corroborated+swallowed', { maxFrames: 6, maxCaptures: 1 });

  assert.equal(valueOf(small, '--prefilter-max-frames'), '6');
  assert.equal(valueOf(small, '--max-captures'), '1');
  assert.equal(small.length, base.length, 'no flag was added or removed');

  // Every other flag is exactly what the default run uses.
  const strip = (flags) => flags.filter((_, i) => {
    const prev = flags[i - 1];
    return prev !== '--prefilter-max-frames' && prev !== '--max-captures'
      && flags[i] !== '--prefilter-max-frames' && flags[i] !== '--max-captures';
  });
  assert.deepEqual(strip(small), strip(base));
});

test('either half of the budget can be set alone', () => {
  const framesOnly = flagsForDate('20230601', 'corroborated+swallowed', { maxFrames: 6 });
  assert.equal(valueOf(framesOnly, '--prefilter-max-frames'), '6');
  assert.equal(valueOf(framesOnly, '--max-captures'), '2');

  const capturesOnly = flagsForDate('20230601', 'corroborated+swallowed', { maxCaptures: 1 });
  assert.equal(valueOf(capturesOnly, '--prefilter-max-frames'), '12');
  assert.equal(valueOf(capturesOnly, '--max-captures'), '1');
});

test('batch snapshots stay off for the 2022 era too', () => {
  // The window around the prefilter's best frame replaced the spread, and
  // on 20220421 that was 8 OCR'd frames and 1 capture of a list that changes
  // during the video. The same flag is already off for the sidebar era.
  const flags = flagsForDate('20220421');
  assert.ok(!flags.includes('--batch-snapshots'));
  assert.ok(!flags.includes('--temporal-decay'), 'a 2022 date keeps the tool default decay');
});

test('the budget does not disturb the era flags or the cluster rule', () => {
  const small = flagsForDate('20230601', 'corroborated', { maxFrames: 6, maxCaptures: 1 });
  assert.equal(valueOf(small, '--temporal-decay'), '0', 'the 2023 sidebar era keeps its decay');
  assert.ok(small.includes('--no-cluster-swallowed-holdings'), 'the named cluster rule still applies');
  assert.ok(!small.includes('--batch-snapshots'), 'batch snapshots stay off for the sidebar era');
});

test('the per-video timeout can be raised, and the default is unchanged', () => {
  // Several 2022-era videos exceed the 40-minute kill timer at the full frame
  // budget, and a smaller budget reads worse. The timeout is a flag so those
  // videos can be given the time they need without moving the default.
  const none = parseArgs(['--dates', '20220330']);
  assert.equal(none.timeoutMinutes, null, 'not mentioned keeps the 40-minute default');

  const raised = parseArgs(['--dates', '20220330', '--timeout-minutes', '90']);
  assert.equal(raised.timeoutMinutes, 90);

  assert.throws(
    () => parseArgs(['--dates', '20220330', '--timeout-minutes', '0']),
    /--timeout-minutes needs a positive integer/
  );
});

test('the CLI parses --max-frames and --max-captures', () => {
  const args = parseArgs(['--dates', '20230601', '--max-frames', '6', '--max-captures', '1']);
  assert.equal(args.maxFrames, 6);
  assert.equal(args.maxCaptures, 1);

  const none = parseArgs(['--dates', '20230601']);
  assert.equal(none.maxFrames, null, 'not mentioned is not the same as zero');
  assert.equal(none.maxCaptures, null);
});

test('a budget that is not a positive integer is a usage error, not a silent default', () => {
  for (const bad of ['0', '-2', '1.5', 'six', '']) {
    assert.throws(
      () => parseArgs(['--dates', '20230601', '--max-frames', bad]),
      /--max-frames needs a positive integer/,
      `--max-frames ${JSON.stringify(bad)} should be refused`
    );
  }
  assert.throws(
    () => parseArgs(['--dates', '20230601', '--max-captures']),
    /--max-captures needs a positive integer/
  );
});


test('a long video gets fewer frames and a longer timeout', () => {
  // 2 h stream: under the kill timer at 8 frames, over it at 12.
  const long = budgetForDurationSeconds(2 * 3600);
  assert.equal(long.reason, 'long-video');
  assert.equal(long.maxFrames, 8);
  assert.equal(long.maxCaptures, null, 'captures stay at the production default');
  assert.equal(long.timeoutMs, 50 * 60 * 1000);
  assert.ok(LONG_VIDEO_SECONDS === 90 * 60);
});

test('a very long video also drops captures', () => {
  const very = budgetForDurationSeconds(3 * 3600);
  assert.equal(very.reason, 'very-long-video');
  assert.equal(very.maxFrames, 6);
  assert.equal(very.maxCaptures, 1);
  assert.equal(very.timeoutMs, 55 * 60 * 1000);
  assert.ok(VERY_LONG_VIDEO_SECONDS === 150 * 60);
});

test('a normal video and an unknown duration keep the production default', () => {
  assert.equal(budgetForDurationSeconds(40 * 60).reason, 'short-or-normal');
  assert.equal(budgetForDurationSeconds(40 * 60).maxFrames, null);
  assert.equal(budgetForDurationSeconds(null).reason, 'unknown-duration');
  assert.equal(budgetForDurationSeconds(0).reason, 'unknown-duration');
});

test('an explicit CLI budget always wins over the duration rule', () => {
  const forced = budgetForDurationSeconds(3 * 3600, { maxFrames: 12, maxCaptures: 2, timeoutMs: 90 * 60 * 1000 });
  assert.equal(forced.reason, 'cli-override');
  assert.equal(forced.maxFrames, 12);
  assert.equal(forced.maxCaptures, 2);
  assert.equal(forced.timeoutMs, 90 * 60 * 1000);
});


'use strict';

// Which files failed, from node's TAP output.
//
// This is the parser behind the runner's whole contention design: a file
// that failed only under contention is re-run on its own, and the run's
// verdict is the re-run's. It found nothing to re-run for months because
// it looked for a line node never writes. These tests pin what node
// actually emits, so the next change to the reporter is caught here and
// not by a run that exits 1 with "no file needed a re-run".

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFailedFiles } = require('../tools/tapFailedFiles');

// The real shape, captured 2026-12-16 from
// `node --test --test-reporter=tap pass.test.js fail.test.js`.
const TAP = `TAP version 13
# Subtest: failing test
not ok 1 - failing test
  ---
  duration_ms: 5.2455
  type: 'test'
  location: 'C:\\\\repo\\\\test\\\\fail.test.js:1:68'
  failureType: 'testCodeFailure'
  error: |-
    Expected values to be strictly equal:
    1 !== 2
  code: 'ERR_ASSERTION'
# Subtest: passing test
ok 2 - passing test
`;

test('the reporter writes a TEST name, so the location line is what names the file', () => {
  // The line is `not ok 1 - failing test`, NOT `not ok 1 - fail.test.js`.
  // A parser that takes the name off the `not ok` line matches nothing.
  assert.match(TAP, /^not ok 1 - failing test$/m);
  assert.ok(!/^not ok 1 - .*\.test\.js/m.test(TAP), 'the file name is not on the result line');
  assert.deepEqual(parseFailedFiles(TAP), ['fail.test.js']);
});

test('a passing run reports no failed files', () => {
  const pass = `TAP version 13
# Subtest: a passing test
ok 1 - a passing test
  ---
  duration_ms: 1.1
  type: 'test'
  location: 'C:\\\\repo\\\\test\\\\pass.test.js:1:1'
`;
  assert.deepEqual(parseFailedFiles(pass), []);
});

test('the same file is reported once, and a POSIX path works too', () => {
  const tap = `TAP version 13
not ok 1 - some test
  ---
  location: '/home/me/repo/test/one.test.js:3:1'
not ok 2 - another test
  ---
  location: '/home/me/repo/test/one.test.js:9:1'
not ok 3 - a second file
  ---
  location: '/home/me/repo/test/two.test.js:4:1'
`;
  assert.deepEqual(parseFailedFiles(tap), ['one.test.js', 'two.test.js']);
});

test('a failed block with no location reports nothing, rather than a wrong file', () => {
  // Guessing a name here is what would have made the re-run target the
  // wrong file. No location is not a known file.
  const tap = `TAP version 13
not ok 1 - a failure outside any file
  ---
  duration_ms: 2
`;
  assert.deepEqual(parseFailedFiles(tap), []);
});

test('the block ends at the next result, so a later location is not stolen', () => {
  const tap = `TAP version 13
not ok 1 - a failure
  ---
  duration_ms: 2
ok 2 - the next test, in another file
  ---
  location: '/repo/test/other.test.js:5:1'
`;
  assert.deepEqual(parseFailedFiles(tap), []);
});

test('the reported name is a file, not a test', () => {
  const tap = `TAP version 13
not ok 1 - the aggregator reproduces the committed artifact exactly
  ---
  duration_ms: 6725.7758
  type: 'test'
  location: 'C:\\\\repo\\\\test\\\\analysisArtifactPortability.test.js:288:11'
  failureType: 'testCodeFailure'
`;
  assert.deepEqual(parseFailedFiles(tap), ['analysisArtifactPortability.test.js']);
});

test('a NESTED failure is reported too -- and this is the real shape', () => {
  // In a multi-file run a file's tests sit under the file's own subtest,
  // so the `not ok` is INDENTED. This is the shape the real sweep
  // produced on 2026-12-16, and it is the one that was missed: the
  // parser required the line to start at column 0, found nothing, and
  // the run printed "no file needed a re-run" while a file had failed.
  const tap = `TAP version 13
# Subtest: the committed analysis is reproducible from a fresh clone
    # Subtest: the clone holds the tracked files and nothing else
    ok 1 - the clone holds the tracked files and nothing else
      ---
      duration_ms: 83126.5691
      type: 'test'
      ...
    # Subtest: the aggregator reproduces the committed artifact exactly
    not ok 2 - the aggregator reproduces the committed artifact exactly
      ---
      duration_ms: 6725.7758
      type: 'test'
      location: 'C:\\\\repo\\\\test\\\\analysisArtifactPortability.test.js:288:11'
      failureType: 'testCodeFailure'
`;
  assert.match(tap, /^ {4}not ok 2 - /m, 'the failure line is indented');
  assert.deepEqual(parseFailedFiles(tap), ['analysisArtifactPortability.test.js']);
});

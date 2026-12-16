'use strict';

/**
 * The test files that failed, from node's TAP output.
 *
 * WHY THIS IS ITS OWN MODULE
 *
 * The runner's whole contention design is "whatever failed in the
 * parallel batch is re-run one file at a time, and the run's verdict is
 * the re-run's". That design silently did nothing for months, because
 * the parser looked for a line node never writes -- see
 * `parseFailedFiles` below.
 *
 * MEASURED, NOT ASSUMED
 *
 *   $ node --test --test-reporter=tap pass.test.js fail.test.js
 *   TAP version 13
 *   # Subtest: failing test
 *   not ok 1 - failing test
 *     ---
 *     duration_ms: 5.2455
 *     type: 'test'
 *     location: 'C:\...\fail.test.js:1:68'
 *
 * The `not ok` line carries a TEST name, never a file name, whatever
 * the node version. The file is in the `location:` field of the block.
 */

/**
 * The test files that failed, from the TAP output.
 *
 * @param {string} output - the runner's stdout
 * @returns {string[]} the file names, without duplicates
 */
function parseFailedFiles(output) {
  const names = [];
  const lines = String(output || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    // INDENTED. A file whose tests failed emits its `not ok` NESTED
    // under the file's own subtest, so the line is `    not ok 2 - ...`
    // and not at column 0. Matching only column 0 found nothing at all.
    if (!/^\s*not ok \d+ - /.test(lines[i])) continue;
    // The block's own fields follow, indented, until the next result.
    for (let j = i + 1; j < Math.min(lines.length, i + 40); j += 1) {
      const line = lines[j];
      if (/^\s*(not )?ok \d+ - /.test(line) || /^# Subtest:/.test(line)) break;
      const loc = /^\s*location:\s*'(.+)'/.exec(line);
      if (!loc) continue;
      const name = loc[1].replace(/\\/g, '/').split('/').pop().split(':')[0];
      if (name && name.endsWith('.test.js') && !names.includes(name)) names.push(name);
      break;
    }
  }
  return names;
}

module.exports = { parseFailedFiles };

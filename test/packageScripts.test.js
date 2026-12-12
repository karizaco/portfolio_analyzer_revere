'use strict';

// Every file an npm script runs must be tracked by git. A script that runs an
// untracked file works on the computer that wrote it and fails everywhere else:
// on the second computer, on a fresh clone, in CI. That is how three
// `ccswitch:*` scripts sat in package.json pointing at a tool that was never
// committed (removed 2026-12-12).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const FILE = /(?:^|[\s"'=])((?:tools|src|test|scripts|config|data)\/[^\s"'&|;<>]+?\.(?:js|cjs|mjs|py|ps1|cmd|bat|sh))(?=$|[\s"'&|;<>])/g;

/**
 * The repository files a script command runs. Globs are not files.
 *
 * @param {string} command
 * @returns {string[]}
 */
function filesRunBy(command) {
  return [...String(command).matchAll(FILE)].map((m) => m[1]).filter((f) => !/[*?{}]/.test(f));
}

test('the file finder reads the command forms package.json uses', () => {
  assert.deepEqual(filesRunBy('node tools/a.js --x && py -3 tools/b.py'), ['tools/a.js', 'tools/b.py']);
  assert.deepEqual(filesRunBy('node --test --test-concurrency=2 test/a.test.js test/b.test.js'),
    ['test/a.test.js', 'test/b.test.js']);
  assert.deepEqual(filesRunBy('powershell -File tools/x.ps1'), ['tools/x.ps1']);
  assert.deepEqual(filesRunBy('node --test test/*.test.js'), []);
});

test('every file an npm script runs is tracked', (t) => {
  let tracked;
  try {
    tracked = new Set(execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\n').filter(Boolean));
  } catch {
    t.skip('not a git checkout');
    return;
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
  const missing = [];
  for (const [name, command] of Object.entries(pkg.scripts || {})) {
    for (const file of filesRunBy(command)) {
      if (!tracked.has(file)) missing.push(`${name}: ${file}`);
    }
  }
  assert.deepEqual(missing, [], `npm scripts that run a file git does not track:\n  ${missing.join('\n  ')}`);
});

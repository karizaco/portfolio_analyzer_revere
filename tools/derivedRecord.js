'use strict';

/**
 * Launch tools/derived_record.py with this platform's Python, for the npm
 * scripts (`npm run derived:status | derived:export | derived:rebuild |
 * derived:verify`). `py -3` on Windows, `python3` elsewhere, $PYTHON wins.
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TOOL = path.join(__dirname, 'derived_record.py');

function launcher() {
  if (process.env.PYTHON) return { command: process.env.PYTHON, prefix: [] };
  if (process.platform === 'win32') return { command: 'py', prefix: ['-3'] };
  return { command: 'python3', prefix: [] };
}

const { command, prefix } = launcher();
const result = spawnSync(command, [...prefix, TOOL, ...process.argv.slice(2)], {
  cwd: path.resolve(__dirname, '..'), stdio: 'inherit',
});
if (result.error) {
  console.error(`derivedRecord: could not start ${command}: ${result.error.message}`);
  process.exitCode = 1;
} else {
  process.exitCode = result.status;
}

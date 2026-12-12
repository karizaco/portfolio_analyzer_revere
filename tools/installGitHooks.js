'use strict';

/**
 * Point git at the tracked hooks in tools/githooks.
 *
 * The hooks (the catalog size budget, the credential guard) were in the
 * repository for days and ran nowhere, because a clone does not carry
 * core.hooksPath: it is local config. This sets it. `npm install` runs it
 * through "prepare", so a fresh clone and the second computer get it too.
 *
 * Setting core.hooksPath turns OFF the untracked hooks in .git/hooks. The
 * tracked pre-commit carries the .env guard that used to live there.
 *
 *   node tools/installGitHooks.js           set it (idempotent)
 *   node tools/installGitHooks.js --check   exit 1 when it is not set
 */

const path = require('node:path');
const { execFileSync } = require('node:child_process');

const HOOKS_PATH = 'tools/githooks';

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

function currentHooksPath(cwd) {
  try {
    return git(['config', '--get', 'core.hooksPath'], cwd);
  } catch {
    return '';
  }
}

function main() {
  const cwd = path.resolve(__dirname, '..');
  let inside = false;
  try {
    inside = git(['rev-parse', '--is-inside-work-tree'], cwd) === 'true';
  } catch {
    inside = false;
  }
  if (!inside) {
    console.log('installGitHooks: not a git work tree, nothing to do');
    return;
  }
  const before = currentHooksPath(cwd);
  if (process.argv.includes('--check')) {
    if (before === HOOKS_PATH) {
      console.log(`core.hooksPath = ${before}`);
      return;
    }
    console.error(`core.hooksPath is ${before ? `"${before}"` : 'not set'}; run: npm run hooks:install`);
    process.exitCode = 1;
    return;
  }
  if (before === HOOKS_PATH) {
    console.log(`core.hooksPath already ${HOOKS_PATH}`);
    return;
  }
  git(['config', 'core.hooksPath', HOOKS_PATH], cwd);
  console.log(`core.hooksPath: ${before || '(not set)'} -> ${HOOKS_PATH}`);
}

module.exports = { HOOKS_PATH };

if (require.main === module) main();

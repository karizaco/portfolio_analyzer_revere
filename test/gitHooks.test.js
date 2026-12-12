'use strict';

// The tracked git hooks, exercised the way git runs them.
//
// tools/githooks/ sat in the repository for days and ran nowhere, because a
// clone does not carry core.hooksPath. These tests drive real commits through
// the hooks in scratch repositories, so the hook's exit code -- which IS its
// behaviour -- is what is asserted.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { checkRepo, checkPushedRefs, CATALOG_BUDGET_BYTES } = require('../tools/checkCatalogSize');
const { HOOKS_PATH } = require('../tools/installGitHooks');

const ROOT = path.resolve(__dirname, '..');
const HOOKS_DIR = path.join(ROOT, HOOKS_PATH).replace(/\\/g, '/');
const VP = path.join('data', 'video_pipeline');
const ID = ['-c', 'user.name=hook-test', '-c', 'user.email=hook-test@example.invalid', '-c', 'commit.gpgsign=false'];

function git(cwd, args, opts = {}) {
  return execFileSync('git', [...ID, ...args], { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

/** A scratch repo that passes checkRepo: both catalogs, small, and the .gitignore rule. */
function scratchRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-hooks-'));
  git(root, ['init', '-q', '-b', 'main']);
  fs.mkdirSync(path.join(root, VP), { recursive: true });
  fs.writeFileSync(path.join(root, VP, 'state.sqlite'), Buffer.alloc(16));
  fs.writeFileSync(path.join(root, VP, 'derived.sqlite'), Buffer.alloc(16));
  fs.writeFileSync(path.join(root, '.gitignore'), '!data/video_pipeline/derived.sqlite\n');
  git(root, ['add', '.']);
  return root;
}

function commitThroughHooks(root, message) {
  return spawnSync('git', [...ID, '-c', `core.hooksPath=${HOOKS_DIR}`, 'commit', '-q', '-m', message], {
    cwd: root, encoding: 'utf8',
  });
}

test('the hooks git is pointed at are the tracked ones, and they are executable', () => {
  for (const name of ['pre-commit', 'pre-push']) {
    const entry = execFileSync('git', ['ls-files', '-s', '--', `${HOOKS_PATH}/${name}`], {
      cwd: ROOT, encoding: 'utf8',
    }).trim();
    assert.ok(entry, `${HOOKS_PATH}/${name} is not tracked`);
    assert.ok(entry.startsWith('100755'), `${HOOKS_PATH}/${name} is not executable in git: ${entry}`);
  }
});

test('a commit inside the budget goes through the pre-commit hook', () => {
  const root = scratchRepo();
  const result = commitThroughHooks(root, 'small catalogs');
  assert.equal(result.status, 0, result.stderr);
});

test('the pre-commit hook refuses a staged .env and the Seeking Alpha cookies', () => {
  for (const secret of ['.env', 'data/seekingalpha/saCookies.txt', 'data/seekingalpha/saCookies.netscape.txt']) {
    const root = scratchRepo();
    fs.mkdirSync(path.dirname(path.join(root, secret)), { recursive: true });
    fs.writeFileSync(path.join(root, secret), 'TOKEN=not-a-real-one\n');
    git(root, ['add', '-f', secret]);
    const result = commitThroughHooks(root, `with ${secret}`);
    assert.equal(result.status, 1, `${secret} was committed`);
    assert.match(result.stderr, /refusing to commit a credential file/);
    assert.match(result.stderr, new RegExp(secret.replace(/\./g, '\\.')));
  }
});

test('the STAGED catalog is measured, not only the working file', () => {
  // A catalog a crawl is writing is committed from a snapshot with
  // `git update-index --cacheinfo`, so the staged blob and the working file
  // differ. The staged one is what the commit records.
  const root = scratchRepo();
  const state = path.join(root, VP, 'state.sqlite');
  fs.truncateSync(state, CATALOG_BUDGET_BYTES + 1);
  git(root, ['add', '--', `${VP}/state.sqlite`.replace(/\\/g, '/')]);
  fs.truncateSync(state, 16);

  const problems = checkRepo(root);
  assert.ok(problems.some((line) => line.includes('state.sqlite') && line.includes('as STAGED')), problems.join('\n'));

  const result = commitThroughHooks(root, 'oversized staged catalog');
  assert.equal(result.status, 1, 'an over-budget staged catalog was committed');
  assert.match(result.stderr, /as STAGED/);
});

test('the pre-push check measures the pushed commits', () => {
  const root = scratchRepo();
  git(root, ['commit', '-q', '-m', 'small']);
  const small = git(root, ['rev-parse', 'HEAD']).trim();

  fs.truncateSync(path.join(root, VP, 'derived.sqlite'), CATALOG_BUDGET_BYTES + 1);
  git(root, ['add', '--', `${VP}/derived.sqlite`.replace(/\\/g, '/')]);
  git(root, ['commit', '-q', '--no-verify', '-m', 'big']);
  const big = git(root, ['rev-parse', 'HEAD']).trim();
  // The working file is small again: the pushed commit is what must be refused.
  fs.truncateSync(path.join(root, VP, 'derived.sqlite'), 16);

  const zero = '0'.repeat(40);
  assert.deepEqual(checkPushedRefs(root, `refs/heads/main ${small} refs/heads/main ${zero}\n`), []);
  const problems = checkPushedRefs(root, `refs/heads/main ${big} refs/heads/main ${small}\n`);
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.match(problems[0], /derived\.sqlite is 60\.0 MB in the pushed commit/);
  // A branch deletion pushes no commit.
  assert.deepEqual(checkPushedRefs(root, `(delete) ${zero} refs/heads/old ${big}\n`), []);
});

'use strict';

// tools/worktree.js against throwaway repositories. The two git facts it rests
// on were measured on 2026-12-12 and are pinned here:
//   - a pull refuses to create a file that exists untracked, even an identical one;
//   - `git worktree remove` follows a junction inside the worktree and deletes
//     what it points at.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { containerFor, create, preparePull, remove } = require('../tools/worktree');

const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x.invalid', '-c', 'core.hooksPath=', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function repo() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-helper-'));
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(root, 'tracked.txt'), 'one\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'first');
  return { base, root };
}

test('prepare-pull removes only the untracked copies identical to what the pull brings', () => {
  const { root } = repo();
  git(root, 'checkout', '-q', '-b', 'incoming');
  fs.mkdirSync(path.join(root, 'data'));
  fs.writeFileSync(path.join(root, 'data', 'same.json'), '{"a":1}\n');
  fs.writeFileSync(path.join(root, 'data', 'other.json'), '{"b":1}\n');
  fs.writeFileSync(path.join(root, 'tracked.txt'), 'two\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'incoming data');
  git(root, 'checkout', '-q', 'main');
  // This checkout has the same data untracked, one file differently, and a local edit.
  fs.mkdirSync(path.join(root, 'data'));
  fs.writeFileSync(path.join(root, 'data', 'same.json'), '{"a":1}\n');
  fs.writeFileSync(path.join(root, 'data', 'other.json'), '{"b":2}\n');
  fs.writeFileSync(path.join(root, 'tracked.txt'), 'local edit\n');

  // The measured fact: git refuses, even for the identical file.
  const refused = spawnSync('git', ['merge', '--ff-only', 'incoming'], { cwd: root, encoding: 'utf8' });
  assert.notEqual(refused.status, 0);

  const report = preparePull(root, { ref: 'incoming', fetch: false });
  assert.deepEqual(report.identical, ['data/same.json']);
  assert.deepEqual(report.different, ['data/other.json']);
  assert.deepEqual(report.overlapping, ['tracked.txt']);
  assert.ok(fs.existsSync(path.join(root, 'data', 'same.json')), 'a report must not delete anything');

  preparePull(root, { ref: 'incoming', fetch: false, apply: true });
  assert.equal(fs.existsSync(path.join(root, 'data', 'same.json')), false, 'the identical copy goes');
  assert.ok(fs.existsSync(path.join(root, 'data', 'other.json')), 'a different file is never removed');

  // Once a person has resolved the rest, the pull goes through and restores the file.
  fs.unlinkSync(path.join(root, 'data', 'other.json'));
  git(root, 'checkout', '--', 'tracked.txt');
  git(root, 'merge', '-q', '--ff-only', 'incoming');
  // (git may check it out with CRLF where core.autocrlf is set: same content.)
  assert.equal(fs.readFileSync(path.join(root, 'data', 'same.json'), 'utf8').replace(/\r\n/g, '\n'), '{"a":1}\n');
});

test('create shares node_modules from outside the worktree, and remove never deletes through a link', () => {
  const { base, root } = repo();
  fs.mkdirSync(path.join(root, 'node_modules', 'fake-mod'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules', 'fake-mod', 'index.js'), 'module.exports = 42;\n');
  fs.writeFileSync(path.join(root, 'node_modules', 'SENTINEL'), 'keep\n');

  const made = create(root, 'feature/x', { base: 'main', fetch: false });
  assert.equal(made.path, path.join(containerFor(root), 'feature-x'));
  assert.equal(made.modules, 'linked');
  assert.ok(fs.lstatSync(path.join(containerFor(root), 'node_modules')).isSymbolicLink());
  assert.equal(fs.existsSync(path.join(made.path, 'node_modules')), false, 'no link inside the worktree');
  // Node finds the shared modules by walking up from the worktree.
  const resolved = execFileSync(process.execPath, ['-e', "process.stdout.write(String(require('fake-mod')))"],
    { cwd: made.path, encoding: 'utf8' });
  assert.equal(resolved, '42');

  // Someone puts a link INSIDE the worktree anyway: remove must not delete through it.
  const outside = path.join(base, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'SENTINEL'), 'keep\n');
  fs.symlinkSync(outside, path.join(made.path, 'linked-dir'), LINK_TYPE);

  const gone = remove(root, 'feature/x', { deleteBranch: true });
  assert.deepEqual(gone.unlinked, ['linked-dir']);
  assert.equal(fs.existsSync(made.path), false);
  assert.ok(fs.existsSync(path.join(outside, 'SENTINEL')), 'the link target must survive');
  assert.ok(fs.existsSync(path.join(root, 'node_modules', 'SENTINEL')), 'the main node_modules must survive');
  assert.match(gone.branch, /^deleted feature\/x/);
});

test('remove refuses the main checkout', () => {
  const { root } = repo();
  assert.throws(() => remove(root, root), /main checkout/);
});

test('remove finishes the job when a process holds the emptied folder open', () => {
  const { root } = repo();
  const made = create(root, 'feature/held', { base: 'main', fetch: false });
  // A process whose current directory is the worktree, as a shell or an agent
  // session's would be. On Windows it keeps git from deleting the folder.
  const holder = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'],
    { cwd: made.path, stdio: 'ignore' });
  try {
    const gone = remove(root, 'feature/held', { deleteBranch: true });
    assert.match(gone.branch, /^deleted feature\/held/, 'the branch is still deleted');
    assert.equal(execFileSync('git', ['worktree', 'list'], { cwd: root, encoding: 'utf8' }).includes('feature-held'), false);
    if (fs.existsSync(made.path)) {
      assert.match(gone.note, /rmdir/, 'a folder left behind is reported, with the command that removes it');
    }
  } finally {
    holder.kill();
  }
});

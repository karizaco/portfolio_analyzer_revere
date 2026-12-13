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

// ---- pull: bring a checkout with uncommitted work up to date, never stashing it

const { pull } = require('../tools/worktree');

/**
 * A repository whose `incoming` branch changes line 1 of notes.md and adds
 * data/new.json, while main has uncommitted work of its own. core.autocrlf is
 * on, so the clean/smudge path the shared checkout uses is the one tested.
 */
function pullRepo({ incomingEdits = {}, localEdits = {}, untracked = {}, appendBoth = '' } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'worktree-pull-'));
  const root = path.join(base, 'repo');
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'core.autocrlf', 'true');
  fs.writeFileSync(path.join(root, 'notes.md'), 'one\ntwo\nthree\nfour\nfive\n');
  fs.writeFileSync(path.join(root, 'data', 'db.sqlite'), Buffer.from([0, 1, 2, 3, 255]));
  fs.writeFileSync(path.join(root, 'keep.txt'), 'keep\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'checkout', '-q', '-b', 'incoming');
  fs.writeFileSync(path.join(root, 'notes.md'), `ONE\ntwo\nthree\nfour\nfive\n${appendBoth}`);
  fs.writeFileSync(path.join(root, 'data', 'new.json'), '{"a":1}\n');
  for (const [file, data] of Object.entries(incomingEdits)) fs.writeFileSync(path.join(root, file), data);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'incoming');
  git(root, 'checkout', '-q', 'main');
  for (const [file, data] of Object.entries(localEdits)) fs.writeFileSync(path.join(root, file), data);
  for (const [file, data] of Object.entries(untracked)) fs.writeFileSync(path.join(root, file), data);
  return { base, root };
}

const head = (root) => git(root, 'rev-parse', 'HEAD').trim();
const lfText = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

test('pull merges an uncommitted change into the pulled file, and touches nothing else', () => {
  const { base, root } = pullRepo({
    localEdits: { 'notes.md': 'one\ntwo\nthree\nfour\nFIVE\n', 'data/db.sqlite': Buffer.from([0, 1, 2, 3, 254]) },
    untracked: { 'data/new.json': '{"a":1}\n' },
  });
  const plan = pull(root, { ref: 'incoming', fetch: false, backupRoot: base });
  assert.deepEqual(plan.refused, []);
  assert.deepEqual(plan.blockers, ['data/new.json']);
  assert.deepEqual(plan.merged.map((m) => m.file), ['notes.md']);
  assert.equal(head(root), git(root, 'rev-parse', 'incoming').trim());
  assert.equal(lfText(path.join(root, 'notes.md')), 'ONE\ntwo\nthree\nfour\nFIVE\n', 'both changes are in');
  assert.equal(git(root, 'diff', '--numstat', '--', 'notes.md').trim(), '1\t1\tnotes.md', 'only YOUR line differs from HEAD');
  assert.deepEqual([...fs.readFileSync(path.join(root, 'data', 'db.sqlite'))], [0, 1, 2, 3, 254], 'the database is untouched');
  assert.equal(lfText(path.join(root, 'data', 'new.json')), '{"a":1}\n');
  assert.equal(lfText(path.join(plan.backup, 'notes.md')), 'one\ntwo\nthree\nfour\nFIVE\n', 'your version is backed up');
});

test('pull: the same change on both sides becomes the pulled version, with nothing left over', () => {
  // The TradingView case: the block was uncommitted here and committed elsewhere.
  const block = '\n## Added on both sides\n\n- the same text\n';
  const { base, root } = pullRepo({
    appendBoth: block,
    localEdits: { 'notes.md': `one\ntwo\nthree\nfour\nfive\n${block}` },
  });
  const plan = pull(root, { ref: 'incoming', fetch: false, backupRoot: base });
  assert.deepEqual(plan.refused, []);
  assert.equal(spawnSync('git', ['diff', '--quiet', '--', 'notes.md'], { cwd: root }).status, 0, 'notes.md equals HEAD');
});

test('pull refuses a conflict, a different untracked copy, and local commits, and changes nothing', () => {
  const conflicting = pullRepo({
    localEdits: { 'notes.md': 'uno\ntwo\nthree\nfour\nfive\n' },
    untracked: { 'data/new.json': '{"a":1}\n' },
  });
  const before = head(conflicting.root);
  let plan = pull(conflicting.root, { ref: 'incoming', fetch: false });
  assert.match(plan.refused.join('\n'), /notes\.md: your change and the pull's overlap/);
  assert.equal(head(conflicting.root), before);
  assert.equal(lfText(path.join(conflicting.root, 'notes.md')), 'uno\ntwo\nthree\nfour\nfive\n');
  assert.ok(fs.existsSync(path.join(conflicting.root, 'data', 'new.json')), 'nothing was removed');

  const differing = pullRepo({ untracked: { 'data/new.json': '{"a":2}\n' } });
  plan = pull(differing.root, { ref: 'incoming', fetch: false });
  assert.match(plan.refused.join('\n'), /data\/new\.json: a copy here, untracked or ignored, differs/);
  assert.equal(lfText(path.join(differing.root, 'data', 'new.json')), '{"a":2}\n');

  const committed = pullRepo();
  fs.writeFileSync(path.join(committed.root, 'keep.txt'), 'local commit\n');
  git(committed.root, 'commit', '-q', '-am', 'local');
  plan = pull(committed.root, { ref: 'incoming', fetch: false });
  assert.match(plan.refused.join('\n'), /HEAD has 1 commit\(s\) that incoming lacks/);
});

test('pull refuses to change a database unless allowDb, and a dry run changes nothing', () => {
  const { root } = pullRepo({ incomingEdits: { 'data/db.sqlite': Buffer.from([9, 9, 9]) } });
  const before = head(root);
  let plan = pull(root, { ref: 'incoming', fetch: false });
  assert.match(plan.refused.join('\n'), /the pull changes data\/db\.sqlite/);
  assert.equal(head(root), before);

  plan = pull(root, { ref: 'incoming', fetch: false, allowDb: true, dryRun: true });
  assert.deepEqual(plan.refused, []);
  assert.equal(head(root), before, 'a dry run does not move HEAD');

  plan = pull(root, { ref: 'incoming', fetch: false, allowDb: true });
  assert.deepEqual(plan.refused, []);
  assert.equal(head(root), git(root, 'rev-parse', 'incoming').trim());
});

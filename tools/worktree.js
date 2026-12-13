'use strict';

/**
 * Work in parallel with another session: a branch in its own checkout.
 *
 * Several agent sessions share this repository, and one of them works in the
 * main checkout. A second session that edits files there changes them under
 * the first one's feet. This tool gives a session its own checkout (a git
 * worktree) on its own branch, with the dependencies the tests need, and
 * removes it again safely. See docs/runbooks/parallel-sessions.md.
 *
 *   node tools/worktree.js create <branch> [--base origin/main] [--no-fetch]
 *   node tools/worktree.js list
 *   node tools/worktree.js remove <branch|path> [--delete-branch] [--force]
 *   node tools/worktree.js prepare-pull [--ref origin/main] [--apply] [--no-fetch]
 *
 * WHERE. A worktree goes to <parent of the main checkout>/<its name>.worktrees/
 * <branch, with / turned into ->. ONE link, <...>.worktrees/node_modules ->
 * the main checkout's node_modules, sits in that shared parent folder, OUTSIDE
 * every worktree, and Node finds it by walking up the directory tree. It must
 * never sit INSIDE a worktree: `git worktree remove` follows a junction and
 * deletes what it points at (measured 2026-12-12 with git for Windows: the
 * target's files were gone). `remove` unlinks any link at the top of a
 * worktree before git sees it.
 *
 * PREPARE-PULL. git refuses a pull that would create a file which exists as an
 * untracked file, even when the two are byte-identical (measured 2026-12-12).
 * That happens whenever data that sits untracked in one checkout is committed
 * from another. prepare-pull lists those files and compares each with what the
 * pull brings (`git hash-object` against the incoming blob, so line endings are
 * filtered the way git filters them). With --apply it deletes ONLY the
 * identical ones, which the pull puts back. It also lists the tracked files you
 * changed that the pull changes too: commit those first, or `git pull --autostash`.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

function git(cwd, args, options = {}) {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, ...options,
  });
}

function nulList(text) {
  return String(text || '').split('\0').filter(Boolean);
}

function samePath(a, b) {
  const x = path.resolve(String(a));
  const y = path.resolve(String(b));
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The main checkout's root, from any checkout of the repository. */
function mainCheckout(cwd) {
  const common = git(cwd, ['rev-parse', '--git-common-dir']).trim();
  return path.dirname(path.resolve(cwd, common));
}

function containerFor(main) {
  return path.join(path.dirname(main), `${path.basename(main)}.worktrees`);
}

function slugFor(branch) {
  return String(branch).replace(/[\\/]+/g, '-').replace(/[^A-Za-z0-9._-]/g, '_');
}

/** `git worktree list --porcelain`, parsed. */
function worktrees(main) {
  const out = [];
  let current = null;
  for (const line of git(main, ['worktree', 'list', '--porcelain']).split('\n')) {
    if (line.startsWith('worktree ')) {
      current = { path: path.resolve(line.slice(9)) };
      out.push(current);
    } else if (current && line.startsWith('branch ')) {
      current.branch = line.slice(7).replace(/^refs\/heads\//, '');
    }
  }
  return out;
}

/** The one shared link, in the parent folder of all worktrees. */
function ensureSharedModules(main, container) {
  const source = path.join(main, 'node_modules');
  const link = path.join(container, 'node_modules');
  if (!fs.existsSync(source)) return 'not linked: the main checkout has no node_modules';
  let stat = null;
  try {
    stat = fs.lstatSync(link);
  } catch {
    stat = null;
  }
  if (stat) {
    if (!stat.isSymbolicLink()) return `not linked: ${link} exists and is not a link`;
    return samePath(fs.readlinkSync(link), source) ? 'linked' : `not linked: ${link} points elsewhere`;
  }
  fs.symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir');
  return 'linked';
}

function hasOrigin(cwd) {
  return spawnSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8' }).status === 0;
}

/**
 * @param {string} cwd any checkout of the repository
 * @param {string} branch
 * @param {{base?: string, fetch?: boolean}} [options]
 */
function create(cwd, branch, { base = 'origin/main', fetch = true } = {}) {
  if (!branch || branch.startsWith('-')) throw new Error('create needs a branch name');
  git(cwd, ['check-ref-format', '--branch', branch]);
  const main = mainCheckout(cwd);
  const container = containerFor(main);
  const target = path.join(container, slugFor(branch));
  if (fs.existsSync(target)) throw new Error(`${target} already exists`);
  if (fetch && hasOrigin(main)) git(main, ['fetch', '-q', 'origin']);
  fs.mkdirSync(container, { recursive: true });
  const modules = ensureSharedModules(main, container);
  const exists = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: main }).status === 0;
  const args = exists ? ['worktree', 'add', target, branch] : ['worktree', 'add', '-b', branch, target, base];
  const result = spawnSync('git', args, { cwd: main, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || '').trim()}`);
  return { path: target, branch, base: exists ? '(existing branch)' : base, modules };
}

/**
 * @param {string} cwd any checkout of the repository, NOT the one being removed
 * @param {string} which a branch name or a worktree path
 * @param {{deleteBranch?: boolean, force?: boolean}} [options]
 */
function remove(cwd, which, { deleteBranch = false, force = false } = {}) {
  const main = mainCheckout(cwd);
  const all = worktrees(main);
  const wt = all.find((w) => samePath(w.path, which)) || all.find((w) => w.branch === which);
  if (!wt) throw new Error(`no worktree for ${which}`);
  if (samePath(wt.path, main)) throw new Error('that is the main checkout; it is never removed');
  if (isInside(process.cwd(), wt.path)) throw new Error('run remove from outside that worktree (cd to the main checkout first)');
  // git worktree remove FOLLOWS a link and deletes its target: unlink first.
  const unlinked = [];
  if (fs.existsSync(wt.path)) {
    for (const entry of fs.readdirSync(wt.path)) {
      const full = path.join(wt.path, entry);
      if (fs.lstatSync(full).isSymbolicLink()) {
        fs.unlinkSync(full);
        unlinked.push(entry);
      }
    }
  }
  const args = ['worktree', 'remove', ...(force ? ['--force'] : []), wt.path];
  const result = spawnSync('git', args, { cwd: main, encoding: 'utf8' });
  let note = '';
  if (result.status !== 0) {
    // On Windows git can empty the folder and drop the registration and still
    // fail on the folder itself, because some process -- often the shell or the
    // agent session that worked there -- has it as its current directory.
    // That worktree is gone as far as git is concerned, so carry on.
    if (worktrees(main).some((w) => samePath(w.path, wt.path))) {
      throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || '').trim()}`);
    }
    note = 'git dropped the worktree but could not delete its folder (a process has it open)';
  }
  try {
    // Removes the folder only if it is empty: git for Windows can leave it behind.
    fs.rmdirSync(wt.path);
  } catch {
    // already gone, or still in use
  }
  if (fs.existsSync(wt.path)) {
    note = `${note || 'the folder is still there'}; remove it once nothing uses it: rmdir "${wt.path}"`;
  }
  let branch = null;
  if (deleteBranch && wt.branch) {
    const d = spawnSync('git', ['branch', '-d', wt.branch], { cwd: main, encoding: 'utf8' });
    branch = d.status === 0 ? `deleted ${wt.branch}` : `kept ${wt.branch}: ${(d.stderr || '').trim().split('\n')[0]}`;
  }
  return { path: wt.path, unlinked, branch, note };
}

function inChunks(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...fn(items.slice(i, i + size)));
  return out;
}

/**
 * @param {string} cwd the checkout that is about to pull
 * @param {{ref?: string, apply?: boolean, fetch?: boolean}} [options]
 */
function preparePull(cwd, { ref = 'origin/main', apply = false, fetch = true } = {}) {
  const top = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  if (fetch && ref.startsWith('origin/') && hasOrigin(top)) git(top, ['fetch', '-q', 'origin']);
  git(top, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  const added = new Set(nulList(git(top, ['diff', '--no-renames', '--name-only', '--diff-filter=A', '-z', 'HEAD', ref])));
  const blocked = nulList(git(top, ['ls-files', '--others', '--exclude-standard', '-z'])).filter((f) => added.has(f));

  const incoming = new Map(inChunks(blocked, 200, (chunk) => nulList(git(top, ['ls-tree', '-z', ref, '--', ...chunk]))
    .map((entry) => {
      const tab = entry.indexOf('\t');
      return [entry.slice(tab + 1), entry.slice(0, tab).split(' ')[2]];
    })));
  const local = blocked.length
    ? git(top, ['hash-object', '--stdin-paths'], { input: `${blocked.join('\n')}\n` }).trim().split('\n')
    : [];
  const identical = [];
  const different = [];
  blocked.forEach((file, i) => (local[i] === incoming.get(file) ? identical : different).push(file));

  const changed = new Set(nulList(git(top, ['diff', '--no-renames', '--name-only', '-z', 'HEAD', ref])));
  const overlapping = nulList(git(top, ['diff', '--name-only', '-z', 'HEAD'])).filter((f) => changed.has(f));

  if (apply) for (const file of identical) fs.unlinkSync(path.join(top, file));
  return { ref, identical, different, overlapping, applied: apply };
}

function report(result) {
  const lines = [`prepare-pull against ${result.ref}:`];
  const n = result.identical.length + result.different.length;
  lines.push(`  untracked files the pull would create: ${n}`);
  if (result.identical.length) {
    lines.push(`    identical to what the pull brings: ${result.identical.length}  `
      + `${result.applied ? '-> removed; the pull puts them back' : '-> run with --apply to remove them'}`);
  }
  if (result.different.length) {
    lines.push(`    DIFFERENT from what the pull brings: ${result.different.length}  -> a person decides; nothing was removed`);
    for (const file of result.different.slice(0, 20)) lines.push(`      ${file}`);
    if (result.different.length > 20) lines.push(`      ... and ${result.different.length - 20} more`);
  }
  lines.push(`  tracked files you changed that the pull also changes: ${result.overlapping.length}`);
  for (const file of result.overlapping) lines.push(`      ${file}`);
  if (result.overlapping.length) lines.push('    -> commit them first, or pull with: git pull --autostash');
  const blocked = result.different.length || result.overlapping.length || (!result.applied && result.identical.length);
  lines.push(blocked ? '  the pull is not clear yet' : '  nothing blocks the pull');
  return { text: lines.join('\n'), blocked: Boolean(blocked) };
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flag = (name) => rest.includes(name);
  const value = (name, fallback) => {
    const i = rest.indexOf(name);
    return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
  };
  const positional = rest.filter((arg, i) => !arg.startsWith('--') && !(i > 0 && ['--base', '--ref'].includes(rest[i - 1])));
  const cwd = process.cwd();
  if (command === 'create') {
    const r = create(cwd, positional[0], { base: value('--base', 'origin/main'), fetch: !flag('--no-fetch') });
    console.log(`created ${r.path}\n  branch ${r.branch} from ${r.base}\n  node_modules: ${r.modules}`);
    console.log('  derived.sqlite is built from data/derived/ the first time a tool needs it.');
    console.log('  The catalog here is the committed copy; .env is not copied (run credentialed tools in the main checkout).');
    console.log(`  next: cd "${r.path}"`);
  } else if (command === 'list') {
    const main = mainCheckout(cwd);
    for (const w of worktrees(main)) console.log(`${w.path}${w.branch ? `  [${w.branch}]` : ''}${samePath(w.path, main) ? '  (main checkout)' : ''}`);
  } else if (command === 'remove') {
    const r = remove(cwd, positional[0], { deleteBranch: flag('--delete-branch'), force: flag('--force') });
    console.log(`removed ${r.path}${r.unlinked.length ? `\n  unlinked first: ${r.unlinked.join(', ')}` : ''}`
      + `${r.branch ? `\n  ${r.branch}` : ''}${r.note ? `\n  note: ${r.note}` : ''}`);
  } else if (command === 'prepare-pull') {
    const out = report(preparePull(cwd, { ref: value('--ref', 'origin/main'), apply: flag('--apply'), fetch: !flag('--no-fetch') }));
    console.log(out.text);
    if (out.blocked) process.exitCode = 1;
  } else {
    console.error('usage: node tools/worktree.js create <branch> [--base origin/main] | list | '
      + 'remove <branch|path> [--delete-branch] [--force] | prepare-pull [--ref origin/main] [--apply]');
    process.exitCode = 2;
  }
}

module.exports = { containerFor, create, mainCheckout, preparePull, remove, report, slugFor, worktrees };

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`worktree: ${error.message}`);
    process.exitCode = 1;
  }
}

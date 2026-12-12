'use strict';

/**
 * The catalog size guard, as a command.
 *
 * test/catalogSizeGuard.test.js is the same check. It does nothing unless
 * someone runs it, which is how state.sqlite was committed at 62 MB. This
 * file is what runs every time:
 *
 *   - tools/guardDestructiveBash.js calls it on `git commit` and `git push`
 *   - tools/githooks/pre-commit calls it for every commit, Claude or not
 *   - tools/githooks/pre-push calls it with --pre-push, which measures the
 *     pushed commits rather than the working files
 *
 * The hooks run only where core.hooksPath points at tools/githooks; run
 * `npm run hooks:install` (npm install does it too, via "prepare").
 *
 * Exit 0 when the repo is inside the budget. Exit 1 and print the problems
 * otherwise. A hook that exits non-zero refuses the commit or the tool call.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MB = 1024 * 1024;
const CATALOG_BUDGET_BYTES = 60 * MB;
const GITHUB_PER_FILE_LIMIT = 100 * MB;
const CATALOG_FILES = ['data/video_pipeline/state.sqlite'];
// derived.sqlite is NOT tracked since 2026-12-12: its record is the text in
// data/derived/ (tools/derived_record.py), and the database is rebuilt from it.
const DERIVED_DB = 'data/video_pipeline/derived.sqlite';
const RECORD_DIR = 'data/derived/';
// GitHub warns at 50 MB; one record file reaching it is the signal to shard
// that table's file.
const RECORD_FILE_LIMIT = 50 * MB;

/**
 * @param {string} root
 * @returns {string[]} problems, empty when the repo is inside the budget
 */
function checkRepo(root) {
  const problems = [];

  for (const rel of CATALOG_FILES) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) {
      problems.push(`${rel} is missing`);
      continue;
    }
    const size = fs.statSync(file).size;
    if (size >= CATALOG_BUDGET_BYTES) {
      problems.push(
        `${rel} is ${(size / MB).toFixed(1)} MB, over its ${(CATALOG_BUDGET_BYTES / MB).toFixed(0)} MB budget. `
        + 'GitHub refuses a file over 100 MB. A cache belongs in its own untracked file '
        + '(see src/transcript/segmentStore.js). Source text belongs in tracked files, '
        + 'not in the catalog. Interpretations belong in derived.sqlite, whose record is the text in data/derived/.',
      );
    }
  }

  const gitignorePath = path.join(root, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    problems.push('.gitignore is missing');
  } else {
    const gitignore = fs.readFileSync(gitignorePath, 'utf8');
    if (/^!data\/video_pipeline\/derived\.sqlite\s*$/m.test(gitignore)) {
      problems.push('.gitignore re-includes derived.sqlite. It is untracked: its record is data/derived/');
    }
  }

  let trackedSegments = '';
  try {
    trackedSegments = execFileSync('git', ['ls-files', '--', 'data/video_pipeline/transcript_segments.sqlite'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (error) {
    if (error.status !== 1 && error.status !== 0) {
      problems.push(`could not ask git whether the segment cache is tracked: ${error.message}`);
    }
  }
  if (trackedSegments) {
    problems.push(
      'transcript_segments.sqlite is tracked. It is a rebuildable cache of the tracked '
      + 'transcript JSON — untrack it, or the repo grows by ~100 MB for data it already has.',
    );
  }

  let lines = [];
  try {
    lines = execFileSync('git', ['ls-files', '-s'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * MB,
    }).split('\n').filter(Boolean);
  } catch (error) {
    problems.push(`could not list tracked files: ${error.message}`);
    return problems;
  }
  const shas = lines.map((line) => line.split(/\s+/)[1]).filter(Boolean);
  if (!shas.length) return problems;

  let sizes = [];
  try {
    sizes = execFileSync('git', ['cat-file', '--batch-check=%(objectsize) %(objectname)'], {
      cwd: root, encoding: 'utf8', input: shas.join('\n'), stdio: ['pipe', 'pipe', 'ignore'],
      maxBuffer: 64 * MB,
    }).trim().split('\n');
  } catch (error) {
    problems.push(`could not measure tracked blobs: ${error.message}`);
    return problems;
  }

  const sizeOf = new Map();
  for (const line of sizes) {
    const [sizeStr, sha] = line.split(/\s+/);
    sizeOf.set(sha, Number(sizeStr));
  }
  for (const row of lines) {
    const parts = row.split(/\s+/);
    const sha = parts[1];
    const name = parts.slice(3).join(' ');
    const size = sizeOf.get(sha);
    if (!Number.isFinite(size)) continue;
    if (size >= GITHUB_PER_FILE_LIMIT) {
      problems.push(`${(size / MB).toFixed(1)} MB  ${name} is at or over GitHub's 100 MB per-file limit`);
    } else if (name.startsWith(RECORD_DIR) && size >= RECORD_FILE_LIMIT) {
      problems.push(`${name} is ${(size / MB).toFixed(1)} MB; a derived record file past 50 MB has to be sharded`);
    } else if (CATALOG_FILES.includes(name) && size >= CATALOG_BUDGET_BYTES) {
      // The STAGED copy is what a commit records, and it need not be the
      // working file: a catalog that a crawl is writing is committed from a
      // backup-API snapshot with `git update-index --cacheinfo`.
      problems.push(
        `${name} is ${(size / MB).toFixed(1)} MB as STAGED, over its `
        + `${(CATALOG_BUDGET_BYTES / MB).toFixed(0)} MB budget`,
      );
    }
  }
  return problems;
}

/**
 * The pre-push check: what is being PUSHED, not what is on disk. Git hands a
 * pre-push hook one line per ref, "<local ref> <local sha> <remote ref>
 * <remote sha>"; the tree of every pushed tip is measured.
 *
 * @param {string} root
 * @param {string} refLines the hook's stdin
 * @returns {string[]} problems, empty when every pushed tip is inside the budget
 */
function checkPushedRefs(root, refLines) {
  const problems = [];
  const tips = String(refLines || '').split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 2 && /^[0-9a-f]{40,64}$/.test(parts[1]) && !/^0+$/.test(parts[1]));
  for (const [ref, sha] of tips) {
    let listing = '';
    try {
      listing = execFileSync('git', ['ls-tree', '-r', '-l', sha], {
        cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * MB,
      });
    } catch (error) {
      problems.push(`could not list the tree of ${ref} (${sha}): ${error.message}`);
      continue;
    }
    for (const line of listing.split('\n')) {
      // "<mode> blob <sha> <size>\t<path>"
      const match = /^\d+ blob [0-9a-f]+\s+(\d+)\t(.+)$/.exec(line);
      if (!match) continue;
      const size = Number(match[1]);
      const name = match[2];
      if (size >= GITHUB_PER_FILE_LIMIT) {
        problems.push(`${ref}: ${(size / MB).toFixed(1)} MB  ${name} is at or over GitHub's 100 MB per-file limit`);
      } else if (name.startsWith(RECORD_DIR) && size >= RECORD_FILE_LIMIT) {
        problems.push(`${ref}: ${name} is ${(size / MB).toFixed(1)} MB; a derived record file past 50 MB has to be sharded`);
      } else if (CATALOG_FILES.includes(name) && size >= CATALOG_BUDGET_BYTES) {
        problems.push(
          `${ref}: ${name} is ${(size / MB).toFixed(1)} MB in the pushed commit, over its `
          + `${(CATALOG_BUDGET_BYTES / MB).toFixed(0)} MB budget`,
        );
      }
    }
  }
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  let problems;
  if (args[0] === '--pre-push') {
    const stdin = fs.readFileSync(0, 'utf8');
    problems = checkPushedRefs(process.cwd(), stdin);
  } else {
    problems = checkRepo(args[0] || process.cwd());
  }
  if (!problems.length) {
    process.exit(0);
  }
  process.stderr.write(problems.join('\n') + '\n');
  process.exit(1);
}

module.exports = {
  checkRepo,
  checkPushedRefs,
  CATALOG_BUDGET_BYTES,
  CATALOG_FILES,
  DERIVED_DB,
  GITHUB_PER_FILE_LIMIT,
  RECORD_DIR,
  RECORD_FILE_LIMIT,
};

if (require.main === module) main();

'use strict';

/**
 * The instruction files stay small, consistent and pointing at things that exist.
 *
 * Every agent reads AGENTS.md at the start of a session (Claude Code through the
 * `@AGENTS.md` import in CLAUDE.md), and Codex stops reading at 32 KiB. The rules
 * for one part of the code live in .claude/rules/ (mirrored to
 * .github/instructions/ for Copilot), everything else in docs/ with an index.
 * Before 2026-12-12 CLAUDE.md was 572 KB and AGENTS.md a 514 KB copy that had
 * drifted from it. This is what keeps that from happening again:
 *
 *   - AGENTS.md is under 30 KiB and has no duplicate headings;
 *   - CLAUDE.md starts with `@AGENTS.md` and stays short;
 *   - every repository path those files name exists (or is a gitignored
 *     machine-local file);
 *   - every tracked doc under docs/ is listed in docs/README.md;
 *   - every area rule has a `paths:` list, stays small, and its Copilot copy is
 *     current.
 *
 *   node tools/checkDocs.js               check, exit 1 on a problem
 *   node tools/checkDocs.js --if-staged   the pre-commit form: only when an
 *                                         instruction file or doc is staged
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { checkCopies } = require('./syncAgentRules');

const AGENTS_LIMIT = 30 * 1024;
const CLAUDE_MAX_LINES = 200;
const RULE_LIMIT = 6 * 1024;
const PATH_PREFIX = /^(src|tools|test|config|data|docs|\.claude|\.github)\//;
const ROOT_FILES = new Set(['AGENTS.md', 'CLAUDE.md', 'README.md', 'STATUS.md', 'package.json', '.gitignore', '.gitattributes']);
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', 'docs/README.md', '.github/copilot-instructions.md'];
// CLAUDE.md is an import of AGENTS.md since 2026-12-12, and its old sections live
// in docs/. Only the files that are ABOUT the instruction files may name it.
const CLAUDE_MD_ALLOWED = new Set([
  'tools/checkDocs.js', 'tools/buildStatus.js', 'tools/githooks/pre-commit',
  'test/docsStructure.test.js', 'test/buildStatus.test.js',
]);

function git(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

/** Headings outside fenced code blocks. */
function headings(text) {
  const out = [];
  let fence = false;
  for (const line of String(text).split(/\r?\n/)) {
    if (line.startsWith('```')) {
      fence = !fence;
      continue;
    }
    if (!fence && /^#{1,6} /.test(line)) out.push(line.trim());
  }
  return out;
}

/** Repository paths named in backticks. Globs and `<placeholders>` are not paths. */
function namedPaths(text) {
  const out = new Set();
  for (const match of String(text).matchAll(/`([^`\s]+)`/g)) {
    let candidate = match[1];
    if (/[*?<>{}|$]/.test(candidate)) continue;
    candidate = candidate.replace(/[.,:;]+$/, '');
    if (PATH_PREFIX.test(candidate) || ROOT_FILES.has(candidate)) out.add(candidate);
  }
  return [...out];
}

function pathResolves(root, rel) {
  if (fs.existsSync(path.join(root, rel))) return true;
  // A machine-local file (a config, a database build) is named on purpose and is gitignored.
  return git(root, ['check-ignore', '-q', '--no-index', rel]) !== null;
}

function trackedDocs(root) {
  const listed = git(root, ['ls-files', '--', 'docs']);
  if (listed !== null) return listed.split('\n').filter((f) => f.endsWith('.md'));
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.md')) out.push(rel);
    }
  };
  if (fs.existsSync(path.join(root, 'docs'))) walk('docs');
  return out;
}

/**
 * @param {string} root
 * @returns {string[]} problems, empty when the docs are in order
 */
function checkDocs(root) {
  const problems = [];
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

  if (!fs.existsSync(path.join(root, 'AGENTS.md'))) return ['AGENTS.md is missing'];
  const agents = read('AGENTS.md');
  const size = Buffer.byteLength(agents, 'utf8');
  if (size > AGENTS_LIMIT) {
    problems.push(`AGENTS.md is ${size} bytes, over ${AGENTS_LIMIT}: Codex stops reading at 32 KiB. Move detail to docs/`);
  }
  const seen = new Set();
  for (const heading of headings(agents)) {
    if (seen.has(heading)) problems.push(`AGENTS.md repeats the heading "${heading}"`);
    seen.add(heading);
  }

  if (!fs.existsSync(path.join(root, 'CLAUDE.md'))) {
    problems.push('CLAUDE.md is missing; it is `@AGENTS.md` plus Claude-only notes');
  } else {
    const claude = read('CLAUDE.md');
    const first = claude.split(/\r?\n/).find((line) => line.trim());
    if (!first || first.trim() !== '@AGENTS.md') {
      problems.push('CLAUDE.md must start with `@AGENTS.md`, so Claude Code reads the shared rules and nothing drifts');
    }
    const lines = claude.split(/\r?\n/).length;
    if (lines > CLAUDE_MAX_LINES) problems.push(`CLAUDE.md is ${lines} lines, over ${CLAUDE_MAX_LINES}: move detail to docs/`);
  }

  const rulesDir = path.join(root, '.claude', 'rules');
  const ruleFiles = fs.existsSync(rulesDir)
    ? fs.readdirSync(rulesDir).filter((f) => f.endsWith('.md')).map((f) => `.claude/rules/${f}`)
    : [];
  for (const rel of ruleFiles) {
    const text = read(rel);
    if (Buffer.byteLength(text, 'utf8') > RULE_LIMIT) {
      problems.push(`${rel} is over ${RULE_LIMIT} bytes: an area rule states rules, its background goes to docs/`);
    }
  }
  // Reports a rule without a paths: list too (it would load in every session), and a stale copy.
  problems.push(...checkCopies(rulesDir, path.join(root, '.github', 'instructions')));

  for (const rel of [...INSTRUCTION_FILES, ...ruleFiles]) {
    if (!fs.existsSync(path.join(root, rel))) continue;
    for (const named of namedPaths(read(rel))) {
      if (!pathResolves(root, named)) problems.push(`${rel} names \`${named}\`, which does not exist`);
    }
  }

  if (!fs.existsSync(path.join(root, 'docs', 'README.md'))) {
    problems.push('docs/README.md (the index of every doc) is missing');
  } else {
    const index = read('docs/README.md');
    const listed = new Set(namedPaths(index));
    for (const doc of trackedDocs(root)) {
      if (doc === 'docs/README.md' || listed.has(doc)) continue;
      const dirListed = [...listed].some((entry) => entry.endsWith('/') && doc.startsWith(entry));
      if (!dirListed) problems.push(`${doc} is not listed in docs/README.md`);
    }
  }
  problems.push(...staleClaudeReferences(root));
  return problems;
}

/**
 * Code that points at CLAUDE.md, or a doc that points at one of its sections.
 * Those sections moved to docs/ on 2026-12-12; a reference must name the doc
 * that holds the section now. Needs git (it searches the tracked files).
 *
 * @param {string} root
 * @returns {string[]}
 */
function staleClaudeReferences(root) {
  const out = [];
  const lines = (text) => (text || '').split('\n').filter(Boolean);
  for (const line of lines(git(root, ['grep', '-n', '-I', '-F', 'CLAUDE.md', '--', 'src', 'tools', 'test']))) {
    const [file, number] = line.split(':');
    if (!CLAUDE_MD_ALLOWED.has(file)) {
      out.push(`${file}:${number} points at CLAUDE.md; its sections moved to docs/, so name the doc that holds it`);
    }
  }
  for (const line of lines(git(root, ['grep', '-n', '-I', '-E', 'CLAUDE\\.md,? *\\(?§', '--', 'docs']))) {
    const [file, number] = line.split(':');
    out.push(`${file}:${number} points at a section of CLAUDE.md; name the doc that holds it now`);
  }
  return out;
}

function stagedDocs(root) {
  const staged = git(root, ['diff', '--cached', '--name-only']) || '';
  return staged.split('\n').some((f) => f === 'AGENTS.md' || f === 'CLAUDE.md'
    || f.startsWith('docs/') || f.startsWith('.claude/rules/') || f.startsWith('.github/'));
}

function main() {
  const root = process.cwd();
  if (process.argv.includes('--if-staged') && !stagedDocs(root)) return;
  const problems = checkDocs(root);
  if (problems.length) {
    process.stderr.write(`docs check:\n  ${problems.join('\n  ')}\n`);
    process.exitCode = 1;
  }
}

module.exports = { AGENTS_LIMIT, checkDocs, headings, namedPaths };

if (require.main === module) main();

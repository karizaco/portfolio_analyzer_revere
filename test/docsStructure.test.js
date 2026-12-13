'use strict';

// The instruction files stay small, consistent and pointing at real files
// (tools/checkDocs.js). Before 2026-12-12 CLAUDE.md was 572 KB, loaded into
// every Claude session, and AGENTS.md was a 514 KB copy that had drifted from
// it -- of which Codex read only the first 32 KiB, including three stale
// instructions. These tests pin the structure that replaced them.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AGENTS_LIMIT, checkDocs, namedPaths } = require('../tools/checkDocs');
const { copilotInstructions } = require('../tools/syncAgentRules');

const ROOT = path.resolve(__dirname, '..');

const RULE = '---\npaths:\n  - "src/**"\n---\n\n# A rule\n\n- one rule.\n';

/** A minimal tree that passes, written without git. */
function validTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-structure-'));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  write('AGENTS.md', '# Rules\n\nSee `docs/topic.md`.\n');
  write('CLAUDE.md', '@AGENTS.md\n\n## Claude Code\n');
  write('docs/topic.md', '# Topic\n');
  write('docs/README.md', '# Index\n\n- `docs/topic.md`\n');
  write('.claude/rules/area.md', RULE);
  write('.github/instructions/area.instructions.md', copilotInstructions('area', RULE));
  return { root, write };
}

test('the repository passes its own docs check', () => {
  assert.deepEqual(checkDocs(ROOT), []);
});

test('the shared rules are small enough for Codex to read whole', () => {
  const size = fs.statSync(path.join(ROOT, 'AGENTS.md')).size;
  assert.ok(size <= AGENTS_LIMIT, `AGENTS.md is ${size} bytes`);
  const claude = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
  assert.equal(claude.split(/\r?\n/)[0], '@AGENTS.md');
});

test('a minimal valid tree passes', () => {
  assert.deepEqual(checkDocs(validTree().root), []);
});

test('an AGENTS.md past the Codex budget is refused', () => {
  const { root, write } = validTree();
  write('AGENTS.md', `# Rules\n\n${'x'.repeat(AGENTS_LIMIT)}\n`);
  assert.ok(checkDocs(root).some((p) => p.includes('Codex stops reading at 32 KiB')));
});

test('a CLAUDE.md that is not an import of AGENTS.md is refused', () => {
  const { root, write } = validTree();
  write('CLAUDE.md', '# My own copy of the rules\n');
  assert.ok(checkDocs(root).some((p) => p.includes('must start with `@AGENTS.md`')));
});

test('a repeated heading in AGENTS.md is refused', () => {
  const { root, write } = validTree();
  write('AGENTS.md', '# Rules\n\n## Media\n\n## Media\n');
  assert.ok(checkDocs(root).some((p) => p.includes('repeats the heading "## Media"')));
});

test('a path that does not exist is refused, wherever it is named', () => {
  const { root, write } = validTree();
  write('AGENTS.md', '# Rules\n\nSee `docs/gone.md`.\n');
  write('.claude/rules/area.md', RULE.replace('one rule.', 'see `tools/gone.js`.'));
  const problems = checkDocs(root);
  assert.ok(problems.some((p) => p.includes('AGENTS.md names `docs/gone.md`')));
  assert.ok(problems.some((p) => p.includes('.claude/rules/area.md names `tools/gone.js`')));
});

test('a doc missing from the index is refused', () => {
  const { root, write } = validTree();
  write('docs/sources/new-source.md', '# A new source\n');
  assert.ok(checkDocs(root).some((p) => p.includes('docs/sources/new-source.md is not listed')));
});

test('an area rule without paths, or with a stale Copilot copy, is refused', () => {
  const { root, write } = validTree();
  write('.claude/rules/area.md', '# A rule that would load in every session\n');
  const problems = checkDocs(root);
  assert.ok(problems.some((p) => p.includes('frontmatter with a paths: list')));

  const second = validTree();
  second.write('.claude/rules/area.md', RULE.replace('one rule.', 'a changed rule.'));
  assert.ok(checkDocs(second.root).some((p) => p.includes('stale .github')));
});

test('globs and placeholders are not taken for paths', () => {
  assert.deepEqual(
    namedPaths('`docs/sources/<source>.md` `src/x/**` `tools/a.js` `data/b.json`, `not/a/path`'),
    ['tools/a.js', 'data/b.json'],
  );
});

test('code that points at CLAUDE.md, and docs that point at its old sections, are refused', () => {
  const { root, write } = validTree();
  const { execFileSync } = require('node:child_process');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x.invalid', ...args],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  write('tools/tool.js', '// the rule is in CLAUDE.md\n');
  write('tools/checkDocs.js', '// this file is about CLAUDE.md itself, so it may name it\n');
  write('docs/topic.md', '# Topic\n\nSee CLAUDE.md § *Filter B*.\n');
  git('init', '-q');
  git('add', '-A');
  const problems = checkDocs(root);
  assert.ok(problems.some((p) => p.startsWith('tools/tool.js:1 points at CLAUDE.md')), problems.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('docs/topic.md:3 points at a section of CLAUDE.md')), problems.join('\n'));
  assert.ok(!problems.some((p) => p.startsWith('tools/checkDocs.js')), 'the allowlisted file was reported');
});

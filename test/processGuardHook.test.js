'use strict';

// The process-count guard (`.claude/hooks/limit-processes.ps1`) has to be
// TESTED, because the first version of it was broken in a way that made
// it a silent no-op for a week.
//
// The first version was one long `powershell -NoProfile -Command "..."`
// string in .claude/settings.json. The harness runs a hook command
// through the shell, so bash expanded `$inc`, `$_`, `$a`, `$p` and `$t`
// to empty strings before PowerShell saw them. The script then failed to
// parse, exited 1 instead of 2 -- and a hook that exits with anything
// other than 2 is a NON-BLOCKING error in Claude Code.
//
// So the rule was in the repository the whole time, and it did nothing.
// The second version is a file, and it had a second bug of its own:
// `$input` is a RESERVED PowerShell automatic variable, so reading the
// hook's input into it silently produced nothing.
//
// These tests drive the script the way the harness does and assert the
// exit codes, because the exit code IS the behaviour: 2 blocks, and
// anything else does not.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const HOOK = path.join(ROOT, '.claude', 'hooks', 'limit-processes.ps1');

/**
 * Run the hook the way the harness does: the tool input arrives on
 * stdin as JSON, and the exit code decides everything.
 *
 * @param {string} command
 * @returns {{status: number, stderr: string}}
 */
function runHook(command) {
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command } });
  const result = spawnSync('powershell', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HOOK,
  ], {
    cwd: ROOT,
    input,
    encoding: 'utf8',
  });
  return { status: result.status, stderr: result.stderr || '' };
}

/**
 * Was the command refused BY THE npm RULE?
 *
 * The two rules are separate and only one of them is about the command.
 * The npm rule is checked FIRST, so its message is what appears when it
 * fires -- but the COUNT rule depends on the machine's state, and it
 * legitimately fires while this very suite is running (the suite is 8
 * node processes at a time, and the cap is 6).
 *
 * So a test about the npm rule must ask about the npm rule, and a test
 * about the count rule must ask about the count rule. Asserting a bare
 * exit code would make every test in this file depend on what else the
 * machine happens to be doing.
 *
 * @param {string} command
 * @returns {{status: number, stderr: string}}
 */
function runHookForNpmRule(command) {
  const result = runHook(command);
  return {
    ...result,
    blockedByNpmRule: result.status === 2 && /BLOCKED: `npm test`/.test(result.stderr),
    blockedByCount: result.status === 2 && /process-count guard/.test(result.stderr),
  };
}

test('the hook script exists and is wired into the settings', () => {
  assert.ok(fs.existsSync(HOOK), '.claude/hooks/limit-processes.ps1 exists');
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));
  // The guard is one of several PreToolUse hooks (since 2026-12-09 it is the
  // second, after tools/guardDestructiveBash.js), so it is looked up, not
  // assumed to be first.
  const command = (settings.hooks?.PreToolUse || [])
    .flatMap((entry) => (entry.hooks || []).map((hook) => hook.command || ''))
    .find((text) => /limit-processes\.ps1/.test(text)) || '';
  assert.match(command, /limit-processes\.ps1/,
    'the hook runs the script, not an inline command');
  assert.doesNotMatch(command, /-Command\s+"/,
    'an inline -Command is what the shell mangled');
});

test('`npm test` is BLOCKED, because it starts a process per test file', () => {
  for (const command of [
    'npm test',
    'npm test 2>&1 | grep -E "pass|fail"',
    'npm run test',
    'npm run test:all',
  ]) {
    const result = runHookForNpmRule(command);
    assert.equal(result.status, 2, `"${command}" must be blocked (exit 2)`);
    assert.ok(result.blockedByNpmRule, `"${command}" must be blocked BY THE npm RULE`);
  }
});

test('the benchmark is ALLOWED -- it is one file, so one process', () => {
  const result = runHookForNpmRule('npm run test:benchmark');
  assert.ok(!result.blockedByNpmRule,
    'the benchmark is slow, not wide -- the npm rule must not touch it');
});

test('an ordinary command is not blocked by the npm rule', () => {
  for (const command of [
    'node tools/runTests.js',
    'git status --short',
    'py -3 tools/whiteboard_worker.py catalog --channel benzinga',
    'npm run asym:catalog:dry',
  ]) {
    const result = runHookForNpmRule(command);
    assert.ok(!result.blockedByNpmRule, `"${command}" must not be blocked by the npm rule`);
  }
});

test('the hook reads its input from stdin, so it sees the command', () => {
  // The bug that cost a week: the input has to reach the script, and
  // `$input` is not a variable name it can use to read it.
  const { status, stderr } = runHook('npm test');
  assert.equal(status, 2);
  assert.match(stderr, /npm test/,
    'the message names the command it refused');
});

test('the cleanup commands are always allowed', () => {
  // A guard that blocks the command that fixes the situation it complains
  // about is a deadlock: its own message says "kill the orphans" and then
  // refuses the kill.
  for (const command of [
    'taskkill //IM node.exe //F',
    'tasklist //FI "IMAGENAME eq node.exe" //FO CSV',
    "powershell -NoProfile -Command \"Stop-Process -Name node\"",
  ]) {
    const { status } = runHook(command);
    assert.equal(status, 0, `"${command}" must be allowed`);
  }
});

test('the count branch blocks when the project already has too many processes', () => {
  // The branch that fires while OTHER work is running. The processes are
  // started detached so they outlive this test's own shell, and they are
  // killed at the end whether the assertion passed or not.
  const children = [];
  for (let i = 0; i < 6; i += 1) {
    children.push(spawn('node', ['-e', 'setTimeout(()=>{},20000)'], {
      cwd: ROOT,
      detached: false,
      stdio: 'ignore',
    }));
  }
  try {
    // Give the OS a moment to register them.
    const deadline = Date.now() + 10000;
    let count = 0;
    while (Date.now() < deadline) {
      const result = spawnSync('powershell', [
        '-NoProfile', '-Command',
        "(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\").Count",
      ], { encoding: 'utf8' });
      count = Number((result.stdout || '').trim()) || 0;
      if (count >= 6) break;
      spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},50)']);
    }
    assert.ok(count >= 6, `expected at least 6 live node processes, saw ${count}`);

    const { status, stderr } = runHook('git status --short');
    assert.equal(status, 2, 'an ordinary command is blocked while the project is busy');
    assert.match(stderr, /process-count guard/);
  } finally {
    for (const child of children) {
      try { child.kill(); } catch { /* already gone */ }
    }
  }
});

test('the script never uses a reserved automatic variable for its input', () => {
  const source = fs.readFileSync(HOOK, 'utf8');
  assert.doesNotMatch(source, /\$input\s*=/,
    '`$input` is a reserved PowerShell automatic variable');
});

// The TradingView MCP rule (2026-12-08). Every agent session that started its
// own `npx -y tradingview-mcp-server` left one behind: 38 orphan node.exe. The
// server may only start through the singleton wrapper, which keeps at most
// TV_MCP_MAX of them (docs/mcp-tradingview-ban.md). The count rule can also
// fire while the suite runs, so these ask about the TradingView rule itself.
const blockedByTvRule = (command) => {
  const { status, stderr } = runHook(command);
  return status === 2 && /BLOCKED: raw TradingView MCP spawn/.test(stderr);
};

test('a raw TradingView MCP spawn is BLOCKED, whatever form it takes', () => {
  for (const command of [
    'npx -y tradingview-mcp-server',
    'cmd /c npx -y tradingview-mcp-server',
    'npx tradingview-mcp',
    'npx -y @tradingview/mcp',
    'echo "[mcp_servers.tradingview-advanced]" >> ~/.codex/config.toml',
  ]) {
    assert.ok(blockedByTvRule(command), `"${command}" must be blocked by the TradingView rule`);
  }
});

test('the singleton wrapper, the cleanup and the doc are not blocked by the TradingView rule', () => {
  for (const command of [
    'powershell -NoProfile -ExecutionPolicy Bypass -File tools/runTradingviewMcpSingleton.ps1',
    'powershell -NoProfile -ExecutionPolicy Bypass -File tools/killTradingviewMcp.ps1',
    'cat docs/mcp-tradingview-ban.md',
  ]) {
    assert.ok(!blockedByTvRule(command), `"${command}" must not be blocked by the TradingView rule`);
  }
});

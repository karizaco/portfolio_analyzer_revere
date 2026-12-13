# TradingView MCP singleton launcher (stdio).
#
# Codex starts one stdio MCP server per session. Unbounded `npx -y
# tradingview-mcp-server` left 38 orphan node.exe (2026-12-08).
#
# POLICY: at most TV_MCP_MAX instances (default 1). Before exec, kill
# excess matching processes, then exec npx in THIS process slot so stdio
# stays connected to the MCP client.
#
# Never touches python. Never opens a browser window.

$ErrorActionPreference = 'Stop'
$Max = 1
if ($env:TV_MCP_MAX -match '^\d+$') { $Max = [int]$env:TV_MCP_MAX }
if ($Max -lt 1) { $Max = 1 }

$pattern = 'tradingview-mcp-server|tradingview-mcp\.git'

function Get-TvMcpProcesses {
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -match '^(node|cmd)\.exe$' -and
    $_.CommandLine -and
    ($_.CommandLine -match $pattern) -and
    ($_.CommandLine -notmatch 'runTradingviewMcpSingleton')
  }
}

$keep = [Math]::Max(0, $Max - 1)
$existing = @(Get-TvMcpProcesses | Sort-Object CreationDate)
if ($existing.Count -gt $keep) {
  foreach ($p in ($existing | Select-Object -First ($existing.Count - $keep))) {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
  Start-Sleep -Milliseconds 500
}

$npx = $null
foreach ($c in @('npx.cmd', 'npx')) {
  $cmd = Get-Command $c -ErrorAction SilentlyContinue
  if ($cmd) { $npx = $cmd.Source; break }
}
if (-not $npx) {
  [Console]::Error.WriteLine('runTradingviewMcpSingleton: npx not found')
  exit 1
}

# Replace this process image's job with npx so stdin/stdout stay on the pipe
# the MCP host opened. (& npx) keeps us as parent; that is OK for stdio as
# long as we do not capture output.
& $npx -y tradingview-mcp-server
exit $LASTEXITCODE

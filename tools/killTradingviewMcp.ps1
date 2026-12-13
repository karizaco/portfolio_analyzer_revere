# Kill ONLY TradingView MCP node/cmd leftovers. Never python. Never "all node".
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/killTradingviewMcp.ps1

$ErrorActionPreference = 'Stop'
$pattern = 'tradingview-mcp-server|tradingview-mcp\.git|\\btradingview-mcp\\b'

function Get-Targets {
  Get-CimInstance Win32_Process | Where-Object {
    $_.Name -match '^(node|cmd|npx)\.exe$' -and
    $_.CommandLine -and
    ($_.CommandLine -match $pattern)
  }
}

$before = @(Get-Targets)
Write-Host ("tradingview_mcp_matches_before=" + $before.Count)
foreach ($p in $before) {
  $cmd = $p.CommandLine
  if ($cmd.Length -gt 140) { $cmd = $cmd.Substring(0,140) + '...' }
  Write-Host ("KILL name={0} pid={1} {2}" -f $p.Name, $p.ProcessId, $cmd)
  try {
    Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop
  } catch {
    Write-Host ("FAIL pid={0} {1}" -f $p.ProcessId, $_)
  }
}
Start-Sleep -Seconds 1
$after = @(Get-Targets)
$nodes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'")
Write-Host ("tradingview_mcp_matches_after=" + $after.Count)
Write-Host ("node_total_after=" + $nodes.Count)
if ($after.Count -gt 0) { exit 1 }
exit 0

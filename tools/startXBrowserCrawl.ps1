# Detached X browser crawl (survives agent shell).
param(
  [string]$Handle = 'KeithMcCullough',
  [string]$Since = '2026-01-01',
  [string]$Until = '2026-07-01',
  [int]$MaxWindows = 8,
  [ValidateSet('month','week','year')][string]$Unit = 'week',
  [ValidateSet('all','split','originals')][string]$Query = 'originals',
  [switch]$Human,
  [switch]$OldestFirst,
  [int]$SkipIfCovered = 150
)

$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $Root

$logDir = Join-Path $Root 'data\x_pipeline\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMddTHHmmss'
$base = Join-Path $logDir ("browser_{0}_{1}" -f $Handle.ToLowerInvariant(), $stamp)
$logOut = "$base.out.log"
$logErr = "$base.err.log"
$pidFile = "$base.pid"

$nodeExe = (Get-Command node -ErrorAction Stop).Source
$argList = @(
  'tools/runXPipeline.js', 'crawl', '--route', 'browser',
  '--handle', $Handle,
  '--since', $Since,
  '--until', $Until,
  '--unit', $Unit,
  '--max-windows', "$MaxWindows",
  '--query', $Query,
  '--skip-if-covered', "$SkipIfCovered",
  '--report', 'json'
)
if ($Human) { $argList += '--human' }
if ($OldestFirst) { $argList += '--oldest-first' }

Write-Host "node: $nodeExe"
Write-Host "out:  $logOut"
Write-Host "err:  $logErr"
Write-Host "args: $($argList -join ' ')"

# Stale lock?
$lock = Join-Path $Root 'data\x_pipeline\.browser.lock'
if (Test-Path -LiteralPath $lock) {
  $alive = $false
  try {
    $holder = Get-Content -LiteralPath $lock -Raw | ConvertFrom-Json
    if ($holder.pid) {
      try { Get-Process -Id ([int]$holder.pid) -ErrorAction Stop | Out-Null; $alive = $true } catch { $alive = $false }
    }
  } catch { $alive = $false }
  if ($alive) { throw "another X crawl is running (see $lock)" }
  Remove-Item -LiteralPath $lock -Force
  Write-Host 'cleared stale lock'
}

node tools/xPrestartCleanup.js $Handle 2>$null | Out-Host

# Start node detached from this shell. Redirected stdio + no -Wait keeps it alive
# after the launcher exits (this is what SIGHUP was killing before).
$p = Start-Process -FilePath $nodeExe `
  -ArgumentList $argList `
  -WorkingDirectory $Root `
  -RedirectStandardOutput $logOut `
  -RedirectStandardError $logErr `
  -WindowStyle Hidden `
  -PassThru

if (-not $p -or -not $p.Id) { throw 'Start-Process failed to return a pid' }
Set-Content -LiteralPath $pidFile -Value @("$($p.Id)", $logOut, $logErr) -Encoding ascii
Write-Host "crawl_node_pid=$($p.Id)"
Write-Host "pid_file=$pidFile"

Start-Sleep -Seconds 5
if (Get-Process -Id $p.Id -ErrorAction SilentlyContinue) {
  Write-Host "STARTED ok (process still alive after 5s)"
} else {
  Write-Host "FAILED: process exited immediately"
  if (Test-Path $logErr) { Get-Content $logErr -Tail 40 | Out-Host }
  if (Test-Path $logOut) { Get-Content $logOut -Tail 40 | Out-Host }
  exit 2
}
if (Test-Path $logErr) { Get-Content $logErr -Tail 15 | Out-Host }

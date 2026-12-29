# Werden-Science unified local toolchain wrapper (PowerShell 5.1 compatible, pure ASCII).
# Usage:
#   scripts\dev-run.cmd [--proxy] [--] <command> [args...]
# Examples:
#   scripts\dev-run.cmd pnpm install --frozen-lockfile
#   scripts\dev-run.cmd pnpm run gate:static
#   scripts\dev-run.cmd --proxy pnpm install --frozen-lockfile
#
# It puts the DSH Desktop bundled Node (and Desktop CLI directory) first on PATH,
# runs `pnpm` through the bundled pnpm.mjs, and validates Node / Desktop versions
# against the repository engines before running the child command.

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$DevEnvScript = Join-Path $PSScriptRoot "dev-env.mjs"
$Arguments = @()
$RestList = @()
if ($args) { $RestList = @($args) }
$Proxy = $false
$AfterSeparator = $false
$CommandStarted = $false

function Write-DevRunUsage {
  Write-Host "Usage: scripts\dev-run.cmd [--proxy] [--] <command> [args...]"
  Write-Host "  --proxy   set HTTPS_PROXY=http://127.0.0.1:7897 and NO_PROXY=127.0.0.1,localhost"
  Write-Host "Examples:"
  Write-Host "  scripts\dev-run.cmd pnpm install --frozen-lockfile"
  Write-Host "  scripts\dev-run.cmd pnpm run build"
  Write-Host "  scripts\dev-run.cmd node scripts\ui-coverage-tour.mjs --profile werden-dev"
}

foreach ($raw in $RestList) {
  $arg = [string]$raw
  if (-not $CommandStarted -and -not $AfterSeparator) {
    if ($arg -eq "--") { $AfterSeparator = $true; continue }
    if ($arg -eq "--proxy") { $Proxy = $true; continue }
    if ($arg -eq "-h" -or $arg -eq "--help") { Write-DevRunUsage; exit 0 }
    if ($arg.StartsWith("--")) {
      Write-Host ("dev-run: unknown option " + $arg)
      Write-DevRunUsage
      exit 2
    }
    $CommandStarted = $true
  }
  $Arguments += $arg
}

if ($Arguments.Count -eq 0) {
  Write-DevRunUsage
  exit 2
}

$DesktopRoot = if ($env:WERDEN_DSH_DESKTOP_ROOT) {
  [IO.Path]::GetFullPath($env:WERDEN_DSH_DESKTOP_ROOT)
} else {
  Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness"
}
$DepsRoot = Join-Path $DesktopRoot "resources\runtime\primary-runtime\dependencies"
$NodeDir = Join-Path $DepsRoot "node\bin"
$NodeExe = Join-Path $NodeDir "node.exe"
$PnpmMjs = Join-Path $DepsRoot "pnpm\bin\pnpm.mjs"
$DshCliDir = Join-Path $DesktopRoot "resources\runtime\cli\bin"
$DshCmd = Join-Path $DshCliDir "dsh.cmd"

if (-not (Test-Path -LiteralPath $NodeExe)) {
  Write-Host ("dev-run: missing DSH bundled Node at " + $NodeExe)
  Write-Host ("dev-run: install or update the official DeepSeek Harness Desktop (expected under " + $DesktopRoot + "), or set WERDEN_DSH_DESKTOP_ROOT.")
  exit 1
}
if (-not (Test-Path -LiteralPath $PnpmMjs)) {
  Write-Host ("dev-run: missing DSH bundled pnpm at " + $PnpmMjs)
  Write-Host "dev-run: update the official DeepSeek Harness Desktop so resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs exists."
  exit 1
}
if (-not (Test-Path -LiteralPath $DshCmd)) {
  Write-Host ("dev-run: missing DSH Desktop CLI at " + $DshCmd)
  Write-Host "dev-run: update the official DeepSeek Harness Desktop so resources\runtime\cli\bin\dsh.cmd exists."
  exit 1
}

try {
  $NodeVersion = (& $NodeExe -v 2>&1 | Out-String).Trim()
  $nodeCheck = (& $NodeExe $DevEnvScript check-node --version $NodeVersion --root $RepoRoot 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { throw $nodeCheck }
} catch {
  Write-Host ("dev-run: " + $_.Exception.Message)
  exit 1
}

try {
  $oldEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $dshOutput = (& $DshCmd --version 2>&1 | Out-String)
  $dshExit = $LASTEXITCODE
  $ErrorActionPreference = $oldEap
  if ($dshExit -ne 0) {
    throw ("dsh --version exited with " + $dshExit + ". Update the official DeepSeek Harness Desktop and retry.")
  }
  $m = [regex]::Match($dshOutput, "(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)")
  if (-not $m.Success) {
    throw ("could not parse DSH Desktop version from 'dsh --version' output. Update the official DeepSeek Harness Desktop and retry.")
  }
  $DshVersion = $m.Groups[1].Value
  $dshCheck = (& $NodeExe $DevEnvScript check-dsh --version $DshVersion --root $RepoRoot 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { throw $dshCheck }
} catch {
  Write-Host ("dev-run: " + $_.Exception.Message)
  exit 1
}

$env:PATH = $NodeDir + ";" + $DshCliDir + ";" + $env:PATH
if ($Proxy) {
  $env:HTTPS_PROXY = "http://127.0.0.1:7897"
  $env:NO_PROXY = "127.0.0.1,localhost"
  Write-Host "dev-run: proxy enabled (HTTPS_PROXY=http://127.0.0.1:7897, NO_PROXY=127.0.0.1,localhost)"
}

$CommandName = [string]$Arguments[0]
$CommandArgs = @()
if ($Arguments.Count -gt 1) { $CommandArgs = @($Arguments[1..($Arguments.Count - 1)]) }

if ($CommandName -eq "pnpm" -or $CommandName -eq "pnpm.cmd" -or $CommandName -eq "pnpm.exe") {
  & $NodeExe $PnpmMjs @CommandArgs
  exit $LASTEXITCODE
}

$resolved = Get-Command $CommandName -ErrorAction SilentlyContinue
if (-not $resolved) {
  Write-Host ("dev-run: command not found: " + $CommandName)
  exit 127
}
& $CommandName @CommandArgs
exit $LASTEXITCODE

<#
.SYNOPSIS
  Builds a synthetic payload that only exercises the NSIS compile path (CI smoke, local preflight).

.DESCRIPTION
  The official installer is replaced by 255 bytes and the plugins by one fake tarball, so the result can never
  pass install-time verification and must never be released. The directory is marked TEST-PAYLOAD-NOT-FOR-RELEASE.txt.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$OutDir,
  [Parameter(Mandatory = $true)][string]$NsisLicense,
  [string]$RepoRoot
)
$ErrorActionPreference = 'Stop'
if (-not $RepoRoot) { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$win = Join-Path $RepoRoot 'installer\windows'
if (Test-Path -LiteralPath $OutDir) { Remove-Item -LiteralPath $OutDir -Recurse -Force }
foreach ($d in 'dsh', 'plugins', 'pnpm-store\v10', 'pnpm-cache\v12\metadata', 'scripts', 'licenses') { [void](New-Item -ItemType Directory -Force -Path (Join-Path $OutDir $d)) }
$pins = Get-Content -LiteralPath (Join-Path $win 'pins.json') -Raw | ConvertFrom-Json
[IO.File]::WriteAllBytes((Join-Path $OutDir ("dsh\" + $pins.dsh.file)), [byte[]](1..255))
$tgz = Join-Path $OutDir 'plugins\werden-science-dsh-science-0.0.0-test.tgz'
[IO.File]::WriteAllText($tgz, 'synthetic')
Set-Content -LiteralPath (Join-Path $OutDir 'plugins\SHA256SUMS') -Value ('{0}  {1}' -f (Get-FileHash -LiteralPath $tgz -Algorithm SHA256).Hash.ToLowerInvariant(), (Split-Path -Leaf $tgz))
Set-Content -LiteralPath (Join-Path $OutDir 'plugins\release-manifest.json') -Value '{"version":"0.0.0-test","dsh":">=0.3.0-rc.1 <0.4.0-0","packages":[{"name":"@werden-science/dsh-science","tarball":"werden-science-dsh-science-0.0.0-test.tgz"}]}'
Set-Content -LiteralPath (Join-Path $OutDir 'pnpm-store\v10\placeholder.txt') -Value 'synthetic store'
Set-Content -LiteralPath (Join-Path $OutDir 'pnpm-cache\v12\metadata\placeholder.jsonl') -Value 'synthetic cache'
Copy-Item -Path (Join-Path $win 'scripts\*') -Destination (Join-Path $OutDir 'scripts')
Copy-Item -LiteralPath (Join-Path $RepoRoot 'LICENSE') -Destination (Join-Path $OutDir 'licenses\LICENSE-WerdenScience.txt')
Copy-Item -LiteralPath $NsisLicense -Destination (Join-Path $OutDir 'licenses\LICENSE-NSIS.txt')
foreach ($n in 'NOTICE-WerdenScience.txt', 'THIRD-PARTY-LICENSES.txt', 'LICENSE-DeepSeekHarness.txt') { Set-Content -LiteralPath (Join-Path $OutDir "licenses\$n") -Value "TEST PLACEHOLDER $n" }
Copy-Item -LiteralPath (Join-Path $win 'pins.json') -Destination (Join-Path $OutDir 'pins.json')
Set-Content -LiteralPath (Join-Path $OutDir 'payload-manifest.json') -Value '{"schema":1,"files":[]}'
Set-Content -LiteralPath (Join-Path $OutDir 'TEST-PAYLOAD-NOT-FOR-RELEASE.txt') -Value 'SYNTHETIC TEST PAYLOAD - compile smoke only. NEVER RELEASE.'
Write-Host "[PASS] smoke payload staged at $OutDir"

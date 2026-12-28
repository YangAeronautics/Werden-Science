<#
.SYNOPSIS
  Stages and verifies the offline installer payload (design v2 §2.1, §3, §5).

.DESCRIPTION
  Copies the pinned official DeepSeek Harness installer, the Release plugin tarballs, the orchestration scripts,
  the offline pnpm store and the licenses into -OutDir, verifies every input, enforces the license set and writes
  payload-manifest.json. Downloads nothing: CI fetches inputs first and passes local paths. Fails on any mismatch.

  -Tamper builds a deliberately broken payload for QA (W586). It runs only after every check passed, flips one
  byte in the chosen file AFTER payload-manifest.json is written, and marks the output directory with
  TAMPERED-FOR-QA.txt so it can never be mistaken for a release payload.

.EXAMPLE
  ./New-InstallerPayload.ps1 -DshInstaller C:\in\deepseek-harness-0.3.0-rc.5-win-x64.exe -ReleaseDir C:\in\release `
    -PnpmStore C:\in\pnpm-store -DshLicense C:\in\LICENSE-DeepSeekHarness.txt -ThirdPartyLicenses C:\in\THIRD-PARTY-LICENSES.txt `
    -NsisLicense C:\in\LICENSE-NSIS.txt -OutDir C:\out\payload
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$DshInstaller,
  [Parameter(Mandatory = $true)][string]$ReleaseDir,
  [Parameter(Mandatory = $true)][string]$PnpmStore,
  [Parameter(Mandatory = $true)][string]$PnpmCache,
  [Parameter(Mandatory = $true)][string]$DshLicense,
  [Parameter(Mandatory = $true)][string]$ThirdPartyLicenses,
  [Parameter(Mandatory = $true)][string]$NsisLicense,
  [Parameter(Mandatory = $true)][string]$OutDir,
  # Defaults resolved below: Windows PowerShell 5.1 leaves $PSScriptRoot empty inside param() defaults.
  [string]$PinsPath,
  [string]$RepoRoot,
  [ValidateSet('none', 'dsh-installer', 'plugin-tgz', 'payload-file')][string]$Tamper = 'none'
)

$ErrorActionPreference = 'Stop'
if (-not $PinsPath) { $PinsPath = Join-Path $PSScriptRoot '..\pins.json' }
if (-not $RepoRoot) { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
Import-Module (Join-Path $PSScriptRoot '..\scripts\WerdenInstaller.psm1') -Force

function Fail([string]$msg) { throw "PAYLOAD BUILD FAILED: $msg" }

if (Test-Path -LiteralPath $OutDir) {
  if (@(Get-ChildItem -LiteralPath $OutDir -Force).Count -gt 0) { Fail "OutDir must be empty or absent: $OutDir" }
} else {
  [void](New-Item -ItemType Directory -Path $OutDir)
}

# 1. Official installer: bytes, SHA-512, Authenticode, signer CN (same check the installer repeats at install time).
$pins = Read-WerdenPins -Path $PinsPath
if ((Split-Path -Leaf $DshInstaller) -ne $pins.dsh.file) { Fail "official installer name $(Split-Path -Leaf $DshInstaller) != pins $($pins.dsh.file)" }
Assert-WerdenOfficialInstaller -Path $DshInstaller -Pin $pins.dsh
Write-Host "[PASS] official installer $($pins.dsh.file) matches pins (bytes, SHA-512, Authenticode, signer)"

# 2. Release plugin tarballs: SHA256SUMS + count = release-manifest packages.
$release = Assert-WerdenPluginSums -PluginDir $ReleaseDir
if (-not (Test-WerdenVersionInRange -Version $pins.dsh.version -Range ([string]$release.dsh))) {
  Fail "bundled DSH $($pins.dsh.version) is outside the plugin's engines.dsh $($release.dsh)"
}
Write-Host "[PASS] $(@($release.packages).Count) plugin tarballs match SHA256SUMS; DSH $($pins.dsh.version) is in $($release.dsh)"

# 3. Offline pnpm store and metadata cache must exist. --offline resolves ranges from the cache, not the store.
if (-not (Test-Path -LiteralPath $PnpmStore -PathType Container) -or @(Get-ChildItem -LiteralPath $PnpmStore -Recurse -File).Count -eq 0) {
  Fail "offline pnpm store is missing or empty: $PnpmStore"
}
if (-not (Test-Path -LiteralPath $PnpmCache -PathType Container) -or @(Get-ChildItem -LiteralPath $PnpmCache -Recurse -File).Count -eq 0) {
  Fail "offline pnpm metadata cache is missing or empty: $PnpmCache"
}
$schemasteryMeta = Get-ChildItem -LiteralPath $PnpmCache -Recurse -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -like '*schemastery.jsonl' }
if (-not $schemasteryMeta) {
  Fail "offline pnpm metadata cache is missing @deepseek-ai/schemastery: $PnpmCache"
}
foreach ($pkg in @($release.packages)) {
  $parts = ([string]$pkg.name).Split('/')
  $metaName = $parts[-1] + '.jsonl'
  $meta = Get-ChildItem -LiteralPath $PnpmCache -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq $metaName -and $_.Directory.Name -eq $parts[0] }
  if (-not $meta) {
    Fail "offline pnpm metadata cache is missing $($pkg.name): $PnpmCache"
  }
}

# 4. Licenses: every one present and non-empty, or the build fails (design v2 §5).
$licenseSources = [ordered]@{
  'LICENSE-WerdenScience.txt'  = (Join-Path $RepoRoot 'LICENSE')
  'LICENSE-DeepSeekHarness.txt' = $DshLicense
  'THIRD-PARTY-LICENSES.txt'   = $ThirdPartyLicenses
  'LICENSE-NSIS.txt'           = $NsisLicense
}
$noticeParts = @(
  'packages/core/resume-session/NOTICE.md',
  'packages/client/ui-kit/THIRD-PARTY-NOTICES.txt',
  'packages/core/bridge/assets/research-agent-avatars/NOTICE.txt',
  'packages/global/calc/NOTICE.md',
  'packages/core/skills/ATTRIBUTION.md',
  'packages/core/skills/NOTICE-OpenScience',
  'packages/core/skills/LICENSE-OpenScience'
)

# 5. Stage.
$dirs = 'dsh', 'plugins', 'pnpm-store', 'pnpm-cache', 'scripts', 'licenses'
foreach ($d in $dirs) { [void](New-Item -ItemType Directory -Force -Path (Join-Path $OutDir $d)) }
Copy-Item -LiteralPath $DshInstaller -Destination (Join-Path $OutDir 'dsh')
foreach ($name in @($release.packages | ForEach-Object { $_.tarball }) + 'SHA256SUMS', 'release-manifest.json') {
  Copy-Item -LiteralPath (Join-Path $ReleaseDir $name) -Destination (Join-Path $OutDir 'plugins')
}
# Copy the content-addressed store only. pnpm keeps junctions back to the builder project under
# <store>/v*/projects; following them would embed that project's whole node_modules (seen: +1.39 GB).
# Reparse points are rejected outright so nothing outside the store can be pulled in.
$storeRoot = (Resolve-Path -LiteralPath $PnpmStore).Path.TrimEnd('\')
foreach ($item in Get-ChildItem -LiteralPath $storeRoot -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue) {
  $rel = $item.FullName.Substring($storeRoot.Length + 1)
  if ($rel -notmatch '^v\d+\\projects(\\|$)') { Fail "offline pnpm store contains a reparse point outside projects\: $rel" }
}
$storeOut = Join-Path $OutDir 'pnpm-store'
foreach ($top in Get-ChildItem -LiteralPath $storeRoot -Force) {
  if ($top.PSIsContainer) {
    $dst = Join-Path $storeOut $top.Name
    [void](New-Item -ItemType Directory -Force -Path $dst)
    foreach ($child in Get-ChildItem -LiteralPath $top.FullName -Force) {
      if ($child.Name -eq 'projects') { continue }
      Copy-Item -LiteralPath $child.FullName -Destination $dst -Recurse
    }
  } else { Copy-Item -LiteralPath $top.FullName -Destination $storeOut }
}
$cacheOut = Join-Path $OutDir 'pnpm-cache'
foreach ($child in Get-ChildItem -LiteralPath $PnpmCache -Force) {
  Copy-Item -LiteralPath $child.FullName -Destination $cacheOut -Recurse
}
foreach ($s in 'WerdenInstaller.psm1', 'Install-WerdenScience.ps1', 'Uninstall-WerdenScience.ps1', 'Clear-WerdenPayloadLinks.ps1') {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot "..\scripts\$s") -Destination (Join-Path $OutDir 'scripts')
}
Copy-Item -LiteralPath $PinsPath -Destination (Join-Path $OutDir 'pins.json')
foreach ($name in $licenseSources.Keys) {
  $src = $licenseSources[$name]
  if (-not (Test-Path -LiteralPath $src -PathType Leaf) -or (Get-Item -LiteralPath $src).Length -eq 0) { Fail "license file missing or empty: $name ($src)" }
  Copy-Item -LiteralPath $src -Destination (Join-Path $OutDir "licenses\$name")
}
$notice = New-Object System.Text.StringBuilder
foreach ($rel in $noticeParts) {
  $p = Join-Path $RepoRoot $rel
  if (-not (Test-Path -LiteralPath $p -PathType Leaf) -or (Get-Item -LiteralPath $p).Length -eq 0) { Fail "notice source missing or empty: $rel" }
  [void]$notice.AppendLine("===== $rel =====").AppendLine((Get-Content -LiteralPath $p -Raw -Encoding UTF8)).AppendLine()
}
Set-Content -LiteralPath (Join-Path $OutDir 'licenses\NOTICE-WerdenScience.txt') -Value $notice.ToString() -Encoding UTF8
Write-Host "[PASS] licenses: $(@($licenseSources.Keys).Count + 1) files present and non-empty"

# 6. payload-manifest.json over dsh, plugins, scripts, licenses, pins.json (the strict roots checked at install time).
$files = New-Object System.Collections.ArrayList
foreach ($root in 'dsh', 'plugins', 'scripts', 'licenses') {
  foreach ($f in Get-ChildItem -LiteralPath (Join-Path $OutDir $root) -Recurse -File | Sort-Object FullName) {
    $rel = $f.FullName.Substring($OutDir.TrimEnd('\').Length + 1).Replace('\', '/')
    [void]$files.Add([ordered]@{ path = $rel; sha256 = (Get-WerdenSha256Hex -Path $f.FullName); bytes = $f.Length })
  }
}
$pinsFile = Get-Item -LiteralPath (Join-Path $OutDir 'pins.json')
[void]$files.Add([ordered]@{ path = 'pins.json'; sha256 = (Get-WerdenSha256Hex -Path $pinsFile.FullName); bytes = $pinsFile.Length })
$manifest = [ordered]@{ schema = 1; dshVersion = $pins.dsh.version; pluginVersion = [string]$release.version; files = $files }
Set-Content -LiteralPath (Join-Path $OutDir 'payload-manifest.json') -Value ($manifest | ConvertTo-Json -Depth 5) -Encoding UTF8

# 7. Size cap (design v2 §1.2): 1.8 GB on the staged payload, well under the NSIS 2 GB limit.
$total = (Get-ChildItem -LiteralPath $OutDir -Recurse -File | Measure-Object Length -Sum).Sum
$cap = [long]$pins.limits.maxInstallerBytes
if ($total -gt $cap) { Fail "staged payload $total bytes exceeds cap $cap" }

# 8. Self-check: the staged payload must pass the exact install-time verification.
[void](Assert-WerdenPayloadManifest -PayloadRoot $OutDir)
[void](Assert-WerdenPluginSums -PluginDir (Join-Path $OutDir 'plugins'))
Assert-WerdenOfficialInstaller -Path (Join-Path $OutDir ("dsh\" + $pins.dsh.file)) -Pin $pins.dsh
Write-Host ("[PASS] payload staged: {0:N0} bytes, {1} files in manifest" -f $total, $files.Count)

# 9. QA bad-package switch.
if ($Tamper -ne 'none') {
  $target = switch ($Tamper) {
    'dsh-installer' { Join-Path $OutDir ("dsh\" + $pins.dsh.file) }
    'plugin-tgz'    { Join-Path $OutDir ("plugins\" + @($release.packages)[0].tarball) }
    'payload-file'  { Join-Path $OutDir 'licenses\LICENSE-WerdenScience.txt' }
  }
  $stream = [IO.File]::Open($target, 'Open', 'ReadWrite')
  try {
    $stream.Position = [Math]::Max(0, [long]($stream.Length / 2))
    $b = $stream.ReadByte(); $stream.Position -= 1; $stream.WriteByte(($b -bxor 0xFF))
  } finally { $stream.Dispose() }
  Set-Content -LiteralPath (Join-Path $OutDir 'TAMPERED-FOR-QA.txt') -Value "Tampered: $Tamper ($target). Expected install exit code: 30 (payload-manifest SHA-256 mismatch). NEVER RELEASE." -Encoding UTF8
  Write-Warning "TAMPERED payload for QA: $Tamper -> $target. Expected installer exit code 30."
}

<#
.SYNOPSIS
  Stages and verifies the offline installer payload (design v2 §2.1, §3, §5).

.DESCRIPTION
  Copies the pinned official DeepSeek Harness installer, the GitHub tag archive of the prebuilt plugin bundle,
  the orchestration scripts and the licenses into -OutDir, verifies every input, enforces the license set and
  writes payload-manifest.json. Downloads nothing: CI fetches inputs first and passes local paths. Fails on any
  mismatch. -PluginBundle must be the exact bytes of
  https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v<version>.tar.gz.

  -Tamper builds a deliberately broken payload for QA (W586). It runs only after every check passed, flips one
  byte in the chosen file AFTER payload-manifest.json is written, and marks the output directory with
  TAMPERED-FOR-QA.txt so it can never be mistaken for a release payload.

.EXAMPLE
  ./New-InstallerPayload.ps1 -DshInstaller C:\in\deepseek-harness-0.3.0-rc.5-win-x64.exe -ReleaseDir C:\in\release `
    -PluginBundle C:\in\bundle.tgz -DshLicense C:\in\LICENSE-DeepSeekHarness.txt `
    -NsisLicense C:\in\LICENSE-NSIS.txt -OutDir C:\out\payload
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$DshInstaller,
  [Parameter(Mandatory = $true)][string]$ReleaseDir,
  [Parameter(Mandatory = $true)][string]$PluginBundle,
  [Parameter(Mandatory = $true)][string]$DshLicense,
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

# 3. Prebuilt bundle: must be the self-contained distribution built from this release manifest.
$bundleName = Get-WerdenPluginBundleName -Version ([string]$release.version)
if (-not (Test-Path -LiteralPath $PluginBundle -PathType Leaf)) { Fail "plugin bundle is missing: $PluginBundle" }
$thirdParty = Join-Path ([IO.Path]::GetTempPath()) ('werden-third-party-' + [guid]::NewGuid().ToString('N') + '.txt')
$inspector = Join-Path $RepoRoot 'scripts\plugin-bundle-archive.mjs'
& node $inspector inspect --archive $PluginBundle --release-manifest (Join-Path $ReleaseDir 'release-manifest.json') --licenses $thirdParty | Out-Host
if ($LASTEXITCODE -ne 0) { Fail "plugin bundle verification failed (exit $LASTEXITCODE)" }
Write-Host "[PASS] plugin bundle matches release $($release.version)"

# 4. Licenses: every one present and non-empty, or the build fails (design v2 §5).
$licenseSources = [ordered]@{
  'LICENSE-WerdenScience.txt'  = (Join-Path $RepoRoot 'LICENSE')
  'LICENSE-DeepSeekHarness.txt' = $DshLicense
  'THIRD-PARTY-LICENSES.txt'   = $thirdParty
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
$dirs = 'dsh', 'plugins', 'scripts', 'licenses'
foreach ($d in $dirs) { [void](New-Item -ItemType Directory -Force -Path (Join-Path $OutDir $d)) }
Copy-Item -LiteralPath $DshInstaller -Destination (Join-Path $OutDir 'dsh')
$stagedBundle = Join-Path $OutDir "plugins\$bundleName"
Copy-Item -LiteralPath $PluginBundle -Destination $stagedBundle
Copy-Item -LiteralPath (Join-Path $ReleaseDir 'release-manifest.json') -Destination (Join-Path $OutDir 'plugins')
[IO.File]::WriteAllText((Join-Path $OutDir 'plugins\SHA256SUMS'), ('{0}  {1}' -f (Get-WerdenSha256Hex -Path $stagedBundle), $bundleName) + "`n")
foreach ($s in 'WerdenInstaller.psm1', 'Install-WerdenScience.ps1', 'Uninstall-WerdenScience.ps1', 'Clear-WerdenPayloadLinks.ps1') {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot "..\scripts\$s") -Destination (Join-Path $OutDir 'scripts')
}
Copy-Item -LiteralPath $PinsPath -Destination (Join-Path $OutDir 'pins.json')
foreach ($name in $licenseSources.Keys) {
  $src = $licenseSources[$name]
  if (-not (Test-Path -LiteralPath $src -PathType Leaf) -or (Get-Item -LiteralPath $src).Length -eq 0) { Fail "license file missing or empty: $name ($src)" }
  Copy-Item -LiteralPath $src -Destination (Join-Path $OutDir "licenses\$name")
}
Remove-Item -LiteralPath $thirdParty -Force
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
[void](Assert-WerdenPluginBundle -PluginDir (Join-Path $OutDir 'plugins'))
Assert-WerdenOfficialInstaller -Path (Join-Path $OutDir ("dsh\" + $pins.dsh.file)) -Pin $pins.dsh
Write-Host ("[PASS] payload staged: {0:N0} bytes, {1} files in manifest" -f $total, $files.Count)

# 9. QA bad-package switch.
if ($Tamper -ne 'none') {
  $target = switch ($Tamper) {
    'dsh-installer' { Join-Path $OutDir ("dsh\" + $pins.dsh.file) }
    'plugin-tgz'    { $stagedBundle }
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

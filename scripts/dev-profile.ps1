# Werden-Science local development profile manager (PowerShell 5.1+ compatible, pure ASCII on purpose).
# Usage:
#   dev-profile.cmd start   [-Profile <name>] [-Port auto|<n>] [-DataMode dev|copy|main] [-Fast] [-NoBuild] [-NoOpen]
#   dev-profile.cmd stop    [-Profile <name>]
#   dev-profile.cmd status  [-Profile <name>]
#   dev-profile.cmd doctor  [-Profile <name>] [-Port auto|<n>]
#   dev-profile.cmd clean   [-Profile <name>]
#   dev-profile.cmd exec -- <command> [args...]
#
# Profiles: the main instance uses "werden-dev" (port 3188 by default).
# Each worktree / Bot should use "werden-dev-<name>" (auto port 3190-3299).
# This script is the only supported entry for starting the local web workbench.

$ErrorActionPreference = "Stop"

# Parse raw $args manually (no param block / CmdletBinding): this keeps
# `exec -- pnpm -v` and other child-command flags intact for the wrapper.
$RawArgs = @()
if ($args) { $RawArgs = @($args) }
$Action = "start"
$DataMode = "dev"
$Profile = "werden-dev"
$Port = "auto"
$Fast = $false
$NoBuild = $false
$NoOpen = $false
$Rest = @()
$argIndex = 0
if ($RawArgs.Count -gt 0 -and (-not ([string]$RawArgs[0]).StartsWith("-"))) {
  $Action = [string]$RawArgs[0]
  $argIndex = 1
}
while ($argIndex -lt $RawArgs.Count) {
  $arg = [string]$RawArgs[$argIndex]
  if ($arg -eq "--" -and $Action -eq "exec") {
    $argIndex++
    while ($argIndex -lt $RawArgs.Count) {
      $Rest += [string]$RawArgs[$argIndex]
      $argIndex++
    }
    break
  }
  $lower = $arg.ToLowerInvariant()
  if ($lower -eq "-fast") { $Fast = $true; $argIndex++; continue }
  if ($lower -eq "-nobuild") { $NoBuild = $true; $argIndex++; continue }
  if ($lower -eq "-noopen") { $NoOpen = $true; $argIndex++; continue }
  if ($lower -eq "-profile" -or $lower -eq "-datamode" -or $lower -eq "-port") {
    if ($argIndex + 1 -ge $RawArgs.Count) { throw ("Missing value for " + $arg) }
    $value = [string]$RawArgs[$argIndex + 1]
    if ($lower -eq "-profile") { $Profile = $value }
    elseif ($lower -eq "-datamode") { $DataMode = $value }
    else { $Port = $value }
    $argIndex += 2
    continue
  }
  if ($Action -eq "exec") { $Rest += $arg; $argIndex++; continue }
  throw ("Unknown argument: " + $arg + ". Use: dev-profile.cmd start|stop|status|doctor|clean|exec [-Profile <name>] [-Port auto|<n>]")
}
$validActions = @("start", "clean", "stop", "status", "doctor", "exec")
if ($validActions -notcontains $Action) {
  throw ("Unknown action '" + $Action + "'. Use start|stop|status|doctor|clean|exec.")
}
$validDataModes = @("dev", "copy", "main")
if ($validDataModes -notcontains $DataMode) {
  throw ("Invalid -DataMode '" + $DataMode + "'. Use dev, copy or main.")
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$DevEnvScript = Join-Path $PSScriptRoot "dev-env.mjs"
$DshHome = if ($env:DSH_HOME) { [IO.Path]::GetFullPath($env:DSH_HOME) } else { Join-Path $env:USERPROFILE ".dsh" }
$ProfileRoot = Join-Path $DshHome "profiles"
$MainDataRoot = Join-Path $env:USERPROFILE "WerdenScience"
$script:Toolchain = $null
$script:DesktopDshVersion = $null
$script:DoctorFailures = 0
$script:DoctorWarnings = 0

function Test-ValidProfileName([string]$Name) {
  return ($Name -match '^werden-dev(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?$')
}

if (-not (Test-ValidProfileName $Profile)) {
  throw ("Invalid -Profile '" + $Profile + "'. Use 'werden-dev' for the main instance or 'werden-dev-<worktree-name>' (lowercase ASCII letters, digits and hyphens only).")
}
$IsMainProfile = ($Profile -eq "werden-dev")
if (-not $IsMainProfile -and $DataMode -ne "dev") {
  throw ("-DataMode " + $DataMode + " is only allowed for the main profile 'werden-dev'. Worktree profiles must use -DataMode dev.")
}
$DevProfileDir = Join-Path $ProfileRoot $Profile

function Find-DshToolchain {
  $desktopRoot = if ($env:WERDEN_DSH_DESKTOP_ROOT) {
    [IO.Path]::GetFullPath($env:WERDEN_DSH_DESKTOP_ROOT)
  } else {
    Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness"
  }
  $depsRoot = Join-Path $desktopRoot "resources\runtime\primary-runtime\dependencies"
  $nodeDir = Join-Path $depsRoot "node\bin"
  $nodeExe = Join-Path $nodeDir "node.exe"
  $pnpmMjs = Join-Path $depsRoot "pnpm\bin\pnpm.mjs"
  $electronExe = Join-Path $desktopRoot "DeepSeek Harness.exe"
  $dshCliDir = Join-Path $desktopRoot "resources\runtime\cli\bin"
  $dshCmd = Join-Path $dshCliDir "dsh.cmd"
  $appAsar = Join-Path $desktopRoot "resources\app.asar"
  $hostCli = Join-Path $desktopRoot "resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js"

  $missing = @()
  if (-not (Test-Path -LiteralPath $electronExe)) { $missing += "DeepSeek Harness.exe" }
  if (-not (Test-Path -LiteralPath $appAsar)) { $missing += "resources\app.asar" }
  if (-not (Test-Path -LiteralPath $nodeExe)) { $missing += "resources\runtime\primary-runtime\dependencies\node\bin\node.exe" }
  if (-not (Test-Path -LiteralPath $pnpmMjs)) { $missing += "resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs" }
  if (-not (Test-Path -LiteralPath $dshCmd)) { $missing += "resources\runtime\cli\bin\dsh.cmd" }
  if ($missing.Count -gt 0) {
    throw ("DSH Desktop toolchain not found under '" + $desktopRoot + "' (missing: " + ($missing -join ", ") + "). Install or update the official DeepSeek Harness Desktop, or set WERDEN_DSH_DESKTOP_ROOT. Run 'scripts\dev-profile.cmd doctor' for a full check.")
  }
  return @{
    DesktopRoot = $desktopRoot
    NodeDir = $nodeDir
    NodeExe = $nodeExe
    PnpmMjs = $pnpmMjs
    ElectronExe = $electronExe
    DshCliDir = $dshCliDir
    DshCmd = $dshCmd
    HostCli = $hostCli
    AppAsar = $appAsar
  }
}

function Get-RepoHeadShort {
  try {
    $out = & git -C $RepoRoot rev-parse --short HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $out) { return ([string]$out).Trim() }
  } catch {}
  return "unknown"
}

function Get-DesktopDshVersion($Toolchain) {
  if ($script:DesktopDshVersion) { return $script:DesktopDshVersion }
  $oldEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $output = (& $Toolchain.DshCmd --version 2>&1 | Out-String)
  $code = $LASTEXITCODE
  $ErrorActionPreference = $oldEap
  if ($code -ne 0) {
    throw ("DSH Desktop CLI 'dsh --version' failed with exit code " + $code + ". Update the official DeepSeek Harness Desktop and retry.")
  }
  $m = [regex]::Match($output, "(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)")
  if (-not $m.Success) {
    throw "Could not parse a SemVer version from 'dsh --version' output. Update the official DeepSeek Harness Desktop and retry."
  }
  $script:DesktopDshVersion = $m.Groups[1].Value
  return $script:DesktopDshVersion
}

function Assert-ToolchainCompatible($Toolchain) {
  $nodeVersion = (& $Toolchain.NodeExe -v 2>&1 | Out-String).Trim()
  $nodeOut = (& $Toolchain.NodeExe $DevEnvScript check-node --version $nodeVersion --root $RepoRoot 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) {
    throw ("DSH bundled Node is not usable: " + $nodeOut)
  }
  $dshVersion = Get-DesktopDshVersion $Toolchain
  $dshOut = (& $Toolchain.NodeExe $DevEnvScript check-dsh --version $dshVersion --root $RepoRoot 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) {
    throw ("DSH Desktop host is not compatible with this repository: " + $dshOut)
  }
  return @{ NodeVersion = $nodeVersion; DshVersion = $dshVersion }
}

function Get-FileSha256Hex([string]$Path) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $stream = [System.IO.File]::OpenRead($Path)
    try { $bytes = $sha.ComputeHash($stream) } finally { $stream.Dispose() }
    return ([BitConverter]::ToString($bytes) -replace '-', '')
  } finally {
    $sha.Dispose()
  }
}

function Invoke-BuildIfNeeded($Toolchain, [bool]$SkipBuild, [bool]$FastMode) {
  $modulesYaml = Join-Path $RepoRoot "node_modules\.modules.yaml"
  $tsdownBin = Join-Path $RepoRoot "node_modules\.bin\tsdown.CMD"
  $lockFile = Join-Path $RepoRoot "pnpm-lock.yaml"
  $hashStamp = Join-Path $RepoRoot "node_modules\.werden-dev-locksha256"

  $oldPath = $env:PATH
  $env:PATH = $Toolchain.NodeDir + ";" + $env:PATH
  try {
    $needInstall = $false
    if (-not (Test-Path -LiteralPath $modulesYaml) -or -not (Test-Path -LiteralPath $tsdownBin)) {
      $needInstall = $true
    } else {
      $hash = Get-FileSha256Hex $lockFile
      $oldHash = ""
      if (Test-Path -LiteralPath $hashStamp) { $oldHash = (Get-Content -LiteralPath $hashStamp -Raw).Trim() }
      if ($hash -ne $oldHash) { $needInstall = $true }
    }
    if ($needInstall -and -not $SkipBuild) {
      Write-Host "[1/5] pnpm-lock.yaml changed or dependencies missing -> running pnpm install --frozen-lockfile ..."
      & $Toolchain.NodeExe $Toolchain.PnpmMjs install --frozen-lockfile --reporter=append-only
      if ($LASTEXITCODE -ne 0) { throw "pnpm install failed with exit code $LASTEXITCODE" }
      $hash = Get-FileSha256Hex $lockFile
      Set-Content -LiteralPath $hashStamp -Value $hash -Encoding ASCII
    } else {
      Write-Host "[1/5] Dependencies unchanged -> skip pnpm install."
    }

    if (-not $SkipBuild) {
      if ($FastMode) {
        Write-Host "[2/5] Fast build (tsdown + client bundles, skip typecheck) ..."
        & $Toolchain.NodeExe $Toolchain.PnpmMjs exec tsdown
        if ($LASTEXITCODE -ne 0) { throw "tsdown failed with exit code $LASTEXITCODE" }
        & $Toolchain.NodeExe (Join-Path $RepoRoot "scripts\build-client-bundles.mjs")
        if ($LASTEXITCODE -ne 0) { throw "client bundles build failed with exit code $LASTEXITCODE" }
      } else {
        Write-Host "[2/5] Full build (typecheck + tsdown + client bundles) ..."
        & $Toolchain.NodeExe $Toolchain.PnpmMjs run build
        if ($LASTEXITCODE -ne 0) { throw "pnpm run build failed with exit code $LASTEXITCODE" }
      }
    } else {
      Write-Host "[2/5] -NoBuild specified -> skip build."
    }
  } finally {
    $env:PATH = $oldPath
  }
}

function Remove-DirViaCmd([string]$PathToRemove) {
  if (-not (Test-Path -LiteralPath $PathToRemove)) { return }
  # cmd rmdir removes junctions themselves without following their targets.
  $full = [IO.Path]::GetFullPath($PathToRemove)
  & cmd.exe /c "rd /s /q `"$full`""
  if (Test-Path -LiteralPath $full) {
    & attrib.exe -R "$full\*" /S /D 2>$null
    & cmd.exe /c "rd /s /q `"$full`""
  }
  if (Test-Path -LiteralPath $full) {
    throw "Failed to remove directory: $full"
  }
}

function Get-BundleWorkspacePackages {
  $map = @{}
  $pattern = Join-Path $RepoRoot "packages\*\*\package.json"
  foreach ($pj in (Get-ChildItem -Path $pattern -File -ErrorAction Stop)) {
    $json = Get-Content -LiteralPath $pj.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    $name = [string]$json.name
    if ($name.StartsWith("@werden-science/")) {
      $map[$name] = $pj.DirectoryName
    }
  }
  $bundlePkgPath = Join-Path $RepoRoot "packages\bundle\science\package.json"
  $bundlePkg = Get-Content -LiteralPath $bundlePkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($prop in $bundlePkg.dependencies.PSObject.Properties) {
    if ($prop.Name.StartsWith("@werden-science/")) {
      if (-not $map.ContainsKey($prop.Name)) {
        throw "Bundle dependency $($prop.Name) has no matching workspace package.json under packages/*/*"
      }
    }
  }
  if (-not $map.ContainsKey("@werden-science/dsh-science")) {
    throw "Bundle package @werden-science/dsh-science not found in workspace scan"
  }
  $wanted = @($map.Keys)
  if ($wanted.Count -lt 1) { throw "No @werden-science/* packages found in workspace scan" }
  return @{ Map = $map; Wanted = $wanted }
}

function Get-DataRootForMode([string]$Mode) {
  if ($Mode -eq "main") { return $MainDataRoot }
  return (Join-Path $DevProfileDir "science-data")
}

function Ensure-DevProfileFiles([string]$Mode) {
  if (-not (Test-Path -LiteralPath $DevProfileDir)) {
    New-Item -ItemType Directory -Path $DevProfileDir -Force | Out-Null
  }
  $info = Get-BundleWorkspacePackages
  $map = $info.Map
  $wanted = $info.Wanted

  $scopeDir = Join-Path $DevProfileDir "node_modules\@werden-science"
  if (Test-Path -LiteralPath $scopeDir) {
    foreach ($child in (Get-ChildItem -LiteralPath $scopeDir -Directory -Force -ErrorAction SilentlyContinue)) {
      $pkgName = "@werden-science/" + $child.Name
      if ($wanted -notcontains $pkgName) {
        Remove-DirViaCmd $child.FullName
      }
    }
  } else {
    New-Item -ItemType Directory -Path $scopeDir -Force | Out-Null
  }

  $depsObj = [ordered]@{}
  foreach ($pkgName in ($wanted | Sort-Object)) {
    $target = $map[$pkgName]
    $short = $pkgName.Split("/")[1]
    $link = Join-Path $scopeDir $short
    $expectedReal = [IO.Path]::GetFullPath($target)
    $needRelink = $true
    if (Test-Path -LiteralPath $link) {
      $item = Get-Item -LiteralPath $link -Force
      $isLink = (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)
      $real = $null
      try { $real = (Resolve-Path -LiteralPath $link).ProviderPath } catch {}
      if ($isLink -and $real -and ([IO.Path]::GetFullPath($real) -eq $expectedReal)) {
        if (Test-Path -LiteralPath (Join-Path $link "package.json")) { $needRelink = $false }
      }
    }
    if ($needRelink) {
      if (Test-Path -LiteralPath $link) { Remove-DirViaCmd $link }
      New-Item -ItemType Junction -Path $link -Target $target | Out-Null
    }
    if (-not (Test-Path -LiteralPath (Join-Path $link "package.json"))) {
      throw "Junction verification failed for $pkgName -> $link"
    }
    $depsObj[$pkgName] = "link:" + ($target -replace "\\", "/")
  }

  if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "packages\bundle\science\package.json"))) {
    throw "Workspace bundle package.json missing after junction sync! Aborting."
  }

  $manifest = [ordered]@{
    name = "dsh-profile-$Profile"
    private = $true
    dependencies = $depsObj
    dsh = [ordered]@{
      profile = [ordered]@{
        bundles = @("@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@werden-science/dsh-science")
      }
    }
  }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText((Join-Path $DevProfileDir "package.json"), ($manifest | ConvertTo-Json -Depth 8), $utf8NoBom)
  [IO.File]::WriteAllText((Join-Path $DevProfileDir "cordis.yml"), "[]`n", $utf8NoBom)

  $dataRoot = (Get-DataRootForMode $Mode) -replace "\\", "/"
  $patch = @(
    "- id: werden-workspace"
    "  config:"
    "    dataRoot: '$dataRoot'"
    "- id: werden-literature"
    "  config:"
    "    allowCloudUpload: false"
    ""
  ) -join "`r`n"
  [IO.File]::WriteAllText((Join-Path $DevProfileDir "cordis.patch.yml"), $patch, $utf8NoBom)
  Write-Host ("      Linked " + $wanted.Count + " workspace packages -> $scopeDir")
}

function Get-ProfileCommandPattern([string]$ProfileName) {
  $esc = [regex]::Escape($ProfileName)
  return ('--profile(?:\s+|=)"?' + $esc + '"?(\s|"|$)')
}

function Get-DevProcessIds {
  $pattern = Get-ProfileCommandPattern $Profile
  $ids = @()
  $procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
  foreach ($p in $procs) {
    $cl = [string]$p.CommandLine
    if ($cl -and ($cl -match $pattern)) {
      if ($ids -notcontains [int]$p.ProcessId) { $ids += [int]$p.ProcessId }
    }
  }
  $stateFile = Join-Path $DevProfileDir "dev-instance.json"
  if (Test-Path -LiteralPath $stateFile) {
    try {
      $st = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($pidVal in @($st.Pids)) {
        $pidInt = [int]$pidVal
        if ($ids -contains $pidInt) { continue }
        $wmi = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $pidInt) -ErrorAction SilentlyContinue
        if ($wmi -and ([string]$wmi.CommandLine -match $pattern)) { $ids += $pidInt }
      }
    } catch {}
  }
  return $ids
}

function Stop-DevInstance {
  $ids = @(Get-DevProcessIds)
  foreach ($idVal in $ids) {
    & taskkill.exe /PID $idVal /T /F 2>$null | Out-Null
  }
  if ($ids.Count -gt 0) {
    Start-Sleep -Seconds 3
    $left = @(Get-DevProcessIds)
    if ($left.Count -gt 0) {
      throw ("Failed to stop profile '" + $Profile + "' processes: " + ($left -join ", "))
    }
    Write-Host ("      Stopped previous dev instance for profile " + $Profile + " PIDs: " + ($ids -join ", "))
  }
  $stateFile = Join-Path $DevProfileDir "dev-instance.json"
  if (Test-Path -LiteralPath $stateFile) { Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue }
}

function Get-PortOwnerPid([int]$PortNumber) {
  $conn = Get-NetTCPConnection -LocalPort $PortNumber -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return $null
}

function Get-ProcessProfileName([int]$ProcessId) {
  $wmi = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $ProcessId) -ErrorAction SilentlyContinue
  if (-not $wmi) { return $null }
  $m = [regex]::Match([string]$wmi.CommandLine, '--profile(?:\s+|=)"?([^\s"]+)"?')
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}

function Get-PortOwnerLabel([int]$ProcessId) {
  $wmi = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $ProcessId) -ErrorAction SilentlyContinue
  if (-not $wmi) { return ("PID " + $ProcessId) }
  $label = "PID " + $ProcessId + " (" + $wmi.Name
  $ownerProfile = Get-ProcessProfileName $ProcessId
  if ($ownerProfile) { $label += ", profile " + $ownerProfile }
  return ($label + ")")
}

function Resolve-TargetPort {
  if ($Port -eq "auto") {
    if ($IsMainProfile) {
      $owner = Get-PortOwnerPid 3188
      if ($null -ne $owner) {
        throw ("Port 3188 for profile 'werden-dev' is already in use by " + (Get-PortOwnerLabel $owner) + ". Stop that process or pass -Port <free-port>; other profiles use 3190-3299 automatically.")
      }
      return 3188
    }
    foreach ($candidate in 3190..3299) {
      if ($null -eq (Get-PortOwnerPid $candidate)) { return $candidate }
    }
    throw ("No free TCP port in 3190-3299 for profile '" + $Profile + "'. Stop an unused dev instance and retry.")
  }

  $portNum = 0
  if (-not [int]::TryParse($Port, [ref]$portNum) -or $portNum -lt 1024 -or $portNum -gt 65535) {
    throw ("Invalid -Port '" + $Port + "'. Use 'auto' or a port number between 1024 and 65535.")
  }
  if (-not $IsMainProfile -and $portNum -eq 3188) {
    throw "Port 3188 is reserved for the main profile 'werden-dev'. Other profiles use 3190-3299 (or -Port auto)."
  }
  $owner = Get-PortOwnerPid $portNum
  if ($null -ne $owner) {
    throw ("Port " + $portNum + " is already in use by " + (Get-PortOwnerLabel $owner) + ". Choose another -Port or use 'auto'. Other profiles are never stopped automatically.")
  }
  return $portNum
}

function Invoke-MainSnapshotCopy {
  $srcRoot = $MainDataRoot
  $srcDb = Join-Path $srcRoot ".werden\werden.db"
  if (-not (Test-Path -LiteralPath $srcDb)) {
    throw "Main data root database not found: $srcDb"
  }
  $destRoot = Join-Path $DevProfileDir "science-data"
  New-Item -ItemType Directory -Path $destRoot -Force | Out-Null

  $tmpDir = Join-Path $DevProfileDir (".snapshot-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null
  try {
    $tmpDb = Join-Path $tmpDir "werden.db"
    $js = @'
const { DatabaseSync } = require("node:sqlite");
const src = process.argv[1];
const dst = process.argv[2];
const db = new DatabaseSync(src, { readOnly: true });
db.exec("VACUUM INTO '" + dst.replace(/'/g, "''") + "'");
db.close();
'@
    & $script:Toolchain.NodeExe -e $js $srcDb $tmpDb
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $tmpDb)) {
      throw "SQLite online snapshot (VACUUM INTO) failed."
    }

    $srcWerden = Join-Path $srcRoot ".werden"
    $destWerden = Join-Path $destRoot ".werden"
    New-Item -ItemType Directory -Path $destWerden -Force | Out-Null
    foreach ($f in (Get-ChildItem -LiteralPath $srcWerden -File -ErrorAction SilentlyContinue)) {
      $fn = $f.Name
      if ($fn -eq "werden.db" -or $fn -like "werden.db-*" -or $fn -like "werden.db.writer*" -or $fn -like "*.tmp") { continue }
      Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $destWerden $fn) -Force -ErrorAction SilentlyContinue
    }
    foreach ($dirName in @("library", "objects", "topics", "skills", "working", "agents", "dossier", "indexes")) {
      $sDir = Join-Path $srcRoot $dirName
      if (-not (Test-Path -LiteralPath $sDir)) { continue }
      $dDir = Join-Path $destRoot $dirName
      & robocopy.exe $sDir $dDir /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NC /NS /NP | Out-Null
      if ($LASTEXITCODE -ge 8) {
        throw "robocopy failed for $dirName (exit code $LASTEXITCODE)"
      }
    }

    foreach ($suffix in @("", "-wal", "-shm", "-journal")) {
      $p = Join-Path $destWerden ("werden.db" + $suffix)
      if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue }
    }
    Copy-Item -LiteralPath $tmpDb -Destination (Join-Path $destWerden "werden.db") -Force
    Write-Host "      Snapshot copied from main data root into dev data root."
  } finally {
    Remove-DirViaCmd $tmpDir
  }
}

function Test-MainDataRootLockFree {
  $writerFile = Join-Path $MainDataRoot ".werden\werden.db.writer"
  if (-not (Test-Path -LiteralPath $writerFile)) { return $true }
  $js = @'
const { DatabaseSync } = require("node:sqlite");
const p = process.argv[1];
try {
  const db = new DatabaseSync(p);
  db.exec("BEGIN EXCLUSIVE");
  db.exec("ROLLBACK");
  db.close();
  process.exit(0);
} catch (e) {
  process.exit(2);
}
'@
  & $script:Toolchain.NodeExe -e $js $writerFile 2>$null
  return ($LASTEXITCODE -eq 0)
}

function Apply-DataMode([string]$Mode) {
  $destData = Join-Path $DevProfileDir "science-data"
  if ($Mode -eq "dev") {
    New-Item -ItemType Directory -Path $destData -Force | Out-Null
    return
  }
  if ($Mode -eq "copy") {
    try {
      Invoke-MainSnapshotCopy
    } catch {
      Write-Warning ("DataMode copy failed (" + $_.Exception.Message + "); continuing with existing dev data.")
    }
    return
  }
  if ($Mode -eq "main") {
    if (-not (Test-MainDataRootLockFree)) {
      throw "Main data root $MainDataRoot is locked by another running instance. Stop it first or use -DataMode dev/copy."
    }
    return
  }
}

function Start-DevWebHost($Toolchain, [int]$PortNumber) {
  $outLog = Join-Path $DevProfileDir "web.out.log"
  $errLog = Join-Path $DevProfileDir "web.err.log"
  $runCmd = Join-Path $DevProfileDir "run-dev.cmd"

  $exePath = $Toolchain.ElectronExe
  $cliPath = $Toolchain.HostCli
  $nodeBin = $Toolchain.NodeDir

  foreach ($checkPath in @($DshHome, $exePath, $cliPath, $nodeBin, $outLog, $errLog, $runCmd)) {
    if ($checkPath -match '[^\x00-\x7F]') {
      throw ("The launcher batch file cannot safely carry non-ASCII paths ('" + $checkPath + "'). Use an ASCII DSH_HOME (default: " + (Join-Path $env:USERPROFILE '.dsh') + ") and an ASCII Desktop/checkout path, then retry.")
    }
  }

  $lines = @(
    "@echo off",
    "set ELECTRON_RUN_AS_NODE=1",
    ('set "DSH_HOME=' + $DshHome + '"'),
    'set "DSH_PROFILE="',
    ('set "PATH=' + $nodeBin + ';%PATH%"'),
    ('"' + $exePath + '" --expose-internals "' + $cliPath + '" --profile ' + $Profile + ' --no-open --port ' + $PortNumber + ' 1>"' + $outLog + '" 2>"' + $errLog + '"'),
    ""
  )
  $ascii = [System.Text.Encoding]::ASCII
  [IO.File]::WriteAllText($runCmd, ($lines -join "`r`n"), $ascii)

  if (Test-Path -LiteralPath $outLog) { Remove-Item -LiteralPath $outLog -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $errLog) { Remove-Item -LiteralPath $errLog -Force -ErrorAction SilentlyContinue }

  $cmdLine = "cmd.exe /c `"" + $runCmd + "`""
  $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmdLine; CurrentDirectory = $RepoRoot }
  if ($res.ReturnValue -ne 0) {
    throw "Win32_Process.Create failed with ReturnValue=$($res.ReturnValue)"
  }
  try {
    Write-Host ("[4/5] Launch requested via WMI for profile " + $Profile + ", launcher PID=" + $res.ProcessId + ", waiting for dsh web URL ...")

    $tokenUrl = $null
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ($sw.Elapsed.TotalSeconds -lt 120) {
      Start-Sleep -Seconds 2
      $outText = ""
      if (Test-Path -LiteralPath $outLog) { $outText = Get-Content -LiteralPath $outLog -Raw -Encoding UTF8 -ErrorAction SilentlyContinue }
      if ($outText -match "(?m)^dsh web:\s*(\S+\?token=\S+)\s*$") {
        $tokenUrl = $Matches[1].Trim()
        Start-Sleep -Seconds 8
        break
      }
    }
    if (-not $tokenUrl) {
      Write-Host "=== web.out.log tail ==="
      if (Test-Path -LiteralPath $outLog) { Get-Content -LiteralPath $outLog -Tail 30 }
      Write-Host "=== web.err.log tail ==="
      if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog -Tail 40 }
      throw "Host did not print tokenized dsh web URL within 120s."
    }

    $errText = ""
    if (Test-Path -LiteralPath $errLog) { $errText = Get-Content -LiteralPath $errLog -Raw -Encoding UTF8 -ErrorAction SilentlyContinue }
    $badLines = @()
    foreach ($line in ($errText -split "`n")) {
      if ($line -match "skipping profile bundle|disabling profile plugin|STORAGE_CONFLICT|STORAGE_UNAVAILABLE") {
        $badLines += $line.Trim()
      }
    }
    if ($badLines.Count -gt 0) {
      Write-Host "Plugin/bundle load failures detected:" -ForegroundColor Red
      $badLines | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
      throw "Dev host started with skipped bundles/plugins; refusing to report success."
    }

    $listenerPid = Get-PortOwnerPid $PortNumber
    $pids = @(Get-DevProcessIds)
    if ($null -ne $listenerPid -and $pids -notcontains $listenerPid) { $pids += $listenerPid }
    $state = [ordered]@{
      Profile = $Profile
      RepoRoot = $RepoRoot
      Commit = (Get-RepoHeadShort)
      Port = $PortNumber
      Pid = $listenerPid
      Pids = $pids
      Url = "http://127.0.0.1:$PortNumber/"
      DataMode = $DataMode
      StartedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $DevProfileDir "dev-instance.json"), ($state | ConvertTo-Json -Depth 5), $utf8NoBom)

    Write-Host ("[5/5] Dev instance ready for profile " + $Profile + " at http://127.0.0.1:" + $PortNumber + "/ (PID=" + $listenerPid + ")")
    Write-Host ("      State: " + (Join-Path $DevProfileDir "dev-instance.json"))
    Write-Host ("      Logs : " + $outLog)
    if (-not $NoOpen) {
      Write-Host "      Opening default browser with fresh login token in a new tab ..."
      Start-Process $tokenUrl
    } else {
      Write-Host "      -NoOpen specified -> browser not opened. Read the tokenized URL from web.out.log."
    }
  } catch {
    Stop-DevInstance
    throw
  }
}

function Invoke-CleanProfiles {
  if (-not (Test-Path -LiteralPath $ProfileRoot)) { throw "Profile root not found: $ProfileRoot" }
  $resolvedRoot = (Resolve-Path -LiteralPath $ProfileRoot).ProviderPath
  $expectedRoot = [IO.Path]::GetFullPath($ProfileRoot)
  if ($resolvedRoot -ne $expectedRoot) { throw "Profile root path mismatch; refusing clean." }

  # Non-destructive by design: never delete user profile directories or files.
  # Deprecated entries (e.g. %USERPROFILE%\dshweb\run.cmd and the old web profile)
  # are left untouched; deleting them is the user's decision.
  $names = @(Get-ChildItem -LiteralPath $resolvedRoot -Directory -Force | Sort-Object Name | ForEach-Object { $_.Name })
  foreach ($name in $names) {
    Write-Host "  [KEEP]    $name"
  }
  Write-Host ("Clean finished. Kept " + $names.Count + " profile directories; no user files were deleted.")
}

function Show-Status {
  Write-Host ("Profile         : " + $Profile)
  Write-Host ("DSH_HOME        : " + $DshHome)
  Write-Host ("Profile dir     : " + $DevProfileDir)
  $ids = @(Get-DevProcessIds)
  Write-Host ("Dev processes   : " + $(if ($ids.Count -gt 0) { $ids -join ", " } else { "none" }))
  $stateFile = Join-Path $DevProfileDir "dev-instance.json"
  if (Test-Path -LiteralPath $stateFile) {
    $raw = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8
    $st = $raw | ConvertFrom-Json
    Write-Output $raw
    if ($st.Port) {
      $owner = Get-PortOwnerPid ([int]$st.Port)
      if ($owner) {
        Write-Host ("Port " + [int]$st.Port + " owner: " + (Get-PortOwnerLabel $owner))
      } else {
        Write-Host ("Port " + [int]$st.Port + " owner: none (stale dev-instance.json; run stop to clean up)")
      }
    }
  } else {
    Write-Host "Dev instance    : not running (no dev-instance.json)"
  }
  $children = @(Get-ChildItem -LiteralPath $ProfileRoot -Directory -Force -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
  Write-Host ("Profiles on disk: " + ($children -join ", "))
}

function Write-DoctorCheck([bool]$Passed, [string]$Label, [string]$Detail, [string]$Fix = "", [bool]$WarnOnly = $false) {
  $tag = if ($Passed) { "PASS" } elseif ($WarnOnly) { "WARN" } else { "FAIL" }
  Write-Host ("[" + $tag + "] " + $Label + " - " + $Detail)
  if (-not $Passed -and $Fix) { Write-Host ("       fix: " + $Fix) }
  if (-not $Passed) {
    if ($WarnOnly) { $script:DoctorWarnings++ } else { $script:DoctorFailures++ }
  }
}

function Get-EnvVarNames([string]$Path) {
  $names = @()
  if (-not (Test-Path -LiteralPath $Path)) { return $names }
  foreach ($line in (Get-Content -LiteralPath $Path -Encoding UTF8 -ErrorAction SilentlyContinue)) {
    if ($line -match '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=') {
      $name = $Matches[1]
      if ($names -notcontains $name) { $names += $name }
    }
  }
  return $names
}

function Invoke-Doctor {
  Write-Host ("Doctor: profile=" + $Profile + " port=" + $Port + " repo=" + $RepoRoot)
  Write-Host ""

  # 1. DSH Desktop + bundled Node/pnpm + engine checks
  $tc = $null
  $nodeVer = "unknown"
  $pnpmVer = "unknown"
  $dshVer = "unknown"
  try {
    $tc = Find-DshToolchain
    Write-DoctorCheck $true "DSH Desktop" ("found at " + $tc.DesktopRoot)
  } catch {
    Write-DoctorCheck $false "DSH Desktop" $_.Exception.Message "Install/update the official DeepSeek Harness Desktop, or set WERDEN_DSH_DESKTOP_ROOT, then rerun scripts\dev-profile.cmd doctor."
  }
  if ($tc) {
    try { $nodeVer = (& $tc.NodeExe -v 2>&1 | Out-String).Trim() } catch { Write-DoctorCheck $false "Bundled Node" ("failed to run " + $tc.NodeExe + ": " + $_.Exception.Message) "Reinstall the official DeepSeek Harness Desktop." }
    try {
      $oldEap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
      $pnpmVer = (& $tc.NodeExe $tc.PnpmMjs -v 2>&1 | Out-String).Trim()
      $ErrorActionPreference = $oldEap
    } catch { Write-DoctorCheck $false "Bundled pnpm" ("failed to run " + $tc.PnpmMjs + ": " + $_.Exception.Message) "Reinstall the official DeepSeek Harness Desktop." }
    try { $dshVer = Get-DesktopDshVersion $tc } catch { Write-DoctorCheck $false "Desktop version" $_.Exception.Message "Update the official DeepSeek Harness Desktop." }
    Write-DoctorCheck $true "Bundled toolchain" ("node=" + $nodeVer + "; pnpm=" + $pnpmVer + "; dsh=" + $dshVer)
    try {
      $nodeOut = (& $tc.NodeExe $DevEnvScript check-node --version $nodeVer --root $RepoRoot 2>&1 | Out-String).Trim()
      Write-DoctorCheck ($LASTEXITCODE -eq 0) "Node engine" $nodeOut "Update DSH Desktop so its bundled Node satisfies engines.node, or fix WERDEN_DSH_DESKTOP_ROOT."
      $dshOut = (& $tc.NodeExe $DevEnvScript check-dsh --version $dshVer --root $RepoRoot 2>&1 | Out-String).Trim()
      Write-DoctorCheck ($LASTEXITCODE -eq 0) "DSH Desktop engine" $dshOut "Update the official DeepSeek Harness Desktop to a release inside bundle engines.dsh (or set WERDEN_DSH_DESKTOP_ROOT)."
    } catch {
      Write-DoctorCheck $false "Engine checks" $_.Exception.Message "Ensure scripts\dev-env.mjs and package.json engines are intact."
    }
  }

  # 2. Repository / worktree / branch freshness
  $branch = (& git -C $RepoRoot rev-parse --abbrev-ref HEAD 2>$null | Out-String).Trim()
  $head = (& git -C $RepoRoot rev-parse --short HEAD 2>$null | Out-String).Trim()
  $detail = "path=" + $RepoRoot + "; branch=" + $branch + "; head=" + $head
  Write-DoctorCheck $true "Repository" $detail
  $originMain = (& git -C $RepoRoot rev-parse --verify --quiet origin/main 2>$null | Out-String).Trim()
  if ($originMain) {
    $behindText = (& git -C $RepoRoot rev-list --count "HEAD..origin/main" 2>$null | Out-String).Trim()
    $behind = 0
    if (-not [int]::TryParse($behindText, [ref]$behind)) { $behind = 0 }
    if ($behind -gt 0) {
      Write-DoctorCheck $false "Behind origin/main" ($behind.ToString() + " commit(s) behind local origin/main (cached ref; run git fetch to refresh)") ("git -C `"" + $RepoRoot + "`" fetch origin; git -C `"" + $RepoRoot + "`" merge --ff-only origin/main") $true
    } else {
      Write-DoctorCheck $true "Behind origin/main" "0 commits behind local origin/main (cached ref; run git fetch to refresh)"
    }
  } else {
    Write-DoctorCheck $true "Behind origin/main" "origin/main ref not present (no remote or not fetched)"
  }

  # 3. Dependencies / lock hash / build
  $modulesYaml = Join-Path $RepoRoot "node_modules\.modules.yaml"
  $tsdownBin = Join-Path $RepoRoot "node_modules\.bin\tsdown.CMD"
  $hasModules = (Test-Path -LiteralPath $modulesYaml) -and (Test-Path -LiteralPath $tsdownBin)
  Write-DoctorCheck $hasModules "node_modules" $(if ($hasModules) { "present" } else { "missing ($modulesYaml / tsdown.CMD)" }) "scripts\dev-run.cmd pnpm install --frozen-lockfile"
  if ($hasModules) {
    $lockFile = Join-Path $RepoRoot "pnpm-lock.yaml"
    $stampFile = Join-Path $RepoRoot "node_modules\.werden-dev-locksha256"
    $lockOk = $false
    $lockDetail = ""
    if (Test-Path -LiteralPath $lockFile) {
      $lockHash = Get-FileSha256Hex $lockFile
      $stamp = ""
      if (Test-Path -LiteralPath $stampFile) { $stamp = (Get-Content -LiteralPath $stampFile -Raw).Trim() }
      $lockOk = ($lockHash -eq $stamp)
      if ($lockOk) { $lockDetail = "stamp matches pnpm-lock.yaml" } elseif ($stamp) { $lockDetail = "stamp differs from current pnpm-lock.yaml" } else { $lockDetail = "stamp missing (.werden-dev-locksha256)" }
    } else { $lockDetail = "pnpm-lock.yaml missing" }
    Write-DoctorCheck $lockOk "Lock hash" $lockDetail "scripts\dev-run.cmd pnpm install --frozen-lockfile"
  }
  $buildFiles = @("packages\bundle\science\lib\index.js", "packages\client\ui-kit\lib\client.js", "packages\literature\core\lib\index.js")
  $missingBuild = @()
  foreach ($bf in $buildFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot $bf))) { $missingBuild += $bf }
  }
  if ($missingBuild.Count -eq 0) {
    Write-DoctorCheck $true "Build output" "present (bundle + client bundle + literature lib)"
  } else {
    Write-DoctorCheck $false "Build output" ("missing: " + ($missingBuild -join ", ")) ("scripts\dev-run.cmd pnpm run build (or scripts\dev-profile.cmd start -Fast -Profile " + $Profile + ")")
  }

  # 4. Profile instance + target port + other instances
  $profileIds = @(Get-DevProcessIds)
  $stateFile = Join-Path $DevProfileDir "dev-instance.json"
  $statePort = $null
  $stateAlive = $false
  if (Test-Path -LiteralPath $stateFile) {
    try {
      $st = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($st.Port) { $statePort = [int]$st.Port }
      $stateAlive = ($profileIds.Count -gt 0)
      Write-DoctorCheck $stateAlive ("Profile instance " + $Profile) ("state=" + $stateFile + "; port=" + $st.Port + "; pid=" + $st.Pid + "; commit=" + $st.Commit + "; repo=" + $st.RepoRoot + "; alive=" + $stateAlive) ("scripts\dev-profile.cmd stop -Profile " + $Profile + "; then start a fresh instance")
    } catch {
      Write-DoctorCheck $false ("Profile instance " + $Profile) ("failed to read " + $stateFile + ": " + $_.Exception.Message) ("Remove the stale file: " + $stateFile)
    }
  } else {
    Write-DoctorCheck $true ("Profile instance " + $Profile) "not running (no dev-instance.json)"
  }

  $candidatePort = $null
  $portIssue = $null
  if ($Port -eq "auto") {
    if ($stateAlive -and $statePort) {
      $candidatePort = $statePort
    } elseif ($IsMainProfile) {
      $candidatePort = 3188
    } else {
      foreach ($p in 3190..3299) {
        if ($null -eq (Get-PortOwnerPid $p)) { $candidatePort = $p; break }
      }
      if (-not $candidatePort) { $portIssue = "no free TCP port in 3190-3299" }
    }
  } elseif ($Port -match '^\d+$') {
    $candidatePort = [int]$Port
  } else {
    $portIssue = "invalid -Port '" + $Port + "'"
  }
  if ($candidatePort) {
    $owner = Get-PortOwnerPid $candidatePort
    if ($null -eq $owner) {
      Write-DoctorCheck $true "Port" ("target port " + $candidatePort + " is free")
    } elseif ($profileIds -contains $owner) {
      Write-DoctorCheck $true "Port" ($candidatePort.ToString() + " owned by this profile (" + (Get-PortOwnerLabel $owner) + ")")
    } else {
      $fix = if ($IsMainProfile) { "Stop " + (Get-PortOwnerLabel $owner) + " or pass -Port <free-port>." } else { "scripts\dev-profile.cmd start -Profile " + $Profile + " -Port auto (picks another free port in 3190-3299)" }
      Write-DoctorCheck $false "Port" ("target port " + $candidatePort + " is in use by " + (Get-PortOwnerLabel $owner)) $fix
    }
  } else {
    Write-DoctorCheck $false "Port" $portIssue "Use -Port auto or a number 1024-65535."
  }

  $otherStates = @()
  foreach ($dir in @(Get-ChildItem -LiteralPath $ProfileRoot -Directory -Force -ErrorAction SilentlyContinue)) {
    if ($dir.Name -eq $Profile -or -not (Test-ValidProfileName $dir.Name)) { continue }
    $f = Join-Path $dir.FullName "dev-instance.json"
    if (Test-Path -LiteralPath $f) {
      try {
        $os = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json
        $otherStates += ($dir.Name + " -> port " + $os.Port + ", pid " + $os.Pid + ", commit " + $os.Commit + ", repo " + $os.RepoRoot)
      } catch { $otherStates += ($dir.Name + " -> unreadable dev-instance.json") }
    }
  }
  if ($otherStates.Count -gt 0) {
    Write-Host ("       other dev profiles: " + ($otherStates -join " | "))
  } else {
    Write-Host "       other dev profiles: none"
  }

  # 5. Profiles on disk + dangling link targets
  if (-not (Test-Path -LiteralPath $ProfileRoot)) {
    Write-DoctorCheck $false "Profiles root" ("missing: " + $ProfileRoot) ("Start a profile once with scripts\dev-profile.cmd start -Profile " + $Profile)
  } else {
    $dirs = @(Get-ChildItem -LiteralPath $ProfileRoot -Directory -Force -ErrorAction SilentlyContinue | Sort-Object Name)
    $names = @($dirs | ForEach-Object { $_.Name })
    Write-DoctorCheck $true "Profiles on disk" ($names -join ", ")
    $dangling = @()
    foreach ($d in $dirs) {
      $pkgPath = Join-Path $d.FullName "package.json"
      if (Test-Path -LiteralPath $pkgPath) {
        try {
          $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
          if ($pkg.dependencies) {
            foreach ($prop in $pkg.dependencies.PSObject.Properties) {
              $val = [string]$prop.Value
              if ($val.StartsWith("link:")) {
                $target = $val.Substring(5)
                if (-not (Test-Path -LiteralPath $target)) { $dangling += ($d.Name + " -> " + $prop.Name + " -> " + $target) }
              }
            }
          }
        } catch {}
      }
      $scopeDir = Join-Path $d.FullName "node_modules\@werden-science"
      if (Test-Path -LiteralPath $scopeDir) {
        foreach ($child in @(Get-ChildItem -LiteralPath $scopeDir -Force -ErrorAction SilentlyContinue)) {
          $isLink = (($child.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)
          if ($isLink) {
            $ok = $false
            $real = ""
            try {
              $real = (Resolve-Path -LiteralPath $child.FullName -ErrorAction Stop).ProviderPath
              if (Test-Path -LiteralPath (Join-Path $real "package.json")) { $ok = $true }
            } catch {}
            if (-not $ok) { $dangling += ($d.Name + " -> " + $child.FullName + " -> " + $(if ($real) { $real } else { "missing target" })) }
          }
        }
      }
    }
    if ($dangling.Count -eq 0) {
      Write-DoctorCheck $true "Profile links" "no dangling link: targets"
    } else {
      foreach ($msg in ($dangling | Select-Object -First 10)) {
        Write-DoctorCheck $false "Dangling link" $msg "scripts\dev-profile.cmd stop -Profile <name>; then remove the stale profile/junction or restart that profile to re-link (always stop the profile before removing its worktree)."
      }
    }
  }

  # 6. .env presence and variable names only (never values)
  $envFile = Join-Path $RepoRoot ".env"
  $exampleFile = Join-Path $RepoRoot ".env.example"
  $expected = @(Get-EnvVarNames $exampleFile)
  if (Test-Path -LiteralPath $envFile) {
    $actual = @(Get-EnvVarNames $envFile)
    $missing = @($expected | Where-Object { $actual -notcontains $_ })
    $detail = ".env present; variables: " + $(if ($actual.Count -gt 0) { $actual -join ", " } else { "(none)" })
    if ($missing.Count -gt 0) { $detail += "; missing from .env.example: " + ($missing -join ", ") }
    Write-DoctorCheck ($missing.Count -eq 0) "Dotenv" $detail "Add the missing variable names from .env.example to .env (values optional; never commit .env)." $true
  } else {
    Write-DoctorCheck $true "Dotenv" ".env not present (optional; OIDC credentials live in DSH credentials, not in .env)"
  }

  # 7. bash resolution
  $oldEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $bashLine = (& where.exe bash 2>$null | Select-Object -First 1)
  $ErrorActionPreference = $oldEap
  if ($bashLine) {
    Write-DoctorCheck $true "Bash" ("where bash -> " + ([string]$bashLine).Trim())
  } else {
    Write-DoctorCheck $false "Bash" "where bash returned nothing" "Install Git for Windows (ships bash.exe) or add its bin directory to PATH, then reopen the shell."
  }

  Write-Host ""
  Write-Host ("Doctor finished: " + $script:DoctorFailures + " failure(s), " + $script:DoctorWarnings + " warning(s).")
}

if ($Action -eq "exec") {
  if ($Rest.Count -eq 0) {
    Write-Host "Usage: scripts\dev-profile.cmd exec -- <command> [args...]"
    exit 2
  }
  & (Join-Path $PSScriptRoot "dev-run.ps1") @Rest
  exit $LASTEXITCODE
}

switch ($Action) {
  "clean" {
    Stop-DevInstance
    Invoke-CleanProfiles
    break
  }
  "stop" {
    $before = @(Get-DevProcessIds)
    Stop-DevInstance
    if ($before.Count -eq 0) { Write-Host ("No running dev process found for profile " + $Profile + ".") }
    Write-Host ("Dev instance stopped for profile " + $Profile + ".")
    break
  }
  "status" {
    Show-Status
    break
  }
  "doctor" {
    Invoke-Doctor
    if ($script:DoctorFailures -gt 0) { exit 1 }
    exit 0
  }
  "start" {
    $script:Toolchain = Find-DshToolchain
    $versions = Assert-ToolchainCompatible $script:Toolchain
    Write-Host ("      Toolchain: Node " + $versions.NodeVersion + ", Desktop DSH " + $versions.DshVersion)
    Stop-DevInstance
    $chosenPort = Resolve-TargetPort
    Invoke-BuildIfNeeded $script:Toolchain $NoBuild $Fast
    Write-Host ("[3/5] Preparing dev profile (" + $Profile + "), data mode = " + $DataMode + " ...")
    Apply-DataMode $DataMode
    Ensure-DevProfileFiles $DataMode
    Start-DevWebHost $script:Toolchain $chosenPort
    break
  }
}

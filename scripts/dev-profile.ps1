# Werden-Science local development profile manager (PowerShell 5.1+ compatible, pure ASCII on purpose).
# Usage:
#   dev-profile.cmd start [-DataMode dev|copy|main] [-Port 3188] [-Fast] [-NoBuild]
#   dev-profile.cmd clean
#   dev-profile.cmd stop
#   dev-profile.cmd status

[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [ValidateSet("start", "clean", "stop", "status")]
  [string]$Action = "start",

  [ValidateSet("dev", "copy", "main")]
  [string]$DataMode = "dev",

  [int]$Port = 3188,

  [switch]$Fast,
  [switch]$NoBuild
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$DshHome = Join-Path $env:USERPROFILE ".dsh"
$ProfileRoot = Join-Path $DshHome "profiles"
$DevProfileName = "werden-dev"
$DevProfileDir = Join-Path $ProfileRoot $DevProfileName
$MainDataRoot = Join-Path $env:USERPROFILE "WerdenScience"
$KeepProfiles = @("desktop", "web", "headless", "acp", $DevProfileName)

function Find-DshToolchain {
  $depsRoot = Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\resources\runtime\primary-runtime\dependencies"
  $nodeDir = Join-Path $depsRoot "node\bin"
  $nodeExe = Join-Path $nodeDir "node.exe"
  $pnpmMjs = Join-Path $depsRoot "pnpm\bin\pnpm.mjs"
  if (-not (Test-Path -LiteralPath $nodeExe)) {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { throw "Cannot find Node.js. Expected DSH bundled Node at $nodeExe" }
    $nodeExe = $cmd.Source
    $nodeDir = Split-Path -Parent $nodeExe
  }
  if (-not (Test-Path -LiteralPath $pnpmMjs)) {
    throw "Cannot find DSH bundled pnpm at $pnpmMjs"
  }
  $electronExe = Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\DeepSeek Harness.exe"
  $hostCli = Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js"
  if (-not (Test-Path -LiteralPath $electronExe)) { throw "Missing Electron exe: $electronExe" }
  $appAsar = Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\resources\app.asar"
  if (-not (Test-Path -LiteralPath $appAsar)) { throw "Missing app.asar archive: $appAsar" }
  return @{
    NodeDir = $nodeDir
    NodeExe = $nodeExe
    PnpmMjs = $pnpmMjs
    ElectronExe = $electronExe
    HostCli = $hostCli
  }
}

function Get-RepoHeadShort {
  try {
    $out = & git -C $RepoRoot rev-parse --short HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $out) { return ([string]$out).Trim() }
  } catch {}
  return "unknown"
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
      $hash = (Get-FileHash -LiteralPath $lockFile -Algorithm SHA256).Hash
      $oldHash = ""
      if (Test-Path -LiteralPath $hashStamp) { $oldHash = (Get-Content -LiteralPath $hashStamp -Raw).Trim() }
      if ($hash -ne $oldHash) { $needInstall = $true }
    }
    if ($needInstall -and -not $SkipBuild) {
      Write-Host "[1/5] pnpm-lock.yaml changed or dependencies missing -> running pnpm install --frozen-lockfile ..."
      & $Toolchain.NodeExe $Toolchain.PnpmMjs install --frozen-lockfile --reporter=append-only
      if ($LASTEXITCODE -ne 0) { throw "pnpm install failed with exit code $LASTEXITCODE" }
      $hash = (Get-FileHash -LiteralPath $lockFile -Algorithm SHA256).Hash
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
    # Retry once via .NET after removing read-only attributes on files (not through junctions).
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
  $wanted = @()
  foreach ($prop in $bundlePkg.dependencies.PSObject.Properties) {
    if ($prop.Name.StartsWith("@werden-science/")) {
      if (-not $map.ContainsKey($prop.Name)) {
        throw "Bundle dependency $($prop.Name) has no matching workspace package.json under packages/*/*"
      }
    }
  }
  # Link every workspace @werden-science/* package (including dsh-science itself, which is not in its own dependencies).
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
      $real = (Resolve-Path -LiteralPath $link).ProviderPath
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

  # Verify repo source still intact after any junction cleanup.
  if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "packages\bundle\science\package.json"))) {
    throw "Workspace bundle package.json missing after junction sync! Aborting."
  }

  $manifest = [ordered]@{
    name = "dsh-profile-$DevProfileName"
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

function Get-DevProcessIds {
  $ids = @()
  $procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
  foreach ($p in $procs) {
    $cl = [string]$p.CommandLine
    if ($cl -and $cl -match "--profile\s+werden-dev(\s|`"|$)") {
      if ($ids -notcontains [int]$p.ProcessId) { $ids += [int]$p.ProcessId }
    }
  }
  $stateFile = Join-Path $DevProfileDir "dev-instance.json"
  if (Test-Path -LiteralPath $stateFile) {
    try {
      $st = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($pidVal in @($st.Pids)) {
        $pObj = Get-Process -Id ([int]$pidVal) -ErrorAction SilentlyContinue
        if ($pObj) {
          $wmi = Get-CimInstance Win32_Process -Filter ("ProcessId=" + [int]$pidVal) -ErrorAction SilentlyContinue
          if ($wmi -and ([string]$wmi.CommandLine) -match "werden-dev") {
            if ($ids -notcontains [int]$pidVal) { $ids += [int]$pidVal }
          }
        }
      }
    } catch {}
  }
  return $ids
}

function Stop-DevInstance {
  $ids = Get-DevProcessIds
  foreach ($idVal in $ids) {
    & taskkill.exe /PID $idVal /T /F 2>$null | Out-Null
  }
  if ($ids.Count -gt 0) {
    Start-Sleep -Seconds 3
    Write-Host ("      Stopped previous dev instance PIDs: " + ($ids -join ", "))
  }
}

function Get-PortOwnerPid([int]$PortNumber) {
  $conn = Get-NetTCPConnection -LocalPort $PortNumber -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return $null
}

function Assert-PortAvailableOrChoose([int]$RequestedPort) {
  $portNum = $RequestedPort
  for ($i = 0; $i -lt 20; $i++) {
    $owner = Get-PortOwnerPid $portNum
    if ($null -eq $owner) { return $portNum }
    $wmi = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $owner) -ErrorAction SilentlyContinue
    $cl = if ($wmi) { [string]$wmi.CommandLine } else { "" }
    if ($cl -match "--profile\s+werden-dev(\s|`"|$)") {
      & taskkill.exe /PID $owner /T /F 2>$null | Out-Null
      Start-Sleep -Seconds 2
      continue
    }
    Write-Warning ("Port " + $portNum + " is used by PID " + $owner + " (not werden-dev). Trying next port.")
    $portNum++
  }
  throw "No available port near $RequestedPort"
}

function Invoke-MainSnapshotCopy {
  # Consistent SQLite online snapshot via VACUUM INTO (readOnly source) + incremental file copy of non-DB assets.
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
    & $Toolchain.NodeExe -e $js $srcDb $tmpDb
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $tmpDb)) {
      throw "SQLite online snapshot (VACUUM INTO) failed."
    }

    # Copy non-DB control files (.werden except locks / wal / shm / db) and library/objects/topics/skills/working.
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

    # Swap snapshot DB into dev data root (dev instance is already stopped).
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
  & $Toolchain.NodeExe -e $js $writerFile 2>$null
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

  $lines = @(
    "@echo off",
    "set ELECTRON_RUN_AS_NODE=1",
    "set DSH_HOME=" + $DshHome,
    "set DSH_PROFILE=",
    "set PATH=" + $nodeBin + ";%PATH%",
    "`"$exePath`" --expose-internals `"$cliPath`" --profile $DevProfileName --no-open --port $PortNumber 1>`"$outLog`" 2>`"$errLog`"",
    ""
  )
  $ascii = [System.Text.Encoding]::ASCII
  [IO.File]::WriteAllText($runCmd, ($lines -join "`r`n"), $ascii)

  if (Test-Path -LiteralPath $outLog) { Remove-Item -LiteralPath $outLog -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $errLog) { Remove-Item -LiteralPath $errLog -Force -ErrorAction SilentlyContinue }

  $cmdLine = "cmd.exe /c " + $runCmd
  $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmdLine; CurrentDirectory = $RepoRoot }
  if ($res.ReturnValue -ne 0) {
    throw "Win32_Process.Create failed with ReturnValue=$($res.ReturnValue)"
  }
  try {
  Write-Host ("[4/5] Launch requested via WMI, launcher PID=" + $res.ProcessId + ", waiting for dsh web URL ...")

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
    Pids = $pids
    Port = $PortNumber
    Url = "http://127.0.0.1:$PortNumber/"
    DataMode = $DataMode
    Commit = (Get-RepoHeadShort)
    StartedAt = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  }
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText((Join-Path $DevProfileDir "dev-instance.json"), ($state | ConvertTo-Json -Depth 5), $utf8NoBom)

  Write-Host ("[5/5] Dev instance ready at http://127.0.0.1:$PortNumber/ (PID=" + $listenerPid + ")")
  Write-Host ("      Opening default browser with fresh login token in a new tab ...")
  Start-Process $tokenUrl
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

  $procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
  $selfIds = @([int]$PID)
  $myWmi = $procs | Where-Object { $_.ProcessId -eq $PID } | Select-Object -First 1
  if ($myWmi) { $selfIds += [int]$myWmi.ParentProcessId }

  $deleted = @()
  $skipped = @()
  foreach ($dir in (Get-ChildItem -LiteralPath $resolvedRoot -Directory -Force)) {
    $name = $dir.Name
    if ($KeepProfiles -icontains $name) {
      Write-Host "  [KEEP]    $name"
      continue
    }
    $inUse = $false
    foreach ($p in $procs) {
      if ($selfIds -contains [int]$p.ProcessId) { continue }
      $cl = [string]$p.CommandLine
      if (-not $cl) { continue }
      if ($cl -match "dev-profile\.(ps1|cmd)") { continue }
      $esc = [regex]::Escape($name)
      if ($cl -match ("profiles[\\/]" + $esc + "([\\/""'\s]|$)") -or $cl -match ("--profile\s+" + $esc + "(\s|$)")) {
        $inUse = $true
        break
      }
    }
    if ($inUse) {
      Write-Warning "  [SKIP]    $name is referenced by a running process; not deleting it."
      $skipped += $name
      continue
    }
    Remove-DirViaCmd $dir.FullName
    Write-Host "  [DELETED] $name" -ForegroundColor Yellow
    $deleted += $name
  }

  # Verify workspace source was never touched through junctions.
  if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "packages\bundle\science\package.json"))) {
    throw "CRITICAL: workspace source missing after clean!"
  }
  Write-Host ("Clean finished. Deleted " + $deleted.Count + " directories; skipped " + $skipped.Count + ".")
  if ($skipped.Count -gt 0) { Write-Host ("Skipped: " + ($skipped -join ", ")) }
}

function Show-Status {
  $owner = Get-PortOwnerPid $Port
  $ids = Get-DevProcessIds
  Write-Host ("Dev profile dir : $DevProfileDir")
  Write-Host ("Keep whitelist  : " + ($KeepProfiles -join ", "))
  Write-Host ("Dev processes   : " + ($(if ($ids.Count -gt 0) { $ids -join ", " } else { "none" })))
  Write-Host ("Port $Port owner   : " + $(if ($null -ne $owner) { $owner } else { "none" }))
  $stateFile = Join-Path $DevProfileDir "dev-instance.json"
  if (Test-Path -LiteralPath $stateFile) { Get-Content -LiteralPath $stateFile -Raw }
  $children = Get-ChildItem -LiteralPath $ProfileRoot -Directory -Force -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name
  Write-Host ("Profiles on disk: " + ($children -join ", "))
}

$Toolchain = Find-DshToolchain

switch ($Action) {
  "clean" {
    Stop-DevInstance
    Invoke-CleanProfiles
    break
  }
  "stop" {
    Stop-DevInstance
    Write-Host "Dev instance stopped."
    break
  }
  "status" {
    Show-Status
    break
  }
  "start" {
    if ($Port -lt 1024 -or $Port -gt 65535) { throw "Invalid port $Port" }
    Stop-DevInstance
    $chosenPort = Assert-PortAvailableOrChoose $Port
    Invoke-BuildIfNeeded $Toolchain $NoBuild $Fast
    Write-Host "[3/5] Preparing dev profile ($DevProfileName), data mode = $DataMode ..."
    Apply-DataMode $DataMode
    Ensure-DevProfileFiles $DataMode
    Start-DevWebHost $Toolchain $chosenPort
    break
  }
}

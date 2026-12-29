# Werden Science offline installer orchestration module.
#
# Contract: deliverables/windows-installer-20261227/01-installer-design.md (v2), sections 3, 6, 7.
# Compatible with Windows PowerShell 5.1 (present on every standard-user machine) and PowerShell 7.
#
# Design rules:
# - Pure decision functions (version compare, pin checks, manifest checks, exit-code mapping) never touch the
#   machine, so tests can cover every failure branch.
# - Side effects (registry reads, launching the official Desktop, the Desktop CLI) are isolated behind small
#   functions that take explicit paths and can be replaced in tests.
# - Never kill the user's Desktop silently, never elevate, never touch $DSH_HOME beyond what the official CLI writes.
#   The one exception is Set-WerdenPluginArchiveSource, which re-points the just-installed entry dependency from the
#   temporary payload tarball to the identical official GitHub tag archive so later updates work.

Set-StrictMode -Version 2.0

# ---------------------------------------------------------------------------------------------------------------
# Exit codes (design v2 §6.2). QA evidence scripts depend on these values; do not renumber.
# ---------------------------------------------------------------------------------------------------------------
$script:ExitCodes = [ordered]@{
  Success                 = 0
  UserCancelled           = 1
  AlreadyRunning          = 10
  UnsupportedSystem       = 20
  InsufficientDisk        = 21
  PayloadIntegrity        = 30
  OfficialInstallerVerify = 31
  OfficialInstallerFailed = 40
  DesktopTooNew           = 41
  ProfileInitFailed       = 50
  DesktopNotExited        = 51
  PluginInstallFailed     = 60
  PluginVerifyFailed      = 61
  PluginRollbackFailed    = 62
  UninstallEntryFailed    = 70
  Unexpected              = 99
}

function Get-WerdenExitCode {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Name)
  if (-not $script:ExitCodes.Contains($Name)) { throw "Unknown exit code name: $Name" }
  return [int]$script:ExitCodes[$Name]
}

function Get-WerdenExitCodeTable {
  return $script:ExitCodes
}

# A failure carries a stable exit-code name in Exception.Data so callers can map it without string matching.
# (A PowerShell class would not be visible to scripts that Import-Module this file, so none is used.)
function New-WerdenError {
  param([Parameter(Mandatory = $true)][string]$CodeName, [Parameter(Mandatory = $true)][string]$Message)
  [void](Get-WerdenExitCode -Name $CodeName)
  $e = New-Object System.Exception $Message
  $e.Data['WerdenCode'] = $CodeName
  return $e
}

# Returns the exit-code name carried by an exception or any inner exception, or $null for unexpected errors.
function Get-WerdenErrorCodeName {
  param([AllowNull()]$Exception)
  $e = $Exception
  while ($null -ne $e) {
    if ($e.Data -and $e.Data.Contains('WerdenCode')) { return [string]$e.Data['WerdenCode'] }
    $e = $e.InnerException
  }
  return $null
}

# ---------------------------------------------------------------------------------------------------------------
# Paths (design v2 §1.2, §6.1)
# ---------------------------------------------------------------------------------------------------------------
function Get-WerdenInstallerRoot {
  param([string]$LocalAppData = $env:LOCALAPPDATA)
  if ([string]::IsNullOrWhiteSpace($LocalAppData)) { throw 'LOCALAPPDATA is not set' }
  return [IO.Path]::Combine($LocalAppData, 'WerdenScience\Installer')
}

function Get-WerdenLogDir {
  param([string]$LocalAppData = $env:LOCALAPPDATA)
  return (Join-Path (Get-WerdenInstallerRoot -LocalAppData $LocalAppData) 'logs')
}

# DSH_HOME resolution mirrors the host (contract H65): explicit value, then non-empty env var, then ~/.dsh.
function Resolve-WerdenDshHome {
  param([string]$Explicit, [string]$EnvValue = $env:DSH_HOME, [string]$UserProfile = $env:USERPROFILE)
  if (-not [string]::IsNullOrWhiteSpace($Explicit)) { return $Explicit }
  if (-not [string]::IsNullOrWhiteSpace($EnvValue)) { return $EnvValue }
  if ([string]::IsNullOrWhiteSpace($UserProfile)) { throw 'Cannot resolve DSH_HOME: USERPROFILE is not set' }
  # [IO.Path]::Combine, not Join-Path: Windows PowerShell 5.1 Join-Path fails when the drive is not a mounted PSDrive.
  return [IO.Path]::Combine($UserProfile, '.dsh')
}

# ---------------------------------------------------------------------------------------------------------------
# Logging (design v2 §6.1): human .log plus structured .json, and logs\latest.json pointing at the newest run.
# ---------------------------------------------------------------------------------------------------------------
function New-WerdenRunLog {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][ValidateSet('install', 'uninstall')][string]$Kind,
    [Parameter(Mandatory = $true)][string]$RunId,
    [string]$LogDir = (Get-WerdenLogDir),
    [datetime]$Now = (Get-Date),
    [int]$Keep = 10
  )
  if ($RunId -notmatch '^[A-Za-z0-9-]{4,64}$') { throw "Invalid RunId: $RunId" }
  [void](New-Item -ItemType Directory -Force -Path $LogDir)
  $short = $RunId.Substring([Math]::Max(0, $RunId.Length - 8))
  $base = '{0}-{1}-{2}' -f $Kind, $Now.ToString('yyyyMMdd-HHmmss'), $short
  $log = [pscustomobject]@{
    Kind     = $Kind
    RunId    = $RunId
    LogDir   = $LogDir
    TextPath = (Join-Path $LogDir "$base.log")
    JsonPath = (Join-Path $LogDir "$base.json")
    Record   = [ordered]@{
      schema    = 1
      kind      = $Kind
      runId     = $RunId
      startedAt = $Now.ToString('o')
      endedAt   = $null
      exitCode  = $null
      exitName  = $null
      dshVersion = $null
      pluginVersion = $null
      payloadSha256 = $null
      steps     = New-Object System.Collections.ArrayList
    }
  }
  Set-Content -LiteralPath $log.TextPath -Value ("[{0}] {1} run {2} started" -f $Now.ToString('o'), $Kind, $RunId) -Encoding UTF8
  Save-WerdenRunLog -Log $log
  Remove-WerdenOldLogs -LogDir $LogDir -Kind $Kind -Keep $Keep
  return $log
}

function Write-WerdenLog {
  param([Parameter(Mandatory = $true)]$Log, [Parameter(Mandatory = $true)][string]$Message)
  Add-Content -LiteralPath $Log.TextPath -Value ("[{0}] {1}" -f (Get-Date).ToString('o'), $Message) -Encoding UTF8
}

function Save-WerdenRunLog {
  param([Parameter(Mandatory = $true)]$Log)
  $json = $Log.Record | ConvertTo-Json -Depth 6
  Set-Content -LiteralPath $Log.JsonPath -Value $json -Encoding UTF8
  $latest = [ordered]@{ kind = $Log.Kind; runId = $Log.RunId; json = (Split-Path -Leaf $Log.JsonPath); log = (Split-Path -Leaf $Log.TextPath) }
  Set-Content -LiteralPath (Join-Path $Log.LogDir 'latest.json') -Value ($latest | ConvertTo-Json) -Encoding UTF8
}

function Remove-WerdenOldLogs {
  param([Parameter(Mandatory = $true)][string]$LogDir, [Parameter(Mandatory = $true)][string]$Kind, [int]$Keep = 10)
  $runs = @(Get-ChildItem -LiteralPath $LogDir -Filter "$Kind-*.json" -File -ErrorAction SilentlyContinue | Sort-Object Name -Descending)
  if ($runs.Count -le $Keep) { return }
  foreach ($old in $runs[$Keep..($runs.Count - 1)]) {
    $stem = [IO.Path]::GetFileNameWithoutExtension($old.Name)
    foreach ($ext in '.json', '.log') {
      $p = Join-Path $LogDir ($stem + $ext)
      if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
    }
  }
}

# Runs one named step, records timing and outcome, and rethrows so the entry script decides the exit code.
function Invoke-WerdenStep {
  param([Parameter(Mandatory = $true)]$Log, [Parameter(Mandatory = $true)][string]$Name, [Parameter(Mandatory = $true)][scriptblock]$Action)
  $step = [ordered]@{ name = $Name; startedAt = (Get-Date).ToString('o'); endedAt = $null; ok = $false; detail = $null }
  [void]$Log.Record.steps.Add($step)
  Write-WerdenLog -Log $Log -Message "step ${Name}: start"
  try {
    $result = & $Action
    $step.ok = $true
    if ($null -ne $result -and ($result -is [string] -or $result -is [ValueType])) { $step.detail = [string]$result }
    return $result
  } catch {
    $step.detail = $_.Exception.Message
    Write-WerdenLog -Log $Log -Message ("step {0}: FAILED: {1}" -f $Name, $_.Exception.Message)
    throw
  } finally {
    $step.endedAt = (Get-Date).ToString('o')
    Save-WerdenRunLog -Log $Log
    if ($step.ok) { Write-WerdenLog -Log $Log -Message "step ${Name}: ok" }
  }
}

function Complete-WerdenRunLog {
  param([Parameter(Mandatory = $true)]$Log, [Parameter(Mandatory = $true)][int]$ExitCode)
  $Log.Record.endedAt = (Get-Date).ToString('o')
  $Log.Record.exitCode = $ExitCode
  $name = $null
  foreach ($k in $script:ExitCodes.Keys) { if ($script:ExitCodes[$k] -eq $ExitCode) { $name = $k; break } }
  $Log.Record.exitName = $name
  Save-WerdenRunLog -Log $Log
  Write-WerdenLog -Log $Log -Message "finished exit=$ExitCode ($name)"
}

# ---------------------------------------------------------------------------------------------------------------
# Single instance (design v2 §6.3). NSIS holds the named mutex; this file lock is the cross-process fallback.
# ---------------------------------------------------------------------------------------------------------------
function Enter-WerdenRunLock {
  param(
    [Parameter(Mandatory = $true)][string]$RunId,
    [string]$LockPath = (Join-Path (Get-WerdenInstallerRoot) 'run.lock'),
    [int]$ProcessId = $PID,
    [scriptblock]$IsProcessAlive = { param($id) [bool](Get-Process -Id $id -ErrorAction SilentlyContinue) }
  )
  [void](New-Item -ItemType Directory -Force -Path (Split-Path -Parent $LockPath))
  if (Test-Path -LiteralPath $LockPath) {
    $holder = $null
    try { $holder = Get-Content -LiteralPath $LockPath -Raw | ConvertFrom-Json } catch { $holder = $null }
    if ($null -ne $holder -and $holder.pid -and (& $IsProcessAlive ([int]$holder.pid))) {
      throw (New-WerdenError -CodeName 'AlreadyRunning' -Message ("另一个安装程序正在运行（PID {0}，run {1}）" -f $holder.pid, $holder.runId))
    }
  }
  $content = [ordered]@{ pid = $ProcessId; runId = $RunId; acquiredAt = (Get-Date).ToString('o') } | ConvertTo-Json
  Set-Content -LiteralPath $LockPath -Value $content -Encoding UTF8
  return $LockPath
}

function Exit-WerdenRunLock {
  param([Parameter(Mandatory = $true)][string]$LockPath, [Parameter(Mandatory = $true)][string]$RunId)
  if (-not (Test-Path -LiteralPath $LockPath)) { return }
  $holder = $null
  try { $holder = Get-Content -LiteralPath $LockPath -Raw | ConvertFrom-Json } catch { $holder = $null }
  if ($null -eq $holder -or $holder.runId -eq $RunId) { Remove-Item -LiteralPath $LockPath -Force }
}

# ---------------------------------------------------------------------------------------------------------------
# Environment checks (design v2 §1.2)
# ---------------------------------------------------------------------------------------------------------------
$script:RequiredFreeBytes = [long](2.4 * 1GB)

# QA test switch (W586): WERDEN_INSTALLER_TEST_REQUIRED_FREE_BYTES overrides the disk requirement so QA can force
# exit 21 without filling a disk. Only accepted together with WERDEN_INSTALLER_TEST_MODE=1, and always logged.
function Get-WerdenRequiredFreeBytes {
  param([string]$TestMode = $env:WERDEN_INSTALLER_TEST_MODE, [string]$Override = $env:WERDEN_INSTALLER_TEST_REQUIRED_FREE_BYTES)
  if ($TestMode -eq '1' -and -not [string]::IsNullOrWhiteSpace($Override)) {
    $value = [long]0
    if (-not [long]::TryParse($Override, [ref]$value) -or $value -lt 0) { throw "Invalid WERDEN_INSTALLER_TEST_REQUIRED_FREE_BYTES: $Override" }
    return [pscustomobject]@{ Bytes = $value; Overridden = $true }
  }
  return [pscustomobject]@{ Bytes = $script:RequiredFreeBytes; Overridden = $false }
}

function Test-WerdenSupportedSystem {
  param([bool]$Is64BitOs = [Environment]::Is64BitOperatingSystem, [string]$Arch = $env:PROCESSOR_ARCHITECTURE, [string]$Arch6432 = $env:PROCESSOR_ARCHITEW6432)
  if (-not $Is64BitOs) { throw (New-WerdenError -CodeName 'UnsupportedSystem' -Message '仅支持 64 位 Windows') }
  $effective = if ($Arch6432) { $Arch6432 } else { $Arch }
  if ($effective -ne 'AMD64') { throw (New-WerdenError -CodeName 'UnsupportedSystem' -Message "仅支持 x64 处理器，当前为 $effective") }
}

# Accepts the free bytes per drive root so the decision is testable; payload and Desktop share a budget on one drive.
function Test-WerdenDiskSpace {
  param(
    [Parameter(Mandatory = $true)][hashtable]$FreeBytesByDrive,
    [Parameter(Mandatory = $true)][string]$PayloadDrive,
    [Parameter(Mandatory = $true)][string]$DesktopDrive,
    [long]$PayloadBytes = [long](0.45 * 1GB),
    [long]$RequiredBytes = $script:RequiredFreeBytes
  )
  $need = @{}
  $need[$PayloadDrive.ToUpperInvariant()] = $PayloadBytes
  $desktopNeed = $RequiredBytes - $PayloadBytes
  $d = $DesktopDrive.ToUpperInvariant()
  if ($need.ContainsKey($d)) { $need[$d] += $desktopNeed } else { $need[$d] = $desktopNeed }
  foreach ($drive in $need.Keys) {
    $free = if ($FreeBytesByDrive.ContainsKey($drive)) { [long]$FreeBytesByDrive[$drive] } else { [long]0 }
    if ($free -lt $need[$drive]) {
      $msg = '磁盘空间不足：{0} 需要约 {1:N1} GB，当前剩余 {2:N1} GB' -f $drive, ($need[$drive] / 1GB), ($free / 1GB)
      throw (New-WerdenError -CodeName 'InsufficientDisk' -Message $msg)
    }
  }
}

# ---------------------------------------------------------------------------------------------------------------
# Hashing and verification (design v2 §3)
# ---------------------------------------------------------------------------------------------------------------
function Get-WerdenSha256Hex {
  param([Parameter(Mandatory = $true)][string]$Path)
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-WerdenSha512Base64 {
  param([Parameter(Mandatory = $true)][string]$Path)
  $sha = [System.Security.Cryptography.SHA512]::Create()
  $stream = [IO.File]::OpenRead($Path)
  try { return [Convert]::ToBase64String($sha.ComputeHash($stream)) } finally { $stream.Dispose(); $sha.Dispose() }
}

function Read-WerdenPins {
  param([Parameter(Mandatory = $true)][string]$Path)
  $pins = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
  $d = $pins.dsh
  foreach ($field in 'version', 'file', 'bytes', 'sha512Base64', 'signerSubjectCN') {
    if ($null -eq $d.$field -or [string]::IsNullOrWhiteSpace([string]$d.$field)) { throw "pins.json: dsh.$field is missing" }
  }
  if ($d.file -notmatch '^deepseek-harness-[0-9A-Za-z.\-]+-win-x64\.exe$') { throw "pins.json: unexpected installer file name $($d.file)" }
  return $pins
}

# Returns the CN value of an X.500 subject, handling quoted values such as CN="Hangzhou ..., Ltd.".
function Get-WerdenSubjectCN {
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Subject)
  $m = [regex]::Match($Subject, '(?:^|,\s*)CN=(?:"(?<q>[^"]*)"|(?<u>[^,]*))')
  if (-not $m.Success) { return '' }
  if ($m.Groups['q'].Success) { return $m.Groups['q'].Value }
  return $m.Groups['u'].Value.Trim()
}

# Pure decision on measured facts so every branch is testable without a real signed file.
function Test-WerdenOfficialInstallerFacts {
  param(
    [Parameter(Mandatory = $true)]$Pin,
    [Parameter(Mandatory = $true)][long]$Bytes,
    [Parameter(Mandatory = $true)][string]$Sha512Base64,
    [Parameter(Mandatory = $true)][string]$SignatureStatus,
    [Parameter(Mandatory = $true)][AllowEmptyString()][string]$SignerSubject
  )
  $problems = New-Object System.Collections.Generic.List[string]
  if ($Bytes -ne [long]$Pin.bytes) { $problems.Add("大小不符：期望 $($Pin.bytes)，实际 $Bytes") }
  if ($Sha512Base64 -cne [string]$Pin.sha512Base64) { $problems.Add('SHA-512 不符') }
  if ($SignatureStatus -ne 'Valid') { $problems.Add("签名状态不是 Valid：$SignatureStatus") }
  $cn = Get-WerdenSubjectCN -Subject $SignerSubject
  if ($cn -cne [string]$Pin.signerSubjectCN) { $problems.Add("签名主体不符：$cn") }
  return ,$problems.ToArray()
}

function Assert-WerdenOfficialInstaller {
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)]$Pin)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw (New-WerdenError -CodeName 'OfficialInstallerVerify' -Message "官方安装包缺失：$(Split-Path -Leaf $Path)")
  }
  $sig = Get-AuthenticodeSignature -LiteralPath $Path
  $subject = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { '' }
  $problems = Test-WerdenOfficialInstallerFacts -Pin $Pin -Bytes (Get-Item -LiteralPath $Path).Length `
    -Sha512Base64 (Get-WerdenSha512Base64 -Path $Path) -SignatureStatus ([string]$sig.Status) -SignerSubject $subject
  if ($problems.Count -gt 0) {
    throw (New-WerdenError -CodeName 'OfficialInstallerVerify' -Message ('官方安装包校验未通过：' + ($problems -join '；')))
  }
}

# payload-manifest.json: { schema: 1, files: [ { path: "plugins/x.tgz", sha256: "<hex>", bytes: n } ] }
# Every listed file must exist with matching size and hash; unlisted files under checked roots are rejected.
function Assert-WerdenPayloadManifest {
  param([Parameter(Mandatory = $true)][string]$PayloadRoot, [string[]]$StrictRoots = @('dsh', 'plugins', 'scripts', 'licenses'))
  $manifestPath = Join-Path $PayloadRoot 'payload-manifest.json'
  if (-not (Test-Path -LiteralPath $manifestPath)) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message '缺少 payload-manifest.json') }
  $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.schema -ne 1 -or -not $manifest.files) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message 'payload-manifest.json 格式无效') }
  $listed = @{}
  foreach ($entry in $manifest.files) {
    $rel = [string]$entry.path
    if ($rel -match '(^|[\\/])\.\.([\\/]|$)' -or [IO.Path]::IsPathRooted($rel)) {
      throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "payload-manifest.json 含非法路径：$rel")
    }
    $norm = $rel.Replace('\', '/')
    $listed[$norm.ToLowerInvariant()] = $true
    $full = Join-Path $PayloadRoot ($norm.Replace('/', '\'))
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "安装文件缺失：$norm") }
    if ((Get-Item -LiteralPath $full).Length -ne [long]$entry.bytes) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "安装文件大小不符：$norm") }
    if ((Get-WerdenSha256Hex -Path $full) -ne ([string]$entry.sha256).ToLowerInvariant()) {
      throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "安装文件已损坏：$norm")
    }
  }
  foreach ($root in $StrictRoots) {
    $dir = Join-Path $PayloadRoot $root
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    foreach ($f in Get-ChildItem -LiteralPath $dir -Recurse -File) {
      $rel = $f.FullName.Substring($PayloadRoot.TrimEnd('\').Length + 1).Replace('\', '/')
      if (-not $listed.ContainsKey($rel.ToLowerInvariant())) {
        throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "安装包含未登记文件：$rel")
      }
    }
  }
  return $manifest
}

# SHA256SUMS lines: "<64 hex>  <file name>". Count must equal release-manifest packages; no extra or missing tgz.
function Assert-WerdenPluginSums {
  param([Parameter(Mandatory = $true)][string]$PluginDir)
  $sumsPath = Join-Path $PluginDir 'SHA256SUMS'
  $manifestPath = Join-Path $PluginDir 'release-manifest.json'
  foreach ($p in $sumsPath, $manifestPath) {
    if (-not (Test-Path -LiteralPath $p)) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "缺少 $(Split-Path -Leaf $p)") }
  }
  $expected = @{}
  foreach ($line in Get-Content -LiteralPath $sumsPath -Encoding UTF8) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $m = [regex]::Match($line, '^(?<h>[0-9a-fA-F]{64})\s+\*?(?<f>[^\\/\s]+)$')
    if (-not $m.Success) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "SHA256SUMS 行格式无效：$line") }
    $expected[$m.Groups['f'].Value] = $m.Groups['h'].Value.ToLowerInvariant()
  }
  $release = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $packageCount = @($release.packages).Count
  $tgzExpected = @($expected.Keys | Where-Object { $_ -like '*.tgz' })
  if ($packageCount -lt 1 -or $tgzExpected.Count -ne $packageCount) {
    throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "插件数量不符：SHA256SUMS $($tgzExpected.Count)，release-manifest $packageCount")
  }
  $actual = @(Get-ChildItem -LiteralPath $PluginDir -Filter '*.tgz' -File | ForEach-Object Name)
  foreach ($name in $actual) {
    if (-not $expected.ContainsKey($name)) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "未登记的插件包：$name") }
  }
  foreach ($name in $tgzExpected) {
    $full = Join-Path $PluginDir $name
    if (-not (Test-Path -LiteralPath $full)) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "插件包缺失：$name") }
    if ((Get-WerdenSha256Hex -Path $full) -ne $expected[$name]) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "插件包已损坏：$name") }
  }
  return $release
}

function Get-WerdenPluginBundleName {
  param([Parameter(Mandatory = $true)][string]$Version)
  if ($Version -cnotmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-next\.\d{8}(\.\d+)?)?$') {
    throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "插件版本不是合法的发布版本：$Version")
  }
  return "werden-science-bundle-$Version.tgz"
}

# Official GitHub tag archive. pnpm fetches it over HTTPS, so no git is needed on the user's machine.
function Get-WerdenPluginArchiveUrl {
  param([Parameter(Mandatory = $true)][string]$Version)
  [void](Get-WerdenPluginBundleName -Version $Version)
  return "https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v$Version.tar.gz"
}

# Staged plugins/: exactly one self-contained bundle, its SHA256SUMS line and the release manifest.
function Assert-WerdenPluginBundle {
  param([Parameter(Mandatory = $true)][string]$PluginDir)
  $sumsPath = Join-Path $PluginDir 'SHA256SUMS'
  $manifestPath = Join-Path $PluginDir 'release-manifest.json'
  foreach ($p in $sumsPath, $manifestPath) {
    if (-not (Test-Path -LiteralPath $p)) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "缺少 $(Split-Path -Leaf $p)") }
  }
  $release = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not $release.PSObject.Properties['version']) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message 'release-manifest.json 缺少 version') }
  $name = Get-WerdenPluginBundleName -Version ([string]$release.version)
  $lines = @(Get-Content -LiteralPath $sumsPath -Encoding UTF8 | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  if ($lines.Count -ne 1) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "插件数量不符：SHA256SUMS $($lines.Count)，期望 1") }
  $m = [regex]::Match($lines[0], '^(?<h>[0-9a-fA-F]{64})\s+\*?(?<f>[^\\/\s]+)$')
  if (-not $m.Success) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "SHA256SUMS 行格式无效：$($lines[0])") }
  if ($m.Groups['f'].Value -cne $name) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "插件包名称不符：$($m.Groups['f'].Value)") }
  foreach ($actual in @(Get-ChildItem -LiteralPath $PluginDir -Filter '*.tgz' -File | ForEach-Object Name)) {
    if ($actual -cne $name) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "未登记的插件包：$actual") }
  }
  $full = Join-Path $PluginDir $name
  if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "插件包缺失：$name") }
  if ((Get-WerdenSha256Hex -Path $full) -ne $m.Groups['h'].Value.ToLowerInvariant()) {
    throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message "插件包已损坏：$name")
  }
  return $release
}

# ---------------------------------------------------------------------------------------------------------------
# Version decisions (design v2 §2.2). DSH uses SemVer with prerelease tags such as 0.3.0-rc.5.
# ---------------------------------------------------------------------------------------------------------------
function ConvertTo-WerdenSemVer {
  param([Parameter(Mandatory = $true)][string]$Version)
  $m = [regex]::Match($Version.Trim(), '^v?(?<maj>\d+)\.(?<min>\d+)\.(?<pat>\d+)(?:-(?<pre>[0-9A-Za-z.\-]+))?(?:\+[0-9A-Za-z.\-]+)?$')
  if (-not $m.Success) { throw "Invalid version: $Version" }
  $pre = @()
  if ($m.Groups['pre'].Success) { $pre = $m.Groups['pre'].Value.Split('.') }
  return [pscustomobject]@{ Major = [int]$m.Groups['maj'].Value; Minor = [int]$m.Groups['min'].Value; Patch = [int]$m.Groups['pat'].Value; Pre = $pre }
}

function Compare-WerdenSemVer {
  param([Parameter(Mandatory = $true)][string]$A, [Parameter(Mandatory = $true)][string]$B)
  $x = ConvertTo-WerdenSemVer $A; $y = ConvertTo-WerdenSemVer $B
  foreach ($k in 'Major', 'Minor', 'Patch') { if ($x.$k -ne $y.$k) { return [Math]::Sign($x.$k - $y.$k) } }
  if ($x.Pre.Count -eq 0 -and $y.Pre.Count -eq 0) { return 0 }
  if ($x.Pre.Count -eq 0) { return 1 }
  if ($y.Pre.Count -eq 0) { return -1 }
  for ($i = 0; $i -lt [Math]::Min($x.Pre.Count, $y.Pre.Count); $i++) {
    $p = $x.Pre[$i]; $q = $y.Pre[$i]
    $pn = $p -match '^\d+$'; $qn = $q -match '^\d+$'
    if ($pn -and $qn) { $c = [Math]::Sign([long]$p - [long]$q) }
    elseif ($pn) { $c = -1 }
    elseif ($qn) { $c = 1 }
    else { $c = [Math]::Sign([string]::CompareOrdinal($p, $q)) }
    if ($c -ne 0) { return $c }
  }
  return [Math]::Sign($x.Pre.Count - $y.Pre.Count)
}

# Supported range comes from the plugin's engines.dsh.
# Accepts a single conjunction such as ">=0.3.0-rc.1 <0.4.0-0", or a bounded union
# such as ">=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1".
# Only >=, >, <=, < and = are accepted. Unbounded OR is rejected by requiring every
# union arm to contain both a lower and an upper bound.
function Test-WerdenVersionInRange {
  param([Parameter(Mandatory = $true)][string]$Version, [Parameter(Mandatory = $true)][string]$Range)
  $trimmed = $Range.Trim()
  if (-not $trimmed) { throw "Empty range" }
  $arms = @($trimmed -split '\s*\|\|\s*' | Where-Object { $_ })
  if ($arms.Count -eq 0) { throw "Empty range" }
  if ($arms.Count -gt 1) {
    foreach ($arm in $arms) {
      $armClauses = @($arm.Trim() -split '\s+' | Where-Object { $_ })
      $hasLower = $false
      $hasUpper = $false
      foreach ($c in $armClauses) {
        if ($c -match '^(>=|>)') { $hasLower = $true }
        if ($c -match '^(<=|<)') { $hasUpper = $true }
      }
      if (-not $hasLower -or -not $hasUpper) { throw "Unbounded union arm: $arm" }
    }
  }
  foreach ($arm in $arms) {
    $clauses = @($arm.Trim() -split '\s+' | Where-Object { $_ })
    if ($clauses.Count -eq 0) { throw "Empty range" }
    $armOk = $true
    foreach ($c in $clauses) {
      $m = [regex]::Match($c, '^(?<op>>=|<=|>|<|=)?(?<v>v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.\-]+)?)$')
      if (-not $m.Success) { throw "Unsupported range clause: $c" }
      $op = if ($m.Groups['op'].Success -and $m.Groups['op'].Value) { $m.Groups['op'].Value } else { '=' }
      $cmp = Compare-WerdenSemVer -A $Version -B $m.Groups['v'].Value
      $ok = switch ($op) { '>=' { $cmp -ge 0 } '>' { $cmp -gt 0 } '<=' { $cmp -le 0 } '<' { $cmp -lt 0 } '=' { $cmp -eq 0 } }
      if (-not $ok) { $armOk = $false; break }
    }
    if ($armOk) { return $true }
  }
  return $false
}

# Returns one of: Install (no Desktop), Keep (installed version usable), Upgrade (older than bundled), TooNew (above range).
function Get-WerdenDesktopAction {
  param([AllowNull()][string]$InstalledVersion, [Parameter(Mandatory = $true)][string]$BundledVersion, [Parameter(Mandatory = $true)][string]$SupportedRange)
  if ([string]::IsNullOrWhiteSpace($InstalledVersion)) { return 'Install' }
  if (Test-WerdenVersionInRange -Version $InstalledVersion -Range $SupportedRange) {
    if ((Compare-WerdenSemVer -A $InstalledVersion -B $BundledVersion) -lt 0) { return 'Upgrade' }
    return 'Keep'
  }
  if ((Compare-WerdenSemVer -A $InstalledVersion -B $BundledVersion) -lt 0) { return 'Upgrade' }
  return 'TooNew'
}

# Returns Install, Skip (same version) or Upgrade (any other installed version); never removes first (contract H77).
function Get-WerdenPluginAction {
  param([AllowNull()][string]$InstalledVersion, [Parameter(Mandatory = $true)][string]$BundledVersion)
  if ([string]::IsNullOrWhiteSpace($InstalledVersion)) { return 'Install' }
  if ((Compare-WerdenSemVer -A $InstalledVersion -B $BundledVersion) -eq 0) { return 'Skip' }
  return 'Upgrade'
}

# ---------------------------------------------------------------------------------------------------------------
# Official Desktop discovery (design v2 §0 E3). Reads uninstall keys only.
# ---------------------------------------------------------------------------------------------------------------
function Get-WerdenInstalledDesktop {
  param([string[]]$UninstallRoots = @(
      'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
      'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall'))
  foreach ($root in $UninstallRoots) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    foreach ($key in Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue) {
      $p = Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction SilentlyContinue
      if ($null -eq $p) { continue }
      $name = if ($p.PSObject.Properties['DisplayName']) { [string]$p.DisplayName } else { '' }
      $publisher = if ($p.PSObject.Properties['Publisher']) { [string]$p.Publisher } else { '' }
      if ($name -ne 'DeepSeek Harness' -or $publisher -notlike 'Hangzhou DeepSeek Artificial Intelligence*') { continue }
      $location = if ($p.PSObject.Properties['InstallLocation']) { [string]$p.InstallLocation } else { '' }
      return [pscustomobject]@{
        Version         = [string]$p.DisplayVersion
        InstallLocation = $location.Trim('"')
        Scope           = if ($root -like 'HKCU:*') { 'PerUser' } else { 'PerMachine' }
        KeyPath         = $key.PSPath
      }
    }
  }
  return $null
}

function Get-WerdenDesktopPaths {
  param([Parameter(Mandatory = $true)][string]$InstallLocation)
  return [pscustomobject]@{
    Exe = [IO.Path]::Combine($InstallLocation, 'DeepSeek Harness.exe')
    Cli = [IO.Path]::Combine($InstallLocation, 'resources\runtime\cli\bin\dsh.cmd')
  }
}

# ---------------------------------------------------------------------------------------------------------------
# Desktop profile (design v2 §2.3, evidence E8/E9)
# ---------------------------------------------------------------------------------------------------------------
function Get-WerdenDesktopProfilePath {
  param([Parameter(Mandatory = $true)][string]$DshHome)
  return [IO.Path]::Combine($DshHome, 'profiles\desktop\package.json')
}

function Test-WerdenDesktopProfileJson {
  param([AllowEmptyString()][string]$Json)
  if ([string]::IsNullOrWhiteSpace($Json)) { return $false }
  try { $pkg = $Json | ConvertFrom-Json } catch { return $false }
  if ($null -eq $pkg) { return $false }
  $bundles = $null
  if ($pkg.PSObject.Properties['dsh'] -and $pkg.dsh -and $pkg.dsh.PSObject.Properties['profile'] -and $pkg.dsh.profile -and $pkg.dsh.profile.PSObject.Properties['bundles']) {
    $bundles = @($pkg.dsh.profile.bundles)
  }
  $deps = @()
  if ($pkg.PSObject.Properties['dependencies'] -and $pkg.dependencies) { $deps = @($pkg.dependencies.PSObject.Properties | ForEach-Object { $_.Name }) }
  return (($bundles -contains '@deepseek-ai/dsh-desktop-host') -or ($deps -contains '@deepseek-ai/dsh-desktop-host'))
}

function Get-WerdenProfilePluginVersion {
  param([Parameter(Mandatory = $true)][string]$ProfileJsonPath, [string]$PackageName = '@werden-science/dsh-science')
  if (-not (Test-Path -LiteralPath $ProfileJsonPath)) { return $null }
  $pkg = Get-Content -LiteralPath $ProfileJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not $pkg.PSObject.Properties['dependencies'] -or -not $pkg.dependencies) { return $null }
  $spec = $pkg.dependencies.PSObject.Properties[$PackageName]
  if ($null -eq $spec) { return $null }
  $installed = Join-Path (Split-Path -Parent $ProfileJsonPath) ("node_modules\" + $PackageName.Replace('/', '\') + '\package.json')
  if (Test-Path -LiteralPath $installed) { return [string]((Get-Content -LiteralPath $installed -Raw -Encoding UTF8 | ConvertFrom-Json).version) }
  $m = [regex]::Match([string]$spec.Value, '(\d+\.\d+\.\d+(?:-[0-9A-Za-z.\-]+)?)')
  if ($m.Success) { return $m.Groups[1].Value }
  return $null
}

# Waits for the official Desktop to write its profile. $Probe and $IsAlive are injectable for tests.
function Wait-WerdenDesktopProfile {
  param(
    [Parameter(Mandatory = $true)][string]$ProfileJsonPath,
    [Parameter(Mandatory = $true)][scriptblock]$IsAlive,
    [int]$TimeoutSeconds = 180,
    [int]$PollMilliseconds = 700,
    [scriptblock]$Clock = { Get-Date }
  )
  $deadline = (& $Clock).AddSeconds($TimeoutSeconds)
  while ((& $Clock) -lt $deadline) {
    if (-not (& $IsAlive)) { throw (New-WerdenError -CodeName 'ProfileInitFailed' -Message 'DeepSeek Harness 在初始化完成前退出') }
    if (Test-Path -LiteralPath $ProfileJsonPath) {
      $json = $null
      try { $json = Get-Content -LiteralPath $ProfileJsonPath -Raw -Encoding UTF8 } catch { $json = $null }
      if (Test-WerdenDesktopProfileJson -Json $json) { return $true }
    }
    Start-Sleep -Milliseconds $PollMilliseconds
  }
  throw (New-WerdenError -CodeName 'ProfileInitFailed' -Message "等待 DeepSeek Harness 初始化超过 $TimeoutSeconds 秒")
}

# Gracefully closes the Desktop the installer itself launched. Desktop writes its profile before it shows a
# window, so a single CloseMainWindow right after profile init is a no-op. Keep asking until it exits.
# Never kills the process: a Desktop that stays open is the user's to quit.
function Close-WerdenDesktopGracefully {
  param(
    [Parameter(Mandatory = $true)][scriptblock]$RequestClose,
    [Parameter(Mandatory = $true)][scriptblock]$WaitForExit,
    [int]$TimeoutSeconds = 60,
    [int]$PollMilliseconds = 2000,
    [scriptblock]$Clock = { Get-Date }
  )
  $deadline = (& $Clock).AddSeconds($TimeoutSeconds)
  do {
    [void](& $RequestClose)
    if (& $WaitForExit $PollMilliseconds) { return $true }
  } while ((& $Clock) -lt $deadline)
  return $false
}

# ---------------------------------------------------------------------------------------------------------------
# Desktop CLI (design v2 §3.3). Arguments are passed as an array; nothing is concatenated into a command string.
# ---------------------------------------------------------------------------------------------------------------
function Get-WerdenPluginAddArguments {
  param(
    [Parameter(Mandatory = $true)][string]$EntryTarball,
    [string]$Profile = 'desktop',
    [switch]$Replace
  )
  # The bundle carries its whole dependency closure. The user's default pnpm store is used so that later
  # plugin operations and in-app updates keep working (a private --store-dir causes ERR_PNPM_UNEXPECTED_STORE).
  # Naming the package lets pnpm replace an existing dependency without re-reading its old source.
  $spec = if ($Replace) { "@werden-science/dsh-science@$EntryTarball" } else { $EntryTarball }
  return @('plugin', '--profile', $Profile, 'add', $spec)
}

function ConvertFrom-WerdenYamlScalar {
  param([Parameter(Mandatory = $true)][string]$Value)
  $v = $Value.Trim()
  if ($v.Length -ge 2 -and $v.StartsWith("'") -and $v.EndsWith("'")) { return $v.Substring(1, $v.Length - 2).Replace("''", "'") }
  if ($v.Length -ge 2 -and $v.StartsWith('"') -and $v.EndsWith('"')) { return [string]($v | ConvertFrom-Json) }
  return $v
}

function Get-WerdenProfilePluginSource {
  param([Parameter(Mandatory = $true)][string]$ProfileJsonPath, [string]$PackageName = '@werden-science/dsh-science')
  if (-not (Test-Path -LiteralPath $ProfileJsonPath)) { return $null }
  $pkg = [IO.File]::ReadAllText($ProfileJsonPath) | ConvertFrom-Json
  if (-not $pkg.PSObject.Properties['dependencies'] -or -not $pkg.dependencies) { return $null }
  $spec = $pkg.dependencies.PSObject.Properties[$PackageName]
  if ($null -eq $spec) { return $null }
  return [string]$spec.Value
}

function Test-WerdenInterruptedBundleSource {
  param([AllowNull()][string]$Source, [Parameter(Mandatory = $true)][string]$Version)
  if ([string]::IsNullOrWhiteSpace($Source)) { return $false }
  $name = Get-WerdenPluginBundleName -Version $Version
  return ($Source.StartsWith('file:') -and $Source.Replace('\', '/').EndsWith("/plugins/$name"))
}

# Re-points the entry dependency that was just installed from the local payload tarball to the official GitHub
# archive URL of the same bytes. The lockfile integrity must equal the payload tarball's SHA-512.
function Set-WerdenPluginArchiveSource {
  param(
    [Parameter(Mandatory = $true)][string]$ProfileDir,
    [Parameter(Mandatory = $true)][string]$EntryTarball,
    [Parameter(Mandatory = $true)][string]$Version,
    [string]$PackageName = '@werden-science/dsh-science'
  )
  $url = Get-WerdenPluginArchiveUrl -Version $Version
  $pkgPath = Join-Path $ProfileDir 'package.json'
  $lockPath = Join-Path $ProfileDir 'pnpm-lock.yaml'
  $fail = { param($why) throw (New-WerdenError -CodeName 'PluginVerifyFailed' -Message "无法登记插件更新来源：$why") }
  if (-not (Test-Path -LiteralPath $lockPath -PathType Leaf)) { & $fail '缺少 pnpm-lock.yaml' }

  $spec = Get-WerdenProfilePluginSource -ProfileJsonPath $pkgPath -PackageName $PackageName
  $leaf = Split-Path -Leaf $EntryTarball
  if (-not $spec -or -not $spec.StartsWith('file:') -or -not $spec.Replace('\', '/').EndsWith('/' + $leaf)) { & $fail "安装来源不是本次插件包：$spec" }

  $lock = [IO.File]::ReadAllText($lockPath)
  $escaped = [regex]::Escape($PackageName)
  $importer = [regex]::Match($lock, "(?m)^[ \t]+'?$escaped'?:\r?\n[ \t]+specifier: (?<s>[^\r\n]+)\r?\n[ \t]+version: (?<v>[^\r\n]+)")
  if (-not $importer.Success) { & $fail 'pnpm-lock.yaml 中没有入口依赖' }
  $rawSpec = $importer.Groups['s'].Value.Trim()
  $rawVersion = $importer.Groups['v'].Value.Trim()
  $lockSpec = ConvertFrom-WerdenYamlScalar $rawSpec
  $lockVersion = ConvertFrom-WerdenYamlScalar $rawVersion
  if ($lockSpec -cne $spec) { & $fail 'pnpm-lock.yaml 与 package.json 不一致' }
  # A resolved peer appends "(peer@version)" to the lockfile version; keep that suffix.
  $peerAt = $lockVersion.IndexOf("$leaf(")
  if ($peerAt -ge 0) { $lockVersion = $lockVersion.Substring(0, $peerAt + $leaf.Length) }
  if (-not $lockVersion.StartsWith('file:') -or -not $lockVersion.EndsWith('/' + $leaf)) { & $fail "锁文件来源不是本次插件包：$lockVersion" }

  $key = "$PackageName@$lockVersion"
  $entry = [regex]::Match($lock, "(?m)^  '?" + [regex]::Escape($key.Replace("'", "''")) + "'?:\r?\n[ \t]+resolution: \{integrity: (?<i>sha512-[A-Za-z0-9+/=]+), tarball: ")
  if (-not $entry.Success) { & $fail 'pnpm-lock.yaml 中没有入口包解析记录' }
  $integrity = 'sha512-' + (Get-WerdenSha512Base64 -Path $EntryTarball)
  if ($entry.Groups['i'].Value -cne $integrity) { & $fail '锁文件完整性与插件包不一致' }

  $utf8 = New-Object System.Text.UTF8Encoding $false
  $updates = New-Object System.Collections.ArrayList
  $pkgText = [IO.File]::ReadAllText($pkgPath)
  $depPattern = '("' + $escaped + '"\s*:\s*)"' + [regex]::Escape($spec) + '"'
  if (-not [regex]::IsMatch($pkgText, $depPattern)) { & $fail 'package.json 中无法定位入口依赖' }
  [void]$updates.Add(@{ Path = $pkgPath; Old = $pkgText; New = [regex]::Replace($pkgText, $depPattern, ('${1}"' + $url + '"')) })

  $quotedKey = $key.Replace("'", "''")
  $forms = @($rawSpec, $lockSpec, $lockVersion, $lockVersion.Replace("'", "''")) | Select-Object -Unique | Sort-Object Length -Descending
  foreach ($rel in 'pnpm-lock.yaml', 'node_modules\.pnpm\lock.yaml', 'node_modules\.modules.yaml') {
    $path = Join-Path $ProfileDir $rel
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
    $old = [IO.File]::ReadAllText($path)
    $new = $old.Replace($quotedKey, "$PackageName@$url").Replace($key, "$PackageName@$url")
    foreach ($form in $forms) { $new = $new.Replace($form, $url) }
    if ($new.Contains($leaf)) { & $fail "$rel 仍引用临时插件包" }
    [void]$updates.Add(@{ Path = $path; Old = $old; New = $new })
  }

  $written = New-Object System.Collections.ArrayList
  try {
    foreach ($u in $updates) {
      [void]$written.Add($u)
      [IO.File]::WriteAllText($u.Path, $u.New, $utf8)
    }
  } catch {
    foreach ($u in $written) { [IO.File]::WriteAllText($u.Path, $u.Old, $utf8) }
    throw
  }
  return $url
}

function Get-WerdenPluginRemoveArguments {
  param(
    [string]$PackageName = '@werden-science/dsh-science',
    [string]$Profile = 'desktop',
    [string]$StoreDir,
    [string]$CacheDir
  )
  $removeArgs = @('plugin', '--profile', $Profile, 'remove', $PackageName)
  if (-not [string]::IsNullOrWhiteSpace($StoreDir) -and -not [string]::IsNullOrWhiteSpace($CacheDir)) {
    # Only for profiles created by earlier installers that pinned a private offline store.
    $removeArgs += @('--store-dir', $StoreDir, '--cache-dir', $CacheDir)
  }
  return $removeArgs
}

# Legacy offline store left by earlier installers. Removed after migration or uninstall.
function Get-WerdenOfflineStorePaths {
  param([string]$LocalAppData = $env:LOCALAPPDATA)
  $root = Join-Path (Get-WerdenInstallerRoot -LocalAppData $LocalAppData) 'offline'
  return [pscustomobject]@{
    Root = $root
    StoreDir = Join-Path $root 'pnpm-store'
    CacheDir = Join-Path $root 'pnpm-cache'
    PluginDir = Join-Path $root 'plugins'
  }
}

function Test-WerdenLegacyStoreProfile {
  param([Parameter(Mandatory = $true)][string]$ProfileDir, [Parameter(Mandatory = $true)]$Offline)
  if (-not (Test-Path -LiteralPath $Offline.StoreDir -PathType Container) -or -not (Test-Path -LiteralPath $Offline.CacheDir -PathType Container)) { return $false }
  $modules = Join-Path $ProfileDir 'node_modules\.modules.yaml'
  if (-not (Test-Path -LiteralPath $modules -PathType Leaf)) { return $false }
  $m = [regex]::Match([IO.File]::ReadAllText($modules), '"?storeDir"?\s*:\s*(?<v>"[^"\r\n]+"|[^\r\n]+)')
  if (-not $m.Success) { return $false }
  $store = (ConvertFrom-WerdenYamlScalar $m.Groups['v'].Value).Replace('/', '\').TrimEnd('\')
  $legacy = ([string]$Offline.StoreDir).Replace('/', '\').TrimEnd('\')
  return ($store -ieq $legacy -or $store.StartsWith($legacy + '\', [StringComparison]::OrdinalIgnoreCase))
}

function Test-WerdenPathUnder {
  param([AllowNull()][string]$Path, [Parameter(Mandatory = $true)][string]$Root)
  if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
  $p = $Path.Replace('/', '\').TrimEnd('\')
  $r = $Root.Replace('/', '\').TrimEnd('\')
  return $p.StartsWith($r + '\', [StringComparison]::OrdinalIgnoreCase)
}

# True when an earlier installer bound this profile to a private pnpm store under the installer root
# (offline\pnpm-store, or the since-deleted payload\<run>\pnpm-store of the preflight build).
function Test-WerdenLegacyInstallerProfile {
  param([Parameter(Mandatory = $true)][string]$ProfileDir, [string]$InstallerRoot = (Get-WerdenInstallerRoot))
  $modules = Join-Path $ProfileDir 'node_modules\.modules.yaml'
  if (Test-Path -LiteralPath $modules -PathType Leaf) {
    $m = [regex]::Match([IO.File]::ReadAllText($modules), '"?storeDir"?\s*:\s*(?<v>"[^"\r\n]+"|[^\r\n]+)')
    if ($m.Success -and (Test-WerdenPathUnder -Path (ConvertFrom-WerdenYamlScalar $m.Groups['v'].Value) -Root $InstallerRoot)) { return $true }
  }
  $source = Get-WerdenProfilePluginSource -ProfileJsonPath (Join-Path $ProfileDir 'package.json')
  if ($source -and $source.StartsWith('file:')) {
    $file = $source.Substring(5)
    if ((Test-WerdenPathUnder -Path $file -Root $InstallerRoot) -and ($file.Replace('\', '/') -match '/plugins/werden-science-dsh-science-[^/]+\.tgz$')) { return $true }
  }
  return $false
}

function Remove-WerdenTree {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return }
  [void](Remove-WerdenReparsePoints -Root $Path)
  Assert-WerdenNoReparsePoints -Root $Path
  Remove-Item -LiteralPath $Path -Recurse -Force
}

# Sets aside the node_modules and lockfile of a legacy installer profile so pnpm can rebuild them in the
# default store. package.json keeps every dependency. Undo with Undo-WerdenLegacyDetach.
function Start-WerdenLegacyDetach {
  param([Parameter(Mandatory = $true)][string]$ProfileDir, [Parameter(Mandatory = $true)][string]$RunId)
  $modules = Join-Path $ProfileDir 'node_modules'
  $lock = Join-Path $ProfileDir 'pnpm-lock.yaml'
  $backup = Join-Path $ProfileDir ".werden-legacy-$RunId"
  [void](New-Item -ItemType Directory -Path $backup)
  $state = [pscustomobject]@{ ProfileDir = $ProfileDir; Backup = $backup; HadModules = $false; HadLock = $false }
  if (Test-Path -LiteralPath $lock -PathType Leaf) {
    Move-Item -LiteralPath $lock -Destination (Join-Path $backup 'pnpm-lock.yaml')
    $state.HadLock = $true
  }
  if (Test-Path -LiteralPath $modules -PathType Container) {
    try {
      [IO.Directory]::Move($modules, (Join-Path $backup 'node_modules'))
      $state.HadModules = $true
    } catch {
      if ($state.HadLock) { Move-Item -LiteralPath (Join-Path $backup 'pnpm-lock.yaml') -Destination $lock }
      Remove-Item -LiteralPath $backup -Force
      throw (New-WerdenError -CodeName 'PluginInstallFailed' -Message "无法迁移旧版安装包的插件目录：$($_.Exception.Message)")
    }
  }
  return $state
}

function Undo-WerdenLegacyDetach {
  param([Parameter(Mandatory = $true)]$State)
  $modules = Join-Path $State.ProfileDir 'node_modules'
  $lock = Join-Path $State.ProfileDir 'pnpm-lock.yaml'
  Remove-WerdenTree -Path $modules
  if (Test-Path -LiteralPath $lock) { Remove-Item -LiteralPath $lock -Force }
  if ($State.HadModules) { [IO.Directory]::Move((Join-Path $State.Backup 'node_modules'), $modules) }
  if ($State.HadLock) { Move-Item -LiteralPath (Join-Path $State.Backup 'pnpm-lock.yaml') -Destination $lock }
  Remove-WerdenTree -Path $State.Backup
}

function Complete-WerdenLegacyDetach {
  param([Parameter(Mandatory = $true)]$State)
  Remove-WerdenTree -Path $State.Backup
}

function Remove-WerdenOfflineStore {
  param([string]$LocalAppData = $env:LOCALAPPDATA)
  $paths = Get-WerdenOfflineStorePaths -LocalAppData $LocalAppData
  if (Test-Path -LiteralPath $paths.Root) {
    [void](Remove-WerdenReparsePoints -Root $paths.Root)
    Assert-WerdenNoReparsePoints -Root $paths.Root
    Remove-Item -LiteralPath $paths.Root -Recurse -Force
  }
}

function Stop-WerdenProcessTree {
  param([Parameter(Mandatory = $true)][int]$ProcessId)
  if ($ProcessId -le 0) { return }
  $null = & $env:ComSpec /d /c ("taskkill /T /F /PID $ProcessId")
}

function Invoke-WerdenDesktopCli {
  param(
    [Parameter(Mandatory = $true)][string]$CliPath,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [Parameter(Mandatory = $true)][string]$DshHome,
    [Parameter(Mandatory = $true)]$Log,
    [int]$TimeoutSeconds = 900
  )
  if (-not (Test-Path -LiteralPath $CliPath)) { throw (New-WerdenError -CodeName 'PluginInstallFailed' -Message "找不到 DeepSeek Harness 命令行：$CliPath") }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $env:ComSpec
  # cmd /d /s /c ""<cli>" arg1 arg2 ..." — every argument is quoted individually.
  $quoted = @($CliPath) + $Arguments | ForEach-Object { '"' + ($_ -replace '"', '""') + '"' }
  $psi.Arguments = '/d /s /c "' + ($quoted -join ' ') + '"'
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables['DSH_HOME'] = $DshHome
  Write-WerdenLog -Log $Log -Message ("cli: dsh.cmd " + ($Arguments -join ' '))
  $proc = [System.Diagnostics.Process]::Start($psi)
  $stdout = $proc.StandardOutput.ReadToEndAsync()
  $stderr = $proc.StandardError.ReadToEndAsync()
  if (-not $proc.WaitForExit($TimeoutSeconds * 1000)) {
    # cmd.exe starts dsh.cmd and then pnpm. Killing only cmd.exe leaves pnpm writing the profile.
    Stop-WerdenProcessTree -ProcessId $proc.Id
    throw (New-WerdenError -CodeName 'PluginInstallFailed' -Message "DeepSeek Harness 命令行超过 $TimeoutSeconds 秒未结束")
  }
  $proc.WaitForExit()
  Write-WerdenLog -Log $Log -Message ("cli exit={0}`nstdout:`n{1}`nstderr:`n{2}" -f $proc.ExitCode, $stdout.Result, $stderr.Result)
  return [pscustomobject]@{ ExitCode = $proc.ExitCode; Stdout = $stdout.Result; Stderr = $stderr.Result }
}

# ---------------------------------------------------------------------------------------------------------------
# Plugin upgrade snapshot (design v2 §7.1): back up profile package.json and lock before add; restore on failure.
# ---------------------------------------------------------------------------------------------------------------
function Save-WerdenProfileSnapshot {
  param([Parameter(Mandatory = $true)][string]$ProfileDir, [Parameter(Mandatory = $true)][string]$SnapshotDir)
  [void](New-Item -ItemType Directory -Force -Path $SnapshotDir)
  $saved = @()
  foreach ($name in 'package.json', 'pnpm-lock.yaml') {
    $src = Join-Path $ProfileDir $name
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $SnapshotDir $name) -Force; $saved += $name }
  }
  return $saved
}

function Restore-WerdenProfileSnapshot {
  param([Parameter(Mandatory = $true)][string]$ProfileDir, [Parameter(Mandatory = $true)][string]$SnapshotDir, [Parameter(Mandatory = $true)][string[]]$Saved)
  foreach ($name in 'package.json', 'pnpm-lock.yaml') {
    $dst = Join-Path $ProfileDir $name
    if ($Saved -contains $name) { Copy-Item -LiteralPath (Join-Path $SnapshotDir $name) -Destination $dst -Force }
    elseif (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Force }
  }
}

# ---------------------------------------------------------------------------------------------------------------
# Payload cleanup: pnpm writes <store>/v*/projects/<hash> as a directory symlink/junction back to the profile.
# NSIS RMDir /r follows those reparse points and would delete the installed profile. Unlink them first; never
# recurse into a reparse point while walking.
# ---------------------------------------------------------------------------------------------------------------
function Remove-WerdenReparsePoints {
  param([Parameter(Mandatory = $true)][string]$Root)
  if (-not (Test-Path -LiteralPath $Root)) { return 0 }
  $pending = New-Object System.Collections.Stack
  $pending.Push((Get-Item -LiteralPath $Root -Force))
  $links = New-Object System.Collections.Generic.List[object]
  while ($pending.Count -gt 0) {
    $dir = $pending.Pop()
    foreach ($child in @(Get-ChildItem -LiteralPath $dir.FullName -Force -ErrorAction SilentlyContinue)) {
      $isReparse = [bool]($child.Attributes -band [IO.FileAttributes]::ReparsePoint)
      if ($isReparse) {
        [void]$links.Add($child)
        continue
      }
      if ($child.PSIsContainer) { $pending.Push($child) }
    }
  }
  $removed = 0
  foreach ($link in $links) {
    if ($link.PSIsContainer) {
      $null = & $env:ComSpec /d /c ('rmdir "' + $link.FullName + '"')
    } else {
      Remove-Item -LiteralPath $link.FullName -Force
    }
    if (-not (Test-Path -LiteralPath $link.FullName)) { $removed++ }
  }
  return $removed
}

function Assert-WerdenNoReparsePoints {
  param([Parameter(Mandatory = $true)][string]$Root)
  if (-not (Test-Path -LiteralPath $Root)) { return }
  $pending = New-Object System.Collections.Stack
  $pending.Push((Get-Item -LiteralPath $Root -Force))
  while ($pending.Count -gt 0) {
    $dir = $pending.Pop()
    foreach ($child in @(Get-ChildItem -LiteralPath $dir.FullName -Force -ErrorAction SilentlyContinue)) {
      $isReparse = [bool]($child.Attributes -band [IO.FileAttributes]::ReparsePoint)
      if ($isReparse) {
        throw (New-WerdenError -CodeName 'PluginInstallFailed' -Message "仍有未解开的重解析点，拒绝递归删除：$($child.FullName)")
      }
      if ($child.PSIsContainer) { $pending.Push($child) }
    }
  }
}

Export-ModuleMember -Function * -Variable ExitCodes

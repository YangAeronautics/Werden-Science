<#
.SYNOPSIS
  Werden Science offline installer orchestration (called by the NSIS shell).

.DESCRIPTION
  Sequence (design v2 §2.2): lock → system/disk checks → payload integrity → official installer verification →
  Desktop install/keep → first launch profile init → offline plugin install → verify → uninstall entry.
  The process exit code is the installer's final exit code (design v2 §6.2).

  Never kills a running Desktop without the user, never elevates, never deletes $DSH_HOME data.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$PayloadRoot,
  [Parameter(Mandatory = $true)][string]$RunId,
  # When set, the official installer runs with /S (silent). Default is interactive until T1 is verified on a real machine.
  [switch]$SilentDesktopInstall,
  # Continue installing the plugin even if the installed Desktop is newer than the verified range (user confirmed in UI).
  [switch]$AllowUnverifiedDesktop,
  [string]$DshHome
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'WerdenInstaller.psm1') -Force

$log = New-WerdenRunLog -Kind install -RunId $RunId
$lock = $null
$exit = Get-WerdenExitCode -Name 'Unexpected'

try {
  $lock = Invoke-WerdenStep -Log $log -Name 'lock' -Action { Enter-WerdenRunLock -RunId $RunId }

  Invoke-WerdenStep -Log $log -Name 'system' -Action { Test-WerdenSupportedSystem }

  $pins = Invoke-WerdenStep -Log $log -Name 'pins' -Action { Read-WerdenPins -Path (Join-Path $PayloadRoot 'pins.json') }
  $log.Record.dshVersion = [string]$pins.dsh.version

  Invoke-WerdenStep -Log $log -Name 'disk' -Action {
    $free = @{}
    foreach ($d in Get-PSDrive -PSProvider FileSystem) { if ($null -ne $d.Free) { $free[($d.Name + ':').ToUpperInvariant()] = [long]$d.Free } }
    $payloadDrive = (Split-Path -Qualifier $PayloadRoot)
    $existing = Get-WerdenInstalledDesktop
    $desktopDrive = if ($existing -and $existing.InstallLocation) { Split-Path -Qualifier $existing.InstallLocation } else { Split-Path -Qualifier $env:LOCALAPPDATA }
    $required = Get-WerdenRequiredFreeBytes
    if ($required.Overridden) { Write-WerdenLog -Log $log -Message "TEST MODE: disk requirement overridden to $($required.Bytes) bytes" }
    Test-WerdenDiskSpace -FreeBytesByDrive $free -PayloadDrive $payloadDrive -DesktopDrive $desktopDrive -RequiredBytes $required.Bytes `
      -PayloadBytes ([Math]::Min([long](0.45 * 1GB), $required.Bytes))
  }

  $manifest = Invoke-WerdenStep -Log $log -Name 'payload-integrity' -Action { Assert-WerdenPayloadManifest -PayloadRoot $PayloadRoot }
  $log.Record.payloadSha256 = Get-WerdenSha256Hex -Path (Join-Path $PayloadRoot 'payload-manifest.json')

  $release = Invoke-WerdenStep -Log $log -Name 'plugin-sums' -Action { Assert-WerdenPluginBundle -PluginDir (Join-Path $PayloadRoot 'plugins') }
  $log.Record.pluginVersion = [string]$release.version
  $supportedRange = [string]$release.dsh
  if ([string]::IsNullOrWhiteSpace($supportedRange)) { throw (New-WerdenError -CodeName 'PayloadIntegrity' -Message 'release-manifest.json 缺少 dsh 支持区间') }

  $officialInstaller = Join-Path $PayloadRoot ("dsh\" + $pins.dsh.file)
  Invoke-WerdenStep -Log $log -Name 'official-installer-verify' -Action { Assert-WerdenOfficialInstaller -Path $officialInstaller -Pin $pins.dsh }

  $installed = Get-WerdenInstalledDesktop
  $action = Get-WerdenDesktopAction -InstalledVersion ($(if ($installed) { $installed.Version } else { $null })) -BundledVersion $pins.dsh.version -SupportedRange $supportedRange
  Write-WerdenLog -Log $log -Message ("desktop: installed={0} bundled={1} range={2} action={3}" -f ($(if ($installed) { $installed.Version } else { '<none>' })), $pins.dsh.version, $supportedRange, $action)

  if ($action -eq 'TooNew' -and -not $AllowUnverifiedDesktop) {
    throw (New-WerdenError -CodeName 'DesktopTooNew' -Message "已安装的 DeepSeek Harness $($installed.Version) 尚未经过科研智能体验证（支持区间 $supportedRange）")
  }

  if ($action -eq 'Install' -or $action -eq 'Upgrade') {
    Invoke-WerdenStep -Log $log -Name 'official-installer-run' -Action {
      $installerArgs = @()
      if ($SilentDesktopInstall) { $installerArgs += '/S' }
      $p = if ($installerArgs.Count) { Start-Process -FilePath $officialInstaller -ArgumentList $installerArgs -PassThru -Wait } else { Start-Process -FilePath $officialInstaller -PassThru -Wait }
      if ($p.ExitCode -ne 0) { throw (New-WerdenError -CodeName 'OfficialInstallerFailed' -Message "DeepSeek Harness 安装程序退出码 $($p.ExitCode)") }
      return $p.ExitCode
    }
    $installed = Get-WerdenInstalledDesktop
    if ($null -eq $installed -or [string]::IsNullOrWhiteSpace($installed.InstallLocation)) {
      throw (New-WerdenError -CodeName 'OfficialInstallerFailed' -Message '安装完成后未找到 DeepSeek Harness 的安装位置')
    }
  }

  $paths = Get-WerdenDesktopPaths -InstallLocation $installed.InstallLocation
  $dshHomeResolved = Resolve-WerdenDshHome -Explicit $DshHome
  $profileJson = Get-WerdenDesktopProfilePath -DshHome $dshHomeResolved
  Write-WerdenLog -Log $log -Message "desktop: location=$($installed.InstallLocation) scope=$($installed.Scope)"

  $desktopRunning = { [bool](Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -ieq $paths.Exe }) }

  if (-not (Test-WerdenDesktopProfileJson -Json $(if (Test-Path -LiteralPath $profileJson) { Get-Content -LiteralPath $profileJson -Raw -Encoding UTF8 } else { '' }))) {
    Invoke-WerdenStep -Log $log -Name 'first-launch' -Action {
      if (& $desktopRunning) { throw (New-WerdenError -CodeName 'DesktopNotExited' -Message '请先完全退出 DeepSeek Harness 后重试') }
      $desktopProc = Start-Process -FilePath $paths.Exe -PassThru
      [void](Wait-WerdenDesktopProfile -ProfileJsonPath $profileJson -IsAlive ({ -not $desktopProc.HasExited }.GetNewClosure()))
      Start-Sleep -Seconds 2
      if (-not (Test-WerdenDesktopProfileJson -Json (Get-Content -LiteralPath $profileJson -Raw -Encoding UTF8))) {
        throw (New-WerdenError -CodeName 'ProfileInitFailed' -Message 'DeepSeek Harness 初始化后的配置无效')
      }
      # Graceful close only. A Desktop that stays (for example in the tray) is the user's to quit; we do not kill it.
      $closed = Close-WerdenDesktopGracefully `
        -RequestClose ({ $desktopProc.Refresh(); $desktopProc.CloseMainWindow() }.GetNewClosure()) `
        -WaitForExit ({ param($ms) $desktopProc.WaitForExit($ms) }.GetNewClosure())
      if (-not $closed) {
        throw (New-WerdenError -CodeName 'DesktopNotExited' -Message 'DeepSeek Harness 未退出：请从系统托盘选择「退出」后点击重试')
      }
    }
  }

  Invoke-WerdenStep -Log $log -Name 'desktop-exited' -Action {
    if (& $desktopRunning) { throw (New-WerdenError -CodeName 'DesktopNotExited' -Message '请先完全退出 DeepSeek Harness 后重试') }
  }

  $profileDir = Split-Path -Parent $profileJson
  $current = Get-WerdenProfilePluginVersion -ProfileJsonPath $profileJson
  $pluginAction = Get-WerdenPluginAction -InstalledVersion $current -BundledVersion $release.version
  $currentSource = Get-WerdenProfilePluginSource -ProfileJsonPath $profileJson
  if ($pluginAction -eq 'Skip' -and (Test-WerdenInterruptedBundleSource -Source $currentSource -Version ([string]$release.version))) {
    # An earlier run installed the bundle but stopped before recording its update source.
    $pluginAction = 'Upgrade'
  }
  $legacy = Test-WerdenLegacyInstallerProfile -ProfileDir $profileDir
  if ($legacy) { $pluginAction = 'Upgrade' }
  Write-WerdenLog -Log $log -Message "plugin: installed=$current bundled=$($release.version) action=$pluginAction legacy=$legacy"

  if ($pluginAction -ne 'Skip') {
    $snapshotDir = Join-Path (Get-WerdenInstallerRoot) ("snapshots\" + $RunId)
    $saved = Save-WerdenProfileSnapshot -ProfileDir $profileDir -SnapshotDir $snapshotDir
    $entry = Join-Path $PayloadRoot ('plugins\' + (Get-WerdenPluginBundleName -Version ([string]$release.version)))
    $detached = $null
    try {
      if ($legacy) {
        $detached = Invoke-WerdenStep -Log $log -Name 'plugin-migrate' -Action { Start-WerdenLegacyDetach -ProfileDir $profileDir -RunId $RunId }
      }
      Invoke-WerdenStep -Log $log -Name 'plugin-add' -Action {
        Write-WerdenLog -Log $log -Message "plugin: bundle=$entry"
        $r = Invoke-WerdenDesktopCli -CliPath $paths.Cli -Arguments (Get-WerdenPluginAddArguments -EntryTarball $entry -Replace:$legacy) -DshHome $dshHomeResolved -Log $log
        if ($r.ExitCode -ne 0) { throw (New-WerdenError -CodeName 'PluginInstallFailed' -Message "插件安装命令退出码 $($r.ExitCode)") }
      }
      Invoke-WerdenStep -Log $log -Name 'plugin-verify' -Action {
        $v = Get-WerdenProfilePluginVersion -ProfileJsonPath $profileJson
        if ($v -ne [string]$release.version) { throw (New-WerdenError -CodeName 'PluginVerifyFailed' -Message "插件版本校验失败：期望 $($release.version)，实际 $v") }
      }
      Invoke-WerdenStep -Log $log -Name 'plugin-source' -Action {
        $url = Set-WerdenPluginArchiveSource -ProfileDir $profileDir -EntryTarball $entry -Version ([string]$release.version)
        $source = Get-WerdenProfilePluginSource -ProfileJsonPath $profileJson
        if ($source -cne $url) { throw (New-WerdenError -CodeName 'PluginVerifyFailed' -Message "插件更新来源校验失败：$source") }
        Write-WerdenLog -Log $log -Message "plugin: source=$url"
      }
    } catch {
      if ($pluginAction -eq 'Upgrade') {
        try {
          if ($detached) { Undo-WerdenLegacyDetach -State $detached }
          Restore-WerdenProfileSnapshot -ProfileDir $profileDir -SnapshotDir $snapshotDir -Saved $saved
          Write-WerdenLog -Log $log -Message 'plugin: upgrade failed, profile package.json and lock restored from snapshot; Desktop will reinstall them on next start'
        } catch {
          throw (New-WerdenError -CodeName 'PluginRollbackFailed' -Message ("插件升级失败且回滚失败，请手动执行：`"{0}`" plugin --profile desktop add <旧版本>" -f $paths.Cli))
        }
      }
      throw
    }
    if ($detached) {
      try {
        Complete-WerdenLegacyDetach -State $detached
        Remove-WerdenOfflineStore
      } catch {
        Write-WerdenLog -Log $log -Message ("plugin: legacy cleanup incomplete: {0}" -f $_.Exception.Message)
      }
    }
  }

  Invoke-WerdenStep -Log $log -Name 'uninstall-entry' -Action {
    try {
      $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WerdenScience'
      $installRoot = Join-Path $env:LOCALAPPDATA 'Programs\Werden Science Installer'
      if (-not (Test-Path -LiteralPath $key)) { [void](New-Item -Path $key -Force) }
      Set-ItemProperty -LiteralPath $key -Name DisplayName -Value 'Werden Science 科研智能体'
      Set-ItemProperty -LiteralPath $key -Name DisplayVersion -Value ([string]$release.version)
      Set-ItemProperty -LiteralPath $key -Name Publisher -Value '准有科技有限公司'
      Set-ItemProperty -LiteralPath $key -Name InstallLocation -Value $installRoot
      Set-ItemProperty -LiteralPath $key -Name UninstallString -Value ('"' + (Join-Path $installRoot 'Uninstall-WerdenScience.exe') + '"')
      Set-ItemProperty -LiteralPath $key -Name NoModify -Value 1 -Type DWord
      Set-ItemProperty -LiteralPath $key -Name NoRepair -Value 1 -Type DWord
    } catch {
      throw (New-WerdenError -CodeName 'UninstallEntryFailed' -Message "写入卸载项失败：$($_.Exception.Message)")
    }
  }

  $exit = Get-WerdenExitCode -Name 'Success'
} catch {
  $codeName = Get-WerdenErrorCodeName -Exception $_.Exception
  if ($codeName) {
    $exit = Get-WerdenExitCode -Name $codeName
    Write-WerdenLog -Log $log -Message ("error {0}: {1}" -f $codeName, $_.Exception.Message)
  } else {
    $exit = Get-WerdenExitCode -Name 'Unexpected'
    Write-WerdenLog -Log $log -Message ("unexpected: {0}" -f $_.Exception.ToString())
  }
} finally {
  try {
    $unlinked = Remove-WerdenReparsePoints -Root $PayloadRoot
    Assert-WerdenNoReparsePoints -Root $PayloadRoot
    if ($log) { Write-WerdenLog -Log $log -Message "payload: unlinked $unlinked reparse point(s) before cleanup" }
  } catch {
    if ($log) { Write-WerdenLog -Log $log -Message ("payload: reparse unlink failed: {0}" -f $_.Exception.Message) }
  }
  Complete-WerdenRunLog -Log $log -ExitCode $exit
  if ($lock) { Exit-WerdenRunLock -LockPath $lock -RunId $RunId }
}

exit $exit

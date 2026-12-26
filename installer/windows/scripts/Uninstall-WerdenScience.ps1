<#
.SYNOPSIS
  Removes only the Werden Science parts (design v2 §7.2).

.DESCRIPTION
  Removes @werden-science/dsh-science from the official Desktop "desktop" profile through the Desktop CLI and
  deletes the Werden uninstall entry. Never uninstalls DeepSeek Harness and never deletes $DSH_HOME or research
  data. The NSIS uninstaller removes our install directory after this script returns.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$InstallRoot,
  [Parameter(Mandatory = $true)][string]$RunId,
  [string]$DshHome
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'WerdenInstaller.psm1') -Force

$log = New-WerdenRunLog -Kind uninstall -RunId $RunId
$lock = $null
$exit = Get-WerdenExitCode -Name 'Unexpected'

try {
  $lock = Invoke-WerdenStep -Log $log -Name 'lock' -Action { Enter-WerdenRunLock -RunId $RunId }

  $installed = Get-WerdenInstalledDesktop
  if ($installed -and $installed.InstallLocation) {
    $paths = Get-WerdenDesktopPaths -InstallLocation $installed.InstallLocation
    $dshHomeResolved = Resolve-WerdenDshHome -Explicit $DshHome
    $profileJson = Get-WerdenDesktopProfilePath -DshHome $dshHomeResolved
    $current = Get-WerdenProfilePluginVersion -ProfileJsonPath $profileJson
    if ($current) {
      Invoke-WerdenStep -Log $log -Name 'desktop-exited' -Action {
        $running = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -ieq $paths.Exe }
        if ($running) { throw (New-WerdenError -CodeName 'DesktopNotExited' -Message '请先完全退出 DeepSeek Harness 后重试卸载') }
      }
      Invoke-WerdenStep -Log $log -Name 'plugin-remove' -Action {
        $r = Invoke-WerdenDesktopCli -CliPath $paths.Cli -Arguments (Get-WerdenPluginRemoveArguments) -DshHome $dshHomeResolved -Log $log
        if ($r.ExitCode -ne 0) { throw (New-WerdenError -CodeName 'PluginInstallFailed' -Message "插件移除命令退出码 $($r.ExitCode)") }
      }
    } else {
      Write-WerdenLog -Log $log -Message 'plugin: not present in desktop profile; nothing to remove'
    }
  } else {
    Write-WerdenLog -Log $log -Message 'desktop: DeepSeek Harness not found; only Werden files are removed'
  }

  Invoke-WerdenStep -Log $log -Name 'uninstall-entry' -Action {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\WerdenScience'
    if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Recurse -Force }
  }

  $exit = Get-WerdenExitCode -Name 'Success'
} catch {
  $inner = $_.Exception
  while ($inner -and -not ($inner -is [WerdenInstallerError]) -and $inner.InnerException) { $inner = $inner.InnerException }
  if ($inner -is [WerdenInstallerError]) {
    $exit = Get-WerdenExitCode -Name $inner.CodeName
    Write-WerdenLog -Log $log -Message ("error {0}: {1}" -f $inner.CodeName, $inner.Message)
  } else {
    $exit = Get-WerdenExitCode -Name 'Unexpected'
    Write-WerdenLog -Log $log -Message ("unexpected: {0}" -f $_.Exception.ToString())
  }
} finally {
  Complete-WerdenRunLog -Log $log -ExitCode $exit
  if ($lock) { Exit-WerdenRunLock -LockPath $lock -RunId $RunId }
}

exit $exit

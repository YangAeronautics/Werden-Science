# Pure, side-effect-free guard/verdict/path helpers for Desktop acceptance automation.
# No process, file, network, registry, or logging access.

function Get-DesktopAcceptanceGuardResult {
    [CmdletBinding()]
    param(
        [AllowNull()][string]$GitHubActions,
        [AllowNull()][string]$RunnerEnvironment,
        [AllowNull()][string]$RunnerOs,
        [AllowNull()][string]$RunnerArch,
        [AllowNull()][string]$Repository,
        [AllowNull()][string]$Ref,
        [AllowNull()][string]$RefName,
        [AllowNull()][string]$EventName,
        [bool]$WindowsX64,
        [bool]$RunnerTempValid
    )

    if ($GitHubActions -cne 'true') { return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_NOT_GITHUB_ACTIONS' } }
    if ($RunnerEnvironment -cne 'github-hosted') { return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_NOT_GITHUB_HOSTED' } }
    if (-not $WindowsX64 -or $RunnerOs -cne 'Windows' -or $RunnerArch -cne 'X64') { return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_NOT_WINDOWS_X64' } }
    if ($Repository -cne 'YangAeronautics/Werden-Science') { return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_WRONG_REPOSITORY' } }
    if ($RefName -cne 'test/desktop-acceptance' -or $Ref -cne 'refs/heads/test/desktop-acceptance') { return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_WRONG_BRANCH' } }
    if ($EventName -cne 'push') { return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_WRONG_EVENT' } }
    if (-not $RunnerTempValid) { return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_INVALID_RUNNER_TEMP' } }
    return [pscustomobject]@{ Allowed = $true; FailureCode = $null }
}

function Test-RunnerTempPathFormat {
    [CmdletBinding()]
    param([AllowNull()][string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
    try {
        if (-not [System.IO.Path]::IsPathFullyQualified($Path)) { return $false }
        $full = [System.IO.Path]::GetFullPath($Path).TrimEnd('\', '/')
        if ([string]::IsNullOrWhiteSpace($full)) { return $false }
        $root = [System.IO.Path]::GetPathRoot($full).TrimEnd('\', '/')
        if ([string]::IsNullOrWhiteSpace($root) -or $full -ceq $root) { return $false }
        return $true
    } catch {
        return $false
    }
}

function Test-AcceptanceRootDeletionAllowed {
    [CmdletBinding()]
    param([AllowNull()][string]$RootPath, [AllowNull()][string]$RunnerTemp)
    if ([string]::IsNullOrWhiteSpace($RootPath) -or [string]::IsNullOrWhiteSpace($RunnerTemp)) { return $false }
    if (-not (Test-RunnerTempPathFormat -Path $RootPath) -or -not (Test-RunnerTempPathFormat -Path $RunnerTemp)) { return $false }
    try {
        $rootFull = [System.IO.Path]::GetFullPath($RootPath).TrimEnd('\', '/')
        $tempFull = [System.IO.Path]::GetFullPath($RunnerTemp).TrimEnd('\', '/')
        $parent = Split-Path -Path $rootFull -Parent
        $leaf = Split-Path -Path $rootFull -Leaf
        if ([string]::IsNullOrWhiteSpace($parent) -or [string]::IsNullOrWhiteSpace($leaf)) { return $false }
        $parentFull = [System.IO.Path]::GetFullPath($parent).TrimEnd('\', '/')
        if ($parentFull -cne $tempFull) { return $false }
        if ($leaf -cnotmatch '^desktop-acceptance-[0-9a-f]{32}$') { return $false }
        return $true
    } catch {
        return $false
    }
}

function Get-DesktopHostVersionSpec {
    [CmdletBinding()]
    param([AllowNull()][string]$HostVersion)
    $versions = @(
        [pscustomobject]@{
            Version = '0.3.0-rc.5'
            UrlPath = '/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.5-win-x64.exe'
            Bytes = [long]312752944
            Sha512Base64 = '4yCg1u5eZXULCDoK/B628OdpjNvcCWxz1aKSPz2rjsPCGxCPwSFj8DII0vpZb49oniVvpO3u+Embvk47gbeiXA=='
            WelcomeVersion = '0.3.0-rc.5'
        },
        [pscustomobject]@{
            Version = '0.3.0-rc.4'
            UrlPath = '/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.4-win-x64.exe'
            Bytes = [long]312770288
            Sha512Base64 = 'v17xQYa8xEJT+McY7D4PJmrMO/Rz+R2h447gAtECY1OVO8AWh10tzFqEKc9I43Xhi7uU5r9MXpazyGZEAhls2A=='
            WelcomeVersion = '0.3.0-rc.4'
        },
        [pscustomobject]@{
            Version = '0.3.0-rc.3'
            UrlPath = '/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.3-win-x64.exe'
            Bytes = [long]312768240
            Sha512Base64 = 'opX24EjsIhQxqQ1itNY2ICHNgUv4G1HCIW4IghYnkUYDsqrClusLOLfJeFDLTR2t7r0Gj8QrEhuNiUVScV0WkA=='
            WelcomeVersion = '0.3.0-rc.3'
        },
        [pscustomobject]@{
            Version = '0.3.0-rc.2'
            UrlPath = '/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.2-win-x64.exe'
            Bytes = [long]312603688
            Sha512Base64 = 'NZ65rWC/sdicOeSLc57jshUH9ELEtakAJBkWCgR9IoEXKX/8ovks6DuJlNZ7UOp+ASKtGMRp5a4mC5FLKUQISw=='
            WelcomeVersion = '0.3.0-rc.2'
        },
        [pscustomobject]@{
            Version = '0.3.0-rc.1'
            UrlPath = '/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.1-win-x64.exe'
            Bytes = [long]311474648
            Sha512Base64 = 'uHDwdrAlSFAOWN6ZL7r7wxlxheD09/08gfqX7Z2buo376X1mw9QrJvO29unMXWhmPHyQMAQ8CWmSRbxbox4E2g=='
            WelcomeVersion = '0.3.0-rc.1'
        }
    )
    foreach ($item in $versions) {
        if ($HostVersion -ceq $item.Version) {
            return [pscustomobject]@{
                Supported = $true
                Version = $item.Version
                UrlPath = $item.UrlPath
                Bytes = $item.Bytes
                Sha512Base64 = $item.Sha512Base64
                WelcomeVersion = $item.WelcomeVersion
            }
        }
    }
    return [pscustomobject]@{
        Supported = $false
        Version = $null
        UrlPath = $null
        Bytes = [long]0
        Sha512Base64 = $null
        WelcomeVersion = $null
    }
}

function Test-DesktopCandidateIdentity {
    [CmdletBinding()]
    param(
        [AllowNull()][string]$Spec,
        [AllowNull()][string]$SourceCommit,
        [AllowNull()][string]$DistCommit
    )
    if ($Spec -cnotmatch '^github:YangAeronautics/Werden-Science#([0-9a-f]{40})$') { return $false }
    $specCommit = $Matches[1]
    if ($SourceCommit -cnotmatch '^[0-9a-f]{40}$') { return $false }
    if ($DistCommit -cnotmatch '^[0-9a-f]{40}$') { return $false }
    if ($specCommit -cne $DistCommit) { return $false }
    if ($SourceCommit -ceq $DistCommit) { return $false }
    return $true
}

function Test-DesktopProfileManifestJson {
    [CmdletBinding()]
    param([AllowNull()][string]$Json)
    if ([string]::IsNullOrWhiteSpace($Json)) { return $false }
    try {
        $parsed = $Json | ConvertFrom-Json -ErrorAction Stop
        if ($null -eq $parsed -or $null -eq $parsed.PSObject.Properties['dsh']) { return $false }
        $dsh = $parsed.dsh
        if ($null -eq $dsh -or $null -eq $dsh.PSObject.Properties['profile']) { return $false }
        $profile = $dsh.profile
        if ($null -eq $profile -or $null -eq $profile.PSObject.Properties['bundles']) { return $false }
        $bundles = @($profile.bundles)
        return ($bundles -contains '@deepseek-ai/dsh-desktop-host')
    } catch {
        return $false
    }
}

function Get-DesktopAcceptanceCdpField {
    [CmdletBinding()]
    param([AllowNull()][object]$Cdp, [Parameter(Mandatory = $true)][string]$Name)
    if ($null -eq $Cdp) { return $null }
    foreach ($property in $Cdp.PSObject.Properties) {
        if ($property.Name -ceq $Name) { return $property.Value }
    }
    return $null
}

function Select-DesktopSafeEnum {
    [CmdletBinding()]
    param(
        [AllowNull()][object]$Value,
        [Parameter(Mandatory = $true)][string[]]$Allowed,
        [Parameter(Mandatory = $true)][string]$Default
    )
    if ($null -eq $Value) { return $Default }
    $text = [string]$Value
    foreach ($item in $Allowed) {
        if ($text -ceq $item) { return $item }
    }
    return $Default
}

function Get-DesktopLaunchVerdict {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][bool]$ProcessAlive,
        [Parameter(Mandatory = $true)][bool]$WindowVisible,
        [Parameter(Mandatory = $true)][bool]$WindowMinimized,
        [Parameter(Mandatory = $true)][bool]$WindowStationVisible,
        [Parameter(Mandatory = $true)][int]$SkippingCount,
        [Parameter(Mandatory = $true)][int]$DisablingCount,
        [Parameter(Mandatory = $true)][bool]$UiOk,
        [bool]$CleanupFailed = $false
    )
    if (-not $ProcessAlive) { return [pscustomobject]@{ Passed = $false; FailureCode = 'PROCESS_NOT_RUNNING' } }
    if (-not $WindowVisible) { return [pscustomobject]@{ Passed = $false; FailureCode = 'WINDOW_NOT_VISIBLE' } }
    if ($WindowMinimized) { return [pscustomobject]@{ Passed = $false; FailureCode = 'WINDOW_MINIMIZED' } }
    if (-not $WindowStationVisible) { return [pscustomobject]@{ Passed = $false; FailureCode = 'WINDOW_STATION_NOT_VISIBLE' } }
    if ($SkippingCount -gt 0) { return [pscustomobject]@{ Passed = $false; FailureCode = 'PROFILE_BUNDLE_SKIPPED' } }
    if ($DisablingCount -gt 0) { return [pscustomobject]@{ Passed = $false; FailureCode = 'PROFILE_PLUGIN_DISABLED' } }
    if (-not $UiOk) { return [pscustomobject]@{ Passed = $false; FailureCode = 'UI_ACCEPTANCE_FAILED' } }
    if ($CleanupFailed) { return [pscustomobject]@{ Passed = $false; FailureCode = 'CLEANUP_FAILED' } }
    return [pscustomobject]@{ Passed = $true; FailureCode = $null }
}

function Find-DesktopForbiddenOutputPatterns {
    [CmdletBinding()]
    param([AllowNull()][string]$Json)
    $hits = @()
    if ([string]::IsNullOrEmpty($Json)) { return $hits }
    $patterns = @(
        @('LOGIN_TOKEN', '(?i)token='),
        @('HTTP_URL', '(?i)https?://'),
        @('WS_URL', '(?i)wss?://'),
        @('FILE_URL', '(?i)file://'),
        @('DSH_APP_URL', '(?i)dsh-app://'),
        @('WINDOWS_PATH', '[A-Za-z]:\\'),
        @('POSIX_USER_PATH', '(?i)/(?:Users|home)/'),
        @('ASAR_PATH', '(?i)\.asar'),
        @('PRIVATE_KEY', 'BEGIN [A-Z ]*PRIVATE KEY'),
        @('BEARER', '(?i)Bearer\s+[A-Za-z0-9._-]{8,}')
    )
    foreach ($pair in $patterns) {
        if ($Json -match $pair[1]) { $hits += $pair[0] }
    }
    return $hits
}

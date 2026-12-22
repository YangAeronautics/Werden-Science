# Pure, side-effect-free guard/verdict/path helpers for the host-only Desktop smoke.
# No process, file, network, registry, or logging access.

function Get-HostSmokeGuardResult {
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

    if ($GitHubActions -cne 'true') {
        return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_NOT_GITHUB_ACTIONS' }
    }
    if ($RunnerEnvironment -cne 'github-hosted') {
        return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_NOT_GITHUB_HOSTED' }
    }
    if (-not $WindowsX64 -or $RunnerOs -cne 'Windows' -or $RunnerArch -cne 'X64') {
        return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_NOT_WINDOWS_X64' }
    }
    if ($Repository -cne 'YangAeronautics/Werden-Science') {
        return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_WRONG_REPOSITORY' }
    }
    if ($RefName -cne 'test/desktop-host-smoke' -or $Ref -cne 'refs/heads/test/desktop-host-smoke') {
        return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_WRONG_BRANCH' }
    }
    if ($EventName -cne 'push') {
        return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_WRONG_EVENT' }
    }
    if (-not $RunnerTempValid) {
        return [pscustomobject]@{ Allowed = $false; FailureCode = 'GUARD_INVALID_RUNNER_TEMP' }
    }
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

function Test-SmokeRootDeletionAllowed {
    [CmdletBinding()]
    param([AllowNull()][string]$SmokeRoot, [AllowNull()][string]$RunnerTemp)
    if ([string]::IsNullOrWhiteSpace($SmokeRoot) -or [string]::IsNullOrWhiteSpace($RunnerTemp)) { return $false }
    if (-not (Test-RunnerTempPathFormat -Path $SmokeRoot) -or -not (Test-RunnerTempPathFormat -Path $RunnerTemp)) { return $false }
    try {
        $rootFull = [System.IO.Path]::GetFullPath($SmokeRoot).TrimEnd('\', '/')
        $tempFull = [System.IO.Path]::GetFullPath($RunnerTemp).TrimEnd('\', '/')
        $parent = Split-Path -Path $rootFull -Parent
        $leaf = Split-Path -Path $rootFull -Leaf
        if ([string]::IsNullOrWhiteSpace($parent) -or [string]::IsNullOrWhiteSpace($leaf)) { return $false }
        $parentFull = [System.IO.Path]::GetFullPath($parent).TrimEnd('\', '/')
        if ($parentFull -cne $tempFull) { return $false }
        if ($leaf -cnotmatch '^host-smoke-[0-9a-f]{32}$') { return $false }
        return $true
    } catch {
        return $false
    }
}

function Get-HostSmokeCdpField {
    [CmdletBinding()]
    param(
        [AllowNull()][object]$Cdp,
        [Parameter(Mandatory = $true)][string]$Name
    )
    if ($null -eq $Cdp) { return $null }
    foreach ($property in $Cdp.PSObject.Properties) {
        if ($property.Name -ceq $Name) { return $property.Value }
    }
    return $null
}

function Select-HostSmokeSafeEnum {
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

function Get-HostSmokeVerdict {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][bool]$ProcessAlive,
        [Parameter(Mandatory = $true)][bool]$WindowVisible,
        [Parameter(Mandatory = $true)][bool]$WindowMinimized,
        [Parameter(Mandatory = $true)][bool]$WindowStationVisible,
        [Parameter(Mandatory = $true)][bool]$RenderNonBlank,
        [Parameter(Mandatory = $true)][bool]$InitialDialogPresent,
        [Parameter(Mandatory = $true)][bool]$PluginsPageOpened,
        [AllowNull()][string]$ObservedFailureCode = 'OK',
        [bool]$CleanupFailed = $false
    )

    if (-not $ProcessAlive) {
        return [pscustomobject]@{ Passed = $false; FailureCode = 'PROCESS_NOT_RUNNING' }
    }
    if (-not $WindowVisible) {
        return [pscustomobject]@{ Passed = $false; FailureCode = 'WINDOW_NOT_VISIBLE' }
    }
    if ($WindowMinimized) {
        return [pscustomobject]@{ Passed = $false; FailureCode = 'WINDOW_MINIMIZED' }
    }
    if (-not $WindowStationVisible) {
        return [pscustomobject]@{ Passed = $false; FailureCode = 'WINDOW_STATION_NOT_VISIBLE' }
    }
    if ($InitialDialogPresent) {
        return [pscustomobject]@{ Passed = $false; FailureCode = 'DIALOG_BLOCKED' }
    }
    $observed = if ($null -eq $ObservedFailureCode) { '' } else { $ObservedFailureCode.Trim() }
    if ($observed -and $observed -cne 'OK') {
        if ($observed -cmatch '^[A-Z0-9_]+$') {
            return [pscustomobject]@{ Passed = $false; FailureCode = $observed }
        }
        return [pscustomobject]@{ Passed = $false; FailureCode = 'PLUGINS_PAGE_NOT_OPENED' }
    }
    if (-not $RenderNonBlank) {
        return [pscustomobject]@{ Passed = $false; FailureCode = 'RENDER_BLANK' }
    }
    if (-not $PluginsPageOpened) {
        return [pscustomobject]@{ Passed = $false; FailureCode = 'PLUGINS_PAGE_NOT_OPENED' }
    }
    if ($CleanupFailed) {
        return [pscustomobject]@{ Passed = $false; FailureCode = 'CLEANUP_FAILED' }
    }
    return [pscustomobject]@{ Passed = $true; FailureCode = $null }
}

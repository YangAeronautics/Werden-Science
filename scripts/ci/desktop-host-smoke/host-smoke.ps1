Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'

. (Join-Path $PSScriptRoot 'smoke-guards.ps1')

$ExpectedHostVersion = '0.3.0-rc.4'
$InstallerUrl = 'https://download.deepseek.com/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.4-win-x64.exe'
$ExpectedInstallerBytes = 312770288L
$ExpectedInstallerSha512Base64 = 'v17xQYa8xEJT+McY7D4PJmrMO/Rz+R2h447gAtECY1OVO8AWh10tzFqEKc9I43Xhi7uU5r9MXpazyGZEAhls2A=='
$ExpectedSignerText = 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.'
$ExpectedRuntimeNode = '24.22.3'
$ExpectedRuntimePnpm = '11.28.5'
$RemoteDebugPort = 9225

function Fail {
    param([Parameter(Mandatory = $true)][string]$Code)
    throw [System.Exception]::new("__SMOKE__$Code")
}

function Test-LocalTestPortAvailable {
    param([Parameter(Mandatory = $true)][int]$Port)
    if ($Port -lt 1 -or $Port -gt 65535) { return $false }
    $listener = $null
    $available = $false
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
        $listener.Server.ExclusiveAddressUse = $true
        $listener.Start()
        $available = $true
    } catch {
        $available = $false
    } finally {
        if ($null -ne $listener) {
            try {
                $listener.Stop()
            } catch {
                $available = $false
            }
        }
    }
    return $available
}

# ---- Hard CI guard: must pass before ANY write, download, extraction, or process start. ----
$runnerTempFull = $null
$runnerTempValid = $false
try {
    if (Test-RunnerTempPathFormat -Path $env:RUNNER_TEMP) {
        $candidateTemp = [System.IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\', '/')
        if (Test-Path -LiteralPath $candidateTemp -PathType Container) {
            $runnerTempItem = Get-Item -LiteralPath $candidateTemp -Force -ErrorAction Stop
            $runnerTempItemFull = [System.IO.Path]::GetFullPath($runnerTempItem.FullName).TrimEnd('\', '/')
            if ($runnerTempItem.PSIsContainer -and
                (($runnerTempItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) -and
                ($runnerTempItemFull -ieq $candidateTemp)) {
                $runnerTempFull = $runnerTempItemFull
                $runnerTempValid = $true
            }
        }
    }
} catch {
    $runnerTempFull = $null
    $runnerTempValid = $false
}

$windowsX64 = $false
try {
    $windowsX64 = ([System.Environment]::OSVersion.Platform -eq [System.PlatformID]::Win32NT) -and [System.Environment]::Is64BitOperatingSystem
} catch {
    $windowsX64 = $false
}

$guard = Get-HostSmokeGuardResult `
    -GitHubActions $env:GITHUB_ACTIONS `
    -RunnerEnvironment $env:RUNNER_ENVIRONMENT `
    -RunnerOs $env:RUNNER_OS `
    -RunnerArch $env:RUNNER_ARCH `
    -Repository $env:GITHUB_REPOSITORY `
    -Ref $env:GITHUB_REF `
    -RefName $env:GITHUB_REF_NAME `
    -EventName $env:GITHUB_EVENT_NAME `
    -WindowsX64 $windowsX64 `
    -RunnerTempValid $runnerTempValid

if (-not $guard.Allowed) {
    $safeGuardFailure = [ordered]@{
        ok = $false
        hostVersion = $ExpectedHostVersion
        failureCode = $guard.FailureCode
    }
    Write-Output ('HOST_SMOKE_RESULT ' + ($safeGuardFailure | ConvertTo-Json -Compress))
    exit 1
}

# ---- Guarded run: all side effects are below this line. ----
$failureCode = $null
$proc = $null
$exe = $null
$smokeRoot = $null
$launchAttempted = $false
$processStarted = $false
$cleanupFailed = $false
$processAlive = $false
$windowVisible = $false
$windowMinimized = $false
$windowStationVisible = $false
$renderNonBlank = $false
$initialDialogPresent = $false
$pluginsPageOpened = $false
$observedFailureCode = 'OK'
$bringToFrontOk = $false
$initialPluginsPageOpen = $false
$clickSent = $false
$beforeVisibilityState = 'not_observed'
$afterVisibilityState = 'not_observed'
$beforeHasBody = $false
$afterHasBody = $false
$beforeHasText = $false
$afterHasText = $false
$beforeHasVisibleStructure = $false
$afterHasVisibleStructure = $false
$beforeScreenshotAttempted = $false
$afterScreenshotAttempted = $false
$beforeScreenshotCaptured = $false
$afterScreenshotCaptured = $false
$beforePngDecoded = $false
$afterPngDecoded = $false
$beforePngStatus = 'NOT_OBSERVED'
$afterPngStatus = 'NOT_OBSERVED'
$beforeColorClass = 'NOT_OBSERVED'
$afterColorClass = 'NOT_OBSERVED'
$beforeRenderNonBlank = $false
$afterRenderNonBlank = $false
$beforePaintStable = $false
$afterPaintStable = $false
$renderChanged = $false
$renderComparison = 'NOT_OBSERVED'
$welcomeWindowDetected = $false
$welcomeSkipActionSent = $false
$welcomeWindowClosed = $false
$smokeLeaf = $null
$smokeRootCreatedByThisRun = $false
$cleanupIssues = @()
$observationRefreshFailures = 0

try {
    if (-not (Test-LocalTestPortAvailable -Port $RemoteDebugPort)) { Fail 'TEST_PORT_IN_USE' }

    $sensitivePatterns = @(
        'GITHUB_', 'ACTIONS_', 'RUNNER_', 'INPUT_', 'TOKEN', 'SECRET',
        'PASSWORD', 'CREDENTIAL', 'PRIVATE_KEY', 'API_KEY', 'DEEPSEEK',
        'OPENAI', 'ANTHROPIC'
    )
    foreach ($envName in @([System.Environment]::GetEnvironmentVariables().Keys)) {
        $upperName = ([string]$envName).ToUpperInvariant()
        $shouldStrip = $false
        foreach ($pattern in $sensitivePatterns) {
            if ($upperName.Contains($pattern)) {
                $shouldStrip = $true
                break
            }
        }
        if ($shouldStrip) {
            try {
                [System.Environment]::SetEnvironmentVariable([string]$envName, $null, 'Process')
            } catch {
                Fail 'ENV_SANITIZE_FAILED'
            }
        }
    }

    $smokeLeaf = 'host-smoke-' + [guid]::NewGuid().ToString('N')
    $candidateSmokeRoot = Join-Path $runnerTempFull $smokeLeaf
    if (-not (Test-SmokeRootDeletionAllowed -SmokeRoot $candidateSmokeRoot -RunnerTemp $runnerTempFull)) { Fail 'TEMP_PATH_UNSAFE' }
    if (Test-Path -LiteralPath $candidateSmokeRoot) { Fail 'TEMP_PATH_COLLISION' }
    try {
        New-Item -ItemType Directory -Path $candidateSmokeRoot -ErrorAction Stop | Out-Null
    } catch {
        Fail 'TEMP_CREATE_FAILED'
    }
    $createdRootItem = $null
    try {
        $createdRootItem = Get-Item -LiteralPath $candidateSmokeRoot -Force -ErrorAction Stop
    } catch {
        Fail 'TEMP_CREATE_FAILED'
    }
    $createdRootFull = $null
    $createdRootParent = $null
    try {
        $createdRootFull = [System.IO.Path]::GetFullPath($createdRootItem.FullName).TrimEnd('\', '/')
        if ($null -ne $createdRootItem.Parent) {
            $createdRootParent = [System.IO.Path]::GetFullPath($createdRootItem.Parent.FullName).TrimEnd('\', '/')
        }
    } catch {
        Fail 'TEMP_PATH_UNSAFE'
    }
    if (-not $createdRootItem.PSIsContainer -or
        (($createdRootItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) -or
        $createdRootItem.Name -cne $smokeLeaf -or
        $createdRootFull -ine $candidateSmokeRoot -or
        $createdRootParent -ine $runnerTempFull -or
        -not (Test-SmokeRootDeletionAllowed -SmokeRoot $candidateSmokeRoot -RunnerTemp $runnerTempFull)) {
        Fail 'TEMP_PATH_UNSAFE'
    }
    $smokeRoot = $candidateSmokeRoot
    $smokeRootCreatedByThisRun = $true

    $sevenZip = $null
    $sevenZipCommand = Get-Command '7z.exe' -ErrorAction SilentlyContinue
    if ($sevenZipCommand) {
        $sevenZip = $sevenZipCommand.Source
    } elseif (Test-Path -LiteralPath 'C:\Program Files\7-Zip\7z.exe') {
        $sevenZip = 'C:\Program Files\7-Zip\7z.exe'
    }
    if (-not $sevenZip) { Fail 'SEVENZIP_UNAVAILABLE' }

    $curl = (Get-Command 'curl.exe' -ErrorAction SilentlyContinue).Source
    if (-not $curl) { Fail 'CURL_UNAVAILABLE' }

    $installer = Join-Path $smokeRoot 'installer.exe'
    $finalUrl = & $curl -q --location --fail --silent --show-error --proto '=https' --proto-redir '=https' --tlsv1.2 --connect-timeout 30 --max-time 300 --max-filesize 400000000 --output $installer --write-out '%{url_effective}' $InstallerUrl 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $finalUrl) { Fail 'DOWNLOAD_FAILED' }
    try {
        $finalUri = [System.Uri]::new(([string]($finalUrl | Select-Object -Last 1)).Trim())
    } catch {
        Fail 'SOURCE_INVALID'
    }
    if ($finalUri.Scheme -ne 'https' -or $finalUri.Host -ne 'download.deepseek.com' -or $finalUri.AbsolutePath -ne '/dsh-desk/bin/win-x64/stable/deepseek-harness-0.3.0-rc.4-win-x64.exe' -or $finalUri.Query) {
        Fail 'SOURCE_INVALID'
    }

    $installerItem = Get-Item -LiteralPath $installer
    if ($installerItem.Length -ne $ExpectedInstallerBytes) { Fail 'BYTES_MISMATCH' }
    $hashHex = (Get-FileHash -Algorithm SHA512 -LiteralPath $installer).Hash
    $hashBase64 = [Convert]::ToBase64String([Convert]::FromHexString($hashHex))
    if ($hashBase64 -cne $ExpectedInstallerSha512Base64) { Fail 'SHA512_MISMATCH' }
    $installerSignature = Get-AuthenticodeSignature -LiteralPath $installer
    if ($installerSignature.Status -ne 'Valid' -or $null -eq $installerSignature.SignerCertificate -or $installerSignature.SignerCertificate.Subject -notmatch [regex]::Escape($ExpectedSignerText)) {
        Fail 'SIGNATURE_INVALID'
    }
    if (([string]$installerItem.VersionInfo.FileVersion).Trim() -ne $ExpectedHostVersion) { Fail 'VERSION_MISMATCH' }

    $installerExtract = Join-Path $smokeRoot 'installer-extract'
    New-Item -ItemType Directory -Path $installerExtract -Force | Out-Null
    & $sevenZip x $installer "-o$installerExtract" -y -bso0 -bsp0 -bse0 *> $null
    if ($LASTEXITCODE -ne 0) { Fail 'EXTRACT_INSTALLER_FAILED' }
    $appArchive = Get-ChildItem -LiteralPath $installerExtract -Recurse -File -Filter 'app-64.7z' -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $appArchive) { Fail 'APP_ARCHIVE_MISSING' }
    $payload = Join-Path $smokeRoot 'payload'
    New-Item -ItemType Directory -Path $payload -Force | Out-Null
    & $sevenZip x $appArchive.FullName "-o$payload" -y -bso0 -bsp0 -bse0 *> $null
    if ($LASTEXITCODE -ne 0) { Fail 'EXTRACT_PAYLOAD_FAILED' }
    $exe = Get-ChildItem -LiteralPath $payload -Recurse -File -Filter 'DeepSeek Harness.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exe) { Fail 'APP_EXE_MISSING' }

    $runtimePath = Join-Path $exe.Directory.FullName 'resources\runtime\primary-runtime\runtime.json'
    if (-not (Test-Path -LiteralPath $runtimePath)) { Fail 'RUNTIME_JSON_MISSING' }
    try {
        $runtime = Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json
    } catch {
        Fail 'RUNTIME_JSON_INVALID'
    }
    if ($runtime.desktopVersion -ne $ExpectedHostVersion -or $runtime.platform -ne 'win32' -or $runtime.arch -ne 'x64' -or $runtime.node -ne $ExpectedRuntimeNode -or $runtime.pnpm -ne $ExpectedRuntimePnpm) {
        Fail 'RUNTIME_VERSION_MISMATCH'
    }
    $exeSignature = Get-AuthenticodeSignature -LiteralPath $exe.FullName
    if ($exeSignature.Status -ne 'Valid' -or $null -eq $exeSignature.SignerCertificate -or $exeSignature.SignerCertificate.Subject -notmatch [regex]::Escape($ExpectedSignerText)) {
        Fail 'EXTRACTED_SIGNATURE_INVALID'
    }
    if (([string]$exe.VersionInfo.FileVersion).Trim() -ne $ExpectedHostVersion) { Fail 'EXTRACTED_VERSION_MISMATCH' }

    $payloadFull = [System.IO.Path]::GetFullPath($payload).TrimEnd('\', '/')
    $nodeCandidate = Join-Path $exe.Directory.FullName 'resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
    if (-not (Test-Path -LiteralPath $nodeCandidate -PathType Leaf)) { Fail 'BUNDLED_NODE_MISSING' }
    try {
        $nodeReal = (Resolve-Path -LiteralPath $nodeCandidate -ErrorAction Stop).ProviderPath
    } catch {
        Fail 'BUNDLED_NODE_MISSING'
    }
    $nodeRealFull = [System.IO.Path]::GetFullPath($nodeReal)
    $payloadPrefix = $payloadFull + [System.IO.Path]::DirectorySeparatorChar
    if (-not $nodeRealFull.StartsWith($payloadPrefix, [System.StringComparison]::OrdinalIgnoreCase)) { Fail 'BUNDLED_NODE_PATH_UNSAFE' }
    $nodeItem = Get-Item -LiteralPath $nodeRealFull
    if (($nodeItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { Fail 'BUNDLED_NODE_PATH_UNSAFE' }
    $nodeVersionRaw = @(& $nodeRealFull --version 2>$null)
    $nodeVersionExit = $LASTEXITCODE
    $nodeVersionText = if ($nodeVersionRaw.Count -gt 0) { ([string]$nodeVersionRaw[0]).Trim() } else { '' }
    if ($nodeVersionExit -ne 0 -or $nodeVersionText -ne ('v' + $ExpectedRuntimeNode)) { Fail 'BUNDLED_NODE_VERSION_MISMATCH' }

    $appAsarPath = Join-Path $exe.Directory.FullName 'resources\app.asar'
    if (-not (Test-Path -LiteralPath $appAsarPath -PathType Leaf)) { Fail 'APP_ASAR_MISSING' }
    try {
        $appAsarItem = Get-Item -LiteralPath $appAsarPath -Force -ErrorAction Stop
    } catch {
        Fail 'APP_ASAR_MISSING'
    }
    if ($appAsarItem.PSIsContainer -or $appAsarItem.Length -le 0) { Fail 'APP_ASAR_INVALID' }
    if (($appAsarItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { Fail 'APP_ASAR_UNSAFE' }
    $appAsarFull = [System.IO.Path]::GetFullPath($appAsarItem.FullName)
    if (-not $appAsarFull.StartsWith($payloadPrefix, [System.StringComparison]::OrdinalIgnoreCase)) { Fail 'APP_ASAR_UNSAFE' }
    $expectedWelcomePath = Join-Path $appAsarFull 'renderer\welcome.html'

    if (-not ('HostSmokeWin32' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class HostSmokeWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct USEROBJECTFLAGS {
        public int fInherit;
        public int fReserved;
        public uint dwFlags;
    }

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

    [DllImport("user32.dll")]
    public static extern IntPtr GetProcessWindowStation();

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetUserObjectInformation(IntPtr hObj, int nIndex, out USEROBJECTFLAGS pvInfo, int nLength, out uint lpnLengthNeeded);

    public static bool HasUsableSize(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        RECT rect;
        if (!GetWindowRect(hWnd, out rect)) return false;
        return (rect.Right - rect.Left) >= 300 && (rect.Bottom - rect.Top) >= 200;
    }

    public static bool WindowStationVisible() {
        IntPtr handle = GetProcessWindowStation();
        if (handle == IntPtr.Zero) return false;
        USEROBJECTFLAGS flags;
        uint needed;
        if (!GetUserObjectInformation(handle, 1, out flags, Marshal.SizeOf(typeof(USEROBJECTFLAGS)), out needed)) return false;
        return (flags.dwFlags & 1u) != 0u;
    }
}
'@
    }

    $dshHome = Join-Path $smokeRoot 'dsh-home'
    $userData = Join-Path $smokeRoot 'user-data'
    New-Item -ItemType Directory -Path $dshHome -Force | Out-Null
    New-Item -ItemType Directory -Path $userData -Force | Out-Null

    if (-not (Test-LocalTestPortAvailable -Port $RemoteDebugPort)) { Fail 'TEST_PORT_IN_USE' }

    $psi = [System.Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = $exe.FullName
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.RedirectStandardInput = $false
    $psi.WorkingDirectory = $exe.Directory.FullName
    $psi.ArgumentList.Add("--remote-debugging-port=$RemoteDebugPort")
    $psi.ArgumentList.Add('--remote-debugging-address=127.0.0.1')
    $psi.ArgumentList.Add('--user-data-dir=' + $userData)
    $psi.Environment.Clear()
    $allowedEnv = @(
        'SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'PATHEXT', 'PATH',
        'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData',
        'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles', 'CommonProgramFiles(x86)',
        'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS'
    )
    foreach ($name in $allowedEnv) {
        $value = [System.Environment]::GetEnvironmentVariable($name)
        if ($null -ne $value) { $psi.Environment[$name] = $value }
    }
    $psi.Environment['DSH_HOME'] = $dshHome
    $proc = [System.Diagnostics.Process]::new()
    $proc.StartInfo = $psi
    $launchAttempted = $true
    try {
        if (-not $proc.Start()) { Fail 'LAUNCH_FAILED' }
        $processStarted = $true
    } catch {
        Fail 'LAUNCH_FAILED'
    }
    try {
        $stdoutDrain = $proc.StandardOutput.BaseStream.CopyToAsync([System.IO.Stream]::Null)
        $stderrDrain = $proc.StandardError.BaseStream.CopyToAsync([System.IO.Stream]::Null)
    } catch {
        Fail 'OUTPUT_DISCARD_FAILED'
    }

    $visibleFound = $false
    $minimizedState = $false
    $usableFound = $false
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
        if ($proc.HasExited) { break }
        $candidates = @()
        try {
            $candidates = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
                try { $_.Path -eq $exe.FullName } catch { $false }
            })
        } catch {
            $candidates = @()
        }
        foreach ($candidate in $candidates) {
            try {
                $candidate.Refresh()
            } catch {
                $observationRefreshFailures++
            }
            $handle = $candidate.MainWindowHandle
            if ($handle -eq [IntPtr]::Zero) { continue }
            $visibleNow = [HostSmokeWin32]::IsWindowVisible($handle)
            $minimizedNow = [HostSmokeWin32]::IsIconic($handle)
            if (-not $visibleNow) { continue }
            $visibleFound = $true
            $minimizedState = [bool]$minimizedNow
            if (-not $minimizedNow -and [HostSmokeWin32]::HasUsableSize($handle)) {
                $usableFound = $true
                break
            }
        }
        if ($usableFound) { break }
        Start-Sleep -Milliseconds 500
    }
    $windowVisible = $visibleFound -and ($usableFound -or $minimizedState)
    $windowMinimized = $minimizedState
    $windowStationVisible = [HostSmokeWin32]::WindowStationVisible()

    if ($usableFound -and $windowStationVisible) {
        $cdpScript = Join-Path $PSScriptRoot 'cdp-plugins-smoke.mjs'
        $nodeOutput = @(& $nodeRealFull $cdpScript $RemoteDebugPort $expectedWelcomePath 2>$null)
        $nodeExit = $LASTEXITCODE
        if ($nodeExit -ne 0) { Fail 'CDP_FAILED' }
        $nodeLine = @($nodeOutput | Where-Object { $_ -is [string] -and $_.Trim().StartsWith('{') }) | Select-Object -Last 1
        if (-not $nodeLine) { Fail 'CDP_OUTPUT_INVALID' }
        try {
            $cdp = $nodeLine.Trim() | ConvertFrom-Json
        } catch {
            Fail 'CDP_OUTPUT_INVALID'
        }
        $propertyNames = @($cdp.PSObject.Properties.Name)
        $hasUiObservations = ($propertyNames -contains 'renderNonBlank') -and ($propertyNames -contains 'initialDialogPresent') -and ($propertyNames -contains 'pluginsPageOpened')
        if ($hasUiObservations) {
            $renderNonBlank = [bool]$cdp.renderNonBlank
            $initialDialogPresent = [bool]$cdp.initialDialogPresent
            $pluginsPageOpened = [bool]$cdp.pluginsPageOpened
            $bringToFrontOk = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'bringToFrontOk')
            $initialPluginsPageOpen = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'initialPluginsPageOpen')
            $clickSent = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'clickSent')
            $allowedVisibilityStates = @('visible', 'hidden', 'prerender', 'unknown', 'not_observed')
            $allowedPngStatuses = @('OK', 'INPUT_INVALID', 'BASE64_INVALID', 'TRUNCATED', 'SIGNATURE_INVALID', 'CHUNK_INVALID', 'CRC_INVALID', 'IHDR_INVALID', 'UNSUPPORTED_FORMAT', 'IDAT_MISSING', 'INFLATE_FAILED', 'RAW_LENGTH_INVALID', 'FILTER_INVALID', 'MISSING_IEND', 'NOT_CAPTURED', 'NOT_OBSERVED')
            $allowedColorClasses = @('NOT_DECODED', 'SINGLE_COLOR', 'FEW_COLORS', 'MANY_COLORS', 'NOT_OBSERVED')
            $beforeVisibilityState = Select-HostSmokeSafeEnum -Value (Get-HostSmokeCdpField -Cdp $cdp -Name 'beforeVisibilityState') -Allowed $allowedVisibilityStates -Default 'not_observed'
            $afterVisibilityState = Select-HostSmokeSafeEnum -Value (Get-HostSmokeCdpField -Cdp $cdp -Name 'afterVisibilityState') -Allowed $allowedVisibilityStates -Default 'not_observed'
            $beforeHasBody = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'beforeHasBody')
            $afterHasBody = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'afterHasBody')
            $beforeHasText = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'beforeHasText')
            $afterHasText = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'afterHasText')
            $beforeHasVisibleStructure = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'beforeHasVisibleStructure')
            $afterHasVisibleStructure = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'afterHasVisibleStructure')
            $beforeScreenshotAttempted = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'beforeScreenshotAttempted')
            $afterScreenshotAttempted = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'afterScreenshotAttempted')
            $beforeScreenshotCaptured = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'beforeScreenshotCaptured')
            $afterScreenshotCaptured = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'afterScreenshotCaptured')
            $beforePngDecoded = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'beforePngDecoded')
            $afterPngDecoded = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'afterPngDecoded')
            $beforePngStatus = Select-HostSmokeSafeEnum -Value (Get-HostSmokeCdpField -Cdp $cdp -Name 'beforePngStatus') -Allowed $allowedPngStatuses -Default 'NOT_OBSERVED'
            $afterPngStatus = Select-HostSmokeSafeEnum -Value (Get-HostSmokeCdpField -Cdp $cdp -Name 'afterPngStatus') -Allowed $allowedPngStatuses -Default 'NOT_OBSERVED'
            $beforeColorClass = Select-HostSmokeSafeEnum -Value (Get-HostSmokeCdpField -Cdp $cdp -Name 'beforeColorClass') -Allowed $allowedColorClasses -Default 'NOT_OBSERVED'
            $afterColorClass = Select-HostSmokeSafeEnum -Value (Get-HostSmokeCdpField -Cdp $cdp -Name 'afterColorClass') -Allowed $allowedColorClasses -Default 'NOT_OBSERVED'
            $beforeRenderNonBlank = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'beforeRenderNonBlank')
            $afterRenderNonBlank = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'afterRenderNonBlank')
            $beforePaintStable = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'beforePaintStable')
            $afterPaintStable = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'afterPaintStable')
            $renderChanged = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'renderChanged')
            $allowedRenderComparisons = @('DIFFERENT', 'SAME', 'NOT_COMPARABLE', 'NOT_OBSERVED')
            $renderComparison = Select-HostSmokeSafeEnum -Value (Get-HostSmokeCdpField -Cdp $cdp -Name 'renderComparison') -Allowed $allowedRenderComparisons -Default 'NOT_OBSERVED'
            $welcomeWindowDetected = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'welcomeWindowDetected')
            $welcomeSkipActionSent = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'welcomeSkipActionSent')
            $welcomeWindowClosed = [bool](Get-HostSmokeCdpField -Cdp $cdp -Name 'welcomeWindowClosed')
            if ($cdp.ok -eq $true) {
                $observedFailureCode = 'OK'
            } elseif ($cdp.failureCode) {
                $candidateCode = [string]$cdp.failureCode
                $observedFailureCode = if ($candidateCode -cmatch '^[A-Z0-9_]+$') { $candidateCode } else { 'UI_FAILED' }
            } else {
                $observedFailureCode = 'UI_FAILED'
            }
        } else {
            $candidateCode = if ($cdp.failureCode) { [string]$cdp.failureCode } else { 'CDP_FAILED' }
            $safeCode = if ($candidateCode -cmatch '^[A-Z0-9_]+$') { $candidateCode } else { 'CDP_FAILED' }
            Fail $safeCode
        }
    }

    $postVisibleFound = $false
    $postMinimizedState = $false
    $postUsableFound = $false
    $postWindowDeadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $postWindowDeadline) {
        if ($proc.HasExited) { break }
        $postCandidates = @()
        try {
            $postCandidates = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
                try { $_.Path -eq $exe.FullName } catch { $false }
            })
        } catch {
            $postCandidates = @()
        }
        foreach ($candidate in $postCandidates) {
            try {
                $candidate.Refresh()
            } catch {
                $observationRefreshFailures++
            }
            $handle = $candidate.MainWindowHandle
            if ($handle -eq [IntPtr]::Zero) { continue }
            $visibleNow = [HostSmokeWin32]::IsWindowVisible($handle)
            $minimizedNow = [HostSmokeWin32]::IsIconic($handle)
            if (-not $visibleNow) { continue }
            $postVisibleFound = $true
            $postMinimizedState = [bool]$minimizedNow
            if (-not $minimizedNow -and [HostSmokeWin32]::HasUsableSize($handle)) {
                $postUsableFound = $true
                break
            }
        }
        if ($postUsableFound) { break }
        Start-Sleep -Milliseconds 500
    }
    $windowVisible = $postVisibleFound -and ($postUsableFound -or $postMinimizedState)
    $windowMinimized = $postMinimizedState
    $windowStationVisible = [HostSmokeWin32]::WindowStationVisible()

    try {
        $proc.Refresh()
    } catch {
        $observationRefreshFailures++
        Fail 'PROCESS_REFRESH_FAILED'
    }
    $processAlive = -not $proc.HasExited
    $verdict = Get-HostSmokeVerdict -ProcessAlive $processAlive -WindowVisible $windowVisible -WindowMinimized $windowMinimized -WindowStationVisible $windowStationVisible -RenderNonBlank $renderNonBlank -InitialDialogPresent $initialDialogPresent -PluginsPageOpened $pluginsPageOpened -ObservedFailureCode $observedFailureCode -CleanupFailed $false
    if (-not $verdict.Passed) { Fail $verdict.FailureCode }
} catch {
    $message = $_.Exception.Message
    if ($message -match '^__SMOKE__([A-Z0-9_]+)$') {
        $failureCode = $Matches[1]
    } else {
        $failureCode = 'UNEXPECTED_FAILURE'
    }
} finally {
    $cleanupProblem = $false
    try {
        if ($exe) {
            $running = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
                try { $_.Path -eq $exe.FullName } catch { $false }
            })
            foreach ($item in $running) {
                try {
                    Stop-Process -Id $item.Id -Force -ErrorAction Stop
                } catch {
                    $cleanupProblem = $true
                    $cleanupIssues += 'PROCESS_STOP_FAILED'
                }
            }
            $waitDeadline = (Get-Date).AddSeconds(5)
            while ((Get-Date) -lt $waitDeadline) {
                $still = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
                    try { $_.Path -eq $exe.FullName } catch { $false }
                })
                if ($still.Count -eq 0) { break }
                Start-Sleep -Milliseconds 200
            }
            $still = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
                try { $_.Path -eq $exe.FullName } catch { $false }
            })
            if ($still.Count -gt 0) {
                $cleanupProblem = $true
                $cleanupIssues += 'PROCESS_STILL_RUNNING'
            }
        }
        if ($proc -and $processStarted) {
            try {
                $proc.Refresh()
            } catch {
                $cleanupProblem = $true
                $cleanupIssues += 'PROC_REFRESH_FAILED'
            }
            if (-not $proc.HasExited) {
                try {
                    Stop-Process -Id $proc.Id -Force -ErrorAction Stop
                } catch {
                    $cleanupProblem = $true
                    $cleanupIssues += 'PROC_STOP_FAILED'
                }
                try {
                    if (-not $proc.WaitForExit(5000)) {
                        $cleanupProblem = $true
                        $cleanupIssues += 'PROC_STILL_RUNNING'
                    }
                } catch {
                    $cleanupProblem = $true
                    $cleanupIssues += 'PROC_WAIT_FAILED'
                }
            }
        }
    } catch {
        $cleanupProblem = $true
        $cleanupIssues += 'PROCESS_CLEANUP_UNEXPECTED'
    }

    if ($smokeRootCreatedByThisRun -and $smokeRoot) {
        try {
            if (-not (Test-SmokeRootDeletionAllowed -SmokeRoot $smokeRoot -RunnerTemp $runnerTempFull)) {
                $cleanupProblem = $true
                $cleanupIssues += 'TEMP_ROOT_UNSAFE'
            } else {
                $rootExists = $true
                try {
                    $rootExists = Test-Path -LiteralPath $smokeRoot
                } catch {
                    $rootExists = $true
                    $cleanupProblem = $true
                    $cleanupIssues += 'TEMP_ROOT_INSPECT_FAILED'
                }
                if ($rootExists) {
                    $cleanupItem = $null
                    try {
                        $cleanupItem = Get-Item -LiteralPath $smokeRoot -Force -ErrorAction Stop
                    } catch {
                        $cleanupProblem = $true
                        $cleanupIssues += 'TEMP_ROOT_INSPECT_FAILED'
                    }
                    if ($null -ne $cleanupItem) {
                        $cleanupParent = $null
                        try {
                            if ($null -ne $cleanupItem.Parent) {
                                $cleanupParent = [System.IO.Path]::GetFullPath($cleanupItem.Parent.FullName).TrimEnd('\', '/')
                            }
                        } catch {
                            $cleanupParent = $null
                        }
                        if (-not $cleanupItem.PSIsContainer -or
                            (($cleanupItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) -or
                            $cleanupItem.Name -cne $smokeLeaf -or
                            $cleanupParent -ine $runnerTempFull) {
                            $cleanupProblem = $true
                            $cleanupIssues += 'TEMP_ROOT_UNSAFE'
                        } else {
                            try {
                                Remove-Item -LiteralPath $smokeRoot -Recurse -Force -ErrorAction Stop
                            } catch {
                                $cleanupProblem = $true
                                $cleanupIssues += 'TEMP_ROOT_REMOVE_FAILED'
                            }
                            try {
                                if (Test-Path -LiteralPath $smokeRoot) {
                                    $cleanupProblem = $true
                                    $cleanupIssues += 'TEMP_ROOT_REMAINS'
                                }
                            } catch {
                                $cleanupProblem = $true
                                $cleanupIssues += 'TEMP_ROOT_INSPECT_FAILED'
                            }
                        }
                    }
                }
            }
        } catch {
            $cleanupProblem = $true
            $cleanupIssues += 'TEMP_CLEANUP_UNEXPECTED'
        }
    }
    $cleanupFailed = $cleanupProblem
}

$cleanupIssueCodes = @($cleanupIssues | Where-Object { $_ -cmatch '^[A-Z0-9_]+$' } | Select-Object -Unique)

if ($cleanupFailed -and -not $failureCode) { $failureCode = 'CLEANUP_FAILED' }

if ($failureCode) {
    $safeFailure = [ordered]@{
        ok = $false
        hostVersion = $ExpectedHostVersion
        failureCode = $failureCode
    }
    if ($launchAttempted) {
        $safeFailure.nodeVersion = $ExpectedRuntimeNode
        $safeFailure.processAlive = $processAlive
        $safeFailure.windowVisible = $windowVisible
        $safeFailure.windowMinimized = $windowMinimized
        $safeFailure.windowStationVisible = $windowStationVisible
        $safeFailure.renderNonBlank = $renderNonBlank
        $safeFailure.initialDialogPresent = $initialDialogPresent
        $safeFailure.pluginsPageOpened = $pluginsPageOpened
        $safeFailure.bringToFrontOk = $bringToFrontOk
        $safeFailure.initialPluginsPageOpen = $initialPluginsPageOpen
        $safeFailure.clickSent = $clickSent
        $safeFailure.beforeVisibilityState = $beforeVisibilityState
        $safeFailure.afterVisibilityState = $afterVisibilityState
        $safeFailure.beforeHasBody = $beforeHasBody
        $safeFailure.afterHasBody = $afterHasBody
        $safeFailure.beforeHasText = $beforeHasText
        $safeFailure.afterHasText = $afterHasText
        $safeFailure.beforeHasVisibleStructure = $beforeHasVisibleStructure
        $safeFailure.afterHasVisibleStructure = $afterHasVisibleStructure
        $safeFailure.beforeScreenshotAttempted = $beforeScreenshotAttempted
        $safeFailure.afterScreenshotAttempted = $afterScreenshotAttempted
        $safeFailure.beforeScreenshotCaptured = $beforeScreenshotCaptured
        $safeFailure.afterScreenshotCaptured = $afterScreenshotCaptured
        $safeFailure.beforePngDecoded = $beforePngDecoded
        $safeFailure.afterPngDecoded = $afterPngDecoded
        $safeFailure.beforePngStatus = $beforePngStatus
        $safeFailure.afterPngStatus = $afterPngStatus
        $safeFailure.beforeColorClass = $beforeColorClass
        $safeFailure.afterColorClass = $afterColorClass
        $safeFailure.beforeRenderNonBlank = $beforeRenderNonBlank
        $safeFailure.afterRenderNonBlank = $afterRenderNonBlank
        $safeFailure.beforePaintStable = $beforePaintStable
        $safeFailure.afterPaintStable = $afterPaintStable
        $safeFailure.renderChanged = $renderChanged
        $safeFailure.renderComparison = $renderComparison
        $safeFailure.welcomeWindowDetected = $welcomeWindowDetected
        $safeFailure.welcomeSkipActionSent = $welcomeSkipActionSent
        $safeFailure.welcomeWindowClosed = $welcomeWindowClosed
    }
    if ($observationRefreshFailures -gt 0) { $safeFailure.refreshFailures = $observationRefreshFailures }
    $safeFailure.cleanupFailed = $cleanupFailed
    if ($cleanupIssueCodes.Count -gt 0) { $safeFailure.cleanupIssueCodes = $cleanupIssueCodes }
    Write-Output ('HOST_SMOKE_RESULT ' + ($safeFailure | ConvertTo-Json -Compress))
    exit 1
}

$safeSuccess = [ordered]@{
    ok = $true
    hostVersion = $ExpectedHostVersion
    nodeVersion = $ExpectedRuntimeNode
    processAlive = $processAlive
    windowVisible = $windowVisible
    windowMinimized = $windowMinimized
    windowStationVisible = $windowStationVisible
    renderNonBlank = $renderNonBlank
    initialDialogPresent = $initialDialogPresent
    pluginsPageOpened = $pluginsPageOpened
    bringToFrontOk = $bringToFrontOk
    initialPluginsPageOpen = $initialPluginsPageOpen
    clickSent = $clickSent
    beforeVisibilityState = $beforeVisibilityState
    afterVisibilityState = $afterVisibilityState
    beforeHasBody = $beforeHasBody
    afterHasBody = $afterHasBody
    beforeHasText = $beforeHasText
    afterHasText = $afterHasText
    beforeHasVisibleStructure = $beforeHasVisibleStructure
    afterHasVisibleStructure = $afterHasVisibleStructure
    beforeScreenshotAttempted = $beforeScreenshotAttempted
    afterScreenshotAttempted = $afterScreenshotAttempted
    beforeScreenshotCaptured = $beforeScreenshotCaptured
    afterScreenshotCaptured = $afterScreenshotCaptured
    beforePngDecoded = $beforePngDecoded
    afterPngDecoded = $afterPngDecoded
    beforePngStatus = $beforePngStatus
    afterPngStatus = $afterPngStatus
    beforeColorClass = $beforeColorClass
    afterColorClass = $afterColorClass
    beforeRenderNonBlank = $beforeRenderNonBlank
    afterRenderNonBlank = $afterRenderNonBlank
    beforePaintStable = $beforePaintStable
    afterPaintStable = $afterPaintStable
    renderChanged = $renderChanged
    renderComparison = $renderComparison
    welcomeWindowDetected = $welcomeWindowDetected
    welcomeSkipActionSent = $welcomeSkipActionSent
    welcomeWindowClosed = $welcomeWindowClosed
}
Write-Output ('HOST_SMOKE_RESULT ' + ($safeSuccess | ConvertTo-Json -Compress))
exit 0

# Candidate defaults are the frozen v0.2.0 final candidate (S=ac3f1b6a…,
# D3_final2=e4ea96a3… on temporary branch test/v020-acceptance-ac3f1b6a); the workflow
# passes the same three values explicitly. Previous r4/rc.1 chains stay in git history.
param(
    [string]$Spec = 'github:YangAeronautics/Werden-Science#e4ea96a3a9a481f737d1317c3059780d459aca93',
    [string]$SourceCommit = 'ac3f1b6a31f402c9900398a203ee56d3c47f8016',
    [string]$DistCommit = 'e4ea96a3a9a481f737d1317c3059780d459aca93',
    [string]$HostVersion = '0.3.0-rc.4',
    [string]$PlaywrightCoreVersion = '1.66.1',
    [int]$InstallTimeoutSeconds = 1200,
    [int]$UiTimeoutSeconds = 1200,
    [int]$RestartTimeoutSeconds = 600,
    [int]$AfterUninstallTimeoutSeconds = 300,
    [int]$LaunchWaitSeconds = 150
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'

. (Join-Path $PSScriptRoot 'desktop-guards.ps1')

# Host version whitelist lives in desktop-guards.ps1: rc.5 from the official
# Windows stable feed, rc.4/rc.3/rc.2 from W140 installers-verification.json,
# and rc.1 from W169 rc1-precheck.json. Unknown versions are rejected before
# any write, download, extraction, or process start.
$hostSpec = Get-DesktopHostVersionSpec -HostVersion $HostVersion
$safeHostVersion = if ($hostSpec.Supported) { $hostSpec.Version } else { 'UNKNOWN' }
$ExpectedHostVersion = $safeHostVersion
$ExpectedInstallerPath = if ($hostSpec.Supported) { $hostSpec.UrlPath } else { '' }
$InstallerUrl = if ($hostSpec.Supported) { 'https://download.deepseek.com' + $ExpectedInstallerPath } else { '' }
$ExpectedInstallerBytes = if ($hostSpec.Supported) { [long]$hostSpec.Bytes } else { [long]0 }
$ExpectedInstallerSha512Base64 = if ($hostSpec.Supported) { $hostSpec.Sha512Base64 } else { '' }
$ExpectedWelcomeVersion = if ($hostSpec.Supported) { $hostSpec.WelcomeVersion } else { '' }
$ExpectedSignerText = 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.'
$ExpectedRuntimeNode = '24.22.3'
$ExpectedRuntimePnpm = '11.28.5'

function Fail {
    param([Parameter(Mandatory = $true)][string]$Code)
    if ($Code -cnotmatch '^[A-Z0-9_]+$') { $Code = 'UNEXPECTED_SCRIPT_ERROR' }
    throw [System.Exception]::new("__DESKTOP__$Code")
}

function Test-LocalPortAvailable {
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
            try { $listener.Stop() } catch { $available = $false }
        }
    }
    return $available
}

function Get-FreeDebugPort {
    foreach ($port in 9226..9299) {
        if (Test-LocalPortAvailable -Port $port) { return $port }
    }
    return 0
}

function Start-IsolatedProcess {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [Parameter(Mandatory = $true)][hashtable]$Environment,
        [Parameter(Mandatory = $true)][string]$WorkingDirectory,
        [Parameter(Mandatory = $true)][string]$StdoutPath,
        [Parameter(Mandatory = $true)][string]$StderrPath
    )
    $psi = [System.Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = $FilePath
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.RedirectStandardInput = $false
    $psi.WorkingDirectory = $WorkingDirectory
    foreach ($arg in $Arguments) { $psi.ArgumentList.Add($arg) }
    $psi.Environment.Clear()
    foreach ($key in $Environment.Keys) { $psi.Environment[[string]$key] = [string]$Environment[$key] }
    $proc = [System.Diagnostics.Process]::new()
    $proc.StartInfo = $psi
    $outStream = [System.IO.File]::Open($StdoutPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::ReadWrite)
    $errStream = [System.IO.File]::Open($StderrPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::ReadWrite)
    try {
        if (-not $proc.Start()) { throw 'PROCESS_START_FAILED' }
    } catch {
        try { $outStream.Dispose() } catch { }
        try { $errStream.Dispose() } catch { }
        throw
    }
    $outTask = $proc.StandardOutput.BaseStream.CopyToAsync($outStream)
    $errTask = $proc.StandardError.BaseStream.CopyToAsync($errStream)
    return @{
        Process = $proc; OutStream = $outStream; ErrStream = $errStream;
        OutTask = $outTask; ErrTask = $errTask; OutPath = $StdoutPath; ErrPath = $StderrPath
    }
}

function Complete-IsolatedProcess {
    param([Parameter(Mandatory = $true)][hashtable]$Handle)
    try { if ($Handle.OutTask -and -not $Handle.OutTask.IsCompleted) { [void]$Handle.OutTask.Wait(10000) } } catch { }
    try { if ($Handle.ErrTask -and -not $Handle.ErrTask.IsCompleted) { [void]$Handle.ErrTask.Wait(10000) } } catch { }
    try { if ($Handle.OutStream) { $Handle.OutStream.Dispose() } } catch { }
    try { if ($Handle.ErrStream) { $Handle.ErrStream.Dispose() } } catch { }
}

function Stop-IsolatedProcess {
    param([AllowNull()][hashtable]$Handle)
    if ($null -eq $Handle) { return }
    try {
        $proc = $Handle.Process
        if ($null -ne $proc) {
            try { $proc.Refresh() } catch { }
            if (-not $proc.HasExited) {
                & taskkill.exe /PID $proc.Id /T /F *> $null
                [void]$proc.WaitForExit(5000)
            }
        }
    } catch { }
    Complete-IsolatedProcess -Handle $Handle
}

function Wait-IsolatedProcess {
    param([Parameter(Mandatory = $true)][hashtable]$Handle, [Parameter(Mandatory = $true)][int]$TimeoutSeconds)
    try {
        $exited = $Handle.Process.WaitForExit($TimeoutSeconds * 1000)
    } catch {
        return $false
    }
    if (-not $exited) { return $false }
    Complete-IsolatedProcess -Handle $Handle
    return $true
}

function Get-BaseChildEnvironment {
    $names = @(
        'SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'PATHEXT',
        'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
        'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles', 'CommonProgramFiles(x86)'
    )
    $envMap = @{}
    foreach ($name in $names) {
        $value = [System.Environment]::GetEnvironmentVariable($name)
        if ($null -ne $value) { $envMap[$name] = $value }
    }
    return $envMap
}

function Get-IsolatedHomeEnvironment {
    param([Parameter(Mandatory = $true)][string]$HomeRoot, [Parameter(Mandatory = $true)][string]$TempPath)
    $envMap = Get-BaseChildEnvironment
    $envMap['HOME'] = $HomeRoot
    $envMap['USERPROFILE'] = $HomeRoot
    $envMap['APPDATA'] = Join-Path $HomeRoot 'AppData\Roaming'
    $envMap['LOCALAPPDATA'] = Join-Path $HomeRoot 'AppData\Local'
    $envMap['TEMP'] = $TempPath
    $envMap['TMP'] = $TempPath
    return $envMap
}

function Test-DesktopProcessAlive {
    param([Parameter(Mandatory = $true)][string]$ExePath)
    $procs = @()
    try {
        $procs = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
            try { $_.Path -eq $ExePath } catch { $false }
        })
    } catch {
        $procs = @()
    }
    return ($procs.Count -gt 0)
}

function Get-DesktopWindowState {
    param([Parameter(Mandatory = $true)][string]$ExePath)
    $state = [ordered]@{
        Alive = $false; Visible = $false; Minimized = $false; Usable = $false;
        StationVisible = $false; Handle = [IntPtr]::Zero
    }
    $procs = @()
    try {
        $procs = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
            try { $_.Path -eq $ExePath } catch { $false }
        })
    } catch {
        $procs = @()
    }
    foreach ($candidate in $procs) {
        $state.Alive = $true
        try { $candidate.Refresh() } catch { }
        $handle = $candidate.MainWindowHandle
        if ($handle -eq [IntPtr]::Zero) { continue }
        try {
            $visible = [DesktopAcceptanceWin32]::IsWindowVisible($handle)
            $minimized = [DesktopAcceptanceWin32]::IsIconic($handle)
            if ($visible) {
                $state.Visible = $true
                if ($minimized) { $state.Minimized = $true }
                if (-not $minimized -and [DesktopAcceptanceWin32]::HasUsableSize($handle)) {
                    $state.Usable = $true
                    $state.Handle = $handle
                } elseif ($state.Handle -eq [IntPtr]::Zero) {
                    $state.Handle = $handle
                }
            }
        } catch { }
    }
    try { $state.StationVisible = [DesktopAcceptanceWin32]::WindowStationVisible() } catch { $state.StationVisible = $false }
    return [pscustomobject]$state
}

function Wait-DesktopWindowReady {
    param([Parameter(Mandatory = $true)][string]$ExePath, [Parameter(Mandatory = $true)][int]$TimeoutSeconds)
    if (-not ('DesktopAcceptanceWin32' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class DesktopAcceptanceWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct USEROBJECTFLAGS { public int fInherit; public int fReserved; public uint dwFlags; }

    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll", SetLastError = true)] public static extern bool GetUserObjectInformation(IntPtr hObj, int nIndex, out USEROBJECTFLAGS pvInfo, int nLength, out uint lpnLengthNeeded);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    public static bool RequestGracefulClose(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        // WM_CLOSE lets Electron run its normal shutdown path and Chromium flush DOMStorage/localStorage.
        return PostMessage(hWnd, 0x0010u, IntPtr.Zero, IntPtr.Zero);
    }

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
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $last = $null
    while ((Get-Date) -lt $deadline) {
        $last = Get-DesktopWindowState -ExePath $ExePath
        if ($last.Alive -and $last.Visible -and -not $last.Minimized -and $last.Usable) { return $last }
        if ($last.Visible -and $last.Handle -ne [IntPtr]::Zero) {
            try {
                if ($last.Minimized) { [void][DesktopAcceptanceWin32]::ShowWindowAsync($last.Handle, 9) }
                [void][DesktopAcceptanceWin32]::SetForegroundWindow($last.Handle)
            } catch { }
        }
        Start-Sleep -Milliseconds 500
    }
    if ($null -ne $last) { return $last }
    return [pscustomobject]@{ Alive = $false; Visible = $false; Minimized = $false; Usable = $false; StationVisible = $false; Handle = [IntPtr]::Zero }
}

function Stop-DesktopProcesses {
    param([Parameter(Mandatory = $true)][string]$ExePath)
    try {
        $procs = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
            try { $_.Path -eq $ExePath } catch { $false }
        })
        foreach ($proc in $procs) {
            & taskkill.exe /PID $proc.Id /T /F *> $null
        }
    } catch { }
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
        if (-not (Test-DesktopProcessAlive -ExePath $ExePath)) { return $true }
        Start-Sleep -Milliseconds 300
    }
    return (-not (Test-DesktopProcessAlive -ExePath $ExePath))
}

function Stop-DesktopProcessesGracefully {
    # W438 fallback only. W446 proved the official app intercepts WM_CLOSE and hides to tray
    # instead of exiting, so WM_CLOSE cannot guarantee a storage flush. The primary stop path is
    # explicit Electron session.flushStorageData() via Invoke-DesktopStorageFlush; this function
    # is retained only as a bounded fallback when the inspector flush is unavailable.
    param([Parameter(Mandatory = $true)][string]$ExePath, [int]$GracefulTimeoutSeconds = 20)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $requested = 0
    $handles = @()
    try {
        $procs = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object {
            try { $_.Path -eq $ExePath } catch { $false }
        })
        foreach ($proc in $procs) {
            try {
                $proc.Refresh()
                if ($proc.MainWindowHandle -ne [IntPtr]::Zero) { $handles += $proc.MainWindowHandle }
            } catch { }
        }
        if ($handles.Count -eq 0) {
            try {
                $state = Get-DesktopWindowState -ExePath $ExePath
                if ($state.Handle -ne [IntPtr]::Zero) { $handles += $state.Handle }
            } catch { }
        }
        $handles = @($handles | Select-Object -Unique)
        foreach ($h in $handles) {
            try {
                if ('DesktopAcceptanceWin32' -as [type]) {
                    if ([DesktopAcceptanceWin32]::RequestGracefulClose($h)) { $requested++ }
                }
            } catch { }
        }
        if ($requested -eq 0) {
            foreach ($proc in $procs) {
                try { if ($proc.CloseMainWindow()) { $requested++ } } catch { }
            }
        }
    } catch { }
    if ($requested -gt 0) {
        $deadline = (Get-Date).AddSeconds($GracefulTimeoutSeconds)
        while ((Get-Date) -lt $deadline) {
            if (-not (Test-DesktopProcessAlive -ExePath $ExePath)) {
                $sw.Stop()
                return [pscustomobject]@{ Stopped = $true; Mode = 'GRACEFUL_WM_CLOSE'; Requested = $requested; WaitMs = [int]$sw.ElapsedMilliseconds }
            }
            Start-Sleep -Milliseconds 200
        }
    }
    $sw.Stop()
    $gracefulWaitMs = [int]$sw.ElapsedMilliseconds
    $forceOk = Stop-DesktopProcesses -ExePath $ExePath
    return [pscustomobject]@{ Stopped = $forceOk; Mode = 'TASKKILL_FALLBACK'; Requested = $requested; WaitMs = $gracefulWaitMs }
}

function Invoke-DesktopStorageFlush {
    # W438: explicit Electron DOMStorage flush via main-process Node inspector
    # (session.flushStorageData()). WM_CLOSE cannot be used: the official app intercepts window
    # close and hides to tray instead of exiting (W446 evidence). All assertions stay unchanged.
    param([int]$InspectPort, [string]$Label, [string]$AuditDir)
    $out = [ordered]@{ Ok = $false; Mode = 'FLUSH_HELPER_FAILED'; Api = 'NONE'; SessionCount = 0; FlushedSessions = 0; WaitMs = 0; TimedOut = $false; ExitCode = -1 }
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    try {
        $flushResultPath = Join-Path $AuditDir ("storage-flush-$Label.json")
        if (Test-Path -LiteralPath $flushResultPath) { Remove-Item -LiteralPath $flushResultPath -Force }
        $run = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'desktop-acceptance.mjs') -ScriptArguments @('--mode', 'flush-storage', '--inspect-port', [string]$InspectPort, '--result-out', $flushResultPath) -LogStem ("storage-flush-$Label") -TimeoutSeconds 45
        $out.TimedOut = [bool]$run.TimedOut
        $out.ExitCode = [int]$run.ExitCode
        if (Test-Path -LiteralPath $flushResultPath) {
            $j = Get-Content -LiteralPath $flushResultPath -Raw | ConvertFrom-Json
            $out.Ok = [bool]$j.ok
            $out.Mode = [string]$j.failureCode
            $out.Api = [string]$j.api
            $out.SessionCount = [int]$j.sessionCount
            $out.FlushedSessions = [int]$j.flushedSessions
        } elseif ($run.TimedOut) { $out.Mode = 'FLUSH_HELPER_TIMEOUT' } else { $out.Mode = 'FLUSH_RESULT_MISSING' }
    } catch { $out.Mode = 'FLUSH_HELPER_EXCEPTION' }
    $sw.Stop()
    $out.WaitMs = [int]$sw.ElapsedMilliseconds
    return [pscustomobject]$out
}

function Wait-CdpPortReady {
    param([Parameter(Mandatory = $true)][int]$Port, [Parameter(Mandatory = $true)][int]$TimeoutSeconds)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $url = "http://127.0.0.1:$Port/json/list"
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
            if ($resp.StatusCode -eq 200 -and $resp.Content) { return $true }
        } catch { }
        Start-Sleep -Milliseconds 700
    }
    return $false
}

function Get-HostLogScan {
    param(
        [Parameter(Mandatory = $true)][string]$OutPath,
        [Parameter(Mandatory = $true)][string]$ErrPath
    )
    $text = ''
    $outBytes = 0
    $errBytes = 0
    if (Test-Path -LiteralPath $OutPath) {
        try { $outBytes = (Get-Item -LiteralPath $OutPath).Length } catch { }
        try { $content = Get-Content -LiteralPath $OutPath -Raw -ErrorAction SilentlyContinue; if ($null -ne $content) { $text += [string]$content } } catch { }
    }
    if (Test-Path -LiteralPath $ErrPath) {
        try { $errBytes = (Get-Item -LiteralPath $ErrPath).Length } catch { }
        try { $content = Get-Content -LiteralPath $ErrPath -Raw -ErrorAction SilentlyContinue; if ($null -ne $content) { $text += [string]$content } } catch { }
    }
    return [ordered]@{
        Available = ($outBytes -gt 0 -or $errBytes -gt 0)
        SkippingCount = ([regex]::Matches($text, 'skipping profile bundle')).Count
        DisablingCount = ([regex]::Matches($text, 'disabling profile plugin')).Count
        OutBytes = [int]$outBytes
        ErrBytes = [int]$errBytes
    }
}

$failureCode = $null
$cleanupFailed = $false
$cleanupIssues = @()
$runnerTempFull = $null
$root = $null
$rootCreated = $false
$exePath = $null
$dshHome = $null
$auditDir = $null
$configPath = $null
$script:currentDesktop = $null
$script:activeHandles = @()
$result = [ordered]@{
    schema = 'werden-desktop-acceptance-result-v1'
    ok = $false
    surface = 'Desktop'
    hostVersion = $ExpectedHostVersion
    welcomeVersion = $ExpectedWelcomeVersion
    nodeVersion = $ExpectedRuntimeNode
    pnpmVersion = $ExpectedRuntimePnpm
    playwrightCoreVersion = $PlaywrightCoreVersion
    spec = $Spec
    sourceCommit = $SourceCommit
    distCommit = $DistCommit
    failureCode = 'NOT_RUN'
    stages = [ordered]@{}
}

# ---- Hard CI guard: must pass before ANY write, download, extraction, or process start. ----
$runnerTempValid = $false
try {
    if (Test-RunnerTempPathFormat -Path $env:RUNNER_TEMP) {
        $candidateTemp = [System.IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\', '/')
        if (Test-Path -LiteralPath $candidateTemp -PathType Container) {
            $runnerTempItem = Get-Item -LiteralPath $candidateTemp -Force -ErrorAction Stop
            $candidateItemFull = [System.IO.Path]::GetFullPath($runnerTempItem.FullName).TrimEnd('\', '/')
            if ($runnerTempItem.PSIsContainer -and
                (($runnerTempItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) -and
                ($candidateItemFull -ieq $candidateTemp)) {
                $runnerTempFull = $candidateItemFull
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

$guard = Get-DesktopAcceptanceGuardResult `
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
    $guardFailure = [ordered]@{ ok = $false; surface = 'Desktop'; hostVersion = $ExpectedHostVersion; failureCode = $guard.FailureCode }
    Write-Output ('DESKTOP_ACCEPTANCE_RESULT ' + ($guardFailure | ConvertTo-Json -Compress))
    exit 1
}
if (-not $hostSpec.Supported) {
    $unsupportedFailure = [ordered]@{ ok = $false; surface = 'Desktop'; hostVersion = 'UNKNOWN'; failureCode = 'HOST_VERSION_UNSUPPORTED' }
    Write-Output ('DESKTOP_ACCEPTANCE_RESULT ' + ($unsupportedFailure | ConvertTo-Json -Compress))
    exit 1
}
if (-not (Test-DesktopCandidateIdentity -Spec $Spec -SourceCommit $SourceCommit -DistCommit $DistCommit)) {
    $identityFailure = [ordered]@{ ok = $false; surface = 'Desktop'; hostVersion = $ExpectedHostVersion; failureCode = 'CANDIDATE_IDENTITY_INVALID' }
    Write-Output ('DESKTOP_ACCEPTANCE_RESULT ' + ($identityFailure | ConvertTo-Json -Compress))
    exit 1
}

$exitCode = 1
try {
    # ---- Guarded run: all side effects are below this line. ----
    $sensitivePatterns = @(
        'GITHUB_', 'ACTIONS_', 'RUNNER_', 'INPUT_', 'TOKEN', 'SECRET',
        'PASSWORD', 'CREDENTIAL', 'PRIVATE_KEY', 'API_KEY', 'DEEPSEEK',
        'OPENAI', 'ANTHROPIC'
    )
    foreach ($envName in @([System.Environment]::GetEnvironmentVariables().Keys)) {
        $upperName = ([string]$envName).ToUpperInvariant()
        $shouldStrip = $false
        foreach ($pattern in $sensitivePatterns) {
            if ($upperName.Contains($pattern)) { $shouldStrip = $true; break }
        }
        if ($shouldStrip) {
            try { [System.Environment]::SetEnvironmentVariable([string]$envName, $null, 'Process') } catch { Fail 'ENV_SANITIZE_FAILED' }
        }
    }

    $rootLeaf = 'desktop-acceptance-' + [guid]::NewGuid().ToString('N')
    $candidateRoot = Join-Path $runnerTempFull $rootLeaf
    if (-not (Test-AcceptanceRootDeletionAllowed -RootPath $candidateRoot -RunnerTemp $runnerTempFull)) { Fail 'TEMP_PATH_UNSAFE' }
    if (Test-Path -LiteralPath $candidateRoot) { Fail 'TEMP_PATH_COLLISION' }
    try {
        New-Item -ItemType Directory -Path $candidateRoot -ErrorAction Stop | Out-Null
        $root = $candidateRoot
        $rootCreated = $true
    } catch {
        Fail 'TEMP_CREATE_FAILED'
    }

    $homeDir = Join-Path $root 'home'
    $dshHome = Join-Path $root 'dsh-home'
    $userData = Join-Path $root 'user-data'
    $userDataInit = Join-Path $root 'user-data-init'
    $dataRoot = Join-Path $root 'science-root'
    $importsDir = Join-Path $root 'imports'
    $tempDir = Join-Path $root 'tmp'
    $auditDir = Join-Path $root 'audit'
    $harnessDir = Join-Path $root 'harness'
    $storeDir = Join-Path $root 'pnpm-store'
    $cacheDir = Join-Path $root 'pnpm-cache'
    $pwRoot = Join-Path $root 'pw'
    foreach ($dir in @($homeDir, (Join-Path $homeDir 'AppData\Roaming'), (Join-Path $homeDir 'AppData\Local'), $dshHome, $userData, $userDataInit, $dataRoot, $importsDir, $tempDir, $auditDir, $harnessDir, $storeDir, $cacheDir, $pwRoot)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }

    # ---- Fixed official installer for the selected host version: download, verify, extract. ----
    $sevenZip = $null
    $sevenZipCommand = Get-Command '7z.exe' -ErrorAction SilentlyContinue
    if ($sevenZipCommand) { $sevenZip = $sevenZipCommand.Source }
    elseif (Test-Path -LiteralPath 'C:\Program Files\7-Zip\7z.exe') { $sevenZip = 'C:\Program Files\7-Zip\7z.exe' }
    if (-not $sevenZip) { Fail 'SEVENZIP_UNAVAILABLE' }
    $curl = (Get-Command 'curl.exe' -ErrorAction SilentlyContinue).Source
    if (-not $curl) { Fail 'CURL_UNAVAILABLE' }

    $installer = Join-Path $root 'installer.exe'
    $finalUrl = & $curl -q --location --fail --silent --show-error --proto '=https' --proto-redir '=https' --tlsv1.2 --connect-timeout 30 --max-time 300 --max-filesize 400000000 --output $installer --write-out '%{url_effective}' $InstallerUrl 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $finalUrl) { Fail 'DOWNLOAD_FAILED' }
    try {
        $finalUri = [System.Uri]::new(([string]($finalUrl | Select-Object -Last 1)).Trim())
    } catch { Fail 'SOURCE_INVALID' }
    if ($finalUri.Scheme -ne 'https' -or $finalUri.Host -ne 'download.deepseek.com' -or $finalUri.AbsolutePath -ne $ExpectedInstallerPath -or $finalUri.Query) { Fail 'SOURCE_INVALID' }
    $installerItem = Get-Item -LiteralPath $installer
    if ($installerItem.Length -ne $ExpectedInstallerBytes) { Fail 'BYTES_MISMATCH' }
    $hashHex = (Get-FileHash -Algorithm SHA512 -LiteralPath $installer).Hash
    $hashBase64 = [Convert]::ToBase64String([Convert]::FromHexString($hashHex))
    if ($hashBase64 -cne $ExpectedInstallerSha512Base64) { Fail 'SHA512_MISMATCH' }
    $installerSignature = Get-AuthenticodeSignature -LiteralPath $installer
    if ($installerSignature.Status -ne 'Valid' -or $null -eq $installerSignature.SignerCertificate -or $installerSignature.SignerCertificate.Subject -notmatch [regex]::Escape($ExpectedSignerText)) { Fail 'SIGNATURE_INVALID' }
    if (([string]$installerItem.VersionInfo.FileVersion).Trim() -ne $ExpectedHostVersion) { Fail 'VERSION_MISMATCH' }

    $installerExtract = Join-Path $root 'installer-extract'
    New-Item -ItemType Directory -Path $installerExtract -Force | Out-Null
    & $sevenZip x $installer "-o$installerExtract" -y -bso0 -bsp0 -bse0 *> $null
    if ($LASTEXITCODE -ne 0) { Fail 'EXTRACT_INSTALLER_FAILED' }
    $appArchive = Get-ChildItem -LiteralPath $installerExtract -Recurse -File -Filter 'app-64.7z' -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $appArchive) { Fail 'APP_ARCHIVE_MISSING' }
    $payload = Join-Path $root 'payload'
    New-Item -ItemType Directory -Path $payload -Force | Out-Null
    & $sevenZip x $appArchive.FullName "-o$payload" -y -bso0 -bsp0 -bse0 *> $null
    if ($LASTEXITCODE -ne 0) { Fail 'EXTRACT_PAYLOAD_FAILED' }
    $exe = Get-ChildItem -LiteralPath $payload -Recurse -File -Filter 'DeepSeek Harness.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exe) { Fail 'APP_EXE_MISSING' }
    $exePath = $exe.FullName
    $rcRoot = $exe.Directory.FullName
    $payloadFull = [System.IO.Path]::GetFullPath($payload).TrimEnd('\', '/')
    $payloadPrefix = $payloadFull + [System.IO.Path]::DirectorySeparatorChar

    $runtimePath = Join-Path $rcRoot 'resources\runtime\primary-runtime\runtime.json'
    if (-not (Test-Path -LiteralPath $runtimePath)) { Fail 'RUNTIME_JSON_MISSING' }
    try { $runtime = Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json } catch { Fail 'RUNTIME_JSON_INVALID' }
    if ($runtime.desktopVersion -ne $ExpectedHostVersion -or $runtime.platform -ne 'win32' -or $runtime.arch -ne 'x64' -or $runtime.node -ne $ExpectedRuntimeNode -or $runtime.pnpm -ne $ExpectedRuntimePnpm) { Fail 'RUNTIME_VERSION_MISMATCH' }
    $exeSignature = Get-AuthenticodeSignature -LiteralPath $exePath
    if ($exeSignature.Status -ne 'Valid' -or $null -eq $exeSignature.SignerCertificate -or $exeSignature.SignerCertificate.Subject -notmatch [regex]::Escape($ExpectedSignerText)) { Fail 'EXTRACTED_SIGNATURE_INVALID' }
    if (([string]$exe.VersionInfo.FileVersion).Trim() -ne $ExpectedHostVersion) { Fail 'EXTRACTED_VERSION_MISMATCH' }
    $nodeCandidate = Join-Path $rcRoot 'resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
    if (-not (Test-Path -LiteralPath $nodeCandidate -PathType Leaf)) { Fail 'BUNDLED_NODE_MISSING' }
    try { $nodeReal = (Resolve-Path -LiteralPath $nodeCandidate -ErrorAction Stop).ProviderPath } catch { Fail 'BUNDLED_NODE_MISSING' }
    $nodeRealFull = [System.IO.Path]::GetFullPath($nodeReal)
    if (-not $nodeRealFull.StartsWith($payloadPrefix, [System.StringComparison]::OrdinalIgnoreCase)) { Fail 'BUNDLED_NODE_PATH_UNSAFE' }
    $nodeItem = Get-Item -LiteralPath $nodeRealFull
    if (($nodeItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { Fail 'BUNDLED_NODE_PATH_UNSAFE' }
    $nodeVersionRaw = @(& $nodeRealFull --version 2>$null)
    $nodeVersionText = if ($nodeVersionRaw.Count -gt 0) { ([string]$nodeVersionRaw[0]).Trim() } else { '' }
    if ($LASTEXITCODE -ne 0 -or $nodeVersionText -ne ('v' + $ExpectedRuntimeNode)) { Fail 'BUNDLED_NODE_VERSION_MISMATCH' }
    $appAsarPath = Join-Path $rcRoot 'resources\app.asar'
    if (-not (Test-Path -LiteralPath $appAsarPath -PathType Leaf)) { Fail 'APP_ASAR_MISSING' }
    $appAsarFull = [System.IO.Path]::GetFullPath($appAsarPath)
    if (-not $appAsarFull.StartsWith($payloadPrefix, [System.StringComparison]::OrdinalIgnoreCase)) { Fail 'APP_ASAR_UNSAFE' }
    $expectedWelcomePath = Join-Path $appAsarFull 'renderer\welcome.html'
    $dshCliJsPath = Join-Path $appAsarFull 'dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js'
    $dshCliShim = Join-Path $rcRoot 'resources\runtime\cli\bin\dsh.cmd'
    if (-not (Test-Path -LiteralPath $dshCliShim -PathType Leaf)) { Fail 'DESKTOP_CLI_SHIM_MISSING' }
    $pnpmMjsPath = Join-Path $rcRoot 'resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs'
    if (-not (Test-Path -LiteralPath $pnpmMjsPath -PathType Leaf)) { Fail 'BUNDLED_PNPM_MISSING' }
    $scriptDir = $PSScriptRoot
    $fixtureSrc = Join-Path $scriptDir 'fixture'

    # ---- Config for Node scripts / verifiers. ----
    $config = [ordered]@{
        schema = 'werden-desktop-acceptance-config-v1'
        surface = 'Desktop'
        dshVersion = $ExpectedHostVersion
        welcomeVersion = $ExpectedWelcomeVersion
        rcRoot = $rcRoot
        base = $root
        home = $homeDir
        dshHome = $dshHome
        profile = 'desktop'
        userData = $userData
        dataRoot = $dataRoot
        imports = $importsDir
        temp = $tempDir
        audit = $auditDir
        harness = $harnessDir
        receipt = (Join-Path $harnessDir 'receipt.jsonl')
        fixtureSrc = $fixtureSrc
        fixturePackage = '@werden-qa/rc-pilot-scripted-model'
        fixtureModule = 'rc-pilot-scripted-model'
        topicId = 'a4b1c2d3-0004-4c00-9000-000000000004'
        topicTitle = 'rc-pilot 离线脚本最小科研路径'
        customPresetId = 'werden-rc-pilot-reviewer'
        customPresetName = 'RC Pilot 自定义复核'
        provider = 'werden-rc-pilot-offline'
        model = 'rc-pilot-scripted'
        spec = $Spec
        sourceCommit = $SourceCommit
        distCommit = $DistCommit
    }
    $configPath = Join-Path $root 'desktop-config.json'
    $config | ConvertTo-Json -Depth 8 | Set-Content -Path $configPath -Encoding UTF8

    # ---- Install Playwright core (no browsers downloaded) into the isolated temp tree. ----
    $pwPackage = [ordered]@{ name = 'desktop-acceptance-pw'; private = $true; type = 'module' }
    $pwPackage | ConvertTo-Json -Compress | Set-Content -Path (Join-Path $pwRoot 'package.json') -Encoding ASCII
    $pwEnv = Get-IsolatedHomeEnvironment -HomeRoot $homeDir -TempPath $tempDir
    $pwEnv['ELECTRON_RUN_AS_NODE'] = '1'
    $pwEnv['pnpm_config_store_dir'] = $storeDir
    $pwEnv['pnpm_config_cache_dir'] = $cacheDir
    $pwEnv['PATH'] = (Join-Path $rcRoot 'resources\runtime\bin') + ';' + (Split-Path -Parent $nodeRealFull) + ';' + $env:SystemRoot + '\system32;' + $env:SystemRoot
    $pwHandle = Start-IsolatedProcess -FilePath $nodeRealFull -Arguments @('--expose-internals', $pnpmMjsPath, 'add', "playwright-core@$PlaywrightCoreVersion", '--ignore-scripts', '--store-dir', $storeDir, '--cache-dir', $cacheDir, '--reporter=append-only') -Environment $pwEnv -WorkingDirectory $pwRoot -StdoutPath (Join-Path $root 'pw-install-out.log') -StderrPath (Join-Path $root 'pw-install-err.log')
    $pwOk = Wait-IsolatedProcess -Handle $pwHandle -TimeoutSeconds 360
    if (-not $pwOk) { Stop-IsolatedProcess -Handle $pwHandle; Fail 'PLAYWRIGHT_INSTALL_TIMEOUT' }
    $pwExit = $pwHandle.Process.ExitCode
    if ($pwExit -ne 0) { Fail 'PLAYWRIGHT_INSTALL_FAILED' }
    $pwPkgPath = Join-Path $pwRoot 'node_modules\playwright-core\package.json'
    if (-not (Test-Path -LiteralPath $pwPkgPath)) { Fail 'PLAYWRIGHT_MODULE_MISSING' }
    $pwPkg = Get-Content -LiteralPath $pwPkgPath -Raw | ConvertFrom-Json
    if ($pwPkg.version -ne $PlaywrightCoreVersion) { Fail 'PLAYWRIGHT_VERSION_MISMATCH' }
    $result.stages['setup'] = [ordered]@{
        installerVerified = $true
        nodeVersion = $ExpectedRuntimeNode
        pnpmVersion = $ExpectedRuntimePnpm
        playwrightCoreVersion = [string]$pwPkg.version
        cliShimPresent = $true
    }

    # ---- Launch helper environment. ----
    $desktopEnv = Get-IsolatedHomeEnvironment -HomeRoot $homeDir -TempPath $tempDir
    $desktopEnv['DSH_HOME'] = $dshHome
    $desktopEnv['PATH'] = $env:SystemRoot + '\system32;' + $env:SystemRoot + ';' + $rcRoot
    $cliEnv = Get-IsolatedHomeEnvironment -HomeRoot $homeDir -TempPath $tempDir
    $cliEnv['DSH_HOME'] = $dshHome
    $cliEnv['ELECTRON_RUN_AS_NODE'] = '1'
    $cliEnv['pnpm_config_store_dir'] = $storeDir
    $cliEnv['pnpm_config_cache_dir'] = $cacheDir
    $cliEnv['PATH'] = (Join-Path $rcRoot 'resources\runtime\bin') + ';' + (Split-Path -Parent $nodeRealFull) + ';' + $env:SystemRoot + '\system32;' + $env:SystemRoot
    $nodeEnv = Get-IsolatedHomeEnvironment -HomeRoot $homeDir -TempPath $tempDir
    $nodeEnv['PATH'] = (Split-Path -Parent $nodeRealFull) + ';' + $env:SystemRoot + '\system32;' + $env:SystemRoot
    $nodeEnv['DESKTOP_ACCEPTANCE_PW_ROOT'] = $pwRoot

    function Invoke-BundledNode {
        param(
            [Parameter(Mandatory = $true)][string]$ScriptPath,
            [Parameter(Mandatory = $true)][string[]]$ScriptArguments,
            [Parameter(Mandatory = $true)][string]$LogStem,
            [Parameter(Mandatory = $true)][int]$TimeoutSeconds,
            [AllowNull()][hashtable]$ExtraEnvironment = $null
        )
        $envMap = $nodeEnv.Clone()
        if ($null -ne $ExtraEnvironment) { foreach ($k in $ExtraEnvironment.Keys) { $envMap[[string]$k] = [string]$ExtraEnvironment[$k] } }
        $outPath = Join-Path $auditDir ($LogStem + '-out.log')
        $errPath = Join-Path $auditDir ($LogStem + '-err.log')
        $handle = Start-IsolatedProcess -FilePath $nodeRealFull -Arguments (@($ScriptPath) + $ScriptArguments) -Environment $envMap -WorkingDirectory $root -StdoutPath $outPath -StderrPath $errPath
        $done = Wait-IsolatedProcess -Handle $handle -TimeoutSeconds $TimeoutSeconds
        if (-not $done) {
            Stop-IsolatedProcess -Handle $handle
            return @{ ExitCode = -1; TimedOut = $true; Stdout = ''; Stderr = '' }
        }
        $stdout = ''
        $stderr = ''
        try { $stdout = [string](Get-Content -LiteralPath $outPath -Raw -ErrorAction SilentlyContinue) } catch { $stdout = '' }
        try { $stderr = [string](Get-Content -LiteralPath $errPath -Raw -ErrorAction SilentlyContinue) } catch { $stderr = '' }
        return @{ ExitCode = [int]$handle.Process.ExitCode; TimedOut = $false; Stdout = $stdout; Stderr = $stderr }
    }

    function Invoke-DesktopCli {
        param(
            [Parameter(Mandatory = $true)][string[]]$CliArguments,
            [Parameter(Mandatory = $true)][string]$LogStem,
            [Parameter(Mandatory = $true)][int]$TimeoutSeconds
        )
        $arguments = @('--expose-internals', $dshCliJsPath) + $CliArguments
        $outPath = Join-Path $auditDir ($LogStem + '-out.log')
        $errPath = Join-Path $auditDir ($LogStem + '-err.log')
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $handle = Start-IsolatedProcess -FilePath $exePath -Arguments $arguments -Environment $cliEnv -WorkingDirectory $root -StdoutPath $outPath -StderrPath $errPath
        $done = Wait-IsolatedProcess -Handle $handle -TimeoutSeconds $TimeoutSeconds
        $sw.Stop()
        if (-not $done) {
            Stop-IsolatedProcess -Handle $handle
            return @{ ExitCode = -1; TimedOut = $true; ElapsedSeconds = [Math]::Round($sw.Elapsed.TotalSeconds, 1) }
        }
        return @{ ExitCode = [int]$handle.Process.ExitCode; TimedOut = $false; ElapsedSeconds = [Math]::Round($sw.Elapsed.TotalSeconds, 1) }
    }

    # ---- Stage 1: initialize fresh Desktop profile (official app boot, isolated temp roots). ----
    # W140 verified: Desktop's main process owns profile bootstrap, and Electron captures the
    # host child stderr internally (normal boot does not reliably emit `dsh web: http` on
    # Electron stdout). Success is therefore the official desktop profile manifest
    # (DSH_HOME/profiles/desktop/package.json with @deepseek-ai/dsh-desktop-host) plus a live
    # official process/window; captured stdout/stderr is only recorded for availability/counts.
    $initOut = Join-Path $root 'desktop-init-out.log'
    $initErr = Join-Path $root 'desktop-init-err.log'
    $initHandle = Start-IsolatedProcess -FilePath $exePath -Arguments @('--user-data-dir=' + $userDataInit) -Environment $desktopEnv -WorkingDirectory $rcRoot -StdoutPath $initOut -StderrPath $initErr
    $profilePkg = Join-Path $dshHome 'profiles\desktop\package.json'
    $initDeadline = (Get-Date).AddSeconds(180)
    $initReady = $false
    while ((Get-Date) -lt $initDeadline) {
        $proc = $initHandle.Process
        try { $proc.Refresh() } catch { }
        if ($proc.HasExited) { break }
        if (Test-Path -LiteralPath $profilePkg) {
            try {
                $manifestJson = Get-Content -LiteralPath $profilePkg -Raw -ErrorAction Stop
                if (Test-DesktopProfileManifestJson -Json $manifestJson) { $initReady = $true; break }
            } catch { }
        }
        Start-Sleep -Milliseconds 700
    }
    if (-not $initReady) {
        Stop-IsolatedProcess -Handle $initHandle
        [void](Stop-DesktopProcesses -ExePath $exePath)
        $initScanFail = Get-HostLogScan -OutPath $initOut -ErrPath $initErr
        $result.stages['profileInit'] = [ordered]@{
            ready = $false; bundleManifestVerified = $false;
            hostLogAvailable = $initScanFail.Available; skippingCount = $initScanFail.SkippingCount; disablingCount = $initScanFail.DisablingCount
        }
        Fail 'PROFILE_INIT_FAILED'
    }
    # Observe the real window/main process state (best-effort, never inferred from stdout);
    # process liveness of the official process is the required gate.
    $initWindow = Wait-DesktopWindowReady -ExePath $exePath -TimeoutSeconds 20
    $initProcessAlive = Test-DesktopProcessAlive -ExePath $exePath
    if (-not $initProcessAlive) {
        Stop-IsolatedProcess -Handle $initHandle
        [void](Stop-DesktopProcesses -ExePath $exePath)
        $result.stages['profileInit'] = [ordered]@{ ready = $true; bundleManifestVerified = $true; processAlive = $false }
        Fail 'PROFILE_INIT_PROCESS_EXITED'
    }
    Start-Sleep -Seconds 2
    $initBundlesValid = $false
    try {
        $finalInitManifest = Get-Content -LiteralPath $profilePkg -Raw -ErrorAction Stop
        $initBundlesValid = Test-DesktopProfileManifestJson -Json $finalInitManifest
    } catch { $initBundlesValid = $false }
    if (-not $initBundlesValid) {
        Stop-IsolatedProcess -Handle $initHandle
        [void](Stop-DesktopProcesses -ExePath $exePath)
        Fail 'PROFILE_INIT_FAILED'
    }
    Stop-IsolatedProcess -Handle $initHandle
    $initStopped = Stop-DesktopProcesses -ExePath $exePath
    if (-not $initStopped) { Fail 'PROFILE_INIT_STOP_FAILED' }
    $initScan = Get-HostLogScan -OutPath $initOut -ErrPath $initErr
    $result.stages['profileInit'] = [ordered]@{
        ready = $true
        bundleManifestVerified = $true
        processAlive = $true
        windowObserved = [bool]$initWindow.Visible
        windowUsable = [bool]$initWindow.Usable
        windowStationVisible = [bool]$initWindow.StationVisible
        stoppedBeforeInstall = $true
        hostLogAvailable = $initScan.Available
        skippingCount = $initScan.SkippingCount
        disablingCount = $initScan.DisablingCount
    }

    # Install must only run after the official bootstrap Desktop has fully exited and the
    # profile manifest is still valid on disk (W140: bundled CLI refuses without a profile).
    if (Test-DesktopProcessAlive -ExePath $exePath) { Fail 'PROFILE_INIT_NOT_READY_FOR_INSTALL' }
    if (-not (Test-Path -LiteralPath $profilePkg)) { Fail 'PROFILE_NOT_READY_FOR_INSTALL' }
    $preInstallManifestOk = $false
    try {
        $preInstallManifest = Get-Content -LiteralPath $profilePkg -Raw -ErrorAction Stop
        $preInstallManifestOk = Test-DesktopProfileManifestJson -Json $preInstallManifest
    } catch { $preInstallManifestOk = $false }
    if (-not $preInstallManifestOk) { Fail 'PROFILE_NOT_READY_FOR_INSTALL' }

    # ---- Stage 2: write temp data root/imports patch, official CLI install, enable fixture, then verify. ----
    $prepData = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'prepare-desktop-profile.mjs') -ScriptArguments @($configPath, 'data') -LogStem 'prepare-data' -TimeoutSeconds 60
    if ($prepData.TimedOut -or $prepData.ExitCode -ne 0) { Fail 'PREPARE_PROFILE_DATA_FAILED' }

    $patchPath = Join-Path $dshHome 'profiles\desktop\cordis.patch.yml'
    if (-not (Test-Path -LiteralPath $patchPath) -or ((Get-Content -LiteralPath $patchPath -Raw) -notmatch [regex]::Escape($dataRoot))) { Fail 'DATA_ROOT_PATCH_MISSING_BEFORE_INSTALL' }

    $installResult = Invoke-DesktopCli -CliArguments @('plugin', '--profile', 'desktop', 'add', $Spec, '--store-dir', $storeDir, '--cache-dir', $cacheDir) -LogStem 'install' -TimeoutSeconds $InstallTimeoutSeconds
    $installStage = [ordered]@{
        attempted = $true; ok = $false; exitCode = $installResult.ExitCode; elapsedSeconds = $installResult.ElapsedSeconds; timedOut = $installResult.TimedOut
    }
    $result.stages['install'] = $installStage
    if ($installResult.TimedOut) { Fail 'INSTALL_TIMEOUT' }
    if ($installResult.ExitCode -ne 0) { Fail 'INSTALL_FAILED' }

    # W144: the verifier intentionally checks the test fixture too, so enable the isolated
    # fixture (+ dataRoot/imports patch) after the official CLI install and before all 17 checks.
    $prepFull = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'prepare-desktop-profile.mjs') -ScriptArguments @($configPath, 'full') -LogStem 'prepare-full' -TimeoutSeconds 60
    if ($prepFull.TimedOut -or $prepFull.ExitCode -ne 0) { Fail 'PREPARE_PROFILE_FULL_FAILED' }

    $installVerify = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'verify-desktop-install.mjs') -ScriptArguments @($configPath) -LogStem 'verify-install' -TimeoutSeconds 60
    $installVerifyJson = $null
    try { $installVerifyJson = ($installVerify.Stdout.Trim() | ConvertFrom-Json) } catch { $installVerifyJson = $null }
    $installChecks = if ($null -ne $installVerifyJson) { $installVerifyJson.checks } else { $null }
    $installStage.verifyAllPass = ($null -ne $installVerifyJson) -and ($installVerifyJson.allPass -eq $true)
    $installStage.verifyChecks = $installChecks
    if ($installVerify.TimedOut -or $installVerify.ExitCode -ne 0 -or -not $installStage.verifyAllPass) { Fail 'INSTALL_VERIFY_FAILED' }
    $installStage.ok = $true

    # ---- Stage 3: real Desktop UI acceptance (Electron renderer over CDP). ----
    function Invoke-DesktopUiStage {
        param(
            [Parameter(Mandatory = $true)][string]$Label,
            [Parameter(Mandatory = $true)][string]$Mode,
            [Parameter(Mandatory = $true)][string]$UserDataPath,
            [Parameter(Mandatory = $true)][int]$UiTimeoutSeconds
        )
        $stage = [ordered]@{
            label = $Label; mode = $Mode; launched = $false; cdpReady = $false;
            windowVisible = $false; windowMinimized = $false; windowUsable = $false; windowStationVisible = $false;
            processAlive = $false; skippingCount = 0; disablingCount = 0; hostOutBytes = 0; hostErrBytes = 0;
            hostLogAvailable = $false; logScanMode = 'NOT_OBSERVED';
            uiOk = $false; ui = $null; failureCode = $null
        }
        $port = Get-FreeDebugPort
        if ($port -le 0) { $stage.failureCode = 'NO_FREE_DEBUG_PORT'; return $stage }
        $inspectPort = 0
        for ($cand = 9226; $cand -le 9299; $cand++) {
            if ($cand -ne $port -and (Test-LocalPortAvailable -Port $cand)) { $inspectPort = $cand; break }
        }
        if ($inspectPort -le 0) { $stage.failureCode = 'NO_FREE_INSPECTOR_PORT'; return $stage }
        $outPath = Join-Path $auditDir ("desktop-$Label-out.log")
        $errPath = Join-Path $auditDir ("desktop-$Label-err.log")
        try {
            $handle = Start-IsolatedProcess -FilePath $exePath -Arguments @("--inspect=127.0.0.1:$inspectPort", "--remote-debugging-port=$port", '--remote-debugging-address=127.0.0.1', "--user-data-dir=$UserDataPath") -Environment $desktopEnv -WorkingDirectory $rcRoot -StdoutPath $outPath -StderrPath $errPath
        } catch {
            $stage.failureCode = 'LAUNCH_FAILED'
            return $stage
        }
        $script:currentDesktop = $handle
        $stage.launched = $true
        $win = Wait-DesktopWindowReady -ExePath $exePath -TimeoutSeconds $LaunchWaitSeconds
        $stage.windowVisible = [bool]$win.Visible
        $stage.windowMinimized = [bool]$win.Minimized
        $stage.windowUsable = [bool]$win.Usable
        $stage.windowStationVisible = [bool]$win.StationVisible
        if (-not $win.Alive) { $stage.failureCode = 'PROCESS_NOT_RUNNING' }
        elseif (-not $win.StationVisible) { $stage.failureCode = 'WINDOW_STATION_NOT_VISIBLE' }
        elseif (-not $win.Visible) { $stage.failureCode = 'WINDOW_NOT_VISIBLE' }
        elseif ($win.Minimized) { $stage.failureCode = 'WINDOW_MINIMIZED' }
        elseif (-not $win.Usable) { $stage.failureCode = 'WINDOW_NOT_VISIBLE' }
        if ($null -eq $stage.failureCode) {
            $cdpOk = Wait-CdpPortReady -Port $port -TimeoutSeconds 120
            $stage.cdpReady = $cdpOk
            if (-not $cdpOk) { $stage.failureCode = 'CDP_NOT_READY' }
        }
        if ($null -eq $stage.failureCode) {
            $inspectOk = Wait-CdpPortReady -Port $inspectPort -TimeoutSeconds 30
            $stage['mainInspectorReady'] = $inspectOk
        }
        if ($null -eq $stage.failureCode) {
            $uiResultPath = Join-Path $auditDir ("ui-$Label.json")
            if (Test-Path -LiteralPath $uiResultPath) { Remove-Item -LiteralPath $uiResultPath -Force }
            $uiRun = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'desktop-acceptance.mjs') -ScriptArguments @('--port', [string]$port, '--welcome-file', $expectedWelcomePath, '--config', $configPath, '--mode', $Mode, '--result-out', $uiResultPath) -LogStem ("ui-$Label") -TimeoutSeconds $UiTimeoutSeconds
            if ($uiRun.TimedOut) {
                $stage.failureCode = 'UI_TIMEOUT'
            } elseif (-not (Test-Path -LiteralPath $uiResultPath)) {
                $stage.failureCode = 'UI_RESULT_MISSING'
            } else {
                $rawUi = ''
                try { $rawUi = Get-Content -LiteralPath $uiResultPath -Raw -ErrorAction Stop } catch { $rawUi = '' }
                $forbidden = @(Find-DesktopForbiddenOutputPatterns -Json $rawUi)
                if ($forbidden.Count -gt 0) {
                    $stage.failureCode = 'UNSAFE_OUTPUT_BLOCKED'
                } else {
                    try {
                        $uiObj = $rawUi | ConvertFrom-Json
                        $stage.ui = $uiObj
                        $stage.uiOk = ($uiObj.ok -eq $true)
                        if (-not $stage.uiOk) { $stage.failureCode = [string]$uiObj.failureCode }
                    } catch {
                        $stage.failureCode = 'UI_RESULT_INVALID'
                    }
                }
            }
        }
        $aliveAfter = Test-DesktopProcessAlive -ExePath $exePath
        $stage.processAlive = $aliveAfter
        $stage['storageFlushMode'] = 'NOT_RUN'
        $stage['storageFlushApi'] = 'NONE'
        $stage['storageFlushOk'] = $false
        $stage['storageFlushSessionCount'] = 0
        $stage['storageFlushFlushedSessions'] = 0
        $stage['storageFlushWaitMs'] = 0
        $flushOk = $false
        if ($aliveAfter) {
            $flushInfo = Invoke-DesktopStorageFlush -InspectPort $inspectPort -Label $Label -AuditDir $auditDir
            $stage['storageFlushMode'] = [string]$flushInfo.Mode
            $stage['storageFlushApi'] = [string]$flushInfo.Api
            $stage['storageFlushOk'] = [bool]$flushInfo.Ok
            $stage['storageFlushSessionCount'] = [int]$flushInfo.SessionCount
            $stage['storageFlushFlushedSessions'] = [int]$flushInfo.FlushedSessions
            $stage['storageFlushWaitMs'] = [int]$flushInfo.WaitMs
            $flushOk = [bool]$flushInfo.Ok
        }
        if ($aliveAfter -and $flushOk) {
            Start-Sleep -Milliseconds 1500
            $stopSw = [System.Diagnostics.Stopwatch]::StartNew()
            $stopOk = Stop-DesktopProcesses -ExePath $exePath
            $stopSw.Stop()
            $stage['gracefulStopMode'] = 'EXPLICIT_FLUSH_TASKKILL'
            $stage['gracefulStopRequested'] = 1
            $stage['gracefulStopWaitMs'] = [int]$stopSw.ElapsedMilliseconds
        } else {
            # Fallback only (WM_CLOSE cannot exit the official app; it hides to tray).
            $gracefulStop = Stop-DesktopProcessesGracefully -ExePath $exePath -GracefulTimeoutSeconds 5
            $stopOk = [bool]$gracefulStop.Stopped
            $stage['gracefulStopMode'] = [string]$gracefulStop.Mode
            $stage['gracefulStopRequested'] = [int]$gracefulStop.Requested
            $stage['gracefulStopWaitMs'] = [int]$gracefulStop.WaitMs
        }
        try {
            if ($null -ne $script:currentDesktop) {
                Stop-IsolatedProcess -Handle $script:currentDesktop
                $script:currentDesktop = $null
            }
        } catch { }
        $scan = Get-HostLogScan -OutPath $outPath -ErrPath $errPath
        $stage.skippingCount = $scan.SkippingCount
        $stage.disablingCount = $scan.DisablingCount
        $stage.hostOutBytes = $scan.OutBytes
        $stage.hostErrBytes = $scan.ErrBytes
        $stage.hostLogAvailable = [bool]$scan.Available
        # W140: Electron captures host stderr internally; captured Electron stdout/stderr is
        # best-effort only. Missing captured logs are neither success nor failure evidence.
        $stage.logScanMode = if ($scan.Available) { 'CAPTURED_OUTPUT_SCANNED' } else { 'CAPTURED_OUTPUT_UNAVAILABLE' }
        if ($null -eq $stage.failureCode) {
            $verdict = Get-DesktopLaunchVerdict -ProcessAlive $aliveAfter -WindowVisible ([bool]$win.Visible) -WindowMinimized ([bool]$win.Minimized) -WindowStationVisible ([bool]$win.StationVisible) -SkippingCount $scan.SkippingCount -DisablingCount $scan.DisablingCount -UiOk ([bool]$stage.uiOk) -CleanupFailed (-not $stopOk)
            if (-not $verdict.Passed) { $stage.failureCode = $verdict.FailureCode }
        }
        return $stage
    }

    $fullStage = Invoke-DesktopUiStage -Label 'full' -Mode 'full' -UserDataPath $userData -UiTimeoutSeconds $UiTimeoutSeconds
    $result.stages['full'] = $fullStage
    if ($null -ne $fullStage.failureCode) { Fail ([string]$fullStage.failureCode) }

    $runVerify = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'verify-desktop-run.mjs') -ScriptArguments @($configPath, 'run-verify.json') -LogStem 'verify-run' -TimeoutSeconds 90
    $runVerifyJson = $null
    try { $runVerifyJson = ($runVerify.Stdout.Trim() | ConvertFrom-Json) } catch { $runVerifyJson = $null }
    $scienceDigest = ''
    if ($null -ne $runVerifyJson) { $scienceDigest = [string]$runVerifyJson.digest }
    $result.stages['runVerify'] = [ordered]@{
        ok = (($null -ne $runVerifyJson) -and ($runVerifyJson.allPass -eq $true));
        receiptChecks = if ($null -ne $runVerifyJson) { $runVerifyJson.receiptChecks } else { $null };
        scienceChecks = if ($null -ne $runVerifyJson) { $runVerifyJson.scienceChecks } else { $null };
        scienceDigest = $scienceDigest
    }
    if ($runVerify.TimedOut -or $runVerify.ExitCode -ne 0 -or $null -eq $runVerifyJson -or -not $result.stages['runVerify'].ok) { Fail 'RUN_VERIFY_FAILED' }

    # ---- Stage 4: cold restart persistence (same DSH_HOME/userData/science root). ----
    $restartStage = Invoke-DesktopUiStage -Label 'restart' -Mode 'restart' -UserDataPath $userData -UiTimeoutSeconds $RestartTimeoutSeconds
    $result.stages['restart'] = $restartStage
    if ($null -ne $restartStage.failureCode) { Fail ([string]$restartStage.failureCode) }

    $restartVerify = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'verify-desktop-run.mjs') -ScriptArguments @($configPath, 'run-verify-restart.json') -LogStem 'verify-restart' -TimeoutSeconds 90
    $restartVerifyJson = $null
    try { $restartVerifyJson = ($restartVerify.Stdout.Trim() | ConvertFrom-Json) } catch { $restartVerifyJson = $null }
    $restartDigest = if ($null -ne $restartVerifyJson) { [string]$restartVerifyJson.digest } else { '' }
    $restartVerifyOk = ($null -ne $restartVerifyJson) -and ($restartVerifyJson.allPass -eq $true) -and ($restartDigest -ceq $scienceDigest) -and ($scienceDigest.Length -gt 0)
    $result.stages['restartVerify'] = [ordered]@{
        ok = $restartVerifyOk;
        receiptChecks = if ($null -ne $restartVerifyJson) { $restartVerifyJson.receiptChecks } else { $null };
        scienceChecks = if ($null -ne $restartVerifyJson) { $restartVerifyJson.scienceChecks } else { $null };
        dataDigestMatches = ($restartDigest -ceq $scienceDigest -and $scienceDigest.Length -gt 0)
    }
    if (-not $restartVerifyOk) { Fail 'PERSISTENCE_VERIFY_FAILED' }

    # ---- Stage 5: official CLI remove, data patch kept, fixture reference removed, strict residue verification. ----
    $removeResult = Invoke-DesktopCli -CliArguments @('plugin', '--profile', 'desktop', 'remove', '@werden-science/dsh-science', '--store-dir', $storeDir, '--cache-dir', $cacheDir) -LogStem 'remove' -TimeoutSeconds 600
    $removeStage = [ordered]@{
        attempted = $true; ok = $false; exitCode = $removeResult.ExitCode; elapsedSeconds = $removeResult.ElapsedSeconds; timedOut = $removeResult.TimedOut
    }
    $result.stages['remove'] = $removeStage
    if ($removeResult.TimedOut) { Fail 'REMOVE_TIMEOUT' }
    if ($removeResult.ExitCode -ne 0) { Fail 'REMOVE_FAILED' }
    $prepDataAfter = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'prepare-desktop-profile.mjs') -ScriptArguments @($configPath, 'data') -LogStem 'prepare-after-remove' -TimeoutSeconds 60
    if ($prepDataAfter.TimedOut -or $prepDataAfter.ExitCode -ne 0) { Fail 'PREPARE_PROFILE_DATA_FAILED_AFTER_REMOVE' }
    $removeStage.ok = $true

    $uninstallVerify = Invoke-BundledNode -ScriptPath (Join-Path $scriptDir 'verify-desktop-uninstalled.mjs') -ScriptArguments @($configPath, $scienceDigest) -LogStem 'verify-uninstalled' -TimeoutSeconds 90
    $uninstallVerifyJson = $null
    try { $uninstallVerifyJson = ($uninstallVerify.Stdout.Trim() | ConvertFrom-Json) } catch { $uninstallVerifyJson = $null }
    $uninstallVerifyOk = ($null -ne $uninstallVerifyJson) -and ($uninstallVerifyJson.allPass -eq $true)
    $result.stages['uninstallVerify'] = [ordered]@{
        ok = $uninstallVerifyOk;
        checks = if ($null -ne $uninstallVerifyJson) { $uninstallVerifyJson.checks } else { $null };
    }
    if ($uninstallVerify.TimedOut -or $uninstallVerify.ExitCode -ne 0 -or -not $uninstallVerifyOk) { Fail 'UNINSTALL_VERIFY_FAILED' }

    # ---- Stage 6: after-uninstall Desktop UI must show no Werden entry or workbench. ----
    $afterStage = Invoke-DesktopUiStage -Label 'after-uninstall' -Mode 'after-uninstall' -UserDataPath $userData -UiTimeoutSeconds $AfterUninstallTimeoutSeconds
    $result.stages['afterUninstall'] = $afterStage
    if ($null -ne $afterStage.failureCode) { Fail ([string]$afterStage.failureCode) }

    $result.ok = $true
    $result.failureCode = 'OK'
    $exitCode = 0
} catch {
    $message = [string]$_.Exception.Message
    if ($message -match '__DESKTOP__([A-Z0-9_]+)') {
        $failureCode = $Matches[1]
    } else {
        $failureCode = 'UNEXPECTED_SCRIPT_ERROR'
    }
    $result.ok = $false
    $result.failureCode = $failureCode
    $exitCode = 1
} finally {
    try {
        if ($null -ne $script:currentDesktop) {
            try { Stop-IsolatedProcess -Handle $script:currentDesktop } catch { $cleanupIssues += 'PROCESS_HANDLE_CLEANUP_FAILED' }
            $script:currentDesktop = $null
        }
        if ($exePath) {
            if (-not (Stop-DesktopProcesses -ExePath $exePath)) {
                $cleanupFailed = $true
                $cleanupIssues += 'DESKTOP_PROCESS_REMAINS'
            }
        }
    } catch {
        $cleanupFailed = $true
        $cleanupIssues += 'PROCESS_CLEANUP_UNEXPECTED'
    }
    if ($rootCreated -and $root) {
        try {
            if (-not (Test-AcceptanceRootDeletionAllowed -RootPath $root -RunnerTemp $runnerTempFull)) {
                $cleanupFailed = $true
                $cleanupIssues += 'TEMP_ROOT_UNSAFE'
            } else {
                $rootItem = $null
                try { $rootItem = Get-Item -LiteralPath $root -Force -ErrorAction Stop } catch { $rootItem = $null }
                if ($null -ne $rootItem) {
                    $rootFull = [System.IO.Path]::GetFullPath($rootItem.FullName).TrimEnd('\', '/')
                    $parentFull = ''
                    if ($null -ne $rootItem.Parent) { $parentFull = [System.IO.Path]::GetFullPath($rootItem.Parent.FullName).TrimEnd('\', '/') }
                    if (-not $rootItem.PSIsContainer -or (($rootItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) -or $rootItem.Name -cne $rootLeaf -or $rootFull -ine $root -or $parentFull -ine $runnerTempFull) {
                        $cleanupFailed = $true
                        $cleanupIssues += 'TEMP_ROOT_UNSAFE'
                    } else {
                        try { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop } catch { $cleanupFailed = $true; $cleanupIssues += 'TEMP_ROOT_REMOVE_FAILED' }
                        if (Test-Path -LiteralPath $root) { $cleanupFailed = $true; $cleanupIssues += 'TEMP_ROOT_REMAINS' }
                    }
                }
            }
        } catch {
            $cleanupFailed = $true
            $cleanupIssues += 'TEMP_CLEANUP_UNEXPECTED'
        }
    }
    $issueCodes = @($cleanupIssues | Where-Object { $_ -cmatch '^[A-Z0-9_]+$' } | Select-Object -Unique)
    $result['cleanup'] = [ordered]@{ failed = $cleanupFailed; issueCodes = $issueCodes }
    if ($cleanupFailed) {
        $result.ok = $false
        if ($result.failureCode -eq 'OK' -or $result.failureCode -eq 'NOT_RUN') { $result.failureCode = 'CLEANUP_FAILED' }
        $exitCode = 1
    }
}

$json = $result | ConvertTo-Json -Depth 16 -Compress
$forbidden = @(Find-DesktopForbiddenOutputPatterns -Json $json)
if ($forbidden.Count -gt 0) {
    $json = ([ordered]@{ ok = $false; surface = 'Desktop'; hostVersion = $ExpectedHostVersion; failureCode = 'UNSAFE_OUTPUT_BLOCKED' } | ConvertTo-Json -Compress)
    $exitCode = 1
}
Write-Output ('DESKTOP_ACCEPTANCE_RESULT ' + $json)
exit $exitCode

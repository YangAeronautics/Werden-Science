# Pester tests for the offline installer orchestration module (design v2 §3, §6, §7).
# Syntax is Pester 3.4 compatible (Windows PowerShell 5.1 ships 3.4) and also runs on Pester 5.
# These tests never launch an installer, the official Desktop, or the Desktop CLI.

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Import-Module (Join-Path $here '..\scripts\WerdenInstaller.psm1') -Force

function New-TestRoot {
  $p = Join-Path ([IO.Path]::GetTempPath()) ('werden-installer-test-' + [guid]::NewGuid().ToString('N').Substring(0, 10))
  [void](New-Item -ItemType Directory -Path $p)
  return $p
}

function Write-Bytes([string]$Path, [byte[]]$Bytes) {
  [void](New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Path))
  [IO.File]::WriteAllBytes($Path, $Bytes)
}

function Get-CodeName([scriptblock]$Action) {
  try { & $Action; return '<no error>' } catch {
    $name = Get-WerdenErrorCodeName -Exception $_.Exception
    if ($name) { return $name }
    return '<other: ' + $_.Exception.Message + '>'
  }
}

$pin = [pscustomobject]@{
  version = '0.3.0-rc.5'; file = 'deepseek-harness-0.3.0-rc.5-win-x64.exe'; bytes = 312752944
  sha512Base64 = '4yCg1u5eZXULCDoK/B628OdpjNvcCWxz1aKSPz2rjsPCGxCPwSFj8DII0vpZb49oniVvpO3u+Embvk47gbeiXA=='
  signerSubjectCN = 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.'
}
$deepseekSubject = 'CN="Hangzhou DeepSeek Artificial Intelligence Co., Ltd.", O="Hangzhou DeepSeek Artificial Intelligence Co., Ltd.", L=Hangzhou, S=Zhejiang, C=CN'

Describe 'exit codes (frozen contract, design v2 §6.2)' {
  It 'keeps every documented value' {
    $t = Get-WerdenExitCodeTable
    $expected = @{ Success = 0; UserCancelled = 1; AlreadyRunning = 10; UnsupportedSystem = 20; InsufficientDisk = 21; PayloadIntegrity = 30
      OfficialInstallerVerify = 31; OfficialInstallerFailed = 40; DesktopTooNew = 41; ProfileInitFailed = 50; DesktopNotExited = 51
      PluginInstallFailed = 60; PluginVerifyFailed = 61; PluginRollbackFailed = 62; UninstallEntryFailed = 70; Unexpected = 99 }
    foreach ($k in $expected.Keys) { $t[$k] | Should Be $expected[$k] }
    @($t.Keys).Count | Should Be $expected.Count
  }
  It 'rejects unknown names' {
    { Get-WerdenExitCode -Name 'Nope' } | Should Throw
  }
}

Describe 'official installer verification (design v2 §3.1)' {
  It 'passes when bytes, SHA-512, signature and signer CN all match' {
    $p = Test-WerdenOfficialInstallerFacts -Pin $pin -Bytes 312752944 -Sha512Base64 $pin.sha512Base64 -SignatureStatus 'Valid' -SignerSubject $deepseekSubject
    @($p).Count | Should Be 0
  }
  It 'reports a size mismatch' {
    $p = Test-WerdenOfficialInstallerFacts -Pin $pin -Bytes 1 -Sha512Base64 $pin.sha512Base64 -SignatureStatus 'Valid' -SignerSubject $deepseekSubject
    ($p -join ';') | Should Match '大小不符'
  }
  It 'reports a SHA-512 mismatch and is case sensitive' {
    $p = Test-WerdenOfficialInstallerFacts -Pin $pin -Bytes 312752944 -Sha512Base64 $pin.sha512Base64.ToLowerInvariant() -SignatureStatus 'Valid' -SignerSubject $deepseekSubject
    ($p -join ';') | Should Match 'SHA-512'
  }
  It 'rejects an unsigned or invalid signature' {
    foreach ($s in 'NotSigned', 'HashMismatch', 'UnknownError') {
      $p = Test-WerdenOfficialInstallerFacts -Pin $pin -Bytes 312752944 -Sha512Base64 $pin.sha512Base64 -SignatureStatus $s -SignerSubject $deepseekSubject
      ($p -join ';') | Should Match '签名状态'
    }
  }
  It 'rejects a valid signature from another publisher' {
    $p = Test-WerdenOfficialInstallerFacts -Pin $pin -Bytes 312752944 -Sha512Base64 $pin.sha512Base64 -SignatureStatus 'Valid' -SignerSubject 'CN=Evil Corp, O=Evil Corp'
    ($p -join ';') | Should Match '签名主体'
  }
  It 'parses quoted and unquoted CN values' {
    Get-WerdenSubjectCN -Subject $deepseekSubject | Should Be 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.'
    Get-WerdenSubjectCN -Subject 'CN=Plain Name, O=X' | Should Be 'Plain Name'
    Get-WerdenSubjectCN -Subject '' | Should Be ''
  }
  It 'maps a missing installer file to exit code name OfficialInstallerVerify' {
    $root = New-TestRoot
    try { Get-CodeName { Assert-WerdenOfficialInstaller -Path (Join-Path $root 'missing.exe') -Pin $pin } | Should Be 'OfficialInstallerVerify' }
    finally { Remove-Item -Recurse -Force $root }
  }
  It 'maps an unsigned file to OfficialInstallerVerify' {
    $root = New-TestRoot
    try {
      $f = Join-Path $root $pin.file
      Write-Bytes $f ([byte[]](1..64))
      Get-CodeName { Assert-WerdenOfficialInstaller -Path $f -Pin $pin } | Should Be 'OfficialInstallerVerify'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'computes SHA-512 as base64 like the official feed' {
    $root = New-TestRoot
    try {
      $f = Join-Path $root 'x.bin'; Write-Bytes $f ([Text.Encoding]::ASCII.GetBytes('abc'))
      Get-WerdenSha512Base64 -Path $f | Should Be '3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw=='
    } finally { Remove-Item -Recurse -Force $root }
  }
}

Describe 'pins.json' {
  It 'loads the repository pins and they describe a DeepSeek installer' {
    $pins = Read-WerdenPins -Path (Join-Path $here '..\pins.json')
    $pins.dsh.file | Should Match '^deepseek-harness-.+-win-x64\.exe$'
    $pins.dsh.signerSubjectCN | Should Be 'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.'
    [long]$pins.limits.maxInstallerBytes | Should BeLessThan ([long]2GB)
  }
  It 'rejects pins with a missing field or a foreign file name' {
    $root = New-TestRoot
    try {
      $p = Join-Path $root 'pins.json'
      Set-Content -LiteralPath $p -Value '{"dsh":{"version":"1.0.0","file":"evil.exe","bytes":1,"sha512Base64":"x","signerSubjectCN":"y"}}'
      { Read-WerdenPins -Path $p } | Should Throw
      Set-Content -LiteralPath $p -Value '{"dsh":{"version":"1.0.0","file":"deepseek-harness-1.0.0-win-x64.exe","bytes":1,"sha512Base64":""}}'
      { Read-WerdenPins -Path $p } | Should Throw
    } finally { Remove-Item -Recurse -Force $root }
  }
}

function New-PluginDir([string]$Root, [int]$Count = 2) {
  $dir = Join-Path $Root 'plugins'
  [void](New-Item -ItemType Directory -Force -Path $dir)
  $lines = @(); $pkgs = @()
  for ($i = 1; $i -le $Count; $i++) {
    $name = "werden-science-dsh-p$i-0.2.0.tgz"
    Write-Bytes (Join-Path $dir $name) ([Text.Encoding]::ASCII.GetBytes("tgz-$i"))
    $lines += ('{0}  {1}' -f (Get-WerdenSha256Hex -Path (Join-Path $dir $name)), $name)
    $pkgs += @{ name = "@werden-science/dsh-p$i"; tarball = $name }
  }
  Set-Content -LiteralPath (Join-Path $dir 'SHA256SUMS') -Value $lines -Encoding UTF8
  Set-Content -LiteralPath (Join-Path $dir 'release-manifest.json') -Value (@{ version = '0.2.0'; dsh = '>=0.3.0-rc.1 <0.4.0-0'; packages = $pkgs } | ConvertTo-Json -Depth 4) -Encoding UTF8
  return $dir
}

Describe 'plugin SHA256SUMS (design v2 §3.2)' {
  It 'passes for a consistent Release directory' {
    $root = New-TestRoot
    try { (Assert-WerdenPluginSums -PluginDir (New-PluginDir $root)).version | Should Be '0.2.0' }
    finally { Remove-Item -Recurse -Force $root }
  }
  It 'rejects a corrupted tarball' {
    $root = New-TestRoot
    try {
      $dir = New-PluginDir $root
      Write-Bytes (Join-Path $dir 'werden-science-dsh-p1-0.2.0.tgz') ([Text.Encoding]::ASCII.GetBytes('tampered'))
      Get-CodeName { Assert-WerdenPluginSums -PluginDir $dir } | Should Be 'PayloadIntegrity'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'rejects an extra unlisted tarball' {
    $root = New-TestRoot
    try {
      $dir = New-PluginDir $root
      Write-Bytes (Join-Path $dir 'extra.tgz') ([byte[]](1, 2, 3))
      Get-CodeName { Assert-WerdenPluginSums -PluginDir $dir } | Should Be 'PayloadIntegrity'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'rejects a missing tarball' {
    $root = New-TestRoot
    try {
      $dir = New-PluginDir $root
      Remove-Item -LiteralPath (Join-Path $dir 'werden-science-dsh-p2-0.2.0.tgz')
      Get-CodeName { Assert-WerdenPluginSums -PluginDir $dir } | Should Be 'PayloadIntegrity'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'rejects a count mismatch against release-manifest' {
    $root = New-TestRoot
    try {
      $dir = New-PluginDir $root
      $m = Get-Content -LiteralPath (Join-Path $dir 'release-manifest.json') -Raw | ConvertFrom-Json
      $m.packages = @($m.packages[0])
      Set-Content -LiteralPath (Join-Path $dir 'release-manifest.json') -Value ($m | ConvertTo-Json -Depth 4)
      Get-CodeName { Assert-WerdenPluginSums -PluginDir $dir } | Should Be 'PayloadIntegrity'
    } finally { Remove-Item -Recurse -Force $root }
  }
}

function New-Payload([string]$Root) {
  Write-Bytes (Join-Path $Root 'dsh\deepseek-harness-0.3.0-rc.5-win-x64.exe') ([byte[]](1..32))
  Write-Bytes (Join-Path $Root 'scripts\a.ps1') ([Text.Encoding]::ASCII.GetBytes('# a'))
  Write-Bytes (Join-Path $Root 'licenses\LICENSE-WerdenScience.txt') ([Text.Encoding]::ASCII.GetBytes('MIT'))
  [void](New-PluginDir $Root 1)
  $files = @()
  foreach ($f in Get-ChildItem -LiteralPath $Root -Recurse -File) {
    $rel = $f.FullName.Substring($Root.Length + 1).Replace('\', '/')
    $files += @{ path = $rel; sha256 = (Get-WerdenSha256Hex -Path $f.FullName); bytes = $f.Length }
  }
  Set-Content -LiteralPath (Join-Path $Root 'payload-manifest.json') -Value (@{ schema = 1; files = $files } | ConvertTo-Json -Depth 4) -Encoding UTF8
}

Describe 'payload-manifest integrity (design v2 §3.2, exit 30)' {
  It 'passes for an untouched payload' {
    $root = New-TestRoot
    try { New-Payload $root; { Assert-WerdenPayloadManifest -PayloadRoot $root } | Should Not Throw }
    finally { Remove-Item -Recurse -Force $root }
  }
  It 'detects a flipped byte in the embedded official installer (QA tamper dsh-installer)' {
    $root = New-TestRoot
    try {
      New-Payload $root
      $f = Join-Path $root 'dsh\deepseek-harness-0.3.0-rc.5-win-x64.exe'
      $b = [IO.File]::ReadAllBytes($f); $b[10] = $b[10] -bxor 0xFF; [IO.File]::WriteAllBytes($f, $b)
      Get-CodeName { Assert-WerdenPayloadManifest -PayloadRoot $root } | Should Be 'PayloadIntegrity'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'detects a missing file' {
    $root = New-TestRoot
    try { New-Payload $root; Remove-Item (Join-Path $root 'scripts\a.ps1'); Get-CodeName { Assert-WerdenPayloadManifest -PayloadRoot $root } | Should Be 'PayloadIntegrity' }
    finally { Remove-Item -Recurse -Force $root }
  }
  It 'rejects an unlisted file under a strict root' {
    $root = New-TestRoot
    try { New-Payload $root; Write-Bytes (Join-Path $root 'scripts\injected.ps1') ([byte[]](65)); Get-CodeName { Assert-WerdenPayloadManifest -PayloadRoot $root } | Should Be 'PayloadIntegrity' }
    finally { Remove-Item -Recurse -Force $root }
  }
  It 'rejects path traversal entries' {
    $root = New-TestRoot
    try {
      New-Payload $root
      Set-Content -LiteralPath (Join-Path $root 'payload-manifest.json') -Value '{"schema":1,"files":[{"path":"../outside.txt","sha256":"00","bytes":1}]}'
      Get-CodeName { Assert-WerdenPayloadManifest -PayloadRoot $root } | Should Be 'PayloadIntegrity'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'fails when payload-manifest.json is absent' {
    $root = New-TestRoot
    try { Get-CodeName { Assert-WerdenPayloadManifest -PayloadRoot $root } | Should Be 'PayloadIntegrity' }
    finally { Remove-Item -Recurse -Force $root }
  }
}

Describe 'disk pre-check (exit 21) and QA threshold switch' {
  It 'passes with enough space on one drive' {
    { Test-WerdenDiskSpace -FreeBytesByDrive @{ 'C:' = [long](3GB) } -PayloadDrive 'C:' -DesktopDrive 'c:' } | Should Not Throw
  }
  It 'fails when payload and Desktop share a drive without the combined budget' {
    Get-CodeName { Test-WerdenDiskSpace -FreeBytesByDrive @{ 'C:' = [long](2GB) } -PayloadDrive 'C:' -DesktopDrive 'C:' } | Should Be 'InsufficientDisk'
  }
  It 'checks each drive separately when they differ' {
    { Test-WerdenDiskSpace -FreeBytesByDrive @{ 'C:' = [long](0.5GB); 'D:' = [long](2GB) } -PayloadDrive 'C:' -DesktopDrive 'D:' } | Should Not Throw
    Get-CodeName { Test-WerdenDiskSpace -FreeBytesByDrive @{ 'C:' = [long](0.1GB); 'D:' = [long](5GB) } -PayloadDrive 'C:' -DesktopDrive 'D:' } | Should Be 'InsufficientDisk'
  }
  It 'treats an unknown drive as zero free space' {
    Get-CodeName { Test-WerdenDiskSpace -FreeBytesByDrive @{} -PayloadDrive 'Z:' -DesktopDrive 'Z:' } | Should Be 'InsufficientDisk'
  }
  It 'ignores the override unless test mode is on' {
    (Get-WerdenRequiredFreeBytes -TestMode '' -Override '1').Overridden | Should Be $false
    (Get-WerdenRequiredFreeBytes -TestMode '0' -Override '1').Bytes | Should Be ([long](2.4 * 1GB))
  }
  It 'applies the override in test mode so QA can force exit 21' {
    $r = Get-WerdenRequiredFreeBytes -TestMode '1' -Override ([string][long]::MaxValue)
    $r.Overridden | Should Be $true
    Get-CodeName { Test-WerdenDiskSpace -FreeBytesByDrive @{ 'C:' = [long](500GB) } -PayloadDrive 'C:' -DesktopDrive 'C:' -RequiredBytes $r.Bytes -PayloadBytes ([long](0.45GB)) } | Should Be 'InsufficientDisk'
  }
  It 'rejects a malformed override' {
    { Get-WerdenRequiredFreeBytes -TestMode '1' -Override 'lots' } | Should Throw
    { Get-WerdenRequiredFreeBytes -TestMode '1' -Override '-5' } | Should Throw
  }
}

Describe 'system check (exit 20)' {
  It 'accepts x64 and rejects 32-bit or ARM64' {
    { Test-WerdenSupportedSystem -Is64BitOs $true -Arch 'AMD64' -Arch6432 '' } | Should Not Throw
    { Test-WerdenSupportedSystem -Is64BitOs $true -Arch 'x86' -Arch6432 'AMD64' } | Should Not Throw
    Get-CodeName { Test-WerdenSupportedSystem -Is64BitOs $false -Arch 'x86' -Arch6432 '' } | Should Be 'UnsupportedSystem'
    Get-CodeName { Test-WerdenSupportedSystem -Is64BitOs $true -Arch 'ARM64' -Arch6432 '' } | Should Be 'UnsupportedSystem'
  }
}

Describe 'single-instance run lock (design v2 §6.3, exit 10)' {
  It 'acquires, refuses a live holder, and releases only its own lock' {
    $root = New-TestRoot
    try {
      $lock = Join-Path $root 'run.lock'
      Enter-WerdenRunLock -RunId 'run-aaaa' -LockPath $lock -ProcessId 111 -IsProcessAlive { $false } | Should Be $lock
      Get-CodeName { Enter-WerdenRunLock -RunId 'run-bbbb' -LockPath $lock -ProcessId 222 -IsProcessAlive { param($id) $id -eq 111 } } | Should Be 'AlreadyRunning'
      Exit-WerdenRunLock -LockPath $lock -RunId 'run-bbbb'
      Test-Path $lock | Should Be $true
      Exit-WerdenRunLock -LockPath $lock -RunId 'run-aaaa'
      Test-Path $lock | Should Be $false
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'takes over a stale lock whose PID is gone' {
    $root = New-TestRoot
    try {
      $lock = Join-Path $root 'run.lock'
      [void](Enter-WerdenRunLock -RunId 'run-old1' -LockPath $lock -ProcessId 999 -IsProcessAlive { $false })
      [void](Enter-WerdenRunLock -RunId 'run-new1' -LockPath $lock -ProcessId 1000 -IsProcessAlive { $false })
      (Get-Content $lock -Raw | ConvertFrom-Json).runId | Should Be 'run-new1'
    } finally { Remove-Item -Recurse -Force $root }
  }
}

Describe 'version decisions (design v2 §2.2)' {
  It 'orders DSH prerelease versions' {
    Compare-WerdenSemVer '0.3.0-rc.5' '0.3.0-rc.4' | Should Be 1
    Compare-WerdenSemVer '0.3.0-rc.10' '0.3.0-rc.9' | Should Be 1
    Compare-WerdenSemVer '0.3.0' '0.3.0-rc.5' | Should Be 1
    Compare-WerdenSemVer '0.4.0-alpha.1' '0.3.0-rc.5' | Should Be 1
    Compare-WerdenSemVer '0.3.0-rc.5' '0.3.0-rc.5' | Should Be 0
  }
  It 'evaluates the engines.dsh range' {
    $r = '>=0.3.0-rc.1 <0.4.0-0'
    Test-WerdenVersionInRange '0.3.0-rc.5' $r | Should Be $true
    Test-WerdenVersionInRange '0.3.0' $r | Should Be $true
    Test-WerdenVersionInRange '0.4.0-alpha.1' $r | Should Be $false
    Test-WerdenVersionInRange '0.2.9' $r | Should Be $false
    { Test-WerdenVersionInRange '0.3.0' '^0.3.0' } | Should Throw
  }
  It 'evaluates a bounded engines.dsh union and rejects unbounded OR' {
    $r = '>=0.3.0-rc.1 <0.4.0-alpha.3 || >=0.4.0-rc.1 <=0.4.0-rc.1'
    Test-WerdenVersionInRange '0.3.0-rc.5' $r | Should Be $true
    Test-WerdenVersionInRange '0.4.0-alpha.1' $r | Should Be $true
    Test-WerdenVersionInRange '0.4.0-alpha.2' $r | Should Be $true
    Test-WerdenVersionInRange '0.4.0-rc.1' $r | Should Be $true
    Test-WerdenVersionInRange '0.4.0-alpha.3' $r | Should Be $false
    Test-WerdenVersionInRange '0.4.0' $r | Should Be $false
    { Test-WerdenVersionInRange '0.3.0-rc.5' '>=0.3.0-rc.1 || >=0.4.0-rc.1 <=0.4.0-rc.1' } | Should Throw
  }
  It 'chooses the Desktop action without ever downgrading' {
    $r = '>=0.3.0-rc.1 <0.4.0-0'
    Get-WerdenDesktopAction -InstalledVersion $null -BundledVersion '0.3.0-rc.5' -SupportedRange $r | Should Be 'Install'
    Get-WerdenDesktopAction -InstalledVersion '0.3.0-rc.5' -BundledVersion '0.3.0-rc.5' -SupportedRange $r | Should Be 'Keep'
    Get-WerdenDesktopAction -InstalledVersion '0.3.0-rc.2' -BundledVersion '0.3.0-rc.5' -SupportedRange $r | Should Be 'Upgrade'
    Get-WerdenDesktopAction -InstalledVersion '0.2.0' -BundledVersion '0.3.0-rc.5' -SupportedRange $r | Should Be 'Upgrade'
    Get-WerdenDesktopAction -InstalledVersion '0.4.0-alpha.1' -BundledVersion '0.3.0-rc.5' -SupportedRange $r | Should Be 'TooNew'
  }
  It 'chooses the plugin action and never removes first' {
    Get-WerdenPluginAction -InstalledVersion $null -BundledVersion '0.2.1' | Should Be 'Install'
    Get-WerdenPluginAction -InstalledVersion '0.2.1' -BundledVersion '0.2.1' | Should Be 'Skip'
    Get-WerdenPluginAction -InstalledVersion '0.2.0' -BundledVersion '0.2.1' | Should Be 'Upgrade'
    (Get-WerdenPluginAddArguments -EntryTarball 'C:\p\a.tgz') -join ' ' | Should Be 'plugin --profile desktop add C:\p\a.tgz'
    (Get-WerdenPluginRemoveArguments) -join ' ' | Should Be 'plugin --profile desktop remove @werden-science/dsh-science'
    (Get-WerdenPluginRemoveArguments -StoreDir 'C:\p\store' -CacheDir 'C:\p\cache') -join ' ' | Should Be 'plugin --profile desktop remove @werden-science/dsh-science --store-dir C:\p\store --cache-dir C:\p\cache'
  }
}

Describe 'desktop profile detection and first-launch wait (exit 50)' {
  It 'recognises an initialised desktop profile' {
    Test-WerdenDesktopProfileJson -Json '{"dependencies":{"@deepseek-ai/dsh-desktop-host":"0.3.0-rc.5"}}' | Should Be $true
    Test-WerdenDesktopProfileJson -Json '{"dsh":{"profile":{"bundles":["@deepseek-ai/dsh-base","@deepseek-ai/dsh-desktop-host"]}}}' | Should Be $true
    Test-WerdenDesktopProfileJson -Json '{"dependencies":{}}' | Should Be $false
    Test-WerdenDesktopProfileJson -Json 'not json' | Should Be $false
    Test-WerdenDesktopProfileJson -Json '' | Should Be $false
  }
  It 'returns once the profile appears' {
    $root = New-TestRoot
    try {
      $p = Join-Path $root 'profiles\desktop\package.json'
      Write-Bytes $p ([Text.Encoding]::UTF8.GetBytes('{"dependencies":{"@deepseek-ai/dsh-desktop-host":"x"}}'))
      Wait-WerdenDesktopProfile -ProfileJsonPath $p -IsAlive { $true } -TimeoutSeconds 2 -PollMilliseconds 10 | Should Be $true
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'fails with ProfileInitFailed when Desktop exits early or the wait times out' {
    $root = New-TestRoot
    try {
      $p = Join-Path $root 'profiles\desktop\package.json'
      Get-CodeName { Wait-WerdenDesktopProfile -ProfileJsonPath $p -IsAlive { $false } -TimeoutSeconds 2 -PollMilliseconds 10 } | Should Be 'ProfileInitFailed'
      Get-CodeName { Wait-WerdenDesktopProfile -ProfileJsonPath $p -IsAlive { $true } -TimeoutSeconds 0 -PollMilliseconds 10 } | Should Be 'ProfileInitFailed'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'keeps requesting a graceful close until the Desktop window appears and exits' {
    $state = @{ Requests = 0 }
    $closed = Close-WerdenDesktopGracefully -RequestClose { $state.Requests++; $state.Requests -ge 3 } `
      -WaitForExit { param($ms) $state.Requests -ge 3 } -TimeoutSeconds 5 -PollMilliseconds 10
    $closed | Should Be $true
    $state.Requests | Should Be 3
  }
  It 'reports a Desktop that stays open after the close deadline' {
    $state = @{ Requests = 0 }
    $closed = Close-WerdenDesktopGracefully -RequestClose { $state.Requests++; $false } `
      -WaitForExit { param($ms) Start-Sleep -Milliseconds $ms; $false } -TimeoutSeconds 0 -PollMilliseconds 10
    $closed | Should Be $false
    $state.Requests | Should Be 1
  }
  It 'reads the installed plugin version from the profile' {
    $root = New-TestRoot
    try {
      $p = Join-Path $root 'package.json'
      Write-Bytes $p ([Text.Encoding]::UTF8.GetBytes('{"dependencies":{"@werden-science/dsh-science":"file:C:/x/werden-science-dsh-science-0.2.0.tgz"}}'))
      Get-WerdenProfilePluginVersion -ProfileJsonPath $p | Should Be '0.2.0'
      Write-Bytes (Join-Path $root 'node_modules\@werden-science\dsh-science\package.json') ([Text.Encoding]::UTF8.GetBytes('{"version":"0.2.1"}'))
      Get-WerdenProfilePluginVersion -ProfileJsonPath $p | Should Be '0.2.1'
      Get-WerdenProfilePluginVersion -ProfileJsonPath (Join-Path $root 'absent.json') | Should Be $null
    } finally { Remove-Item -Recurse -Force $root }
  }
}

Describe 'DSH_HOME resolution (contract H65)' {
  It 'prefers explicit, then env, then ~/.dsh' {
    Resolve-WerdenDshHome -Explicit 'X:\h' -EnvValue 'Y:\h' -UserProfile 'Z:\u' | Should Be 'X:\h'
    Resolve-WerdenDshHome -Explicit '' -EnvValue 'Y:\h' -UserProfile 'Z:\u' | Should Be 'Y:\h'
    Resolve-WerdenDshHome -Explicit '' -EnvValue ' ' -UserProfile 'Z:\u' | Should Be 'Z:\u\.dsh'
  }
}

Describe 'plugin upgrade snapshot and rollback (design v2 §7.1)' {
  It 'restores package.json and lock, and removes a lock that did not exist before' {
    $root = New-TestRoot
    try {
      $profile = Join-Path $root 'profile'; $snap = Join-Path $root 'snap'
      Write-Bytes (Join-Path $profile 'package.json') ([Text.Encoding]::UTF8.GetBytes('old'))
      $saved = Save-WerdenProfileSnapshot -ProfileDir $profile -SnapshotDir $snap
      @($saved) -join ',' | Should Be 'package.json'
      Write-Bytes (Join-Path $profile 'package.json') ([Text.Encoding]::UTF8.GetBytes('new'))
      Write-Bytes (Join-Path $profile 'pnpm-lock.yaml') ([Text.Encoding]::UTF8.GetBytes('new-lock'))
      Restore-WerdenProfileSnapshot -ProfileDir $profile -SnapshotDir $snap -Saved $saved
      Get-Content (Join-Path $profile 'package.json') -Raw | Should Match '^old'
      Test-Path (Join-Path $profile 'pnpm-lock.yaml') | Should Be $false
    } finally { Remove-Item -Recurse -Force $root }
  }
}

Describe 'run log (design v2 §6.1)' {
  It 'writes .log, .json and latest.json, records steps and the final exit name' {
    $root = New-TestRoot
    try {
      $log = New-WerdenRunLog -Kind install -RunId '20261227020000abcd' -LogDir $root -Now ([datetime]'2026-12-27T02:00:00')
      $log.TextPath | Should Match 'install-20261227-020000-0000abcd\.log$'
      Invoke-WerdenStep -Log $log -Name 'ok-step' -Action { 'done' } | Should Be 'done'
      { Invoke-WerdenStep -Log $log -Name 'bad-step' -Action { throw (New-WerdenError -CodeName 'PluginInstallFailed' -Message 'boom') } } | Should Throw
      Complete-WerdenRunLog -Log $log -ExitCode 60
      $j = Get-Content $log.JsonPath -Raw | ConvertFrom-Json
      $j.exitCode | Should Be 60
      $j.exitName | Should Be 'PluginInstallFailed'
      @($j.steps).Count | Should Be 2
      $j.steps[0].ok | Should Be $true
      $j.steps[1].ok | Should Be $false
      $j.steps[1].detail | Should Be 'boom'
      (Get-Content (Join-Path $root 'latest.json') -Raw | ConvertFrom-Json).json | Should Be (Split-Path -Leaf $log.JsonPath)
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'keeps only the newest 10 runs per kind' {
    $root = New-TestRoot
    try {
      for ($i = 0; $i -lt 12; $i++) { [void](New-WerdenRunLog -Kind install -RunId ("run-{0:d4}" -f $i) -LogDir $root -Now ([datetime]'2026-12-27T00:00:00').AddMinutes($i)) }
      @(Get-ChildItem $root -Filter 'install-*.json').Count | Should Be 10
      @(Get-ChildItem $root -Filter 'install-*.log').Count | Should Be 10
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'rejects unsafe run ids' {
    $root = New-TestRoot
    try { { New-WerdenRunLog -Kind install -RunId '..\x' -LogDir $root } | Should Throw }
    finally { Remove-Item -Recurse -Force $root }
  }
}

function New-TestBundleProfile([string]$Root, [string]$Version = '0.3.0') {
  $tgz = Join-Path $Root "payload\plugins\werden-science-bundle-$Version.tgz"
  Write-Bytes $tgz ([Text.Encoding]::ASCII.GetBytes('bundle'))
  $profile = Join-Path $Root 'profile'
  $spec = 'file:' + $tgz.Replace('\', '/')
  $rel = "file:../payload/plugins/werden-science-bundle-$Version.tgz"
  $integrity = 'sha512-' + (Get-WerdenSha512Base64 -Path $tgz)
  $key = "@werden-science/dsh-science@$rel"
  $lock = "lockfileVersion: '9.0'`n`nimporters:`n`n  .:`n    dependencies:`n      '@werden-science/dsh-science':`n        specifier: $spec`n        version: $rel`n`npackages:`n`n  '$key':`n    resolution: {integrity: $integrity, tarball: $rel}`n    version: $Version`n`nsnapshots:`n`n  '$key': {}`n"
  $utf8 = New-Object Text.UTF8Encoding $false
  [void](New-Item -ItemType Directory -Force -Path (Join-Path $profile 'node_modules\.pnpm'))
  [IO.File]::WriteAllText((Join-Path $profile 'package.json'), "{`n  `"dependencies`": {`n    `"@werden-science/dsh-science`": `"$spec`"`n  }`n}`n", $utf8)
  [IO.File]::WriteAllText((Join-Path $profile 'pnpm-lock.yaml'), $lock, $utf8)
  [IO.File]::WriteAllText((Join-Path $profile 'node_modules\.pnpm\lock.yaml'), $lock, $utf8)
  [IO.File]::WriteAllText((Join-Path $profile 'node_modules\.modules.yaml'), "{`n  `"hoistedLocations`": {`n    `"$key`": []`n  },`n  `"storeDir`": `"C:\\Users\\u\\AppData\\Local\\pnpm\\store\\v11`"`n}`n", $utf8)
  return [pscustomobject]@{ Profile = $profile; Tarball = $tgz; Spec = $spec }
}

Describe 'updatable plugin bundle source' {
  It 'installs into the default pnpm store' {
    $joined = (Get-WerdenPluginAddArguments -EntryTarball 'C:\p\a.tgz') -join ' '
    $joined | Should Not Match '--store-dir'
    $joined | Should Not Match '--cache-dir'
  }
  It 'builds the official GitHub tag archive URL only for release versions' {
    Get-WerdenPluginArchiveUrl -Version '0.3.1' | Should Be 'https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v0.3.1.tar.gz'
    Get-WerdenPluginBundleName -Version '0.3.1-next.20261229' | Should Be 'werden-science-bundle-0.3.1-next.20261229.tgz'
    Get-CodeName { Get-WerdenPluginArchiveUrl -Version '0.1.0-r5' } | Should Be 'PayloadIntegrity'
    Get-CodeName { Get-WerdenPluginArchiveUrl -Version '../x' } | Should Be 'PayloadIntegrity'
  }
  It 'verifies the single staged bundle' {
    $root = New-TestRoot
    try {
      $tgz = Join-Path $root 'werden-science-bundle-0.3.0.tgz'
      Write-Bytes $tgz ([Text.Encoding]::ASCII.GetBytes('bundle'))
      [IO.File]::WriteAllText((Join-Path $root 'release-manifest.json'), '{"version":"0.3.0","dsh":">=0.3.0-rc.1 <0.4.0-0","packages":[]}')
      [IO.File]::WriteAllText((Join-Path $root 'SHA256SUMS'), ((Get-WerdenSha256Hex -Path $tgz) + "  werden-science-bundle-0.3.0.tgz`n"))
      (Assert-WerdenPluginBundle -PluginDir $root).version | Should Be '0.3.0'
      Write-Bytes (Join-Path $root 'extra.tgz') ([byte[]](1))
      Get-CodeName { Assert-WerdenPluginBundle -PluginDir $root } | Should Be 'PayloadIntegrity'
      Remove-Item (Join-Path $root 'extra.tgz')
      Write-Bytes $tgz ([Text.Encoding]::ASCII.GetBytes('changed'))
      Get-CodeName { Assert-WerdenPluginBundle -PluginDir $root } | Should Be 'PayloadIntegrity'
      Remove-Item $tgz
      Get-CodeName { Assert-WerdenPluginBundle -PluginDir $root } | Should Be 'PayloadIntegrity'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 're-points the installed bundle to the GitHub archive in every profile record' {
    $root = New-TestRoot
    try {
      $fx = New-TestBundleProfile $root
      Test-WerdenInterruptedBundleSource -Source $fx.Spec -Version '0.3.0' | Should Be $true
      $url = Set-WerdenPluginArchiveSource -ProfileDir $fx.Profile -EntryTarball $fx.Tarball -Version '0.3.0'
      $url | Should Be 'https://github.com/YangAeronautics/Werden-Science/archive/refs/tags/v0.3.0.tar.gz'
      Get-WerdenProfilePluginSource -ProfileJsonPath (Join-Path $fx.Profile 'package.json') | Should Be $url
      Test-WerdenInterruptedBundleSource -Source $url -Version '0.3.0' | Should Be $false
      foreach ($rel in 'pnpm-lock.yaml', 'node_modules\.pnpm\lock.yaml', 'node_modules\.modules.yaml') {
        $text = [IO.File]::ReadAllText((Join-Path $fx.Profile $rel))
        $text | Should Not Match 'file:'
        $text.Contains("@werden-science/dsh-science@$url") | Should Be $true
      }
      $lock = [IO.File]::ReadAllText((Join-Path $fx.Profile 'pnpm-lock.yaml'))
      $lock.Contains("specifier: $url") | Should Be $true
      $lock.Contains("tarball: $url}") | Should Be $true
      $bytes = [IO.File]::ReadAllBytes((Join-Path $fx.Profile 'package.json'))
      $bytes[0] | Should Be 0x7B
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'refuses to rewrite when the lockfile does not match the payload bundle' {
    $root = New-TestRoot
    try {
      $fx = New-TestBundleProfile $root
      $before = [IO.File]::ReadAllText((Join-Path $fx.Profile 'pnpm-lock.yaml'))
      Write-Bytes $fx.Tarball ([Text.Encoding]::ASCII.GetBytes('other'))
      Get-CodeName { Set-WerdenPluginArchiveSource -ProfileDir $fx.Profile -EntryTarball $fx.Tarball -Version '0.3.0' } | Should Be 'PluginVerifyFailed'
      [IO.File]::ReadAllText((Join-Path $fx.Profile 'pnpm-lock.yaml')) | Should Be $before
      Get-WerdenProfilePluginSource -ProfileJsonPath (Join-Path $fx.Profile 'package.json') | Should Be $fx.Spec
      Remove-Item (Join-Path $fx.Profile 'pnpm-lock.yaml')
      Get-CodeName { Set-WerdenPluginArchiveSource -ProfileDir $fx.Profile -EntryTarball $fx.Tarball -Version '0.3.0' } | Should Be 'PluginVerifyFailed'
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'uses a legacy offline store only for profiles bound to it, then deletes it' {
    $root = New-TestRoot
    try {
      $fx = New-TestBundleProfile $root
      $offline = Get-WerdenOfflineStorePaths -LocalAppData $root
      Write-Bytes (Join-Path $offline.StoreDir 'v11\index.txt') ([Text.Encoding]::ASCII.GetBytes('store'))
      Write-Bytes (Join-Path $offline.CacheDir 'v12\metadata\pkg.jsonl') ([Text.Encoding]::ASCII.GetBytes('meta'))
      Test-WerdenLegacyStoreProfile -ProfileDir $fx.Profile -Offline $offline | Should Be $false
      $bound = (Join-Path $offline.StoreDir 'v11').Replace('\', '\\')
      [IO.File]::WriteAllText((Join-Path $fx.Profile 'node_modules\.modules.yaml'), "{ `"storeDir`": `"$bound`" }")
      Test-WerdenLegacyStoreProfile -ProfileDir $fx.Profile -Offline $offline | Should Be $true
      Remove-WerdenOfflineStore -LocalAppData $root
      (Test-Path $offline.Root) | Should Be $false
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'recognizes profiles left by earlier installers' {
    $root = New-TestRoot
    try {
      $fx = New-TestBundleProfile $root
      $installerRoot = Get-WerdenInstallerRoot -LocalAppData $root
      Test-WerdenLegacyInstallerProfile -ProfileDir $fx.Profile -InstallerRoot $installerRoot | Should Be $false
      $modules = Join-Path $fx.Profile 'node_modules\.modules.yaml'
      $original = [IO.File]::ReadAllText($modules)
      $store = (Join-Path $installerRoot 'payload\run1\pnpm-store\v11').Replace('\', '\\')
      [IO.File]::WriteAllText($modules, "{ `"storeDir`": `"$store`" }")
      Test-WerdenLegacyInstallerProfile -ProfileDir $fx.Profile -InstallerRoot $installerRoot | Should Be $true
      [IO.File]::WriteAllText($modules, $original)
      $old = 'file:' + (Join-Path $installerRoot 'offline\plugins\werden-science-dsh-science-0.2.0.tgz').Replace('\', '/')
      [IO.File]::WriteAllText((Join-Path $fx.Profile 'package.json'), "{`"dependencies`":{`"@werden-science/dsh-science`":`"$old`"}}")
      Test-WerdenLegacyInstallerProfile -ProfileDir $fx.Profile -InstallerRoot $installerRoot | Should Be $true
      $user = 'file:C:/dev/plugins/werden-science-dsh-science-0.2.0.tgz'
      [IO.File]::WriteAllText((Join-Path $fx.Profile 'package.json'), "{`"dependencies`":{`"@werden-science/dsh-science`":`"$user`"}}")
      Test-WerdenLegacyInstallerProfile -ProfileDir $fx.Profile -InstallerRoot $installerRoot | Should Be $false
    } finally { Remove-Item -Recurse -Force $root }
  }
  It 'names the package when replacing a legacy dependency' {
    $a = Get-WerdenPluginAddArguments -EntryTarball 'C:\p\a.tgz' -Replace
    $a[4] | Should Be '@werden-science/dsh-science@C:\p\a.tgz'
  }
  It 'sets aside legacy modules and restores or discards them' {
    $root = New-TestRoot
    try {
      $fx = New-TestBundleProfile $root
      $lock = [IO.File]::ReadAllText((Join-Path $fx.Profile 'pnpm-lock.yaml'))
      $state = Start-WerdenLegacyDetach -ProfileDir $fx.Profile -RunId 'r1'
      (Test-Path (Join-Path $fx.Profile 'node_modules')) | Should Be $false
      (Test-Path (Join-Path $fx.Profile 'pnpm-lock.yaml')) | Should Be $false
      Write-Bytes (Join-Path $fx.Profile 'node_modules\partial.txt') ([byte[]](1))
      Undo-WerdenLegacyDetach -State $state
      (Test-Path (Join-Path $fx.Profile 'node_modules\.modules.yaml')) | Should Be $true
      (Test-Path (Join-Path $fx.Profile 'node_modules\partial.txt')) | Should Be $false
      [IO.File]::ReadAllText((Join-Path $fx.Profile 'pnpm-lock.yaml')) | Should Be $lock
      (Test-Path $state.Backup) | Should Be $false

      $state = Start-WerdenLegacyDetach -ProfileDir $fx.Profile -RunId 'r2'
      Complete-WerdenLegacyDetach -State $state
      (Test-Path $state.Backup) | Should Be $false
      (Test-Path (Join-Path $fx.Profile 'package.json')) | Should Be $true
    } finally { Remove-Item -Recurse -Force $root }
  }
}

Describe 'payload reparse points (NSIS RMDir /r follows directory symlinks)' {
  It 'unlinks a store project symlink without deleting the profile target' {
    $root = New-TestRoot
    try {
      $profile = Join-Path $root 'profile'
      $projects = Join-Path $root 'payload\pnpm-store\v11\projects'
      [void](New-Item -ItemType Directory -Force -Path $profile, $projects)
      $marker = Join-Path $profile 'package.json'
      [IO.File]::WriteAllText($marker, '{"keep":true}')
      $link = Join-Path $projects 'deadbeef'
      cmd /c "mklink /D `"$link`" `"$profile`"" | Out-Null
      if (-not (Test-Path -LiteralPath $link)) { cmd /c "mklink /J `"$link`" `"$profile`"" | Out-Null }
      (Test-Path -LiteralPath $link) | Should Be $true
      $removed = Remove-WerdenReparsePoints -Root (Join-Path $root 'payload')
      $removed | Should BeGreaterThan 0
      (Test-Path -LiteralPath $link) | Should Be $false
      (Test-Path -LiteralPath $marker) | Should Be $true
      ([IO.File]::ReadAllText($marker)) | Should Be '{"keep":true}'
      Assert-WerdenNoReparsePoints -Root (Join-Path $root 'payload')
    } finally {
      if (Test-Path -LiteralPath $root) {
        [void](Remove-WerdenReparsePoints -Root $root)
        Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }
}

Describe 'leftover reparse points and CLI process trees' {
  It 'refuses recursive delete while a store project junction remains' {
    $root = New-TestRoot
    try {
      $profile = Join-Path $root 'profile'
      $offline = Join-Path $root 'WerdenScience\Installer\offline\pnpm-store\v11\projects'
      [void](New-Item -ItemType Directory -Force -Path $profile, $offline)
      $marker = Join-Path $profile 'package.json'
      [IO.File]::WriteAllText($marker, '{"keep":true}')
      $link = Join-Path $offline 'deadbeef'
      cmd /c "mklink /J `"$link`" `"$profile`"" | Out-Null
      (Test-Path -LiteralPath $link) | Should Be $true
      $threw = $false
      try { Assert-WerdenNoReparsePoints -Root (Join-Path $root 'WerdenScience\Installer\offline') } catch { $threw = $true }
      $threw | Should Be $true
      (Test-Path -LiteralPath $marker) | Should Be $true
    } finally {
      if (Test-Path -LiteralPath $root) {
        [void](Remove-WerdenReparsePoints -Root $root)
        Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }
  It 'kills a timed-out CLI process tree instead of only cmd.exe' {
    $root = New-TestRoot
    try {
      $marker = Join-Path $root 'child.pid'
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $env:ComSpec
      $psi.Arguments = '/d /s /c "ping -t 127.0.0.1 >nul"'
      $psi.UseShellExecute = $false
      $psi.CreateNoWindow = $true
      $proc = [System.Diagnostics.Process]::Start($psi)
      Start-Sleep -Seconds 1
      $children = @(Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $proc.Id })
      $children.Count | Should BeGreaterThan 0
      Stop-WerdenProcessTree -ProcessId $proc.Id
      Start-Sleep -Seconds 1
      $proc.HasExited | Should Be $true
      foreach ($child in $children) {
        (Get-Process -Id $child.ProcessId -ErrorAction SilentlyContinue) | Should Be $null
      }
    } finally { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

Describe 'source encoding (Windows PowerShell 5.1 reads BOM-less UTF-8 as the ANSI code page)' {
  It 'keeps a UTF-8 BOM on every PowerShell source so Chinese literals survive' {
    $roots = Join-Path $here '..'
    # Filter by extension explicitly: on Windows PowerShell 5.1 -Include is ignored together with -LiteralPath.
    $sources = @(Get-ChildItem -LiteralPath $roots -Recurse -File | Where-Object { $_.Extension -in '.ps1', '.psm1' })
    $sources.Count | Should BeGreaterThan 4
    foreach ($f in $sources) {
      $b = [IO.File]::ReadAllBytes($f.FullName)
      ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF) | Should Be $true
    }
  }
}

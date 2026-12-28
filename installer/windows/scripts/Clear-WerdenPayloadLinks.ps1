<#
.SYNOPSIS
  Unlinks pnpm store project reparse points before NSIS deletes the extracted payload.

.DESCRIPTION
  pnpm records each install in <store>/v*/projects as a directory symlink or junction back to the
  profile. NSIS RMDir /r follows those links and would delete the installed profile. This script
  removes the links themselves and never deletes the link targets.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$PayloadRoot
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'WerdenInstaller.psm1') -Force
[void](Remove-WerdenReparsePoints -Root $PayloadRoot)
Assert-WerdenNoReparsePoints -Root $PayloadRoot
exit 0

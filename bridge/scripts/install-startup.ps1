<#
.SYNOPSIS
  Registers the Voice Bridge to start automatically when Windows boots.

.DESCRIPTION
  Creates (or replaces) a Task Scheduler task named "VoiceBridge" that:
    - Triggers at system startup, before anyone logs in.
    - Runs as the current Windows user with logon type S4U ("run whether the
      user is logged on or not", no stored password). It runs with normal
      (not elevated) rights and no visible window.
    - Runs:  node.exe dist\src\server.js   (working folder: this bridge\ folder)
    - Restarts the bridge every minute if it exits with an error, has no time
      limit, and never starts a second copy.

  The bridge itself reads %APPDATA%\voice-bridge\config.json and logs to
  %APPDATA%\voice-bridge\logs\bridge.log.

  Must be run from an ELEVATED PowerShell (Run as administrator), because
  Windows requires admin rights to register an S4U task.

  Undo with: .\scripts\uninstall-startup.ps1

.PARAMETER StartNow
  Also start the task immediately after registering it.

.EXAMPLE
  # From bridge\ in an elevated PowerShell, after `npm run build`:
  .\scripts\install-startup.ps1 -StartNow
#>
[CmdletBinding()]
param(
  [switch]$StartNow
)

$ErrorActionPreference = 'Stop'
$TaskName = 'VoiceBridge'

# --- Checks ----------------------------------------------------------------
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$isAdmin = ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  throw 'Run this from an elevated PowerShell (right-click PowerShell > Run as administrator).'
}

$bridgeDir = Split-Path -Parent $PSScriptRoot
$serverJs = Join-Path $bridgeDir 'dist\src\server.js'
if (-not (Test-Path $serverJs)) {
  throw "Build output not found: $serverJs. Run 'npm run build' in $bridgeDir first."
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) {
  throw 'node.exe was not found on PATH.'
}

$configPath = Join-Path $env:APPDATA 'voice-bridge\config.json'
if (-not (Test-Path $configPath)) {
  Write-Warning "No config at $configPath yet. The task will be registered, but the bridge will exit until the config exists."
}

if ($env:ANTHROPIC_API_KEY) {
  Write-Warning 'ANTHROPIC_API_KEY is set in this shell. The bridge strips it before calling Claude, but you should remove it from your environment.'
}

# --- Task definition -------------------------------------------------------
$userId = $identity.Name   # e.g. MYPC\chris or AzureAD\chris

$action = New-ScheduledTaskAction -Execute $node -Argument "`"$serverJs`"" -WorkingDirectory $bridgeDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew

$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
  -Description 'Voice Bridge: WebSocket bridge from the phone to Claude Code. Repo: voice-bridge\bridge.'

Register-ScheduledTask -TaskName $TaskName -InputObject $task -Force | Out-Null

Write-Host "Registered scheduled task '$TaskName'"
Write-Host "  Runs as : $userId (S4U, not elevated)"
Write-Host "  Command : `"$node`" `"$serverJs`""
Write-Host "  Trigger : at system startup"
Write-Host "  Log     : $(Join-Path $env:APPDATA 'voice-bridge\logs\bridge.log')"

if ($StartNow) {
  Start-ScheduledTask -TaskName $TaskName
  Write-Host "Started '$TaskName'."
}

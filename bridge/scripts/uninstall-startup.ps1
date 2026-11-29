<#
.SYNOPSIS
  Removes the "VoiceBridge" startup task created by install-startup.ps1.

.DESCRIPTION
  Stops the task if it is running, then unregisters it. Leaves the config
  and logs in %APPDATA%\voice-bridge untouched. Run from an elevated
  PowerShell.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$TaskName = 'VoiceBridge'

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $task) {
  Write-Host "No scheduled task named '$TaskName'. Nothing to do."
  return
}

if ($task.State -eq 'Running') {
  Stop-ScheduledTask -TaskName $TaskName
  Write-Host "Stopped '$TaskName'."
}

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host "Removed scheduled task '$TaskName'. Config and logs in $env:APPDATA\voice-bridge were left in place."

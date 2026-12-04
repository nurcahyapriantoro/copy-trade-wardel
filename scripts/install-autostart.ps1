$VbsPath = Join-Path $PSScriptRoot "start-hidden.vbs"
$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$VbsPath`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
Register-ScheduledTask -TaskName "CopyTradeWardel24x7" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Output "Task Scheduler 'CopyTradeWardel24x7' berhasil dipasang untuk $VbsPath"

$ErrorActionPreference = 'Stop'

$taskName = 'RamzyBalance Customer Payment Reminders'
$projectRoot = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot 'run_customer_payment_reminders.ps1'
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = "-NoLogo -NoProfile -ExecutionPolicy Bypass -File `"$runner`""
$action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory $projectRoot
$trigger = New-ScheduledTaskTrigger -Daily -At '9:00AM'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 20)

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description 'Checks daily for weekly customer invoice reminders anchored to the owing date and sends a one-time payment thank-you email after invoices are paid.' `
  -Force | Out-Null

Write-Output "Registered '$taskName' to run daily at 9:00 AM. Customer emails are sent weekly from each invoice's owing date."

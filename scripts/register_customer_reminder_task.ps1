$ErrorActionPreference = 'Stop'

$projectPath = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pythonPath = (Resolve-Path (Join-Path $projectPath '..\venv\Scripts\python.exe')).Path
$action = New-ScheduledTaskAction `
    -Execute $pythonPath `
    -Argument 'manage.py send_customer_payment_reminders' `
    -WorkingDirectory $projectPath
$trigger = New-ScheduledTaskTrigger -Daily -At '9:00 AM'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew

Register-ScheduledTask `
    -TaskName 'RamzyBalance Customer Payment Reminders' `
    -Description 'Checks Pro invoice due dates daily and sends enabled email, Termii SMS, and WhatsApp reminders.' `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -RunLevel Limited `
    -Force | Out-Null

Write-Output 'Registered daily reminder check for 9:00 AM. Reminder messages are sent only when each invoice reminder is due.'

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

foreach ($name in @('EMAIL_HOST_USER', 'EMAIL_HOST_PASSWORD')) {
  if (-not (Get-Item -Path "Env:$name" -ErrorAction SilentlyContinue)) {
    $savedValue = [Environment]::GetEnvironmentVariable($name, 'User')
    if ($savedValue) { Set-Item -Path "Env:$name" -Value $savedValue }
  }
}

if (-not $env:EMAIL_HOST_USER -or -not $env:EMAIL_HOST_PASSWORD) {
  throw 'Gmail SMTP credentials are not available to this scheduled task. Save EMAIL_HOST_USER and EMAIL_HOST_PASSWORD as Windows User environment variables, then run this task again.'
}

$parentVirtualEnvPython = Join-Path (Split-Path -Parent $projectRoot) 'venv\Scripts\python.exe'
$projectVirtualEnvPython = Join-Path $projectRoot 'venv\Scripts\python.exe'
$pythonPath = if (Test-Path -LiteralPath $parentVirtualEnvPython) { $parentVirtualEnvPython } else { $projectVirtualEnvPython }
$pythonLauncher = $null
if (-not (Test-Path -LiteralPath $pythonPath)) {
  $pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
  if ($pythonCommand) {
    $pythonPath = $pythonCommand.Source
  } else {
    $pythonLauncher = Get-Command py.exe -ErrorAction SilentlyContinue
    if (-not $pythonLauncher) { throw 'Python was not found. Install it or create the project virtual environment at venv\Scripts\python.exe.' }
  }
}

$logDirectory = Join-Path $projectRoot 'logs'
New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
$logFile = Join-Path $logDirectory 'customer_payment_reminders.log'
if ($pythonLauncher) {
  & $pythonLauncher.Source -3 manage.py send_customer_payment_reminders *>> $logFile
} else {
  & $pythonPath manage.py send_customer_payment_reminders *>> $logFile
}
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

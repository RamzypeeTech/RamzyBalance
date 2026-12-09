# Email delivery setup

The app is configured for Gmail SMTP (`smtp.gmail.com`, port `587`, TLS). Until both `EMAIL_HOST_USER` and `EMAIL_HOST_PASSWORD` are set, Django uses its console backend: messages are printed in the `runserver` terminal and are **not delivered to inboxes**.

Set these environment variables in the same PowerShell window before starting Django:

```powershell
$env:EMAIL_HOST_USER = 'ramzypeewebsolutions@gmail.com'
$env:EMAIL_HOST_PASSWORD = 'your-new-16-character-google-app-password'
$env:DEFAULT_FROM_EMAIL = 'RamzyBalance <ramzypeewebsolutions@gmail.com>'
$env:PUBLIC_APP_URL = 'http://127.0.0.1:8000/'
..\venv\Scripts\python.exe manage.py runserver
```

Create a Google App Password for the sending account and use it for `EMAIL_HOST_PASSWORD`; a regular Gmail password is not appropriate for SMTP app authentication. Keep the app password in environment variables or a deployment secret store; do not put it in source code. `PUBLIC_APP_URL` must be the address recipients can open. For local-only development, set it to `http://127.0.0.1:8000` and keep the server running while testing.

After setting both Gmail variables, restart Django so it picks them up. Welcome messages are sent after registration. Recovery codes expire after 10 minutes and can only be used once. If delivery fails, inspect the Django server log for the mail error. For Google Workspace accounts, an administrator may need to allow SMTP access.

## Customer payment reminders

After applying the invoice-reminder migrations, the owner can enable or disable **Customer Payment Reminder Emails** in Organization Settings. A customer needs a valid email address. For each customer with unpaid invoices, the app sends one consolidated email every seven days, anchored to each invoice's owing date. The first reminder is due seven days after the invoice was recorded; existing debts retain their original invoice date. Each line shows the remaining amount and whether it is due in a number of days, due today, or a number of days overdue. Partial payments do not restart the weekly schedule. Reminders stop when an invoice is fully paid. A thank-you email is sent when payment completes an invoice.

The reminder command must run daily so it can check whether each invoice's weekly interval has elapsed and send at the next 9:00 AM check. The included Windows Task Scheduler registration script schedules it for 9:00 AM daily. Scheduled tasks use a different PowerShell process from the one used to start Django, so make the two SMTP variables available at Windows **User** scope without displaying or copying their values into source files. In the same PowerShell window where the variables are already set, run:

```powershell
if (-not $env:EMAIL_HOST_USER -or -not $env:EMAIL_HOST_PASSWORD) { throw 'Set the Gmail SMTP variables in this PowerShell session first.' }
[Environment]::SetEnvironmentVariable('EMAIL_HOST_USER', $env:EMAIL_HOST_USER, 'User')
[Environment]::SetEnvironmentVariable('EMAIL_HOST_PASSWORD', $env:EMAIL_HOST_PASSWORD, 'User')
```

Then apply database changes and register the daily task:

```powershell
python manage.py migrate
.\scripts\register_customer_payment_reminders.ps1
```

The task writes its output to `logs/customer_payment_reminders.log`. You can also run it manually with `python manage.py send_customer_payment_reminders`. The daily task only sends an email when the invoice's saved weekly reminder time is due; it does not send daily customer emails. If you already registered the previous task, run the registration script again to update its description.

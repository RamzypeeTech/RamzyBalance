# RamzyBalance
Product Requirements Document (PRD): Multi-Tenant Ledger & Credit Management Engine
1. Executive Summary
Wholesale trade in fast-paced commercial hubs relies heavily on credit-based sales to retail distributors. Traditionally, this is managed using paper notebooks, fragmented Excel sheets, or informal memory, leading to massive reconciliation errors, missed debt collections, disputes, and severe cash flow bottlenecks.
The Multi-Tenant Ledger & Credit Management Engine is a specialized, high-integrity financial tracking platform designed specifically for wholesale merchants. It automates credit limits, records fractional and part-payments, tracks real-time balances, and uses strict concurrency control to guarantee absolute financial accuracy, eliminating fraud and race conditions during high-volume trading hours.
2. Problem Statement & Market Context
•	The Paper & Spreadsheet Trap: Manual record-keeping makes it nearly impossible to reconcile accounts when a buyer makes multiple part-payments across different days or weeks.
•	Cash Flow Blind Spots: Merchants lack real-time visibility into their total outstanding credit, making it difficult to project liquid capital or enforce credit stops on defaulting buyers.
•	Concurrency & Race Conditions: In busy wholesale environments, multiple sales representatives or cashiers might record transactions for the same buyer simultaneously. Without proper database locking, this leads to corrupted account balances and financial discrepancies.
3. Target Audience & Personas
•	The Wholesale Merchant (Store Owner / Admin): Needs bird’s-eye visibility into overall business liquidity, total outstanding debts, customer credit health, and daily revenue collection.
•	The Sales Rep / Cashier: Needs a fast, foolproof interface to log goods supplied on credit, record part-payments immediately upon receipt, and verify whether a customer has exceeded their credit limit before dispatching goods.
•	The Retail Distributor (Debtor): Benefits from transparent transaction histories, clear part-payment tracking, and automated balance updates via receipts or digital alerts.
4. Core Objectives & Success Metrics
•	100% Financial Accuracy: Zero discrepancy between recorded ledger movements and actual cash/credit flow through strict double-entry accounting principles.
•	Zero Race Condition Failures: Prevent overlapping concurrent transactions from overriding each other's balance calculations.
•	Operational Efficiency: Reduce customer reconciliation time from hours of manual logbook inspection to instant digital lookup.
5. Functional Requirements & Features
5.1 Multi-Tenant Architecture & Organization Isolation
•	Feature Scope: Allows multiple independent wholesale businesses (tenants) to use the platform securely on a single deployment.
•	Key Capabilities:
o	Strict data isolation ensuring that Merchant A cannot view, access, or modify Merchant B's ledger or customer database.
o	Tenant-specific configurations (e.g., default currency, default credit terms, notification preferences).
5.2 Customer & Credit Limit Management
•	Feature Scope: Onboarding and managing retail buyers with strict credit guardrails.
•	Key Capabilities:
o	Store buyer profiles, business locations, and primary contact details.
o	Set customizable Credit Limits per buyer (e.g., maximum permissible debt ceiling).
o	Automated alerts or hard blocks when a new credit transaction pushes a buyer past their approved limit.
5.3 Double-Entry Ledger & High-Integrity Transaction Engine
•	Feature Scope: The core financial engine governing how debits and credits are recorded.
•	Key Capabilities:
o	Atomicity & Row Locking: Utilizes strict database transactions and row-level locking mechanisms during updates. When a payment or new credit sale is processed, the system locks the specific buyer’s ledger row to prevent concurrent requests from corrupting the running balance.
o	Immutable Ledger Entries: Financial movements are recorded as permanent ledger entries. Edits or reversals require explicit, audited adjustment entries rather than raw data updates.
5.4 Part-Payments & Automated Balances
•	Feature Scope: Flexible handling of fragmented debt settlements.
•	Key Capabilities:
o	Record partial payments against specific invoices or general outstanding balances.
o	Instantly recalculate remaining balances across accounts in real-time.
o	Automatically update buyer statuses (e.g., "In Good Standing," "Approaching Limit," "Credit Suspended") based on payment history and aging debt.
5.5 Reporting & Cash Flow Dashboard
•	Feature Scope: Actionable financial visibility for the merchant.
•	Key Capabilities:
o	Real-time metrics showing total receivables, collected revenue, and overdue balances.
o	Aging debt reports categorizing credits by duration (e.g., 0–30 days, 30–60 days, 60+ days).
o	Transaction history logs searchable by buyer name, date range, or payment type.
6. Non-Functional Requirements
•	Data Integrity & Concurrency: Absolute protection against race conditions using database-level atomic blocks and pessimistic/optimistic locking where necessary.
•	Security & Compliance: Role-based access control (RBAC) separating cashiers, sales managers, and administrators. Encrypted storage for sensitive merchant and buyer financial records.
•	Scalability: Built to handle thousands of concurrent ledger writes efficiently without locking up system resources during peak trading hours.
7. Project Roadmap / Phasing
Phase	Milestone	Focus Areas
Phase 1	Core Architecture & Database Setup	Multi-tenant setup, database schema design, and atomic ledger transaction engine.
Phase 2	Customer & Credit Engine	Buyer onboarding, credit limit rules, and balance enforcement.
Phase 3	Payment & Reconciliation Workflow	Part-payment processing, automated receipt logging, and ledger balance updates.
Phase 4	Dashboard & Reporting	Cash flow summaries, aging debt analytics, and role-based access control testing.

# Paystack monthly subscriptions

Create two monthly NGN plans in the Paystack dashboard: Basic at ₦7,000 and Pro at ₦15,000. Put the Secret Key and each returned plan code in the server environment as `PAYSTACK_SECRET_KEY`, `PAYSTACK_BASIC_PLAN_CODE`, and `PAYSTACK_PRO_PLAN_CODE`. Never put the secret key in JavaScript or commit it. Set `PUBLIC_APP_URL` to the public HTTPS site URL for production.

Set the Paystack webhook URL to `https://YOUR_DOMAIN/api/paystack/webhook/`. Payment access is granted only after the server verifies the Paystack transaction reference, amount, currency, organization, and billing record. The checkout uses Paystack's recurring plan flow; customers can stop renewal from Subscription & Billing, which disables future debits and retains access through the paid expiry date. Configure and test the webhook and plan codes in Paystack test mode before using live keys.

## Production hosting checklist

The repository `Dockerfile` is the production container setup. It creates `/app/.venv`, installs `requirements.txt` through `/app/.venv/bin/python -m pip`, verifies that `psycopg` imports from that environment, collects static assets, and starts Gunicorn from `/app/.venv`. The `.dockerignore` keeps local virtual environments and private `.env` files out of the image. Do not install packages into `/mise` or another Python environment; use `/app/.venv/bin/python -m pip install -r /app/requirements.txt` if provisioning the app environment manually. Run management commands with `/app/.venv/bin/python manage.py ...` inside the container.

Deploy by rebuilding the image from the repository root so the dependency layer uses the updated `requirements.txt`, then restart the application replica. Verify in the running container with `/app/.venv/bin/python -c "import sys, psycopg; print(sys.executable, psycopg.__version__)"` and `/app/.venv/bin/python manage.py check`. The Python path printed by the first command should be `/app/.venv/bin/python`.

Before serving real businesses, set `DEBUG=False`, a new private `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS` to the exact public hostnames, and `DJANGO_CSRF_TRUSTED_ORIGINS` to their HTTPS origins (for example, `https://ledger.example.com`). Set `PUBLIC_APP_URL` to the canonical HTTPS URL. TLS must be enabled at the host; secure redirects, cookies, and HSTS are enabled by default when debug mode is off. Set `DJANGO_SECURE_SSL_REDIRECT=false` only when the application is behind a trusted HTTPS proxy that terminates TLS and the host correctly forwards secure-request information.

Run `python manage.py check --deploy`, apply migrations, and run `python manage.py collectstatic` as part of release. This project is configured for PostgreSQL; provide `DB_PASSWORD` through the private host environment. Back up the production database and uploaded media, and verify restore procedures before launch. Branded 404 and 500 pages are served when `DEBUG=False`; detailed error traces remain hidden from visitors.
# Weekly customer payment reminders by email or SMS

The `send_customer_payment_reminders` management command sends one consolidated reminder per owing customer when due, then schedules the next attempt seven days later. It includes the outstanding total and due/overdue timing. Customers with email receive email first; a phone SMS is used when email is missing or cannot be delivered. Thank-you messages after full payment use the same contact fallback.

Email uses the configured Django email backend. SMS uses Termii: set `TERMII_API_KEY`, the account-specific `TERMII_BASE_URL`, and an approved `TERMII_SENDER_ID` in the private `.env`. The default `TERMII_SMS_CHANNEL=dnd` is for transactional reminders; Termii must enable DND delivery for the account. Termii's messaging API requires an international phone number and an approved sender ID. [Termii Messaging API](https://developers.termii.com/messaging-api)

## Pro plan automation and controls

The Pro reminder command is intended to run daily. It sends the first reminder three days before an invoice due date, another on the due date, and then every seven days while a balance remains. It sends through enabled and configured email, Termii SMS, and WhatsApp channels. On Windows, create a daily Task Scheduler action that runs `python manage.py send_customer_payment_reminders` from the project directory using the project's virtual-environment Python executable. On Linux, schedule the same command with cron or the host scheduler. Reminder delivery will not occur until that schedule is installed.

WhatsApp automation requires a Meta WhatsApp Business Cloud API access token and phone number ID, plus two approved message templates. Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION`, `WHATSAPP_REMINDER_TEMPLATE_NAME`, and `WHATSAPP_THANK_YOU_TEMPLATE_NAME` in the server environment. Both templates must have three body placeholders in this order: customer name, business name, and the complete reminder/thank-you text. Message templates must be approved by Meta before out-of-session messages can be sent.

Pro-only schema changes are in migrations `0016` and `0017`; apply them with `python manage.py migrate`. Sales matched to an inventory product snapshot that product's cost at sale time. Unmatched free-text sale lines are flagged as unknown cost in profit coverage, so Net Profit is incomplete until those items are linked to inventory costs. The credit override PIN is stored as a password hash and is never returned to the browser.

On Windows, register the daily check with Task Scheduler from PowerShell in the project folder:

```powershell
.\scripts\register_customer_reminder_task.ps1
```

The task sends only rows whose next reminder time has arrived; it does not message customers daily. To run one check manually, use `..\venv\Scripts\python.exe manage.py send_customer_payment_reminders`. SMS delivery requires funded Termii account credits. Without Termii credentials, phone-only reminders are logged as failed and retried on the next run.
## Database credentials

The database password is read from the private `DB_PASSWORD` environment variable or the local `.env` file. Keep database credentials out of source files. Set `DB_PASSWORD` in your hosting environment before deploying and in local `.env` before running the server. Rotate any database password that was previously stored in a source file or shared.

For local development (`DEBUG=True`), the app uses the ignored `db.sqlite3` file unless `DATABASE_URL` or `PGHOST` is explicitly set. Railway's `postgres.railway.internal` address is private to Railway and cannot be resolved from a developer PC; use Railway's public PostgreSQL connection URL in the private `.env` only when local development must access the hosted database. Never commit that URL.

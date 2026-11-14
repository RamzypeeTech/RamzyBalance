# RamzyBalance — Multi-Tenant Ledger & Credit Management SaaS Engine

A complete, responsive, production-quality frontend for a **Multi-Tenant Ledger & Credit Management Engine** designed for wholesale merchants to manage customers, credit sales, outstanding debts, partial payments, immutable financial transactions, invoices, and business cash flow.

---

## 1. Technology Stack

Built strictly with zero frontend framework dependencies:
- **HTML5** (Semantic, accessible markup across 16 complete screens)
- **CSS3** (Custom properties design system, CSS Grid, Flexbox, print stylesheets, and intentional responsive breakpoints from `320px` to `1920px+`)
- **Vanilla JavaScript (ES6+)** (Modular architecture, integer-cent financial math, centralized DRF-ready API service layer, and reactive multi-tenant state)
- **Lightweight CDN Libraries**:
  - [Chart.js](https://www.chartjs.org/) for financial analytics and debt aging visualizations
  - [Lucide Icons](https://lucide.dev/) for consistent interface iconography

---

## 2. Project File Structure

```text
Book-keeping/
│
├── index.html                   # Dashboard template retained for legacy layout references; Django root selects registration or sign-in
├── login.html                   # Merchant Sign-In + Multi-Tenant Demo Quick Access
├── register.html                # New Wholesale Organization Registration
├── forgot-password.html         # Password Recovery Request
├── reset-password.html          # Password Reset Verification
├── onboarding.html              # Multi-Step Organization & Currency Onboarding
│
├── pages/
│   ├── dashboard.html           # Main Merchant Overview Dashboard
│   ├── customers.html           # Customer Directory & Credit Line Management
│   ├── customer-details.html    # Customer 360° Credit Profile & Tabbed Statement
│   ├── credit-sales.html        # Cashier Credit Sale Recorder & Live Limit Verifier
│   ├── payments.html            # Full/Partial Payment Engine & Receipt Generator
│   ├── transactions.html        # Immutable Financial Ledger & Reversal Workflow
│   ├── invoices.html            # Invoice Management, Print & CSV Export
│   ├── reports.html             # 8 Financial Reports & 4-Bucket Debt Aging Suite
│   ├── staff.html               # Staff Directory, Roles & RBAC Permission Matrix
│   ├── notifications.html       # Credit, Overdue & Payment Alert Center
│   └── settings.html            # 5-Section Organization & Governance Settings
│
├── assets/
│   ├── images/
│   │   └── logo.svg             # RamzyBalance Brand Logo
│   └── icons/
│       └── favicon.svg          # Application Favicon
│
├── css/
│   ├── variables.css            # Design System Tokens (#142B45, #2563EB, #0D9488)
│   ├── main.css                 # Base Resets, Tabular Numerals & Print Styles
│   ├── layout.css               # App Shell, Sidebar, Topbar & Grid Systems
│   ├── components.css           # Cards, Buttons, Badges, Tables, Modals, Forms
│   ├── responsive.css           # Media Queries (320px, 375px, 425px, 768px, 1024px, 1280px, 1440px, 1920px)
│   └── pages/
│       ├── auth.css             # Authentication & Onboarding Split Layouts
│       ├── dashboard.css        # Dashboard Charts, KPI Cards & Attention Feed
│       └── ledger.css           # Immutable Ledger, Credit Verifier & Aging Styles
│
├── js/
│   ├── app.js                   # Application Bootstrapper & Page Dispatcher
│   ├── navigation.js            # Sidebar, Topbar, Org Switcher & Global Search
│   ├── api.js                   # DRF-Ready Service Layer & Multi-Tenant State
│   ├── mock-data.js             # 3 Complete Wholesale Organizations Dataset
│   ├── utils.js                 # Integer-Cent Math, Currency Formatter, CSV & Print
│   ├── components/
│   │   └── modals.js            # Printable Receipt, Invoice & Ledger Audit Modals
│   └── pages/
│       ├── auth.js              # Login, Register, Reset & Onboarding Controllers
│       ├── dashboard.js         # Dashboard KPIs, 4 Charts & Date Range Filters
│       ├── customers.js         # Customer Directory, Search, Filter, Sort & CRUD
│       ├── customer-details.js  # Customer 360° Profile & 4-Tab History
│       ├── credit-sales.js      # Credit Sale Builder & Live Exposure Verifier
│       ├── payments.js          # Full/Partial Payment Allocation & Receipt Engine
│       ├── transactions.js      # Immutable Ledger & Formal Reversal Workflow
│       ├── invoices.js          # Invoice Register, Creation, Print & Download
│       ├── reports.js           # 8 Financial Reports & Debt Aging Analytics
│       ├── staff.js             # Staff CRUD, Role Assignment & Activity Logs
│       ├── notifications.js     # Notification Feed & Read/Unread Management
│       └── settings.js          # Organization Profile, Currency & Credit Rules
│
└── README.md
```

---

## 3. Running Locally

Run the Django application so its authentication, routing, and backend APIs are available:

```powershell
python manage.py runserver
```

Open `http://127.0.0.1:8000/`. A browser without a returning-account marker is sent to registration. After that browser uses or creates an account, returning visits go to sign-in; an active session goes to onboarding or the dashboard.

---

## 4. Multi-Tenant Demonstration Experience

Use the **Organization Switcher** in the top navigation bar (or on the `login.html` screen) to switch between three pre-configured wholesale businesses:
1. **Adebayo Wholesale Foods Ltd** (Lagos, Nigeria — `NGN ₦`)
2. **Meridian Building Supplies Co.** (Nairobi, Kenya — `KES KSh`)
3. **Atlantic Cold-Chain & Agro Inc.** (Tema/Accra, Ghana — `USD $`)

You can also provision a brand-new organization via `register.html` / `onboarding.html`.

> **Security & Financial Integrity Notice**: Frontend organization switching and credit validations are designed for cashier speed and UX clarity. In production, row-level tenant isolation, database transaction locks (`SELECT ... FOR UPDATE`), and double-entry integrity must be enforced by the Django REST Framework backend.


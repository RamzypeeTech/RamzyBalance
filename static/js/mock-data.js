/**
 * ==========================================================================
 * Production Schema & Subscription Plan Definitions (js/mock-data.js)
 * Provides clean initial workspace structure and SaaS subscription plan
 * specifications before and during Django REST Framework (DRF) synchronization.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};

(function (App) {
  'use strict';

  const todayISO = new Date().toISOString().slice(0, 10);
  const trialEndISO = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  function buildDefaultInventory(orgId = 'org_default') {
    return [
      {
        id: 'PRD-1001',
        organization_id: orgId,
        name: 'Golden Penny Rice 25kg',
        sku: 'RICE-25KG-001',
        category: 'Grains & Staples',
        description: 'Premium parboiled long-grain wholesale rice sack (25kg bag).',
        selling_price: 35000,
        cost_price: 30000,
        quantity: 50,
        unit: 'Bags',
        low_stock_threshold: 10,
        supplier: 'Flour Mills of Nigeria Plc',
        status: 'in_stock',
        is_archived: false,
        date_added: '2026-10-05',
        last_updated: `${todayISO} 09:30`,
        history: [
          {
            id: 'MOV-1001',
            type: 'initial',
            change: 40,
            previous_qty: 0,
            new_qty: 40,
            note: 'Initial warehouse opening stock',
            date: '2026-10-05 08:45',
            actor: 'Organization Administrator'
          },
          {
            id: 'MOV-1002',
            type: 'add',
            change: 10,
            previous_qty: 40,
            new_qty: 50,
            note: 'Supplier delivery batch #FMN-402',
            date: `${todayISO} 09:30`,
            actor: 'Organization Administrator'
          }
        ]
      },
      {
        id: 'PRD-1002',
        organization_id: orgId,
        name: 'Dangote Refined Sugar 50kg',
        sku: 'SUG-50KG-002',
        category: 'Grains & Staples',
        description: 'Vitamin-A fortified granulated industrial & wholesale sugar sack (50kg).',
        selling_price: 78000,
        cost_price: 71500,
        quantity: 42,
        unit: 'Bags',
        low_stock_threshold: 15,
        supplier: 'Dangote Sugar Refinery Plc',
        status: 'in_stock',
        is_archived: false,
        date_added: '2026-10-08',
        last_updated: `${todayISO} 10:15`,
        history: [
          {
            id: 'MOV-1003',
            type: 'initial',
            change: 50,
            previous_qty: 0,
            new_qty: 50,
            note: 'Initial warehouse opening stock',
            date: '2026-10-08 10:00',
            actor: 'Organization Administrator'
          },
          {
            id: 'MOV-1004',
            type: 'remove',
            change: 8,
            previous_qty: 50,
            new_qty: 42,
            note: 'Wholesale customer dispatch',
            date: `${todayISO} 10:15`,
            actor: 'Organization Administrator'
          }
        ]
      },
      {
        id: 'PRD-1003',
        organization_id: orgId,
        name: 'Peak Full Cream Milk Tin (24x170g)',
        sku: 'MLK-PEAK-003',
        category: 'Dairy & Beverages',
        description: 'Wholesale master carton of 24 evaporated milk tins.',
        selling_price: 28500,
        cost_price: 25200,
        quantity: 8,
        unit: 'Cartons',
        low_stock_threshold: 10,
        supplier: 'FrieslandCampina WAMCO',
        status: 'low_stock',
        is_archived: false,
        date_added: '2026-10-12',
        last_updated: `${todayISO} 11:05`,
        history: [
          {
            id: 'MOV-1005',
            type: 'initial',
            change: 25,
            previous_qty: 0,
            new_qty: 25,
            note: 'Opening inventory stock',
            date: '2026-10-12 09:20',
            actor: 'Organization Administrator'
          },
          {
            id: 'MOV-1006',
            type: 'remove',
            change: 17,
            previous_qty: 25,
            new_qty: 8,
            note: 'Bulk trade order fulfillment',
            date: `${todayISO} 11:05`,
            actor: 'Organization Administrator'
          }
        ]
      },
      {
        id: 'PRD-1004',
        organization_id: orgId,
        name: 'Kings Pure Vegetable Oil 25L',
        sku: 'OIL-KNG-25L',
        category: 'Cooking Oils',
        description: 'Cholesterol-free refined pure vegetable cooking oil in 25-litre jerrycan.',
        selling_price: 54000,
        cost_price: 49000,
        quantity: 6,
        unit: 'Kegs',
        low_stock_threshold: 10,
        supplier: 'PZ Wilmar Ltd',
        status: 'low_stock',
        is_archived: false,
        date_added: '2026-10-14',
        last_updated: `${todayISO} 11:20`,
        history: [
          {
            id: 'MOV-1007',
            type: 'initial',
            change: 20,
            previous_qty: 0,
            new_qty: 20,
            note: 'Opening depot stock',
            date: '2026-10-14 14:00',
            actor: 'Organization Administrator'
          },
          {
            id: 'MOV-1008',
            type: 'remove',
            change: 14,
            previous_qty: 20,
            new_qty: 6,
            note: 'Wholesale credit dispatch',
            date: `${todayISO} 11:20`,
            actor: 'Organization Administrator'
          }
        ]
      },
      {
        id: 'PRD-1005',
        organization_id: orgId,
        name: 'Coca-Cola 50cl PET (Pack of 12)',
        sku: 'BEV-COKE-50CL',
        category: 'Dairy & Beverages',
        description: 'Wholesale shrink-wrapped pack of 12 x 50cl PET bottles.',
        selling_price: 4200,
        cost_price: 3650,
        quantity: 0,
        unit: 'Cartons',
        low_stock_threshold: 20,
        supplier: 'Nigerian Bottling Company (NBC)',
        status: 'out_of_stock',
        is_archived: false,
        date_added: '2026-10-18',
        last_updated: `${todayISO} 11:40`,
        history: [
          {
            id: 'MOV-1009',
            type: 'initial',
            change: 30,
            previous_qty: 0,
            new_qty: 30,
            note: 'Opening beverage stock',
            date: '2026-10-18 09:00',
            actor: 'Organization Administrator'
          },
          {
            id: 'MOV-1010',
            type: 'remove',
            change: 30,
            previous_qty: 30,
            new_qty: 0,
            note: 'Cleared remaining depot stock',
            date: `${todayISO} 11:40`,
            actor: 'Organization Administrator'
          }
        ]
      },
      {
        id: 'PRD-1006',
        organization_id: orgId,
        name: 'Indomie Instant Noodles Super Pack (40x120g)',
        sku: 'FMCG-IND-120G',
        category: 'FMCG & Packaged Foods',
        description: 'Wholesale master carton of 40 Super Pack instant noodles.',
        selling_price: 14500,
        cost_price: 12800,
        quantity: 35,
        unit: 'Cartons',
        low_stock_threshold: 12,
        supplier: 'Dufil Prima Foods Plc',
        status: 'in_stock',
        is_archived: false,
        date_added: '2026-10-20',
        last_updated: `${todayISO} 11:50`,
        history: [
          {
            id: 'MOV-1011',
            type: 'initial',
            change: 35,
            previous_qty: 0,
            new_qty: 35,
            note: 'Opening stock received',
            date: '2026-10-20 12:15',
            actor: 'Organization Administrator'
          }
        ]
      }
    ];
  }

  const INITIAL_TENANTS = {
    org_default: {
      id: 'org_default',
      name: 'My Wholesale Organization',
      shortCode: 'MW',
      businessType: 'Wholesale Distribution',
      country: 'Nigeria',
      currency: 'NGN',
      address: '',
      phone: '',
      email: '',
      taxId: '',
      ownerName: 'Organization Administrator',
      settings: {
        defaultCreditTerms: 14,
        defaultCreditLimit: 2500000,
        warningThresholdPercent: 80,
        blockOnExceedLimit: true,
        autoFlagOverdueDays: 1,
        gracePeriodDays: 3,
        invoicePrefix: 'INV',
        receiptPrefix: 'RCP',
        paymentMethods: ['Bank Transfer', 'POS', 'Cash', 'Other'],
        invoiceFooterNote: 'All credit sales are subject to agreed Net credit terms.',
        sessionTimeoutMinutes: 30,
        requireReversalReason: true,
        twoFactorAdmin: true,
        emailNotifications: true,
        smsPaymentAlerts: true,
        creditThresholdAlerts: true,
        dailySummaryDigest: true
      },
      catalog: [],
      inventory: buildDefaultInventory('org_default'),
      customers: [],
      invoices: [],
      payments: [],
      transactions: [],
      staff: [],
      notifications: [],
      chartSeries: {
        months: ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'],
        creditSalesMonthly: [0, 0, 0, 0, 0, 0],
        collectionsMonthly: [0, 0, 0, 0, 0, 0]
      },
      subscription: {
        organization_id: 'org_default',
        plan_id: 'trial',
        plan_name: 'Free Trial',
        status: 'trialing',
        price: 0,
        currency: 'NGN',
        billing_interval: '30_days',
        customer_limit: 25,
        starts_at: todayISO,
        expires_at: trialEndISO,
        renewal_date: trialEndISO,
        next_billing_date: trialEndISO,
        trial_used: false,
        trial_starts_at: todayISO,
        trial_expires_at: trialEndISO,
        remaining_trial_days: 30,
        payment_status: 'no_payment_required',
        payment_method: 'Not Configured',
        auto_renew: false
      },
      billingHistory: []
    }
  };

  const SUBSCRIPTION_PLANS = [
    {
      id: 'trial', name: 'Free Trial', price: 0, currency: 'NGN',
      billing_interval: '30_days', duration_days: 30, customer_limit: 25, unlimited: false,
      tagline: 'Evaluate the complete bookkeeping workflow for 30 days, with no payment details required.',
      badge: '30 days · no payment required', recommended: false,
      features: [
        'Customer profiles, credit limits, and payment terms',
        'Credit sales, invoices, and partial payment tracking',
        'Double-entry ledger with transaction history',
        'Printable customer receipts and invoices',
        'Dashboard, standard financial reports, and CSV exports',
        'Organization settings and in-app notifications',
        'Staff roles and inventory tracking'
      ]
    },
    {
      id: 'basic', name: 'Basic', price: 7000, currency: 'NGN',
      billing_interval: 'monthly', duration_days: 30, customer_limit: 100, unlimited: false,
      tagline: 'Core customer credit and bookkeeping tools for a growing wholesale business.',
      badge: 'For growing businesses', recommended: false,
      features: [
        'Daily sales and collections summary',
        'WhatsApp statements and one-click overdue reminders',
        'Branded receipts and invoices with shop and bank details',
        'Up to 3 staff accounts with role permissions',
        'In-app low-stock and out-of-stock alerts',
        'Customer profiles, credit limits, and payment terms',
        'Credit sales, invoices, and partial payment tracking',
        'Double-entry ledger with transaction history',
        'Printable customer receipts and invoices',
        'Dashboard, standard financial reports, and CSV exports',
        'Organization settings and in-app notifications',
        'Staff roles and inventory tracking'
      ]
    },
    {
      id: 'pro', name: 'Pro', price: 15000, currency: 'NGN',
      billing_interval: 'monthly', duration_days: 30, customer_limit: null, unlimited: true,
      tagline: 'Every bookkeeping capability with room to grow your customer portfolio without a plan cap.',
      badge: 'For established operations', recommended: true,
      features: [
        'Unlimited active customer accounts',
        'Daily sales and collections summary',
        'Monthly expense tracking and cash-flow reporting',
        'Scheduled SMS, email, and WhatsApp reminders before and after invoice due dates',
        'Owner PIN override for credit-limit and overdue-sale blocks',
        'Immutable staff audit trail and backdate protection',
        'Debtor aging by 30, 60, and 90+ days overdue',
        'Supplier invoices and partial accounts-payable payments',
        'Product margin and net profit reporting',
        'Multiple inventory locations and logged stock transfers',
        'WhatsApp statements and one-click overdue reminders',
        'Branded receipts and invoices with shop and bank details',
        'Staff accounts with role permissions',
        'In-app low-stock and out-of-stock alerts',
        'Customer profiles, credit limits, and payment terms',
        'Credit sales, invoices, and partial payment tracking',
        'Double-entry ledger with transaction history',
        'Printable customer receipts and invoices',
        'Dashboard, standard financial reports, and CSV exports',
        'Organization settings and in-app notifications',
        'Staff roles and inventory tracking',
        'Unlimited capacity for expanding customer portfolios'
      ]
    }
  ];

  App.MockData = {
    getInitialTenants() {
      return JSON.parse(JSON.stringify(INITIAL_TENANTS));
    },
    getSubscriptionPlans() {
      return JSON.parse(JSON.stringify(SUBSCRIPTION_PLANS));
    },
    getDefaultInventory(orgId = 'org_default') {
      return JSON.parse(JSON.stringify(buildDefaultInventory(orgId)));
    }
  };
})(window.LedgerApp);

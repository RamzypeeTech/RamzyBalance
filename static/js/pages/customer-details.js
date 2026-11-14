/**
 * ==========================================================================
 * Customer 360° Credit Details Controller (js/pages/customer-details.js)
 * Displays comprehensive customer profile, credit metrics, utilization bar,
 * tabbed transaction history (All, Credit Sales, Payments, Adjustments),
 * and quick actions for recording payments or credit sales.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const CustomerDetailsPage = {
    selectedCustomerId: null,
    activeTab: 'ALL',

    async init() {
      const params = new URLSearchParams(window.location.search);
      this.selectedCustomerId = params.get('id');

      this.bindEvents();
      try { await App.API.loadBusinessDataFromBackend(); }
      catch (error) { Utils.showToast(error.message || 'Customer account could not be loaded.', 'danger'); }
      this.renderAll();

      window.addEventListener('ledger:tenant-changed', () => {
        this.selectedCustomerId = null;
        this.renderAll();
      });
    },

    bindEvents() {
      const selector = document.getElementById('customer-switcher-select');
      if (selector) {
        selector.addEventListener('change', () => {
          this.selectedCustomerId = selector.value;
          this.renderAll();
        });
      }

      document.querySelectorAll('[data-cust-tab]').forEach(tabBtn => {
        tabBtn.addEventListener('click', () => {
          document.querySelectorAll('[data-cust-tab]').forEach(b => b.classList.remove('active'));
          tabBtn.classList.add('active');
          this.activeTab = tabBtn.getAttribute('data-cust-tab');
          this.renderTransactionsTable();
        });
      });

      const suspendBtn = document.getElementById('cust-toggle-suspend-btn');
      if (suspendBtn) {
        suspendBtn.addEventListener('click', () => {
          const customer = App.API.getCustomerById(this.selectedCustomerId);
          if (!customer) return;
          const isSusp = customer.status === 'Suspended';
          Utils.confirmDialog({
            title: isSusp ? `Reactivate Credit Line for ${customer.businessName}?` : `Suspend Credit Line for ${customer.businessName}?`,
            message: isSusp
              ? 'Reactivating this account will allow cashiers to record new credit sales within the approved credit limit.'
              : 'Suspending this account will immediately block all new credit sales until reactivated by an administrator.',
            confirmText: isSusp ? 'Reactivate Account' : 'Suspend Credit Facility',
            danger: !isSusp,
            onConfirm: async () => {
              try {
              const updated = await App.API.toggleCustomerSuspension(customer.id);
              this.renderAll();
              Utils.showToast(`Account status for ${updated.businessName} is now ${updated.status}.`, isSusp ? 'success' : 'warning');
              } catch (error) {
                Utils.showToast(error.message || 'Customer account could not be updated.', 'danger');
              }
            }
          });
        });
      }

      const printStmtBtn = document.getElementById('print-customer-stmt-btn');
      if (printStmtBtn) {
        printStmtBtn.addEventListener('click', () => window.print());
      }
    },

    renderAll() {
      const org = App.API.getActiveOrg();
      const allCustomers = App.API.getCustomers();
      const customer = App.API.getCustomerById(this.selectedCustomerId);

      if (!customer) return;
      this.selectedCustomerId = customer.id;

      // Populate Customer Switcher Dropdown
      const selector = document.getElementById('customer-switcher-select');
      if (selector) {
        selector.innerHTML = allCustomers.map(c => `
          <option value="${Utils.escapeHtml(c.id)}" ${c.id === customer.id ? 'selected' : ''}>
            ${Utils.escapeHtml(c.businessName)} (${Utils.escapeHtml(c.fullName)}) — Bal: ${Utils.formatCurrency(c.outstandingBalance, org.currency)}
          </option>
        `).join('');
      }

      // Update Action Links
      const payBtn = document.getElementById('cust-action-record-payment');
      const saleBtn = document.getElementById('cust-action-record-sale');
      const suspendBtn = document.getElementById('cust-toggle-suspend-btn');
      if (payBtn) payBtn.href = `payments.html?customer=${encodeURIComponent(customer.id)}`;
      if (saleBtn) saleBtn.href = `credit-sales.html?customer=${encodeURIComponent(customer.id)}`;
      if (suspendBtn) {
        suspendBtn.innerHTML = customer.status === 'Suspended'
          ? '<i data-lucide="unlock"></i> Reactivate Credit'
          : '<i data-lucide="ban"></i> Suspend Credit';
      }

      this.renderProfileBanner(customer, org.currency);
      this.renderMetricsGrid(customer, org.currency);
      this.renderTransactionsTable();
      Utils.refreshIcons();
    },

    renderProfileBanner(customer, currency) {
      const container = document.getElementById('customer-profile-banner');
      if (!container) return;

      const meterClass = customer.utilization >= 100 || customer.status === 'Suspended'
        ? 'status-danger'
        : customer.utilization >= 80
          ? 'status-warning'
          : 'status-safe';

      container.innerHTML = `
        <div class="customer-profile-left">
          <div class="customer-large-avatar">${Utils.getInitials(customer.businessName)}</div>
          <div>
            <div class="flex items-center gap-3 flex-wrap">
              <h2 style="font-size:20px; font-weight:700;">${Utils.escapeHtml(customer.businessName)}</h2>
              ${Utils.getStatusBadge(customer.status)}
              <span class="ref-code">${Utils.escapeHtml(customer.id)}</span>
            </div>
            <div class="text-sm font-medium text-secondary mt-1">
              Primary Contact: <strong class="text-main">${Utils.escapeHtml(customer.fullName)}</strong> &bull; Credit Terms: <strong>Net ${customer.creditTerms} Days</strong>
            </div>
            <div class="customer-meta-grid">
              <span class="customer-meta-item"><i data-lucide="phone"></i> ${Utils.escapeHtml(customer.phone)}</span>
              <span class="customer-meta-item"><i data-lucide="mail"></i> ${Utils.escapeHtml(customer.email || 'N/A')}</span>
              <span class="customer-meta-item"><i data-lucide="map-pin"></i> ${Utils.escapeHtml(customer.address || 'N/A')}</span>
              <span class="customer-meta-item"><i data-lucide="calendar"></i> Last Activity: ${Utils.formatDate(customer.lastTransactionDate)}</span>
            </div>
            ${customer.notes ? `<div class="mt-3 text-xs text-secondary" style="background:var(--color-surface-muted); padding:8px 12px; border-radius:var(--radius-sm); border-left:3px solid var(--color-secondary);"><strong>Credit Notes:</strong> ${Utils.escapeHtml(customer.notes)}</div>` : ''}
          </div>
        </div>

        <div style="min-width:270px; background:var(--color-surface-muted); padding:16px; border-radius:var(--radius-md); border:1px solid var(--color-border);">
          <div class="flex justify-between items-center mb-2">
            <span class="text-xs font-semibold text-secondary" style="text-transform:uppercase;">Credit Line Utilization</span>
            <span class="font-bold text-sm ${customer.utilization >= 90 ? 'text-danger' : 'text-main'}">${customer.utilization}%</span>
          </div>
          <div class="credit-meter">
            <div class="credit-meter-track" style="height:10px;">
              <div class="credit-meter-fill ${meterClass}" style="width:${Math.min(100, customer.utilization)}%;"></div>
            </div>
            <div class="flex justify-between text-xs text-secondary mt-1">
              <span>Used: <strong>${Utils.formatCurrency(customer.outstandingBalance, currency)}</strong></span>
              <span>Limit: <strong>${Utils.formatCurrency(customer.creditLimit, currency)}</strong></span>
            </div>
          </div>
        </div>
      `;
    },

    renderMetricsGrid(c, currency) {
      const grid = document.getElementById('customer-metrics-grid');
      if (!grid) return;

      grid.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">1. Approved Credit Limit</div>
          <div class="kpi-value mt-1">${Utils.formatCurrency(c.creditLimit, currency)}</div>
          <div class="kpi-footer"><span>Net ${c.creditTerms} Days Terms</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">2. Current Outstanding Debt</div>
          <div class="kpi-value mt-1 ${c.outstandingBalance > c.creditLimit ? 'text-danger' : ''}">${Utils.formatCurrency(c.outstandingBalance, currency)}</div>
          <div class="kpi-footer"><span>${c.utilization}% of credit limit</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">3. Available Credit</div>
          <div class="kpi-value mt-1 text-teal">${Utils.formatCurrency(c.availableCredit, currency)}</div>
          <div class="kpi-footer"><span>Remaining purchasing power</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">4. Total Purchases (Credit Used)</div>
          <div class="kpi-value mt-1">${Utils.formatCurrency(c.totalPurchases, currency)}</div>
          <div class="kpi-footer"><span>Lifetime credit sales</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">5. Total Payments Settled</div>
          <div class="kpi-value mt-1 text-success">${Utils.formatCurrency(c.totalPayments, currency)}</div>
          <div class="kpi-footer"><span>${Utils.calcPercentage(c.totalPayments, c.totalPurchases)}% lifetime settlement</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">6. Overdue Amount</div>
          <div class="kpi-value mt-1 ${c.overdueAmount > 0 ? 'text-danger' : 'text-secondary'}">${Utils.formatCurrency(c.overdueAmount, currency)}</div>
          <div class="kpi-footer"><span>${c.overdueAmount > 0 ? 'Requires immediate collection' : 'Zero past-due balance'}</span></div>
        </div>
      `;
    },

    renderTransactionsTable() {
      const org = App.API.getActiveOrg();
      const tbody = document.getElementById('customer-txns-tbody');
      if (!tbody) return;

      // Filter transactions for this customer and compute customer-specific running balance
      let custRunning = 0;
      const allCustTxns = org.transactions
        .filter(t => t.customerId === this.selectedCustomerId)
        .map(t => {
          custRunning = Utils.safeSubtract(Utils.safeAdd(custRunning, t.debit || 0), t.credit || 0);
          return { ...t, customerRunningBalance: custRunning };
        })
        .reverse();

      // Update Tab Counts
      const countAll = allCustTxns.length;
      const countSales = allCustTxns.filter(t => t.type === 'Credit Sale').length;
      const countPayments = allCustTxns.filter(t => t.type === 'Payment').length;
      const countAdj = allCustTxns.filter(t => t.type === 'Adjustment').length;

      const setCount = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
      setCount('tab-count-all', countAll);
      setCount('tab-count-sales', countSales);
      setCount('tab-count-payments', countPayments);
      setCount('tab-count-adj', countAdj);

      let filtered = allCustTxns;
      if (this.activeTab !== 'ALL') {
        filtered = allCustTxns.filter(t => t.type === this.activeTab);
      }

      if (filtered.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7">
              <div class="empty-state">
                <div class="empty-state-icon"><i data-lucide="file-x"></i></div>
                <div class="font-semibold">No Transactions in This Category</div>
                <div class="text-xs text-secondary">Record a credit sale or payment for this customer to see movements here.</div>
              </div>
            </td>
          </tr>
        `;
        Utils.refreshIcons();
        return;
      }

      tbody.innerHTML = filtered.map(txn => `
        <tr>
          <td><span class="ref-code">${Utils.escapeHtml(txn.reference || txn.id)}</span></td>
          <td>${Utils.formatDate(txn.date)}</td>
          <td>${Utils.getStatusBadge(txn.type)}</td>
          <td class="font-medium">${Utils.escapeHtml(txn.description)}</td>
          <td class="text-right debit-cell">${txn.debit > 0 ? Utils.formatCurrency(txn.debit, org.currency) : '—'}</td>
          <td class="text-right credit-cell">${txn.credit > 0 ? Utils.formatCurrency(txn.credit, org.currency) : '—'}</td>
          <td class="text-right balance-cell">${Utils.formatCurrency(txn.customerRunningBalance, org.currency)}</td>
          <td class="text-right">
            <button type="button" class="btn btn-sm btn-secondary" data-view-cust-txn="${Utils.escapeHtml(txn.id)}">
              <i data-lucide="eye"></i> Audit
            </button>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-view-cust-txn]').forEach(btn => {
        btn.addEventListener('click', () => {
          const tid = btn.getAttribute('data-view-cust-txn');
          if (App.Modals) App.Modals.showTransactionDetails(tid);
        });
      });

      Utils.refreshIcons();
    }
  };

  App.Pages['customer-details'] = CustomerDetailsPage;
})(window.LedgerApp);


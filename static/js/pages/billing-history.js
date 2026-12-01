/**
 * ============================================================================
 * RamzyBalance — Subscription Billing History Controller (js/pages/billing-history.js)
 * ============================================================================
 * Displays organization-specific SaaS subscription billing records with status
 * filters (All, Successful, Pending, Failed), search, CSV export, and printable
 * receipt/invoice modal previews.
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const BillingHistoryPage = {
    currentStatusFilter: 'ALL',
    currentSearchQuery: '',

    async init() {
      this.bindEvents();
      try {
        await App.API.syncFromBackend();
      } catch (err) {
        Utils.showToast(err.message || 'Billing history could not be loaded from the database.', 'danger', 'Billing History Load Failed');
      }
      this.renderBillingHistoryView();

      window.addEventListener('ledger:tenant-changed', () => this.renderBillingHistoryView());
      window.addEventListener('ledger:subscription-changed', () => this.renderBillingHistoryView());
    },

    bindEvents() {
      const searchInput = document.getElementById('billing-search-input');
      if (searchInput) {
        searchInput.addEventListener('input', (e) => {
          this.currentSearchQuery = e.target.value.trim().toLowerCase();
          this.renderBillingTable();
        });
      }

      const statusTabs = document.getElementById('billing-status-tabs');
      if (statusTabs) {
        statusTabs.querySelectorAll('[data-billing-status]').forEach((btn) => {
          btn.addEventListener('click', () => {
            statusTabs.querySelectorAll('.segmented-btn').forEach((b) => b.classList.remove('active'));
            btn.classList.add('active');
            const val = btn.getAttribute('data-billing-status');
            this.currentStatusFilter = val === 'all' ? 'ALL' : val;
            this.renderBillingTable();
          });
        });
      }

      const exportBtn = document.getElementById('export-billing-csv-btn');
      if (exportBtn) {
        exportBtn.addEventListener('click', () => this.exportBillingCsv());
      }
    },

    renderBillingHistoryView() {
      this.renderSummaryKpis();
      this.renderBillingTable();
      Utils.refreshIcons();
    },

    renderSummaryKpis() {
      const kpiContainer = document.getElementById('billing-history-kpis');
      if (!kpiContainer) return;

      const allRecords = App.API.getBillingHistory('ALL');
      const sub = App.API.getCurrentSubscription();

      const isStatus = (record, status) => String(record.status || '').trim().toLowerCase() === status.toLowerCase();
      const successfulRecords = allRecords.filter((r) => isStatus(r, 'Successful'));
      const failedRecords = allRecords.filter((r) => isStatus(r, 'Failed'));
      const totalPaidNaira = successfulRecords.reduce((acc, r) => acc + Number(r.amount || 0), 0);

      kpiContainer.innerHTML = `
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Active Plan &amp; Rate</div>
              <div class="kpi-value mt-1" style="font-size:1.35rem;">${Utils.escapeHtml(sub.plan_name)} Plan</div>
            </div>
            <div class="kpi-icon-box kpi-icon-navy"><i data-lucide="award"></i></div>
          </div>
          <div class="kpi-footer">
            <span class="badge badge-info">${sub.price > 0 ? `${Utils.formatCurrency(sub.price, 'NGN', false)}/mo` : '₦0 Free Trial'}</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Successful Billing Amount</div>
              <div class="kpi-value mt-1">${Utils.formatCurrency(totalPaidNaira, 'NGN', false)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-teal"><i data-lucide="check-circle-2"></i></div>
          </div>
          <div class="kpi-footer">
            <span class="text-success font-semibold">${successfulRecords.length} Successful</span>
            <span>Successful billing records</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Total Billing Records</div>
              <div class="kpi-value mt-1">${allRecords.length}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-blue"><i data-lucide="file-spreadsheet"></i></div>
          </div>
          <div class="kpi-footer">
            <span>Organization Invoices</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Failed / Declined Attempts</div>
              <div class="kpi-value mt-1">${failedRecords.length}</div>
            </div>
            <div class="kpi-icon-box ${failedRecords.length > 0 ? 'kpi-icon-danger' : 'kpi-icon-navy'}"><i data-lucide="alert-octagon"></i></div>
          </div>
          <div class="kpi-footer">
            <span>Safely Blocked by Backend</span>
          </div>
        </article>
      `;
    },

    getFilteredBillingRecords() {
      const records = App.API.getBillingHistory(this.currentStatusFilter);
      if (!this.currentSearchQuery) return records;

      return records.filter((r) => {
        const ref = (r.reference || '').toLowerCase();
        const plan = (r.plan_name || '').toLowerCase();
        const method = (r.method || '').toLowerCase();
        const status = (r.status || '').toLowerCase();
        const inv = (r.invoiceNo || '').toLowerCase();
        return (
          ref.includes(this.currentSearchQuery) ||
          plan.includes(this.currentSearchQuery) ||
          method.includes(this.currentSearchQuery) ||
          status.includes(this.currentSearchQuery) ||
          inv.includes(this.currentSearchQuery)
        );
      });
    },

    renderBillingTable() {
      const tbody = document.getElementById('billing-history-tbody');
      const countLabel = document.getElementById('billing-count-label');
      if (!tbody) return;

      const filtered = this.getFilteredBillingRecords();
      if (countLabel) {
        countLabel.textContent = `Showing ${filtered.length} billing transaction${filtered.length === 1 ? '' : 's'}`;
      }

      if (!filtered.length) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="text-center text-secondary py-8">
              No subscription billing transactions match the current filter criteria.
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = filtered
        .map(
          (rec) => `
          <tr>
            <td>
              <span class="ref-code">${Utils.escapeHtml(rec.reference)}</span>
              <div class="table-cell-sub">${Utils.escapeHtml(rec.invoiceNo || '')}</div>
            </td>
            <td>
              <div class="font-semibold text-primary">${Utils.escapeHtml(rec.plan_name)}</div>
              <div class="table-cell-sub">${Utils.escapeHtml(rec.period || '30-Day Monthly Cycle')}</div>
            </td>
            <td class="text-right tabular-nums font-bold">${Utils.formatCurrency(rec.amount, 'NGN', false)}</td>
            <td>${Utils.formatDate(rec.date)}</td>
            <td>
              <div class="text-xs font-medium text-primary">${Utils.escapeHtml(rec.method)}</div>
            </td>
            <td>${Utils.getStatusBadge(rec.status)}</td>
            <td class="text-right">
              <button type="button" class="btn btn-sm btn-secondary" data-open-sub-receipt="${Utils.escapeHtml(rec.id)}">
                <i data-lucide="file-text"></i> ${rec.status === 'Successful' ? 'View / Print Receipt' : 'View Billing Record'}
              </button>
            </td>
          </tr>
        `
        )
        .join('');

      tbody.querySelectorAll('[data-open-sub-receipt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          App.Modals.showSubscriptionReceiptModal(btn.getAttribute('data-open-sub-receipt'));
        });
      });

      Utils.refreshIcons();
    },

    exportBillingCsv() {
      const records = this.getFilteredBillingRecords();
      if (!records.length) {
        Utils.showToast('No billing records available to export.', 'warning');
        return;
      }

      const headers = ['Reference', 'Invoice No', 'Plan', 'Amount (NGN)', 'Date', 'Payment Method', 'Status', 'Billing Period'];
      const rows = records.map((r) => [
        r.reference,
        r.invoiceNo || '',
        r.plan_name,
        r.amount,
        r.date,
        r.method,
        r.status,
        r.period || ''
      ]);

      Utils.exportToCSV(`RamzyBalance_Billing_History_${Utils.getTodayISO()}.csv`, headers, rows);
    }
  };

  App.Pages['billing-history'] = BillingHistoryPage;
})(window.LedgerApp);

/**
 * ==========================================================================
 * Immutable Financial Ledger & Audit Trail Controller (js/pages/transactions.js)
 * Displays chronological double-entry movements (Debit, Credit, Running Balance),
 * supports search, date/customer/type filters, sorting, pagination,
 * and enforces the Immutable Adjustment / Reversal Workflow.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const TransactionsPage = {
    searchQuery: '',
    customerFilter: 'ALL',
    typeFilter: 'ALL',
    startDate: '',
    endDate: '',
    sortOrder: 'desc',
    currentPage: 1,
    pageSize: 8,

    async init() {
      this.bindEvents();
      try { await App.API.loadBusinessDataFromBackend(); }
      catch (error) { Utils.showToast(error.message || 'Ledger entries could not be loaded.', 'danger'); }
      this.renderAll();

      // Check if URL has ?reverse=TXN_ID
      const params = new URLSearchParams(window.location.search);
      const revId = params.get('reverse');
      if (revId) {
        this.openAdjustmentModal(revId);
      }

      window.addEventListener('ledger:tenant-changed', () => {
        this.currentPage = 1;
        this.customerFilter = 'ALL';
        this.renderAll();
      });
    },

    bindEvents() {
      const searchInput = document.getElementById('ledger-search-input');
      if (searchInput) {
        searchInput.addEventListener('input', () => {
          this.searchQuery = searchInput.value.trim().toLowerCase();
          this.currentPage = 1;
          this.renderLedgerTable();
        });
      }

      const custSelect = document.getElementById('ledger-customer-filter');
      if (custSelect) {
        custSelect.addEventListener('change', () => {
          this.customerFilter = custSelect.value;
          this.currentPage = 1;
          this.renderLedgerTable();
        });
      }

      const typeSelect = document.getElementById('ledger-type-filter');
      if (typeSelect) {
        typeSelect.addEventListener('change', () => {
          this.typeFilter = typeSelect.value;
          this.currentPage = 1;
          this.renderLedgerTable();
        });
      }

      const startIn = document.getElementById('ledger-date-start');
      const endIn = document.getElementById('ledger-date-end');
      if (startIn) startIn.addEventListener('change', () => { this.startDate = startIn.value; this.currentPage = 1; this.renderLedgerTable(); });
      if (endIn) endIn.addEventListener('change', () => { this.endDate = endIn.value; this.currentPage = 1; this.renderLedgerTable(); });

      const sortSelect = document.getElementById('ledger-sort-select');
      if (sortSelect) {
        sortSelect.addEventListener('change', () => {
          this.sortOrder = sortSelect.value;
          this.renderLedgerTable();
        });
      }

      const clearBtn = document.getElementById('ledger-clear-filters-btn');
      if (clearBtn) {
        clearBtn.addEventListener('click', () => {
          this.searchQuery = '';
          this.customerFilter = 'ALL';
          this.typeFilter = 'ALL';
          this.startDate = '';
          this.endDate = '';
          this.currentPage = 1;
          if (searchInput) searchInput.value = '';
          if (custSelect) custSelect.value = 'ALL';
          if (typeSelect) typeSelect.value = 'ALL';
          if (startIn) startIn.value = '';
          if (endIn) endIn.value = '';
          this.renderLedgerTable();
        });
      }

      const openAdjBtn = document.getElementById('open-ledger-adjustment-btn');
      if (openAdjBtn) {
        openAdjBtn.addEventListener('click', () => this.openAdjustmentModal());
      }

      const exportBtn = document.getElementById('export-ledger-csv-btn');
      if (exportBtn) {
        exportBtn.addEventListener('click', () => this.exportCSV());
      }

      // Adjustment Modal Controls
      const adjClose = document.getElementById('adj-modal-close');
      const adjCancel = document.getElementById('adj-modal-cancel');
      if (adjClose) adjClose.addEventListener('click', () => this.closeAdjustmentModal());
      if (adjCancel) adjCancel.addEventListener('click', () => this.closeAdjustmentModal());

      const origSelect = document.getElementById('adj-original-txn-select');
      if (origSelect) {
        origSelect.addEventListener('change', () => this.syncAdjustmentTxnPreview());
      }

      const adjForm = document.getElementById('ledger-adjustment-form');
      if (adjForm) {
        adjForm.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handlePostAdjustment();
        });
      }
    },

    renderAll() {
      const org = App.API.getActiveOrg();

      // Populate Customer Filter Dropdown
      const custSelect = document.getElementById('ledger-customer-filter');
      if (custSelect) {
        const currentVal = this.customerFilter;
        custSelect.innerHTML = `
          <option value="ALL">All Customers (${org.customers.length})</option>
          ${org.customers.map(c => `
            <option value="${Utils.escapeHtml(c.id)}" ${c.id === currentVal ? 'selected' : ''}>
              ${Utils.escapeHtml(c.businessName)}
            </option>
          `).join('')}
        `;
      }

      this.renderKPIStrip();
      this.renderLedgerTable();
      Utils.refreshIcons();
    },

    renderKPIStrip() {
      const container = document.getElementById('ledger-kpi-strip');
      if (!container) return;

      const org = App.API.getActiveOrg();
      const txns = org.transactions || [];
      const totalDebits = txns.reduce((s, t) => Utils.safeAdd(s, t.debit || 0), 0);
      const totalCredits = txns.reduce((s, t) => Utils.safeAdd(s, t.credit || 0), 0);
      const netBalance = Utils.safeSubtract(totalDebits, totalCredits);
      const adjCount = txns.filter(t => t.type === 'Adjustment').length;

      container.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Total Posted Ledger Entries</div>
          <div class="kpi-value mt-1">${txns.length}</div>
          <div class="kpi-footer"><span class="badge badge-neutral">100% Immutable Audit Trail</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">Cumulative Debits (Credit Sales)</div>
          <div class="kpi-value mt-1 text-danger">+ ${Utils.formatCurrency(totalDebits, org.currency)}</div>
          <div class="kpi-footer"><span>Total receivables created</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">Cumulative Credits (Payments &amp; Memos)</div>
          <div class="kpi-value mt-1 text-success">- ${Utils.formatCurrency(totalCredits, org.currency)}</div>
          <div class="kpi-footer"><span>${adjCount} compensating adjustments</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">Current Net Ledger Closing Balance</div>
          <div class="kpi-value mt-1 text-primary">${Utils.formatCurrency(netBalance, org.currency)}</div>
          <div class="kpi-footer"><span>Reconciled running balance</span></div>
        </div>
      `;
    },

    getFilteredTransactions() {
      const org = App.API.getActiveOrg();
      let list = [...(org.transactions || [])];

      if (this.customerFilter !== 'ALL') {
        list = list.filter(t => t.customerId === this.customerFilter);
      }

      if (this.typeFilter !== 'ALL') {
        list = list.filter(t => t.type === this.typeFilter);
      }

      if (this.startDate) {
        list = list.filter(t => t.date >= this.startDate);
      }

      if (this.endDate) {
        list = list.filter(t => t.date <= this.endDate);
      }

      if (this.searchQuery) {
        const q = this.searchQuery;
        list = list.filter(t =>
          t.id.toLowerCase().includes(q) ||
          (t.reference && t.reference.toLowerCase().includes(q)) ||
          t.customerName.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
        );
      }

      if (this.sortOrder === 'desc') {
        list.reverse();
      } else if (this.sortOrder === 'amount_desc') {
        list.sort((a, b) => Math.max(b.debit, b.credit) - Math.max(a.debit, a.credit));
      }

      return list;
    },

    renderLedgerTable() {
      const tbody = document.getElementById('ledger-table-tbody');
      const paginationEl = document.getElementById('ledger-pagination');
      if (!tbody) return;

      const org = App.API.getActiveOrg();
      const filtered = this.getFilteredTransactions();
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / this.pageSize));
      if (this.currentPage > totalPages) this.currentPage = totalPages;

      const startIdx = (this.currentPage - 1) * this.pageSize;
      const pageItems = filtered.slice(startIdx, startIdx + this.pageSize);

      if (pageItems.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="9">
              <div class="empty-state">
                <div class="empty-state-icon"><i data-lucide="book-x"></i></div>
                <div class="font-semibold">No Matching Ledger Entries</div>
                <div class="text-xs text-secondary">Adjust your search, customer, date, or transaction type filters.</div>
              </div>
            </td>
          </tr>
        `;
      } else {
        tbody.innerHTML = pageItems.map(txn => `
          <tr>
            <td>
              <span class="ref-code">${Utils.escapeHtml(txn.id)}</span>
              <div class="table-cell-sub">Doc: ${Utils.escapeHtml(txn.reference || '—')}</div>
            </td>
            <td class="whitespace-nowrap">${Utils.formatDate(txn.date)}</td>
            <td>
              <a href="customer-details.html?id=${encodeURIComponent(txn.customerId)}" class="table-cell-primary">
                ${Utils.escapeHtml(txn.customerName)}
              </a>
              <div class="table-cell-sub">${Utils.escapeHtml(txn.customerId)}</div>
            </td>
            <td style="max-width:290px;">
              <div class="font-medium">${Utils.escapeHtml(txn.description)}</div>
              ${txn.originalTxnRef ? `<div class="table-cell-sub text-warning">Reverses/Adjusts: <strong>${Utils.escapeHtml(txn.originalTxnRef)}</strong></div>` : ''}
            </td>
            <td>${Utils.getStatusBadge(txn.type)}</td>
            <td class="text-right debit-cell">${txn.debit > 0 ? `+ ${Utils.formatCurrency(txn.debit, org.currency)}` : '—'}</td>
            <td class="text-right credit-cell">${txn.credit > 0 ? `- ${Utils.formatCurrency(txn.credit, org.currency)}` : '—'}</td>
            <td class="text-right balance-cell">${Utils.formatCurrency(txn.runningBalance, org.currency)}</td>
            <td class="text-right">
              <div class="table-actions">
                <button type="button" class="btn btn-sm btn-secondary" data-inspect-ledger="${Utils.escapeHtml(txn.id)}" title="View Immutable Entry Details">
                  <i data-lucide="eye"></i> View
                </button>
                ${txn.type !== 'Adjustment' ? `<button type="button" class="btn btn-sm btn-outline" data-adjust-ledger="${Utils.escapeHtml(txn.id)}" title="Post Reversal or Adjustment"><i data-lucide="rotate-ccw"></i> Adjust</button>` : ''}
              </div>
            </td>
          </tr>
        `).join('');
      }

      tbody.querySelectorAll('[data-inspect-ledger]').forEach(btn => {
        btn.addEventListener('click', () => {
          const tid = btn.getAttribute('data-inspect-ledger');
          if (App.Modals) {
            App.Modals.showTransactionDetails(tid, (t) => this.openAdjustmentModal(t.id));
          }
        });
      });

      tbody.querySelectorAll('[data-adjust-ledger]').forEach(btn => {
        btn.addEventListener('click', () => {
          const tid = btn.getAttribute('data-adjust-ledger');
          this.openAdjustmentModal(tid);
        });
      });

      // Render Pagination
      if (paginationEl) {
        const from = total === 0 ? 0 : startIdx + 1;
        const to = Math.min(total, startIdx + this.pageSize);
        let pagesHtml = '';
        for (let p = 1; p <= totalPages; p++) {
          pagesHtml += `<button type="button" class="page-btn ${p === this.currentPage ? 'active' : ''}" data-ledger-page="${p}">${p}</button>`;
        }

        paginationEl.innerHTML = `
          <div>Showing <strong>${from}–${to}</strong> of <strong>${total}</strong> immutable ledger entries</div>
          <div class="pagination-controls">
            <button type="button" class="page-btn" id="ledger-prev-btn" ${this.currentPage <= 1 ? 'disabled' : ''}>Prev</button>
            ${pagesHtml}
            <button type="button" class="page-btn" id="ledger-next-btn" ${this.currentPage >= totalPages ? 'disabled' : ''}>Next</button>
          </div>
        `;

        paginationEl.querySelectorAll('[data-ledger-page]').forEach(b => {
          b.addEventListener('click', () => {
            this.currentPage = Number(b.getAttribute('data-ledger-page'));
            this.renderLedgerTable();
          });
        });

        const prev = document.getElementById('ledger-prev-btn');
        const next = document.getElementById('ledger-next-btn');
        if (prev) prev.onclick = () => { if (this.currentPage > 1) { this.currentPage--; this.renderLedgerTable(); } };
        if (next) next.onclick = () => { if (this.currentPage < totalPages) { this.currentPage++; this.renderLedgerTable(); } };
      }

      Utils.refreshIcons();
    },

    openAdjustmentModal(preselectedTxnId = '') {
      const modal = document.getElementById('ledger-adjustment-modal');
      if (!modal) return;

      const org = App.API.getActiveOrg();
      const select = document.getElementById('adj-original-txn-select');
      const txns = [...(org.transactions || [])].filter(t => t.type !== 'Adjustment').reverse();

      if (select) {
        select.innerHTML = txns.map(t => {
          const amt = t.debit > 0 ? t.debit : t.credit;
          return `
            <option value="${Utils.escapeHtml(t.id)}" ${t.id === preselectedTxnId ? 'selected' : ''}>
              ${Utils.escapeHtml(t.id)} (${Utils.escapeHtml(t.date)}) — ${Utils.escapeHtml(t.customerName)} — ${Utils.escapeHtml(t.type)}: ${Utils.formatCurrency(amt, org.currency)}
            </option>
          `;
        }).join('');
      }

      const prefix = document.getElementById('adj-currency-prefix');
      if (prefix) prefix.textContent = Utils.getCurrencySymbol(org.currency);

      document.getElementById('adj-reason').value = '';
      document.getElementById('adj-confirm-checkbox').checked = false;
      this.syncAdjustmentTxnPreview();

      modal.classList.add('open');
      Utils.refreshIcons();
    },

    syncAdjustmentTxnPreview() {
      const org = App.API.getActiveOrg();
      const select = document.getElementById('adj-original-txn-select');
      if (!select) return;
      const txn = (org.transactions || []).find(t => t.id === select.value);
      if (!txn) return;

      const amt = txn.debit > 0 ? txn.debit : txn.credit;
      const amtInput = document.getElementById('adj-amount');
      if (amtInput) amtInput.value = amt;

      const infoBox = document.getElementById('adj-original-summary');
      if (infoBox) {
        infoBox.innerHTML = `
          <div><strong>Original Entry:</strong> ${Utils.escapeHtml(txn.id)} (${Utils.escapeHtml(txn.reference)}) &bull; <strong>Customer:</strong> ${Utils.escapeHtml(txn.customerName)}</div>
          <div class="mt-1"><strong>Original Description:</strong> ${Utils.escapeHtml(txn.description)}</div>
        `;
      }
    },

    closeAdjustmentModal() {
      const modal = document.getElementById('ledger-adjustment-modal');
      if (modal) modal.classList.remove('open');
    },

    async handlePostAdjustment() {
      const origId = document.getElementById('adj-original-txn-select').value;
      const direction = document.getElementById('adj-direction-select').value;
      const amount = Number(document.getElementById('adj-amount').value);
      const reason = document.getElementById('adj-reason').value.trim();
      const confirmed = document.getElementById('adj-confirm-checkbox').checked;

      if (!origId) {
        Utils.showToast('Please select the original transaction reference.', 'warning');
        return;
      }
      if (!amount || amount <= 0) {
        Utils.showToast('Adjustment amount must be greater than zero.', 'warning');
        return;
      }
      if (reason.length < 6) {
        Utils.showToast('Please provide a clear audit reason (minimum 6 characters) for this adjustment.', 'warning');
        document.getElementById('adj-reason').focus();
        return;
      }
      if (!confirmed) {
        Utils.showToast('Please check the confirmation box acknowledging that this compensating entry is permanent.', 'warning');
        return;
      }

      try {
        const adjTxn = await App.API.recordLedgerAdjustment({
          originalTxnId: origId,
          direction,
          amount,
          reason
        });

        this.closeAdjustmentModal();
        this.renderAll();
        Utils.showToast(
          `Compensating adjustment ${adjTxn.reference} posted referencing ${origId}.`,
          'success',
          'Ledger Adjustment Posted'
        );
      } catch (err) {
        Utils.showToast(err.message, 'danger');
      }
    },

    exportCSV() {
      const org = App.API.getActiveOrg();
      const list = this.getFilteredTransactions();
      const headers = ['Transaction ID', 'Document Ref', 'Date', 'Customer ID', 'Customer Name', 'Type', 'Description', 'Debit', 'Credit', 'Running Balance'];
      const rows = list.map(t => [
        t.id,
        t.reference,
        t.date,
        t.customerId,
        t.customerName,
        t.type,
        t.description,
        t.debit,
        t.credit,
        t.runningBalance
      ]);
      Utils.exportToCSV(`${org.shortCode}_Immutable_Ledger.csv`, headers, rows);
    }
  };

  App.Pages.transactions = TransactionsPage;
})(window.LedgerApp);


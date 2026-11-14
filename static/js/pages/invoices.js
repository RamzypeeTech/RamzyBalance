/**
 * ==========================================================================
 * Invoice Management Controller (js/pages/invoices.js)
 * Handles invoice listing, status filtering (Paid, Partially Paid, Unpaid,
 * Overdue), search, Create Invoice modal, Print Invoice, and CSV download.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const InvoicesPage = {
    searchQuery: '',
    statusFilter: 'ALL',
    modalItems: [],

    async init() {
      const params = new URLSearchParams(window.location.search);
      if (params.get('search')) {
        this.searchQuery = params.get('search').toLowerCase();
        const sIn = document.getElementById('invoice-search-input');
        if (sIn) sIn.value = params.get('search');
      }

      this.bindEvents();
      try {
        await App.API.loadBusinessDataFromBackend();
        this.renderAll();
      } catch (err) {
        Utils.showToast(err.message || 'Invoices could not be loaded from the database.', 'danger', 'Invoice Load Failed');
      }

      window.addEventListener('ledger:tenant-changed', () => {
        App.API.loadBusinessDataFromBackend().then(() => this.renderAll()).catch(err => Utils.showToast(err.message, 'danger', 'Invoice Load Failed'));
      });
    },

    bindEvents() {
      const searchIn = document.getElementById('invoice-search-input');
      if (searchIn) {
        searchIn.addEventListener('input', () => {
          this.searchQuery = searchIn.value.trim().toLowerCase();
          this.renderInvoicesTable();
        });
      }

      document.querySelectorAll('[data-inv-status-tab]').forEach(tab => {
        tab.addEventListener('click', () => {
          document.querySelectorAll('[data-inv-status-tab]').forEach(t => t.classList.remove('active'));
          tab.classList.add('active');
          this.statusFilter = tab.getAttribute('data-inv-status-tab');
          this.renderInvoicesTable();
        });
      });

      const createBtn = document.getElementById('open-create-invoice-btn');
      if (createBtn) {
        createBtn.addEventListener('click', () => this.openCreateInvoiceModal());
      }

      const exportAllBtn = document.getElementById('export-all-invoices-btn');
      if (exportAllBtn) {
        exportAllBtn.addEventListener('click', () => this.exportAllInvoicesCSV());
      }

      const modalClose = document.getElementById('create-inv-modal-close');
      const modalCancel = document.getElementById('create-inv-modal-cancel');
      if (modalClose) modalClose.addEventListener('click', () => this.closeCreateInvoiceModal());
      if (modalCancel) modalCancel.addEventListener('click', () => this.closeCreateInvoiceModal());

      const addLineBtn = document.getElementById('inv-modal-add-line');
      if (addLineBtn) {
        addLineBtn.addEventListener('click', () => {
          this.modalItems.push({ id: Date.now() + Math.random(), description: '', qty: 1, unitPrice: 0 });
          this.renderModalLines();
        });
      }

      const form = document.getElementById('create-invoice-form');
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleCreateInvoice();
        });
      }
    },

    renderAll() {
      this.renderKPICards();
      this.renderInvoicesTable();
      Utils.refreshIcons();
    },

    renderKPICards() {
      const container = document.getElementById('invoices-kpi-strip');
      if (!container) return;

      const org = App.API.getActiveOrg();
      const invoices = org.invoices || [];

      const totalBilled = invoices.reduce((s, i) => Utils.safeAdd(s, i.totalAmount), 0);
      const totalPaid = invoices.reduce((s, i) => Utils.safeAdd(s, i.amountPaid), 0);
      const totalUnpaid = invoices.reduce((s, i) => Utils.safeAdd(s, i.remainingBalance), 0);
      const overdueInvs = invoices.filter(i => i.status === 'Overdue');
      const overdueSum = overdueInvs.reduce((s, i) => Utils.safeAdd(s, i.remainingBalance), 0);

      // Update Tab Badges
      const setCount = (id, count) => { const el = document.getElementById(id); if (el) el.textContent = count; };
      setCount('inv-count-all', invoices.length);
      setCount('inv-count-paid', invoices.filter(i => i.status === 'Paid').length);
      setCount('inv-count-partial', invoices.filter(i => i.status === 'Partially Paid').length);
      setCount('inv-count-unpaid', invoices.filter(i => i.status === 'Unpaid').length);
      setCount('inv-count-overdue', overdueInvs.length);

      container.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Total Invoiced Value</div>
          <div class="kpi-value mt-1">${Utils.formatCurrency(totalBilled, org.currency)}</div>
          <div class="kpi-footer"><span>${invoices.length} total wholesale invoices</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">Collected Against Invoices</div>
          <div class="kpi-value mt-1 text-success">${Utils.formatCurrency(totalPaid, org.currency)}</div>
          <div class="kpi-footer"><span>${Utils.calcPercentage(totalPaid, totalBilled)}% settled</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">Open Invoice Receivables</div>
          <div class="kpi-value mt-1 text-blue">${Utils.formatCurrency(totalUnpaid, org.currency)}</div>
          <div class="kpi-footer"><span>Unpaid &amp; Partially Paid balances</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">Overdue Invoice Balance</div>
          <div class="kpi-value mt-1 text-danger">${Utils.formatCurrency(overdueSum, org.currency)}</div>
          <div class="kpi-footer"><span>${overdueInvs.length} overdue invoices</span></div>
        </div>
      `;
    },

    getFilteredInvoices() {
      const org = App.API.getActiveOrg();
      let list = [...(org.invoices || [])];

      if (this.statusFilter !== 'ALL') {
        list = list.filter(i => i.status === this.statusFilter);
      }

      if (this.searchQuery) {
        const q = this.searchQuery;
        list = list.filter(i =>
          i.id.toLowerCase().includes(q) ||
          i.customerName.toLowerCase().includes(q) ||
          (i.saleRef && i.saleRef.toLowerCase().includes(q))
        );
      }

      return list;
    },

    renderInvoicesTable() {
      const tbody = document.getElementById('invoices-table-tbody');
      if (!tbody) return;

      const org = App.API.getActiveOrg();
      const list = this.getFilteredInvoices();

      if (list.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="9">
              <div class="empty-state">
                <div class="empty-state-icon"><i data-lucide="file-x"></i></div>
                <div class="font-semibold">No Invoices Match Current Filter</div>
                <div class="text-xs text-secondary">Try selecting a different status tab or clearing your search query.</div>
              </div>
            </td>
          </tr>
        `;
        Utils.refreshIcons();
        return;
      }

      tbody.innerHTML = list.map(inv => `
        <tr>
          <td>
            <span class="ref-code">${Utils.escapeHtml(inv.id)}</span>
            <div class="table-cell-sub">Sale: ${Utils.escapeHtml(inv.saleRef || '—')}</div>
          </td>
          <td>
            <a href="customer-details.html?id=${encodeURIComponent(inv.customerId)}" class="table-cell-primary">
              ${Utils.escapeHtml(inv.customerName)}
            </a>
            <div class="table-cell-sub">${(inv.items || []).length} line item(s)</div>
          </td>
          <td>${Utils.formatDate(inv.issueDate)}</td>
          <td class="${inv.status === 'Overdue' ? 'text-danger font-bold' : ''}">${Utils.formatDate(inv.dueDate)}</td>
          <td class="text-right tabular-nums font-semibold">${Utils.formatCurrency(inv.totalAmount, org.currency)}</td>
          <td class="text-right tabular-nums text-success">${Utils.formatCurrency(inv.amountPaid, org.currency)}</td>
          <td class="text-right tabular-nums font-bold ${inv.remainingBalance > 0 ? 'text-danger' : 'text-secondary'}">
            ${Utils.formatCurrency(inv.remainingBalance, org.currency)}
          </td>
          <td>${Utils.getStatusBadge(inv.status)}</td>
          <td class="text-right">
            <div class="table-actions">
              <button type="button" class="btn btn-sm btn-secondary" data-view-inv="${Utils.escapeHtml(inv.id)}" title="View & Print Invoice">
                <i data-lucide="eye"></i> View / Print
              </button>
              <button type="button" class="btn btn-sm btn-outline" data-dl-inv="${Utils.escapeHtml(inv.id)}" title="Download Invoice CSV">
                <i data-lucide="download"></i>
              </button>
              ${inv.remainingBalance > 0 ? `
                <a href="payments.html?customer=${encodeURIComponent(inv.customerId)}&invoice=${encodeURIComponent(inv.id)}" class="btn btn-sm btn-teal" title="Record Payment">
                  Pay
                </a>
              ` : ''}
            </div>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-view-inv]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-view-inv');
          if (App.Modals) App.Modals.showInvoiceDetails(id);
        });
      });

      tbody.querySelectorAll('[data-dl-inv]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-dl-inv');
          const inv = (org.invoices || []).find(i => i.id === id);
          if (!inv) return;
          const headers = ['Invoice Number', 'Customer', 'Issue Date', 'Due Date', 'Status', 'Item Description', 'Quantity', 'Unit Price', 'Line Total'];
          const rows = (inv.items || []).map(item => [
            inv.id,
            inv.customerName,
            inv.issueDate,
            inv.dueDate,
            inv.status,
            item.description,
            item.qty,
            item.unitPrice,
            Utils.safeMultiply(item.qty, item.unitPrice)
          ]);
          Utils.exportToCSV(`${inv.id}.csv`, headers, rows);
        });
      });

      Utils.refreshIcons();
    },

    openCreateInvoiceModal() {
      const modal = document.getElementById('create-invoice-modal');
      if (!modal) return;

      const org = App.API.getActiveOrg();
      const customers = App.API.getCustomers().filter(c => c.status !== 'Suspended');
      const custSelect = document.getElementById('inv-modal-customer');

      if (custSelect) {
        custSelect.innerHTML = customers.map(c => `
          <option value="${Utils.escapeHtml(c.id)}">
            ${Utils.escapeHtml(c.businessName)} — Avail Credit: ${Utils.formatCurrency(c.availableCredit, org.currency)}
          </option>
        `).join('');
      }

      document.getElementById('inv-modal-number').value = Utils.generateRef(org.settings.invoicePrefix || 'INV');
      document.getElementById('inv-modal-issue-date').value = Utils.getTodayISO();
      document.getElementById('inv-modal-due-date').value = Utils.addDaysISO(Utils.getTodayISO(), org.settings.defaultCreditTerms || 14);
      document.getElementById('inv-modal-notes').value = '';

      const firstItem = (org.catalog && org.catalog[0]) || { name: 'Wholesale Merchandise Batch', unitPrice: 45000 };
      this.modalItems = [{ id: Date.now(), description: firstItem.name, qty: 2, unitPrice: firstItem.unitPrice }];
      this.renderModalLines();

      modal.classList.add('open');
      Utils.refreshIcons();
    },

    renderModalLines() {
      const container = document.getElementById('inv-modal-lines-container');
      const totalEl = document.getElementById('inv-modal-total-display');
      if (!container) return;

      const org = App.API.getActiveOrg();
      container.innerHTML = this.modalItems.map(item => {
        const sub = Utils.safeMultiply(item.qty, item.unitPrice);
        return `
          <div class="line-item-row" data-modal-line="${item.id}">
            <div>
              <input type="text" class="form-control m-desc" placeholder="Item description" value="${Utils.escapeHtml(item.description)}" required />
            </div>
            <div>
              <input type="number" class="form-control m-qty tabular-nums" min="1" value="${item.qty}" required />
            </div>
            <div>
              <input type="number" class="form-control m-price tabular-nums" min="0" step="0.01" value="${item.unitPrice}" required />
            </div>
            <div class="line-item-subtotal m-sub">${Utils.formatCurrency(sub, org.currency)}</div>
            <div class="text-right">
              <button type="button" class="btn btn-icon btn-ghost text-danger m-del" ${this.modalItems.length <= 1 ? 'disabled' : ''}>
                <i data-lucide="trash-2" style="width:14px;height:14px;"></i>
              </button>
            </div>
          </div>
        `;
      }).join('');

      const updateGrand = () => {
        const tot = this.modalItems.reduce((s, i) => Utils.safeAdd(s, Utils.safeMultiply(i.qty, i.unitPrice)), 0);
        if (totalEl) totalEl.textContent = Utils.formatCurrency(tot, org.currency);
      };
      updateGrand();

      container.querySelectorAll('[data-modal-line]').forEach(row => {
        const id = Number(row.getAttribute('data-modal-line'));
        const item = this.modalItems.find(x => x.id === id);
        if (!item) return;

        const dIn = row.querySelector('.m-desc');
        const qIn = row.querySelector('.m-qty');
        const pIn = row.querySelector('.m-price');
        const sEl = row.querySelector('.m-sub');
        const del = row.querySelector('.m-del');

        const onChg = () => {
          item.description = dIn.value;
          item.qty = Math.max(1, Number(qIn.value) || 1);
          item.unitPrice = Math.max(0, Number(pIn.value) || 0);
          sEl.textContent = Utils.formatCurrency(Utils.safeMultiply(item.qty, item.unitPrice), org.currency);
          updateGrand();
        };

        dIn.addEventListener('input', onChg);
        qIn.addEventListener('input', onChg);
        pIn.addEventListener('input', onChg);
        if (del) {
          del.addEventListener('click', () => {
            if (this.modalItems.length <= 1) return;
            this.modalItems = this.modalItems.filter(x => x.id !== id);
            this.renderModalLines();
          });
        }
      });

      Utils.refreshIcons();
    },

    closeCreateInvoiceModal() {
      const modal = document.getElementById('create-invoice-modal');
      if (modal) modal.classList.remove('open');
    },

    async handleCreateInvoice() {
      const customerId = document.getElementById('inv-modal-customer').value;
      const invoiceId = document.getElementById('inv-modal-number').value.trim();
      const saleDate = document.getElementById('inv-modal-issue-date').value;
      const dueDate = document.getElementById('inv-modal-due-date').value;
      const notes = document.getElementById('inv-modal-notes').value.trim();

      try {
        const res = await App.API.recordCreditSale({
          customerId,
          invoiceId,
          saleDate,
          dueDate,
          items: this.modalItems,
          notes
        });

        this.closeCreateInvoiceModal();
        this.renderAll();
        Utils.showToast(`Invoice ${res.invoice.id} created and posted to ledger.`, 'success', 'Invoice Generated');
        if (App.Modals) App.Modals.showInvoiceDetails(res.invoice);
      } catch (err) {
        Utils.showToast(err.message, 'danger', 'Credit Control Alert');
      }
    },

    exportAllInvoicesCSV() {
      const org = App.API.getActiveOrg();
      const list = this.getFilteredInvoices();
      const headers = ['Invoice Number', 'Sale Ref', 'Customer Name', 'Issue Date', 'Due Date', 'Total Amount', 'Amount Paid', 'Remaining Balance', 'Status'];
      const rows = list.map(i => [
        i.id,
        i.saleRef || '',
        i.customerName,
        i.issueDate,
        i.dueDate,
        i.totalAmount,
        i.amountPaid,
        i.remainingBalance,
        i.status
      ]);
      Utils.exportToCSV(`${org.shortCode}_Invoices_Register.csv`, headers, rows);
    }
  };

  App.Pages.invoices = InvoicesPage;
})(window.LedgerApp);


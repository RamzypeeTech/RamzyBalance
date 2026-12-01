/**
 * ==========================================================================
 * Customer Management Controller (js/pages/customers.js)
 * Handles customer directory, search, status filtering, sorting, pagination,
 * Add/Edit customer modal with validation, and suspension controls.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const CustomersPage = {
    searchQuery: '',
    statusFilter: 'ALL',
    sortBy: 'balance_desc',
    currentPage: 1,
    pageSize: 6,

    async init() {
      this.bindEvents();
      try { await App.API.loadBusinessDataFromBackend(); }
      catch (error) { Utils.showToast(error.message || 'Customer records could not be loaded.', 'danger'); }
      this.renderAll();

      // Auto-open Add Customer modal if ?action=new is in URL
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'new') {
        this.openCustomerModal();
      }

      window.addEventListener('ledger:tenant-changed', () => {
        this.currentPage = 1;
        this.renderAll();
      });
      window.addEventListener('ledger:org-changed', () => {
        this.currentPage = 1;
        this.renderAll();
      });
    },

    bindEvents() {
      const searchInput = document.getElementById('customer-search-input');
      if (searchInput) {
        searchInput.addEventListener('input', () => {
          this.searchQuery = searchInput.value.trim().toLowerCase();
          this.currentPage = 1;
          this.renderTable();
        });
      }

      const statusSelect = document.getElementById('customer-status-filter');
      if (statusSelect) {
        statusSelect.addEventListener('change', () => {
          this.statusFilter = statusSelect.value;
          this.currentPage = 1;
          this.renderTable();
        });
      }

      const sortSelect = document.getElementById('customer-sort-select');
      if (sortSelect) {
        sortSelect.addEventListener('change', () => {
          this.sortBy = sortSelect.value;
          this.renderTable();
        });
      }

      const addBtn = document.getElementById('open-add-customer-btn');
      if (addBtn) {
        addBtn.addEventListener('click', () => this.openCustomerModal());
      }

      const exportBtn = document.getElementById('export-customers-csv-btn');
      if (exportBtn) {
        exportBtn.addEventListener('click', () => this.exportCSV());
      }

      const modalClose = document.getElementById('customer-modal-close');
      const modalCancel = document.getElementById('customer-modal-cancel');
      if (modalClose) modalClose.addEventListener('click', () => this.closeCustomerModal());
      if (modalCancel) modalCancel.addEventListener('click', () => this.closeCustomerModal());

      const form = document.getElementById('customer-form');
      if (form) {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          this.handleSaveCustomer();
        });
      }
    },

    renderAll() {
      this.renderSubscriptionCapacityBar();
      this.renderSummaryCards();
      this.renderTable();
      Utils.refreshIcons();
    },

    renderSubscriptionCapacityBar() {
      const bar = document.getElementById('customer-subscription-limit-bar');
      const addBtn = document.getElementById('open-add-customer-btn');
      const upgradeHeaderBtn = document.getElementById('customer-upgrade-plan-header-btn');
      if (!App.API.canAddCustomer || !App.API.getSubscriptionUsage) return;

      const check = App.API.canAddCustomer();
      const u = App.API.getSubscriptionUsage();
      const isWarning = u.warningLevel !== 'normal';

      if (addBtn) {
        if (!check.allowed) {
          addBtn.classList.remove('btn-primary');
          addBtn.classList.add('btn-secondary');
          addBtn.setAttribute('aria-disabled', 'true');
          addBtn.style.opacity = '0.82';
          addBtn.innerHTML = `<i data-lucide="lock"></i> Add New Customer (Limit Reached: ${u.used}/${u.limit})`;
        } else {
          addBtn.classList.remove('btn-secondary');
          addBtn.classList.add('btn-primary');
          addBtn.removeAttribute('aria-disabled');
          addBtn.style.opacity = '1';
          addBtn.innerHTML = `<i data-lucide="user-plus"></i> Add New Customer`;
        }
      }

      if (upgradeHeaderBtn) {
        upgradeHeaderBtn.style.display = (!check.allowed || isWarning) ? 'inline-flex' : 'none';
      }

      if (!bar) return;

      const fillClass = u.warningLevel === 'limit_100'
        ? 'limit-100'
        : u.warningLevel === 'warning_90'
          ? 'warning-90'
          : u.warningLevel === 'warning_80'
            ? 'warning-80'
            : '';

      bar.innerHTML = `
        <div class="card mb-4" style="border-left: 4px solid ${!check.allowed ? 'var(--color-danger)' : isWarning ? 'var(--color-warning)' : 'var(--color-accent)'};">
          <div class="card-body" style="padding: 14px 20px;">
            <div class="flex items-center justify-between flex-wrap gap-3">
              <div style="flex: 1; min-width: 240px;">
                <div class="flex items-center gap-2 flex-wrap mb-1">
                  <span class="text-xs font-bold uppercase tracking-wider text-secondary">${Utils.escapeHtml(u.plan_name)} Plan Customer Allowance</span>
                  <span class="badge ${!check.allowed ? 'badge-danger' : isWarning ? 'badge-warning' : 'badge-success'}">
                    Customers: ${u.used} / ${u.limit} (${u.percent}%)
                  </span>
                </div>
                <div class="usage-progress-track" style="height:8px; max-width:460px;">
                  <div class="usage-progress-fill ${fillClass}" style="width:${Math.min(100, u.percent)}%;"></div>
                </div>
                ${
                  !check.allowed
                    ? `<div class="text-xs text-danger font-semibold mt-2">${Utils.escapeHtml(check.reason || u.warningMessage)}</div>`
                    : isWarning
                      ? `<div class="text-xs text-warning font-semibold mt-2">${Utils.escapeHtml(u.warningMessage)}</div>`
                      : ''
                }
              </div>
              <div class="flex items-center gap-2">
                <a href="subscription.html" class="btn btn-xs btn-secondary">
                  <i data-lucide="sliders"></i> Subscription Usage
                </a>
                ${
                  u.plan_id !== 'pro' || !check.allowed
                    ? `<a href="pricing.html" class="btn btn-xs btn-primary">
                        <i data-lucide="zap"></i> Upgrade Plan
                      </a>`
                    : ''
                }
              </div>
            </div>
          </div>
        </div>
      `;
    },

    showCustomerLimitReachedModal(check) {
      const u = App.API.getSubscriptionUsage ? App.API.getSubscriptionUsage() : { used: check.used, limit: check.limit, percent: 100, plan_name: check.planName };
      const root = App.Modals.ensureModalRoot();
      root.innerHTML = `
        <div class="modal-dialog" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3 class="modal-title">
              <i data-lucide="ban" style="color:var(--color-danger);"></i>
              Subscription Customer Limit Reached
            </h3>
            <button type="button" class="modal-close-btn" id="cust-limit-modal-close">&times;</button>
          </div>
          <div class="modal-body">
            <div class="alert-banner alert-danger mb-4">
              <i data-lucide="ban"></i>
              <div class="alert-content">
                <div class="alert-title">Customer Creation Restricted</div>
                <div class="alert-desc">${Utils.escapeHtml(check.reason || u.warningMessage)}</div>
              </div>
            </div>

            <div style="background:var(--color-surface-muted); padding:16px; border-radius:var(--radius-md); border:1px solid var(--color-border);">
              <div class="flex items-center justify-between mb-2">
                <span class="text-xs font-bold uppercase text-secondary">Current Plan Usage (${Utils.escapeHtml(u.plan_name)} Plan)</span>
                <span class="font-mono font-bold text-sm text-danger">${u.used} / ${u.limit} Customers (${u.percent}%)</span>
              </div>
              <div class="usage-progress-track">
                <div class="usage-progress-fill limit-100" style="width:100%;"></div>
              </div>
              <div class="text-xs text-secondary mt-2">
                Existing customer records and historical ledger transactions remain completely safe. To add new wholesale customers, please upgrade your subscription plan or remove an inactive customer profile.
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="cust-limit-modal-cancel">Close</button>
            <a href="pricing.html" class="btn btn-primary">
              <i data-lucide="zap"></i> Upgrade Plan Now
            </a>
          </div>
        </div>
      `;
      root.classList.add('open');
      Utils.refreshIcons();
      root.querySelector('#cust-limit-modal-close').onclick = () => App.Modals.close();
      root.querySelector('#cust-limit-modal-cancel').onclick = () => App.Modals.close();
    },

    renderSummaryCards() {
      const container = document.getElementById('customers-kpi-strip');
      if (!container) return;

      const org = App.API.getActiveOrg();
      const customers = App.API.getCustomers();
      const totalLimit = customers.reduce((s, c) => Utils.safeAdd(s, c.creditLimit), 0);
      const totalDebt = customers.reduce((s, c) => Utils.safeAdd(s, c.outstandingBalance), 0);
      const totalAvail = customers.reduce((s, c) => Utils.safeAdd(s, c.availableCredit), 0);
      const atRiskCount = customers.filter(c => ['Approaching Limit', 'Credit Exceeded', 'Overdue', 'Suspended'].includes(c.status)).length;

      container.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Total Wholesale Accounts</div>
              <div class="kpi-value mt-1">${customers.length}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-navy"><i data-lucide="users"></i></div>
          </div>
          <div class="kpi-footer"><span>${atRiskCount} accounts requiring attention</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Aggregate Credit Limits</div>
              <div class="kpi-value mt-1">${Utils.formatCurrency(totalLimit, org.currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-blue"><i data-lucide="shield-check"></i></div>
          </div>
          <div class="kpi-footer"><span>Total credit line capacity</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Total Outstanding Balance</div>
              <div class="kpi-value mt-1 text-danger">${Utils.formatCurrency(totalDebt, org.currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-danger"><i data-lucide="landmark"></i></div>
          </div>
          <div class="kpi-footer"><span>${Utils.calcPercentage(totalDebt, totalLimit)}% aggregate utilization</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Available Credit Headroom</div>
              <div class="kpi-value mt-1 text-teal">${Utils.formatCurrency(totalAvail, org.currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-teal"><i data-lucide="gauge"></i></div>
          </div>
          <div class="kpi-footer"><span>Remaining credit capacity</span></div>
        </div>
      `;
    },

    getFilteredCustomers() {
      let list = App.API.getCustomers();

      if (this.statusFilter !== 'ALL') {
        list = list.filter(c => c.status === this.statusFilter);
      }

      if (this.searchQuery) {
        const q = this.searchQuery;
        list = list.filter(c =>
          c.fullName.toLowerCase().includes(q) ||
          c.businessName.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q)
        );
      }

      list.sort((a, b) => {
        switch (this.sortBy) {
          case 'name_asc': return a.businessName.localeCompare(b.businessName);
          case 'name_desc': return b.businessName.localeCompare(a.businessName);
          case 'balance_desc': return b.outstandingBalance - a.outstandingBalance;
          case 'balance_asc': return a.outstandingBalance - b.outstandingBalance;
          case 'limit_desc': return b.creditLimit - a.creditLimit;
          case 'used_desc': return b.totalPurchases - a.totalPurchases;
          default: return 0;
        }
      });

      return list;
    },

    renderTable() {
      const tbody = document.getElementById('customers-table-tbody');
      const paginationEl = document.getElementById('customers-pagination');
      if (!tbody) return;

      const org = App.API.getActiveOrg();
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      const hasBasicEntitlements = ['basic', 'pro'].includes(subscription.plan_id) && subscription.status === 'active';
      const filtered = this.getFilteredCustomers();
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / this.pageSize));
      if (this.currentPage > totalPages) this.currentPage = totalPages;

      const startIdx = (this.currentPage - 1) * this.pageSize;
      const pageItems = filtered.slice(startIdx, startIdx + this.pageSize);

      if (pageItems.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8">
              <div class="empty-state">
                <div class="empty-state-icon"><i data-lucide="user-x"></i></div>
                <div class="font-semibold">No Matching Customer Records</div>
                <div class="text-xs text-secondary">Try clearing your search or status filter, or add a new wholesale customer.</div>
              </div>
            </td>
          </tr>
        `;
      } else {
        tbody.innerHTML = pageItems.map(c => {
          const meterClass = c.utilization >= 100 || c.status === 'Suspended'
            ? 'status-danger'
            : c.utilization >= 80
              ? 'status-warning'
              : 'status-safe';

          return `
            <tr>
              <td>
                <a href="customer-details.html?id=${encodeURIComponent(c.id)}" class="table-cell-primary">
                  ${Utils.escapeHtml(c.fullName)}
                </a>
                <div class="table-cell-sub"><span class="ref-code">${Utils.escapeHtml(c.id)}</span> &bull; Net ${c.creditTerms}d</div>
              </td>
              <td>
                <a href="customer-details.html?id=${encodeURIComponent(c.id)}" class="font-semibold text-main">
                  ${Utils.escapeHtml(c.businessName)}
                </a>
                <div class="table-cell-sub truncate" style="max-width:210px;">${Utils.escapeHtml(c.address)}</div>
              </td>
              <td>
                <div class="font-medium">${Utils.escapeHtml(c.phone)}</div>
                <div class="table-cell-sub">${Utils.escapeHtml(c.email)}</div>
              </td>
              <td class="text-right tabular-nums">
                <div class="font-semibold">${Utils.formatCurrency(c.totalPurchases, org.currency)}</div>
                <div class="table-cell-sub">Paid: ${Utils.formatCompactCurrency(c.totalPayments, org.currency)}</div>
              </td>
              <td class="text-right tabular-nums">
                <div class="font-semibold">${Utils.formatCurrency(c.creditLimit, org.currency)}</div>
                <div class="table-cell-sub text-teal">Avail: ${Utils.formatCompactCurrency(c.availableCredit, org.currency)}</div>
              </td>
              <td class="text-right tabular-nums" style="min-width:165px;">
                <div class="font-bold ${c.outstandingBalance > c.creditLimit ? 'text-danger' : 'text-main'}">
                  ${Utils.formatCurrency(c.outstandingBalance, org.currency)}
                </div>
                <div class="credit-meter mt-1">
                  <div class="credit-meter-track">
                    <div class="credit-meter-fill ${meterClass}" style="width:${Math.min(100, c.utilization)}%;"></div>
                  </div>
                </div>
              </td>
              <td>${Utils.getStatusBadge(c.status)}</td>
              <td class="text-right">
                <div class="table-actions">
                  <a href="customer-details.html?id=${encodeURIComponent(c.id)}" class="btn btn-sm btn-secondary" title="View Customer 360° Details">
                    <i data-lucide="eye"></i> Details
                  </a>
                  <button type="button" class="btn btn-sm btn-outline" data-edit-customer="${Utils.escapeHtml(c.id)}" title="Edit Customer Profile">
                    <i data-lucide="edit-3"></i>
                  </button>
                  <a href="payments.html?customer=${encodeURIComponent(c.id)}" class="btn btn-sm btn-teal" title="Record Payment">
                    <i data-lucide="wallet"></i>
                  </a>
                  ${hasBasicEntitlements ? `<button type="button" class="btn btn-sm btn-outline" data-whatsapp-statement="${Utils.escapeHtml(c.id)}" title="Send statement on WhatsApp"><i data-lucide="file-text"></i><span class="sr-only">Statement</span></button>
                  ${c.outstandingBalance > 0 && c.status === 'Overdue' ? `<button type="button" class="btn btn-sm btn-outline" data-whatsapp-reminder="${Utils.escapeHtml(c.id)}" title="Remind on WhatsApp"><i data-lucide="message-circle"></i><span class="sr-only">Remind</span></button>` : ''}` : ''}
                </div>
              </td>
            </tr>
          `;
        }).join('');
      }

      // Bind Edit Customer buttons
      tbody.querySelectorAll('[data-edit-customer]').forEach(btn => {
        btn.addEventListener('click', () => {
          const cid = btn.getAttribute('data-edit-customer');
          const cust = App.API.getCustomerById(cid);
          if (cust) this.openCustomerModal(cust);
        });
      });
      tbody.querySelectorAll('[data-whatsapp-statement]').forEach(btn => {
        btn.addEventListener('click', () => this.openWhatsAppMessage(btn.getAttribute('data-whatsapp-statement'), 'statement'));
      });
      tbody.querySelectorAll('[data-whatsapp-reminder]').forEach(btn => {
        btn.addEventListener('click', () => this.openWhatsAppMessage(btn.getAttribute('data-whatsapp-reminder'), 'reminder'));
      });

      // Render Pagination
      if (paginationEl) {
        const from = total === 0 ? 0 : startIdx + 1;
        const to = Math.min(total, startIdx + this.pageSize);
        let pagesHtml = '';
        for (let p = 1; p <= totalPages; p++) {
          pagesHtml += `<button type="button" class="page-btn ${p === this.currentPage ? 'active' : ''}" data-page-num="${p}">${p}</button>`;
        }

        paginationEl.innerHTML = `
          <div>Showing <strong>${from}–${to}</strong> of <strong>${total}</strong> wholesale customers</div>
          <div class="pagination-controls">
            <button type="button" class="page-btn" id="cust-prev-page" ${this.currentPage <= 1 ? 'disabled' : ''}>Prev</button>
            ${pagesHtml}
            <button type="button" class="page-btn" id="cust-next-page" ${this.currentPage >= totalPages ? 'disabled' : ''}>Next</button>
          </div>
        `;

        paginationEl.querySelectorAll('[data-page-num]').forEach(btn => {
          btn.addEventListener('click', () => {
            this.currentPage = Number(btn.getAttribute('data-page-num'));
            this.renderTable();
          });
        });

        const prevBtn = document.getElementById('cust-prev-page');
        const nextBtn = document.getElementById('cust-next-page');
        if (prevBtn) prevBtn.onclick = () => { if (this.currentPage > 1) { this.currentPage--; this.renderTable(); } };
        if (nextBtn) nextBtn.onclick = () => { if (this.currentPage < totalPages) { this.currentPage++; this.renderTable(); } };
      }

      Utils.refreshIcons();
    },

    openWhatsAppMessage(customerId, messageType) {
      const org = App.API.getActiveOrg();
      const customer = App.API.getCustomerById(customerId);
      if (!customer) return;
      const digits = String(customer.phone || '').replace(/\D/g, '');
      if (!digits) {
        Utils.showToast('Add a customer phone number before opening WhatsApp.', 'warning');
        return;
      }
      let phone = digits;
      if (!String(customer.phone || '').trim().startsWith('+')) {
        const countryCode = { Nigeria: '234', Ghana: '233', Kenya: '254', 'South Africa': '27', 'United Kingdom': '44', 'United States': '1' }[org.country] || '234';
        if (phone.startsWith('0')) phone = `${countryCode}${phone.slice(1)}`;
        else if (!phone.startsWith(countryCode) && phone.length <= 10) phone = `${countryCode}${phone}`;
      }

      const currency = org.currency || 'NGN';
      const money = amount => Utils.formatCurrency(Number(amount || 0), currency);
      let message;
      if (messageType === 'statement') {
        const allEntries = (org.transactions || []).filter(row => String(row.customerId) === String(customer.id));
        const entries = allEntries.slice(0, 20).reverse();
        const recordedNet = allEntries.reduce((sum, row) => sum + Number(row.debit || 0) - Number(row.credit || 0), 0);
        const openingDebt = Math.max(0, Number(customer.outstandingBalance || 0) - recordedNet);
        const activity = entries.map(row => {
          const credit = Number(row.debit || 0);
          const payment = Number(row.credit || 0);
          const detail = credit > 0 ? `Goods/credit ${money(credit)}` : `Payment ${money(payment)}`;
          return `• ${row.date || ''}: ${detail} — ${row.description || row.reference || ''}`;
        }).join('\n');
        message = `Hello ${customer.fullName || customer.businessName}, here is your statement of account with ${org.name}.\n\nPrevious debt / opening balance: ${money(openingDebt)}\n${allEntries.length > entries.length ? `Recent activity (last ${entries.length} of ${allEntries.length} entries):\n` : ''}${activity || 'No account activity recorded.'}\n\nCredit goods recorded: ${money(customer.totalPurchases)}\nPayments recorded: ${money(customer.totalPayments)}\nCurrent balance owing: ${money(customer.outstandingBalance)}\n\nPlease contact us if you have already paid or need us to check any entry.\n${org.name} • ${org.phone}`;
      } else {
        const today = new Date(`${Utils.getTodayISO()}T00:00:00Z`);
        const unpaid = (org.invoices || []).filter(row => String(row.customerId) === String(customer.id) && Number(row.remainingBalance) > 0);
        const earliestDue = unpaid.map(row => row.dueDate).filter(Boolean).sort()[0];
        const overdueDays = earliestDue ? Math.max(1, Math.floor((today - new Date(`${earliestDue}T00:00:00Z`)) / 86400000)) : 0;
        const bank = [org.settings.bankName, org.settings.bankAccountName, org.settings.bankAccountNumber].filter(Boolean);
        message = `Hello ${customer.fullName || customer.businessName}, this is a polite payment reminder from ${org.name}. Your outstanding balance is ${money(customer.outstandingBalance)}${overdueDays ? ` and is ${overdueDays} day(s) overdue` : ''}.${bank.length ? `\n\nBank payment details:\n${bank.join('\n')}` : ''}\n\nPlease let us know once payment is made. Thank you.`;
      }
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
    },

    openCustomerModal(customer = null) {
      // Enforce Subscription Customer Limit when creating a new customer
      if (!customer && App.API.canAddCustomer) {
        const check = App.API.canAddCustomer();
        if (!check.allowed) {
          this.showCustomerLimitReachedModal(check);
          return;
        }
      }

      const modal = document.getElementById('customer-form-modal');
      const title = document.getElementById('customer-modal-title');
      const org = App.API.getActiveOrg();
      if (!modal) return;

      document.getElementById('cust-id').value = customer ? customer.id : '';
      document.getElementById('cust-full-name').value = customer ? customer.fullName : '';
      document.getElementById('cust-business-name').value = customer ? customer.businessName : '';
      document.getElementById('cust-phone').value = customer ? customer.phone : '';
      document.getElementById('cust-email').value = customer ? customer.email : '';
      document.getElementById('cust-address').value = customer ? customer.address : '';
      document.getElementById('cust-credit-limit').value = customer ? customer.creditLimit : org.settings.defaultCreditLimit;
      document.getElementById('cust-credit-terms').value = customer ? customer.creditTerms : org.settings.defaultCreditTerms;
      document.getElementById('cust-notes').value = customer ? customer.notes : '';

      const currencyPrefix = document.getElementById('cust-limit-prefix');
      if (currencyPrefix) currencyPrefix.textContent = Utils.getCurrencySymbol(org.currency);

      if (title) {
        title.textContent = customer ? `Edit Customer Profile — ${customer.businessName}` : 'Add New Wholesale Customer';
      }

      modal.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
      modal.querySelectorAll('.form-error').forEach(el => el.classList.remove('visible'));
      modal.classList.add('open');

      const modalBody = modal.querySelector('.modal-body');
      if (modalBody) modalBody.scrollTop = 0;

      if (!modal.dataset.backdropBound) {
        modal.dataset.backdropBound = 'true';
        modal.addEventListener('click', (e) => {
          if (e.target === modal) this.closeCustomerModal();
        });
      }
    },

    closeCustomerModal() {
      const modal = document.getElementById('customer-form-modal');
      if (modal) modal.classList.remove('open');
    },

    async handleSaveCustomer() {
      const id = document.getElementById('cust-id').value.trim();
      const fullName = document.getElementById('cust-full-name').value.trim();
      const businessName = document.getElementById('cust-business-name').value.trim();
      const phone = document.getElementById('cust-phone').value.trim();
      const email = document.getElementById('cust-email').value.trim();
      const address = document.getElementById('cust-address').value.trim();
      const creditLimit = Number(document.getElementById('cust-credit-limit').value);
      const creditTerms = Number(document.getElementById('cust-credit-terms').value);
      const notes = document.getElementById('cust-notes').value.trim();

      const modal = document.getElementById('customer-form-modal');
      modal.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
      modal.querySelectorAll('.form-error').forEach(el => el.classList.remove('visible'));

      let valid = true;
      if (fullName.length < 3) {
        document.getElementById('cust-full-name').classList.add('is-invalid');
        document.getElementById('cust-full-name-error').classList.add('visible');
        valid = false;
      }
      if (businessName.length < 3) {
        document.getElementById('cust-business-name').classList.add('is-invalid');
        document.getElementById('cust-business-name-error').classList.add('visible');
        valid = false;
      }
      if (phone.length < 7) {
        document.getElementById('cust-phone').classList.add('is-invalid');
        document.getElementById('cust-phone-error').classList.add('visible');
        valid = false;
      }
      if (Number.isNaN(creditLimit) || creditLimit < 0) {
        document.getElementById('cust-credit-limit').classList.add('is-invalid');
        document.getElementById('cust-credit-limit-error').classList.add('visible');
        valid = false;
      }

      if (!valid) {
        const firstInvalid = modal.querySelector('.is-invalid');
        if (firstInvalid) {
          firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
          firstInvalid.focus();
        }
        return;
      }

      let saved;
      try {
        saved = await App.API.saveCustomer({
          id: id || undefined,
          fullName,
          businessName,
          phone,
          email,
          address,
          creditLimit,
          creditTerms,
          notes
        });
      } catch (err) {
        if (/limit reached/i.test(err.message || '')) {
          this.closeCustomerModal();
          const check = App.API.canAddCustomer ? App.API.canAddCustomer() : { reason: err.message, used: 0, limit: 0, planName: 'Current Plan' };
          this.showCustomerLimitReachedModal(check);
        } else {
          Utils.showToast(err.message || 'Customer could not be saved.', 'danger', 'Save Failed');
        }
        return;
      }

      this.closeCustomerModal();
      this.renderAll();
      if (App.Navigation && App.Navigation.renderGlobalSubscriptionBanner) {
        App.Navigation.renderGlobalSubscriptionBanner();
      }
      Utils.showToast(
        `Customer "${saved.businessName}" saved with credit limit ${Utils.formatCurrency(saved.creditLimit)}.`,
        'success',
        id ? 'Customer Updated' : 'Customer Created'
      );
    },

    exportCSV() {
      const org = App.API.getActiveOrg();
      const customers = this.getFilteredCustomers();
      const headers = ['Customer ID', 'Contact Name', 'Business Name', 'Phone', 'Email', 'Credit Limit', 'Total Purchases', 'Total Payments', 'Outstanding Balance', 'Available Credit', 'Status'];
      const rows = customers.map(c => [
        c.id,
        c.fullName,
        c.businessName,
        c.phone,
        c.email,
        c.creditLimit,
        c.totalPurchases,
        c.totalPayments,
        c.outstandingBalance,
        c.availableCredit,
        c.status
      ]);
      Utils.exportToCSV(`${org.shortCode}_Customers_Directory.csv`, headers, rows);
    }
  };

  App.Pages.customers = CustomersPage;
})(window.LedgerApp);


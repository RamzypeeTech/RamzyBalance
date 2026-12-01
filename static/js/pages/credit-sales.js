/**
 * ==========================================================================
 * Credit Sales Management Controller (js/pages/credit-sales.js)
 * Provides Cashier Credit Sale Recorder with real-time Credit Limit Verification,
 * Approaching-Limit Warning Banner, Hard Credit-Exceed Blocking, and
 * full Credit Sales Register Table.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const CreditSalesPage = {
    selectedCustomerId: '',
    entryMode: 'simple', // 'simple' (Description + Total Amount) or 'itemized' (Qty × Price rows)
    simpleDescription: '',
    simpleAmount: 0,
    lineItems: [],
    searchQuery: '',
    statusFilter: 'ALL',

    async init() {
      const params = new URLSearchParams(window.location.search);
      this.selectedCustomerId = params.get('customer') || '';

      this.resetSaleForm();
      this.bindEvents();
      try { await App.API.loadBusinessDataFromBackend(); }
      catch (error) { Utils.showToast(error.message || 'Customer and sales records could not be loaded.', 'danger'); }
      this.renderAll();

      window.addEventListener('ledger:tenant-changed', () => {
        this.selectedCustomerId = '';
        this.resetSaleForm();
        this.renderAll();
      });
    },

    resetSaleForm() {
      this.simpleDescription = '';
      this.simpleAmount = 0;
      this.lineItems = [
        { id: Date.now(), description: '', qty: 1, unitPrice: 0 }
      ];

      const simpleDescInput = document.getElementById('cs-simple-description');
      const simpleAmtInput = document.getElementById('cs-simple-amount');
      const notesInput = document.getElementById('cs-notes');
      const refInput = document.getElementById('cs-sale-ref');
      const dateInput = document.getElementById('cs-sale-date');

      if (simpleDescInput) simpleDescInput.value = '';
      if (simpleAmtInput) simpleAmtInput.value = '';
      if (notesInput) notesInput.value = '';
      if (refInput) refInput.value = Utils.generateRef('CS');
      if (dateInput) dateInput.value = Utils.getTodayISO();
    },

    bindEvents() {
      const custSelect = document.getElementById('cs-customer-select');
      if (custSelect) {
        custSelect.addEventListener('change', () => {
          this.selectedCustomerId = custSelect.value;
          this.updateDueDateFromTerms();
          this.renderVerifierAndTotals();
        });
      }

      // Toggle between Simple Mode and Itemized Mode
      const toggleModeBtn = document.getElementById('cs-toggle-mode-btn');
      if (toggleModeBtn) {
        toggleModeBtn.addEventListener('click', () => {
          this.entryMode = this.entryMode === 'simple' ? 'itemized' : 'simple';
          const simpleSec = document.getElementById('cs-simple-entry-section');
          const itemizedSec = document.getElementById('cs-itemized-entry-section');
          const labelEl = document.getElementById('cs-toggle-mode-label');

          if (this.entryMode === 'itemized') {
            if (simpleSec) simpleSec.classList.add('hidden');
            if (itemizedSec) itemizedSec.classList.remove('hidden');
            if (labelEl) labelEl.textContent = 'Switch to Simple Mode';
            // Carry over simple values into first row if filled
            if (this.simpleDescription || this.simpleAmount > 0) {
              this.lineItems = [{
                id: Date.now(),
                description: this.simpleDescription,
                qty: 1,
                unitPrice: this.simpleAmount
              }];
            }
            this.renderLineItems();
          } else {
            if (simpleSec) simpleSec.classList.remove('hidden');
            if (itemizedSec) itemizedSec.classList.add('hidden');
            if (labelEl) labelEl.textContent = 'Use Itemized List (Qty × Price)';
          }
          this.renderVerifierAndTotals();
        });
      }

      // Simple Mode inputs
      const simpleDescInput = document.getElementById('cs-simple-description');
      const simpleAmtInput = document.getElementById('cs-simple-amount');
      if (simpleDescInput) {
        simpleDescInput.addEventListener('input', () => {
          this.simpleDescription = simpleDescInput.value;
        });
      }
      if (simpleAmtInput) {
        simpleAmtInput.addEventListener('input', () => {
          this.simpleAmount = Math.max(0, Number(simpleAmtInput.value) || 0);
          this.renderVerifierAndTotals();
        });
      }

      const addLineBtn = document.getElementById('cs-add-line-btn');
      if (addLineBtn) {
        addLineBtn.addEventListener('click', () => {
          this.lineItems.push({ id: Date.now() + Math.random(), description: '', qty: 1, unitPrice: 0 });
          this.renderLineItems();
          this.renderVerifierAndTotals();
        });
      }

      const form = document.getElementById('credit-sale-form');
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleRecordSale();
        });
      }

      const searchInput = document.getElementById('cs-table-search');
      if (searchInput) {
        searchInput.addEventListener('input', () => {
          this.searchQuery = searchInput.value.trim().toLowerCase();
          this.renderSalesHistoryTable();
        });
      }

      const statusSelect = document.getElementById('cs-table-status-filter');
      if (statusSelect) {
        statusSelect.addEventListener('change', () => {
          this.statusFilter = statusSelect.value;
          this.renderSalesHistoryTable();
        });
      }
    },

    updateDueDateFromTerms() {
      const cust = App.API.getCustomerById(this.selectedCustomerId);
      const saleDateEl = document.getElementById('cs-sale-date');
      const dueDateEl = document.getElementById('cs-due-date');
      const termsHintEl = document.getElementById('cs-terms-hint');
      if (!dueDateEl) return;
      const saleDate = (saleDateEl && saleDateEl.value) || Utils.getTodayISO();
      const terms = cust ? cust.creditTerms : 14;
      dueDateEl.value = Utils.addDaysISO(saleDate, terms);
      if (termsHintEl) {
        termsHintEl.textContent = `Auto-set (${terms} days credit terms)`;
      }
    },

    renderAll() {
      const org = App.API.getActiveOrg();
      const customers = App.API.getCustomers();

      if (!this.selectedCustomerId && customers.length > 0) {
        this.selectedCustomerId = customers[0].id;
      }

      // Populate Customer Dropdown
      const custSelect = document.getElementById('cs-customer-select');
      if (custSelect) {
        if (customers.length === 0) {
          custSelect.innerHTML = `<option value="">No customers yet — add a customer first</option>`;
        } else {
          custSelect.innerHTML = customers.map(c => {
            const avail = Math.max(0, Utils.safeSubtract(c.creditLimit, c.outstandingBalance));
            return `
              <option value="${Utils.escapeHtml(c.id)}" ${c.id === this.selectedCustomerId ? 'selected' : ''}>
                ${Utils.escapeHtml(c.businessName)} (${Utils.escapeHtml(c.fullName)}) — Avail: ${Utils.formatCurrency(avail, org.currency)}
              </option>
            `;
          }).join('');
        }
      }

      this.updateDueDateFromTerms();
      this.renderLineItems();
      this.renderVerifierAndTotals();
      this.renderSalesHistoryTable();
      Utils.refreshIcons();
    },

    renderLineItems() {
      const container = document.getElementById('cs-line-items-list');
      if (!container) return;
      const org = App.API.getActiveOrg();
      const inventoryOptions = (org.inventory || []).filter(product => !product.is_archived)
        .map(product => `<option value="${Utils.escapeHtml(product.name)}"></option>`).join('');

      container.innerHTML = this.lineItems.map((item) => {
        const sub = Utils.safeMultiply(item.qty, item.unitPrice);
        const matchedProduct = (org.inventory || []).find(product => !product.is_archived && product.name.trim().toLowerCase() === item.description.trim().toLowerCase());
        const quantityUnit = matchedProduct ? matchedProduct.unit : 'sale units';
        return `
          <div class="line-item-row" data-line-id="${item.id}">
            <div>
              <input
                type="text"
                class="form-control line-desc-input"
                placeholder="Product name or transaction description"
                value="${Utils.escapeHtml(item.description)}"
                list="cs-inventory-products-${item.id}"
                required
              />
              <datalist id="cs-inventory-products-${item.id}">${inventoryOptions}</datalist>
            </div>
            <div>
              <input
                type="number"
                class="form-control line-qty-input tabular-nums"
                min="0.001"
                step="0.001"
                value="${item.qty}"
                aria-label="Quantity in ${Utils.escapeHtml(quantityUnit)}"
                required
              />
              <span class="form-hint line-qty-unit">Qty in ${Utils.escapeHtml(quantityUnit)}</span>
            </div>
            <div>
              <input
                type="number"
                class="form-control line-price-input tabular-nums"
                min="0"
                step="0.01"
                value="${item.unitPrice}"
                aria-label="Price per ${Utils.escapeHtml(quantityUnit)}"
                required
              />
              <span class="form-hint line-price-unit">Price per ${Utils.escapeHtml(quantityUnit)}</span>
            </div>
            <div class="line-item-subtotal" data-line-subtotal="${item.id}">
              ${Utils.formatCurrency(sub, org.currency)}
            </div>
            <div class="text-right">
              <button
                type="button"
                class="btn btn-icon btn-ghost text-danger line-remove-btn"
                title="Remove line item"
                ${this.lineItems.length <= 1 ? 'disabled' : ''}
              >
                <i data-lucide="trash-2" style="width:15px;height:15px;"></i>
              </button>
            </div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('.line-item-row').forEach(row => {
        const lineId = Number(row.getAttribute('data-line-id'));
        const itemObj = this.lineItems.find(l => l.id === lineId);
        if (!itemObj) return;

        const descIn = row.querySelector('.line-desc-input');
        const qtyIn = row.querySelector('.line-qty-input');
        const priceIn = row.querySelector('.line-price-input');
        const subEl = row.querySelector('[data-line-subtotal]');
        const remBtn = row.querySelector('.line-remove-btn');

        const onLineChange = () => {
          itemObj.description = descIn.value;
          const matchedProduct = (org.inventory || []).find(product => !product.is_archived && product.name.trim().toLowerCase() === descIn.value.trim().toLowerCase());
          itemObj.productId = matchedProduct ? matchedProduct.id : null;
          const quantityUnit = matchedProduct ? matchedProduct.unit : 'sale units';
          row.querySelector('.line-qty-unit').textContent = `Qty in ${quantityUnit}`;
          row.querySelector('.line-price-unit').textContent = `Price per ${quantityUnit}`;
          qtyIn.setAttribute('aria-label', `Quantity in ${quantityUnit}`);
          priceIn.setAttribute('aria-label', `Price per ${quantityUnit}`);
          itemObj.qty = Math.max(0, Number(qtyIn.value) || 0);
          itemObj.unitPrice = Math.max(0, Number(priceIn.value) || 0);
          const sub = Utils.safeMultiply(itemObj.qty, itemObj.unitPrice);
          if (subEl) subEl.textContent = Utils.formatCurrency(sub, org.currency);
          this.renderVerifierAndTotals();
        };

        descIn.addEventListener('input', onLineChange);
        qtyIn.addEventListener('input', onLineChange);
        priceIn.addEventListener('input', onLineChange);

        if (remBtn) {
          remBtn.addEventListener('click', () => {
            if (this.lineItems.length <= 1) return;
            this.lineItems = this.lineItems.filter(l => l.id !== lineId);
            this.renderLineItems();
            this.renderVerifierAndTotals();
          });
        }
      });

      Utils.refreshIcons();
    },

    calculateSaleTotal() {
      if (this.entryMode === 'simple') {
        const amtEl = document.getElementById('cs-simple-amount');
        const val = amtEl ? Math.max(0, Number(amtEl.value) || 0) : this.simpleAmount;
        return Utils.fromCents(Utils.toCents(val));
      }
      return this.lineItems.reduce((sum, item) => {
        return Utils.safeAdd(sum, Utils.safeMultiply(item.qty, item.unitPrice));
      }, 0);
    },

    renderVerifierAndTotals() {
      const org = App.API.getActiveOrg();
      const customer = App.API.getCustomerById(this.selectedCustomerId);
      const saleTotal = this.calculateSaleTotal();

      const totalDisplay = document.getElementById('cs-form-grand-total');
      if (totalDisplay) {
        totalDisplay.textContent = Utils.formatCurrency(saleTotal, org.currency);
      }

      const verifierCard = document.getElementById('credit-verifier-panel');
      const submitBtn = document.getElementById('cs-submit-sale-btn');
      if (!verifierCard) return;

      // Friendly Empty State if no customer exists yet
      if (!customer) {
        verifierCard.classList.remove('verifier-safe', 'verifier-warning', 'verifier-blocked');
        verifierCard.innerHTML = `
          <div class="card-header">
            <div class="card-title-group">
              <h3 class="card-title">
                <i data-lucide="user-check" style="width:18px;height:18px;color:var(--color-primary);"></i>
                Customer Credit Check
              </h3>
              <span class="card-subtitle">Automatic credit limit check</span>
            </div>
          </div>
          <div class="card-body text-center" style="padding:28px 20px;">
            <p class="text-sm text-secondary mb-4">
              You have not added any customers yet. Add your first customer to start recording credit sales.
            </p>
            <a href="customers.html?action=new" class="btn btn-primary w-full">
              <i data-lucide="user-plus"></i> Add Your First Customer
            </a>
          </div>
        `;
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = '<i data-lucide="user-plus"></i> Add a Customer First';
        }
        Utils.refreshIcons();
        return;
      }

      const currentDebt = customer.outstandingBalance;
      const creditLimit = customer.creditLimit;
      const availableBefore = Math.max(0, Utils.safeSubtract(creditLimit, currentDebt));
      const projectedDebt = Utils.safeAdd(currentDebt, saleTotal);
      const projectedAvailable = Utils.safeSubtract(creditLimit, projectedDebt);
      const projectedUtilization = Utils.calcPercentage(projectedDebt, creditLimit);
      const warningThreshold = (org.settings && org.settings.warningThresholdPercent) || 80;

      const isSuspended = customer.status === 'Suspended';
      const isExceeded = projectedDebt > creditLimit;
      const isApproaching = !isExceeded && !isSuspended && projectedUtilization >= warningThreshold;

      verifierCard.classList.remove('verifier-safe', 'verifier-warning', 'verifier-blocked');
      if (isSuspended || isExceeded) {
        verifierCard.classList.add('verifier-blocked');
      } else if (isApproaching) {
        verifierCard.classList.add('verifier-warning');
      } else {
        verifierCard.classList.add('verifier-safe');
      }

      let alertHtml = '';
      if (isSuspended) {
        alertHtml = `
          <div class="alert-banner alert-danger mt-4">
            <i data-lucide="ban"></i>
            <div class="alert-content">
              <div class="alert-title">Account Suspended</div>
              <div class="alert-desc">
                ${Utils.escapeHtml(customer.businessName)} is currently suspended. Reactivate the customer or record a payment first.
              </div>
            </div>
          </div>
        `;
      } else if (isExceeded) {
        const excessAmount = Utils.safeSubtract(projectedDebt, creditLimit);
        alertHtml = `
          <div class="alert-banner alert-danger mt-4">
            <i data-lucide="shield-alert"></i>
            <div class="alert-content">
              <div class="alert-title">Over Credit Limit by ${Utils.formatCurrency(excessAmount, org.currency)}</div>
              <div class="alert-desc">
                This customer only has <strong>${Utils.formatCurrency(availableBefore, org.currency)}</strong> of available credit left. Reduce the sale amount or record a payment first.
                <div class="mt-2">
                  <a href="payments.html?customer=${encodeURIComponent(customer.id)}" class="btn btn-sm btn-danger">Record Payment</a>
                </div>
              </div>
            </div>
          </div>
        `;
      } else if (isApproaching) {
        alertHtml = `
          <div class="alert-banner alert-warning mt-4">
            <i data-lucide="alert-triangle"></i>
            <div class="alert-content">
              <div class="alert-title">Near Credit Limit (${projectedUtilization}% Used)</div>
              <div class="alert-desc">
                Sale is allowed. Remaining credit after this sale: <strong>${Utils.formatCurrency(projectedAvailable, org.currency)}</strong>.
              </div>
            </div>
          </div>
        `;
      } else {
        alertHtml = `
          <div class="alert-banner alert-success mt-4">
            <i data-lucide="check-circle-2"></i>
            <div class="alert-content">
              <div class="alert-title">Within Credit Limit — Ready to Save</div>
              <div class="alert-desc">
                Remaining credit after this sale: <strong>${Utils.formatCurrency(projectedAvailable, org.currency)}</strong>.
              </div>
            </div>
          </div>
        `;
      }

      const meterClass = isExceeded || isSuspended
        ? 'status-danger'
        : isApproaching
          ? 'status-warning'
          : 'status-safe';

      verifierCard.innerHTML = `
        <div class="card-header">
          <div class="card-title-group">
            <h3 class="card-title">
              <i data-lucide="shield-check" style="width:18px;height:18px;color:var(--color-primary);"></i>
              Customer Credit Check
            </h3>
            <span class="card-subtitle">Automatic credit limit check</span>
          </div>
          ${Utils.getStatusBadge(customer.status)}
        </div>
        <div class="card-body">
          <div class="flex items-center justify-between mb-3">
            <div>
              <div class="font-bold text-main" style="font-size:15px;">${Utils.escapeHtml(customer.businessName)}</div>
              <div class="text-xs text-secondary">${Utils.escapeHtml(customer.fullName)} &bull; ${customer.creditTerms} Days Credit</div>
            </div>
            <a href="customer-details.html?id=${encodeURIComponent(customer.id)}" class="btn btn-sm btn-ghost">View Profile</a>
          </div>

          <div class="credit-meter mb-4">
            <div class="flex justify-between text-xs font-semibold mb-1">
              <span>Credit Used</span>
              <span class="${isExceeded ? 'text-danger' : ''}">${projectedUtilization}%</span>
            </div>
            <div class="credit-meter-track" style="height:10px;">
              <div class="credit-meter-fill ${meterClass}" style="width:${Math.min(100, projectedUtilization)}%;"></div>
            </div>
          </div>

          <div class="verifier-stat-list">
            <div class="verifier-stat-row">
              <span class="text-secondary">Credit Limit</span>
              <span class="tabular-nums font-semibold">${Utils.formatCurrency(creditLimit, org.currency)}</span>
            </div>
            <div class="verifier-stat-row">
              <span class="text-secondary">Already Owed</span>
              <span class="tabular-nums font-semibold">${Utils.formatCurrency(currentDebt, org.currency)}</span>
            </div>
            <div class="verifier-stat-row">
              <span class="text-secondary">Available Credit Now</span>
              <span class="tabular-nums font-semibold text-teal">${Utils.formatCurrency(availableBefore, org.currency)}</span>
            </div>
            <div class="verifier-stat-row">
              <span class="text-secondary">+ This Sale Amount</span>
              <span class="tabular-nums font-bold text-blue">+ ${Utils.formatCurrency(saleTotal, org.currency)}</span>
            </div>
            <div class="verifier-stat-row highlight-row">
              <span>Remaining Credit After Sale</span>
              <span class="tabular-nums font-bold ${projectedAvailable < 0 ? 'text-danger' : 'text-success'}">
                ${Utils.formatCurrency(projectedAvailable, org.currency)}
              </span>
            </div>
          </div>

          ${alertHtml}
        </div>
      `;

      if (submitBtn) {
        if (isSuspended || isExceeded) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = isSuspended
            ? '<i data-lucide="ban"></i> Account Suspended'
            : '<i data-lucide="lock"></i> Over Credit Limit';
        } else {
          submitBtn.disabled = false;
          submitBtn.innerHTML = '<i data-lucide="check-circle"></i> Save Credit Sale';
        }
      }

      Utils.refreshIcons();
    },

    async handleRecordSale() {
      const customer = App.API.getCustomerById(this.selectedCustomerId);
      const saleTotal = this.calculateSaleTotal();
      const org = App.API.getActiveOrg();

      if (!customer) {
        Utils.showToast('Please select or add a customer first.', 'danger');
        return;
      }

      let validItems = [];
      if (this.entryMode === 'simple') {
        const descInput = document.getElementById('cs-simple-description');
        const amtInput = document.getElementById('cs-simple-amount');
        const desc = descInput ? descInput.value.trim() : '';
        const amt = amtInput ? Number(amtInput.value) || 0 : 0;

        if (!desc) {
          Utils.showToast('Please enter what goods or items were sold (e.g., "20 Bags of Rice").', 'warning');
          if (descInput) descInput.focus();
          return;
        }
        if (amt <= 0) {
          Utils.showToast('Please enter the total credit sale amount.', 'warning');
          if (amtInput) amtInput.focus();
          return;
        }
        const matchedProduct = (org.inventory || []).find(product => !product.is_archived && product.name.trim().toLowerCase() === desc.toLowerCase());
        validItems = [{ id: Date.now(), description: desc, qty: 1, unitPrice: amt, productId: matchedProduct ? matchedProduct.id : null }];
      } else {
        validItems = this.lineItems.filter(i => i.description.trim() && i.qty > 0 && i.unitPrice > 0);
        if (validItems.length === 0) {
          Utils.showToast('Please enter at least one item description, quantity, and price.', 'warning');
          return;
        }
      }

      const saleRef = (document.getElementById('cs-sale-ref') && document.getElementById('cs-sale-ref').value.trim()) || Utils.generateRef('CS');
      const saleDate = (document.getElementById('cs-sale-date') && document.getElementById('cs-sale-date').value) || Utils.getTodayISO();
      const dueDate = (document.getElementById('cs-due-date') && document.getElementById('cs-due-date').value) || Utils.addDaysISO(saleDate, customer.creditTerms);
      const notes = (document.getElementById('cs-notes') && document.getElementById('cs-notes').value.trim()) || '';

      try {
        const result = await App.API.recordCreditSale({
          customerId: customer.id,
          saleRef,
          saleDate,
          dueDate,
          items: validItems,
          notes
        });

        Utils.showToast(
          `Saved! Credit sale of ${Utils.formatCurrency(result.invoice.totalAmount, org.currency)} recorded for ${customer.businessName}.`,
          'success',
          'Credit Sale Saved'
        );

        this.resetSaleForm();
        this.renderAll();

        if (App.Modals) {
          App.Modals.showInvoiceDetails(result.invoice);
        }
      } catch (err) {
        Utils.showToast(err.message, 'danger', 'Cannot Save Credit Sale');
      }
    },

    renderSalesHistoryTable() {
      const tbody = document.getElementById('cs-history-tbody');
      if (!tbody) return;

      const org = App.API.getActiveOrg();
      let list = [...(org.invoices || [])];

      if (this.statusFilter !== 'ALL') {
        list = list.filter(inv => inv.status === this.statusFilter);
      }

      if (this.searchQuery) {
        const q = this.searchQuery;
        list = list.filter(inv =>
          inv.id.toLowerCase().includes(q) ||
          (inv.saleRef && inv.saleRef.toLowerCase().includes(q)) ||
          inv.customerName.toLowerCase().includes(q) ||
          (inv.items || []).some(i => i.description.toLowerCase().includes(q))
        );
      }

      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-center text-secondary" style="padding:28px;">No credit sales matching current filter criteria.</td></tr>`;
        return;
      }

      tbody.innerHTML = list.map(inv => {
        const descSummary = (inv.items || []).map(i => `${i.qty}x ${i.description}`).join(', ');
        return `
          <tr>
            <td>
              <span class="ref-code">${Utils.escapeHtml(inv.saleRef || inv.id)}</span>
              <div class="table-cell-sub">Inv: ${Utils.escapeHtml(inv.id)}</div>
            </td>
            <td>
              <a href="customer-details.html?id=${encodeURIComponent(inv.customerId)}" class="table-cell-primary">
                ${Utils.escapeHtml(inv.customerName)}
              </a>
            </td>
            <td>${Utils.formatDate(inv.issueDate)}</td>
            <td class="${inv.status === 'Overdue' ? 'text-danger font-semibold' : ''}">${Utils.formatDate(inv.dueDate)}</td>
            <td style="max-width:260px;" class="truncate" title="${Utils.escapeHtml(descSummary)}">
              ${Utils.escapeHtml(descSummary)}
            </td>
            <td class="text-right tabular-nums">
              <div class="font-bold">${Utils.formatCurrency(inv.totalAmount, org.currency)}</div>
              <div class="table-cell-sub">Bal: ${Utils.formatCurrency(inv.remainingBalance, org.currency)}</div>
            </td>
            <td>${Utils.getStatusBadge(inv.status)}</td>
            <td class="text-right">
              <div class="table-actions">
                <button type="button" class="btn btn-sm btn-secondary" data-view-cs-inv="${Utils.escapeHtml(inv.id)}">
                  <i data-lucide="file-text"></i> Invoice
                </button>
                ${inv.remainingBalance > 0 ? `
                  <a href="payments.html?customer=${encodeURIComponent(inv.customerId)}&invoice=${encodeURIComponent(inv.id)}" class="btn btn-sm btn-teal">
                    Pay
                  </a>
                ` : ''}
              </div>
            </td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('[data-view-cs-inv]').forEach(btn => {
        btn.addEventListener('click', () => {
          const invId = btn.getAttribute('data-view-cs-inv');
          if (App.Modals) App.Modals.showInvoiceDetails(invId);
        });
      });

      Utils.refreshIcons();
    }
  };

  App.Pages['credit-sales'] = CreditSalesPage;
})(window.LedgerApp);


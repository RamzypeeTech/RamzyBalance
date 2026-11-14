/**
 * ==========================================================================
 * Payment Management & Partial Settlement Controller (js/pages/payments.js)
 * Supports full payments, partial payments, multiple payments against a
 * single invoice, general balance payments, and instant printable receipts.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const PaymentsPage = {
    selectedCustomerId: '',
    selectedInvoiceId: '',
    searchQuery: '',
    methodFilter: 'ALL',

    async init() {
      const params = new URLSearchParams(window.location.search);
      this.selectedCustomerId = params.get('customer') || '';
      this.selectedInvoiceId = params.get('invoice') || '';

      this.bindEvents();
      try { await App.API.loadBusinessDataFromBackend(); }
      catch (error) { Utils.showToast(error.message || 'Payment records could not be loaded.', 'danger'); }
      this.renderAll();

      const dateInput = document.getElementById('pay-date');
      const refInput = document.getElementById('pay-reference');
      if (dateInput) dateInput.value = Utils.getTodayISO();
      if (refInput) refInput.value = Utils.generateRef('NIP');

      window.addEventListener('ledger:tenant-changed', () => {
        this.selectedCustomerId = '';
        this.selectedInvoiceId = '';
        this.renderAll();
      });
    },

    bindEvents() {
      const custSelect = document.getElementById('pay-customer-select');
      if (custSelect) {
        custSelect.addEventListener('change', () => {
          this.selectedCustomerId = custSelect.value;
          this.selectedInvoiceId = '';
          this.populateInvoiceDropdown();
          this.updateLiveBalancePreview();
        });
      }

      const invSelect = document.getElementById('pay-invoice-select');
      if (invSelect) {
        invSelect.addEventListener('change', () => {
          this.selectedInvoiceId = invSelect.value;
          this.updateLiveBalancePreview();
        });
      }

      const amtInput = document.getElementById('pay-amount');
      if (amtInput) {
        amtInput.addEventListener('input', () => {
          this.updateLiveBalancePreview();
        });
      }

      // Quick Partial / Full Preset Buttons
      document.querySelectorAll('[data-pay-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
          const preset = btn.getAttribute('data-pay-preset');
          const targetBase = this.getActiveTargetBalance();
          if (targetBase <= 0) return;

          let val = 0;
          if (preset === '25') val = Utils.safeMultiply(targetBase, 0.25);
          else if (preset === '50') val = Utils.safeMultiply(targetBase, 0.5);
          else if (preset === '100') val = targetBase;

          const input = document.getElementById('pay-amount');
          if (input) {
            input.value = val;
            this.updateLiveBalancePreview();
          }
        });
      });

      const form = document.getElementById('record-payment-form');
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleRecordPayment();
        });
      }

      const searchInput = document.getElementById('pay-history-search');
      if (searchInput) {
        searchInput.addEventListener('input', () => {
          this.searchQuery = searchInput.value.trim().toLowerCase();
          this.renderPaymentsTable();
        });
      }

      const methodSelect = document.getElementById('pay-method-filter');
      if (methodSelect) {
        methodSelect.addEventListener('change', () => {
          this.methodFilter = methodSelect.value;
          this.renderPaymentsTable();
        });
      }
    },

    getActiveTargetBalance() {
      const org = App.API.getActiveOrg();
      const customer = App.API.getCustomerById(this.selectedCustomerId);
      if (!customer) return 0;

      if (this.selectedInvoiceId) {
        const inv = (org.invoices || []).find(i => i.id === this.selectedInvoiceId);
        if (inv) return inv.remainingBalance;
      }
      return customer.outstandingBalance;
    },

    renderAll() {
      const org = App.API.getActiveOrg();
      const customers = App.API.getCustomers();

      if (!this.selectedCustomerId && customers.length > 0) {
        // Default to first customer with an outstanding balance
        const withDebt = customers.find(c => c.outstandingBalance > 0) || customers[0];
        this.selectedCustomerId = withDebt.id;
      }

      const custSelect = document.getElementById('pay-customer-select');
      if (custSelect) {
        custSelect.innerHTML = customers.map(c => `
          <option value="${Utils.escapeHtml(c.id)}" ${c.id === this.selectedCustomerId ? 'selected' : ''}>
            ${Utils.escapeHtml(c.businessName)} — Bal: ${Utils.formatCurrency(c.outstandingBalance, org.currency)}
          </option>
        `).join('');
      }

      const prefixEl = document.getElementById('pay-currency-prefix');
      if (prefixEl) prefixEl.textContent = Utils.getCurrencySymbol(org.currency);

      this.populateInvoiceDropdown();
      this.updateLiveBalancePreview();
      this.renderPaymentsTable();
      Utils.refreshIcons();
    },

    populateInvoiceDropdown() {
      const org = App.API.getActiveOrg();
      const invSelect = document.getElementById('pay-invoice-select');
      if (!invSelect) return;

      const openInvoices = (org.invoices || []).filter(i =>
        i.customerId === this.selectedCustomerId && i.remainingBalance > 0
      );

      invSelect.innerHTML = `
        <option value="">General Outstanding Balance (Auto-allocate to oldest unpaid invoices)</option>
        ${openInvoices.map(inv => `
          <option value="${Utils.escapeHtml(inv.id)}" ${inv.id === this.selectedInvoiceId ? 'selected' : ''}>
            ${Utils.escapeHtml(inv.id)} (${Utils.escapeHtml(inv.status)}) — Remaining: ${Utils.formatCurrency(inv.remainingBalance, org.currency)} of ${Utils.formatCurrency(inv.totalAmount, org.currency)}
          </option>
        `).join('')}
      `;
    },

    updateLiveBalancePreview() {
      const org = App.API.getActiveOrg();
      const customer = App.API.getCustomerById(this.selectedCustomerId);
      if (!customer) return;

      const prevBalance = customer.outstandingBalance;
      const outBalInput = document.getElementById('pay-outstanding-display');
      if (outBalInput) {
        outBalInput.value = Utils.formatCurrency(prevBalance, org.currency);
      }

      const amtInput = document.getElementById('pay-amount');
      const rawPayment = amtInput ? Utils.fromCents(Utils.toCents(amtInput.value)) : 0;
      const remainingBalance = Math.max(0, Utils.safeSubtract(prevBalance, rawPayment));

      const linkedInv = this.selectedInvoiceId
        ? (org.invoices || []).find(i => i.id === this.selectedInvoiceId)
        : null;

      const isOverpayingCustomer = rawPayment > prevBalance && prevBalance >= 0;
      const isOverpayingInvoice = linkedInv && rawPayment > linkedInv.remainingBalance;

      const summaryPanel = document.getElementById('payment-live-calculator');
      if (summaryPanel) {
        const paymentTypeLabel = rawPayment <= 0
          ? 'Awaiting Payment Amount'
          : rawPayment === prevBalance
            ? 'Full Account Balance Settlement'
            : linkedInv && rawPayment === linkedInv.remainingBalance
              ? `Full Invoice Settlement (${linkedInv.id})`
              : 'Partial Payment / Installment';

        summaryPanel.innerHTML = `
          <div class="card-header">
            <div class="card-title-group">
              <h3 class="card-title">
                <i data-lucide="calculator" style="width:18px;height:18px;color:var(--color-accent);"></i>
                Live Balance &amp; Allocation Preview
              </h3>
              <span class="card-subtitle">Real-time calculation before posting receipt</span>
            </div>
            <span class="badge badge-teal">${Utils.escapeHtml(paymentTypeLabel)}</span>
          </div>

          <div class="card-body">
            <div class="verifier-stat-list">
              <div class="verifier-stat-row">
                <span class="text-secondary">Customer Account</span>
                <span class="font-bold">${Utils.escapeHtml(customer.businessName)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Allocation Target</span>
                <span class="font-medium">${linkedInv ? `Invoice ${Utils.escapeHtml(linkedInv.id)} (Rem: ${Utils.formatCurrency(linkedInv.remainingBalance, org.currency)})` : 'General Account Balance'}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Previous Outstanding Balance</span>
                <span class="tabular-nums font-bold">${Utils.formatCurrency(prevBalance, org.currency)}</span>
              </div>
              <div class="verifier-stat-row" style="background:var(--color-success-bg); padding:10px 12px; border-radius:var(--radius-sm);">
                <span class="text-success font-semibold">- Payment Received</span>
                <span class="tabular-nums font-bold text-success" style="font-size:16px;">
                  - ${Utils.formatCurrency(rawPayment, org.currency)}
                </span>
              </div>
              <div class="verifier-stat-row highlight-row">
                <span>Remaining Balance After Payment</span>
                <span class="tabular-nums ${remainingBalance === 0 ? 'text-success' : 'text-main'}" style="font-size:17px;">
                  ${Utils.formatCurrency(remainingBalance, org.currency)}
                </span>
              </div>
            </div>

            ${isOverpayingInvoice ? `
              <div class="alert-banner alert-danger mt-4">
                <i data-lucide="alert-circle"></i>
                <div class="alert-content">
                  <div class="alert-title">Amount Exceeds Selected Invoice Balance</div>
                  <div class="alert-desc">Invoice ${Utils.escapeHtml(linkedInv.id)} only has ${Utils.formatCurrency(linkedInv.remainingBalance, org.currency)} remaining. Switch to "General Outstanding Balance" or reduce the amount.</div>
                </div>
              </div>
            ` : isOverpayingCustomer ? `
              <div class="alert-banner alert-danger mt-4">
                <i data-lucide="alert-circle"></i>
                <div class="alert-content">
                  <div class="alert-title">Amount Exceeds Customer Total Debt</div>
                  <div class="alert-desc">Payment cannot exceed the customer's total outstanding balance of ${Utils.formatCurrency(prevBalance, org.currency)}.</div>
                </div>
              </div>
            ` : `
              <div class="alert-banner alert-info mt-4">
                <i data-lucide="printer"></i>
                <div class="alert-content">
                  <div class="alert-title">Official Receipt Generation</div>
                  <div class="alert-desc">Upon submission, an official numbered receipt will be generated immediately for printing or PDF archival.</div>
                </div>
              </div>
            `}
          </div>
        `;
      }

      Utils.refreshIcons();
    },

    handleRecordPayment() {
      const org = App.API.getActiveOrg();
      const customer = App.API.getCustomerById(this.selectedCustomerId);
      const amount = Utils.fromCents(Utils.toCents(document.getElementById('pay-amount').value));
      const method = document.getElementById('pay-method').value;
      const date = document.getElementById('pay-date').value || Utils.getTodayISO();
      const reference = document.getElementById('pay-reference').value.trim() || Utils.generateRef('REF');
      const notes = document.getElementById('pay-notes').value.trim();

      if (!customer) {
        Utils.showToast('Please select a customer account.', 'danger');
        return;
      }
      if (amount <= 0) {
        Utils.showToast('Please enter a valid payment amount greater than zero.', 'warning');
        document.getElementById('pay-amount').focus();
        return;
      }

      Utils.confirmDialog({
        title: 'Confirm Payment & Issue Receipt',
        message: `Record payment of ${Utils.formatCurrency(amount, org.currency)} (${method}) from ${customer.businessName}?`,
        confirmText: 'Post Payment & Generate Receipt',
        onConfirm: async () => {
          try {
            const result = await App.API.recordPayment({
              customerId: customer.id,
              invoiceId: this.selectedInvoiceId || undefined,
              amount,
              method,
              date,
              reference,
              notes
            });

            document.getElementById('pay-amount').value = '';
            document.getElementById('pay-reference').value = Utils.generateRef('NIP');
            document.getElementById('pay-notes').value = '';
            this.selectedInvoiceId = '';

            this.renderAll();
            Utils.showToast(
              `Payment of ${Utils.formatCurrency(result.payment.amount, org.currency)} recorded. Receipt ${result.payment.receiptNo} generated!`,
              'success',
              'Payment Posted'
            );

            if (App.Modals) {
              App.Modals.showPaymentReceipt(result.payment);
            }
          } catch (err) {
            Utils.showToast(err.message, 'danger', 'Payment Validation Error');
          }
        }
      });
    },

    renderPaymentsTable() {
      const tbody = document.getElementById('payments-history-tbody');
      if (!tbody) return;

      const org = App.API.getActiveOrg();
      let list = [...(org.payments || [])];

      if (this.methodFilter !== 'ALL') {
        list = list.filter(p => p.method === this.methodFilter);
      }

      if (this.searchQuery) {
        const q = this.searchQuery;
        list = list.filter(p =>
          p.receiptNo.toLowerCase().includes(q) ||
          p.customerName.toLowerCase().includes(q) ||
          (p.reference && p.reference.toLowerCase().includes(q)) ||
          (p.invoiceId && p.invoiceId.toLowerCase().includes(q))
        );
      }

      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-center text-secondary" style="padding:28px;">No payment records match your search criteria.</td></tr>`;
        return;
      }

      tbody.innerHTML = list.map(pay => `
        <tr>
          <td>
            <span class="ref-code">${Utils.escapeHtml(pay.receiptNo)}</span>
            <div class="table-cell-sub">Ref: ${Utils.escapeHtml(pay.reference)}</div>
          </td>
          <td>${Utils.formatDate(pay.date)}</td>
          <td>
            <a href="customer-details.html?id=${encodeURIComponent(pay.customerId)}" class="table-cell-primary">
              ${Utils.escapeHtml(pay.customerName)}
            </a>
            <div class="table-cell-sub">Applied: ${Utils.escapeHtml(pay.invoiceId || 'General Balance')}</div>
          </td>
          <td><span class="badge badge-neutral">${Utils.escapeHtml(pay.method)}</span></td>
          <td class="text-right tabular-nums text-secondary">${Utils.formatCurrency(pay.previousBalance, org.currency)}</td>
          <td class="text-right tabular-nums font-bold text-success">- ${Utils.formatCurrency(pay.amount, org.currency)}</td>
          <td class="text-right tabular-nums font-semibold">${Utils.formatCurrency(pay.remainingBalance, org.currency)}</td>
          <td class="text-right">
            <button type="button" class="btn btn-sm btn-secondary" data-view-receipt="${Utils.escapeHtml(pay.id)}">
              <i data-lucide="printer"></i> Receipt
            </button>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-view-receipt]').forEach(btn => {
        btn.addEventListener('click', () => {
          const pid = btn.getAttribute('data-view-receipt');
          if (App.Modals) App.Modals.showPaymentReceipt(pid);
        });
      });

      Utils.refreshIcons();
    }
  };

  App.Pages.payments = PaymentsPage;
})(window.LedgerApp);


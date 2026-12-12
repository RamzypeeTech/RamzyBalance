/**
 * ==========================================================================
 * Shared Financial Modals Component (js/components/modals.js)
 * Provides Printable Payment Receipt, Printable Invoice View,
 * Ledger Transaction Detail View, and Adjustment/Reversal Workflow Modal.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const Modals = {
    ensureModalRoot() {
      let root = document.getElementById('shared-financial-modal');
      if (!root) {
        root = document.createElement('div');
        root.id = 'shared-financial-modal';
        root.className = 'modal-backdrop';
        document.body.appendChild(root);
      }
      return root;
    },

    close() {
      const root = document.getElementById('shared-financial-modal');
      if (root) root.classList.remove('open');
    },

    /* ----------------------------------------------------------------------
       1. Official Payment Receipt Modal (With Print Support)
       ---------------------------------------------------------------------- */
    showPaymentReceipt(paymentIdOrObj) {
      const org = App.API.getActiveOrg();
      const payment = typeof paymentIdOrObj === 'string'
        ? org.payments.find(p => p.id === paymentIdOrObj || p.receiptNo === paymentIdOrObj)
        : paymentIdOrObj;

      if (!payment) {
        Utils.showToast('Payment receipt record not found.', 'warning');
        return;
      }

      const customer = org.customers.find(c => c.id === payment.customerId) || {};
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      const paidBranding = ['basic', 'pro'].includes(subscription.plan_id) && subscription.status === 'active';
      const root = this.ensureModalRoot();

      root.innerHTML = `
        <div class="modal-dialog modal-lg" role="dialog" aria-modal="true">
          <div class="modal-header no-print">
            <h3 class="modal-title">
              <i data-lucide="CheckCircle2" style="color:var(--color-success);"></i>
              Official Payment Receipt — ${Utils.escapeHtml(payment.receiptNo)}
            </h3>
            <button type="button" class="modal-close-btn" id="shared-modal-close">&times;</button>
          </div>
          <div class="modal-body">
            <div class="receipt-paper printable-document">
              <div class="receipt-header">
                <div>
                  ${paidBranding && org.logoData ? `<img src="${Utils.escapeHtml(org.logoData)}" alt="${Utils.escapeHtml(org.name)} logo" style="max-width:150px;max-height:70px;object-fit:contain;margin-bottom:8px;" />` : ''}
                  <div style="font-size:18px; font-weight:700; color:var(--color-primary);">${Utils.escapeHtml(org.name)}</div>
                  <div style="font-size:12px; color:var(--color-text-secondary); margin-top:2px;">${Utils.escapeHtml(org.address)}</div>
                  <div style="font-size:12px; color:var(--color-text-secondary);">Tel: ${Utils.escapeHtml(org.phone)} &bull; ${Utils.escapeHtml(org.email)}</div>
                  <div style="font-size:11px; color:var(--color-text-muted); margin-top:2px;">Tax / Reg ID: ${Utils.escapeHtml(org.taxId || 'Verified Merchant')}</div>
                  ${paidBranding && (org.settings.bankName || org.settings.bankAccountNumber) ? `<div style="font-size:11px; color:var(--color-text-secondary); margin-top:4px;">Bank: ${Utils.escapeHtml(org.settings.bankName || '')} &bull; ${Utils.escapeHtml(org.settings.bankAccountName || '')} &bull; ${Utils.escapeHtml(org.settings.bankAccountNumber || '')}</div>` : ''}
                </div>
                <div style="text-align:right;">
                  <span class="badge badge-success" style="font-size:12px; padding:4px 12px;">PAYMENT CONFIRMED</span>
                  <div style="margin-top:8px; font-family:var(--font-mono); font-size:14px; font-weight:700; color:var(--color-primary);">
                    ${Utils.escapeHtml(payment.receiptNo)}
                  </div>
                  <div style="font-size:12px; color:var(--color-text-secondary);">Date: ${Utils.formatDate(payment.date)}</div>
                </div>
              </div>

              <div class="grid-2-col" style="gap:16px; margin-bottom:20px; background:var(--color-surface-muted); padding:14px; border-radius:var(--radius-md); border:1px solid var(--color-border);">
                <div>
                  <div class="text-xs font-semibold text-secondary" style="text-transform:uppercase;">Received From (Customer)</div>
                  <div class="font-bold text-main" style="font-size:15px; margin-top:2px;">${Utils.escapeHtml(payment.customerName)}</div>
                  <div class="text-xs text-secondary">${Utils.escapeHtml(customer.fullName || '')} &bull; ${Utils.escapeHtml(customer.phone || '')}</div>
                  <div class="text-xs text-secondary">${Utils.escapeHtml(customer.address || '')}</div>
                </div>
                <div>
                  <div class="text-xs font-semibold text-secondary" style="text-transform:uppercase;">Payment Allocation Details</div>
                  <div class="text-sm" style="margin-top:2px;"><strong>Method:</strong> ${Utils.escapeHtml(payment.method)}</div>
                  <div class="text-sm"><strong>Bank/POS Ref:</strong> <span class="ref-code">${Utils.escapeHtml(payment.reference)}</span></div>
                  <div class="text-sm"><strong>Applied To:</strong> ${Utils.escapeHtml(payment.invoiceId || 'General Credit Account')}</div>
                </div>
              </div>

              <div style="margin-bottom:20px;">
                <div class="receipt-row">
                  <span class="text-secondary">Previous Outstanding Balance</span>
                  <span class="tabular-nums font-semibold">${Utils.formatCurrency(payment.previousBalance, org.currency)}</span>
                </div>
                <div class="receipt-row" style="background:var(--color-success-bg); padding:10px 12px; border-radius:var(--radius-sm);">
                  <span class="font-bold text-success">Amount Received (${Utils.escapeHtml(payment.method)})</span>
                  <span class="tabular-nums font-bold text-success" style="font-size:16px;">- ${Utils.formatCurrency(payment.amount, org.currency)}</span>
                </div>
                <div class="receipt-row total-row">
                  <span>Remaining Account Balance</span>
                  <span class="tabular-nums">${Utils.formatCurrency(payment.remainingBalance, org.currency)}</span>
                </div>
              </div>

              <div style="display:flex; justify-content:space-between; align-items:flex-end; flex-wrap:wrap; gap:16px; padding-top:12px; font-size:12px; color:var(--color-text-secondary);">
                <div>
                  <div><strong>Notes:</strong> ${Utils.escapeHtml(payment.notes || 'Posted to immutable customer credit ledger.')}</div>
                  <div style="margin-top:4px;">Recorded by: <strong>${Utils.escapeHtml(payment.recordedBy || org.ownerName)}</strong></div>
                  ${!paidBranding ? '<div style="margin-top:6px;font-size:10px;">Generated by RamzyBalance</div>' : ''}
                </div>
                <div style="text-align:right;">
                  <div style="border-top:1px solid var(--color-border-strong); padding-top:4px; min-width:160px;">Authorized Cashier Signature</div>
                </div>
              </div>
            </div>
          </div>
          <div class="modal-footer modal-footer-actions no-print">
            <button type="button" class="btn btn-secondary" id="shared-modal-cancel">Close</button>
            ${paidBranding ? '<button type="button" class="btn btn-outline" id="shared-modal-whatsapp"><i data-lucide="message-circle"></i> WhatsApp Receipt</button>' : ''}
            <button type="button" class="btn btn-primary" id="shared-modal-print">
              <i data-lucide="printer"></i> Print Official Receipt
            </button>
          </div>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#shared-modal-close').addEventListener('click', () => this.close());
      root.querySelector('#shared-modal-cancel').addEventListener('click', () => this.close());
      root.querySelector('#shared-modal-print').addEventListener('click', () => Utils.printModal());
      const whatsappButton = root.querySelector('#shared-modal-whatsapp');
      if (whatsappButton) whatsappButton.addEventListener('click', () => {
        const digits = String(customer.phone || '').replace(/\D/g, '');
        if (!digits) return Utils.showToast('Add a customer phone number before opening WhatsApp.', 'warning');
        const phone = String(customer.phone || '').trim().startsWith('+') ? digits : digits.startsWith('0') ? `234${digits.slice(1)}` : digits.length === 10 ? `234${digits}` : digits;
        const message = `Hello ${customer.fullName || payment.customerName}, your payment receipt ${payment.receiptNo} from ${org.name}:\nAmount received: ${Utils.formatCurrency(payment.amount, org.currency)}\nPrevious balance: ${Utils.formatCurrency(payment.previousBalance, org.currency)}\nBalance remaining: ${Utils.formatCurrency(payment.remainingBalance, org.currency)}\nDate: ${payment.date}\nThank you.`;
        window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
      });
    },

    /* ----------------------------------------------------------------------
       2. Printable Invoice Detail Modal
       ---------------------------------------------------------------------- */
    showInvoiceDetails(invoiceIdOrObj) {
      const org = App.API.getActiveOrg();
      const invoice = typeof invoiceIdOrObj === 'string'
        ? org.invoices.find(i => i.id === invoiceIdOrObj)
        : invoiceIdOrObj;

      if (!invoice) {
        Utils.showToast('Invoice record not found.', 'warning');
        return;
      }

      const customer = org.customers.find(c => c.id === invoice.customerId) || {};
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      const paidBranding = ['basic', 'pro'].includes(subscription.plan_id) && subscription.status === 'active';
      const root = this.ensureModalRoot();

      const rowsHtml = (invoice.items || []).map((item, idx) => {
        const sub = Utils.safeMultiply(item.qty, item.unitPrice);
        return `
          <tr>
            <td>${idx + 1}</td>
            <td class="font-medium">${Utils.escapeHtml(item.description)}</td>
            <td class="text-right tabular-nums">${item.qty}</td>
            <td class="text-right tabular-nums">${Utils.formatCurrency(item.unitPrice, org.currency)}</td>
            <td class="text-right tabular-nums font-semibold">${Utils.formatCurrency(sub, org.currency)}</td>
          </tr>
        `;
      }).join('');

      root.innerHTML = `
        <div class="modal-dialog modal-lg" role="dialog" aria-modal="true">
          <div class="modal-header no-print">
            <h3 class="modal-title">
              <i data-lucide="file-text"></i>
              Wholesale Credit Invoice — ${Utils.escapeHtml(invoice.id)}
            </h3>
            <button type="button" class="modal-close-btn" id="inv-modal-close">&times;</button>
          </div>
          <div class="modal-body">
            <div class="receipt-paper printable-document">
              <div class="receipt-header">
                <div>
                  ${paidBranding && org.logoData ? `<img src="${Utils.escapeHtml(org.logoData)}" alt="${Utils.escapeHtml(org.name)} logo" style="max-width:150px;max-height:70px;object-fit:contain;margin-bottom:8px;" />` : ''}
                  <div style="font-size:19px; font-weight:700; color:var(--color-primary);">${Utils.escapeHtml(org.name)}</div>
                  <div style="font-size:12px; color:var(--color-text-secondary);">${Utils.escapeHtml(org.address)}</div>
                  <div style="font-size:12px; color:var(--color-text-secondary);">Tel: ${Utils.escapeHtml(org.phone)} &bull; ${Utils.escapeHtml(org.email)}</div>
                  ${paidBranding && (org.settings.bankName || org.settings.bankAccountNumber) ? `<div style="font-size:11px; color:var(--color-text-secondary); margin-top:4px;">Bank: ${Utils.escapeHtml(org.settings.bankName || '')} &bull; ${Utils.escapeHtml(org.settings.bankAccountName || '')} &bull; ${Utils.escapeHtml(org.settings.bankAccountNumber || '')}</div>` : ''}
                </div>
                <div style="text-align:right;">
                  ${Utils.getStatusBadge(invoice.status)}
                  <div style="font-family:var(--font-mono); font-size:16px; font-weight:700; color:var(--color-primary); margin-top:6px;">
                    ${Utils.escapeHtml(invoice.id)}
                  </div>
                  <div class="text-xs text-secondary">Sale Ref: ${Utils.escapeHtml(invoice.saleRef || '—')}</div>
                </div>
              </div>

              <div class="grid-2-col" style="gap:16px; margin-bottom:20px; background:var(--color-surface-muted); padding:14px; border-radius:var(--radius-md); border:1px solid var(--color-border);">
                <div>
                  <div class="text-xs font-semibold text-secondary" style="text-transform:uppercase;">Billed To Customer</div>
                  <div class="font-bold text-main" style="font-size:15px; margin-top:2px;">${Utils.escapeHtml(invoice.customerName)}</div>
                  <div class="text-xs text-secondary">${Utils.escapeHtml(customer.fullName || '')} &bull; ${Utils.escapeHtml(customer.phone || '')}</div>
                  <div class="text-xs text-secondary">${Utils.escapeHtml(customer.address || '')}</div>
                </div>
                <div style="text-align:right;">
                  <div class="text-sm"><strong>Issue Date:</strong> ${Utils.formatDate(invoice.issueDate)}</div>
                  <div class="text-sm"><strong>Due Date:</strong> <span class="font-semibold ${invoice.status === 'Overdue' ? 'text-danger' : ''}">${Utils.formatDate(invoice.dueDate)}</span></div>
                  <div class="text-sm"><strong>Credit Terms:</strong> Net ${customer.creditTerms || org.settings.defaultCreditTerms} Days</div>
                </div>
              </div>

              <div class="table-responsive" style="margin-bottom:20px; border:1px solid var(--color-border); border-radius:var(--radius-md);">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th style="width:40px;">#</th>
                      <th>Item / Product Description</th>
                      <th class="text-right">Qty</th>
                      <th class="text-right">Unit Price</th>
                      <th class="text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${rowsHtml}
                  </tbody>
                </table>
              </div>

              <div style="max-width:340px; margin-left:auto;">
                <div class="receipt-row">
                  <span class="text-secondary">Invoice Total</span>
                  <span class="tabular-nums font-bold">${Utils.formatCurrency(invoice.totalAmount, org.currency)}</span>
                </div>
                <div class="receipt-row">
                  <span class="text-secondary">Amount Paid to Date</span>
                  <span class="tabular-nums font-semibold text-success">${Utils.formatCurrency(invoice.amountPaid, org.currency)}</span>
                </div>
                <div class="receipt-row total-row">
                  <span>Balance Due</span>
                  <span class="tabular-nums ${invoice.remainingBalance > 0 ? 'text-danger' : 'text-success'}">${Utils.formatCurrency(invoice.remainingBalance, org.currency)}</span>
                </div>
              </div>

              <div style="margin-top:20px; padding-top:12px; border-top:1px solid var(--color-border); font-size:12px; color:var(--color-text-secondary);">
                <strong>Terms &amp; Notes:</strong> ${Utils.escapeHtml(invoice.notes || org.settings.invoiceFooterNote)}
                ${!paidBranding ? '<div style="margin-top:6px;font-size:10px;">Generated by RamzyBalance</div>' : ''}
              </div>
            </div>
          </div>
          <div class="modal-footer modal-footer-actions no-print">
            <button type="button" class="btn btn-secondary" id="inv-modal-cancel">Close</button>
            <button type="button" class="btn btn-outline" id="inv-modal-csv">
              <i data-lucide="download"></i> Download CSV
            </button>
            <button type="button" class="btn btn-primary" id="inv-modal-print">
              <i data-lucide="printer"></i> Print / Save PDF
            </button>
          </div>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#inv-modal-close').addEventListener('click', () => this.close());
      root.querySelector('#inv-modal-cancel').addEventListener('click', () => this.close());
      root.querySelector('#inv-modal-print').addEventListener('click', () => Utils.printModal());
      root.querySelector('#inv-modal-csv').addEventListener('click', () => {
        const headers = ['Invoice ID', 'Customer', 'Issue Date', 'Due Date', 'Item Description', 'Qty', 'Unit Price', 'Line Total'];
        const rows = (invoice.items || []).map(i => [
          invoice.id,
          invoice.customerName,
          invoice.issueDate,
          invoice.dueDate,
          i.description,
          i.qty,
          i.unitPrice,
          Utils.safeMultiply(i.qty, i.unitPrice)
        ]);
        Utils.exportToCSV(`${invoice.id}.csv`, headers, rows);
      });
    },

    /* ----------------------------------------------------------------------
       3. Immutable Ledger Transaction Details & Reversal Trigger Modal
       ---------------------------------------------------------------------- */
    showTransactionDetails(txnId, onOpenReversal) {
      const org = App.API.getActiveOrg();
      const txn = org.transactions.find(t => t.id === txnId || t.reference === txnId);
      if (!txn) {
        Utils.showToast('Ledger transaction not found.', 'warning');
        return;
      }

      const root = this.ensureModalRoot();
      root.innerHTML = `
        <div class="modal-dialog" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3 class="modal-title">
              <i data-lucide="shield-check" style="color:var(--color-accent);"></i>
              Ledger Entry Audit — ${Utils.escapeHtml(txn.id)}
            </h3>
            <button type="button" class="modal-close-btn" id="txn-modal-close">&times;</button>
          </div>
          <div class="modal-body">
            <div class="alert-banner alert-info mb-4">
              <i data-lucide="lock"></i>
              <div class="alert-content">
                <div class="alert-title">Immutable Financial Record</div>
                <div class="alert-desc">Posted ledger transactions cannot be edited or deleted directly. Corrections require an auditable compensating adjustment entry.</div>
              </div>
            </div>

            <div class="verifier-stat-list">
              <div class="verifier-stat-row">
                <span class="text-secondary">Transaction ID</span>
                <span class="ref-code">${Utils.escapeHtml(txn.id)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Source Document Ref</span>
                <span class="ref-code">${Utils.escapeHtml(txn.reference)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Posting Date</span>
                <span class="font-medium">${Utils.formatDate(txn.date)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Customer Account</span>
                <span class="font-semibold">${Utils.escapeHtml(txn.customerName)} (${Utils.escapeHtml(txn.customerId)})</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Transaction Type</span>
                <span>${Utils.getStatusBadge(txn.type)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Debit (Receivable Increase)</span>
                <span class="debit-cell">${txn.debit > 0 ? Utils.formatCurrency(txn.debit, org.currency) : '—'}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Credit (Balance Reduction)</span>
                <span class="credit-cell">${txn.credit > 0 ? Utils.formatCurrency(txn.credit, org.currency) : '—'}</span>
              </div>
              <div class="verifier-stat-row highlight-row">
                <span>Ledger Running Balance After Entry</span>
                <span class="tabular-nums">${Utils.formatCurrency(txn.runningBalance, org.currency)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Narrative / Description</span>
                <span style="text-align:right; max-width:65%;">${Utils.escapeHtml(txn.description)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Posted By</span>
                <span class="font-medium">${Utils.escapeHtml(txn.recordedBy || org.ownerName)}</span>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="txn-modal-cancel">Close</button>
            <button type="button" class="btn btn-danger-outline" id="txn-modal-reverse">
              <i data-lucide="rotate-ccw"></i> Post Adjustment / Reversal
            </button>
          </div>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#txn-modal-close').addEventListener('click', () => this.close());
      root.querySelector('#txn-modal-cancel').addEventListener('click', () => this.close());
      root.querySelector('#txn-modal-reverse').addEventListener('click', () => {
        this.close();
        if (typeof onOpenReversal === 'function') {
          onOpenReversal(txn);
        } else {
          window.location.href = Utils.resolvePath(`pages/transactions.html?reverse=${encodeURIComponent(txn.id)}`);
        }
      });
    },

    /* ----------------------------------------------------------------------
       4. DRF Payment Gateway Checkout & Backend Verification Modal
       ---------------------------------------------------------------------- */
    async openSubscriptionCheckoutModal(options = {}) {
      try {
        App.API.assertCanManageSubscription();
      } catch (permErr) {
        Utils.showToast(permErr.message, 'danger', 'Administrator Role Required');
        return;
      }

      const planId = options.planId || 'pro';
      const actionType = options.actionType || 'subscribe';
      const org = App.API.getActiveOrg();
      if (App.API.loadSubscriptionPlans) await App.API.loadSubscriptionPlans().catch(() => null);
      const plans = App.API.getSubscriptionPlans();
      const targetPlan = plans.find(p => p.id === planId);
      if (!targetPlan || targetPlan.id === 'trial') {
        Utils.showToast('That paid subscription plan is not available.', 'danger', 'Plan Unavailable');
        return;
      }
      const customerCapacity = targetPlan.unlimited || targetPlan.customer_limit === null
        ? 'Unlimited customer capacity' : `Up to ${targetPlan.customer_limit} active customers`;
      const testModeAvailable = targetPlan.test_mode_available === true && planId === 'pro';

      const root = this.ensureModalRoot();
      root.innerHTML = `
        <div class="modal-dialog modal-lg" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3 class="modal-title">
              <i data-lucide="credit-card" style="color:var(--color-secondary);"></i>
              Subscription Billing Request — ${Utils.escapeHtml(targetPlan.name)} Plan
            </h3>
            <button type="button" class="modal-close-btn" id="sub-chk-close">&times;</button>
          </div>
          <form id="sub-checkout-form" novalidate>
            <div class="modal-body">
              <div class="alert-banner alert-info mb-4"><i data-lucide="shield-check"></i><div class="alert-content"><div class="alert-title">${testModeAvailable ? 'Local Pro test access · no payment' : 'Secure payment by Paystack'}</div><div class="alert-desc">${testModeAvailable ? 'Developer testing is enabled. This grants Pro features for 30 days, records no revenue, does not save card details, and will not renew.' : 'Pay with a card or choose Paystack bank transfer. Your plan activates only after the payment is verified on the server. Card renewals may be enabled when Paystack returns a reusable authorization.'}</div></div></div>

              <div class="verifier-stat-list mb-4">
                <div class="verifier-stat-row">
                  <span class="text-secondary">Organization Tenant</span>
                  <span class="font-bold">${Utils.escapeHtml(org.name)}</span>
                </div>
                <div class="verifier-stat-row">
                  <span class="text-secondary">Selected Subscription Plan</span>
                  <span class="badge badge-navy">${Utils.escapeHtml(targetPlan.name)} Plan · ${Utils.escapeHtml(customerCapacity)}</span>
                </div>
                <div class="verifier-stat-row">
                  <span class="text-secondary">Billing Interval</span>
                  <span class="font-semibold">Monthly billing</span>
                </div>
                <div class="verifier-stat-row highlight-row">
                  <span>Monthly Subscription Amount (NGN)</span>
                  <span class="tabular-nums text-primary" style="font-size:18px;">${Utils.formatCurrency(targetPlan.price, 'NGN')} / month</span>
                </div>
              </div>

              <div class="form-group mb-4">
                <label for="sub-chk-method" class="form-label">
                  <span>${testModeAvailable ? 'Test access' : 'Preferred Payment Channel'}</span>
                </label>
                <select id="sub-chk-method" class="form-select" required>
                  <option value="${testModeAvailable ? 'Local test access' : 'Card via Paystack'}" selected>${testModeAvailable ? 'No payment · local testing only' : 'Card via Paystack'}</option>
                  ${!testModeAvailable ? '<option value="Bank transfer via Paystack">Bank transfer via Paystack</option>' : ''}
                </select>
              </div>

              <div style="background:var(--color-surface-muted); padding:12px 14px; border-radius:var(--radius-md); border:1px solid var(--color-border-strong);">
                <label class="flex items-start gap-2 text-xs font-medium" style="cursor:pointer;">
                  <input type="checkbox" id="sub-chk-authorize" checked style="margin-top:2px; width:16px; height:16px; accent-color:var(--color-secondary);" required />
                  <span>
                    ${testModeAvailable ? 'I understand this is temporary developer test access with no charge or auto-renewal.' : `I authorize Paystack to process ${Utils.formatCurrency(targetPlan.price, 'NGN')} for the <strong>${Utils.escapeHtml(targetPlan.name)} Plan</strong>. Card checkout supports Visa, Mastercard, and Verve; bank transfer is also available. Card renewal is enabled only when Paystack returns a reusable authorization.`}
                  </span>
                </label>
              </div>
            </div>

            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" id="sub-chk-cancel">Cancel</button>
              <button type="submit" class="btn btn-primary" id="sub-chk-submit">
                <i data-lucide="${testModeAvailable ? 'flask-conical' : 'credit-card'}"></i> ${testModeAvailable ? 'Enable 30-Day Pro Test Access' : `Continue to Paystack (${Utils.formatCurrency(targetPlan.price, 'NGN')})`}
              </button>
            </div>
          </form>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#sub-chk-close').onclick = () => this.close();
      root.querySelector('#sub-chk-cancel').onclick = () => this.close();

      const form = root.querySelector('#sub-checkout-form');
      form.onsubmit = async (e) => {
        e.preventDefault();
        const authChk = document.getElementById('sub-chk-authorize');
        if (!authChk || !authChk.checked) {
          Utils.showToast('Please check the explicit payment authorization box to proceed.', 'warning');
          return;
        }
        const method = document.getElementById('sub-chk-method').value;
        const submitBtn = document.getElementById('sub-chk-submit');
        if (submitBtn) {
          submitBtn.disabled = true;
            submitBtn.innerHTML = testModeAvailable ? 'Enabling test access...' : 'Connecting to Paystack...';
        }

        try {
          const initSession = await App.API.initializeGatewayPayment({
            planId: targetPlan.id,
            actionType,
            paymentMethod: method
          });
          if (initSession.test_mode) {
            const activeOrg = App.API.getActiveOrg();
            if (activeOrg) activeOrg.subscription = { ...activeOrg.subscription, ...initSession.subscription };
            if (App.API.syncFromBackend) await App.API.syncFromBackend().catch(() => null);
            this.close();
            window.dispatchEvent(new CustomEvent('ledger:subscription-changed', { detail: { orgId: activeOrg?.id } }));
            Utils.showToast(initSession.detail, 'success', 'Pro Test Access Enabled');
            if (typeof options.onSuccess === 'function') options.onSuccess(initSession);
            return;
          }
          if (!initSession.checkout_url) throw new Error('Paystack did not return a checkout link.');
          window.location.assign(initSession.checkout_url);
        } catch (err) {
          if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = testModeAvailable ? 'Enable 30-Day Pro Test Access' : 'Continue to Paystack'; }
          Utils.showToast(err.message, 'danger', 'Billing Request Failed');
        }
      };
    },

    /* ----------------------------------------------------------------------
       5. Printable SaaS Subscription Receipt / Invoice Modal
       ---------------------------------------------------------------------- */
    showSubscriptionReceiptModal(recordOrId) {
      const org = App.API.getActiveOrg();
      const history = App.API.getBillingHistory('ALL');
      const record = typeof recordOrId === 'string'
        ? history.find(r => r.id === recordOrId || r.reference === recordOrId || r.invoiceNo === recordOrId)
        : recordOrId;

      if (!record) {
        Utils.showToast('Subscription billing receipt not found.', 'warning');
        return;
      }

      const root = this.ensureModalRoot();
      root.innerHTML = `
        <div class="modal-dialog modal-lg" role="dialog" aria-modal="true">
          <div class="modal-header no-print">
            <h3 class="modal-title">
              <i data-lucide="receipt" style="color:var(--color-accent);"></i>
              SaaS Billing ${record.status === 'Successful' ? 'Receipt' : 'Record'} — ${Utils.escapeHtml(record.invoiceNo || record.reference)}
            </h3>
            <button type="button" class="modal-close-btn" id="sub-rcp-close">&times;</button>
          </div>
          <div class="modal-body">
            <div class="receipt-paper printable-document">
              <div class="receipt-header">
                <div>
                  <div style="font-size:18px; font-weight:800; color:var(--color-primary);">RamzyBalance Financial Technologies</div>
                  <div style="font-size:12px; color:var(--color-text-secondary); margin-top:2px;">Multi-Tenant Wholesale Ledger &amp; Credit Management SaaS</div>
                  <div style="font-size:12px; color:var(--color-text-secondary);">billing@ramzybalance.com &bull; Lagos &bull; Nairobi &bull; Accra</div>
                </div>
                <div style="text-align:right;">
                  ${Utils.getStatusBadge(record.status)}
                  <div style="margin-top:8px; font-family:var(--font-mono); font-size:14px; font-weight:700; color:var(--color-primary);">
                    ${Utils.escapeHtml(record.invoiceNo || record.id)}
                  </div>
                  <div style="font-size:12px; color:var(--color-text-secondary);">Date: ${Utils.formatDate(record.date)}</div>
                </div>
              </div>

              <div class="grid-2-col" style="gap:16px; margin-bottom:20px; background:var(--color-surface-muted); padding:14px; border-radius:var(--radius-md); border:1px solid var(--color-border);">
                <div>
                  <div class="text-xs font-semibold text-secondary" style="text-transform:uppercase;">Billed Organization Tenant</div>
                  <div class="font-bold text-main" style="font-size:15px; margin-top:2px;">${Utils.escapeHtml(org.name)}</div>
                  <div class="text-xs text-secondary">${Utils.escapeHtml(org.ownerName)} &bull; ${Utils.escapeHtml(org.email)}</div>
                  <div class="text-xs text-secondary">${Utils.escapeHtml(org.address)}</div>
                </div>
                <div>
                  <div class="text-xs font-semibold text-secondary" style="text-transform:uppercase;">Billing Verification Status</div>
                  <div class="text-sm" style="margin-top:2px;"><strong>Billing Ref:</strong> <span class="ref-code">${Utils.escapeHtml(record.reference)}</span></div>
                  <div class="text-sm"><strong>Payment Method:</strong> ${Utils.escapeHtml(record.method)}</div>
                  <div class="text-sm"><strong>Billing Period:</strong> ${Utils.escapeHtml(record.period || '30-Day Monthly Cycle')}</div>
                </div>
              </div>

              <div style="margin-bottom:20px;">
                <div class="receipt-row">
                  <span class="text-secondary">Subscription Plan</span>
                  <span class="font-bold">${Utils.escapeHtml(record.plan_name)}</span>
                </div>
                <div class="receipt-row">
                  <span class="text-secondary">Transaction Status</span>
                  <span>${Utils.getStatusBadge(record.status)}</span>
                </div>
                <div class="receipt-row total-row">
                  <span>Total Amount (NGN)</span>
                  <span class="tabular-nums">${Utils.formatCurrency(record.amount, 'NGN')}</span>
                </div>
              </div>

              <div style="font-size:12px; color:var(--color-text-secondary); padding-top:8px; border-top:1px dashed var(--color-border);">
                ${record.status === 'Successful' ? 'Payment status recorded by the subscription service.' : 'This is a billing record, not proof of payment. A receipt is issued only after verified payment.'}
              </div>
            </div>
          </div>
          <div class="modal-footer no-print">
            <button type="button" class="btn btn-secondary" id="sub-rcp-cancel">Close</button>
            <button type="button" class="btn btn-primary" id="sub-rcp-print">
              <i data-lucide="printer"></i> ${record.status === 'Successful' ? 'Print SaaS Receipt' : 'Print Billing Record'}
            </button>
          </div>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#sub-rcp-close').onclick = () => this.close();
      root.querySelector('#sub-rcp-cancel').onclick = () => this.close();
      root.querySelector('#sub-rcp-print').onclick = () => Utils.printModal();
    }
  };

  App.Modals = Modals;
})(window.LedgerApp);


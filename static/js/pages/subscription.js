/**
 * ============================================================================
 * RamzyBalance — Subscription & Billing Dashboard Controller (js/pages/subscription.js)
 * ============================================================================
 * Displays Current Plan, Subscription Status, Monthly Price (₦), Next Billing Date,
 * Trial Start/Expiration Date, Remaining Trial Days, Payment Status, Subscription
 * Start/Renewal Dates, Customer Usage Progress Bar (80%/90%/100% alerts),
 * Action Buttons (Upgrade, Downgrade, Renew, Cancel, Update Payment Method,
 * View Billing History), and DRF Backend Endpoint Readiness.
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const SubscriptionPage = {
    init() {
      this.renderSubscriptionDashboard();
      const params = new URLSearchParams(window.location.search);
      const reference = params.get('reference') || params.get('trxref');
      if (reference) {
        App.API.verifyGatewayPayment(reference).then(result => {
          Utils.showToast(result.status === 'Successful' ? 'Paystack confirmed your payment. Your plan is active.' : 'Payment is still being confirmed by Paystack.', result.status === 'Successful' ? 'success' : 'info');
          this.renderSubscriptionDashboard();
        }).catch(error => Utils.showToast(error.message, 'danger', 'Payment verification failed'))
          .finally(() => { window.history.replaceState({}, document.title, window.location.pathname); });
      }

      window.addEventListener('ledger:tenant-changed', () => this.renderSubscriptionDashboard());
      window.addEventListener('ledger:subscription-changed', () => this.renderSubscriptionDashboard());
    },

    renderSubscriptionDashboard() {
      const sub = App.API.getCurrentSubscription();
      const canManage = App.API.canManageSubscription();
      const session = App.API.getSession();
      const history = App.API.getBillingHistory('ALL');

      this.renderRoleNotice(canManage, session);
      this.renderKpiCards(sub);
      this.renderSubscriptionDetails(sub, canManage);
      this.renderUsageSection(sub);
      this.renderPaymentMethodSection(sub, canManage);
      this.renderRecentBillingTable(history.slice(0, 5));

      Utils.refreshIcons();
    },

    renderRoleNotice(canManage, session) {
      const el = document.getElementById('subscription-role-notice');
      if (!el) return;

      if (canManage) {
        el.innerHTML = '';
        return;
      }

      el.innerHTML = `
        <div class="alert-banner alert-warning mb-4">
          <i data-lucide="shield-alert"></i>
          <div class="alert-content">
            <div class="alert-title">Read-Only Billing Access (${Utils.escapeHtml(session ? session.role : 'Staff')})</div>
            <div class="alert-desc">
              Only Organization Owners and Administrators can upgrade, downgrade, renew, or cancel subscriptions. Contact your organization administrator to modify billing settings.
            </div>
          </div>
        </div>
      `;
    },

    renderKpiCards(sub) {
      const grid = document.getElementById('subscription-kpi-grid');
      if (!grid) return;

      const isTrial = sub.plan_id === 'trial';
      const u = sub.usage;

      const statusBadge = {
        trialing: `<span class="badge badge-info"><span class="badge-dot"></span>Active Free Trial</span>`,
        active: `<span class="badge badge-success"><span class="badge-dot"></span>Active Subscription</span>`,
        expired: `<span class="badge badge-danger"><span class="badge-dot"></span>Expired</span>`,
        cancelled: `<span class="badge badge-warning"><span class="badge-dot"></span>Cancelled</span>`
      }[sub.status] || `<span class="badge badge-neutral">${Utils.escapeHtml(sub.status)}</span>`;

      const billingOrTrialTitle = isTrial ? 'Remaining Trial Days' : 'Next Billing Date';
      const billingOrTrialVal = isTrial
        ? `${sub.remaining_trial_days} Days`
        : sub.next_billing_date
          ? Utils.formatDate(sub.next_billing_date)
          : 'Not Scheduled';
      const billingOrTrialSub = isTrial
        ? `Expires ${Utils.formatDate(sub.trial_expires_at || sub.expires_at)}`
        : `Payment Status: ${sub.payment_status}`;
      const customerCapacity = u.unlimited ? 'Unlimited' : u.limit;
      const capacityReached = !u.unlimited && u.used >= u.limit;

      grid.innerHTML = `
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Current Subscription Plan</div>
              <div class="kpi-value mt-1">${Utils.escapeHtml(sub.plan_name)} Plan</div>
            </div>
            <div class="kpi-icon-box kpi-icon-navy"><i data-lucide="award"></i></div>
          </div>
          <div class="kpi-footer">
            ${statusBadge}
            <span>Multi-Tenant Tier</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Monthly Subscription Price</div>
              <div class="kpi-value mt-1">${sub.price > 0 ? Utils.formatCurrency(sub.price, 'NGN', false) : '₦0'}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-teal"><i data-lucide="banknote"></i></div>
          </div>
          <div class="kpi-footer">
            <span class="badge badge-neutral">${isTrial ? '30-Day Free Trial' : 'Per Month (NGN)'}</span>
            <span>No Hidden Fees</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Customer Capacity Usage</div>
              <div class="kpi-value mt-1">${u.used} / ${customerCapacity}</div>
            </div>
            <div class="kpi-icon-box ${capacityReached ? 'kpi-icon-danger' : (!u.unlimited && u.percent >= 80) ? 'kpi-icon-amber' : 'kpi-icon-blue'}">
              <i data-lucide="users"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span class="font-semibold ${capacityReached ? 'text-danger' : 'text-teal'}">${u.unlimited ? 'No customer cap' : `${u.percent}% Used`}</span>
            <span>${u.unlimited ? 'Unlimited capacity' : `${u.remaining} slots remaining`}</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">${billingOrTrialTitle}</div>
              <div class="kpi-value mt-1" style="font-size:1.35rem;">${billingOrTrialVal}</div>
            </div>
            <div class="kpi-icon-box ${sub.status === 'expired' ? 'kpi-icon-danger' : 'kpi-icon-amber'}">
              <i data-lucide="calendar-clock"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span>${Utils.escapeHtml(billingOrTrialSub)}</span>
          </div>
        </article>
      `;
    },

    renderSubscriptionDetails(sub, canManage) {
      const body = document.getElementById('subscription-details-body');
      const badgeEl = document.getElementById('sub-overview-badge');
      if (!body) return;

      if (badgeEl) {
        const map = {
          trialing: `<span class="badge badge-info"><span class="badge-dot"></span>Free Trial (${sub.remaining_trial_days}d remaining)</span>`,
          active: `<span class="badge badge-success"><span class="badge-dot"></span>Active &amp; Paid</span>`,
          expired: `<span class="badge badge-danger"><span class="badge-dot"></span>Subscription Expired</span>`,
          cancelled: `<span class="badge badge-warning"><span class="badge-dot"></span>Subscription Cancelled</span>`
        };
        badgeEl.innerHTML = map[sub.status] || '';
      }

      const disabledAttr = !canManage ? 'disabled title="Only Organization Owners & Administrators can manage subscriptions"' : '';

      body.innerHTML = `
        <div class="form-grid mb-6" style="background:var(--color-surface-muted); padding:18px; border-radius:var(--radius-lg); border:1px solid var(--color-border);">
          <div>
            <div class="text-xs text-secondary uppercase font-semibold">Current Plan</div>
            <div class="text-base font-bold text-primary mt-1">${Utils.escapeHtml(sub.plan_name)} Plan</div>
          </div>
          <div>
            <div class="text-xs text-secondary uppercase font-semibold">Subscription Status</div>
            <div class="text-base font-bold text-primary mt-1" style="text-transform:capitalize;">${Utils.escapeHtml(sub.status)}</div>
          </div>
          <div>
            <div class="text-xs text-secondary uppercase font-semibold">Monthly Price</div>
            <div class="text-base font-mono font-bold text-secondary mt-1">${sub.price > 0 ? `${Utils.formatCurrency(sub.price, 'NGN', false)} / month` : '₦0 (Free Trial)'}</div>
          </div>
          <div>
            <div class="text-xs text-secondary uppercase font-semibold">Payment Status</div>
            <div class="text-base font-semibold text-primary mt-1" style="text-transform:capitalize;">${Utils.escapeHtml(sub.payment_status.replace(/_/g, ' '))}</div>
          </div>
          <div>
            <div class="text-xs text-secondary uppercase font-semibold">Subscription Start Date</div>
            <div class="text-sm font-medium text-primary mt-1">${Utils.formatDate(sub.starts_at)}</div>
          </div>
          <div>
            <div class="text-xs text-secondary uppercase font-semibold">Subscription Renewal Date</div>
            <div class="text-sm font-medium text-primary mt-1">${sub.renewal_date ? Utils.formatDate(sub.renewal_date) : '—'}</div>
          </div>
          <div>
            <div class="text-xs text-secondary uppercase font-semibold">Next Billing Date</div>
            <div class="text-sm font-medium text-primary mt-1">${sub.next_billing_date ? Utils.formatDate(sub.next_billing_date) : 'Requires Plan Selection'}</div>
          </div>
          <div>
            <div class="text-xs text-secondary uppercase font-semibold">Free Trial Window</div>
            <div class="text-sm font-medium text-primary mt-1">
              ${
                sub.trial_starts_at
                  ? `${Utils.formatDate(sub.trial_starts_at)} &rarr; ${Utils.formatDate(sub.trial_expires_at)} (${sub.remaining_trial_days}d left)`
                  : sub.trial_used
                    ? 'Used Previously'
                    : 'Eligible for 30-Day Free Trial'
              }
            </div>
          </div>
        </div>

        <div class="text-xs font-bold uppercase tracking-wider text-secondary mb-3">Subscription Lifecycle Actions</div>
        <div class="flex items-center gap-3 flex-wrap">
          <button type="button" class="btn btn-primary" id="sub-btn-upgrade" ${disabledAttr}>
            <i data-lucide="zap"></i>
            <span>${sub.plan_id === 'pro' && sub.status === 'active' ? 'Compare / Switch Plans' : 'Upgrade to Pro (₦15,000/mo)'}</span>
          </button>

          <button type="button" class="btn btn-secondary" id="sub-btn-downgrade" ${disabledAttr} ${sub.plan_id === 'basic' && sub.status === 'active' ? 'disabled' : ''}>
            <i data-lucide="arrow-down-circle"></i>
            <span>Downgrade to Basic (${Utils.formatCurrency(7000, 'NGN', false)}/mo)</span>
          </button>

          <button type="button" class="btn btn-teal" id="sub-btn-renew" ${disabledAttr}>
            <i data-lucide="refresh-cw"></i>
            <span>Renew Subscription</span>
          </button>

          ${
            !sub.trial_used && sub.plan_id !== 'trial'
              ? `<button type="button" class="btn btn-secondary" id="sub-btn-activate-trial" ${disabledAttr}>
                  <i data-lucide="sparkles"></i>
                  <span>Activate 30-Day Free Trial</span>
                </button>`
              : ''
          }

          <a href="billing-history.html" class="btn btn-secondary">
            <i data-lucide="receipt"></i>
            <span>View Billing History</span>
          </a>

          <button type="button" class="btn btn-danger-outline" id="sub-btn-cancel" ${disabledAttr} ${sub.status === 'cancelled' || sub.status === 'expired' ? 'disabled' : ''}>
            <i data-lucide="x-circle"></i>
            <span>Cancel Subscription</span>
          </button>
        </div>
      `;

      const upgradeBtn = document.getElementById('sub-btn-upgrade');
      if (upgradeBtn) {
        upgradeBtn.addEventListener('click', () => {
          if (sub.plan_id === 'pro' && sub.status === 'active') {
            window.location.href = 'pricing.html';
            return;
          }
          App.Modals.openSubscriptionCheckoutModal({
            planId: 'pro',
            actionType: 'upgrade',
            onSuccess: () => this.renderSubscriptionDashboard()
          });
        });
      }

      const downgradeBtn = document.getElementById('sub-btn-downgrade');
      if (downgradeBtn) {
        downgradeBtn.addEventListener('click', () => {
          App.Modals.openSubscriptionCheckoutModal({
            planId: 'basic',
            actionType: 'downgrade',
            onSuccess: () => this.renderSubscriptionDashboard()
          });
        });
      }

      const renewBtn = document.getElementById('sub-btn-renew');
      if (renewBtn) {
        renewBtn.addEventListener('click', () => {
          const targetPlan = sub.plan_id === 'trial' ? 'pro' : sub.plan_id;
          App.Modals.openSubscriptionCheckoutModal({
            planId: targetPlan,
            actionType: 'renew',
            onSuccess: () => this.renderSubscriptionDashboard()
          });
        });
      }

      const trialBtn = document.getElementById('sub-btn-activate-trial');
      if (trialBtn) {
        trialBtn.addEventListener('click', () => {
          Utils.confirmDialog({
            title: 'Activate 30-Day Free Trial (₦0)',
            message:
              'Activate your organization\'s one-time 30-day Free Trial with access to the bookkeeping tools listed in pricing and up to 25 active customers?',
            confirmText: 'Activate Free Trial',
            onConfirm: async () => {
              try {
                await App.API.activateFreeTrial();
                Utils.showToast('30-Day Free Trial activated with capacity for 25 active customers.', 'success');
                this.renderSubscriptionDashboard();
              } catch (err) {
                Utils.showToast(err.message, 'danger');
              }
            }
          });
        });
      }

      const cancelBtn = document.getElementById('sub-btn-cancel');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          Utils.confirmDialog({
            title: 'Stop Monthly Renewal',
            message: `Stop Paystack from charging your card for the ${sub.plan_name}? Your paid access and customer limit remain available until ${Utils.formatDate(sub.expires_at)}.`,
            confirmText: 'Stop Monthly Renewal',
            danger: true,
            onConfirm: async () => {
              try {
                await App.API.cancelSubscription('Cancelled by organization administrator via Subscription Dashboard');
                Utils.showToast('Monthly renewal stopped. Your paid access remains until the current period ends.', 'warning');
                this.renderSubscriptionDashboard();
              } catch (err) {
                Utils.showToast(err.message, 'danger');
              }
            }
          });
        });
      }
    },

    renderUsageSection(sub) {
      const body = document.getElementById('subscription-usage-body');
      if (!body) return;

      const u = sub.usage;
      const customerCapacity = u.unlimited ? 'Unlimited' : u.limit;
      const capacityReached = !u.unlimited && u.used >= u.limit;
      let fillClass = '';
      let alertHtml = '';

      if (u.warningLevel === 'expired') {
        alertHtml = `
          <div class="alert-banner alert-danger mt-4">
            <i data-lucide="calendar-x"></i>
            <div class="alert-content">
              <div class="alert-title">Subscription Inactive</div>
              <div class="alert-desc">${Utils.escapeHtml(u.warningMessage)} Existing ledger and customer records remain available. Choose a paid plan to resume adding customers.</div>
              <div class="mt-2"><a href="pricing.html" class="btn btn-xs btn-primary">View Available Plans</a></div>
            </div>
          </div>
        `;
      } else if (u.warningLevel === 'limit_100' || capacityReached) {
        fillClass = 'limit-100';
        alertHtml = `
          <div class="alert-banner alert-danger mt-4">
            <i data-lucide="ban"></i>
            <div class="alert-content">
              <div class="alert-title">100% Customer Limit Reached (${u.used} / ${u.limit})</div>
              <div class="alert-desc">
                ${Utils.escapeHtml(u.warningMessage)}
                <div class="mt-2">
                  <a href="pricing.html" class="btn btn-xs btn-primary">Upgrade Plan Now</a>
                </div>
              </div>
            </div>
          </div>
        `;
      } else if (u.warningLevel === 'warning_90') {
        fillClass = 'warning-90';
        alertHtml = `
          <div class="alert-banner alert-warning mt-4">
            <i data-lucide="alert-triangle"></i>
            <div class="alert-content">
              <div class="alert-title">90% Customer Limit Warning (${u.used} / ${u.limit})</div>
              <div class="alert-desc">
                Only <strong>${u.remaining} customer slots</strong> remain on your ${Utils.escapeHtml(u.plan_name)} Plan. Upgrade to Pro to avoid interruption when onboarding new wholesale buyers.
              </div>
            </div>
          </div>
        `;
      } else if (u.warningLevel === 'warning_80') {
        fillClass = 'warning-80';
        alertHtml = `
          <div class="alert-banner alert-info mt-4">
            <i data-lucide="info"></i>
            <div class="alert-content">
              <div class="alert-title">80% Customer Capacity Notice (${u.used} / ${u.limit})</div>
              <div class="alert-desc">
                Your organization has used ${u.percent}% of its ${Utils.escapeHtml(u.plan_name)} Plan customer allowance (${u.remaining} slots left).
              </div>
            </div>
          </div>
        `;
      } else {
        alertHtml = `
          <div class="text-xs text-secondary mt-3">
            ${u.unlimited
              ? `Your ${Utils.escapeHtml(u.plan_name)} Plan has no customer-count cap.`
              : `Your organization has <strong>${u.remaining} available customer slots</strong> remaining before reaching the ${Utils.escapeHtml(u.plan_name)} Plan limit of ${u.limit} customers.`}
          </div>
        `;
      }

      body.innerHTML = `
        <div class="flex items-center justify-between mb-2">
          <div>
            <span class="text-sm font-bold text-primary">${Utils.escapeHtml(u.plan_name)} Plan:</span>
            <span class="text-sm font-mono font-bold text-secondary ml-1">Customers: ${u.used} / ${customerCapacity}</span>
          </div>
          <span class="badge ${capacityReached ? 'badge-danger' : (!u.unlimited && u.percent >= 80) ? 'badge-warning' : 'badge-success'}">${u.unlimited ? 'Unlimited capacity' : `${u.percent}% Capacity`}</span>
        </div>

        <div class="usage-progress-track" role="progressbar" aria-valuenow="${u.percent}" aria-valuemin="0" aria-valuemax="100">
          <div class="usage-progress-fill ${fillClass}" style="width: ${Math.min(100, u.percent)}%;"></div>
        </div>

        <div class="flex items-center justify-between text-xs text-muted mt-2">
          <span>0 Customers</span>
          ${u.unlimited ? '<span>No customer cap</span>' : `<span>80% Warning (${Math.round(u.limit * 0.8)})</span><span>Max Limit (${u.limit})</span>`}
        </div>

        ${alertHtml}
      `;
    },

    renderPaymentMethodSection(sub, canManage) {
      const body = document.getElementById('subscription-payment-method-body');
      if (!body) return;

      body.innerHTML = `
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <div class="flex items-center gap-3">
            <div class="kpi-icon-box kpi-icon-navy" style="width:42px;height:42px;">
              <i data-lucide="credit-card"></i>
            </div>
            <div>
              <div class="font-semibold text-sm text-primary">${Utils.escapeHtml(sub.payment_method || 'No Payment Method Saved')}</div>
              <div class="text-xs text-secondary">${sub.auto_renew ? 'Paystack monthly auto-debit is enabled. You can turn it off with Stop Monthly Renewal.' : 'Auto-debit is off. Choose Card via Paystack during your next payment to authorize monthly renewal; bank transfer is one-time.'}</div>
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-secondary" id="sub-btn-update-payment" ${!canManage ? 'disabled' : ''}>
            <i data-lucide="edit-3"></i> Update Payment Method
          </button>
        </div>
      `;

      const updateBtn = document.getElementById('sub-btn-update-payment');
      if (updateBtn) {
        updateBtn.addEventListener('click', () => {
          this.openUpdatePaymentMethodModal(sub);
        });
      }
    },

    openUpdatePaymentMethodModal(sub) {
      const root = App.Modals.ensureModalRoot();
      root.innerHTML = `
        <div class="modal-dialog" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3 class="modal-title">
              <i data-lucide="credit-card"></i> Update Subscription Payment Method
            </h3>
            <button type="button" class="modal-close-btn" id="pm-modal-close">&times;</button>
          </div>
          <form id="update-payment-method-form" novalidate>
            <div class="modal-body">
              <div class="alert-banner alert-info mb-4">
                <i data-lucide="shield-check"></i>
                <div class="alert-content">
                  <div class="alert-title">Billing Channel Preference</div>
                  <div class="alert-desc">This saves your preferred channel. No card or bank credentials are collected or charged until a payment provider is connected.</div>
                </div>
              </div>
              <div class="form-group mb-4">
                <label for="pm-method-select" class="form-label">Preferred Payment Channel</label>
                <select id="pm-method-select" class="form-select">
                  <option value="Card via gateway">Card (provider setup required)</option>
                  <option value="Bank transfer">Bank transfer (instructions pending)</option>
                  <option value="USSD">USSD (provider setup required)</option>
                </select>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" id="pm-modal-cancel">Cancel</button>
              <button type="submit" class="btn btn-primary">
                <i data-lucide="check-circle-2"></i> Save Payment Method
              </button>
            </div>
          </form>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#pm-modal-close').onclick = () => App.Modals.close();
      root.querySelector('#pm-modal-cancel').onclick = () => App.Modals.close();
      root.querySelector('#update-payment-method-form').onsubmit = async (e) => {
        e.preventDefault();
        const method = document.getElementById('pm-method-select').value;
        try {
          await App.API.updateSubscriptionPaymentMethod(method);
          App.Modals.close();
          Utils.showToast(`Default subscription payment method updated to ${method}.`, 'success');
          this.renderSubscriptionDashboard();
        } catch (err) {
          Utils.showToast(err.message, 'danger');
        }
      };
    },

    renderRecentBillingTable(records) {
      const tbody = document.getElementById('sub-recent-billing-tbody');
      if (!tbody) return;

      if (!records.length) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="text-center text-secondary py-6">No subscription billing records found for this organization.</td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = records
        .map(
          (rec) => `
          <tr>
            <td><span class="ref-code">${Utils.escapeHtml(rec.reference)}</span></td>
            <td class="font-semibold text-primary">${Utils.escapeHtml(rec.plan_name)}</td>
            <td class="text-right tabular-nums font-bold">${Utils.formatCurrency(rec.amount, 'NGN', false)}</td>
            <td>${Utils.formatDate(rec.date)}</td>
            <td>${Utils.escapeHtml(rec.method)}</td>
            <td>${Utils.getStatusBadge(rec.status)}</td>
            <td class="text-right">
              <button type="button" class="btn btn-sm btn-secondary" data-view-sub-receipt="${Utils.escapeHtml(rec.id)}">
                <i data-lucide="printer"></i> Receipt
              </button>
            </td>
          </tr>
        `
        )
        .join('');

      tbody.querySelectorAll('[data-view-sub-receipt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          App.Modals.showSubscriptionReceiptModal(btn.getAttribute('data-view-sub-receipt'));
        });
      });
    }
  };

  App.Pages.subscription = SubscriptionPage;
})(window.LedgerApp);

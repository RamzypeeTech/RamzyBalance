/**
 * ============================================================================
 * RamzyBalance — Subscription Plans & Pricing Controller (js/pages/pricing.js)
 * ============================================================================
 * Renders the backend subscription catalog, current organization status,
 * customer capacity checks, feature comparison, and billing request actions.
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const PricingPage = {
    async init() {
      try {
        await App.API.loadSubscriptionPlans();
      } catch (err) {
        Utils.showToast(err.message || 'Pricing plans could not be loaded.', 'danger', 'Plans Unavailable');
      }
      this.renderPricingView();
      window.addEventListener('ledger:tenant-changed', () => this.renderPricingView());
      window.addEventListener('ledger:subscription-changed', () => this.renderPricingView());
    },

    renderPricingView() {
      const sub = App.API.getCurrentSubscription();
      const plans = App.API.getSubscriptionPlans();
      const canManage = App.API.canManageSubscription();
      const session = App.API.getActiveUser ? App.API.getActiveUser() : null;

      this.renderCurrentStatusBanner(sub, canManage, session);
      this.renderPlanCards(plans, sub, canManage);
      this.bindPlanActionButtons();
      Utils.refreshIcons();
    },

    renderCurrentStatusBanner(sub, canManage, session) {
      const container = document.getElementById('pricing-current-status-card');
      if (!container) return;

      const statusBadgeMap = {
        trialing: `<span class="badge badge-info"><span class="badge-dot"></span>Active Free Trial (${sub.remaining_trial_days} days left)</span>`,
        active: `<span class="badge badge-success"><span class="badge-dot"></span>Active Subscription</span>`,
        expired: `<span class="badge badge-danger"><span class="badge-dot"></span>Expired — Action Required</span>`,
        cancelled: `<span class="badge badge-warning"><span class="badge-dot"></span>Cancelled · New customers paused</span>`
      };

      const roleNotice = !canManage
        ? `<div class="alert-banner alert-warning mt-4">
            <i data-lucide="lock"></i>
            <div class="alert-content">
              <div class="alert-title">Administrator Permission Required</div>
              <div class="alert-desc">You are signed in as <strong>${Utils.escapeHtml(session ? session.role : 'Staff')}</strong>. Only Organization Owners and Administrators can upgrade, downgrade, or cancel subscriptions.</div>
            </div>
          </div>`
        : '';

      const isTrial = sub.plan_id === 'trial';
      const capacity = sub.usage.unlimited ? 'Unlimited' : sub.usage.limit;
      this.renderPlanComparison(sub, canManage);

      container.innerHTML = `
        <div class="card-body">
          <div class="flex items-center justify-between flex-wrap gap-4">
            <div>
              <div class="text-xs font-semibold text-secondary uppercase tracking-wider mb-1">Current Organization Subscription</div>
              <div class="flex items-center gap-3 flex-wrap">
                <h2 class="text-xl font-bold text-primary">${Utils.escapeHtml(sub.plan_name)} Plan</h2>
                ${statusBadgeMap[sub.status] || `<span class="badge badge-neutral">${Utils.escapeHtml(sub.status)}</span>`}
                <span class="font-mono font-semibold text-sm text-secondary">${sub.price > 0 ? `${Utils.formatCurrency(sub.price, 'NGN', false)} / month` : '₦0 (30-Day Free Trial)'}</span>
              </div>
              <div class="text-xs text-secondary mt-1">
                Customer Capacity Usage: <strong class="text-primary">${sub.usage.used} / ${capacity} customers${sub.usage.unlimited ? '' : ` (${sub.usage.percent}%)`}</strong>
                ${isTrial && sub.status === 'trialing' ? ` &bull; Trial Expires: <strong>${Utils.formatDate(sub.trial_expires_at || sub.expires_at)}</strong>` : !['cancelled', 'expired'].includes(sub.status) && sub.next_billing_date ? ` &bull; Next Billing Date: <strong>${Utils.formatDate(sub.next_billing_date)}</strong>` : ''}
              </div>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <a href="subscription.html" class="btn btn-secondary btn-sm">
                <i data-lucide="sliders"></i> Manage Billing &amp; Usage
              </a>
              <a href="billing-history.html" class="btn btn-outline btn-sm">
                <i data-lucide="receipt"></i> Billing History
              </a>
            </div>
          </div>
          ${roleNotice}
        </div>
      `;
    },

    renderPlanCards(plans, sub, canManage) {
      const container = document.getElementById('pricing-cards-container');
      if (!container) return;

      container.innerHTML = plans
        .map((plan) => {
          const isCurrentPlan = sub.plan_id === plan.id && ['active', 'trialing'].includes(sub.status);
          const isPro = plan.id === 'pro';
          const isTrial = plan.id === 'trial';
          const isBasic = plan.id === 'basic';
          const monthlyPrice = `${Utils.formatCurrency(plan.price, plan.currency || 'NGN', false)}/mo`;

          let planStatusBadge = '';
          if (isCurrentPlan) {
            planStatusBadge = `<span class="badge badge-success"><span class="badge-dot"></span>Current Active Plan</span>`;
          } else if (isTrial && sub.trial_used) {
            planStatusBadge = `<span class="badge badge-neutral">Trial Already Used</span>`;
          } else if (isTrial && !sub.trial_used) {
            planStatusBadge = `<span class="badge badge-info">Available Once Per Org</span>`;
          } else {
            planStatusBadge = `<span class="badge badge-neutral">${Utils.escapeHtml(plan.badge || 'Monthly Billing')}</span>`;
          }

          let ctaHtml = '';
          if (!canManage) {
            ctaHtml = `<button type="button" class="btn btn-secondary w-full" disabled title="Only Organization Owners & Administrators can change subscription plans">
              <i data-lucide="lock"></i> Admin Only
            </button>`;
          } else if (isCurrentPlan) {
            if (isTrial) {
              ctaHtml = `<button type="button" class="btn btn-secondary w-full" disabled>
                <i data-lucide="check-circle-2"></i> Trial Currently Active (${sub.remaining_trial_days}d left)
              </button>`;
            } else {
              ctaHtml = `<button type="button" class="btn btn-secondary w-full" data-plan-action="renew" data-plan-id="${plan.id}">
                <i data-lucide="refresh-cw"></i> Current Plan &bull; Renew Early
              </button>`;
            }
          } else if (isTrial) {
            if (sub.trial_used) {
              ctaHtml = `<button type="button" class="btn btn-secondary w-full" disabled>
                <i data-lucide="ban"></i> Free Trial Already Used
              </button>`;
            } else {
              ctaHtml = `<button type="button" class="btn btn-teal w-full" data-plan-action="activate-trial">
                <i data-lucide="sparkles"></i> Activate 30-Day Free Trial (₦0)
              </button>`;
            }
          } else if (isBasic) {
            const isDowngrade = sub.plan_id === 'pro' || sub.plan_id === 'trial';
            const actionLabel = sub.status === 'expired'
              ? `Subscribe to Basic (${monthlyPrice})`
              : isDowngrade
                ? `Downgrade to Basic (${monthlyPrice})`
                : `Subscribe to Basic (${monthlyPrice})`;
            ctaHtml = `<button type="button" class="btn ${isDowngrade ? 'btn-secondary' : 'btn-primary'} w-full" data-plan-action="${isDowngrade ? 'downgrade' : 'subscribe'}" data-plan-id="basic">
              <i data-lucide="${isDowngrade ? 'arrow-down-circle' : 'credit-card'}"></i> ${actionLabel}
            </button>`;
          } else if (isPro) {
            const isUpgrade = sub.plan_id === 'basic' || sub.plan_id === 'trial';
            const actionLabel = sub.status === 'expired'
              ? `Subscribe to Pro (${monthlyPrice})`
              : isUpgrade
                ? `Upgrade to Pro Plan (${monthlyPrice})`
                : `Subscribe to Pro (${monthlyPrice})`;
            ctaHtml = `<button type="button" class="btn btn-primary w-full" data-plan-action="upgrade" data-plan-id="pro">
              <i data-lucide="zap"></i> ${actionLabel}
            </button>`;
          }

          const downgradeNote =
            isBasic && Number.isFinite(plan.customer_limit) && sub.usage.used > plan.customer_limit
              ? `<div class="text-xs text-warning mt-2" style="line-height:1.4;">
                  <strong>Note:</strong> Your organization currently has <strong>${sub.usage.used} customers</strong> (Basic limit is ${plan.customer_limit}). Existing customer records remain available, but new customer creation will be paused until active usage is below the plan limit.
                </div>`
              : '';

          const priceDisplay = plan.price === 0 ? '₦0' : Utils.formatCurrency(plan.price, 'NGN', false);
          const limitDisplay = plan.unlimited || plan.customer_limit === null
            ? 'Unlimited active customers'
            : `Up to ${plan.customer_limit} active customers`;
          const periodDisplay = isTrial ? `${plan.duration_days || 30} days • No payment required` : 'per month • billed monthly in NGN';

          return `
            <article class="pricing-card ${plan.recommended ? 'recommended' : ''} ${isCurrentPlan ? 'current-plan-card' : ''}">
              ${plan.recommended ? `<div class="pricing-badge-top">Recommended Plan</div>` : ''}
              <div>
                <div class="flex items-center justify-between gap-2 mb-2">
                  <h3 class="text-lg font-bold text-primary">${Utils.escapeHtml(plan.name)}</h3>
                  ${planStatusBadge}
                </div>
                <p class="text-xs text-secondary" style="min-height:34px;">${Utils.escapeHtml(plan.tagline)}</p>

                <div class="pricing-price-block">
                  <div class="pricing-amount">${priceDisplay}</div>
                  <div class="pricing-period">${periodDisplay}</div>
                </div>

                <div class="pricing-limit-pill">
                  <i data-lucide="users" style="width:15px;height:15px;color:var(--color-secondary);"></i>
                  <span>${Utils.escapeHtml(limitDisplay)}</span>
                </div>

                <div class="text-xs font-semibold text-secondary uppercase tracking-wider mb-3">Included Capabilities:</div>
                <ul class="pricing-feature-list">
                  ${plan.features
                    .map(
                      (f) => `
                    <li class="pricing-feature-item">
                      <i data-lucide="check-circle-2"></i>
                      <span>${Utils.escapeHtml(f)}</span>
                    </li>
                  `
                    )
                    .join('')}
                </ul>
              </div>

              <div>
                ${ctaHtml}
                ${downgradeNote}
              </div>
            </article>
          `;
        })
        .join('');
    },

    renderPlanComparison(sub, canManage) {
      const table = document.querySelector('.comparison-table');
      if (!table) return;
      const plans = App.API.getSubscriptionPlans();
      const trial = plans.find(plan => plan.id === 'trial');
      const basic = plans.find(plan => plan.id === 'basic');
      const pro = plans.find(plan => plan.id === 'pro');
      if (!trial || !basic || !pro) return;

      const headings = table.querySelectorAll('thead th');
      const planHeading = plan => `${plan.name}${plan.price ? ` (${Utils.formatCurrency(plan.price, plan.currency || 'NGN', false)}/mo)` : ' (30 days)'}`;
      if (headings.length >= 4) {
        headings[1].textContent = planHeading(trial);
        headings[2].textContent = planHeading(basic);
        headings[3].textContent = planHeading(pro);
      }
      const tbody = table.querySelector('tbody');
      if (!tbody) return;

      const featureRows = [...new Set([...trial.features, ...basic.features, ...pro.features])];
      const limitText = plan => plan.unlimited || plan.customer_limit === null
        ? 'Unlimited' : `Up to ${plan.customer_limit}`;
      const moneyText = plan => plan.price === 0
        ? '₦0 (30 days)' : `${Utils.formatCurrency(plan.price, plan.currency || 'NGN', false)} / month`;
      const dataLabel = planHeading;
      const featureCell = (plan, feature) => {
        const included = plan.features.includes(feature);
        return `<td data-label="${Utils.escapeHtml(dataLabel(plan))}" class="${plan.id === 'pro' ? 'plan-col-pro' : ''}"><span class="${included ? 'text-success font-semibold' : 'text-muted'}">${included ? '✓ Included' : '—'}</span></td>`;
      };

      tbody.innerHTML = `
        <tr>
          <td class="comparison-feature-cell"><div class="font-semibold text-primary">Monthly price</div><div class="text-xs text-secondary">Billed in Nigerian Naira</div></td>
          <td data-label="${Utils.escapeHtml(dataLabel(trial))}" class="font-mono font-bold">${moneyText(trial)}</td>
          <td data-label="${Utils.escapeHtml(dataLabel(basic))}" class="font-mono font-bold">${moneyText(basic)}</td>
          <td data-label="${Utils.escapeHtml(dataLabel(pro))}" class="plan-col-pro font-mono font-bold">${moneyText(pro)}</td>
        </tr>
        <tr>
          <td class="comparison-feature-cell"><div class="font-semibold text-primary">Active customer accounts</div><div class="text-xs text-secondary">Per organization</div></td>
          <td data-label="${Utils.escapeHtml(dataLabel(trial))}">${Utils.escapeHtml(limitText(trial))}</td>
          <td data-label="${Utils.escapeHtml(dataLabel(basic))}">${Utils.escapeHtml(limitText(basic))}</td>
          <td data-label="${Utils.escapeHtml(dataLabel(pro))}" class="plan-col-pro">${Utils.escapeHtml(limitText(pro))}</td>
        </tr>
        ${featureRows.map(feature => `
          <tr>
            <td class="comparison-feature-cell"><div class="font-semibold text-primary">${Utils.escapeHtml(feature)}</div></td>
            ${featureCell(trial, feature)}${featureCell(basic, feature)}${featureCell(pro, feature)}
          </tr>
        `).join('')}
        <tr class="comparison-cta-row">
          <td class="comparison-feature-cell"><div class="font-bold text-primary">Choose a plan</div><div class="text-xs text-secondary">Paid plan activation follows verified checkout.</div></td>
          <td data-label="${Utils.escapeHtml(dataLabel(trial))}"><button type="button" class="btn btn-sm btn-teal w-full" data-plan-action="activate-trial" ${!canManage || sub.trial_used ? 'disabled' : ''}>${sub.trial_used ? 'Trial already used' : canManage ? 'Start free trial' : 'Administrator only'}</button></td>
          <td data-label="${Utils.escapeHtml(dataLabel(basic))}"><button type="button" class="btn btn-sm btn-secondary w-full" data-plan-action="subscribe" data-plan-id="basic" ${!canManage ? 'disabled' : ''}>Choose Basic</button></td>
          <td data-label="${Utils.escapeHtml(dataLabel(pro))}" class="plan-col-pro"><button type="button" class="btn btn-sm btn-primary w-full" data-plan-action="upgrade" data-plan-id="pro" ${!canManage ? 'disabled' : ''}>Choose Pro</button></td>
        </tr>
      `;
    },

    bindPlanActionButtons() {
      document.querySelectorAll('[data-plan-action]').forEach((btn) => {
        btn.onclick = () => {
          const action = btn.getAttribute('data-plan-action');
          const planId = btn.getAttribute('data-plan-id');

          if (action === 'activate-trial') {
            Utils.confirmDialog({
              title: 'Activate 30-Day Free Trial (₦0)',
              message:
                'Start your 30-day Free Trial with access to the bookkeeping tools listed in the plan comparison and up to 25 active customer accounts. No payment details are required.',
              confirmText: 'Activate 30-Day Trial Now',
              onConfirm: async () => {
                try {
                  await App.API.activateFreeTrial();
                  Utils.showToast('30-Day Free Trial activated with capacity for 25 active customers.', 'success', 'Free Trial Active');
                  this.renderPricingView();
                } catch (err) {
                  Utils.showToast(err.message, 'danger', 'Trial Activation Blocked');
                }
              }
            });
            return;
          }

          if (planId) {
            App.Modals.openSubscriptionCheckoutModal({
              planId,
              actionType: action,
              onSuccess: () => {
                this.renderPricingView();
              }
            });
          }
        };
      });
    }
  };

  App.Pages.pricing = PricingPage;
})(window.LedgerApp);

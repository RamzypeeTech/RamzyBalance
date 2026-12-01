/**
 * ==========================================================================
 * Organization Settings Controller (js/pages/settings.js)
 * Manages Business Profile, Financial Settings, Credit Rules & Warning
 * Thresholds, Security Settings, and Notification Settings per Tenant.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const SettingsPage = {
    activeSection: 'profile',
    pendingLogoData: null,

    async init() {
      this.bindEvents();
      if (App.API.loadUserProfile) {
        App.API.loadUserProfile().then(photo => this.renderUserPhotoPreview(photo)).catch(() => {});
      }
      window.addEventListener('ledger:user-profile-changed', () => {
        const user = App.API.getActiveUser();
        this.renderUserPhotoPreview(user.profilePhoto || '');
      });
      try {
        await App.API.loadOrganizationSettings();
        this.populateFormValues();
      } catch (err) {
        Utils.showToast(err.message || 'Organization settings could not be loaded.', 'danger', 'Settings Load Failed');
        this.populateFormValues();
      }

      window.addEventListener('ledger:tenant-changed', () => {
        this.populateFormValues();
      });
      window.addEventListener('ledger:subscription-changed', () => {
        this.renderSubscriptionSettingsPanel();
      });

      const params = new URLSearchParams(window.location.search);
      if (params.get('tab') === 'subscription') {
        const subTabBtn = document.querySelector('[data-settings-tab="subscription"]');
        if (subTabBtn) subTabBtn.click();
      }
    },

    bindEvents() {
      document.querySelectorAll('[data-settings-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('[data-settings-tab]').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.activeSection = btn.getAttribute('data-settings-tab');

          document.querySelectorAll('.settings-panel-section').forEach(sec => {
            sec.classList.toggle('hidden', sec.id !== `settings-panel-${this.activeSection}`);
          });
        });
      });

      const thresholdSlider = document.getElementById('set-warning-threshold');
      const thresholdValEl = document.getElementById('set-warning-threshold-val');
      if (thresholdSlider && thresholdValEl) {
        thresholdSlider.addEventListener('input', () => {
          thresholdValEl.textContent = `${thresholdSlider.value}%`;
        });
      }

      const logoInput = document.getElementById('set-logo-input');
      if (logoInput) {
        logoInput.addEventListener('change', () => {
          const file = logoInput.files && logoInput.files[0];
          if (!file) return;
          if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type) || file.size > 2 * 1024 * 1024) {
            logoInput.value = '';
            Utils.showToast('Choose a PNG, JPEG, WebP, or SVG image no larger than 2 MB.', 'warning', 'Invalid Logo');
            return;
          }
          const reader = new FileReader();
          reader.onload = () => {
            this.pendingLogoData = String(reader.result || '');
            this.renderLogoPreview(this.pendingLogoData);
            Utils.showToast(`Logo "${file.name}" is ready to save with organization settings.`, 'info', 'Logo Preview Updated');
          };
          reader.onerror = () => Utils.showToast('The selected logo could not be read.', 'danger', 'Logo Read Failed');
          reader.readAsDataURL(file);
        });
      }

      const profilePhotoInput = document.getElementById('set-user-photo-input');
      if (profilePhotoInput) profilePhotoInput.addEventListener('change', async () => {
        const file = profilePhotoInput.files && profilePhotoInput.files[0];
        if (!file) return;
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
          profilePhotoInput.value = '';
          Utils.showToast('Choose a PNG, JPEG, or WebP image no larger than 2 MB.', 'warning', 'Invalid Profile Picture');
          return;
        }
        try {
          const photoData = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('The selected picture could not be read.'));
            reader.readAsDataURL(file);
          });
          await App.API.saveUserProfilePhoto(photoData);
          this.renderUserPhotoPreview(photoData);
          Utils.showToast('Your profile picture has been saved.', 'success');
        } catch (error) {
          Utils.showToast(error.message || 'Profile picture could not be saved.', 'danger');
        } finally { profilePhotoInput.value = ''; }
      });
      const removePhotoButton = document.getElementById('set-user-photo-remove');
      if (removePhotoButton) removePhotoButton.addEventListener('click', async () => {
        try {
          await App.API.saveUserProfilePhoto('');
          this.renderUserPhotoPreview('');
          Utils.showToast('Your profile picture was removed.', 'success');
        } catch (error) { Utils.showToast(error.message || 'Profile picture could not be removed.', 'danger'); }
      });

      const form = document.getElementById('organization-settings-form');
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleSaveSettings();
        });
      }
    },

    populateFormValues() {
      const org = App.API.getActiveOrg();
      const s = org.settings || {};
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      const paidDocumentFeatures = ['basic', 'pro'].includes(subscription.plan_id) && subscription.status === 'active';
      const proFeatures = subscription.plan_id === 'pro' && subscription.status === 'active';

      const setVal = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined) el.value = val; };
      const setChk = (id, bool) => { const el = document.getElementById(id); if (el) el.checked = Boolean(bool); };

      // 1. Business Profile
      setVal('set-business-name', org.name);
      setVal('set-business-type', org.businessType);
      setVal('set-address', org.address);
      setVal('set-phone', org.phone);
      setVal('set-email', org.email);
      setVal('set-tax-id', org.taxId || '');

      this.renderLogoPreview(org.logoData || '');
      const user = App.API.getActiveUser();
      this.renderUserPhotoPreview(user.profilePhoto || '');

      // 2. Financial Settings
      setVal('set-currency', org.currency);
      setVal('set-default-terms', s.defaultCreditTerms || 14);
      setVal('set-invoice-prefix', s.invoicePrefix || 'INV');
      setVal('set-receipt-prefix', s.receiptPrefix || 'RCP');
      setVal('set-invoice-footer', s.invoiceFooterNote || '');
      setVal('set-bank-name', s.bankName || '');
      setVal('set-bank-account-name', s.bankAccountName || '');
      setVal('set-bank-account-number', s.bankAccountNumber || '');
      ['set-bank-name', 'set-bank-account-name', 'set-bank-account-number', 'set-logo-input'].forEach(id => {
        const field = document.getElementById(id);
        if (field) {
          field.disabled = !paidDocumentFeatures;
          field.title = paidDocumentFeatures ? '' : 'Available on the Basic plan and above.';
        }
      });
      const overridePin = document.getElementById('set-owner-override-pin');
      if (overridePin) {
        overridePin.disabled = !proFeatures;
        overridePin.placeholder = org.creditOverridePinConfigured ? 'PIN is configured; enter a new PIN to replace it' : 'Set a 4–8 digit owner PIN';
      }
      const clearOverridePin = document.getElementById('set-clear-owner-override-pin');
      if (clearOverridePin) {
        clearOverridePin.checked = false;
        clearOverridePin.disabled = !proFeatures || !org.creditOverridePinConfigured;
      }
      const overrideStatus = document.getElementById('set-owner-override-pin-status');
      if (overrideStatus) overrideStatus.textContent = org.creditOverridePinConfigured
        ? 'An owner PIN is configured. Staff cannot override credit blocks.'
        : 'Set a PIN to enable owner-only Pro overrides. Staff cannot override credit blocks.';
      const whatsappToggle = document.getElementById('set-notif-whatsapp');
      if (whatsappToggle) whatsappToggle.disabled = !proFeatures;
      ['bank', 'pos', 'cash', 'other'].forEach(key => {
        const el = document.getElementById(`set-method-${key}`);
        const method = { bank: 'Bank Transfer', pos: 'POS', cash: 'Cash', other: 'Other' }[key];
        if (el) el.checked = (s.paymentMethods || ['Bank Transfer', 'POS', 'Cash', 'Other']).includes(method);
      });

      // 3. Credit Settings
      setVal('set-default-limit', s.defaultCreditLimit || 2500000);
      setVal('set-warning-threshold', s.warningThresholdPercent || 80);
      const thresholdValEl = document.getElementById('set-warning-threshold-val');
      if (thresholdValEl) thresholdValEl.textContent = `${s.warningThresholdPercent || 80}%`;
      setChk('set-block-on-exceed', s.blockOnExceedLimit !== false);
      setVal('set-grace-days', s.gracePeriodDays || 3);

      // 4. Security Settings
      setVal('set-session-timeout', s.sessionTimeoutMinutes || 30);
      setChk('set-require-reversal-reason', s.requireReversalReason !== false);
      setChk('set-2fa-admin', s.twoFactorAdmin !== false);

      // 5. Notification Settings
      setChk('set-notif-email', s.emailNotifications !== false);
      setChk('set-notif-sms', s.smsPaymentAlerts !== false);
      setChk('set-notif-whatsapp', s.whatsappPaymentAlerts !== false);
      setChk('set-notif-credit', s.creditThresholdAlerts !== false);
      setChk('set-notif-digest', s.dailySummaryDigest !== false);

      // 6. Subscription & DRF Settings
      this.renderSubscriptionSettingsPanel();
    },

    renderLogoPreview(data) {
      const avatarPreview = document.getElementById('set-org-avatar-preview');
      if (!avatarPreview) return;
      if (data) {
        avatarPreview.innerHTML = `<img src="${data}" alt="Organization logo" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;" />`;
      } else {
        const org = App.API.getActiveOrg();
        avatarPreview.textContent = org.shortCode || Utils.getInitials(org.name);
      }
    },

    renderUserPhotoPreview(data) {
      const preview = document.getElementById('set-user-photo-preview');
      if (!preview) return;
      const user = App.API.getActiveUser();
      preview.innerHTML = data
        ? `<img src="${Utils.escapeHtml(data)}" alt="Your profile picture" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;" />`
        : Utils.escapeHtml(Utils.getInitials(user.name));
    },

    renderSubscriptionSettingsPanel() {
      const container = document.getElementById('settings-subscription-content');
      if (!container || !App.API.getCurrentSubscription) return;

      const sub = App.API.getCurrentSubscription();
      const canManage = App.API.canManageSubscription();
      const session = App.API.getSession();
      const u = sub.usage;

      const roleGuardAlert = !canManage
        ? `<div class="alert-banner alert-warning mb-4">
            <i data-lucide="lock"></i>
            <div class="alert-content">
              <div class="alert-title">Administrator Role Required</div>
              <div class="alert-desc">Signed in as <strong>${Utils.escapeHtml(session ? session.role : 'Staff')}</strong>. Cashiers and Sales Representatives cannot change or cancel organization subscription plans.</div>
            </div>
          </div>`
        : '';

      const disAttr = !canManage ? 'disabled title="Only Organization Owners & Administrators can manage subscriptions"' : '';

      container.innerHTML = `
        ${roleGuardAlert}
        <div style="background:var(--color-surface-muted); padding:18px; border-radius:var(--radius-lg); border:1px solid var(--color-border);" class="mb-4">
          <div class="flex items-center justify-between flex-wrap gap-3 mb-4">
            <div>
              <div class="text-xs text-secondary uppercase font-semibold">Active Organization Plan</div>
              <div class="text-lg font-bold text-primary mt-1">
                ${Utils.escapeHtml(sub.plan_name)} Plan
                <span class="font-mono text-sm text-secondary ml-2">(${sub.price > 0 ? `${Utils.formatCurrency(sub.price, 'NGN', false)}/month` : '₦0 Free Trial'})</span>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <a href="subscription.html" class="btn btn-sm btn-secondary">
                <i data-lucide="layout-dashboard"></i> Open Subscription Dashboard
              </a>
              <a href="billing-history.html" class="btn btn-sm btn-outline">
                <i data-lucide="receipt"></i> View Billing History
              </a>
            </div>
          </div>

          <div class="mb-3">
            <div class="flex items-center justify-between text-xs font-semibold mb-1">
              <span>Customer Capacity Usage (${Utils.escapeHtml(u.plan_name)} Plan)</span>
              <span class="font-mono">${u.used} / ${u.limit} Customers (${u.percent}%)</span>
            </div>
            <div class="usage-progress-track" style="height:9px;">
              <div class="usage-progress-fill ${u.used >= u.limit ? 'limit-100' : u.percent >= 80 ? 'warning-80' : ''}" style="width:${Math.min(100, u.percent)}%;"></div>
            </div>
          </div>

          <div class="text-xs text-secondary mb-4">
            <strong>Payment Method:</strong> ${Utils.escapeHtml(sub.payment_method || 'No Payment Method Saved')}
            &bull; <strong>Next Billing / Expiry:</strong> ${Utils.formatDate(sub.next_billing_date || sub.expires_at)}
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" class="btn btn-sm btn-primary" id="set-sub-upgrade-btn" ${disAttr}>
              <i data-lucide="zap"></i> Change / Upgrade Plan
            </button>
            <button type="button" class="btn btn-sm btn-secondary" id="set-sub-payment-btn" ${disAttr}>
              <i data-lucide="credit-card"></i> Manage Payment Method
            </button>
            <button type="button" class="btn btn-sm btn-danger-outline" id="set-sub-cancel-btn" ${disAttr} ${sub.status === 'cancelled' || sub.status === 'expired' ? 'disabled' : ''}>
              <i data-lucide="x-circle"></i> Cancel Subscription
            </button>
          </div>
        </div>
      `;

      Utils.refreshIcons();

      const upgBtn = document.getElementById('set-sub-upgrade-btn');
      if (upgBtn) {
        upgBtn.onclick = () => {
          const targetPlan = sub.plan_id === 'pro' ? 'basic' : 'pro';
          const actionType = sub.plan_id === 'pro' ? 'downgrade' : 'upgrade';
          App.Modals.openSubscriptionCheckoutModal({
            planId: targetPlan,
            actionType,
            onSuccess: () => this.renderSubscriptionSettingsPanel()
          });
        };
      }

      const pmBtn = document.getElementById('set-sub-payment-btn');
      if (pmBtn) {
        pmBtn.onclick = () => {
          window.location.href = 'subscription.html';
        };
      }

      const cancelBtn = document.getElementById('set-sub-cancel-btn');
      if (cancelBtn) {
        cancelBtn.onclick = () => {
          Utils.confirmDialog({
            title: 'Cancel Subscription Plan',
            message: `Cancel the ${sub.plan_name} Plan now? New customer creation will pause immediately. Customer records and ledger entries remain preserved.`,
            confirmText: 'Confirm Cancellation',
            danger: true,
            onConfirm: async () => {
              try {
                await App.API.cancelSubscription('Cancelled via Organization Settings');
                Utils.showToast('Subscription cancelled.', 'warning');
                this.renderSubscriptionSettingsPanel();
              } catch (err) {
                Utils.showToast(err.message, 'danger');
              }
            }
          });
        };
      }
    },

    async handleSaveSettings() {
      const businessName = document.getElementById('set-business-name').value.trim();
      const businessType = document.getElementById('set-business-type').value.trim();
      const address = document.getElementById('set-address').value.trim();
      const phone = document.getElementById('set-phone').value.trim();
      const email = document.getElementById('set-email').value.trim();
      const currency = document.getElementById('set-currency').value;

      if (!businessName || !address || !phone || !email) {
        Utils.showToast('Business name, address, phone, and email cannot be empty.', 'warning');
        return;
      }

      const settings = {
        defaultCreditTerms: Number(document.getElementById('set-default-terms').value) || 14,
        invoicePrefix: document.getElementById('set-invoice-prefix').value.trim() || 'INV',
        receiptPrefix: document.getElementById('set-receipt-prefix').value.trim() || 'RCP',
        invoiceFooterNote: document.getElementById('set-invoice-footer').value.trim(),
        bankName: document.getElementById('set-bank-name').value.trim(),
        bankAccountName: document.getElementById('set-bank-account-name').value.trim(),
        bankAccountNumber: document.getElementById('set-bank-account-number').value.trim(),
        defaultCreditLimit: Number(document.getElementById('set-default-limit').value),
        warningThresholdPercent: Number(document.getElementById('set-warning-threshold').value) || 80,
        blockOnExceedLimit: document.getElementById('set-block-on-exceed').checked,
        gracePeriodDays: Number(document.getElementById('set-grace-days').value) || 3,
        sessionTimeoutMinutes: Number(document.getElementById('set-session-timeout').value) || 30,
        requireReversalReason: document.getElementById('set-require-reversal-reason').checked,
        twoFactorAdmin: document.getElementById('set-2fa-admin').checked,
        emailNotifications: document.getElementById('set-notif-email').checked,
        smsPaymentAlerts: document.getElementById('set-notif-sms').checked,
        whatsappPaymentAlerts: document.getElementById('set-notif-whatsapp').checked,
        creditThresholdAlerts: document.getElementById('set-notif-credit').checked,
        dailySummaryDigest: document.getElementById('set-notif-digest').checked,
        paymentMethods: ['bank', 'pos', 'cash', 'other'].filter(key => document.getElementById(`set-method-${key}`).checked)
      };

      settings.paymentMethods = settings.paymentMethods.map(key => ({ bank: 'Bank Transfer', pos: 'POS', cash: 'Cash', other: 'Other' })[key]);
      try {
        const settingsPayload = {
          businessName, businessType, address, phone, email, currency,
          taxId: document.getElementById('set-tax-id').value.trim(),
          logoData: this.pendingLogoData === null ? (App.API.getActiveOrg().logoData || '') : this.pendingLogoData,
          settings
        };
        const overridePin = document.getElementById('set-owner-override-pin');
        const clearOverridePin = document.getElementById('set-clear-owner-override-pin');
        if (clearOverridePin && clearOverridePin.checked) settingsPayload.creditOverridePin = '';
        else if (overridePin && overridePin.value.trim()) settingsPayload.creditOverridePin = overridePin.value.trim();
        await App.API.updateOrganizationSettings(settingsPayload);
        if (overridePin) overridePin.value = '';
        this.pendingLogoData = null;
        this.populateFormValues();
        Utils.showToast(`Organization settings saved for ${businessName} (${currency}).`, 'success', 'Settings Saved');
      } catch (err) {
        Utils.showToast(err.message || 'Settings could not be saved.', 'danger', 'Settings Save Failed');
      }
    }
  };

  App.Pages.settings = SettingsPage;
})(window.LedgerApp);


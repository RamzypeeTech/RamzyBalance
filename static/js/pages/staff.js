/**
 * ==========================================================================
 * Staff & Role Management Controller (js/pages/staff.js)
 * Manages Owner/Administrator, Sales Manager, and Cashier/Sales Representative
 * roles, searchable employee directory, account activation, permission matrix,
 * and staff activity logs.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const StaffPage = {
    searchQuery: '',
    roleFilter: 'ALL',

    async init() {
      this.bindEvents();
      try {
        await Promise.all([App.API.loadStaffFromBackend(), App.API.loadBusinessDataFromBackend()]);
        this.renderAll();
      } catch (err) {
        Utils.showToast(err.message || 'Staff accounts could not be loaded.', 'danger', 'Staff Load Failed');
      }

      window.addEventListener('ledger:tenant-changed', () => {
        Promise.all([App.API.loadStaffFromBackend(), App.API.loadBusinessDataFromBackend()]).then(() => this.renderAll()).catch(err => Utils.showToast(err.message, 'danger', 'Staff Load Failed'));
      });
    },

    bindEvents() {
      const searchIn = document.getElementById('staff-search-input');
      if (searchIn) {
        searchIn.addEventListener('input', () => {
          this.searchQuery = searchIn.value.trim().toLowerCase();
          this.renderStaffTable();
        });
      }

      const roleSelect = document.getElementById('staff-role-filter');
      if (roleSelect) {
        roleSelect.addEventListener('change', () => {
          this.roleFilter = roleSelect.value;
          this.renderStaffTable();
        });
      }

      const addBtn = document.getElementById('open-add-staff-btn');
      if (addBtn) {
        addBtn.addEventListener('click', () => this.openStaffModal());
      }

      const modalClose = document.getElementById('staff-modal-close');
      const modalCancel = document.getElementById('staff-modal-cancel');
      if (modalClose) modalClose.addEventListener('click', () => this.closeStaffModal());
      if (modalCancel) modalCancel.addEventListener('click', () => this.closeStaffModal());

      const form = document.getElementById('staff-form');
      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleSaveStaff();
        });
      }

      const genPwdBtn = document.getElementById('generate-staff-pwd-btn');
      if (genPwdBtn) {
        genPwdBtn.addEventListener('click', () => {
          const pwdInput = document.getElementById('staff-password');
          if (pwdInput) {
            const bytes = new Uint8Array(12);
            window.crypto.getRandomValues(bytes);
            pwdInput.value = 'Rb-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') + '!';
          }
        });
      }

      // This matrix reflects the role policy enforced by the server, so it is intentionally read-only.
      const managerPolicy = [true, true, true, false, true, false];
      const cashierPolicy = [true, true, false, false, false, false];
      document.querySelectorAll('.data-table input[type="checkbox"]').forEach(chk => {
        const row = chk.closest('tr');
        const index = Array.from(row.parentElement.children).indexOf(row);
        const col = Array.from(row.querySelectorAll('input[type="checkbox"]')).indexOf(chk);
        chk.checked = col === 0 ? managerPolicy[index] : cashierPolicy[index];
        chk.disabled = true;
      });
    },

    renderAll() {
      this.renderRoleSummary();
      this.renderStaffTable();
      Utils.refreshIcons();
    },

    renderRoleSummary() {
      const container = document.getElementById('staff-role-summary-grid');
      if (!container) return;

      const org = App.API.getActiveOrg();
      const staff = org.staff || [];
      const admins = staff.filter(s => s.role === 'Owner / Administrator').length;
      const managers = staff.filter(s => s.role === 'Sales Manager').length;
      const cashiers = staff.filter(s => s.role === 'Cashier / Sales Representative').length;
      const activeCount = staff.filter(s => s.status === 'Active').length;
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      const addBtn = document.getElementById('open-add-staff-btn');
      const staffLimitReached = subscription.plan_id === 'basic' && activeCount >= 3;
      const staffPlanBlocked = subscription.plan_id === 'trial' || subscription.status !== 'active';
      if (addBtn) {
        addBtn.disabled = staffLimitReached || staffPlanBlocked;
        addBtn.title = staffPlanBlocked ? 'An active paid plan is required to add staff.' : staffLimitReached ? 'Basic includes up to 3 active staff accounts.' : '';
      }

      container.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Owner / Administrator</div>
              <div class="kpi-value mt-1">${admins}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-navy"><i data-lucide="shield-check"></i></div>
          </div>
          <div class="kpi-footer"><span>Full ledger, reversal &amp; tenant governance</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Sales Managers</div>
              <div class="kpi-value mt-1">${managers}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-blue"><i data-lucide="briefcase"></i></div>
          </div>
          <div class="kpi-footer"><span>Customer credit limits, sales &amp; collections</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Cashiers / Sales Reps</div>
              <div class="kpi-value mt-1">${cashiers}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-teal"><i data-lucide="user-check"></i></div>
          </div>
          <div class="kpi-footer"><span>Front-desk credit sales &amp; receipt generation</span></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">Active Staff Accounts</div>
              <div class="kpi-value mt-1 text-success">${activeCount} <span class="text-sm text-secondary">/ ${staff.length}</span></div>
            </div>
            <div class="kpi-icon-box kpi-icon-success"><i data-lucide="activity"></i></div>
          </div>
          <div class="kpi-footer"><span>${subscription.plan_id === 'basic' ? `${activeCount} / 3 Basic staff seats used` : subscription.plan_id === 'trial' ? 'Staff seats unlock on Basic' : 'Authorized workspace users'}</span></div>
        </div>
      `;
    },

    renderStaffTable() {
      const tbody = document.getElementById('staff-table-tbody');
      if (!tbody) return;

      const org = App.API.getActiveOrg();
      let list = [...(org.staff || [])];

      if (this.roleFilter !== 'ALL') {
        list = list.filter(s => s.role === this.roleFilter);
      }

      if (this.searchQuery) {
        const q = this.searchQuery;
        list = list.filter(s =>
          s.name.toLowerCase().includes(q) ||
          s.email.toLowerCase().includes(q) ||
          s.role.toLowerCase().includes(q) ||
          (s.branch && s.branch.toLowerCase().includes(q))
        );
      }

      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-secondary" style="padding:28px;">No staff members match your search criteria.</td></tr>`;
        return;
      }

      tbody.innerHTML = list.map(member => {
        const roleBadge = member.role === 'Owner / Administrator'
          ? 'badge-navy'
          : member.role === 'Sales Manager'
            ? 'badge-info'
            : 'badge-teal';

        const permsPills = (member.permissions || []).slice(0, 3).map(p =>
          `<span class="badge badge-neutral" style="font-size:10px;padding:1px 6px;">${Utils.escapeHtml(p)}</span>`
        ).join(' ');

        return `
          <tr>
            <td>
              <div class="flex items-center gap-3">
                <div class="user-avatar">${Utils.getInitials(member.name)}</div>
                <div>
                  <div class="table-cell-primary">${Utils.escapeHtml(member.name)}</div>
                  <div class="table-cell-sub">${Utils.escapeHtml(member.email)} &bull; ${Utils.escapeHtml(member.phone)}</div>
                </div>
              </div>
            </td>
            <td><span class="badge ${roleBadge}">${Utils.escapeHtml(member.role)}</span></td>
            <td>${Utils.escapeHtml(member.branch || 'Head Office')}</td>
            <td><div class="flex flex-wrap gap-1">${permsPills}</div></td>
            <td class="text-xs text-secondary">${Utils.escapeHtml(member.lastActive || 'Today')}</td>
            <td>${Utils.getStatusBadge(member.status)}</td>
            <td class="text-right">
              <div class="table-actions">
                <button type="button" class="btn btn-sm btn-outline" data-staff-creds="${Utils.escapeHtml(member.id)}" title="View Login Email or Reset Password">
                  <i data-lucide="key"></i> Login Info
                </button>
                <button type="button" class="btn btn-sm btn-secondary" data-staff-activity="${Utils.escapeHtml(member.id)}" title="View Staff Activity Log">
                  <i data-lucide="activity"></i> Activity
                </button>
                <button type="button" class="btn btn-sm btn-outline" data-edit-staff="${Utils.escapeHtml(member.id)}" title="Edit Staff Details">
                  <i data-lucide="edit-3"></i>
                </button>
                <button type="button" class="btn btn-sm ${member.status === 'Active' ? 'btn-danger-outline' : 'btn-teal'}" data-toggle-staff="${Utils.escapeHtml(member.id)}">
                  ${member.status === 'Active' ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('[data-edit-staff]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-edit-staff');
          const member = (org.staff || []).find(s => s.id === id);
          if (member) this.openStaffModal(member);
        });
      });

      tbody.querySelectorAll('[data-toggle-staff]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-toggle-staff');
          const member = (org.staff || []).find(s => s.id === id);
          if (!member) return;
          const isAct = member.status === 'Active';
          Utils.confirmDialog({
            title: `${isAct ? 'Deactivate' : 'Activate'} Staff Account — ${member.name}?`,
            message: isAct
              ? `Deactivating ${member.name} will revoke their ability to sign in or post transactions until reactivated.`
              : `Reactivating ${member.name} will restore their ${member.role} permissions.`,
            confirmText: isAct ? 'Deactivate Account' : 'Activate Account',
            danger: isAct,
            onConfirm: () => {
              App.API.toggleStaffStatus(id, !isAct).then(() => {
                this.renderAll();
                Utils.showToast(`Staff account for ${member.name} updated.`, 'success');
              }).catch(err => Utils.showToast(err.message, 'danger', 'Staff Update Failed'));
            }
          });
        });
      });

      tbody.querySelectorAll('[data-staff-activity]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-staff-activity');
          const member = (org.staff || []).find(s => s.id === id);
          if (member) this.showStaffActivityModal(member);
        });
      });

      tbody.querySelectorAll('[data-staff-creds]').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-staff-creds');
          const member = (org.staff || []).find(s => s.id === id);
          if (member) this.showStaffCredentialsModal(member);
        });
      });

      Utils.refreshIcons();
    },

    openStaffModal(member = null) {
      const modal = document.getElementById('staff-form-modal');
      const title = document.getElementById('staff-modal-title');
      if (!modal) return;

      document.getElementById('staff-id').value = member ? member.id : '';
      document.getElementById('staff-name').value = member ? member.name : '';
      document.getElementById('staff-email').value = member ? member.email : '';
      document.getElementById('staff-phone').value = member ? member.phone : '';
      document.getElementById('staff-role').value = member ? member.role : 'Cashier / Sales Representative';
      document.getElementById('staff-branch').value = member ? member.branch : 'Head Office — Main Desk';
      const pwdField = document.getElementById('staff-password');
      if (pwdField) {
        pwdField.value = '';
        pwdField.required = !member;
        pwdField.placeholder = member ? 'Leave blank to keep current password' : 'Temporary password';
      }

      if (title) {
        title.textContent = member ? `Edit Staff Member — ${member.name}` : 'Add New Staff Member';
      }

      modal.classList.add('open');
    },

    closeStaffModal() {
      const modal = document.getElementById('staff-form-modal');
      if (modal) modal.classList.remove('open');
    },

    async handleSaveStaff() {
      const id = document.getElementById('staff-id').value.trim();
      const name = document.getElementById('staff-name').value.trim();
      const email = document.getElementById('staff-email').value.trim();
      const phone = document.getElementById('staff-phone').value.trim();
      const role = document.getElementById('staff-role').value;
      const branch = document.getElementById('staff-branch').value.trim();
      const pwdField = document.getElementById('staff-password');
      const tempPassword = pwdField ? pwdField.value : '';

      if (name.length < 3 || !email.includes('@') || phone.length < 7) {
        Utils.showToast('Please provide a valid full name, work email, and phone number.', 'warning');
        return;
      }

      try {
        const saved = await App.API.saveStaffMember({ id: id || undefined, name, email, phone, role, branch, tempPassword });
        this.closeStaffModal();
        this.renderAll();
        Utils.showToast(`Staff member "${saved.name}" saved as ${saved.role}.`, 'success');
        this.showStaffCredentialsModal(saved, saved.temporary_password || '');
      } catch (err) {
        Utils.showToast(err.message || 'Staff account could not be saved.', 'danger', 'Staff Save Failed');
      }
    },

    showStaffCredentialsModal(member, oneTimePassword = '') {
      const org = App.API.getActiveOrg();
      const assignedPwd = oneTimePassword;
      const root = App.Modals.ensureModalRoot();

      root.innerHTML = `
        <div class="modal-dialog" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3 class="modal-title">
              <i data-lucide="key" style="color:var(--color-secondary);"></i>
              Staff Access &amp; Login Credentials
            </h3>
            <button type="button" class="modal-close-btn" id="cred-modal-close">&times;</button>
          </div>
          <div class="modal-body">
            <div class="alert-banner alert-info mb-4">
              <i data-lucide="shield-check"></i>
              <div class="alert-banner-content">
                <div class="alert-banner-title">Staff Account Ready for Sign-In</div>
                <div class="alert-banner-desc">
                  ${assignedPwd ? `Share this one-time password securely with <strong>${Utils.escapeHtml(member.name)}</strong>. They can sign in at <a href="../login.html" class="font-semibold">login.html</a>.` : `Login email for <strong>${Utils.escapeHtml(member.name)}</strong>. Passwords are stored securely and cannot be viewed later; edit this account to set a new one.`}
                </div>
              </div>
            </div>

            <div style="background:var(--color-surface-muted); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:14px 16px;" class="mb-4">
              <div class="flex justify-between items-center py-1" style="border-bottom:1px dashed var(--color-border); padding-bottom:8px; margin-bottom:8px;">
                <span class="text-xs text-secondary font-semibold uppercase">Organization</span>
                <span class="text-sm font-bold">${Utils.escapeHtml(org.name)}</span>
              </div>
              <div class="flex justify-between items-center py-1" style="border-bottom:1px dashed var(--color-border); padding-bottom:8px; margin-bottom:8px;">
                <span class="text-xs text-secondary font-semibold uppercase">Staff Member &amp; Role</span>
                <span class="text-sm font-semibold">${Utils.escapeHtml(member.name)} (${Utils.escapeHtml(member.role)})</span>
              </div>
              <div class="flex justify-between items-center py-1" style="border-bottom:1px dashed var(--color-border); padding-bottom:8px; margin-bottom:8px;">
                <span class="text-xs text-secondary font-semibold uppercase">Login Email</span>
                <span class="font-mono font-bold text-primary">${Utils.escapeHtml(member.email)}</span>
              </div>
              ${assignedPwd ? `<div class="flex justify-between items-center py-1">
                <span class="text-xs text-secondary font-semibold uppercase">Assigned Password</span>
                <span class="ref-code font-bold">${Utils.escapeHtml(assignedPwd)}</span>
              </div>` : ''}
            </div>
          </div>
          <div class="modal-footer">
            ${assignedPwd ? `<button type="button" class="btn btn-secondary" id="cred-copy-btn"><i data-lucide="copy"></i> Copy Credentials</button>` : ''}
            ${!assignedPwd ? `<button type="button" class="btn btn-danger-outline" id="cred-reset-btn"><i data-lucide="key-round"></i> Reset Password</button>` : ''}
            <button type="button" class="btn btn-primary" id="cred-modal-done">Done</button>
          </div>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#cred-modal-close').onclick = () => App.Modals.close();
      root.querySelector('#cred-modal-done').onclick = () => App.Modals.close();
      const resetBtn = root.querySelector('#cred-reset-btn');
      if (resetBtn) resetBtn.onclick = async () => {
        resetBtn.disabled = true;
        try {
          const result = await App.API.resetStaffPassword(member.id);
          App.Modals.close();
          this.showStaffCredentialsModal(member, result.temporary_password);
        } catch (error) {
          Utils.showToast(error.message || 'Password reset failed.', 'danger', 'Reset Failed');
          resetBtn.disabled = false;
        }
      };
      const copyButton = root.querySelector('#cred-copy-btn');
      if (copyButton) copyButton.onclick = () => {
        const text = `Organization: ${org.name}\nStaff: ${member.name} (${member.role})\nLogin Email: ${member.email}\nPassword: ${assignedPwd}`;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text);
        }
        Utils.showToast('Staff login email & password copied to clipboard.', 'success', 'Credentials Copied');
      };
    },

    showStaffActivityModal(member) {
      const org = App.API.getActiveOrg();
      const staffTxns = (org.transactions || []).filter(t =>
        (t.recordedBy && t.recordedBy.toLowerCase() === member.email.toLowerCase())
      );

      const root = App.Modals.ensureModalRoot();
      const rowsHtml = staffTxns.length > 0
        ? staffTxns.map(t => `
            <tr>
              <td><span class="ref-code">${Utils.escapeHtml(t.id)}</span></td>
              <td>${Utils.formatDate(t.date)}</td>
              <td>${Utils.escapeHtml(t.customerName)}</td>
              <td>${Utils.getStatusBadge(t.type)}</td>
              <td class="text-right tabular-nums font-semibold">${Utils.formatCurrency(t.debit || t.credit, org.currency)}</td>
            </tr>
          `).join('')
        : `<tr><td colspan="5" class="text-center text-secondary" style="padding:20px;">No ledger transactions have been recorded by ${Utils.escapeHtml(member.name)}.</td></tr>`;

      root.innerHTML = `
        <div class="modal-dialog modal-lg" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3 class="modal-title">
              <i data-lucide="activity" style="color:var(--color-secondary);"></i>
              Staff Audit &amp; Activity Log — ${Utils.escapeHtml(member.name)}
            </h3>
            <button type="button" class="modal-close-btn" id="act-modal-close">&times;</button>
          </div>
          <div class="modal-body">
            <div class="flex items-center justify-between mb-4" style="background:var(--color-surface-muted); padding:12px 16px; border-radius:var(--radius-md); border:1px solid var(--color-border);">
              <div>
                <div class="font-bold">${Utils.escapeHtml(member.name)} (${Utils.escapeHtml(member.role)})</div>
                <div class="text-xs text-secondary">${Utils.escapeHtml(member.branch)} &bull; Last Active: ${Utils.escapeHtml(member.lastActive)}</div>
              </div>
              ${Utils.getStatusBadge(member.status)}
            </div>

            <h4 class="mb-2 text-sm font-semibold">Transactions Posted by Staff Member (${staffTxns.length})</h4>
            <div class="table-responsive" style="border:1px solid var(--color-border); border-radius:var(--radius-md);">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Txn Ref</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>Type</th>
                    <th class="text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="act-modal-cancel">Close</button>
          </div>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();
      root.querySelector('#act-modal-close').onclick = () => App.Modals.close();
      root.querySelector('#act-modal-cancel').onclick = () => App.Modals.close();
    }
  };

  App.Pages.staff = StaffPage;
})(window.LedgerApp);


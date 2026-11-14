/**
 * ==========================================================================
 * Notification Center Controller (js/pages/notifications.js)
 * Manages alerts for credit limits, overdue debts, payment receipts,
 * credit sales, suspended accounts, and read/unread states.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const NotificationsPage = {
    activeFilter: 'ALL',

    async init() {
      this.bindEvents();
      await this.refreshNotifications();

      window.addEventListener('ledger:tenant-changed', () => {
        this.refreshNotifications();
      });
    },

    async refreshNotifications() {
      try {
        await App.API.loadNotificationsFromBackend();
        this.renderAll();
      } catch (err) {
        Utils.showToast(err.message || 'Notifications could not be loaded.', 'danger', 'Notification Load Failed');
      }
    },

    bindEvents() {
      document.querySelectorAll('[data-notif-tab]').forEach(tab => {
        tab.addEventListener('click', () => {
          document.querySelectorAll('[data-notif-tab]').forEach(t => t.classList.remove('active'));
          tab.classList.add('active');
          this.activeFilter = tab.getAttribute('data-notif-tab');
          this.renderFeed();
        });
      });

      const markAllBtn = document.getElementById('mark-all-notifs-read-btn');
      if (markAllBtn) {
        markAllBtn.addEventListener('click', async () => {
          try {
            await App.API.markAllNotificationsRead();
            this.renderAll();
            if (App.Navigation) App.Navigation.renderShell();
            Utils.showToast('All organization notifications marked as read.', 'success');
          } catch (err) {
            Utils.showToast(err.message || 'Notifications could not be updated.', 'danger');
          }
        });
      }
    },

    renderAll() {
      this.renderKPIStrip();
      this.renderFeed();
      Utils.refreshIcons();
    },

    renderKPIStrip() {
      const container = document.getElementById('notifications-kpi-strip');
      if (!container) return;

      const org = App.API.getActiveOrg();
      const notifs = org.notifications || [];
      const unread = notifs.filter(n => !n.read).length;
      const creditAlerts = notifs.filter(n => n.category === 'Credit Alerts').length;
      const overdueAlerts = notifs.filter(n => n.category === 'Overdue').length;
      const paymentAlerts = notifs.filter(n => n.category === 'Payments').length;
      const subAlerts = notifs.filter(n => n.category === 'Subscription & Billing').length;

      const setCount = (id, c) => { const el = document.getElementById(id); if (el) el.textContent = c; };
      setCount('ntf-count-all', notifs.length);
      setCount('ntf-count-unread', unread);
      setCount('ntf-count-credit', creditAlerts);
      setCount('ntf-count-overdue', overdueAlerts);
      setCount('ntf-count-payments', paymentAlerts);
      setCount('ntf-count-subscription', subAlerts);

      container.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Unread Alerts</div>
          <div class="kpi-value mt-1 ${unread > 0 ? 'text-danger' : 'text-secondary'}">${unread}</div>
          <div class="kpi-footer"><span>Requires review</span></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Credit Limit Warnings</div>
          <div class="kpi-value mt-1 text-warning">${creditAlerts}</div>
          <div class="kpi-footer"><span>Approaching / Exceeded limits</span></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Overdue &amp; Suspension Alerts</div>
          <div class="kpi-value mt-1 text-danger">${overdueAlerts}</div>
          <div class="kpi-footer"><span>Delinquent receivables</span></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Payment &amp; Sale Confirmations</div>
          <div class="kpi-value mt-1 text-success">${paymentAlerts}</div>
          <div class="kpi-footer"><span>Successful ledger postings</span></div>
        </div>
      `;
    },

    renderFeed() {
      const container = document.getElementById('notifications-feed-list');
      if (!container) return;

      const org = App.API.getActiveOrg();
      let list = [...(org.notifications || [])];

      if (this.activeFilter === 'UNREAD') {
        list = list.filter(n => !n.read);
      } else if (this.activeFilter !== 'ALL') {
        list = list.filter(n => n.category === this.activeFilter);
      }

      if (list.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon"><i data-lucide="bell-off"></i></div>
            <div class="font-semibold">No Notifications in This Category</div>
            <div class="text-xs text-secondary">You're all caught up on credit and collection alerts.</div>
          </div>
        `;
        Utils.refreshIcons();
        return;
      }

      const iconMap = {
        danger: { icon: 'alert-octagon', bg: 'var(--color-danger-bg)', color: 'var(--color-danger-dark)' },
        warning: { icon: 'alert-triangle', bg: 'var(--color-warning-bg)', color: 'var(--color-warning-dark)' },
        success: { icon: 'check-circle-2', bg: 'var(--color-success-bg)', color: 'var(--color-success-dark)' },
        info: { icon: 'info', bg: 'var(--color-info-bg)', color: 'var(--color-info-dark)' }
      };

      container.innerHTML = list.map(n => {
        const style = iconMap[n.type] || iconMap.info;
        return `
          <div class="notification-feed-item ${n.read ? '' : 'unread'}">
            <div class="notification-feed-left">
              <div class="notification-icon-circle" style="background:${style.bg}; color:${style.color};">
                <i data-lucide="${style.icon}"></i>
              </div>
              <div>
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-bold text-main" style="font-size:14px;">${Utils.escapeHtml(n.title)}</span>
                  ${!n.read ? '<span class="badge badge-danger" style="font-size:10px;padding:1px 6px;">UNREAD</span>' : '<span class="badge badge-neutral" style="font-size:10px;padding:1px 6px;">READ</span>'}
                  <span class="badge badge-info" style="font-size:10px;padding:1px 6px;">${Utils.escapeHtml(n.category)}</span>
                </div>
                <p class="text-sm text-secondary mt-1">${Utils.escapeHtml(n.message)}</p>
                <div class="text-xs text-muted mt-2">${Utils.escapeHtml(n.timestamp)}</div>
              </div>
            </div>

            <div class="flex items-center gap-2 flex-shrink-0">
              ${n.customerId ? `
                <a href="customer-details.html?id=${encodeURIComponent(n.customerId)}" class="btn btn-sm btn-secondary">
                  View Account
                </a>
              ` : ''}
              <button type="button" class="btn btn-sm btn-outline" data-toggle-notif-read="${Utils.escapeHtml(n.id)}" data-current-read="${n.read}">
                ${n.read ? 'Mark Unread' : 'Mark Read'}
              </button>
            </div>
          </div>
        `;
      }).join('');

      container.querySelectorAll('[data-toggle-notif-read]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-toggle-notif-read');
          const cur = btn.getAttribute('data-current-read') === 'true';
          try {
            await App.API.markNotificationRead(id, !cur);
            this.renderAll();
            if (App.Navigation) App.Navigation.renderShell();
          } catch (err) {
            Utils.showToast(err.message || 'Notification could not be updated.', 'danger');
          }
        });
      });

      Utils.refreshIcons();
    }
  };

  App.Pages.notifications = NotificationsPage;
})(window.LedgerApp);


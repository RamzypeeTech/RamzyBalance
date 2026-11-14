/**
 * ==========================================================================
 * LedgerFlow Financial & UI Utility Library (js/utils.js)
 * Provides integer-cent financial math, currency formatting, date helpers,
 * toast notifications, confirmation dialogs, CSV export, and DOM helpers.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};

(function (App) {
  'use strict';

  const CURRENCY_MAP = {
    NGN: { symbol: '₦', locale: 'en-NG', name: 'Nigerian Naira (₦)' },
    KES: { symbol: 'KSh ', locale: 'en-KE', name: 'Kenyan Shilling (KSh)' },
    USD: { symbol: '$', locale: 'en-US', name: 'US Dollar ($)' },
    GHS: { symbol: 'GH₵', locale: 'en-GH', name: 'Ghanaian Cedi (GH₵)' },
    GBP: { symbol: '£', locale: 'en-GB', name: 'British Pound (£)' },
    ZAR: { symbol: 'R ', locale: 'en-ZA', name: 'South African Rand (R)' }
  };

  const Utils = {
    /* ----------------------------------------------------------------------
       1. Integer-Cent Financial Arithmetic (Prevents Floating-Point Errors)
       ---------------------------------------------------------------------- */
    toCents(amount) {
      const num = typeof amount === 'string' ? parseFloat(amount.replace(/[^0-9.-]+/g, '')) : Number(amount);
      if (Number.isNaN(num)) return 0;
      return Math.round(num * 100);
    },

    fromCents(cents) {
      return Math.round(Number(cents) || 0) / 100;
    },

    safeAdd(...amounts) {
      const totalCents = amounts.reduce((sum, val) => sum + this.toCents(val), 0);
      return this.fromCents(totalCents);
    },

    safeSubtract(a, b) {
      return this.fromCents(this.toCents(a) - this.toCents(b));
    },

    safeMultiply(qty, unitPrice) {
      const q = Number(qty) || 0;
      const priceCents = this.toCents(unitPrice);
      return this.fromCents(Math.round(q * priceCents));
    },

    calcPercentage(part, whole) {
      const w = this.toCents(whole);
      if (w <= 0) return 0;
      const p = this.toCents(part);
      return Math.round((p / w) * 1000) / 10; // 1 decimal place
    },

    /* ----------------------------------------------------------------------
       2. Currency & Number Formatting
       ---------------------------------------------------------------------- */
    getActiveCurrency() {
      if (App.API && typeof App.API.getActiveOrg === 'function') {
        const org = App.API.getActiveOrg();
        if (org && org.currency) return org.currency;
      }
      return 'NGN';
    },

    getCurrencySymbol(currencyCode) {
      const code = currencyCode || this.getActiveCurrency();
      return (CURRENCY_MAP[code] && CURRENCY_MAP[code].symbol) || '$';
    },

    formatCurrency(amount, currencyCode, showDecimals = true) {
      const code = currencyCode || this.getActiveCurrency();
      const info = CURRENCY_MAP[code] || CURRENCY_MAP.USD;
      const cleanVal = this.fromCents(this.toCents(amount));
      const isNegative = cleanVal < 0;
      const absVal = Math.abs(cleanVal);

      const formattedNumber = absVal.toLocaleString('en-US', {
        minimumFractionDigits: showDecimals ? 2 : 0,
        maximumFractionDigits: showDecimals ? 2 : 0
      });

      return `${isNegative ? '-' : ''}${info.symbol}${formattedNumber}`;
    },

    formatCompactCurrency(amount, currencyCode) {
      const code = currencyCode || this.getActiveCurrency();
      const symbol = this.getCurrencySymbol(code);
      const val = Math.abs(Number(amount) || 0);
      const sign = Number(amount) < 0 ? '-' : '';
      if (val >= 1000000) {
        return `${sign}${symbol}${(val / 1000000).toFixed(2)}M`;
      }
      if (val >= 1000) {
        return `${sign}${symbol}${(val / 1000).toFixed(1)}K`;
      }
      return this.formatCurrency(amount, code);
    },

    /* ----------------------------------------------------------------------
       3. Date & Time Utilities
       ---------------------------------------------------------------------- */
    getTodayISO() {
      const now = new Date();
      return now.toISOString().split('T')[0];
    },

    addDaysISO(dateStr, days) {
      const d = dateStr ? new Date(dateStr) : new Date();
      d.setDate(d.getDate() + Number(days));
      return d.toISOString().split('T')[0];
    },

    formatDate(dateStr) {
      if (!dateStr) return '—';
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      });
    },

    formatDateTime(dateStr) {
      if (!dateStr) return '—';
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    },

    daysBetween(startStr, endStr) {
      const d1 = new Date(startStr);
      const d2 = endStr ? new Date(endStr) : new Date();
      const diffMs = d2.getTime() - d1.getTime();
      return Math.floor(diffMs / (1000 * 60 * 60 * 24));
    },

    /* ----------------------------------------------------------------------
       4. HTML Escaping & Reference Generators
       ---------------------------------------------------------------------- */
    escapeHtml(str) {
      if (str === null || str === undefined) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    },

    generateRef(prefix = 'TXN') {
      const now = new Date();
      const yr = String(now.getFullYear()).slice(-2);
      const mo = String(now.getMonth() + 1).padStart(2, '0');
      const rand = Math.floor(1000 + Math.random() * 9000);
      return `${prefix}-${yr}${mo}-${rand}`;
    },

    getInitials(name) {
      if (!name) return 'LF';
      const parts = String(name).trim().split(/\s+/);
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    },

    /* ----------------------------------------------------------------------
       5. Status Badge HTML Generator
       ---------------------------------------------------------------------- */
    getStatusBadge(status) {
      const s = String(status || '').trim();
      const map = {
        'Active': 'badge-success',
        'Paid': 'badge-success',
        'Completed': 'badge-success',
        'Posted': 'badge-success',
        'Payment': 'badge-success',

        'Approaching Limit': 'badge-warning',
        'Partially Paid': 'badge-warning',
        'Unpaid': 'badge-info',
        'Pending': 'badge-warning',
        'Adjustment': 'badge-warning',
        'Reversal': 'badge-warning',

        'Overdue': 'badge-danger',
        'Credit Exceeded': 'badge-danger',
        'Suspended': 'badge-danger',
        'Deactivated': 'badge-neutral',
        'Inactive': 'badge-neutral',

        'Credit Sale': 'badge-info',
        'Opening Balance': 'badge-neutral'
      };
      const cls = map[s] || 'badge-neutral';
      return `<span class="badge ${cls}"><span class="badge-dot"></span>${this.escapeHtml(s)}</span>`;
    },

    /* ----------------------------------------------------------------------
       6. Toast Notification System
       ---------------------------------------------------------------------- */
    showToast(message, type = 'success', title = '') {
      let container = document.getElementById('global-toast-container');
      if (!container) {
        container = document.createElement('div');
        container.id = 'global-toast-container';
        container.className = 'toast-container';
        document.body.appendChild(container);
      }

      const defaultTitles = {
        success: 'Operation Successful',
        warning: 'Attention Required',
        danger: 'Validation / Credit Alert',
        info: 'System Notification'
      };

      const toastTitle = title || defaultTitles[type] || 'Notification';
      const toast = document.createElement('div');
      toast.className = `toast-item toast-${type}`;
      toast.innerHTML = `
        <div style="flex:1;">
          <div style="font-weight:600; font-size:13px; margin-bottom:2px;">${this.escapeHtml(toastTitle)}</div>
          <div style="font-size:12px; color:#E2E8F0; line-height:1.4;">${this.escapeHtml(message)}</div>
        </div>
        <button type="button" aria-label="Dismiss notification" style="color:#94A3B8; font-size:16px; line-height:1; padding:2px 4px;">&times;</button>
      `;

      const closeBtn = toast.querySelector('button');
      const removeToast = () => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(20px)';
        toast.style.transition = 'all 180ms ease';
        setTimeout(() => toast.remove(), 180);
      };

      closeBtn.addEventListener('click', removeToast);
      container.appendChild(toast);
      setTimeout(removeToast, 4800);
    },

    /* ----------------------------------------------------------------------
       7. Reusable Confirmation Modal Dialog
       ---------------------------------------------------------------------- */
    confirmDialog({ title, message, confirmText = 'Confirm Action', cancelText = 'Cancel', danger = false, onConfirm }) {
      let modal = document.getElementById('global-confirm-modal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'global-confirm-modal';
        modal.className = 'modal-backdrop';
        document.body.appendChild(modal);
      }

      modal.innerHTML = `
        <div class="modal-dialog modal-sm" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3 class="modal-title">${this.escapeHtml(title)}</h3>
            <button type="button" class="modal-close-btn" data-dismiss="confirm">&times;</button>
          </div>
          <div class="modal-body">
            <p style="font-size:14px; color:var(--color-text-main); line-height:1.55;">${this.escapeHtml(message)}</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-dismiss="confirm">${this.escapeHtml(cancelText)}</button>
            <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="global-confirm-accept-btn">${this.escapeHtml(confirmText)}</button>
          </div>
        </div>
      `;

      modal.classList.add('open');

      const close = () => modal.classList.remove('open');
      modal.querySelectorAll('[data-dismiss="confirm"]').forEach(btn => btn.addEventListener('click', close));
      modal.querySelector('#global-confirm-accept-btn').addEventListener('click', () => {
        close();
        if (typeof onConfirm === 'function') onConfirm();
      });
    },

    /* ----------------------------------------------------------------------
       8. CSV Export & Print Document Utilities
       ---------------------------------------------------------------------- */
    exportToCSV(filename, headers, rows) {
      const escapeCSV = (val) => {
        const s = val === null || val === undefined ? '' : String(val);
        if (s.includes(',') || s.includes('"') || s.includes('\n')) {
          return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
      };

      const csvLines = [
        headers.map(escapeCSV).join(','),
        ...rows.map(row => row.map(escapeCSV).join(','))
      ];

      const blob = new Blob([csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      this.showToast(`Exported ${rows.length} records to ${filename}`, 'success', 'CSV Export Complete');
    },

    printModal() {
      document.body.classList.add('printing-modal');
      window.print();
      setTimeout(() => {
        document.body.classList.remove('printing-modal');
      }, 500);
    },

    /* ----------------------------------------------------------------------
       9. Icon Refresh (Lucide Icons + Graceful Fallback)
       ---------------------------------------------------------------------- */
    refreshIcons() {
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        try {
          window.lucide.createIcons();
        } catch (e) {
          // Ignore icon init errors if offline
        }
      }
    },

    /* ----------------------------------------------------------------------
       10. URL Path Helper for Multi-Page Navigation
       ---------------------------------------------------------------------- */
    isInsidePagesDir() {
      const path = window.location.pathname.replace(/\\/g, '/');
      return path.includes('/pages/');
    },

    resolvePath(targetPath) {
      const inPages = this.isInsidePagesDir();
      if (targetPath.startsWith('pages/')) {
        return inPages ? targetPath.replace(/^pages\//, '') : targetPath;
      }
      return inPages ? `../${targetPath}` : targetPath;
    }
  };

  App.Utils = Utils;
})(window.LedgerApp);


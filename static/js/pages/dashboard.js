/**
 * ==========================================================================
 * Main Merchant Dashboard Controller (js/pages/dashboard.js)
 * Renders 6 KPI cards, 4 interactive Chart.js visualizations, date range
 * filters, Recent Transactions table, and Customers Requiring Attention.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const DashboardPage = {
    currentRange: '30d',
    chartInstances: {},

    init() {
      this.renderAll();
      this.bindFilterEvents();

      window.addEventListener('ledger:tenant-changed', () => {
        this.renderAll();
      });
      window.addEventListener('ledger:inventory-changed', () => {
        this.renderAll();
      });
    },

    bindFilterEvents() {
      document.querySelectorAll('[data-date-range]').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('[data-date-range]').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.currentRange = btn.getAttribute('data-date-range');

          const customWrap = document.getElementById('dashboard-custom-dates');
          if (customWrap) {
            customWrap.classList.toggle('visible', this.currentRange === 'custom');
          }

          this.renderAll();
          Utils.showToast(`Dashboard metrics & charts filtered for: ${btn.textContent.trim()}`, 'info', 'Date Range Updated');
        });
      });

      const applyCustomBtn = document.getElementById('apply-custom-date-btn');
      if (applyCustomBtn) {
        applyCustomBtn.addEventListener('click', () => {
          this.currentRange = 'custom';
          document.querySelectorAll('[data-date-range]').forEach(b => b.classList.toggle('active', b.getAttribute('data-date-range') === 'custom'));
          this.renderAll();
          Utils.showToast('Custom date range filter applied to financial charts.', 'success');
        });
      }
    },

    async renderAll() {
      const container = document.getElementById('dashboard-kpi-grid');
      if (container) container.innerHTML = '<div class="empty-state">Loading workspace dashboard…</div>';
      const startDate = document.getElementById('dash-start-date')?.value || '';
      const endDate = document.getElementById('dash-end-date')?.value || '';
      let data;
      try {
        data = await App.API.getDashboardSummary(this.currentRange, startDate, endDate);
      } catch (error) {
        if (container) container.innerHTML = `<div class="empty-state text-danger">${Utils.escapeHtml(error.message || 'Dashboard data could not be loaded.')}</div>`;
        ['dashboard-recent-txns-tbody', 'dashboard-attention-list', 'dashboard-inventory-section'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.innerHTML = '<div class="empty-state">Dashboard data is temporarily unavailable.</div>';
        });
        return;
      }
      const currency = data.organization.currency;

      // Update Header Subtitle
      const orgTitleEl = document.getElementById('dashboard-org-subtitle');
      if (orgTitleEl) {
        orgTitleEl.textContent = `${data.organization.name} • ${data.organization.businessType} • Reporting Currency: ${currency}`;
      }

      this.renderKPICards(data.metrics, currency);
      this.renderInventoryOverview(data.inventory);
      this.renderCharts(data, currency);
      this.renderRecentTransactions(data.recentTransactions, currency);
      this.renderAttentionCustomers(data.attentionCustomers, currency);
      Utils.refreshIcons();
    },

    renderInventoryOverview(inventory) {
      const container = document.getElementById('dashboard-inventory-section');
      if (!container || !inventory) return;

      const summary = inventory.summary;
      const alertItems = inventory.alerts || [];

      container.innerHTML = `
        <div class="card-header">
          <div class="card-title-group">
            <h2 class="card-title">
              <i data-lucide="package" style="width:18px;height:18px;color:var(--color-secondary);"></i>
              Inventory &amp; Goods Stock Summary
            </h2>
            <span class="card-subtitle">Real-time product stock levels, low-stock alerts, and out-of-stock tracking</span>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <a href="${Utils.resolvePath('pages/inventory.html?action=new')}" class="btn btn-sm btn-primary">
              <i data-lucide="plus"></i> Add Goods
            </a>
            <a href="${Utils.resolvePath('pages/inventory.html')}" class="btn btn-sm btn-secondary">
              <i data-lucide="boxes"></i> Manage Inventory
            </a>
          </div>
        </div>
        <div class="card-body">
          <div class="kpi-grid-4 mb-4">
            <div class="kpi-card" style="padding:14px 16px;">
              <div class="text-xs font-semibold text-secondary uppercase">Total Goods</div>
              <div class="text-xl font-bold text-primary tabular-nums mt-1">${summary.totalGoods.toLocaleString()}</div>
            </div>
            <div class="kpi-card" style="padding:14px 16px;">
              <div class="text-xs font-semibold text-secondary uppercase">Total Stock Quantity</div>
              <div class="text-xl font-bold text-teal tabular-nums mt-1">${summary.totalStockQuantity.toLocaleString()}</div>
            </div>
            <div class="kpi-card" style="padding:14px 16px;">
              <div class="text-xs font-semibold text-secondary uppercase">Low Stock</div>
              <div class="text-xl font-bold text-warning tabular-nums mt-1">${summary.lowStockCount.toLocaleString()}</div>
            </div>
            <div class="kpi-card" style="padding:14px 16px;">
              <div class="text-xs font-semibold text-secondary uppercase">Out of Stock</div>
              <div class="text-xl font-bold text-danger tabular-nums mt-1">${summary.outOfStockCount.toLocaleString()}</div>
            </div>
          </div>

          ${alertItems.length > 0 ? `
            <div style="background:var(--color-surface-muted); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:12px 14px;">
              <div class="flex items-center justify-between flex-wrap gap-2 mb-2">
                <span class="text-xs font-bold uppercase text-secondary">Goods Needing Immediate Restock (${summary.lowStockCount + summary.outOfStockCount})</span>
                <a href="${Utils.resolvePath('pages/inventory.html?filter=alerts')}" class="text-xs font-semibold">View All Stock Alerts &rarr;</a>
              </div>
              <div class="form-grid">
                ${alertItems.map(item => `
                  <div class="flex items-center justify-between gap-2" style="background:var(--color-surface); padding:10px 12px; border-radius:var(--radius-sm); border:1px solid var(--color-border-subtle);">
                    <div style="min-width:0;">
                      <div class="font-semibold text-sm truncate">${Utils.escapeHtml(item.name)}</div>
                      <div class="text-xs text-secondary">${Utils.escapeHtml(item.sku)} &bull; <strong>${item.quantity} ${Utils.escapeHtml(item.unit)}</strong> (Min: ${item.low_stock_threshold})</div>
                    </div>
                    <div class="flex items-center gap-2" style="flex-shrink:0;">
                      <span class="badge ${item.status === 'out_of_stock' ? 'badge-danger' : 'badge-warning'}">
                        ${item.status === 'out_of_stock' ? 'OUT OF STOCK' : 'LOW STOCK'}
                      </span>
                      <a href="${Utils.resolvePath(`pages/inventory.html?restock=${encodeURIComponent(item.id)}`)}" class="btn btn-xs btn-teal">+ Stock</a>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      `;
    },

    updateCustomerShortcutLimitState() {
      if (!App.API.canAddCustomer) return;
      const addCustLinks = document.querySelectorAll('a[href="customers.html?action=new"]');
      const check = App.API.canAddCustomer();
      addCustLinks.forEach((link) => {
        if (!check.allowed) {
          link.innerHTML = `<i data-lucide="lock"></i> Limit Reached (${check.used}/${check.limit})`;
          link.onclick = (e) => {
            e.preventDefault();
            const root = App.Modals.ensureModalRoot();
            root.innerHTML = `
              <div class="modal-dialog" role="dialog" aria-modal="true">
                <div class="modal-header">
                  <h3 class="modal-title"><i data-lucide="ban" style="color:var(--color-danger);"></i> Subscription Customer Limit Reached</h3>
                  <button type="button" class="modal-close-btn" id="dash-limit-close">&times;</button>
                </div>
                <div class="modal-body">
                  <div class="alert-banner alert-danger mb-4">
                    <i data-lucide="ban"></i>
                    <div class="alert-content">
                      <div class="alert-title">Customer Creation Restricted</div>
                      <div class="alert-desc">${Utils.escapeHtml(check.reason)}</div>
                    </div>
                  </div>
                  <div class="text-xs text-secondary">
                    Current Usage: <strong>${check.used} / ${check.limit} customers</strong> on ${Utils.escapeHtml(check.planName)} Plan.
                  </div>
                </div>
                <div class="modal-footer">
                  <button type="button" class="btn btn-secondary" id="dash-limit-cancel">Close</button>
                  <a href="pricing.html" class="btn btn-primary"><i data-lucide="zap"></i> Upgrade Plan</a>
                </div>
              </div>
            `;
            root.classList.add('open');
            Utils.refreshIcons();
            root.querySelector('#dash-limit-close').onclick = () => App.Modals.close();
            root.querySelector('#dash-limit-cancel').onclick = () => App.Modals.close();
          };
        } else {
          link.innerHTML = `<i data-lucide="user-plus"></i> Add Customer (${check.used}/${check.limit})`;
          link.onclick = null;
        }
      });
    },

    renderKPICards(m, currency) {
      const container = document.getElementById('dashboard-kpi-grid');
      if (!container) return;

      const collectionRatio = Utils.calcPercentage(m.totalCollected, m.totalCreditSales);
      const overdueRatio = Utils.calcPercentage(m.overdueDebts, m.totalReceivables);
      const exposureRatio = Utils.calcPercentage(m.availableCreditExposure, m.totalCreditLimits);

      container.innerHTML = `
        <!-- 1. Total Outstanding Receivables -->
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">1. Total Outstanding Receivables</div>
              <div class="kpi-value mt-2">${Utils.formatCurrency(m.totalReceivables, currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-navy">
              <i data-lucide="landmark"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span class="kpi-trend up-warn">
              <i data-lucide="calendar-range"></i> Current workspace balance
            </span>
            <span>Active ledger debt</span>
          </div>
        </article>

        <!-- 2. Total Collected Payments -->
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">2. Total Collected Payments</div>
              <div class="kpi-value mt-2">${Utils.formatCurrency(m.totalCollected, currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-success">
              <i data-lucide="check-circle-2"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span class="kpi-trend up-good">
              <i data-lucide="arrow-up-right"></i> ${collectionRatio}% recovery rate
            </span>
            <span>Settled receipts</span>
          </div>
        </article>

        <!-- 3. Total Credit Sales -->
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">3. Total Credit Sales</div>
              <div class="kpi-value mt-2">${Utils.formatCurrency(m.totalCreditSales, currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-blue">
              <i data-lucide="shopping-bag"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span class="kpi-trend up-good">
              <i data-lucide="calendar-range"></i> Selected reporting period
            </span>
            <span>Cumulative credit dispatched</span>
          </div>
        </article>

        <!-- 4. Overdue Debts -->
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">4. Overdue Debts</div>
              <div class="kpi-value mt-2 ${m.overdueDebts > 0 ? 'text-danger' : ''}">${Utils.formatCurrency(m.overdueDebts, currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-danger">
              <i data-lucide="alert-octagon"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span class="kpi-trend ${overdueRatio > 20 ? 'down-bad' : 'up-warn'}">
              <i data-lucide="clock"></i> ${overdueRatio}% of receivables
            </span>
            <span>Past agreed Net terms</span>
          </div>
        </article>

        <!-- 5. Active Customers -->
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">5. Active Customers</div>
              <div class="kpi-value mt-2">${m.activeCustomersCount} <span class="text-sm font-medium text-secondary">/ ${m.totalCustomersCount} total</span></div>
            </div>
            <div class="kpi-icon-box kpi-icon-teal">
              <i data-lucide="users"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span class="kpi-trend up-good">
              <i data-lucide="user-check"></i> Verified credit lines
            </span>
            <span>Wholesale trade buyers</span>
          </div>
        </article>

        <!-- 6. Available Credit Exposure -->
        <article class="kpi-card">
          <div class="kpi-card-top">
            <div>
              <div class="kpi-label">6. Available Credit Exposure</div>
              <div class="kpi-value mt-2 text-teal">${Utils.formatCurrency(m.availableCreditExposure, currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-warning">
              <i data-lucide="gauge"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span class="kpi-trend neutral">
              <i data-lucide="shield"></i> ${exposureRatio}% headroom left
            </span>
            <span>Of ${Utils.formatCompactCurrency(m.totalCreditLimits, currency)} total limit</span>
          </div>
        </article>
      `;
    },

    destroyChart(key) {
      if (this.chartInstances[key]) {
        this.chartInstances[key].destroy();
        delete this.chartInstances[key];
      }
    },

    renderCharts(data, currency) {
      if (typeof window.Chart === 'undefined') return;

      const symbol = Utils.getCurrencySymbol(currency).trim();
      const months = data.chartData.months;
      const salesSeries = data.chartData.creditSales;
      const collectionsSeries = data.chartData.collections;

      // 1. Revenue & Collection Overview (Area Line Chart)
      this.destroyChart('revenueCollection');
      const ctx1 = document.getElementById('chart-revenue-collections');
      if (ctx1) {
        this.chartInstances.revenueCollection = new Chart(ctx1, {
          type: 'line',
          data: {
            labels: months,
            datasets: [
              {
                label: `Credit Revenue (${symbol})`,
                data: salesSeries,
                borderColor: '#142B45',
                backgroundColor: 'rgba(20, 43, 69, 0.08)',
                borderWidth: 2.5,
                tension: 0.35,
                fill: true,
                pointRadius: 4,
                pointBackgroundColor: '#142B45'
              },
              {
                label: `Cash Collections (${symbol})`,
                data: collectionsSeries,
                borderColor: '#0D9488',
                backgroundColor: 'rgba(13, 148, 136, 0.12)',
                borderWidth: 2.5,
                tension: 0.35,
                fill: true,
                pointRadius: 4,
                pointBackgroundColor: '#0D9488'
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 12 } } }
            },
            scales: {
              y: {
                beginAtZero: true,
                ticks: {
                  callback: (val) => Utils.formatCompactCurrency(val, currency)
                },
                grid: { color: '#F1F5F9' }
              },
              x: { grid: { display: false } }
            }
          }
        });
      }

      // 2. Credit Sales vs Payments (Grouped Bar Chart)
      this.destroyChart('salesVsPayments');
      const ctx2 = document.getElementById('chart-sales-vs-payments');
      if (ctx2) {
        this.chartInstances.salesVsPayments = new Chart(ctx2, {
          type: 'bar',
          data: {
            labels: months,
            datasets: [
              {
                label: 'Credit Sales Dispatched',
                data: salesSeries,
                backgroundColor: '#2563EB',
                borderRadius: 5
              },
              {
                label: 'Customer Payments Received',
                data: collectionsSeries,
                backgroundColor: '#10B981',
                borderRadius: 5
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 12 } } }
            },
            scales: {
              y: {
                beginAtZero: true,
                ticks: {
                  callback: (val) => Utils.formatCompactCurrency(val, currency)
                },
                grid: { color: '#F1F5F9' }
              },
              x: { grid: { display: false } }
            }
          }
        });
      }

      // 3. Outstanding Debt Distribution (Doughnut Chart)
      this.destroyChart('debtDistribution');
      const ctx3 = document.getElementById('chart-debt-distribution');
      if (ctx3) {
        const distribution = data.chartData.debtDistribution || [0, 0, 0, 0];

        this.chartInstances.debtDistribution = new Chart(ctx3, {
          type: 'doughnut',
          data: {
            labels: ['Current / Active Terms', 'Approaching Limit (80%+)', 'Overdue Accounts', 'Limit Exceeded / Suspended'],
            datasets: [{
              data: distribution,
              backgroundColor: ['#10B981', '#F59E0B', '#EF4444', '#142B45'],
              borderWidth: 2,
              borderColor: '#FFFFFF'
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '64%',
            plugins: {
              legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 12, font: { family: 'Inter', size: 11 } } }
            }
          }
        });
      }

      // 4. Monthly Financial Activity (Net Receivables Movement & Collection Efficiency)
      this.destroyChart('monthlyActivity');
      const ctx4 = document.getElementById('chart-monthly-activity');
      if (ctx4) {
        const netReceivableAdded = salesSeries.map((s, idx) => Math.max(0, s - (collectionsSeries[idx] || 0)));
        this.chartInstances.monthlyActivity = new Chart(ctx4, {
          type: 'bar',
          data: {
            labels: months,
            datasets: [
              {
                type: 'line',
                label: 'Collections Settled',
                data: collectionsSeries,
                borderColor: '#0D9488',
                backgroundColor: '#0D9488',
                borderWidth: 2,
                tension: 0.3
              },
              {
                type: 'bar',
                label: 'Net New Receivable Added',
                data: netReceivableAdded,
                backgroundColor: 'rgba(245, 158, 11, 0.78)',
                borderRadius: 5
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 11 } } }
            },
            scales: {
              y: {
                beginAtZero: true,
                ticks: {
                  callback: (val) => Utils.formatCompactCurrency(val, currency)
                },
                grid: { color: '#F1F5F9' }
              },
              x: { grid: { display: false } }
            }
          }
        });
      }
    },

    renderRecentTransactions(transactions, currency) {
      const tbody = document.getElementById('dashboard-recent-txns-tbody');
      if (!tbody) return;

      if (!transactions || transactions.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center text-secondary" style="padding:28px;">No financial transactions recorded yet.</td></tr>`;
        return;
      }

      tbody.innerHTML = transactions.map(txn => {
        const amount = txn.debit > 0 ? txn.debit : txn.credit;
        const isDebit = txn.debit > 0;
        return `
          <tr>
            <td><span class="ref-code">${Utils.escapeHtml(txn.reference || txn.id)}</span></td>
            <td>
              <a href="${Utils.resolvePath(`pages/customer-details.html?id=${encodeURIComponent(txn.customerId)}`)}" class="table-cell-primary">
                ${Utils.escapeHtml(txn.customerName)}
              </a>
              <div class="table-cell-sub truncate" style="max-width:230px;">${Utils.escapeHtml(txn.description)}</div>
            </td>
            <td>${Utils.getStatusBadge(txn.type)}</td>
            <td class="text-right tabular-nums font-bold ${isDebit ? 'text-danger' : 'text-success'}">
              ${isDebit ? '+' : '-'}${Utils.formatCurrency(amount, currency)}
            </td>
            <td class="text-secondary">${Utils.formatDate(txn.date)}</td>
            <td>${Utils.getStatusBadge(txn.status || 'Posted')}</td>
            <td class="text-right">
              <div class="table-actions">
                <button type="button" class="btn btn-sm btn-secondary" data-inspect-txn="${Utils.escapeHtml(txn.id)}" title="Inspect Ledger Entry">
                  <i data-lucide="eye"></i> View
                </button>
              </div>
            </td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('[data-inspect-txn]').forEach(btn => {
        btn.addEventListener('click', () => {
          const txn = transactions.find(item => String(item.id) === btn.getAttribute('data-inspect-txn'));
          if (!txn || !App.Modals) return;
          const root = App.Modals.ensureModalRoot();
          const amount = txn.debit > 0 ? txn.debit : txn.credit;
          root.innerHTML = `<div class="modal-dialog" role="dialog" aria-modal="true"><div class="modal-header"><h3 class="modal-title">Ledger entry ${Utils.escapeHtml(txn.reference || txn.id)}</h3><button type="button" class="modal-close-btn" data-close-entry aria-label="Close">&times;</button></div><div class="modal-body"><p><strong>Customer:</strong> ${Utils.escapeHtml(txn.customerName)}</p><p><strong>Type:</strong> ${Utils.escapeHtml(txn.type)}</p><p><strong>Amount:</strong> ${Utils.formatCurrency(amount, currency)}</p><p><strong>Date:</strong> ${Utils.formatDate(txn.date)}</p><p><strong>Status:</strong> ${Utils.escapeHtml(txn.status || 'Posted')}</p><p><strong>Description:</strong> ${Utils.escapeHtml(txn.description || '—')}</p></div><div class="modal-footer"><button type="button" class="btn btn-secondary" data-close-entry>Close</button></div></div>`;
          root.classList.add('open');
          root.querySelectorAll('[data-close-entry]').forEach(close => close.addEventListener('click', () => App.Modals.close()));
        });
      });
    },

    renderAttentionCustomers(customers, currency) {
      const container = document.getElementById('dashboard-attention-list');
      if (!container) return;

      if (!customers || customers.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon"><i data-lucide="check-circle"></i></div>
            <div class="font-semibold">All Customer Accounts in Good Standing</div>
            <div class="text-xs text-secondary">No customers are currently exceeding limits or past due.</div>
          </div>
        `;
        return;
      }

      container.innerHTML = customers.map(c => {
        const utilPct = Utils.calcPercentage(c.outstandingBalance, c.creditLimit);
        const meterClass = utilPct >= 100 || c.status === 'Suspended'
          ? 'status-danger'
          : utilPct >= 80
            ? 'status-warning'
            : 'status-safe';

        return `
          <div class="attention-item">
            <div class="attention-customer-meta">
              <div class="attention-customer-name">
                <a href="${Utils.resolvePath(`pages/customer-details.html?id=${encodeURIComponent(c.id)}`)}" style="color:var(--color-text-heading);">
                  ${Utils.escapeHtml(c.businessName)}
                </a>
                ${Utils.getStatusBadge(c.status)}
              </div>
              <div class="attention-customer-sub">
                ${Utils.escapeHtml(c.fullName)} &bull; ${Utils.escapeHtml(c.phone)}
                ${c.overdueAmount > 0 ? `&bull; <strong class="text-danger">Overdue: ${Utils.formatCurrency(c.overdueAmount, currency)}</strong>` : ''}
              </div>
              <div class="credit-meter mt-2" style="max-width:280px;">
                <div class="credit-meter-track">
                  <div class="credit-meter-fill ${meterClass}" style="width:${Math.min(100, utilPct)}%;"></div>
                </div>
                <div class="flex justify-between text-xs text-secondary">
                  <span>Used: ${utilPct}%</span>
                  <span>Limit: ${Utils.formatCompactCurrency(c.creditLimit, currency)}</span>
                </div>
              </div>
            </div>

            <div class="attention-metrics">
              <div class="text-xs text-secondary">Outstanding Debt</div>
              <div class="attention-amount">${Utils.formatCurrency(c.outstandingBalance, currency)}</div>
              <div class="flex gap-1 mt-1">
                <a href="${Utils.resolvePath(`pages/payments.html?customer=${encodeURIComponent(c.id)}`)}" class="btn btn-sm btn-teal">Record Payment</a>
                <a href="${Utils.resolvePath(`pages/customer-details.html?id=${encodeURIComponent(c.id)}`)}" class="btn btn-sm btn-secondary">Profile</a>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
  };

  App.Pages.dashboard = DashboardPage;
})(window.LedgerApp);

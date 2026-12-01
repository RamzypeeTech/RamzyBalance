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
      this.bindExpenseForm();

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

      const cashFlowMonth = document.getElementById('dashboard-cashflow-month-filter');
      if (cashFlowMonth) {
        cashFlowMonth.max = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
        if (!cashFlowMonth.value) cashFlowMonth.value = cashFlowMonth.max;
        cashFlowMonth.addEventListener('change', () => this.renderAll());
      }
      const dailySalesMonth = document.getElementById('dashboard-daily-sales-month-filter');
      if (dailySalesMonth) {
        dailySalesMonth.max = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
        if (!dailySalesMonth.value) dailySalesMonth.value = dailySalesMonth.max;
        dailySalesMonth.addEventListener('change', () => this.renderAll());
      }
    },

    bindExpenseForm() {
      const form = document.getElementById('dashboard-expense-form');
      if (!form || form.dataset.bound === 'true') return;
      form.dataset.bound = 'true';
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const message = document.getElementById('expense-form-message');
        const button = document.getElementById('expense-submit-btn');
        if (message) message.textContent = '';
        if (button) button.disabled = true;
        try {
          await App.API.createExpense({
            amount: document.getElementById('expense-amount').value,
            category: document.getElementById('expense-category').value,
            date: document.getElementById('expense-date').value,
            note: document.getElementById('expense-note').value.trim()
          });
          document.getElementById('expense-amount').value = '';
          document.getElementById('expense-category').value = '';
          document.getElementById('expense-note').value = '';
          if (message) message.textContent = 'Expense saved.';
          await this.renderAll();
        } catch (error) {
          if (message) message.textContent = error.message || 'Could not save this expense.';
          Utils.showToast(error.message || 'Could not save this expense.', 'danger', 'Expense Not Saved');
        } finally {
          if (button) button.disabled = false;
        }
      });
    },

    async renderAll() {
      const container = document.getElementById('dashboard-kpi-grid');
      if (container) container.innerHTML = '<div class="empty-state">Loading workspace dashboard…</div>';
      const startDate = document.getElementById('dash-start-date')?.value || '';
      const endDate = document.getElementById('dash-end-date')?.value || '';
      const monthFilter = document.getElementById('dashboard-cashflow-month-filter');
      const cashFlowMonth = monthFilter?.value || '';
      const dailySalesMonth = document.getElementById('dashboard-daily-sales-month-filter')?.value || '';
      let data;
      try {
        data = await App.API.getDashboardSummary(this.currentRange, startDate, endDate, cashFlowMonth, dailySalesMonth);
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
      this.renderDailySales(data, currency);
      this.renderCashFlow(data, currency);
      this.renderInventoryOverview(data.inventory);
      this.renderCharts(data, currency);
      if (window.RamzyBalanceTheme) window.RamzyBalanceTheme.syncCharts();
      this.renderRecentTransactions(data.recentTransactions, currency);
      this.renderAttentionCustomers(data.attentionCustomers, currency);
      Utils.refreshIcons();
    },

    renderDailySales(data, currency) {
      const section = document.getElementById('dashboard-daily-sales-section');
      const history = data.dailySalesHistory;
      const allowed = data.dailySalesAccess === true && history;
      if (section) section.classList.toggle('hidden', !allowed);
      if (!allowed) return;

      const monthFilter = document.getElementById('dashboard-daily-sales-month-filter');
      if (monthFilter) {
        monthFilter.value = history.month;
        monthFilter.max = (data.today || '').slice(0, 7);
      }
      const monthLabel = document.getElementById('dashboard-daily-sales-month');
      if (monthLabel) monthLabel.textContent = `${history.label} · through ${Utils.formatDate(history.end)}`;
      const totals = history.totals || {};
      const summary = document.getElementById('dashboard-daily-sales-summary');
      const cards = [
        { label: 'Credit Sales', value: totals.creditSales || 0, color: 'text-primary', icon: 'shopping-bag' },
        { label: 'Collections Received', value: totals.collections || 0, color: 'text-teal', icon: 'arrow-down-left' }
      ];
      if (history.includesExpenses === true) cards.push(
        { label: 'Expenses', value: totals.expenses || 0, color: 'text-warning', icon: 'arrow-up-right' },
        { label: 'Net Cash Flow', value: totals.netCashFlow || 0, color: (totals.netCashFlow || 0) < 0 ? 'text-danger' : 'text-primary', icon: 'activity' }
      );
      if (summary) summary.innerHTML = cards.map(card => `
        <article class="kpi-card dashboard-cashflow-kpi">
          <div><div class="text-xs font-semibold text-secondary uppercase">${Utils.escapeHtml(card.label)}</div>
            <div class="text-xl font-bold ${card.color} tabular-nums mt-2">${Utils.formatCurrency(card.value, currency)}</div></div>
          <div class="kpi-icon-box"><i data-lucide="${card.icon}"></i></div>
        </article>
      `).join('');

      const head = document.getElementById('dashboard-daily-sales-head');
      const body = document.getElementById('dashboard-daily-sales-rows');
      const withExpenses = history.includesExpenses === true;
      if (head) head.innerHTML = `<tr><th>Date</th><th class="text-right">Credit Sales</th><th class="text-right">Collections</th>${withExpenses ? '<th class="text-right">Expenses</th><th class="text-right">Net Cash Flow</th>' : ''}</tr>`;
      if (body) body.innerHTML = (history.rows || []).map(row => `
        <tr><td>${Utils.formatDate(row.date)}</td>
          <td class="text-right font-semibold">${Utils.formatCurrency(row.creditSales, currency)}</td>
          <td class="text-right font-semibold text-teal">${Utils.formatCurrency(row.collections, currency)}</td>
          ${withExpenses ? `<td class="text-right">${Utils.formatCurrency(row.expenses, currency)}</td><td class="text-right font-semibold ${row.netCashFlow < 0 ? 'text-danger' : 'text-primary'}">${Utils.formatCurrency(row.netCashFlow, currency)}</td>` : ''}
        </tr>
      `).join('') || `<tr><td colspan="${withExpenses ? 5 : 3}" class="text-center text-secondary">No daily records are available for this month.</td></tr>`;
      Utils.refreshIcons();
    },

    renderCashFlow(data, currency) {
      const section = document.getElementById('dashboard-cashflow-section');
      const upsell = document.getElementById('dashboard-expense-upgrade');
      const summary = document.getElementById('dashboard-cashflow-summary');
      const expenseList = document.getElementById('dashboard-expense-list');
      const form = document.getElementById('dashboard-expense-form');
      const monthFilter = document.getElementById('dashboard-cashflow-month-filter');
      const canAccess = data.expenseAccess === true && data.monthlyCashFlow;
      if (section) section.classList.toggle('hidden', !canAccess);
      if (upsell) upsell.classList.toggle('hidden', canAccess);
      if (!canAccess) {
        this.destroyChart('cashFlow');
        return;
      }

      const totals = data.monthlyCashFlow;
      if (monthFilter) {
        monthFilter.value = data.cashFlowMonth || monthFilter.value;
        monthFilter.max = (data.today || '').slice(0, 7);
      }
      const monthLabel = document.getElementById('dashboard-cashflow-month');
      if (monthLabel) monthLabel.textContent = `${totals.month} · through ${Utils.formatDate(totals.end)}`;
      const symbol = Utils.getCurrencySymbol(currency).trim();
      const summaryCards = [
        { label: 'Total Money In (Collections)', value: totals.collections, color: 'text-teal', icon: 'arrow-down-left' },
        { label: 'Total Money Out (Expenses)', value: totals.expenses, color: 'text-warning', icon: 'arrow-up-right' },
        { label: 'Net Cash Flow (In − Out)', value: totals.net, color: totals.net < 0 ? 'text-danger' : 'text-primary', icon: 'activity' }
      ];
      if (summary) summary.innerHTML = summaryCards.map(card => `
        <article class="kpi-card dashboard-cashflow-kpi">
          <div><div class="text-xs font-semibold text-secondary uppercase">${Utils.escapeHtml(card.label)}</div>
            <div class="text-xl font-bold ${card.color} tabular-nums mt-2">${Utils.formatCurrency(card.value, currency)}</div></div>
          <div class="kpi-icon-box"><i data-lucide="${card.icon}"></i></div>
        </article>
      `).join('');

      const currencySymbol = document.getElementById('expense-currency-symbol');
      if (currencySymbol) currencySymbol.textContent = symbol;
      const expenseDate = document.getElementById('expense-date');
      if (expenseDate) {
        expenseDate.max = data.today;
        const monthChanged = monthFilter && monthFilter.dataset.loadedMonth !== data.cashFlowMonth;
        if (!expenseDate.value || monthChanged) {
          const isCurrentMonth = data.cashFlowMonth === data.today.slice(0, 7);
          const defaultDay = isCurrentMonth ? data.today.slice(-2) : String(new Date(Number(data.cashFlowMonth.slice(0, 4)), Number(data.cashFlowMonth.slice(5, 7)), 0).getDate()).padStart(2, '0');
          expenseDate.value = `${data.cashFlowMonth}-${defaultDay}`;
        }
        if (monthFilter) monthFilter.dataset.loadedMonth = data.cashFlowMonth;
      }
      const canManage = data.canManageExpenses === true;
      if (form) {
        form.querySelectorAll('input, select, button').forEach(input => { input.disabled = !canManage; });
        let notice = form.querySelector('.expense-role-notice');
        if (!canManage && !notice) {
          notice = document.createElement('p');
          notice.className = 'text-xs text-secondary expense-role-notice';
          notice.textContent = 'You can view expenses, but your staff role cannot record or void them.';
          form.querySelector('.card-body')?.appendChild(notice);
        } else if (canManage && notice) notice.remove();
      }

      const rows = data.monthlyExpenses || [];
      if (expenseList) {
        expenseList.innerHTML = rows.length ? rows.map(expense => `
          <tr>
            <td>${Utils.formatDate(expense.date)}</td>
            <td><strong>${Utils.escapeHtml(expense.categoryLabel)}</strong><div class="table-cell-sub">${Utils.escapeHtml(expense.note || '—')}</div></td>
            <td class="text-right font-semibold">${Utils.formatCurrency(expense.amount, currency)}</td>
            <td>${canManage ? `<button type="button" class="btn btn-sm btn-ghost text-danger" data-void-expense="${Number(expense.id)}" aria-label="Void expense">Void</button>` : '—'}</td>
          </tr>
        `).join('') : '<tr><td colspan="4" class="text-center text-secondary">No expenses recorded for this month yet.</td></tr>';
        expenseList.querySelectorAll('[data-void-expense]').forEach(button => {
          button.onclick = async () => {
            if (!window.confirm('Void this expense? It will be removed from totals while its audit record is kept.')) return;
            button.disabled = true;
            try {
              await App.API.voidExpense(button.dataset.voidExpense);
              await this.renderAll();
            } catch (error) {
              button.disabled = false;
              Utils.showToast(error.message || 'Could not void this expense.', 'danger', 'Expense Not Updated');
            }
          };
        });
      }

      this.renderCashFlowChart(data.cashFlowChart, currency);
    },

    renderCashFlowChart(data, currency) {
      if (typeof window.Chart === 'undefined' || !data) return;
      this.destroyChart('cashFlow');
      const canvas = document.getElementById('chart-monthly-cash-flow');
      if (!canvas) return;
      this.chartInstances.cashFlow = new Chart(canvas, {
        type: 'bar',
        data: {
          labels: data.months,
          datasets: [
            { label: 'Collections', data: data.collections, backgroundColor: '#0D9488', borderRadius: 5 },
            { label: 'Expenses', data: data.expenses, backgroundColor: '#F59E0B', borderRadius: 5 },
            { type: 'line', label: 'Net cash flow', data: data.net, borderColor: '#2563EB', backgroundColor: '#2563EB', borderWidth: 2.5, tension: .3, pointRadius: 3 }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { position: 'top', labels: { usePointStyle: true, boxWidth: 8, font: { family: 'Inter', size: 12 } } } },
          scales: {
            y: { ticks: { callback: value => Utils.formatCompactCurrency(value, currency) }, grid: { color: '#F1F5F9' } },
            x: { grid: { display: false } }
          }
        }
      });
    },

    renderInventoryOverview(inventory) {
      const container = document.getElementById('dashboard-inventory-section');
      if (!container || !inventory) return;

      const summary = inventory.summary;
      const alertItems = inventory.alerts || [];
      const products = Array.isArray(inventory.products) ? inventory.products : [];
      const formatQuantity = value => (Number(value) || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });
      const stockByUnit = products.reduce((totals, product) => {
        const unit = String(product.unit || 'Units').trim() || 'Units';
        totals[unit] = (totals[unit] || 0) + (Number(product.quantity) || 0);
        return totals;
      }, {});
      const stockTotalsLabel = Object.entries(stockByUnit).map(([unit, quantity]) => `${formatQuantity(quantity)} ${unit}`).join(' · ') || '0';
      const statusLabel = status => status === 'out_of_stock' ? 'Out of stock' : status === 'low_stock' ? 'Low stock' : 'In stock';
      const statusClass = status => status === 'out_of_stock' ? 'badge-danger' : status === 'low_stock' ? 'badge-warning' : 'badge-success';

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
              <div class="text-xs font-semibold text-secondary uppercase">Stock by Unit</div>
              <div class="text-xl font-bold text-teal tabular-nums mt-1">${Utils.escapeHtml(stockTotalsLabel)}</div>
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

          <div class="mt-4">
            <div class="flex items-center justify-between flex-wrap gap-2 mb-2">
              <div>
                <h3 class="font-semibold text-primary">Goods in Inventory</h3>
                <div class="text-xs text-secondary">All ${products.length.toLocaleString()} active goods saved for this business</div>
              </div>
              <a href="${Utils.resolvePath('pages/inventory.html')}" class="text-xs font-semibold">Open Inventory &amp; Goods &rarr;</a>
            </div>
            ${products.length ? `
              <div class="table-container" style="max-height:480px;overflow:auto;">
                <table class="data-table">
                  <thead><tr>
                    <th>Product</th><th>Category / Supplier</th><th>Stock</th><th>Reorder level</th>
                    <th>Cost price</th><th>Selling price</th><th>Location stock</th><th>Status</th><th>Updated</th>
                  </tr></thead>
                  <tbody>
                    ${products.map(product => {
                      const locations = Array.isArray(product.locations) ? product.locations : [];
                      const locationText = locations.length
                        ? locations.map(location => `${Utils.escapeHtml(location.location)}: ${formatQuantity(location.quantity)} ${Utils.escapeHtml(product.unit || 'units')}`).join('<br>')
                        : 'Not assigned';
                      return `<tr>
                        <td><div class="font-semibold">${Utils.escapeHtml(product.name)}</div>
                          <div class="text-xs text-secondary">${Utils.escapeHtml(product.sku || 'No SKU')}</div>
                          ${product.description ? `<div class="text-xs text-secondary">${Utils.escapeHtml(product.description)}</div>` : ''}</td>
                        <td><div>${Utils.escapeHtml(product.category || 'General Goods')}</div>
                          <div class="text-xs text-secondary">${Utils.escapeHtml(product.supplier || 'No supplier')}</div></td>
                        <td class="font-semibold tabular-nums">${formatQuantity(product.quantity)} ${Utils.escapeHtml(product.unit || 'units')}</td>
                        <td class="tabular-nums">${formatQuantity(product.low_stock_threshold)} ${Utils.escapeHtml(product.unit || 'units')}</td>
                        <td class="tabular-nums">${Utils.formatCurrency(Number(product.cost_price) || 0, currency)}</td>
                        <td class="tabular-nums">${Utils.formatCurrency(Number(product.selling_price) || 0, currency)}</td>
                        <td class="text-xs">${locationText}</td>
                        <td><span class="badge ${statusClass(product.status)}">${statusLabel(product.status)}</span></td>
                        <td class="text-xs">${Utils.escapeHtml(String(product.last_updated || product.date_added || '').slice(0, 10) || '—')}</td>
                      </tr>`;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            ` : '<div class="empty-state">No goods have been added to this business inventory yet.</div>'}
          </div>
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
              <div class="kpi-label">3. Today's Sales</div>
              <div class="kpi-value mt-2">${Utils.formatCurrency(m.todaySales || 0, currency)}</div>
            </div>
            <div class="kpi-icon-box kpi-icon-blue">
              <i data-lucide="shopping-bag"></i>
            </div>
          </div>
          <div class="kpi-footer">
            <span class="kpi-trend up-good">
              <i data-lucide="calendar-check"></i> ${Utils.formatCurrency(m.todayCollections || 0, currency)} collected today
            </span>
            <span>Credit sales recorded today</span>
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

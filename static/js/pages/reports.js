/**
 * ==========================================================================
 * Financial Reports & Debt Aging Analytics Controller (js/pages/reports.js)
 * Implements all 8 required financial reports, 4-bucket Debt Aging Analysis
 * (0-30, 31-60, 61-90, 90+ days), interactive Chart.js visuals, CSV export,
 * and printable executive report layout.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const ReportsPage = {
    activeReportType: 'receivables',
    dateRange: '30d',
    charts: {},
    currentReportExportData: { filename: 'report.csv', headers: [], rows: [] },

    async init() {
      const rangeSelect = document.getElementById('reports-date-filter');
      if (rangeSelect) this.dateRange = rangeSelect.value || this.dateRange;
      const ytdOption = rangeSelect && rangeSelect.querySelector('option[value="ytd"]');
      if (ytdOption) ytdOption.textContent = `Period: Year to Date (${Utils.getTodayISO().slice(0, 4)})`;
      this.bindEvents();
      await this.refreshData();

      window.addEventListener('load', () => {
        if (Object.keys(this.charts).length === 0 && typeof window.Chart !== 'undefined') {
          this.renderCharts();
        }
      });

      window.addEventListener('ledger:tenant-changed', () => {
        this.refreshData();
      });
    },

    async refreshData() {
      try {
        await App.API.loadBusinessDataFromBackend();
        this.renderAll();
        await this.renderProTools();
      } catch (err) {
        Utils.showToast(err.message || 'Report data could not be loaded from the database.', 'danger', 'Reports Load Failed');
      }
    },

    async renderProTools() {
      let container = document.getElementById('pro-plan-tools');
      if (!container) {
        container = document.createElement('section');
        container.id = 'pro-plan-tools';
        container.style.marginTop = '28px';
        (document.querySelector('main') || document.querySelector('.page-content') || document.body).appendChild(container);
      }
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      if (subscription.plan_id !== 'pro' || subscription.status !== 'active') {
        container.innerHTML = `<div class="card"><div class="card-body"><h2 class="card-title">Pro controls: profit, supplier debt &amp; audit</h2><p class="text-secondary">Debtor aging, true profit reporting, supplier invoices, owner audit history and warehouse stock splits are reserved for the active Pro plan.</p><a class="btn btn-primary" href="pricing.html">View Pro Plan</a></div></div>`;
        return;
      }
      try {
        const month = Utils.getTodayISO().slice(0, 7);
        const [analytics, supplierData, auditRows] = await Promise.all([
          App.API.drfRequest(`/api/pro/analytics/?month=${encodeURIComponent(month)}`),
          App.API.drfRequest('/api/pro/suppliers/invoices/'),
          App.API.drfRequest('/api/pro/audit/').catch(() => [])
        ]);
        const org = App.API.getActiveOrg();
        const aging = analytics.aging || {};
        const profit = analytics.profitability || {};
        const bucketCards = Object.entries(aging).map(([key, row]) => `<div class="kpi-card"><div class="kpi-label">${Utils.escapeHtml(row.label)}</div><div class="kpi-value">${Utils.formatCurrency(row.amount, org.currency)}</div><div class="text-xs text-secondary">${row.customer_count} customers</div></div>`).join('');
        const products = (profit.products || []).slice(0, 12).map(row => `<tr><td>${Utils.escapeHtml(row.name)}</td><td class="text-right">${Utils.formatCurrency(row.sales, org.currency)}</td><td class="text-right">${row.cost_known ? Utils.formatCurrency(row.cogs, org.currency) : 'Cost not matched'}</td><td class="text-right">${row.cost_known ? Utils.formatCurrency(row.gross_profit, org.currency) : 'Unavailable'}</td></tr>`).join('') || '<tr><td colspan="4">No linked product sales recorded this month.</td></tr>';
        const suppliers = (supplierData.invoices || []).map(row => `<tr><td>${Utils.escapeHtml(row.supplier_name)}</td><td>${Utils.escapeHtml(row.invoice_number)}</td><td>${Utils.escapeHtml(row.due_date || '—')}</td><td class="text-right">${Utils.formatCurrency(row.balance, org.currency)}</td><td>${Utils.escapeHtml(row.status)}</td><td><button class="btn btn-sm btn-outline" data-supplier-pay="${row.id}" ${row.balance <= 0 ? 'disabled' : ''}>Record payment</button></td></tr>`).join('') || '<tr><td colspan="6">No supplier invoices recorded.</td></tr>';
        const audit = (auditRows || []).slice(0, 30).map(row => `<tr><td>${Utils.escapeHtml(new Date(row.created_at).toLocaleString())}</td><td>${Utils.escapeHtml(row.actor)}</td><td>${Utils.escapeHtml(row.action)}</td><td>${Utils.escapeHtml(row.reference || `${row.object_type} ${row.object_id}`)}</td><td><details><summary>Before / after</summary><pre style="white-space:pre-wrap">${Utils.escapeHtml(JSON.stringify({ before: row.before, after: row.after, reason: row.reason }, null, 2))}</pre></details></td></tr>`).join('') || '<tr><td colspan="5">No audit events have been recorded yet.</td></tr>';
        container.innerHTML = `
          <div class="card mb-4"><div class="card-header"><div><h2 class="card-title">Pro debtor aging</h2><p class="text-xs text-secondary">Outstanding invoice balances grouped by days past due.</p></div></div><div class="card-body"><div class="kpi-grid-4">${bucketCards}</div></div></div>
          <div class="card mb-4"><div class="card-header"><div><h2 class="card-title">Net profit &amp; product margins · ${Utils.escapeHtml(month)}</h2><p class="text-xs text-secondary">Sales − cost of goods sold − expenses. Product costs are snapshotted when a sale line matches an inventory item.</p></div></div><div class="card-body"><div class="kpi-grid-4"><div class="kpi-card"><div class="kpi-label">Sales</div><div class="kpi-value">${Utils.formatCurrency(profit.sales, org.currency)}</div></div><div class="kpi-card"><div class="kpi-label">Known Cost of Goods</div><div class="kpi-value">${Utils.formatCurrency(profit.cogs, org.currency)}</div></div><div class="kpi-card"><div class="kpi-label">Expenses</div><div class="kpi-value">${Utils.formatCurrency(profit.expenses, org.currency)}</div></div><div class="kpi-card"><div class="kpi-label">Net Profit</div><div class="kpi-value">${profit.cogs_complete ? Utils.formatCurrency(profit.net_profit, org.currency) : 'Incomplete costs'}</div></div></div><p class="text-xs text-secondary mt-2">Product cost coverage: ${profit.cost_coverage_percent}% (${profit.known_lines}/${profit.total_lines} sale lines have a matched inventory cost). A complete Net Profit is shown only when every recorded sale line has a known cost.</p><div class="table-responsive mt-4"><table class="data-table"><thead><tr><th>Product</th><th class="text-right">Sales</th><th class="text-right">COGS</th><th class="text-right">Gross Profit</th></tr></thead><tbody>${products}</tbody></table></div></div></div>
          <div class="card mb-4"><div class="card-header"><div><h2 class="card-title">Supplier invoices &amp; accounts payable</h2><p class="text-xs text-secondary">Outstanding supplier balance: ${Utils.formatCurrency(supplierData.outstanding, org.currency)}</p></div></div><div class="card-body"><form id="pro-supplier-invoice-form" class="form-grid"><div class="form-group"><label class="form-label">Supplier</label><input name="supplier_name" class="form-control" required maxlength="200"></div><div class="form-group"><label class="form-label">Supplier invoice number</label><input name="invoice_number" class="form-control" required maxlength="80"></div><div class="form-group"><label class="form-label">Amount</label><input name="amount" type="number" min="0.01" step="0.01" class="form-control" required></div><div class="form-group"><label class="form-label">Issue date</label><input name="issue_date" type="date" max="${Utils.getTodayISO()}" class="form-control" value="${Utils.getTodayISO()}" required></div><div class="form-group"><label class="form-label">Due date (optional)</label><input name="due_date" type="date" class="form-control"></div><div class="form-group"><label class="form-label">Supplier phone (optional)</label><input name="supplier_phone" class="form-control" maxlength="32"></div><div class="form-group form-col-full"><label class="form-label">Notes (optional)</label><input name="notes" class="form-control" maxlength="500"></div><div class="form-group form-col-full"><label class="form-label">Reason for a past-dated supplier invoice (owner only)</label><input name="auditReason" class="form-control" maxlength="500"></div><div class="form-group form-col-full"><button class="btn btn-primary" type="submit">Record Supplier Invoice</button></div></form><div class="table-responsive mt-4"><table class="data-table"><thead><tr><th>Supplier</th><th>Invoice</th><th>Due</th><th class="text-right">Balance</th><th>Status</th><th></th></tr></thead><tbody>${suppliers}</tbody></table></div></div></div>
          <div class="card"><div class="card-header"><div><h2 class="card-title">Pro anti-fraud audit trail</h2><p class="text-xs text-secondary">Recent edits, voids, sales, payments, price changes and inventory activity.</p></div></div><div class="table-responsive"><table class="data-table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Values / reason</th></tr></thead><tbody>${audit}</tbody></table></div></div>`;
        const form = document.getElementById('pro-supplier-invoice-form');
        form.addEventListener('submit', async event => {
          event.preventDefault();
          const payload = Object.fromEntries(new FormData(form).entries());
          try { await App.API.drfRequest('/api/pro/suppliers/invoices/', { method: 'POST', body: JSON.stringify(payload) }); await this.renderProTools(); }
          catch (error) { Utils.showToast(error.message || 'Supplier invoice could not be saved.', 'danger'); }
        });
        container.querySelectorAll('[data-supplier-pay]').forEach(button => button.addEventListener('click', async () => {
          const invoiceId = button.getAttribute('data-supplier-pay');
          const amount = window.prompt('Enter the supplier payment amount:');
          if (!amount) return;
          const reference = window.prompt('Payment reference (optional):') || '';
          try { await App.API.drfRequest(`/api/pro/suppliers/invoices/${encodeURIComponent(invoiceId)}/payments/`, { method: 'POST', body: JSON.stringify({ amount, date: Utils.getTodayISO(), reference, method: 'Bank Transfer' }) }); await this.renderProTools(); }
          catch (error) { Utils.showToast(error.message || 'Supplier payment could not be recorded.', 'danger'); }
        }));
        Utils.refreshIcons();
      } catch (error) {
        container.innerHTML = `<div class="card"><div class="card-body"><h2 class="card-title">Pro controls could not load</h2><p class="text-secondary">${Utils.escapeHtml(error.message || 'Reload this page to retry.')}</p></div></div>`;
      }
    },

    periodStart() {
      const today = Utils.getTodayISO();
      if (this.dateRange === 'today') return today;
      if (this.dateRange === 'ytd') return `${today.slice(0, 4)}-01-01`;
      const days = this.dateRange === '7d' ? 7 : this.dateRange === '90d' ? 90 : 30;
      const start = new Date(`${today}T00:00:00`);
      start.setDate(start.getDate() - (days - 1));
      return `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    },

    inSelectedPeriod(dateValue) {
      const date = String(dateValue || '').slice(0, 10);
      return date >= this.periodStart() && date <= Utils.getTodayISO();
    },

    bindEvents() {
      document.querySelectorAll('[data-report-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('[data-report-tab]').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this.activeReportType = btn.getAttribute('data-report-tab');
          this.renderActiveReportTable();
        });
      });

      const rangeSelect = document.getElementById('reports-date-filter');
      if (rangeSelect) {
        rangeSelect.addEventListener('change', () => {
          this.dateRange = rangeSelect.value;
          this.renderAll();
          Utils.showToast(`Financial reports recalculated for period: ${rangeSelect.options[rangeSelect.selectedIndex].text}`, 'info');
        });
      }

      const exportBtn = document.getElementById('export-active-report-csv');
      if (exportBtn) {
        exportBtn.addEventListener('click', () => {
          const d = this.currentReportExportData;
          Utils.exportToCSV(d.filename, d.headers, d.rows);
        });
      }

      const printBtn = document.getElementById('print-active-report-btn');
      if (printBtn) {
        printBtn.addEventListener('click', () => window.print());
      }
    },

    computeAgingBuckets() {
      const org = App.API.getActiveOrg();
      const today = Utils.getTodayISO();
      const buckets = {
        b0_30: { label: '0–30 Days Overdue', amount: 0, count: 0, invoices: [] },
        b31_60: { label: '31–60 Days Overdue', amount: 0, count: 0, invoices: [] },
        b61_90: { label: '61–90 Days Overdue', amount: 0, count: 0, invoices: [] },
        b90_plus: { label: '90+ Days Overdue', amount: 0, count: 0, invoices: [] }
      };

      (org.invoices || []).forEach(inv => {
        if (inv.remainingBalance <= 0) return;
        if (inv.dueDate && inv.dueDate > today) return;
        const ageDays = Math.max(0, Utils.daysBetween(inv.dueDate || inv.issueDate, today));
        if (ageDays <= 30) {
          buckets.b0_30.amount = Utils.safeAdd(buckets.b0_30.amount, inv.remainingBalance);
          buckets.b0_30.count++;
          buckets.b0_30.invoices.push({ ...inv, ageDays });
        } else if (ageDays <= 60) {
          buckets.b31_60.amount = Utils.safeAdd(buckets.b31_60.amount, inv.remainingBalance);
          buckets.b31_60.count++;
          buckets.b31_60.invoices.push({ ...inv, ageDays });
        } else if (ageDays <= 90) {
          buckets.b61_90.amount = Utils.safeAdd(buckets.b61_90.amount, inv.remainingBalance);
          buckets.b61_90.count++;
          buckets.b61_90.invoices.push({ ...inv, ageDays });
        } else {
          buckets.b90_plus.amount = Utils.safeAdd(buckets.b90_plus.amount, inv.remainingBalance);
          buckets.b90_plus.count++;
          buckets.b90_plus.invoices.push({ ...inv, ageDays });
        }
      });

      return buckets;
    },

    renderAll() {
      this.renderAgingAnalysis();
      this.renderCharts();
      this.renderActiveReportTable();
      Utils.refreshIcons();
    },

    renderAgingAnalysis() {
      const container = document.getElementById('debt-aging-buckets-grid');
      if (!container) return;

      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      if (subscription.plan_id !== 'pro' || subscription.status !== 'active') {
        container.innerHTML = `<div class="alert-banner alert-warning"><i data-lucide="lock"></i><div class="alert-content"><div class="alert-title">Pro plan report</div><div class="alert-desc">Debtor aging by days overdue is available on the active Pro plan.</div></div></div>`;
        return;
      }

      const org = App.API.getActiveOrg();
      const b = this.computeAgingBuckets();
      const totalAged = Utils.safeAdd(b.b0_30.amount, b.b31_60.amount, b.b61_90.amount, b.b90_plus.amount);

      container.innerHTML = `
        <div class="aging-bucket-card bucket-0-30">
          <div class="flex justify-between items-center">
            <span class="text-xs font-bold text-secondary" style="text-transform:uppercase;">0–30 Days</span>
            <span class="badge badge-success">${b.b0_30.count} Invoices</span>
          </div>
          <div class="kpi-value mt-1">${Utils.formatCurrency(b.b0_30.amount, org.currency)}</div>
          <div class="text-xs text-secondary">${Utils.calcPercentage(b.b0_30.amount, totalAged)}% of open invoice debt</div>
        </div>

        <div class="aging-bucket-card bucket-31-60">
          <div class="flex justify-between items-center">
            <span class="text-xs font-bold text-secondary" style="text-transform:uppercase;">31–60 Days</span>
            <span class="badge badge-info">${b.b31_60.count} Invoices</span>
          </div>
          <div class="kpi-value mt-1">${Utils.formatCurrency(b.b31_60.amount, org.currency)}</div>
          <div class="text-xs text-secondary">${Utils.calcPercentage(b.b31_60.amount, totalAged)}% of open invoice debt</div>
        </div>

        <div class="aging-bucket-card bucket-61-90">
          <div class="flex justify-between items-center">
            <span class="text-xs font-bold text-secondary" style="text-transform:uppercase;">61–90 Days</span>
            <span class="badge badge-warning">${b.b61_90.count} Invoices</span>
          </div>
          <div class="kpi-value mt-1 text-warning">${Utils.formatCurrency(b.b61_90.amount, org.currency)}</div>
          <div class="text-xs text-secondary">${Utils.calcPercentage(b.b61_90.amount, totalAged)}% of open invoice debt</div>
        </div>

        <div class="aging-bucket-card bucket-90-plus">
          <div class="flex justify-between items-center">
            <span class="text-xs font-bold text-secondary" style="text-transform:uppercase;">90+ Days</span>
            <span class="badge badge-danger">${b.b90_plus.count} Invoices</span>
          </div>
          <div class="kpi-value mt-1 text-danger">${Utils.formatCurrency(b.b90_plus.amount, org.currency)}</div>
          <div class="text-xs text-secondary">${Utils.calcPercentage(b.b90_plus.amount, totalAged)}% of open invoice debt</div>
        </div>
      `;
    },

    renderCharts() {
      if (typeof window.Chart === 'undefined') return;
      const org = App.API.getActiveOrg();
      const b = this.computeAgingBuckets();
      const customers = App.API.getCustomers();

      if (this.charts.agingBar) this.charts.agingBar.destroy();
      const ctx1 = document.getElementById('chart-aging-analysis');
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      if (ctx1 && subscription.plan_id === 'pro' && subscription.status === 'active') {
        this.charts.agingBar = new Chart(ctx1, {
          type: 'bar',
          data: {
            labels: ['0–30 Days', '31–60 Days', '61–90 Days', '90+ Days'],
            datasets: [{
              label: `Outstanding Receivables (${org.currency})`,
              data: [b.b0_30.amount, b.b31_60.amount, b.b61_90.amount, b.b90_plus.amount],
              backgroundColor: ['#10B981', '#2563EB', '#F59E0B', '#EF4444'],
              borderRadius: 6
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              y: {
                beginAtZero: true,
                ticks: { callback: (v) => Utils.formatCompactCurrency(v, org.currency) },
                grid: { color: '#F1F5F9' }
              },
              x: { grid: { display: false } }
            }
          }
        });
      }

      if (this.charts.utilizationChart) this.charts.utilizationChart.destroy();
      const ctx2 = document.getElementById('chart-customer-utilization');
      if (ctx2) {
        const topCusts = [...customers].slice(0, 6);
        this.charts.utilizationChart = new Chart(ctx2, {
          type: 'bar',
          data: {
            labels: topCusts.map(c => c.businessName.split(' ').slice(0, 2).join(' ')),
            datasets: [
              {
                label: 'Outstanding Balance',
                data: topCusts.map(c => c.outstandingBalance),
                backgroundColor: '#142B45',
                borderRadius: 4
              },
              {
                label: 'Approved Credit Limit',
                data: topCusts.map(c => c.creditLimit),
                backgroundColor: '#CBD5E1',
                borderRadius: 4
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
                ticks: { callback: (v) => Utils.formatCompactCurrency(v, org.currency) },
                grid: { color: '#F1F5F9' }
              },
              x: { grid: { display: false } }
            }
          }
        });
      }
      if (window.RamzyBalanceTheme) window.RamzyBalanceTheme.syncCharts();
    },

    renderActiveReportTable() {
      const org = App.API.getActiveOrg();
      const customers = App.API.getCustomers();
      const invoices = org.invoices || [];
      const periodInvoices = invoices.filter(i => this.inSelectedPeriod(i.issueDate));
      const payments = (org.payments || []).filter(p => this.inSelectedPeriod(p.date));
      const transactions = (org.transactions || []).filter(t => this.inSelectedPeriod(t.date));

      const titleEl = document.getElementById('active-report-title');
      const descEl = document.getElementById('active-report-subtitle');
      const theadEl = document.getElementById('active-report-thead');
      const tbodyEl = document.getElementById('active-report-tbody');
      if (!theadEl || !tbodyEl) return;

      let title = '';
      let subtitle = '';
      let headers = [];
      let rowsHtml = '';
      let csvRows = [];

      switch (this.activeReportType) {
        /* 1. Total Receivables Report */
        case 'receivables': {
          title = '1. Total Receivables Report';
          subtitle = 'Complete breakdown of open customer receivable balances and net exposure';
          headers = ['Customer ID', 'Business Name', 'Credit Terms', 'Total Credit Sales', 'Total Collected', 'Outstanding Receivable', 'Status'];
          rowsHtml = customers.map(c => `
            <tr>
              <td><span class="ref-code">${Utils.escapeHtml(c.id)}</span></td>
              <td class="font-semibold">${Utils.escapeHtml(c.businessName)}</td>
              <td>Net ${c.creditTerms} Days</td>
              <td class="text-right tabular-nums">${Utils.formatCurrency(c.totalPurchases, org.currency)}</td>
              <td class="text-right tabular-nums text-success">${Utils.formatCurrency(c.totalPayments, org.currency)}</td>
              <td class="text-right tabular-nums font-bold">${Utils.formatCurrency(c.outstandingBalance, org.currency)}</td>
              <td>${Utils.getStatusBadge(c.status)}</td>
            </tr>
          `).join('');
          csvRows = customers.map(c => [c.id, c.businessName, `Net ${c.creditTerms}d`, c.totalPurchases, c.totalPayments, c.outstandingBalance, c.status]);
          break;
        }

        /* 2. Daily Collections Report */
        case 'daily-collections': {
          title = '2. Daily Collections Report';
          subtitle = 'Chronological register of customer payments collected by payment channel and cashier';
          headers = ['Receipt No.', 'Collection Date', 'Customer', 'Method', 'Bank/POS Ref', 'Recorded By', 'Amount Collected'];
          rowsHtml = payments.map(p => `
            <tr>
              <td><span class="ref-code">${Utils.escapeHtml(p.receiptNo)}</span></td>
              <td>${Utils.formatDate(p.date)}</td>
              <td class="font-semibold">${Utils.escapeHtml(p.customerName)}</td>
              <td><span class="badge badge-neutral">${Utils.escapeHtml(p.method)}</span></td>
              <td><span class="ref-code">${Utils.escapeHtml(p.reference)}</span></td>
              <td>${Utils.escapeHtml(p.recordedBy || org.ownerName)}</td>
              <td class="text-right tabular-nums font-bold text-success">${Utils.formatCurrency(p.amount, org.currency)}</td>
            </tr>
          `).join('');
          csvRows = payments.map(p => [p.receiptNo, p.date, p.customerName, p.method, p.reference, p.recordedBy, p.amount]);
          break;
        }

        /* 3. Credit Sales Report */
        case 'credit-sales': {
          title = '3. Credit Sales Report';
          subtitle = 'All wholesale credit sales dispatched, billed values, and settlement progress';
          headers = ['Sale Ref', 'Invoice ID', 'Sale Date', 'Due Date', 'Customer', 'Total Billed', 'Paid Amount', 'Status'];
          rowsHtml = periodInvoices.map(i => `
            <tr>
              <td><span class="ref-code">${Utils.escapeHtml(i.saleRef || i.id)}</span></td>
              <td><span class="ref-code">${Utils.escapeHtml(i.id)}</span></td>
              <td>${Utils.formatDate(i.issueDate)}</td>
              <td>${Utils.formatDate(i.dueDate)}</td>
              <td class="font-semibold">${Utils.escapeHtml(i.customerName)}</td>
              <td class="text-right tabular-nums font-bold">${Utils.formatCurrency(i.totalAmount, org.currency)}</td>
              <td class="text-right tabular-nums text-success">${Utils.formatCurrency(i.amountPaid, org.currency)}</td>
              <td>${Utils.getStatusBadge(i.status)}</td>
            </tr>
          `).join('');
          csvRows = periodInvoices.map(i => [i.saleRef, i.id, i.issueDate, i.dueDate, i.customerName, i.totalAmount, i.amountPaid, i.status]);
          break;
        }

        /* 4. Outstanding Debts Report */
        case 'outstanding-debts': {
          title = '4. Outstanding Debts & Aging Report';
          subtitle = 'All unpaid and partially paid invoices categorized by days aged';
          headers = ['Invoice ID', 'Customer', 'Issue Date', 'Due Date', 'Age (Days)', 'Aging Bucket', 'Remaining Debt'];
          const openInvs = invoices.filter(i => i.remainingBalance > 0);
          rowsHtml = openInvs.map(i => {
            const age = Math.max(0, Utils.daysBetween(i.issueDate, Utils.getTodayISO()));
            const bucket = age <= 30 ? '0–30 Days' : age <= 60 ? '31–60 Days' : age <= 90 ? '61–90 Days' : '90+ Days';
            return `
              <tr>
                <td><span class="ref-code">${Utils.escapeHtml(i.id)}</span></td>
                <td class="font-semibold">${Utils.escapeHtml(i.customerName)}</td>
                <td>${Utils.formatDate(i.issueDate)}</td>
                <td>${Utils.formatDate(i.dueDate)}</td>
                <td class="tabular-nums font-medium">${age} days</td>
                <td><span class="badge ${age > 60 ? 'badge-danger' : age > 30 ? 'badge-warning' : 'badge-info'}">${bucket}</span></td>
                <td class="text-right tabular-nums font-bold text-danger">${Utils.formatCurrency(i.remainingBalance, org.currency)}</td>
              </tr>
            `;
          }).join('');
          csvRows = openInvs.map(i => {
            const age = Math.max(0, Utils.daysBetween(i.issueDate, Utils.getTodayISO()));
            const bucket = age <= 30 ? '0-30 Days' : age <= 60 ? '31-60 Days' : age <= 90 ? '61-90 Days' : '90+ Days';
            return [i.id, i.customerName, i.issueDate, i.dueDate, age, bucket, i.remainingBalance];
          });
          break;
        }

        /* 5. Customer Payment History */
        case 'payment-history': {
          title = '5. Customer Payment History Report';
          subtitle = 'Audit of customer balances before and after each recorded payment';
          headers = ['Receipt No.', 'Date', 'Customer', 'Invoice Applied', 'Previous Balance', 'Payment Received', 'Closing Balance'];
          rowsHtml = payments.map(p => `
            <tr>
              <td><span class="ref-code">${Utils.escapeHtml(p.receiptNo)}</span></td>
              <td>${Utils.formatDate(p.date)}</td>
              <td class="font-semibold">${Utils.escapeHtml(p.customerName)}</td>
              <td>${Utils.escapeHtml(p.invoiceId || 'General Balance')}</td>
              <td class="text-right tabular-nums">${Utils.formatCurrency(p.previousBalance, org.currency)}</td>
              <td class="text-right tabular-nums font-bold text-success">- ${Utils.formatCurrency(p.amount, org.currency)}</td>
              <td class="text-right tabular-nums font-semibold">${Utils.formatCurrency(p.remainingBalance, org.currency)}</td>
            </tr>
          `).join('');
          csvRows = payments.map(p => [p.receiptNo, p.date, p.customerName, p.invoiceId, p.previousBalance, p.amount, p.remainingBalance]);
          break;
        }

        /* 6. Overdue Accounts Report */
        case 'overdue-accounts': {
          title = '6. Overdue & Delinquent Accounts Report';
          subtitle = 'Customers with overdue balances, exceeded limits, or suspended credit facilities';
          headers = ['Customer ID', 'Business Name', 'Primary Contact', 'Phone', 'Total Debt', 'Overdue Amount', 'Account Status'];
          const delinquent = customers.filter(c => c.overdueAmount > 0 || ['Overdue', 'Credit Exceeded', 'Suspended'].includes(c.status));
          rowsHtml = delinquent.map(c => `
            <tr>
              <td><span class="ref-code">${Utils.escapeHtml(c.id)}</span></td>
              <td class="font-semibold">${Utils.escapeHtml(c.businessName)}</td>
              <td>${Utils.escapeHtml(c.fullName)}</td>
              <td>${Utils.escapeHtml(c.phone)}</td>
              <td class="text-right tabular-nums font-semibold">${Utils.formatCurrency(c.outstandingBalance, org.currency)}</td>
              <td class="text-right tabular-nums font-bold text-danger">${Utils.formatCurrency(c.overdueAmount, org.currency)}</td>
              <td>${Utils.getStatusBadge(c.status)}</td>
            </tr>
          `).join('');
          csvRows = delinquent.map(c => [c.id, c.businessName, c.fullName, c.phone, c.outstandingBalance, c.overdueAmount, c.status]);
          break;
        }

        /* 7. Customer Credit Utilization Report */
        case 'credit-utilization': {
          title = '7. Customer Credit Utilization Report';
          subtitle = 'Comparison of approved credit limits, utilized exposure, and remaining available credit';
          headers = ['Customer', 'Credit Limit', 'Current Debt Used', 'Available Credit', 'Utilization %', 'Risk Standing'];
          rowsHtml = customers.map(c => `
            <tr>
              <td class="font-semibold">${Utils.escapeHtml(c.businessName)}</td>
              <td class="text-right tabular-nums">${Utils.formatCurrency(c.creditLimit, org.currency)}</td>
              <td class="text-right tabular-nums font-semibold">${Utils.formatCurrency(c.outstandingBalance, org.currency)}</td>
              <td class="text-right tabular-nums text-teal">${Utils.formatCurrency(c.availableCredit, org.currency)}</td>
              <td class="text-right tabular-nums font-bold ${c.utilization >= 90 ? 'text-danger' : ''}">${c.utilization}%</td>
              <td>${Utils.getStatusBadge(c.status)}</td>
            </tr>
          `).join('');
          csvRows = customers.map(c => [c.businessName, c.creditLimit, c.outstandingBalance, c.availableCredit, `${c.utilization}%`, c.status]);
          break;
        }

        /* 8. Transaction Summary Report */
        case 'transaction-summary':
        default: {
          title = '8. Ledger Transaction Summary Report';
          subtitle = 'Consolidated summary of all posted ledger debits, credits, and running balances';
          headers = ['Txn ID', 'Date', 'Customer', 'Type', 'Debit (+)', 'Credit (-)', 'Running Balance'];
          rowsHtml = [...transactions].reverse().map(t => `
            <tr>
              <td><span class="ref-code">${Utils.escapeHtml(t.id)}</span></td>
              <td>${Utils.formatDate(t.date)}</td>
              <td class="font-semibold">${Utils.escapeHtml(t.customerName)}</td>
              <td>${Utils.getStatusBadge(t.type)}</td>
              <td class="text-right debit-cell">${t.debit > 0 ? Utils.formatCurrency(t.debit, org.currency) : '—'}</td>
              <td class="text-right credit-cell">${t.credit > 0 ? Utils.formatCurrency(t.credit, org.currency) : '—'}</td>
              <td class="text-right balance-cell">${Utils.formatCurrency(t.runningBalance, org.currency)}</td>
            </tr>
          `).join('');
          csvRows = [...transactions].reverse().map(t => [t.id, t.date, t.customerName, t.type, t.debit, t.credit, t.runningBalance]);
          break;
        }
      }

      if (titleEl) titleEl.textContent = title;
      if (descEl) descEl.textContent = subtitle;

      theadEl.innerHTML = `
        <tr>
          ${headers.map(h => `<th class="${h.includes('Amount') || h.includes('Credit') || h.includes('Debit') || h.includes('Balance') || h.includes('Total') || h.includes('Debt') || h.includes('Paid') || h.includes('Utilization') ? 'text-right' : ''}">${Utils.escapeHtml(h)}</th>`).join('')}
        </tr>
      `;

      tbodyEl.innerHTML = rowsHtml || `<tr><td colspan="${headers.length}" class="text-center text-secondary" style="padding:24px;">No records available for this report.</td></tr>`;

      this.currentReportExportData = {
        filename: `${org.shortCode}_${this.activeReportType}_report.csv`,
        headers,
        rows: csvRows
      };
    }
  };

  App.Pages.reports = ReportsPage;
})(window.LedgerApp);


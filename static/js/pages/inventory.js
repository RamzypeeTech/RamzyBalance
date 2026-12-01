/**
 * ============================================================================
 * Goods / Inventory Management Controller (js/pages/inventory.js)
 * ============================================================================
 * Provides complete wholesale inventory management:
 * - 4 Real-Time Summary KPI Cards (Total Goods, Total Stock Quantity, Low Stock, Out of Stock)
 * - Dedicated Out of Stock (quantity === 0) & Low Stock (0 < quantity <= threshold) views
 * - Instant Search (Name, SKU, Category) & Status Filters (All, In Stock, Low Stock, Out of Stock)
 * - Add Goods Modal, Edit Goods Modal, Add/Remove Stock Modal, Details + History Modal,
 *   and Delete Confirmation Modal (with soft-archiving for DRF backend integrity).
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const DEFAULT_CATEGORIES = [
    'Grains & Staples',
    'Dairy & Beverages',
    'Cooking Oils',
    'FMCG & Packaged Foods',
    'Building Materials',
    'Agricultural Inputs',
    'Household & Personal Care',
    'General Goods'
  ];

  const DEFAULT_UNITS = [
    'Bags',
    'Cartons',
    'Grams',
    'Kilograms',
    'Milligrams',
    'Tonnes',
    'Litres',
    'Millilitres',
    'Kegs',
    'Packs',
    'Crates',
    'Sacks',
    'Rolls',
    'Pieces',
    'Tons',
    'Dozens',
    'Bottles',
    'Boxes',
    'Sets'
  ];

  const CUSTOM_UNIT_VALUE = '__custom_unit__';
  const unitOptions = (selected = '') => {
    const customSelected = selected === CUSTOM_UNIT_VALUE || (selected && !DEFAULT_UNITS.includes(selected));
    const knownSelected = customSelected ? '' : selected;
    const options = Array.from(new Set([...DEFAULT_UNITS, knownSelected].filter(Boolean)));
    return options.map(unit => `<option value="${Utils.escapeHtml(unit)}" ${unit === knownSelected ? 'selected' : ''}>${Utils.escapeHtml(unit)}</option>`).join('') +
      `<option value="${CUSTOM_UNIT_VALUE}" ${customSelected ? 'selected' : ''}>Custom unit…</option>`;
  };

  const InventoryPage = {
    searchQuery: '',
    statusFilter: 'ALL',
    categoryFilter: 'ALL',

    async init() {
      const params = new URLSearchParams(window.location.search);
      const qSearch = params.get('search');
      const qAction = params.get('action');
      const qRestock = params.get('restock');
      const qFilter = params.get('filter');

      if (qSearch) {
        this.searchQuery = qSearch.trim();
        const searchEl = document.getElementById('inv-search-input');
        if (searchEl) searchEl.value = this.searchQuery;
      }

      if (qFilter === 'low_stock' || qFilter === 'out_of_stock' || qFilter === 'in_stock' || qFilter === 'alerts') {
        this.statusFilter = qFilter;
      }

      this.bindEvents();
      await this.renderAll();

      if (qAction === 'new') {
        this.openAddGoodsModal();
      } else if (qRestock) {
        this.openStockAdjustmentModal(qRestock, 'add');
      }

      window.addEventListener('ledger:tenant-changed', () => {
        this.searchQuery = '';
        this.statusFilter = 'ALL';
        this.categoryFilter = 'ALL';
        const searchEl = document.getElementById('inv-search-input');
        if (searchEl) searchEl.value = '';
        this.renderAll();
      });

      window.addEventListener('ledger:inventory-changed', () => {
        this.renderAll();
      });
    },

    bindEvents() {
      const addBtn = document.getElementById('open-add-goods-btn');
      if (addBtn) {
        addBtn.addEventListener('click', () => this.openAddGoodsModal());
      }

      const exportBtn = document.getElementById('export-inventory-csv-btn');
      if (exportBtn) {
        exportBtn.addEventListener('click', () => this.handleExportCsv());
      }

      const searchInput = document.getElementById('inv-search-input');
      if (searchInput) {
        searchInput.addEventListener('input', () => {
          this.searchQuery = searchInput.value.trim();
          this.renderGoodsTable();
        });
      }

      document.querySelectorAll('[data-inv-status]').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('[data-inv-status]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          this.statusFilter = btn.getAttribute('data-inv-status') || 'ALL';
          this.renderGoodsTable();
        });
      });

      const catSelect = document.getElementById('inv-category-filter');
      if (catSelect) {
        catSelect.addEventListener('change', () => {
          this.categoryFilter = catSelect.value || 'ALL';
          this.renderGoodsTable();
        });
      }
    },

    getStockStatusBadgeHtml(status) {
      if (status === 'out_of_stock') {
        return `<span class="badge badge-danger"><span class="badge-dot"></span>OUT OF STOCK</span>`;
      }
      if (status === 'low_stock') {
        return `<span class="badge badge-warning"><span class="badge-dot"></span>LOW STOCK</span>`;
      }
      return `<span class="badge badge-success"><span class="badge-dot"></span>IN STOCK</span>`;
    },

    async renderAll() {
      const grid = document.getElementById('inventory-kpi-grid');
      if (grid) grid.innerHTML = '<div class="empty-state">Loading inventory…</div>';
      try {
        await App.API.loadInventoryFromBackend();
        const pageCurrency = document.body.dataset.currency;
        if (pageCurrency) App.API.getActiveOrg().currency = pageCurrency;
      } catch (error) {
        if (grid) grid.innerHTML = `<div class="empty-state text-danger">${Utils.escapeHtml(error.message || 'Inventory could not be loaded.')}</div>`;
        ['out-of-stock-list', 'low-stock-list', 'inventory-table-tbody'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el.innerHTML = el.tagName === 'TBODY'
            ? '<tr><td colspan="10" class="text-center text-secondary">Inventory is temporarily unavailable.</td></tr>'
            : '<div class="empty-state text-danger">Inventory is temporarily unavailable.</div>';
        });
        return;
      }
      this.populateCategoryFilter();
      this.renderSummaryCards();
      this.renderOutOfStockView();
      this.renderLowStockView();
      this.renderGoodsTable();
      await this.renderProLocations();
      Utils.refreshIcons();
    },

    async renderProLocations() {
      let panel = document.getElementById('pro-inventory-locations');
      if (!panel) {
        panel = document.createElement('section');
        panel.id = 'pro-inventory-locations';
        panel.style.margin = '22px 0';
        const alerts = document.getElementById('inventory-alerts-grid');
        if (alerts) alerts.insertAdjacentElement('afterend', panel);
        else (document.querySelector('main') || document.body).appendChild(panel);
      }
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      if (subscription.plan_id !== 'pro' || subscription.status !== 'active') {
        panel.innerHTML = `<div class="card"><div class="card-body"><h2 class="card-title">Multi-location stock · Pro</h2><p class="text-secondary">Create warehouse and branch locations, split stock between them, and log transfers with Pro.</p><a class="btn btn-primary" href="pricing.html">Upgrade to Pro</a></div></div>`;
        return;
      }
      try {
        const [locations, transfers] = await Promise.all([
          App.API.drfRequest('/api/pro/inventory/locations/'),
          App.API.drfRequest('/api/pro/inventory/transfers/')
        ]);
        const products = App.API.getActiveOrg().inventory || [];
        const locationOptions = (locations || []).map(row => `<option value="${row.id}">${Utils.escapeHtml(row.name)}</option>`).join('');
        const productOptions = products.map(row => `<option value="${row.id}">${Utils.escapeHtml(row.name)} (${Utils.escapeHtml(row.sku || 'No SKU')})</option>`).join('');
        const stockTable = (locations || []).map(location => `<tr><td><strong>${Utils.escapeHtml(location.name)}</strong><div class="text-xs text-secondary">${Utils.escapeHtml(location.address || '')}</div></td><td>${(location.stock || []).map(row => `${Utils.escapeHtml(row.product)}: ${row.quantity} ${Utils.escapeHtml(row.unit)}`).join('<br>') || 'No stock recorded'}</td></tr>`).join('') || '<tr><td colspan="2">No active locations found.</td></tr>';
        const transferTable = (transfers || []).slice(0, 20).map(row => `<tr><td>${Utils.escapeHtml(row.created_at.slice(0, 10))}</td><td>${Utils.escapeHtml(row.product)}</td><td>${Utils.escapeHtml(row.source)} → ${Utils.escapeHtml(row.destination)}</td><td>${row.quantity}</td><td>${Utils.escapeHtml(row.actor)}</td></tr>`).join('') || '<tr><td colspan="5">No transfers recorded.</td></tr>';
        panel.innerHTML = `<div class="card"><div class="card-header"><div><h2 class="card-title">Warehouse and branch stock</h2><p class="text-xs text-secondary">Stock transfers preserve the business-wide total and record who moved each quantity.</p></div></div><div class="card-body"><form id="pro-location-form" class="form-grid mb-4"><div class="form-group"><label class="form-label">New location name</label><input name="name" class="form-control" placeholder="Warehouse / Branch" required maxlength="120"></div><div class="form-group"><label class="form-label">Address (optional)</label><input name="address" class="form-control" maxlength="300"></div><div class="form-group"><button class="btn btn-secondary" type="submit">Add Location</button></div></form><form id="pro-stock-transfer-form" class="form-grid mb-4"><div class="form-group"><label class="form-label">Product</label><select name="product_id" class="form-select" required>${productOptions}</select></div><div class="form-group"><label class="form-label">From</label><select name="source_id" class="form-select" required>${locationOptions}</select></div><div class="form-group"><label class="form-label">To</label><select name="destination_id" class="form-select" required>${locationOptions}</select></div><div class="form-group"><label class="form-label">Quantity</label><input name="quantity" type="number" min="0.001" step="0.001" class="form-control" required></div><div class="form-group"><label class="form-label">Note (optional)</label><input name="note" maxlength="300" class="form-control"></div><div class="form-group"><button class="btn btn-primary" type="submit" ${!products.length || locations.length < 2 ? 'disabled' : ''}>Record Stock Transfer</button></div></form><div class="grid-2-col"><div class="table-responsive"><table class="data-table"><thead><tr><th>Location</th><th>Stock on hand</th></tr></thead><tbody>${stockTable}</tbody></table></div><div class="table-responsive"><table class="data-table"><thead><tr><th>Date</th><th>Product</th><th>Route</th><th>Qty</th><th>By</th></tr></thead><tbody>${transferTable}</tbody></table></div></div></div></div>`;
        document.getElementById('pro-location-form').addEventListener('submit', async event => {
          event.preventDefault();
          try { await App.API.drfRequest('/api/pro/inventory/locations/', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget).entries())) }); await this.renderProLocations(); }
          catch (error) { Utils.showToast(error.message || 'Location could not be added.', 'danger'); }
        });
        document.getElementById('pro-stock-transfer-form').addEventListener('submit', async event => {
          event.preventDefault();
          try { await App.API.drfRequest('/api/pro/inventory/transfers/', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget).entries())) }); await this.renderAll(); Utils.showToast('Stock transfer recorded.', 'success'); }
          catch (error) { Utils.showToast(error.message || 'Stock transfer could not be recorded.', 'danger'); }
        });
      } catch (error) {
        panel.innerHTML = `<div class="card"><div class="card-body"><h2 class="card-title">Multi-location stock could not load</h2><p class="text-secondary">${Utils.escapeHtml(error.message || 'Reload this page to retry.')}</p></div></div>`;
      }
    },

    populateCategoryFilter() {
      const catSelect = document.getElementById('inv-category-filter');
      if (!catSelect) return;

      const allProducts = App.API.getInventoryProducts();
      const dynamicCats = Array.from(
        new Set([
          ...DEFAULT_CATEGORIES,
          ...allProducts.map((p) => p.category).filter(Boolean)
        ])
      );

      const currentVal = this.categoryFilter || 'ALL';
      catSelect.innerHTML = `
        <option value="ALL">All Categories</option>
        ${dynamicCats
          .map(
            (cat) => `
          <option value="${Utils.escapeHtml(cat)}" ${cat === currentVal ? 'selected' : ''}>
            ${Utils.escapeHtml(cat)}
          </option>
        `
          )
          .join('')}
      `;
    },

    /* ----------------------------------------------------------------------
       1. Inventory Summary KPI Cards
       ---------------------------------------------------------------------- */
    renderSummaryCards() {
      const grid = document.getElementById('inventory-kpi-grid');
      if (!grid) return;

      const summary = App.API.getInventorySummary();

      grid.innerHTML = `
        <article class="kpi-card">
          <div class="kpi-card-top">
            <span class="kpi-label">Total Goods</span>
            <div class="kpi-icon kpi-icon-navy"><i data-lucide="package"></i></div>
          </div>
          <div class="kpi-value tabular-nums">${summary.totalGoods.toLocaleString()}</div>
          <div class="kpi-meta">
            <span class="text-secondary">Active catalog items (${summary.inStockCount} in stock)</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <span class="kpi-label">Total Stock Quantity</span>
            <div class="kpi-icon kpi-icon-teal"><i data-lucide="layers"></i></div>
          </div>
          <div class="kpi-value tabular-nums inventory-unit-totals">${Object.entries(summary.stockByUnit || {}).length
            ? Object.entries(summary.stockByUnit).map(([unit, quantity]) => `<span>${quantity.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${Utils.escapeHtml(unit)}</span>`).join('<span class="inventory-unit-separator">·</span>')
            : '0'}</div>
          <div class="kpi-meta">
            <span class="text-secondary">Stock totals grouped by each product’s unit</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <span class="kpi-label">Low Stock</span>
            <div class="kpi-icon kpi-icon-amber"><i data-lucide="alert-triangle"></i></div>
          </div>
          <div class="kpi-value tabular-nums ${summary.lowStockCount > 0 ? 'text-warning' : ''}">
            ${summary.lowStockCount.toLocaleString()}
          </div>
          <div class="kpi-meta">
            <span class="text-secondary">At or below low-stock threshold</span>
          </div>
        </article>

        <article class="kpi-card">
          <div class="kpi-card-top">
            <span class="kpi-label">Out of Stock</span>
            <div class="kpi-icon kpi-icon-red"><i data-lucide="alert-octagon"></i></div>
          </div>
          <div class="kpi-value tabular-nums ${summary.outOfStockCount > 0 ? 'text-danger' : ''}">
            ${summary.outOfStockCount.toLocaleString()}
          </div>
          <div class="kpi-meta">
            <span class="text-secondary">Quantity exactly 0 — restock needed</span>
          </div>
        </article>
      `;
    },

    /* ----------------------------------------------------------------------
       2. Dedicated Out of Stock View (quantity === 0)
       ---------------------------------------------------------------------- */
    renderOutOfStockView() {
      const container = document.getElementById('out-of-stock-list');
      const badgeEl = document.getElementById('out-of-stock-badge');
      if (!container) return;

      const outItems = App.API.getOutOfStockProducts();
      if (badgeEl) {
        badgeEl.textContent = `${outItems.length} Out of Stock`;
      }

      if (outItems.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="padding: 24px 16px;">
            <div class="empty-state-icon" style="color: var(--color-success);"><i data-lucide="check-circle-2"></i></div>
            <div class="font-semibold text-sm">No Out-of-Stock Goods</div>
            <div class="text-xs text-secondary">Every active product currently has stock available above 0.</div>
          </div>
        `;
        return;
      }

      container.innerHTML = `
        <div class="alert-banner alert-danger mb-3">
          <i data-lucide="alert-octagon"></i>
          <div class="alert-content">
            <div class="alert-title">${outItems.length} Product${outItems.length === 1 ? ' is' : 's are'} Completely Out of Stock</div>
            <div class="alert-desc">Click <strong>Add Stock / Restock</strong> below to replenish inventory. Restocked items are automatically removed from this list.</div>
          </div>
        </div>
        <div class="inventory-alert-stack">
          ${outItems
            .map(
              (item) => `
              <div class="inventory-alert-row out-of-stock-row">
                <div class="inventory-alert-info">
                  <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" class="btn-link font-bold text-main text-left" data-view-product="${Utils.escapeHtml(item.id)}">
                      ${Utils.escapeHtml(item.name)}
                    </button>
                    <span class="badge badge-danger"><span class="badge-dot"></span>OUT OF STOCK</span>
                  </div>
                  <div class="text-xs text-secondary mt-1">
                    SKU: <span class="font-mono">${Utils.escapeHtml(item.sku)}</span>
                    &bull; Quantity: <strong class="text-danger">0 ${Utils.escapeHtml(item.unit)}</strong>
                    &bull; Threshold: ${item.low_stock_threshold} ${Utils.escapeHtml(item.unit)}
                  </div>
                </div>
                <div class="inventory-alert-actions">
                  <button type="button" class="btn btn-sm btn-primary" data-add-stock="${Utils.escapeHtml(item.id)}">
                    <i data-lucide="plus-circle"></i> Add Stock / Restock
                  </button>
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      `;

      container.querySelectorAll('[data-add-stock]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.openStockAdjustmentModal(btn.getAttribute('data-add-stock'), 'add');
        });
      });

      container.querySelectorAll('[data-view-product]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.openProductDetailsModal(btn.getAttribute('data-view-product'));
        });
      });
    },

    /* ----------------------------------------------------------------------
       3. Dedicated Low Stock View (0 < quantity <= low_stock_threshold)
       ---------------------------------------------------------------------- */
    renderLowStockView() {
      const container = document.getElementById('low-stock-list');
      const badgeEl = document.getElementById('low-stock-badge');
      if (!container) return;

      const org = App.API.getActiveOrg();
      const lowItems = App.API.getLowStockProducts();
      if (badgeEl) {
        badgeEl.textContent = `${lowItems.length} Low Stock`;
      }

      if (lowItems.length === 0) {
        container.innerHTML = `
          <div class="empty-state" style="padding: 24px 16px;">
            <div class="empty-state-icon" style="color: var(--color-success);"><i data-lucide="check-circle-2"></i></div>
            <div class="font-semibold text-sm">No Low-Stock Warnings</div>
            <div class="text-xs text-secondary">All stocked items are above their minimum restock thresholds.</div>
          </div>
        `;
        return;
      }

      container.innerHTML = `
        <div class="alert-banner alert-warning mb-3">
          <i data-lucide="alert-triangle"></i>
          <div class="alert-content">
            <div class="alert-title">${lowItems.length} Product${lowItems.length === 1 ? ' Needs' : 's Need'} Restocking Soon</div>
            <div class="alert-desc">Current quantities are at or below their configured low-stock threshold.</div>
          </div>
        </div>
        <div class="inventory-alert-stack">
          ${lowItems
            .map(
              (item) => `
              <div class="inventory-alert-row low-stock-row">
                <div class="inventory-alert-info">
                  <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" class="btn-link font-bold text-main text-left" data-view-product="${Utils.escapeHtml(item.id)}">
                      ${Utils.escapeHtml(item.name)}
                    </button>
                    <span class="badge badge-warning"><span class="badge-dot"></span>LOW STOCK</span>
                  </div>
                  <div class="text-xs text-secondary mt-1">
                    Current: <strong class="text-warning">${item.quantity} ${Utils.escapeHtml(item.unit)}</strong>
                    &bull; Threshold: <strong>${item.low_stock_threshold} ${Utils.escapeHtml(item.unit)}</strong>
                    &bull; Selling Price: <strong>${Utils.formatCurrency(item.selling_price, org.currency)}</strong>
                  </div>
                </div>
                <div class="inventory-alert-actions">
                  <button type="button" class="btn btn-sm btn-teal" data-add-stock="${Utils.escapeHtml(item.id)}">
                    <i data-lucide="plus"></i> Add Stock
                  </button>
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      `;

      container.querySelectorAll('[data-add-stock]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.openStockAdjustmentModal(btn.getAttribute('data-add-stock'), 'add');
        });
      });

      container.querySelectorAll('[data-view-product]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.openProductDetailsModal(btn.getAttribute('data-view-product'));
        });
      });
    },

    /* ----------------------------------------------------------------------
       4. Main Inventory Goods Table (Desktop Table + Mobile Cards)
       ---------------------------------------------------------------------- */
    renderGoodsTable() {
      const tbody = document.getElementById('inventory-table-tbody');
      const countLabel = document.getElementById('inventory-count-label');
      if (!tbody) return;

      const org = App.API.getActiveOrg();
      const filtered = App.API.getInventoryProducts({
        status: this.statusFilter,
        category: this.categoryFilter,
        search: this.searchQuery
      });

      if (countLabel) {
        countLabel.textContent = `Showing ${filtered.length} ${filtered.length === 1 ? 'good' : 'goods'}`;
      }

      if (filtered.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="10" class="text-center py-8">
              <div class="empty-state" style="padding:20px;">
                <div class="empty-state-icon"><i data-lucide="package-search"></i></div>
                <div class="font-semibold">No Matching Goods Found</div>
                <div class="text-xs text-secondary mb-3">Try clearing your search or status filter, or add a new product to inventory.</div>
                <button type="button" class="btn btn-sm btn-primary" id="empty-add-goods-btn">
                  <i data-lucide="plus"></i> Add Goods
                </button>
              </div>
            </td>
          </tr>
        `;
        const emptyAddBtn = document.getElementById('empty-add-goods-btn');
        if (emptyAddBtn) emptyAddBtn.onclick = () => this.openAddGoodsModal();
        Utils.refreshIcons();
        return;
      }

      tbody.innerHTML = filtered
        .map((item) => {
          const qtyColorClass =
            item.status === 'out_of_stock'
              ? 'text-danger'
              : item.status === 'low_stock'
                ? 'text-warning'
                : 'text-primary';

          return `
            <tr data-product-row="${Utils.escapeHtml(item.id)}">
              <td data-label="Product / Goods" class="inv-product-cell">
                <button type="button" class="btn-link font-bold text-primary text-left" data-view-product="${Utils.escapeHtml(item.id)}">
                  ${Utils.escapeHtml(item.name)}
                </button>
                <div class="table-cell-sub">
                  ${item.supplier ? `Supplier: ${Utils.escapeHtml(item.supplier)}` : 'Click to view details & stock history'}
                </div>
              </td>
              <td data-label="SKU / Code">
                <span class="ref-code">${Utils.escapeHtml(item.sku)}</span>
              </td>
              <td data-label="Category">
                <span class="badge badge-neutral">${Utils.escapeHtml(item.category)}</span>
              </td>
              <td data-label="Selling Price" class="text-right tabular-nums font-bold">
                ${Utils.formatCurrency(item.selling_price, org.currency)}
              </td>
              <td data-label="Cost Price" class="text-right tabular-nums text-secondary">
                ${Utils.formatCurrency(item.cost_price, org.currency)}
              </td>
              <td data-label="Current Quantity">
                <span class="tabular-nums font-bold ${qtyColorClass}" style="font-size:14px;">
                  ${item.quantity.toLocaleString()} ${Utils.escapeHtml(item.unit)}
                </span>
              </td>
              <td data-label="Low Stock Threshold" class="tabular-nums text-secondary">
                ${item.low_stock_threshold.toLocaleString()} ${Utils.escapeHtml(item.unit)}
              </td>
              <td data-label="Stock Status">
                ${this.getStockStatusBadgeHtml(item.status)}
              </td>
              <td data-label="Date Added" class="text-secondary text-xs">
                ${Utils.formatDate(item.date_added)}
              </td>
              <td data-label="Actions" class="text-right inv-actions-cell">
                <div class="table-actions" style="justify-content:flex-end; flex-wrap:wrap; gap:6px;">
                  <button type="button" class="btn btn-xs btn-teal" data-add-stock="${Utils.escapeHtml(item.id)}" title="Add Stock">
                    <i data-lucide="plus"></i> +Stock
                  </button>
                  <button type="button" class="btn btn-xs btn-secondary" data-remove-stock="${Utils.escapeHtml(item.id)}" title="Remove Stock" ${item.quantity === 0 ? 'disabled' : ''}>
                    <i data-lucide="minus"></i> -Stock
                  </button>
                  <button type="button" class="btn btn-xs btn-secondary" data-view-product="${Utils.escapeHtml(item.id)}" title="View Product Details & Stock History">
                    <i data-lucide="eye"></i> Details
                  </button>
                  <button type="button" class="btn btn-xs btn-secondary" data-edit-product="${Utils.escapeHtml(item.id)}" title="Edit Goods Information">
                    <i data-lucide="edit-3"></i> Edit
                  </button>
                  <button type="button" class="btn btn-xs btn-danger-outline" data-delete-product="${Utils.escapeHtml(item.id)}" title="Delete / Archive Goods">
                    <i data-lucide="trash-2"></i> Delete
                  </button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');

      tbody.querySelectorAll('[data-add-stock]').forEach((btn) => {
        btn.addEventListener('click', () => this.openStockAdjustmentModal(btn.getAttribute('data-add-stock'), 'add'));
      });

      tbody.querySelectorAll('[data-remove-stock]').forEach((btn) => {
        btn.addEventListener('click', () => this.openStockAdjustmentModal(btn.getAttribute('data-remove-stock'), 'remove'));
      });

      tbody.querySelectorAll('[data-view-product]').forEach((btn) => {
        btn.addEventListener('click', () => this.openProductDetailsModal(btn.getAttribute('data-view-product')));
      });

      tbody.querySelectorAll('[data-edit-product]').forEach((btn) => {
        btn.addEventListener('click', () => this.openEditGoodsModal(btn.getAttribute('data-edit-product')));
      });

      tbody.querySelectorAll('[data-delete-product]').forEach((btn) => {
        btn.addEventListener('click', () => this.openDeleteConfirmationModal(btn.getAttribute('data-delete-product')));
      });

      Utils.refreshIcons();
    },

    /* ----------------------------------------------------------------------
       5. Modal Helper
       ---------------------------------------------------------------------- */
    getModalRoot() {
      let root = document.getElementById('inventory-modal-backdrop');
      if (!root) {
        root = document.createElement('div');
        root.id = 'inventory-modal-backdrop';
        root.className = 'modal-backdrop';
        document.body.appendChild(root);
      }
      return root;
    },

    closeModal() {
      const root = this.getModalRoot();
      root.classList.remove('open');
    },

    /* ----------------------------------------------------------------------
       6. Add Goods Modal (POST /api/inventory/products/)
          Simple, step-by-step layout with plain-English labels & live preview
       ---------------------------------------------------------------------- */
    openAddGoodsModal() {
      const org = App.API.getActiveOrg();
      const root = this.getModalRoot();
      const randomSuffix = Math.floor(100 + Math.random() * 900);
      const defaultSku = `ITEM-${randomSuffix}`;

      root.innerHTML = `
        <div class="modal-dialog modal-lg" role="dialog" aria-modal="true" aria-labelledby="add-goods-modal-title">
          <div class="modal-header">
            <div>
              <h3 class="modal-title" id="add-goods-modal-title">
                <i data-lucide="package-plus" style="color:var(--color-secondary);"></i>
                Add New Goods
              </h3>
              <p class="text-xs text-secondary mt-1">Enter the item name, how many you have, and the selling price.</p>
            </div>
            <button type="button" class="modal-close-btn" id="inv-modal-close" aria-label="Close Modal">&times;</button>
          </div>

          <form id="add-goods-form" novalidate>
            <div class="modal-body">
              <!-- STEP 1: WHAT ITEM ARE YOU ADDING? -->
              <div style="background:var(--color-surface-muted); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:14px 16px;" class="mb-4">
                <div class="flex items-center gap-2 mb-3">
                  <span class="badge badge-info">Step 1</span>
                  <span class="font-bold text-primary text-sm">What item are you adding?</span>
                </div>

                <div class="form-grid">
                  <div class="form-group">
                    <label for="inv-add-name" class="form-label">
                      <span>Goods / Product Name <span class="required-star">*</span></span>
                    </label>
                    <input
                      type="text"
                      id="inv-add-name"
                      class="form-control"
                      placeholder="e.g., Golden Penny Rice 25kg"
                      required
                    />
                    <span class="form-hint">Write the name and size clearly so it is easy to find.</span>
                  </div>

                  <div class="form-group">
                    <label for="inv-add-category" class="form-label">
                      <span>Category</span>
                    </label>
                    <select id="inv-add-category" class="form-select">
                      ${DEFAULT_CATEGORIES.map((c) => `<option value="${Utils.escapeHtml(c)}">${Utils.escapeHtml(c)}</option>`).join('')}
                    </select>
                    <span class="form-hint">Helps group similar items together.</span>
                  </div>
                </div>
              </div>

              <!-- STEP 2: QUANTITY & SELLING PRICE -->
              <div style="background:var(--color-surface-muted); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:14px 16px;" class="mb-4">
                <div class="flex items-center gap-2 mb-3">
                  <span class="badge badge-info">Step 2</span>
                  <span class="font-bold text-primary text-sm">How many do you have &amp; how much do you sell it for?</span>
                </div>

                <div class="form-grid mb-3">
                  <div class="form-group">
                    <label for="inv-add-quantity" class="form-label">
                      <span>Current Quantity in Stock <span class="required-star">*</span></span>
                    </label>
                    <input
                      type="number"
                      id="inv-add-quantity"
                      class="form-control tabular-nums font-bold"
                      min="0"
                      step="0.001"
                      value="50"
                      placeholder="e.g., 50"
                      required
                    />
                    <span class="form-hint">How many do you have in your shop or store right now?</span>
                  </div>

                  <div class="form-group">
                    <label for="inv-add-unit" class="form-label">
                      <span>Unit of Measure <span class="required-star">*</span></span>
                    </label>
                    <select id="inv-add-unit" class="form-select" required>
                      ${unitOptions(DEFAULT_UNITS[0])}
                    </select>
                    <input type="text" id="inv-add-custom-unit" class="form-control mt-2 hidden" maxlength="40" placeholder="Enter your unit (e.g. 25 kg bag, bundle, tray)" aria-label="Custom unit of measure" />
                    <span class="form-hint">Choose how this product is stocked and sold, or enter your own unit. Prices and quantities use this unit.</span>
                  </div>
                </div>

                <div class="form-grid">
                  <div class="form-group">
                    <label for="inv-add-selling-price" class="form-label">
                      <span>Selling Price per <span id="inv-add-unit-label">Unit</span> (${Utils.escapeHtml(org.currency)}) <span class="required-star">*</span></span>
                    </label>
                    <input
                      type="number"
                      id="inv-add-selling-price"
                      class="form-control tabular-nums font-bold"
                      min="0"
                      step="0.01"
                      placeholder="e.g., 35000"
                      required
                    />
                    <span class="form-hint">How much a customer pays you for 1 unit.</span>
                  </div>

                  <div class="form-group">
                    <label for="inv-add-threshold" class="form-label">
                      <span>Low Stock Warning Level</span>
                    </label>
                    <input
                      type="number"
                      id="inv-add-threshold"
                      class="form-control tabular-nums"
                      min="0"
                      step="0.001"
                      value="10"
                      required
                    />
                    <span class="form-hint">We will alert you when stock drops to or below this number.</span>
                  </div>
                </div>
              </div>

              <!-- LIVE PLAIN-ENGLISH SUMMARY PREVIEW -->
              <div class="inventory-summary-banner mb-4 flex items-center justify-between flex-wrap gap-3">
                <div>
                  <div class="inventory-summary-label text-xs font-semibold uppercase">Quick Summary</div>
                  <div class="text-sm font-bold text-primary mt-1" id="inv-add-live-summary">
                    50 Bags &bull; Enter selling price to see total stock value
                  </div>
                </div>
                <div id="inv-add-live-badge">
                  ${this.getStockStatusBadgeHtml('in_stock')}
                </div>
              </div>

              <!-- OPTIONAL MORE DETAILS TOGGLE -->
              <div class="mb-2">
                <button
                  type="button"
                  class="btn btn-sm btn-secondary w-full"
                  id="inv-toggle-optional-btn"
                  style="justify-content:space-between; width:100%;"
                >
                  <span class="flex items-center gap-2">
                    <i data-lucide="sliders-horizontal" style="width:15px;height:15px;"></i>
                    <span>Add Cost Price, Product Code (SKU), Supplier or Notes <span class="text-xs text-muted">(Optional)</span></span>
                  </span>
                  <i data-lucide="chevron-down" id="inv-optional-chevron" style="width:16px;height:16px;"></i>
                </button>

                <div
                  id="inv-add-optional-section"
                  style="display:none; background:var(--color-surface); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:14px 16px; margin-top:10px;"
                >
                  <div class="form-grid mb-3">
                    <div class="form-group">
                      <label for="inv-add-cost-price" class="form-label">
                        <span>Cost Price per Unit (${Utils.escapeHtml(org.currency)}) <span class="text-xs text-muted">(Optional)</span></span>
                      </label>
                      <input
                        type="number"
                        id="inv-add-cost-price"
                        class="form-control tabular-nums"
                        min="0"
                        step="0.01"
                        placeholder="e.g., 30000"
                      />
                      <span class="form-hint">How much you bought 1 unit for (used to calculate profit).</span>
                    </div>

                    <div class="form-group">
                      <label for="inv-add-sku" class="form-label">
                        <span>Product Code / SKU <span class="text-xs text-muted">(Auto-filled)</span></span>
                      </label>
                      <input
                        type="text"
                        id="inv-add-sku"
                        class="form-control font-mono"
                        placeholder="e.g., RICE-25KG-001"
                        value="${defaultSku}"
                      />
                      <span class="form-hint">Auto-generated for you, or type your own product code.</span>
                    </div>
                  </div>

                  <div class="form-grid">
                    <div class="form-group">
                      <label for="inv-add-supplier" class="form-label">
                        <span>Supplier Name <span class="text-xs text-muted">(Optional)</span></span>
                      </label>
                      <input
                        type="text"
                        id="inv-add-supplier"
                        class="form-control"
                        placeholder="e.g., Flour Mills of Nigeria Plc"
                      />
                    </div>

                    <div class="form-group">
                      <label for="inv-add-description" class="form-label">
                        <span>Short Description / Notes <span class="text-xs text-muted">(Optional)</span></span>
                      </label>
                      <input
                        type="text"
                        id="inv-add-description"
                        class="form-control"
                        placeholder="e.g., 25kg parboiled bag, keep in dry storage"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div class="form-error mt-2" id="inv-add-error"></div>
            </div>

            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" id="inv-modal-cancel">Cancel</button>
              <button type="submit" class="btn btn-primary">
                <i data-lucide="check-circle"></i>
                <span>Add Goods to Inventory</span>
              </button>
            </div>
          </form>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#inv-modal-close').onclick = () => this.closeModal();
      root.querySelector('#inv-modal-cancel').onclick = () => this.closeModal();

      const nameInput = document.getElementById('inv-add-name');
      const skuInput = document.getElementById('inv-add-sku');
      const qtyInput = document.getElementById('inv-add-quantity');
      const unitSelect = document.getElementById('inv-add-unit');
      const customUnitInput = document.getElementById('inv-add-custom-unit');
      const unitLabelEl = document.getElementById('inv-add-unit-label');
      const priceInput = document.getElementById('inv-add-selling-price');
      const thresholdInput = document.getElementById('inv-add-threshold');
      const summaryEl = document.getElementById('inv-add-live-summary');
      const badgeEl = document.getElementById('inv-add-live-badge');
      const toggleOptionalBtn = document.getElementById('inv-toggle-optional-btn');
      const optionalSection = document.getElementById('inv-add-optional-section');

      let userEditedSku = false;
      if (skuInput) {
        skuInput.addEventListener('input', () => {
          userEditedSku = true;
        });
      }

      const updateLivePreview = () => {
        const nameVal = (nameInput.value || '').trim() || 'New Item';
        const qtyVal = Math.max(0, Number(qtyInput.value) || 0);
        const unitVal = unitSelect.value === CUSTOM_UNIT_VALUE ? (customUnitInput.value.trim() || 'Custom unit') : (unitSelect.value || 'Units');
        const priceVal = Math.max(0, Number(priceInput.value) || 0);
        const thresholdVal = Math.max(0, Number(thresholdInput.value) || 0);

        if (unitLabelEl) {
          unitLabelEl.textContent = unitVal.endsWith('s') && unitVal.length > 3 ? unitVal.slice(0, -1) : unitVal;
        }

        // Auto-build clean SKU from name unless user manually typed one
        if (!userEditedSku && skuInput) {
          const cleanPrefix = nameVal
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 10);
          skuInput.value = `${cleanPrefix || 'ITEM'}-${randomSuffix}`;
        }

        const totalWorth = qtyVal * priceVal;
        if (summaryEl) {
          summaryEl.textContent =
            priceVal > 0
              ? `${nameVal}: ${qtyVal.toLocaleString()} ${unitVal} @ ${Utils.formatCurrency(priceVal, org.currency)} each (Total Value: ${Utils.formatCurrency(totalWorth, org.currency)})`
              : `${nameVal}: ${qtyVal.toLocaleString()} ${unitVal} — Enter Selling Price above`;
        }

        const status = App.API.computeProductStockStatus(qtyVal, thresholdVal);
        if (badgeEl) {
          badgeEl.innerHTML = this.getStockStatusBadgeHtml(status);
        }
      };

      unitSelect.addEventListener('change', () => {
        const custom = unitSelect.value === CUSTOM_UNIT_VALUE;
        customUnitInput.classList.toggle('hidden', !custom);
        customUnitInput.required = custom;
        if (custom) customUnitInput.focus();
        updateLivePreview();
      });
      customUnitInput.addEventListener('input', updateLivePreview);

      [nameInput, qtyInput, unitSelect, priceInput, thresholdInput].forEach((el) => {
        if (el) {
          el.addEventListener('input', updateLivePreview);
          el.addEventListener('change', updateLivePreview);
        }
      });

      if (toggleOptionalBtn && optionalSection) {
        toggleOptionalBtn.addEventListener('click', () => {
          const isHidden = optionalSection.style.display === 'none';
          optionalSection.style.display = isHidden ? 'block' : 'none';
        });
      }

      if (nameInput) nameInput.focus();
      updateLivePreview();

      const form = root.querySelector('#add-goods-form');
        form.onsubmit = async (e) => {
        e.preventDefault();
        const errEl = document.getElementById('inv-add-error');
        if (errEl) errEl.classList.remove('visible');

        const name = document.getElementById('inv-add-name').value.trim();
        const sku = (document.getElementById('inv-add-sku').value.trim() || defaultSku).toUpperCase();
        const category = document.getElementById('inv-add-category').value;
        const supplier = document.getElementById('inv-add-supplier').value.trim();
        const sellingPriceRaw = document.getElementById('inv-add-selling-price').value.trim();
        const sellingPrice = Number(sellingPriceRaw);
        const costPriceRaw = document.getElementById('inv-add-cost-price').value.trim();
        const costPrice = costPriceRaw === '' ? sellingPrice : Number(costPriceRaw);
        const quantity = Number(document.getElementById('inv-add-quantity').value);
        const selectedUnit = document.getElementById('inv-add-unit').value;
        const unit = selectedUnit === CUSTOM_UNIT_VALUE ? document.getElementById('inv-add-custom-unit').value.trim() : selectedUnit;
        const threshold = Number(document.getElementById('inv-add-threshold').value);
        const description = document.getElementById('inv-add-description').value.trim();

        if (!name) {
          if (errEl) {
            errEl.textContent = 'Please enter the Goods / Product Name (e.g., Golden Penny Rice 25kg).';
            errEl.classList.add('visible');
          }
          nameInput.focus();
          return;
        }
        if (!unit || unit === CUSTOM_UNIT_VALUE || unit.length > 40) {
          if (errEl) {
            errEl.textContent = 'Choose a unit or enter a custom unit of 40 characters or fewer.';
            errEl.classList.add('visible');
          }
          document.getElementById('inv-add-custom-unit').focus();
          return;
        }
        if (sellingPriceRaw === '' || Number.isNaN(sellingPrice) || sellingPrice < 0) {
          if (errEl) {
            errEl.textContent = 'Please enter the Selling Price per unit.';
            errEl.classList.add('visible');
          }
          priceInput.focus();
          return;
        }
        if (Number.isNaN(quantity) || quantity < 0) {
          if (errEl) {
            errEl.textContent = 'Current Quantity cannot be negative.';
            errEl.classList.add('visible');
          }
          qtyInput.focus();
          return;
        }

        try {
          const submitButton = form.querySelector('button[type="submit"]');
          if (submitButton) submitButton.disabled = true;
          const created = await App.API.createInventoryProduct({
            name,
            sku,
            category,
            supplier,
            selling_price: sellingPrice,
            cost_price: Number.isNaN(costPrice) || costPrice < 0 ? 0 : costPrice,
            quantity,
            unit,
            low_stock_threshold: Number.isNaN(threshold) || threshold < 0 ? 10 : threshold,
            description
          });
          this.closeModal();
          await this.renderAll();
          Utils.showToast(
            `${created.name} (${created.quantity} ${created.unit}) added to inventory.`,
            'success',
            'Goods Added'
          );
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message;
            errEl.classList.add('visible');
          }
        } finally {
          const submitButton = form.querySelector('button[type="submit"]');
          if (submitButton) submitButton.disabled = false;
        }
      };
    },

    /* ----------------------------------------------------------------------
       7. Edit Goods Modal (PATCH /api/inventory/products/{id}/)
       ---------------------------------------------------------------------- */
    openEditGoodsModal(productId) {
      const org = App.API.getActiveOrg();
      const product = App.API.getInventoryProductById(productId);
      if (!product) {
        Utils.showToast('Product not found.', 'danger');
        return;
      }

      const root = this.getModalRoot();
      const categories = Array.from(new Set([...DEFAULT_CATEGORIES, product.category].filter(Boolean)));
      const isCustomUnit = !DEFAULT_UNITS.includes(product.unit);

      root.innerHTML = `
        <div class="modal-dialog modal-lg" role="dialog" aria-modal="true" aria-labelledby="edit-goods-modal-title">
          <div class="modal-header">
            <div>
              <h3 class="modal-title" id="edit-goods-modal-title">
                <i data-lucide="edit-3" style="color:var(--color-secondary);"></i>
                Edit Goods — ${Utils.escapeHtml(product.name)}
              </h3>
              <p class="text-xs text-secondary mt-1">Update the item name, selling price, or low-stock warning level.</p>
            </div>
            <button type="button" class="modal-close-btn" id="inv-edit-close" aria-label="Close Modal">&times;</button>
          </div>

          <form id="edit-goods-form" novalidate>
            <div class="modal-body">
              <!-- QUICK STOCK QUANTITY BAR -->
              <div class="inventory-summary-banner mb-4 flex items-center justify-between flex-wrap gap-2">
                <div>
                  <div class="inventory-summary-label text-xs font-semibold uppercase">Current Stock in Store</div>
                  <div class="text-base font-bold text-primary mt-1">
                    ${product.quantity.toLocaleString()} ${Utils.escapeHtml(product.unit)} ${this.getStockStatusBadgeHtml(product.status)}
                  </div>
                  <div class="text-xs text-secondary">Want to add or remove stock? Use these quick buttons:</div>
                </div>
                <div class="flex items-center gap-2">
                  <button type="button" class="btn btn-xs btn-teal" id="edit-switch-add-stock">
                    <i data-lucide="plus"></i> Add Stock
                  </button>
                  <button type="button" class="btn btn-xs btn-secondary" id="edit-switch-remove-stock" ${product.quantity === 0 ? 'disabled' : ''}>
                    <i data-lucide="minus"></i> Remove Stock
                  </button>
                </div>
              </div>

              <!-- MAIN ITEM INFO -->
              <div style="background:var(--color-surface-muted); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:14px 16px;" class="mb-4">
                <div class="form-grid mb-3">
                  <div class="form-group">
                    <label for="inv-edit-name" class="form-label">
                      <span>Goods / Product Name <span class="required-star">*</span></span>
                    </label>
                    <input
                      type="text"
                      id="inv-edit-name"
                      class="form-control"
                      value="${Utils.escapeHtml(product.name)}"
                      required
                    />
                  </div>

                  <div class="form-group">
                    <label for="inv-edit-category" class="form-label">
                      <span>Category</span>
                    </label>
                    <select id="inv-edit-category" class="form-select" required>
                      ${categories
                        .map(
                          (c) =>
                            `<option value="${Utils.escapeHtml(c)}" ${c === product.category ? 'selected' : ''}>${Utils.escapeHtml(c)}</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                </div>

                <div class="form-grid mb-3">
                  <div class="form-group">
                    <label for="inv-edit-selling-price" class="form-label">
                      <span>Selling Price per Unit (${Utils.escapeHtml(org.currency)}) <span class="required-star">*</span></span>
                    </label>
                    <input
                      type="number"
                      id="inv-edit-selling-price"
                      class="form-control tabular-nums font-bold"
                      min="0"
                      step="0.01"
                      value="${product.selling_price}"
                      required
                    />
                    <span class="form-hint">Price customers pay for 1 unit.</span>
                  </div>

                  <div class="form-group">
                    <label for="inv-edit-unit" class="form-label">
                      <span>Unit of Measure <span class="required-star">*</span></span>
                    </label>
                    <select id="inv-edit-unit" class="form-select" required>
                      ${unitOptions(isCustomUnit ? CUSTOM_UNIT_VALUE : product.unit)}
                    </select>
                    <input type="text" id="inv-edit-custom-unit" class="form-control mt-2 ${isCustomUnit ? '' : 'hidden'}" maxlength="40" value="${isCustomUnit ? Utils.escapeHtml(product.unit) : ''}" placeholder="Enter your unit (e.g. 25 kg bag, bundle, tray)" aria-label="Custom unit of measure" ${isCustomUnit ? 'required' : ''} />
                    <span class="form-hint">Stock quantity and price are both measured in this unit.</span>
                  </div>
                </div>

                <div class="form-grid">
                  <div class="form-group">
                    <label for="inv-edit-threshold" class="form-label">
                      <span>Low Stock Warning Level <span class="required-star">*</span></span>
                    </label>
                    <input
                      type="number"
                      id="inv-edit-threshold"
                      class="form-control tabular-nums"
                      min="0"
                      step="0.001"
                      value="${product.low_stock_threshold}"
                      required
                    />
                    <span class="form-hint">Alert when stock drops to or below this number.</span>
                  </div>

                  <div class="form-group">
                    <label for="inv-edit-cost-price" class="form-label">
                      <span>Cost Price per Unit (${Utils.escapeHtml(org.currency)})</span>
                    </label>
                    <input
                      type="number"
                      id="inv-edit-cost-price"
                      class="form-control tabular-nums"
                      min="0"
                      step="0.01"
                      value="${product.cost_price}"
                    />
                    <span class="form-hint">What you paid per unit.</span>
                  </div>
                </div>
              </div>

              <!-- EXTRA DETAILS -->
              <div style="background:var(--color-surface); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:14px 16px;">
                <div class="form-grid mb-3">
                  <div class="form-group">
                    <label for="inv-edit-sku" class="form-label">
                      <span>Product Code / SKU</span>
                    </label>
                    <input
                      type="text"
                      id="inv-edit-sku"
                      class="form-control font-mono"
                      value="${Utils.escapeHtml(product.sku)}"
                      required
                    />
                  </div>

                  <div class="form-group">
                    <label for="inv-edit-supplier" class="form-label">
                      <span>Supplier Name <span class="text-xs text-muted">(Optional)</span></span>
                    </label>
                    <input
                      type="text"
                      id="inv-edit-supplier"
                      class="form-control"
                      value="${Utils.escapeHtml(product.supplier || '')}"
                    />
                  </div>
                </div>

                <div class="form-group">
                  <label for="inv-edit-description" class="form-label">
                    <span>Short Description / Notes <span class="text-xs text-muted">(Optional)</span></span>
                  </label>
                  <input
                    type="text"
                    id="inv-edit-description"
                    class="form-control"
                    value="${Utils.escapeHtml(product.description || '')}"
                  />
                </div>
              </div>

              <div class="form-error mt-2" id="inv-edit-error"></div>
            </div>

            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" id="inv-edit-cancel">Cancel</button>
              <button type="submit" class="btn btn-primary">
                <i data-lucide="save"></i>
                <span>Save Changes</span>
              </button>
            </div>
          </form>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#inv-edit-close').onclick = () => this.closeModal();
      root.querySelector('#inv-edit-cancel').onclick = () => this.closeModal();

      root.querySelector('#edit-switch-add-stock').onclick = () => {
        this.openStockAdjustmentModal(product.id, 'add');
      };
      const remSwitchBtn = root.querySelector('#edit-switch-remove-stock');
      if (remSwitchBtn) {
        remSwitchBtn.onclick = () => {
          this.openStockAdjustmentModal(product.id, 'remove');
        };
      }

      const form = root.querySelector('#edit-goods-form');
      const editUnitSelect = document.getElementById('inv-edit-unit');
      const editCustomUnitInput = document.getElementById('inv-edit-custom-unit');
      editUnitSelect.addEventListener('change', () => {
        const custom = editUnitSelect.value === CUSTOM_UNIT_VALUE;
        editCustomUnitInput.classList.toggle('hidden', !custom);
        editCustomUnitInput.required = custom;
        if (custom) editCustomUnitInput.focus();
      });
      form.onsubmit = async (e) => {
        e.preventDefault();
        const errEl = document.getElementById('inv-edit-error');
        if (errEl) errEl.classList.remove('visible');

        try {
          const updated = await App.API.updateInventoryProduct(product.id, {
            name: document.getElementById('inv-edit-name').value.trim(),
            sku: document.getElementById('inv-edit-sku').value.trim(),
            category: document.getElementById('inv-edit-category').value,
            supplier: document.getElementById('inv-edit-supplier').value.trim(),
            selling_price: Number(document.getElementById('inv-edit-selling-price').value),
            cost_price: Number(document.getElementById('inv-edit-cost-price').value),
            unit: editUnitSelect.value === CUSTOM_UNIT_VALUE ? editCustomUnitInput.value.trim() : editUnitSelect.value,
            low_stock_threshold: Number(document.getElementById('inv-edit-threshold').value),
            description: document.getElementById('inv-edit-description').value.trim()
          });
          this.closeModal();
          this.renderAll();
          Utils.showToast(`Updated details for ${updated.name}.`, 'success', 'Goods Updated');
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message;
            errEl.classList.add('visible');
          }
        }
      };
    },

    /* ----------------------------------------------------------------------
       8. Add Stock / Remove Stock Modal
          POST /api/inventory/products/{id}/add-stock/
          POST /api/inventory/products/{id}/remove-stock/
       ---------------------------------------------------------------------- */
    async openStockAdjustmentModal(productId, mode = 'add') {
      const product = App.API.getInventoryProductById(productId);
      if (!product) {
        Utils.showToast('Product not found.', 'danger');
        return;
      }

      const isAdd = mode === 'add';
      const root = this.getModalRoot();
      const subscription = App.API.getCurrentSubscription ? App.API.getCurrentSubscription() : {};
      let proLocations = [];
      if (subscription.plan_id === 'pro' && subscription.status === 'active') {
        try { proLocations = await App.API.drfRequest('/api/pro/inventory/locations/'); }
        catch (error) { Utils.showToast(error.message || 'Could not load stock locations.', 'danger'); return; }
      }
      const showLocationPicker = proLocations.length > 0;
      const locationQuantity = locationId => {
        const row = (product.locations || []).find(item => Number(item.location_id) === Number(locationId));
        return row ? Number(row.quantity) || 0 : 0;
      };
      const mainLocation = proLocations.find(location => /main shop/i.test(location.name)) || proLocations[0];
      const locationOptions = proLocations.map(location => `<option value="${location.id}" ${mainLocation && Number(location.id) === Number(mainLocation.id) ? 'selected' : ''}>${Utils.escapeHtml(location.name)}</option>`).join('');
      const initialQuantity = showLocationPicker ? locationQuantity(mainLocation.id) : Number(product.quantity) || 0;

      root.innerHTML = `
        <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="stock-adj-modal-title">
          <div class="modal-header">
            <h3 class="modal-title" id="stock-adj-modal-title">
              <i data-lucide="${isAdd ? 'plus-circle' : 'minus-circle'}" style="color:${isAdd ? 'var(--color-accent)' : 'var(--color-warning)'};"></i>
              ${isAdd ? 'Add Stock / Restock Goods' : 'Remove / Dispatch Stock'}
            </h3>
            <button type="button" class="modal-close-btn" id="inv-stock-close" aria-label="Close Modal">&times;</button>
          </div>

          <form id="stock-adjustment-form" novalidate>
            <div class="modal-body">
              <div style="background:var(--color-surface-muted); border:1px solid var(--color-border); border-radius:var(--radius-md); padding:14px;" class="mb-4">
                <div class="flex items-center justify-between gap-2 mb-1">
                  <span class="font-bold text-primary" style="font-size:15px;">${Utils.escapeHtml(product.name)}</span>
                  ${this.getStockStatusBadgeHtml(product.status)}
                </div>
                <div class="text-xs text-secondary mb-3">SKU: <span class="font-mono">${Utils.escapeHtml(product.sku)}</span> &bull; Low-Stock Threshold: ${product.low_stock_threshold} ${Utils.escapeHtml(product.unit)}</div>

                ${showLocationPicker ? `<div class="form-group mb-3"><label for="inv-stock-location" class="form-label">Stock location</label><select id="inv-stock-location" class="form-select">${locationOptions}</select></div>` : ''}

                <div class="verifier-stat-list">
                  <div class="verifier-stat-row">
                    <span class="text-secondary">Current Quantity</span>
                    <span class="tabular-nums font-bold" id="stock-current-quantity">${initialQuantity.toLocaleString()} ${Utils.escapeHtml(product.unit)}</span>
                  </div>
                  <div class="verifier-stat-row">
                    <span class="text-secondary">${isAdd ? '+ Added Quantity' : '- Removed Quantity'}</span>
                    <span class="tabular-nums font-bold ${isAdd ? 'text-teal' : 'text-warning'}" id="stock-calc-delta">${isAdd ? '+ 0' : '- 0'} ${Utils.escapeHtml(product.unit)}</span>
                  </div>
                  <div class="verifier-stat-row highlight-row">
                    <span>New Quantity</span>
                    <span class="tabular-nums font-bold text-primary" id="stock-calc-new">${initialQuantity.toLocaleString()} ${Utils.escapeHtml(product.unit)}</span>
                  </div>
                </div>
              </div>

              <div class="form-group mb-4">
                <label for="inv-stock-qty" class="form-label">
                  <span>Quantity to ${isAdd ? 'Add' : 'Remove'} (${Utils.escapeHtml(product.unit)}) <span class="required-star">*</span></span>
                </label>
                <input
                  type="number"
                  id="inv-stock-qty"
                  class="form-control tabular-nums font-bold"
                  min="1"
                  step="1"
                  placeholder="Enter quantity in ${Utils.escapeHtml(product.unit)}"
                  required
                />
                <div class="form-error" id="inv-stock-error"></div>
              </div>

              <div class="form-group">
                <label for="inv-stock-note" class="form-label">
                  <span>Stock Movement Note / Reason</span>
                </label>
                <input
                  type="text"
                  id="inv-stock-note"
                  class="form-control"
                  placeholder="${isAdd ? 'e.g., New warehouse delivery from supplier' : 'e.g., Dispatched to customer or damaged goods'}"
                />
              </div>
            </div>

            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" id="inv-stock-cancel">Cancel</button>
              <button type="submit" class="btn ${isAdd ? 'btn-teal' : 'btn-primary'}" id="inv-stock-submit">
                <i data-lucide="check-circle"></i>
                <span>${isAdd ? 'Confirm Add Stock' : 'Confirm Remove Stock'}</span>
              </button>
            </div>
          </form>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      const qtyInput = document.getElementById('inv-stock-qty');
      const deltaEl = document.getElementById('stock-calc-delta');
      const newEl = document.getElementById('stock-calc-new');
      const errEl = document.getElementById('inv-stock-error');
      const locationSelect = root.querySelector('#inv-stock-location');
      const getAvailableQuantity = () => locationSelect ? locationQuantity(locationSelect.value) : (Number(product.quantity) || 0);
      const updateProjection = () => {
        const available = getAvailableQuantity();
        const rawVal = Math.max(0, Number(qtyInput.value) || 0);
        const projected = isAdd ? available + rawVal : available - rawVal;
        const currentEl = root.querySelector('#stock-current-quantity');
        if (currentEl) currentEl.textContent = `${available.toLocaleString()} ${product.unit}`;
        if (deltaEl) deltaEl.textContent = `${isAdd ? '+' : '-'} ${rawVal.toLocaleString()} ${product.unit}`;
        if (newEl) {
          newEl.textContent = `${projected.toLocaleString()} ${product.unit}`;
          newEl.className = `tabular-nums font-bold ${projected < 0 ? 'text-danger' : 'text-primary'}`;
        }
        if (!isAdd && rawVal > available) {
          if (errEl) {
            errEl.textContent = `Insufficient stock at this location. Available quantity: ${available}.`;
            errEl.classList.add('visible');
          }
        } else if (errEl) errEl.classList.remove('visible');
      };

      if (qtyInput) {
        qtyInput.focus();
        qtyInput.addEventListener('input', () => {
          if (errEl) errEl.classList.remove('visible');
          updateProjection();
        });
      }
      if (locationSelect) locationSelect.addEventListener('change', updateProjection);

      root.querySelector('#inv-stock-close').onclick = () => this.closeModal();
      root.querySelector('#inv-stock-cancel').onclick = () => this.closeModal();

      const form = root.querySelector('#stock-adjustment-form');
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (errEl) errEl.classList.remove('visible');

        const qty = Number(qtyInput.value) || 0;
        const note = document.getElementById('inv-stock-note').value.trim();
        const locationId = locationSelect ? locationSelect.value : null;
        const available = getAvailableQuantity();

        if (qty <= 0) {
          if (errEl) {
            errEl.textContent = 'Please enter a quantity greater than 0.';
            errEl.classList.add('visible');
          }
          return;
        }

        if (!isAdd && qty > available) {
          const msg = `Insufficient stock at this location. Available quantity: ${available}.`;
          if (errEl) {
            errEl.textContent = msg;
            errEl.classList.add('visible');
          }
          Utils.showToast(msg, 'danger', 'Insufficient Stock');
          return;
        }

        try {
          const updated = isAdd
            ? await App.API.addProductStock(product.id, qty, note, locationId)
            : await App.API.removeProductStock(product.id, qty, note, locationId);

          this.closeModal();
          this.renderAll();
          Utils.showToast(
            `${updated.name}: ${isAdd ? 'Added' : 'Removed'} ${qty} ${updated.unit}. New quantity: ${updated.quantity} ${updated.unit}.`,
            'success',
            isAdd ? 'Stock Added' : 'Stock Updated'
          );
        } catch (err) {
          if (errEl) {
            errEl.textContent = err.message;
            errEl.classList.add('visible');
          }
          Utils.showToast(err.message, 'danger', 'Stock Update Error');
        }
      };
    },

    /* ----------------------------------------------------------------------
       9. Inventory Details & Stock Movement History Modal
          GET /api/inventory/products/{id}/
          GET /api/inventory/products/{id}/history/
       ---------------------------------------------------------------------- */
    async openProductDetailsModal(productId) {
      const org = App.API.getActiveOrg();
      const product = App.API.getInventoryProductById(productId);
      if (!product) {
        Utils.showToast('Product details not found.', 'danger');
        return;
      }

      let history;
      try {
        history = await App.API.getProductStockHistory(productId);
      } catch (error) {
        Utils.showToast(error.message || 'Stock movement history could not be loaded.', 'danger');
        return;
      }
      const root = this.getModalRoot();

      root.innerHTML = `
        <div class="modal-dialog modal-lg" role="dialog" aria-modal="true" aria-labelledby="prod-details-title">
          <div class="modal-header">
            <h3 class="modal-title" id="prod-details-title">
              <i data-lucide="package" style="color:var(--color-primary);"></i>
              Inventory Details — ${Utils.escapeHtml(product.name)}
            </h3>
            <button type="button" class="modal-close-btn" id="inv-det-close" aria-label="Close Modal">&times;</button>
          </div>

          <div class="modal-body">
            <div class="flex items-center justify-between flex-wrap gap-3 mb-4" style="background:var(--color-surface-muted); padding:14px 16px; border-radius:var(--radius-md); border:1px solid var(--color-border);">
              <div>
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="font-bold text-primary" style="font-size:17px;">${Utils.escapeHtml(product.name)}</span>
                  ${this.getStockStatusBadgeHtml(product.status)}
                </div>
                <div class="text-xs text-secondary mt-1">
                  SKU: <span class="ref-code">${Utils.escapeHtml(product.sku)}</span>
                  &bull; Category: <strong>${Utils.escapeHtml(product.category)}</strong>
                </div>
              </div>
              <div class="text-right">
                <div class="text-xs text-secondary uppercase font-semibold">Current Stock</div>
                <div class="font-bold tabular-nums text-primary" style="font-size:20px;">
                  ${product.quantity.toLocaleString()} ${Utils.escapeHtml(product.unit)}
                </div>
              </div>
            </div>

            <div class="verifier-stat-list mb-4">
              <div class="verifier-stat-row">
                <span class="text-secondary">Product Name</span>
                <span class="font-semibold">${Utils.escapeHtml(product.name)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">SKU / Product Code</span>
                <span class="font-mono font-semibold">${Utils.escapeHtml(product.sku)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Category</span>
                <span>${Utils.escapeHtml(product.category)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Description</span>
                <span>${Utils.escapeHtml(product.description || '—')}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Current Quantity &amp; Unit</span>
                <span class="font-bold tabular-nums">${product.quantity.toLocaleString()} ${Utils.escapeHtml(product.unit)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Low-Stock Threshold</span>
                <span class="tabular-nums">${product.low_stock_threshold.toLocaleString()} ${Utils.escapeHtml(product.unit)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Cost Price</span>
                <span class="tabular-nums">${Utils.formatCurrency(product.cost_price, org.currency)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Selling Price</span>
                <span class="tabular-nums font-bold text-primary">${Utils.formatCurrency(product.selling_price, org.currency)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Supplier</span>
                <span>${Utils.escapeHtml(product.supplier || 'Not specified')}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Stock Status</span>
                <span>${this.getStockStatusBadgeHtml(product.status)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Date Added</span>
                <span>${Utils.formatDate(product.date_added)}</span>
              </div>
              <div class="verifier-stat-row">
                <span class="text-secondary">Last Updated</span>
                <span>${Utils.escapeHtml(product.last_updated || product.date_added)}</span>
              </div>
            </div>

            <!-- Stock Movement History -->
            <div>
              <h4 class="text-sm font-bold text-primary mb-2">Stock Movement History</h4>
              <div class="table-container table-responsive" style="border:1px solid var(--color-border); border-radius:var(--radius-md);">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Date &amp; Time</th>
                      <th>Movement</th>
                      <th class="text-right">Previous</th>
                      <th class="text-right">Change</th>
                      <th class="text-right">New Qty</th>
                      <th>Location</th>
                      <th>Note</th>
                      <th>Recorded by</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      history.length === 0
                        ? `<tr><td colspan="8" class="text-center text-secondary py-4">No stock movements recorded yet.</td></tr>`
                        : history
                            .map((mov) => {
                              const isPositive = mov.type === 'add' || mov.type === 'initial';
                              const badgeCls =
                                mov.type === 'initial'
                                  ? 'badge-info'
                                  : isPositive
                                    ? 'badge-success'
                                    : 'badge-warning';
                              const typeLabel =
                                mov.type === 'initial'
                                  ? 'Opening Stock'
                                  : isPositive
                                    ? 'Stock Added'
                                    : 'Stock Removed';
                              return `
                                <tr>
                                  <td class="text-xs text-secondary">${Utils.escapeHtml(mov.date)}</td>
                                  <td><span class="badge ${badgeCls}">${typeLabel}</span></td>
                                  <td class="text-right tabular-nums">${Number(mov.previous_qty || 0).toLocaleString()}</td>
                                  <td class="text-right tabular-nums font-bold ${isPositive ? 'text-success' : 'text-danger'}">
                                    ${isPositive ? '+' : '-'}${Number(mov.change || 0).toLocaleString()} ${Utils.escapeHtml(product.unit)}
                                  </td>
                                  <td class="text-right tabular-nums font-bold">${Number(mov.new_qty || 0).toLocaleString()} ${Utils.escapeHtml(product.unit)}</td>
                                  <td>${Utils.escapeHtml(mov.location || 'Main Shop')}</td>
                                  <td class="text-xs text-secondary">${Utils.escapeHtml(mov.note || '—')}</td>
                                  <td class="text-xs text-secondary">${Utils.escapeHtml(mov.actor || '—')}</td>
                                </tr>
                              `;
                            })
                            .join('')
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="inv-det-edit">
              <i data-lucide="edit-3"></i> Edit Goods
            </button>
            <button type="button" class="btn btn-secondary" id="inv-det-remove" ${product.quantity === 0 ? 'disabled' : ''}>
              <i data-lucide="minus"></i> Remove Stock
            </button>
            <button type="button" class="btn btn-teal" id="inv-det-add">
              <i data-lucide="plus"></i> Add Stock
            </button>
          </div>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#inv-det-close').onclick = () => this.closeModal();
      root.querySelector('#inv-det-edit').onclick = () => this.openEditGoodsModal(product.id);
      root.querySelector('#inv-det-add').onclick = () => this.openStockAdjustmentModal(product.id, 'add');
      const remBtn = root.querySelector('#inv-det-remove');
      if (remBtn) {
        remBtn.onclick = () => this.openStockAdjustmentModal(product.id, 'remove');
      }
    },

    /* ----------------------------------------------------------------------
       10. Delete Goods Confirmation Modal (DELETE /api/inventory/products/{id}/)
       ---------------------------------------------------------------------- */
    openDeleteConfirmationModal(productId) {
      const product = App.API.getInventoryProductById(productId);
      if (!product) return;

      const root = this.getModalRoot();
      root.innerHTML = `
        <div class="modal-dialog modal-sm" role="dialog" aria-modal="true" aria-labelledby="del-goods-title">
          <div class="modal-header">
            <h3 class="modal-title" id="del-goods-title">
              <i data-lucide="trash-2" style="color:var(--color-danger);"></i>
              Delete Product
            </h3>
            <button type="button" class="modal-close-btn" id="inv-del-close" aria-label="Close Modal">&times;</button>
          </div>

          <div class="modal-body">
            <p class="font-semibold text-main mb-2" style="font-size:15px;">
              Are you sure you want to delete this product?
            </p>
            <p class="text-xs text-secondary mb-3">
              <strong>${Utils.escapeHtml(product.name)}</strong> (<span class="font-mono">${Utils.escapeHtml(product.sku)}</span>) will be removed from your active inventory list. Historical financial and ledger records remain safely preserved.
            </p>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="inv-del-cancel">Cancel</button>
            <button type="button" class="btn btn-danger" id="inv-del-confirm">
              <i data-lucide="trash-2"></i> Delete
            </button>
          </div>
        </div>
      `;

      root.classList.add('open');
      Utils.refreshIcons();

      root.querySelector('#inv-del-close').onclick = () => this.closeModal();
      root.querySelector('#inv-del-cancel').onclick = () => this.closeModal();
      root.querySelector('#inv-del-confirm').onclick = async () => {
        try {
          await App.API.deleteInventoryProduct(product.id);
          this.closeModal();
          this.renderAll();
          Utils.showToast(`"${product.name}" has been removed from active inventory.`, 'info', 'Product Deleted');
        } catch (err) {
          Utils.showToast(err.message, 'danger');
        }
      };
    },

    /* ----------------------------------------------------------------------
       11. Export Inventory CSV
       ---------------------------------------------------------------------- */
    handleExportCsv() {
      const products = App.API.getInventoryProducts({
        status: this.statusFilter,
        category: this.categoryFilter,
        search: this.searchQuery
      });

      if (!products.length) {
        Utils.showToast('No goods to export.', 'warning');
        return;
      }

      const headers = [
        'Product Name',
        'SKU',
        'Category',
        'Selling Price',
        'Cost Price',
        'Current Quantity',
        'Unit',
        'Low Stock Threshold',
        'Stock Status',
        'Supplier',
        'Date Added'
      ];

      const rows = products.map((p) => [
        p.name,
        p.sku,
        p.category,
        p.selling_price,
        p.cost_price,
        p.quantity,
        p.unit,
        p.low_stock_threshold,
        p.status === 'out_of_stock' ? 'OUT OF STOCK' : p.status === 'low_stock' ? 'LOW STOCK' : 'IN STOCK',
        p.supplier || '',
        p.date_added
      ]);

      Utils.exportToCsv(`ramzybalance-inventory-${Utils.getTodayISO()}.csv`, headers, rows);
      Utils.showToast(`Exported ${products.length} inventory records to CSV.`, 'success', 'CSV Export Complete');
    }
  };

  App.Pages.inventory = InventoryPage;
})(window.LedgerApp);


/**
 * ==========================================================================
 * Application Navigation, Multi-Tenant Switcher & Global Search (js/navigation.js)
 * Renders consistent Sidebar, Top Navigation Bar with Mobile Hamburger Menu,
 * Organization Selector, Notification Preview, Profile Menu, and Mobile Drawer.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  const NAV_ITEMS = [
    {
      section: 'Core Operations',
      items: [
        { id: 'dashboard', label: 'Overview', icon: 'layout-dashboard', href: 'pages/dashboard.html' },
        { id: 'inventory', label: 'Inventory & Goods', icon: 'package', href: 'pages/inventory.html', badgeKey: 'inventoryAlerts' },
        { id: 'customers', label: 'Customers', icon: 'users', href: 'pages/customers.html', badgeKey: 'customers' },
        { id: 'credit-sales', label: 'Credit Sales', icon: 'shopping-bag', href: 'pages/credit-sales.html' },
        { id: 'payments', label: 'Payments', icon: 'wallet', href: 'pages/payments.html' },
        { id: 'transactions', label: 'Transactions & Ledger', icon: 'book-open', href: 'pages/transactions.html' },
        { id: 'invoices', label: 'Invoices', icon: 'file-text', href: 'pages/invoices.html', badgeKey: 'overdueInvoices' }
      ]
    },
    {
      section: 'Intelligence & Governance',
      items: [
        { id: 'reports', label: 'Reports & Analytics', icon: 'bar-chart-3', href: 'pages/reports.html' },
        { id: 'staff', label: 'Staff & Roles', icon: 'shield-alert', href: 'pages/staff.html' },
        { id: 'notifications', label: 'Notifications', icon: 'bell', href: 'pages/notifications.html', badgeKey: 'unreadNotifications' },
        { id: 'settings', label: 'Settings', icon: 'settings', href: 'pages/settings.html' }
      ]
    },
    {
      section: 'SaaS Subscription & Billing',
      items: [
        { id: 'subscription', label: 'Subscription & Billing', icon: 'credit-card', href: 'pages/subscription.html', badgeKey: 'subscriptionPlan' },
        { id: 'pricing', label: 'Plans & Pricing', icon: 'sparkles', href: 'pages/pricing.html' },
        { id: 'billing-history', label: 'Billing History', icon: 'receipt', href: 'pages/billing-history.html' }
      ]
    }
  ];

  const Navigation = {
    init(activePageId) {
      this.activePageId = activePageId || document.body.dataset.page || 'dashboard';
      this.renderShell();
      this.bindEvents();
      Utils.refreshIcons();

      const refreshNav = () => {
        this.renderShell();
        this.bindEvents();
        Utils.refreshIcons();
      };

      window.addEventListener('ledger:tenant-changed', refreshNav);
      window.addEventListener('ledger:subscription-changed', refreshNav);
      window.addEventListener('ledger:inventory-changed', refreshNav);
      window.addEventListener('ledger:user-profile-changed', refreshNav);
      // Always refresh the authenticated account photo. Older browser sessions may
      // not have the backendUser flag or a cached photo from before this feature.
      if (App.API.loadUserProfile) App.API.loadUserProfile().catch(() => {});
    },

    getBadgeInfo(org) {
      const unreadCount = (org.notifications || []).filter(n => !n.read).length;
      const overdueInvoices = (org.invoices || []).filter(i => i.status === 'Overdue').length;
      const usage = App.API.getSubscriptionUsage ? App.API.getSubscriptionUsage() : { used: (org.customers || []).length, limit: 25, unlimited: false, plan_name: 'Free Trial', status: 'trialing' };
      const invSummary = App.API.getInventorySummary ? App.API.getInventorySummary() : { lowStockCount: 0, outOfStockCount: 0, totalGoods: 0 };
      return {
        customers: `${usage.used}/${usage.limit}`,
        overdueInvoices,
        unreadNotifications: unreadCount,
        subscriptionPlan: usage.status === 'expired' ? 'EXPIRED' : (usage.plan_name || 'Pro').toUpperCase(),
        inventoryAlerts: invSummary.lowStockCount + invSummary.outOfStockCount,
        outOfStockCount: invSummary.outOfStockCount,
        totalGoods: invSummary.totalGoods
      };
    },

    renderShell() {
      const org = App.API.getActiveOrg();
      const activeUser = App.API.getActiveUser ? App.API.getActiveUser() : { name: org.ownerName, email: org.email, role: 'Owner / Administrator', branch: 'Head Office' };
      const allOrgs = App.API.getAllOrganizations();
      const badges = this.getBadgeInfo(org);

      // 1. Sidebar HTML (Desktop Sidebar + Mobile Slide-Out Drawer)
      const sidebarEl = document.getElementById('app-sidebar');
      if (sidebarEl) {
        const navSectionsHtml = NAV_ITEMS.map(group => {
          const linksHtml = group.items.map(item => {
            const isActive = this.activePageId === item.id ||
              (this.activePageId === 'customer-details' && item.id === 'customers');
            let badgeHtml = '';
            if (item.badgeKey === 'unreadNotifications' && badges.unreadNotifications > 0) {
              badgeHtml = `<span class="nav-badge badge-danger">${badges.unreadNotifications}</span>`;
            } else if (item.badgeKey === 'overdueInvoices' && badges.overdueInvoices > 0) {
              badgeHtml = `<span class="nav-badge badge-warning">${badges.overdueInvoices}</span>`;
            } else if (item.badgeKey === 'customers') {
              badgeHtml = `<span class="nav-badge">${badges.customers}</span>`;
            } else if (item.badgeKey === 'subscriptionPlan') {
              const isExp = badges.subscriptionPlan === 'EXPIRED';
              badgeHtml = `<span class="nav-badge ${isExp ? 'badge-danger' : 'badge-teal'}">${Utils.escapeHtml(badges.subscriptionPlan)}</span>`;
            } else if (item.badgeKey === 'inventoryAlerts') {
              if (badges.inventoryAlerts > 0) {
                const cls = badges.outOfStockCount > 0 ? 'badge-danger' : 'badge-warning';
                badgeHtml = `<span class="nav-badge ${cls}" title="${badges.inventoryAlerts} items low or out of stock">${badges.inventoryAlerts} Alert${badges.inventoryAlerts === 1 ? '' : 's'}</span>`;
              } else if (badges.totalGoods > 0) {
                badgeHtml = `<span class="nav-badge">${badges.totalGoods}</span>`;
              }
            }

            return `
              <li>
                <a href="${Utils.resolvePath(item.href)}" class="nav-item-link ${isActive ? 'active' : ''}" title="${Utils.escapeHtml(item.label)}">
                  <i data-lucide="${item.icon}"></i>
                  <span class="nav-item-text">${Utils.escapeHtml(item.label)}</span>
                  ${badgeHtml}
                </a>
              </li>
            `;
          }).join('');

          return `
            <div>
              <div class="nav-section-label">${Utils.escapeHtml(group.section)}</div>
              <ul class="nav-list">${linksHtml}</ul>
            </div>
          `;
        }).join('');

        sidebarEl.innerHTML = `
          <div class="sidebar-brand">
            <a href="${Utils.resolvePath('pages/dashboard.html')}" class="brand-logo-link">
              <div class="brand-mark" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 44 44" fill="none">
                  <path d="M22 8V34" stroke="white" stroke-width="3" stroke-linecap="round"/>
                  <path d="M14 34H30" stroke="white" stroke-width="3" stroke-linecap="round"/>
                  <path d="M9 15L22 12L35 15" stroke="#5EEAD4" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
                  <path d="M9 15L6 24H12L9 15Z" fill="#5EEAD4" fill-opacity="0.35" stroke="white" stroke-width="2" stroke-linejoin="round"/>
                  <path d="M35 15L32 24H38L35 15Z" fill="#5EEAD4" fill-opacity="0.35" stroke="white" stroke-width="2" stroke-linejoin="round"/>
                  <circle cx="22" cy="8" r="2.8" fill="#5EEAD4"/>
                </svg>
              </div>
              <div class="brand-text">
                <span class="brand-name">Ramzy<span style="color:#5EEAD4;">Balance</span></span>
                <span class="brand-subtitle">CREDIT &amp; LEDGER ENGINE</span>
              </div>
            </a>
            <!-- Desktop Collapse Button -->
            <button type="button" class="sidebar-collapse-btn" id="sidebar-collapse-toggle" title="Collapse/Expand Sidebar" aria-label="Toggle Sidebar">
              <i data-lucide="panel-left-close" style="width:17px;height:17px;"></i>
            </button>
            <!-- Mobile Drawer Close (X) Button -->
            <button type="button" class="mobile-drawer-close-btn" id="mobile-drawer-close-btn" aria-label="Close Navigation Drawer" title="Close Menu">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>

          <!-- Mobile Quick Actions Inside Drawer -->
          <div class="mobile-drawer-quick-actions">
            <a href="${Utils.resolvePath('pages/credit-sales.html')}" class="btn btn-sm btn-primary w-full">
              <i data-lucide="plus"></i> New Credit Sale
            </a>
            <a href="${Utils.resolvePath('pages/payments.html')}" class="btn btn-sm btn-teal w-full">
              <i data-lucide="wallet"></i> Record Payment
            </a>
            <a href="${Utils.resolvePath('pages/pricing.html')}" class="btn btn-sm btn-secondary w-full" style="grid-column: 1 / -1;">
              <i data-lucide="credit-card"></i> Subscription &amp; Plans (${Utils.escapeHtml(org.subscription ? org.subscription.plan_name : 'Pro')})
            </a>
          </div>

          <nav class="sidebar-nav" aria-label="Main Sidebar Navigation">
            ${navSectionsHtml}
          </nav>

          <div class="sidebar-footer">
            <div class="sidebar-tenant-pill" style="flex-direction:column; align-items:stretch; gap:8px;">
              <div style="display:flex; align-items:center; gap:8px;">
                <span class="tenant-status-dot"></span>
                <div class="sidebar-tenant-meta" style="min-width:0; flex:1;">
                  <div style="font-weight:600; color:#FFFFFF; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                    ${Utils.escapeHtml(org.name)}
                  </div>
                  <div style="font-size:11px; color:#94A3B8; display:flex; align-items:center; justify-content:space-between; gap:6px; margin-top:2px;">
                    <span>${Utils.escapeHtml(org.subscription ? org.subscription.plan_name : 'Pro')} Plan</span>
                    <span style="color:#5EEAD4; font-weight:600;">${Utils.escapeHtml(badges.customers)} Cust.</span>
                  </div>
                </div>
              </div>
              <a href="${Utils.resolvePath('pages/pricing.html')}" class="btn btn-xs btn-primary w-full" style="font-size:11px; padding:5px 8px;">
                <i data-lucide="sparkles" style="width:13px;height:13px;"></i> Subscription &amp; Plans
              </a>
            </div>
          </div>
        `;
      }

      // 2. Backdrop Element
      let backdrop = document.getElementById('sidebar-backdrop');
      if (!backdrop && sidebarEl) {
        backdrop = document.createElement('div');
        backdrop.id = 'sidebar-backdrop';
        backdrop.className = 'sidebar-backdrop';
        sidebarEl.parentNode.insertBefore(backdrop, sidebarEl.nextSibling);
      }

      // 3. Top Navigation Bar HTML (With Always-Reliable Inline SVG Hamburger Button)
      const topbarEl = document.getElementById('app-topbar');
      if (topbarEl) {
        const orgItemsHtml = allOrgs.map(o => `
          <button type="button" class="dropdown-item ${o.id === org.id ? 'active-org' : ''}" data-switch-org="${Utils.escapeHtml(o.id)}">
            <div class="org-avatar" style="width:26px;height:26px;font-size:11px;">${Utils.escapeHtml(o.shortCode)}</div>
            <div style="flex:1; min-width:0;">
              <div class="truncate" style="font-weight:600; font-size:13px;">${Utils.escapeHtml(o.name)}</div>
              <div style="font-size:11px; color:var(--color-text-secondary);">${Utils.escapeHtml(o.country)} &bull; ${Utils.escapeHtml(o.currency)}</div>
            </div>
            ${o.id === org.id ? '<i data-lucide="check" style="width:15px;height:15px;color:var(--color-secondary);"></i>' : ''}
          </button>
        `).join('');

        const recentNotifs = (org.notifications || []).slice(0, 4).map(n => `
          <a href="${Utils.resolvePath('pages/notifications.html')}" class="dropdown-item" style="align-items:flex-start; border-bottom:1px solid var(--color-border); border-radius:0; padding:10px;">
            <span class="badge-dot" style="margin-top:6px; color:${n.type === 'danger' ? 'var(--color-danger)' : n.type === 'warning' ? 'var(--color-warning)' : 'var(--color-success)'}"></span>
            <div style="flex:1; min-width:0;">
              <div style="font-size:12px; font-weight:${n.read ? '500' : '700'}; color:var(--color-text-heading);">${Utils.escapeHtml(n.title)}</div>
              <div class="truncate" style="font-size:11px; color:var(--color-text-secondary); margin-top:2px;">${Utils.escapeHtml(n.message)}</div>
            </div>
          </a>
        `).join('');

        topbarEl.innerHTML = `
          <div class="topbar-left">
            <!-- Hamburger Menu Button for Mobile & Tablet Devices -->
            <button
              type="button"
              class="mobile-menu-btn"
              id="mobile-drawer-open-btn"
              aria-label="Open Navigation Menu"
              aria-expanded="false"
              aria-controls="app-sidebar"
              title="Open Menu"
            >
              <svg class="hamburger-svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
                <line x1="3" y1="6" x2="21" y2="6"></line>
                <line x1="3" y1="12" x2="21" y2="12"></line>
                <line x1="3" y1="18" x2="21" y2="18"></line>
              </svg>
            </button>

            <!-- Multi-Tenant Organization Switcher -->
            <div class="org-switcher-wrapper">
              <button type="button" class="org-switcher-btn" id="org-switcher-trigger" aria-haspopup="true" aria-expanded="false">
                <div class="org-avatar">${Utils.escapeHtml(org.shortCode)}</div>
                <div class="org-switcher-info">
                  <span class="org-switcher-name">${Utils.escapeHtml(org.name)}</span>
                  <span class="org-switcher-meta">
                    <span>${Utils.escapeHtml(org.country)}</span>
                    <span class="org-currency-tag">${Utils.escapeHtml(org.currency)}</span>
                  </span>
                </div>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--color-text-secondary);flex-shrink:0;">
                  <path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>
                </svg>
              </button>

              <div class="dropdown-menu dropdown-left" id="org-switcher-dropdown" style="min-width:290px;">
                <div class="dropdown-header">
                  <div style="font-size:11px; font-weight:700; text-transform:uppercase; color:var(--color-text-secondary); letter-spacing:0.05em;">
                    Switch Active Wholesale Tenant
                  </div>
                  <div style="font-size:11px; color:var(--color-text-muted); margin-top:2px;">
                    Multi-tenant row-level isolated workspace
                  </div>
                </div>
                ${orgItemsHtml}
                <div class="dropdown-divider"></div>
                <a href="${Utils.resolvePath('onboarding.html')}" class="dropdown-item" style="color:var(--color-secondary); font-weight:600;">
                  <i data-lucide="plus-circle" style="width:16px;height:16px;"></i>
                  <span>Provision New Wholesale Tenant</span>
                </a>
              </div>
            </div>
          </div>

          <!-- Global Search Bar -->
          <div class="topbar-search">
            <div class="topbar-search-input-wrap">
              <i data-lucide="search" class="topbar-search-icon"></i>
              <input
                type="search"
                id="global-search-input"
                class="topbar-search-input"
                placeholder="Search customers, invoices, receipts, ledger refs..."
                autocomplete="off"
              />
              <span class="search-kbd">/</span>
            </div>
            <div class="global-search-results" id="global-search-results"></div>
          </div>

          <!-- Right Actions: Subscription, Quick Sale/Pay, Notifications, Settings, Profile -->
          <div class="topbar-right">
            <button type="button" class="topbar-icon-btn theme-toggle" data-theme-toggle aria-label="Switch colour mode" title="Switch colour mode"></button>
            <a href="${Utils.resolvePath('pages/pricing.html')}" class="btn btn-sm btn-primary topbar-quick-btn no-print" title="Manage Subscription &amp; Pricing Plans">
              <i data-lucide="sparkles"></i>
              <span class="hide-sm">Subscription (${Utils.escapeHtml(org.subscription ? org.subscription.plan_name : 'Pro')})</span>
            </a>
            <a href="${Utils.resolvePath('pages/credit-sales.html')}" class="btn btn-sm btn-outline topbar-quick-btn no-print" title="Record New Credit Sale">
              <i data-lucide="plus"></i>
              <span class="hide-sm">Credit Sale</span>
            </a>
            <a href="${Utils.resolvePath('pages/payments.html')}" class="btn btn-sm btn-teal topbar-quick-btn no-print" title="Record Customer Payment">
              <i data-lucide="wallet"></i>
              <span class="hide-sm">Record Payment</span>
            </a>

            <!-- Notifications Dropdown -->
            <div class="topbar-dropdown-anchor" style="position:relative;">
              <button type="button" class="topbar-icon-btn" id="notif-dropdown-trigger" aria-label="Notifications" title="Notifications">
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"></path>
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"></path>
                </svg>
                ${badges.unreadNotifications > 0 ? `<span class="notification-dot-badge">${badges.unreadNotifications}</span>` : ''}
              </button>
              <div class="dropdown-menu" id="notif-dropdown-menu" style="min-width:320px; padding:0; overflow:hidden;">
                <div style="padding:12px 14px; border-bottom:1px solid var(--color-border); display:flex; justify-content:space-between; align-items:center; background:var(--color-surface-muted);">
                  <span style="font-weight:700; font-size:13px;">Credit &amp; Payment Alerts</span>
                  <span class="badge badge-info">${badges.unreadNotifications} Unread</span>
                </div>
                <div>${recentNotifs || '<div style="padding:16px; text-align:center; font-size:12px; color:var(--color-text-secondary);">No notifications</div>'}</div>
                <div style="padding:10px; text-align:center; background:var(--color-surface-muted);">
                  <a href="${Utils.resolvePath('pages/notifications.html')}" style="font-size:12px; font-weight:600;">View All Notifications &rarr;</a>
                </div>
              </div>
            </div>

            <!-- Settings Shortcut -->
            <a href="${Utils.resolvePath('pages/settings.html')}" class="topbar-icon-btn hide-xs" title="Organization Settings" aria-label="Organization Settings">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="3"></circle>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
              </svg>
            </a>

            <!-- User Profile Dropdown -->
            <div class="topbar-dropdown-anchor" style="position:relative;">
              <button type="button" class="user-profile-btn" id="user-profile-trigger" aria-haspopup="true">
                <div class="user-avatar" style="overflow:hidden;">${activeUser.profilePhoto ? `<img src="${Utils.escapeHtml(activeUser.profilePhoto)}" alt="" style="width:100%;height:100%;object-fit:cover;" />` : Utils.getInitials(activeUser.name)}</div>
                <div class="user-info-text">
                  <span class="user-info-name">${Utils.escapeHtml(activeUser.name)}</span>
                  <span class="user-info-role">${Utils.escapeHtml(activeUser.role)}</span>
                </div>
                <svg class="hide-sm" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--color-text-secondary);">
                  <path d="m6 9 6 6 6-6"/>
                </svg>
              </button>

              <div class="dropdown-menu" id="user-profile-dropdown" style="min-width:240px;">
                <div class="dropdown-header">
                  <div style="font-weight:700; font-size:13px; color:var(--color-text-heading);">${Utils.escapeHtml(activeUser.name)}</div>
                  <div style="font-size:11px; color:var(--color-text-secondary);">${Utils.escapeHtml(activeUser.email)}</div>
                  <div style="margin-top:4px;">
                    <span class="badge badge-teal" style="font-size:10px;">${Utils.escapeHtml(activeUser.role)}</span>
                  </div>
                </div>
                <a href="${Utils.resolvePath('pages/customer-details.html')}" class="dropdown-item">
                  <i data-lucide="user-check" style="width:15px;height:15px;"></i>
                  <span>Customer 360° Credit View</span>
                </a>
                <a href="${Utils.resolvePath('pages/staff.html')}" class="dropdown-item">
                  <i data-lucide="shield" style="width:15px;height:15px;"></i>
                  <span>Staff &amp; Role Permissions</span>
                </a>
                <a href="${Utils.resolvePath('pages/subscription.html')}" class="dropdown-item">
                  <i data-lucide="credit-card" style="width:15px;height:15px;"></i>
                  <span>Subscription &amp; Billing (${Utils.escapeHtml(org.subscription ? org.subscription.plan_name : 'Pro')})</span>
                </a>
                <a href="${Utils.resolvePath('pages/pricing.html')}" class="dropdown-item">
                  <i data-lucide="sparkles" style="width:15px;height:15px;"></i>
                  <span>Plans &amp; Pricing</span>
                </a>
                <a href="${Utils.resolvePath('pages/settings.html')}" class="dropdown-item">
                  <i data-lucide="sliders" style="width:15px;height:15px;"></i>
                  <span>Organization Settings</span>
                </a>
                <div class="dropdown-divider"></div>
                <a href="${Utils.resolvePath('login.html')}" class="dropdown-item" data-action="logout" style="color:var(--color-danger-dark);">
                  <i data-lucide="log-out" style="width:15px;height:15px;"></i>
                  <span>Sign Out</span>
                </a>
              </div>
            </div>
          </div>
        `;
        if (window.RamzyBalanceTheme) window.RamzyBalanceTheme.sync();
      }

      // 4. Footer Bar
      const footerEl = document.getElementById('app-footer');
      if (footerEl) {
        footerEl.innerHTML = `
          <div class="footer-security-note">
            <i data-lucide="shield-check"></i>
            <span>RamzyBalance Multi-Tenant Credit &amp; Ledger Management</span>
          </div>
          <div style="display:flex; align-items:center; gap:12px;">
            <a href="/terms.html">Terms</a>
            <a href="/privacy.html">Privacy</a>
            <span>&copy; 2026 RamzyBalance Enterprise. All rights reserved.</span>
          </div>
        `;
      }

      // 5. Global Subscription / Trial Countdown / Customer Limit Banner
      this.renderGlobalSubscriptionBanner();
    },

    renderGlobalSubscriptionBanner() {
      const pageContainer = document.querySelector('.page-container');
      if (!pageContainer || !App.API.getCurrentSubscription) return;

      let bannerEl = document.getElementById('global-subscription-banner');
      if (!bannerEl) {
        bannerEl = document.createElement('div');
        bannerEl.id = 'global-subscription-banner';
        bannerEl.className = 'no-print';
        pageContainer.insertBefore(bannerEl, pageContainer.firstChild);
      }

      const sub = App.API.getCurrentSubscription();
      const usage = sub.usage;
      const banners = [];

      // A. Free Trial Countdown or Expired Trial Banner
      if (sub.status === 'expired' || sub.status === 'cancelled') {
        banners.push(`
          <div class="alert-banner alert-danger" style="align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:8px;">
            <div style="display:flex; align-items:flex-start; gap:10px; flex:1; min-width:220px;">
              <i data-lucide="alert-octagon"></i>
              <div class="alert-content">
                <div class="alert-title">
                  ${sub.plan_id === 'trial' ? '30-Day Free Trial Expired — Paid Features Restricted' : `${Utils.escapeHtml(sub.plan_name)} Subscription ${Utils.escapeHtml(sub.status.toUpperCase())}`}
                </div>
                <div class="alert-desc">
                  All existing ledger transactions and ${usage.used} customer records are preserved. Basic costs ₦7,000/mo for up to 100 customers; Pro costs ₦15,000/mo with no customer cap. Paid requests remain pending until payment-provider verification is connected.
                </div>
              </div>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <a href="${Utils.resolvePath('pages/pricing.html')}" class="btn btn-sm btn-danger">
                <i data-lucide="sparkles"></i> Subscribe to Basic or Pro
              </a>
              <a href="${Utils.resolvePath('pages/subscription.html')}" class="btn btn-sm btn-secondary">
                Manage Billing
              </a>
            </div>
          </div>
        `);
      } else if (sub.plan_id === 'trial' && sub.status === 'trialing') {
        const daysLeft = Number(sub.remaining_trial_days ?? 30);
        const isUrgent = daysLeft <= 7;
        banners.push(`
          <div class="alert-banner ${isUrgent ? 'alert-warning' : 'alert-info'}" style="align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:8px;">
            <div style="display:flex; align-items:flex-start; gap:10px; flex:1; min-width:220px;">
              <i data-lucide="clock"></i>
              <div class="alert-content">
                <div class="alert-title">
                  30-Day Free Trial Active — <strong>${daysLeft} Day${daysLeft === 1 ? '' : 's'} Remaining</strong> (Full application access)
                </div>
                <div class="alert-desc">
                  Started: <strong>${Utils.formatDate(sub.trial_starts_at || sub.starts_at)}</strong> &bull; Expires: <strong>${Utils.formatDate(sub.trial_expires_at || sub.expires_at)}</strong> &bull; Customer Usage: <strong>${usage.used} / ${usage.unlimited ? 'Unlimited' : usage.limit}</strong>. You will never be charged automatically without explicit payment authorization.
                </div>
              </div>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <a href="${Utils.resolvePath('pages/pricing.html')}" class="btn btn-sm btn-primary">
                <i data-lucide="zap"></i> Choose Basic (₦7,000) or Pro (₦15,000)
              </a>
              <a href="${Utils.resolvePath('pages/subscription.html')}" class="btn btn-sm btn-secondary">
                Trial Status
              </a>
            </div>
          </div>
        `);
      }

      // B. Customer Limit Warning (80%, 90%, or 100%)
      if (usage.warningLevel === 'limit_100' && sub.status !== 'expired' && sub.status !== 'cancelled') {
        banners.push(`
          <div class="alert-banner alert-danger" style="align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:8px;">
            <div style="display:flex; align-items:flex-start; gap:10px; flex:1; min-width:220px;">
              <i data-lucide="users"></i>
              <div class="alert-content">
                <div class="alert-title">Customer Limit Reached (${usage.used} / ${usage.limit} Customers — 100%)</div>
                <div class="alert-desc">${Utils.escapeHtml(usage.warningMessage)}</div>
              </div>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <a href="${Utils.resolvePath('pages/pricing.html')}" class="btn btn-sm btn-primary">
                <i data-lucide="arrow-up-circle"></i> Upgrade Plan
              </a>
            </div>
          </div>
        `);
      } else if ((usage.warningLevel === 'warning_90' || usage.warningLevel === 'warning_80') && sub.status !== 'expired') {
        banners.push(`
          <div class="alert-banner alert-warning" style="align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:8px;">
            <div style="display:flex; align-items:flex-start; gap:10px; flex:1; min-width:220px;">
              <i data-lucide="alert-triangle"></i>
              <div class="alert-content">
                <div class="alert-title">Customer Capacity Alert (${usage.used} / ${usage.limit} Customers — ${usage.percent}%)</div>
                <div class="alert-desc">${Utils.escapeHtml(usage.warningMessage)}</div>
              </div>
            </div>
            <a href="${Utils.resolvePath('pages/pricing.html')}" class="btn btn-sm btn-secondary">
              Upgrade Plan
            </a>
          </div>
        `);
      }

      bannerEl.innerHTML = banners.join('');
    },

    bindEvents() {
      const shell = document.querySelector('.app-shell');
      const sidebar = document.getElementById('app-sidebar');
      const backdrop = document.getElementById('sidebar-backdrop');
      const mobileOpenBtn = document.getElementById('mobile-drawer-open-btn');
      const mobileCloseBtn = document.getElementById('mobile-drawer-close-btn');

      // Desktop Sidebar Collapse
      const collapseBtn = document.getElementById('sidebar-collapse-toggle');
      if (collapseBtn && shell) {
        collapseBtn.onclick = () => {
          shell.classList.toggle('sidebar-collapsed');
        };
      }

      // Mobile Hamburger Drawer Open / Close
      const openMobileDrawer = () => {
        if (sidebar) sidebar.classList.add('mobile-open');
        if (backdrop) backdrop.classList.add('active');
        if (mobileOpenBtn) mobileOpenBtn.setAttribute('aria-expanded', 'true');
        document.body.classList.add('mobile-drawer-open');
      };

      const closeMobileDrawer = () => {
        if (sidebar) sidebar.classList.remove('mobile-open');
        if (backdrop) backdrop.classList.remove('active');
        if (mobileOpenBtn) mobileOpenBtn.setAttribute('aria-expanded', 'false');
        document.body.classList.remove('mobile-drawer-open');
      };

      if (mobileOpenBtn) {
        mobileOpenBtn.onclick = (e) => {
          e.stopPropagation();
          if (sidebar && sidebar.classList.contains('mobile-open')) {
            closeMobileDrawer();
          } else {
            openMobileDrawer();
          }
        };
      }

      if (mobileCloseBtn) {
        mobileCloseBtn.onclick = (e) => {
          e.stopPropagation();
          closeMobileDrawer();
        };
      }

      if (backdrop) {
        backdrop.onclick = closeMobileDrawer;
      }

      if (sidebar) {
        sidebar.querySelectorAll('a').forEach(link => {
          link.addEventListener('click', () => {
            if (window.innerWidth <= 1024) {
              closeMobileDrawer();
            }
          });
        });
      }

      // Dropdown Toggles (Org Switcher, Notifications, User Profile)
      const setupDropdown = (triggerId, menuId) => {
        const trigger = document.getElementById(triggerId);
        const menu = document.getElementById(menuId);
        if (!trigger || !menu) return;
        trigger.onclick = (e) => {
          e.stopPropagation();
          const isOpen = menu.classList.contains('open');
          document.querySelectorAll('.dropdown-menu.open').forEach(m => m.classList.remove('open'));
          if (!isOpen) menu.classList.add('open');
        };
      };

      setupDropdown('org-switcher-trigger', 'org-switcher-dropdown');
      setupDropdown('notif-dropdown-trigger', 'notif-dropdown-menu');
      setupDropdown('user-profile-trigger', 'user-profile-dropdown');

      // Logout Handler (Dispatches POST /api/auth/logout/ & clears JWT/session state)
      document.querySelectorAll('[data-action="logout"]').forEach(btn => {
        btn.onclick = async (e) => {
          e.preventDefault();
          const targetHref = btn.getAttribute('href') || Utils.resolvePath('login.html');
          try {
            if (App.API && typeof App.API.logoutUser === 'function') await App.API.logoutUser();
          } finally {
            window.location.replace(targetHref);
          }
        };
      });

      // Organization Switcher Item Click
      document.querySelectorAll('[data-switch-org]').forEach(btn => {
        btn.onclick = () => {
          const targetOrgId = btn.getAttribute('data-switch-org');
          if (App.API.setActiveOrgId(targetOrgId)) {
            const newOrg = App.API.getActiveOrg();
            Utils.showToast(
              `Switched workspace to ${newOrg.name} (${newOrg.currency}). All ledgers, customers, and reports updated.`,
              'info',
              'Organization Switched'
            );
          }
        };
      });

      // Global Search Input & Instant Results
      const searchInput = document.getElementById('global-search-input');
      const searchResults = document.getElementById('global-search-results');
      if (searchInput && searchResults) {
        searchInput.oninput = () => {
          const q = searchInput.value.trim().toLowerCase();
          if (!q) {
            searchResults.classList.remove('open');
            return;
          }
          const org = App.API.getActiveOrg();
          const matchedCustomers = org.customers.filter(c =>
            c.businessName.toLowerCase().includes(q) ||
            c.fullName.toLowerCase().includes(q) ||
            c.phone.toLowerCase().includes(q) ||
            c.id.toLowerCase().includes(q)
          ).slice(0, 4);

          const matchedInvoices = org.invoices.filter(i =>
            i.id.toLowerCase().includes(q) ||
            i.customerName.toLowerCase().includes(q)
          ).slice(0, 3);

          let html = '';
          if (matchedCustomers.length > 0) {
            html += `<div style="padding:8px 12px; font-size:11px; font-weight:700; color:var(--color-text-secondary); background:var(--color-surface-muted);">CUSTOMERS</div>`;
            html += matchedCustomers.map(c => `
              <a href="${Utils.resolvePath(`pages/customer-details.html?id=${encodeURIComponent(c.id)}`)}" class="dropdown-item" style="justify-content:space-between;">
                <div>
                  <div style="font-weight:600; font-size:13px;">${Utils.escapeHtml(c.businessName)}</div>
                  <div style="font-size:11px; color:var(--color-text-secondary);">${Utils.escapeHtml(c.fullName)} &bull; ${Utils.escapeHtml(c.phone)}</div>
                </div>
                <span class="tabular-nums font-semibold" style="font-size:12px;">${Utils.formatCurrency(c.outstandingBalance, org.currency)}</span>
              </a>
            `).join('');
          }

          if (matchedInvoices.length > 0) {
            html += `<div style="padding:8px 12px; font-size:11px; font-weight:700; color:var(--color-text-secondary); background:var(--color-surface-muted);">INVOICES</div>`;
            html += matchedInvoices.map(i => `
              <a href="${Utils.resolvePath(`pages/invoices.html?search=${encodeURIComponent(i.id)}`)}" class="dropdown-item" style="justify-content:space-between;">
                <div>
                  <span class="ref-code">${Utils.escapeHtml(i.id)}</span>
                  <span style="font-size:12px; margin-left:6px;">${Utils.escapeHtml(i.customerName)}</span>
                </div>
                <span class="tabular-nums font-semibold" style="font-size:12px;">${Utils.formatCurrency(i.remainingBalance, org.currency)}</span>
              </a>
            `).join('');
          }

          const matchedGoods = (App.API.getInventoryProducts ? App.API.getInventoryProducts({ search: q }) : []).slice(0, 4);
          if (matchedGoods.length > 0) {
            html += `<div style="padding:8px 12px; font-size:11px; font-weight:700; color:var(--color-text-secondary); background:var(--color-surface-muted);">INVENTORY / GOODS</div>`;
            html += matchedGoods.map(g => `
              <a href="${Utils.resolvePath(`pages/inventory.html?search=${encodeURIComponent(g.sku)}`)}" class="dropdown-item" style="justify-content:space-between;">
                <div>
                  <div style="font-weight:600; font-size:13px;">${Utils.escapeHtml(g.name)}</div>
                  <div style="font-size:11px; color:var(--color-text-secondary);">${Utils.escapeHtml(g.sku)} &bull; ${g.quantity} ${Utils.escapeHtml(g.unit)}</div>
                </div>
                <span class="tabular-nums font-semibold" style="font-size:12px;">${Utils.formatCurrency(g.selling_price, org.currency)}</span>
              </a>
            `).join('');
          }

          if (!html) {
            html = `<div style="padding:16px; text-align:center; font-size:13px; color:var(--color-text-secondary);">No matching records in ${Utils.escapeHtml(org.name)}</div>`;
          }

          searchResults.innerHTML = html;
          searchResults.classList.add('open');
        };
      }

      // Close dropdowns on outside click
      document.onclick = (e) => {
        if (!e.target.closest('.dropdown-menu') && !e.target.closest('[aria-haspopup="true"]') && !e.target.closest('#notif-dropdown-trigger')) {
          document.querySelectorAll('.dropdown-menu.open').forEach(m => m.classList.remove('open'));
        }
        if (searchResults && !e.target.closest('.topbar-search')) {
          searchResults.classList.remove('open');
        }
      };

      // Keyboard shortcut '/' to focus search & 'Escape' to close menus/drawer
      document.onkeydown = (e) => {
        if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA' && document.activeElement.tagName !== 'SELECT') {
          const s = document.getElementById('global-search-input');
          if (s) {
            e.preventDefault();
            s.focus();
          }
        }
        if (e.key === 'Escape') {
          document.querySelectorAll('.dropdown-menu.open').forEach(m => m.classList.remove('open'));
          closeMobileDrawer();
          if (App.Modals) App.Modals.close();
        }
      };
    }
  };

  App.Navigation = Navigation;
})(window.LedgerApp);

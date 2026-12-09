/**
 * ==========================================================================
 * Centralized API Configuration & Service Layer (js/api.js)
 * Prepared for Django REST Framework (DRF) backend integration.
 * Uses local demonstration state while in Frontend Demo Mode.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;
  let activeUserMemoryCache = null;

  /* ------------------------------------------------------------------------
     1. Django REST Framework Endpoint Configuration
     ------------------------------------------------------------------------ */
  const API_CONFIG = {
    MODE: 'LIVE_DRF_API',
    BASE_URL: window.location.origin,
    TIMEOUT_MS: 15000,
    ENDPOINTS: {
      // Authentication, JWT Lifecycle & Password Recovery Endpoints
      LOGIN: '/api/auth/login/',
      TOKEN_REFRESH: '/api/auth/token/refresh/',
      TOKEN_VERIFY: '/api/auth/token/verify/',
      LOGOUT: '/api/auth/logout/',
      CURRENT_USER: '/api/auth/me/',
      USER_PROFILE: '/api/profile/',
      REGISTER: '/api/auth/register/',
      FORGOT_PASSWORD: '/api/auth/password-reset/',
      RESET_PASSWORD: '/api/auth/password-reset/confirm/',
      // Core Multi-Tenant Ledger Endpoints
      ORGANIZATIONS: '/api/organizations/',
      DASHBOARD: '/api/dashboard/',
      EXPENSES: '/api/expenses/',
      EXPENSE_VOID: (id) => `/api/expenses/${encodeURIComponent(id)}/void/`,
      CUSTOMERS: '/api/customers/',
      CUSTOMER_DETAIL: (id) => `/api/customers/${encodeURIComponent(id)}/`,
      CUSTOMER_REMINDER: (id) => `/api/customers/${encodeURIComponent(id)}/reminder/`,
      CREDIT_SALES: '/api/credit-sales/',
      PAYMENTS: '/api/payments/',
      TRANSACTIONS: '/api/transactions/',
      TRANSACTION_ADJUSTMENT: '/api/transactions/adjustments/',
      INVOICES: '/api/invoices/',
      REPORTS: '/api/reports/',
      PRO_ANALYTICS: '/api/pro/analytics/',
      PRO_AUDIT: '/api/pro/audit/',
      PRO_SUPPLIER_INVOICES: '/api/pro/suppliers/invoices/',
      PRO_SUPPLIER_PAYMENT: (id) => `/api/pro/suppliers/invoices/${encodeURIComponent(id)}/payments/`,
      STAFF: '/api/staff/',
      NOTIFICATIONS: '/api/notifications/',
      SETTINGS: '/api/settings/',
      // SaaS Subscription & Payment Gateway DRF Endpoints
      SUBSCRIPTION_PLANS: '/api/subscriptions/plans/',
      SUBSCRIPTION_CURRENT: '/api/subscriptions/current/',
      SUBSCRIPTION_TRIAL_ACTIVATE: '/api/subscriptions/trial/activate/',
      SUBSCRIPTION_CHECKOUT: '/api/subscriptions/checkout/',
      SUBSCRIPTION_BILLING_HISTORY: '/api/subscriptions/billing-history/',
      SUBSCRIPTION_CANCEL: '/api/subscriptions/cancel/',
      SUBSCRIPTION_UPGRADE: '/api/subscriptions/upgrade/',
      SUBSCRIPTION_DOWNGRADE: '/api/subscriptions/downgrade/',
      SUBSCRIPTION_USAGE: '/api/subscriptions/usage/',
      PAYMENT_GATEWAY_TRANSACTIONS: '/api/payments/transactions/',
      PAYMENT_GATEWAY_INITIALIZE: '/api/subscriptions/checkout/',
      PAYMENT_GATEWAY_VERIFY: (reference) => `/api/subscriptions/verify/${encodeURIComponent(reference)}/`,
      SUBSCRIPTION_PAYMENT_METHOD: '/api/subscriptions/payment-method/',
      // Goods / Inventory Management DRF Endpoints
      INVENTORY_PRODUCTS: '/api/inventory/products/',
      INVENTORY_PRODUCT_DETAIL: (id) => `/api/inventory/products/${encodeURIComponent(id)}/`,
      INVENTORY_ADD_STOCK: (id) => `/api/inventory/products/${encodeURIComponent(id)}/add-stock/`,
      INVENTORY_REMOVE_STOCK: (id) => `/api/inventory/products/${encodeURIComponent(id)}/remove-stock/`,
      INVENTORY_PRODUCT_HISTORY: (id) => `/api/inventory/products/${encodeURIComponent(id)}/history/`,
      INVENTORY_LOW_STOCK: '/api/inventory/low-stock/',
      INVENTORY_OUT_OF_STOCK: '/api/inventory/out-of-stock/',
      INVENTORY_LOCATIONS: '/api/pro/inventory/locations/',
      INVENTORY_TRANSFERS: '/api/pro/inventory/transfers/'
    }
  };

  const STORAGE_KEYS = {
    WORKSPACE_STATE: 'ramzybalance_workspace_state_v1',
    ACTIVE_ORG_ID: 'ramzybalance_active_org_id_v1',
    ACTIVE_STAFF_USER: 'ramzybalance_active_staff_user_v1',
    SIDEBAR_COLLAPSED: 'ledgerflow_sidebar_collapsed_v1',
    JWT_ACCESS_TOKEN: 'ramzybalance_jwt_access_v1',
    JWT_REFRESH_TOKEN: 'ramzybalance_jwt_refresh_v1',
    AUTH_REMEMBER_ME: 'ramzybalance_auth_remember_v1',
    ONBOARDING_DRAFT: 'ramzybalance_onboarding_draft_v1',
    PENDING_CHECKOUT_TXN: 'ramzybalance_pending_checkout_v1'
  };

  // Purge legacy demo localStorage keys on startup
  try {
    localStorage.removeItem('ramzybalance_demo_tenants_v2');
    localStorage.removeItem('ledgerflow_active_org_id_v1');
    localStorage.removeItem('ledger_saas_tenants_v3');
    localStorage.removeItem('ramzybalance_drf_base_url_v1');
  } catch (e) {}

  /* ------------------------------------------------------------------------
     2. Workspace State Cache & Backend Sync Layer
     ------------------------------------------------------------------------ */
  let tenantsCache = null;
  let subscriptionPlansCache = null;
  const inventoryLoadVersions = new Map();

  function loadTenantsState() {
    if (tenantsCache) return tenantsCache;
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.WORKSPACE_STATE);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          Object.values(parsed).forEach(org => {
            if (!org || typeof org !== 'object') return;
            delete org.ownerPassword;
            (org.staff || []).forEach(member => { if (member) delete member.tempPassword; });
          });
          tenantsCache = parsed;
          saveTenantsState();
          return tenantsCache;
        }
      }
    } catch (e) {
      // Fallback to in-memory if localStorage is restricted
    }
    tenantsCache = App.MockData.getInitialTenants();
    saveTenantsState();
    return tenantsCache;
  }

  function saveTenantsState() {
    if (!tenantsCache) return;
    try {
      localStorage.setItem(STORAGE_KEYS.WORKSPACE_STATE, JSON.stringify(tenantsCache));
    } catch (e) {
      // Ignore storage quota errors
    }
  }

  function recomputeCustomerStatus(customer, orgSettings) {
    if (customer.status === 'Suspended') return 'Suspended';
    const balance = Utils.fromCents(Utils.toCents(customer.outstandingBalance));
    const limit = Utils.fromCents(Utils.toCents(customer.creditLimit));
    const overdue = Utils.fromCents(Utils.toCents(customer.overdueAmount));
    const threshold = (orgSettings && orgSettings.warningThresholdPercent) || 80;

    if (limit > 0 && balance > limit) {
      return 'Credit Exceeded';
    }
    if (overdue > 0) {
      return 'Overdue';
    }
    if (limit > 0 && Utils.calcPercentage(balance, limit) >= threshold) {
      return 'Approaching Limit';
    }
    return 'Active';
  }

  function recomputeLedgerRunningBalances(org) {
    let running = 0;
    // Sort chronologically ascending to compute accurate running balance
    org.transactions.sort((a, b) => {
      const byDate = new Date(a.date) - new Date(b.date);
      if (byDate) return byDate;
      const byId = Number(a.id) - Number(b.id);
      return Number.isFinite(byId) && byId !== 0 ? byId : String(a.id).localeCompare(String(b.id));
    });
    org.transactions.forEach((txn) => {
      const debit = Utils.fromCents(Utils.toCents(txn.debit || 0));
      const credit = Utils.fromCents(Utils.toCents(txn.credit || 0));
      running = Utils.safeSubtract(Utils.safeAdd(running, debit), credit);
      txn.runningBalance = running;
    });
  }

  function ensureOrgSubscription(org) {
    if (!org) return;
    if (!org.subscription) {
      org.subscription = {
        organization_id: org.id,
        plan_id: 'trial',
        plan_name: 'Free Trial',
        status: 'trialing',
        price: 0,
        currency: 'NGN',
        billing_interval: '30_days',
        customer_limit: 25,
        starts_at: Utils.getTodayISO(),
        expires_at: Utils.addDaysISO(Utils.getTodayISO(), 30),
        renewal_date: Utils.addDaysISO(Utils.getTodayISO(), 30),
        next_billing_date: Utils.addDaysISO(Utils.getTodayISO(), 30),
        trial_used: false,
        trial_starts_at: Utils.getTodayISO(),
        trial_expires_at: Utils.addDaysISO(Utils.getTodayISO(), 30),
        remaining_trial_days: 30,
        payment_status: 'no_payment_required',
        payment_method: 'Not Configured',
        auto_renew: false
      };
    }
    if (!Array.isArray(org.billingHistory)) {
      org.billingHistory = [];
    }
  }

  function computeProductStockStatus(quantity, lowStockThreshold) {
    const qty = Math.max(0, Number(quantity) || 0);
    const threshold = Math.max(0, Number(lowStockThreshold) || 0);
    if (qty === 0) return 'out_of_stock';
    if (qty <= threshold) return 'low_stock';
    return 'in_stock';
  }

  function ensureOrgInventory(org) {
    if (!org) return;
    if (!Array.isArray(org.inventory)) {
      org.inventory = (App.MockData && typeof App.MockData.getDefaultInventory === 'function')
        ? App.MockData.getDefaultInventory(org.id)
        : [];
    }
    org.inventory.forEach(item => {
      item.organization_id = org.id;
      item.quantity = Math.max(0, Number(item.quantity) || 0);
      item.low_stock_threshold = Math.max(0, Number(item.low_stock_threshold) || 0);
      item.selling_price = Math.max(0, Number(item.selling_price) || 0);
      item.cost_price = Math.max(0, Number(item.cost_price) || 0);
      item.status = computeProductStockStatus(item.quantity, item.low_stock_threshold);
      if (!Array.isArray(item.history)) item.history = [];
    });
  }

  function addSubscriptionNotification(org, type, title, message) {
    if (!org || !Array.isArray(org.notifications)) return;
    org.notifications.unshift({
      id: Utils.generateRef('NTF'),
      type: type || 'info',
      category: 'Subscription & Billing',
      title,
      message,
      timestamp: Utils.getTodayISO() + ' 11:30',
      read: false
    });
  }

  /* ------------------------------------------------------------------------
     3. Public API Service Methods
     ------------------------------------------------------------------------ */
  const API = {
    config: API_CONFIG,
    ENDPOINTS: API_CONFIG.ENDPOINTS,

    /**
     * Multi-tenant switcher methods
     */
    getAllOrganizations() {
      const state = loadTenantsState();
      return Object.values(state).map(org => ({
        id: org.id,
        name: org.name,
        shortCode: org.shortCode,
        businessType: org.businessType,
        country: org.country,
        currency: org.currency,
        ownerName: org.ownerName
      }));
    },

    getActiveOrgId() {
      const state = loadTenantsState();
      let orgId = null;
      try {
        orgId = localStorage.getItem(STORAGE_KEYS.ACTIVE_ORG_ID);
      } catch (e) {}
      if (!orgId || !state[orgId]) {
        const firstKey = Object.keys(state)[0] || 'org_default';
        orgId = firstKey;
      }
      return orgId;
    },

    setActiveOrgId(orgId) {
      const state = loadTenantsState();
      if (!state[orgId]) return false;
      try {
        localStorage.setItem(STORAGE_KEYS.ACTIVE_ORG_ID, orgId);
      } catch (e) {}
      window.dispatchEvent(new CustomEvent('ledger:tenant-changed', { detail: { orgId } }));
      return true;
    },

    /**
     * Get or Set Currently Logged-In Staff / Admin User Session
     */
    getActiveUser() {
      const org = this.getActiveOrg();
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_STAFF_USER);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.orgId === org.id) {
            if (parsed.backendUser) {
              const cached = activeUserMemoryCache && String(activeUserMemoryCache.id) === String(parsed.staffId || parsed.id)
                ? activeUserMemoryCache : null;
              return {
                ...parsed,
                ...(cached && Object.prototype.hasOwnProperty.call(cached, 'profilePhoto')
                  ? { profilePhoto: cached.profilePhoto } : {}),
                id: parsed.staffId || parsed.id,
                orgId: org.id
              };
            }
            const liveStaff = (org.staff || []).find(s => s.id === parsed.id || s.email.toLowerCase() === parsed.email.toLowerCase());
            if (liveStaff) {
              return {
                id: liveStaff.id,
                name: liveStaff.name,
                email: liveStaff.email,
                role: liveStaff.role,
                branch: liveStaff.branch || 'Head Office',
                status: liveStaff.status,
                orgId: org.id
              };
            }
          }
        }
      } catch (e) {}

      return {
        id: 'STF-OWNER',
        name: org.ownerName,
        email: org.email,
        role: 'Owner / Administrator',
        branch: 'Head Office',
        status: 'Active',
        orgId: org.id
      };
    },

    setActiveUser(userObj) {
      activeUserMemoryCache = userObj ? { ...userObj } : null;
      try {
        if (!userObj) {
          localStorage.removeItem(STORAGE_KEYS.ACTIVE_STAFF_USER);
        } else {
          localStorage.setItem(STORAGE_KEYS.ACTIVE_STAFF_USER, JSON.stringify(userObj));
        }
      } catch (e) {
        // A base64 profile photo can exceed the browser's localStorage quota.
        // Keep the account record durable there without the photo; the photo
        // remains available in memory and is fetched from the API on next load.
        if (userObj) {
          try {
            const compactUser = { ...userObj };
            delete compactUser.profilePhoto;
            localStorage.setItem(STORAGE_KEYS.ACTIVE_STAFF_USER, JSON.stringify(compactUser));
          } catch (ignored) {}
        }
      }
    },

    async loadUserProfile() {
      const photo = await this.drfRequest(API_CONFIG.ENDPOINTS.USER_PROFILE);
      const user = this.getActiveUser();
      this.setActiveUser({ ...user, profilePhoto: photo.photo || '' });
      window.dispatchEvent(new CustomEvent('ledger:user-profile-changed'));
      return photo.photo || '';
    },

    async saveUserProfilePhoto(photo) {
      const result = await this.drfRequest(API_CONFIG.ENDPOINTS.USER_PROFILE, {
        method: 'PUT', body: JSON.stringify({ photo })
      });
      const user = this.getActiveUser();
      this.setActiveUser({ ...user, profilePhoto: result.photo || '' });
      window.dispatchEvent(new CustomEvent('ledger:user-profile-changed'));
      return result.photo || '';
    },

    getSession() {
      return this.getActiveUser();
    },

    getCurrentUser() {
      return this.getActiveUser();
    },

    /**
     * JWT & Session Token Management Helpers (Django REST Framework / SimpleJWT Ready)
     */
    getAccessToken() {
      try {
        return localStorage.getItem(STORAGE_KEYS.JWT_ACCESS_TOKEN) || sessionStorage.getItem(STORAGE_KEYS.JWT_ACCESS_TOKEN) || null;
      } catch (e) {
        return null;
      }
    },

    getRefreshToken() {
      try {
        return localStorage.getItem(STORAGE_KEYS.JWT_REFRESH_TOKEN) || sessionStorage.getItem(STORAGE_KEYS.JWT_REFRESH_TOKEN) || null;
      } catch (e) {
        return null;
      }
    },

    setAuthTokens({ access, refresh, rememberMe = true }) {
      try {
        const primaryStore = rememberMe ? localStorage : sessionStorage;
        const secondaryStore = rememberMe ? sessionStorage : localStorage;

        secondaryStore.removeItem(STORAGE_KEYS.JWT_ACCESS_TOKEN);
        secondaryStore.removeItem(STORAGE_KEYS.JWT_REFRESH_TOKEN);

        if (access) {
          primaryStore.setItem(STORAGE_KEYS.JWT_ACCESS_TOKEN, access);
        }
        if (refresh) {
          primaryStore.setItem(STORAGE_KEYS.JWT_REFRESH_TOKEN, refresh);
        }
        localStorage.setItem(STORAGE_KEYS.AUTH_REMEMBER_ME, rememberMe ? '1' : '0');
      } catch (e) {}
    },

    clearAuthSession() {
      try {
        localStorage.removeItem(STORAGE_KEYS.JWT_ACCESS_TOKEN);
        localStorage.removeItem(STORAGE_KEYS.JWT_REFRESH_TOKEN);
        localStorage.removeItem(STORAGE_KEYS.ACTIVE_STAFF_USER);
        sessionStorage.removeItem(STORAGE_KEYS.JWT_ACCESS_TOKEN);
        sessionStorage.removeItem(STORAGE_KEYS.JWT_REFRESH_TOKEN);
      } catch (e) {}
    },

    isAuthenticated() {
      const token = this.getAccessToken();
      if (token) return true;
      try {
        const rawUser = localStorage.getItem(STORAGE_KEYS.ACTIVE_STAFF_USER);
        return Boolean(rawUser);
      } catch (e) {
        return false;
      }
    },

    /**
     * POST /api/auth/token/refresh/
     * Refresh expired JWT access token using stored SimpleJWT refresh token
     */
    async refreshAccessToken() {
      const refresh = this.getRefreshToken();
      if (!refresh) {
        throw new Error('No refresh token available.');
      }
      const rememberMe = localStorage.getItem(STORAGE_KEYS.AUTH_REMEMBER_ME) !== '0';
      const data = await this.drfRequest(API_CONFIG.ENDPOINTS.TOKEN_REFRESH, {
        method: 'POST',
        body: JSON.stringify({ refresh }),
        skipAuthRefresh: true
      });
      if (data && data.access) {
        this.setAuthTokens({
          access: data.access,
          refresh: data.refresh || refresh,
          rememberMe
        });
        return data.access;
      }
      throw new Error('Token refresh failed.');
    },

    /**
     * POST /api/auth/logout/
     * Blacklist refresh token on DRF backend and clear client session state
     */
    async logoutUser() {
      const refresh = this.getRefreshToken();
      try {
        await this.drfRequest(API_CONFIG.ENDPOINTS.LOGOUT, {
          method: 'POST',
          body: JSON.stringify(refresh ? { refresh } : {}),
          skipAuthRefresh: true
        });
      } catch (e) {
        // Clear the local session even if the backend cannot be reached.
      }
      this.clearAuthSession();
      window.dispatchEvent(new CustomEvent('ledger:auth-logged-out'));
      return true;
    },

    /**
     * POST /api/auth/login/
     * Authenticate an Admin or Admin-Assigned Staff Member via DRF Backend or Workspace State
     */
    async authenticateUser(email, password, rememberMe = true) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPwd = String(password || '');

      const authResponse = await this.drfRequest(API_CONFIG.ENDPOINTS.LOGIN, {
          method: 'POST',
          body: JSON.stringify({
            email: cleanEmail,
            password: cleanPwd,
            remember_me: Boolean(rememberMe)
          }),
          skipAuthRefresh: true
        });

      // Django session auth response.
      if (authResponse && authResponse.authenticated && authResponse.user) {
        const profile = authResponse.user;
        const sessionUser = {
          id: profile.id,
          name: profile.name || cleanEmail,
          email: profile.email || cleanEmail,
          role: profile.role || 'Owner / Administrator',
          branch: 'Head Office',
          status: 'Active',
          orgId: profile.organization_id ? String(profile.organization_id) : null,
          staffId: profile.staff_id ? String(profile.staff_id) : null,
          backendUser: true,
          orgName: profile.organization_name || '',
          onboardingComplete: profile.onboarding_complete !== false,
          isSuperuser: profile.is_superuser === true,
          profilePhoto: profile.profile_photo || ''
        };
        if (sessionUser.orgId) {
          const state = loadTenantsState();
          if (!state[sessionUser.orgId]) {
            this.createOrganization({
              id: String(sessionUser.orgId),
              businessName: sessionUser.orgName || 'Merchant Organization',
              ownerName: sessionUser.name,
              email: sessionUser.email,
              phone: profile.organization_phone || '',
              currency: profile.organization_currency || 'NGN',
              businessType: profile.organization_business_type || '',
              skipBackendDispatch: true
            });
          }
          const signedInOrg = state[sessionUser.orgId];
          if (signedInOrg) {
            signedInOrg.currency = profile.organization_currency || signedInOrg.currency || 'NGN';
            signedInOrg.businessType = profile.organization_business_type || signedInOrg.businessType || '';
            signedInOrg.name = profile.organization_name || signedInOrg.name;
            saveTenantsState();
          }
          this.setActiveOrgId(String(sessionUser.orgId));
        }
        this.setActiveUser(sessionUser);
        return sessionUser;
      }

      // Keep compatibility with a token-authenticated deployment.
      if (authResponse && (authResponse.access || authResponse.token)) {
          this.setAuthTokens({
            access: authResponse.access || authResponse.token,
            refresh: authResponse.refresh || null,
            rememberMe
          });

          let userProfile = authResponse.user || null;
          if (!userProfile) {
            try {
              userProfile = await this.drfRequest(API_CONFIG.ENDPOINTS.CURRENT_USER, { method: 'GET' });
            } catch (e) {}
          }

          if (userProfile) {
            const normalizedUser = {
              id: userProfile.id || userProfile.staff_id || 'STF-AUTH',
              name: userProfile.name || userProfile.full_name || cleanEmail,
              email: userProfile.email || cleanEmail,
              role: userProfile.role || 'Owner / Administrator',
              branch: userProfile.branch || 'Head Office',
              status: userProfile.status || 'Active',
              orgId: userProfile.organization_id || userProfile.orgId || this.getActiveOrgId(),
              orgName: userProfile.organization_name || userProfile.orgName || ''
            };
            if (normalizedUser.orgId) this.setActiveOrgId(normalizedUser.orgId);
            this.setActiveUser(normalizedUser);
            return normalizedUser;
          }
      }

      throw new Error('The authentication service returned an invalid response. Please try again.');
    },

    /**
     * POST /api/auth/register/
     * Register new organization administrator credentials (Step 1 of 2)
     */
    async registerAccount(payload) {
      const cleanEmail = String(payload.email || '').trim().toLowerCase();
      const requestBody = {
        owner_name: String(payload.ownerName || '').trim(),
        organization_name: String(payload.orgName || payload.businessName || '').trim(),
        email: cleanEmail,
        phone: String(payload.phone || '').trim(),
        password: payload.password || '',
        terms_accepted: payload.termsAccepted === true
      };

      const drfRes = await this.drfRequest(API_CONFIG.ENDPOINTS.REGISTER, {
        method: 'POST',
        body: JSON.stringify(requestBody),
        skipAuthRefresh: true
      });
      if (drfRes && (drfRes.access || drfRes.token)) {
        this.setAuthTokens({
          access: drfRes.access || drfRes.token,
          refresh: drfRes.refresh || null,
          rememberMe: true
        });
      }

      const draft = {
        ownerName: requestBody.owner_name,
        businessName: requestBody.organization_name,
        email: requestBody.email,
        phone: requestBody.phone,
        organizationId: drfRes.organization && drfRes.organization.id,
        welcomeEmailStatus: drfRes.welcome_email_status || 'unknown'
      };
      try {
        sessionStorage.setItem(STORAGE_KEYS.ONBOARDING_DRAFT, JSON.stringify(draft));
        sessionStorage.setItem('ledgerflow_onboarding_draft', JSON.stringify(draft));
      } catch (e) {}

      return draft;
    },

    /**
     * POST /api/organizations/
     * Complete organization onboarding & workspace provisioning (Step 2 of 2)
     */
    async completeOnboarding(payload) {
      const drfPayload = {
        name: payload.businessName,
        business_type: payload.businessType,
        business_type_other: payload.businessTypeOther || '',
        address: payload.address,
        country: payload.country,
        currency: payload.currency || 'NGN',
        phone: payload.phone,
        email: String(payload.email || '').trim().toLowerCase(),
        owner_name: payload.ownerName,
        owner_role: payload.ownerRole || 'Managing Director',
        default_credit_terms: Number(payload.defaultCreditTerms) || 14
      };

      const backendOrg = await this.drfRequest(API_CONFIG.ENDPOINTS.ORGANIZATIONS, {
        method: 'POST',
        body: JSON.stringify(drfPayload)
      });

      const createdOrg = this.createOrganization({
        ...payload,
        id: backendOrg.id,
        skipBackendDispatch: true
      });

      try {
        sessionStorage.removeItem(STORAGE_KEYS.ONBOARDING_DRAFT);
        sessionStorage.removeItem('ledgerflow_onboarding_draft');
      } catch (e) {}

      return createdOrg;
    },

    /**
     * POST /api/auth/password-reset/
     * Request a 4-digit password recovery code from Django REST Framework backend
     */
    async requestPasswordReset(email) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      return this.drfRequest(API_CONFIG.ENDPOINTS.FORGOT_PASSWORD, {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail }),
        skipAuthRefresh: true,
        timeoutMs: 45000
      });
    },

    /**
     * POST /api/auth/password-reset/confirm/
     * Confirm password reset using uid, token, and new password
     */
    async confirmPasswordReset({ uid, token, email, newPassword, confirmPassword }) {
      const requestBody = {
        uid: uid || '',
        token: token || '',
        email: email ? String(email).trim().toLowerCase() : undefined,
        new_password: newPassword,
        re_new_password: confirmPassword || newPassword
      };
      return this.drfRequest(API_CONFIG.ENDPOINTS.RESET_PASSWORD, {
        method: 'POST',
        body: JSON.stringify(requestBody),
        skipAuthRefresh: true
      });
    },

    getActiveOrg() {
      const state = loadTenantsState();
      const orgId = this.getActiveOrgId();
      const org = state[orgId];
      ensureOrgSubscription(org);
      ensureOrgInventory(org);
      recomputeLedgerRunningBalances(org);
      return org;
    },

    /**
     * POST /api/organizations/
     * Create a new organization during registration / onboarding
     */
    createOrganization(payload) {
      const state = loadTenantsState();
      const id = payload.id || ('org_' + Date.now());
      const initials = Utils.getInitials(payload.businessName || 'Merchant');
      const currency = payload.currency || 'NGN';
      const today = Utils.getTodayISO();
      const trialEnd = Utils.addDaysISO(today, 30);

      // Remove default placeholder workspace once a real organization is created
      if (state.org_default && (!state.org_default.customers || state.org_default.customers.length === 0)) {
        delete state.org_default;
      }

      state[id] = {
        id,
        name: payload.businessName || 'Wholesale Organization',
        shortCode: initials,
        businessType: payload.businessType || 'Wholesale Distribution',
        businessTypeOther: payload.businessTypeOther || '',
        country: payload.country || 'Nigeria',
        currency,
        address: payload.address || '',
        phone: payload.phone || '',
        email: payload.email || '',
        taxId: payload.taxId || '',
        ownerName: payload.ownerName || 'Organization Administrator',
        ownerRole: payload.ownerRole || 'Managing Director',
        onboardingComplete: true,
        settings: {
          defaultCreditTerms: Number(payload.defaultCreditTerms) || 14,
          defaultCreditLimit: currency === 'USD' ? 25000 : 2500000,
          warningThresholdPercent: 80,
          blockOnExceedLimit: true,
          autoFlagOverdueDays: 1,
          gracePeriodDays: 3,
          invoicePrefix: `INV-${initials}`,
          receiptPrefix: `RCP-${initials}`,
          paymentMethods: ['Bank Transfer', 'POS', 'Cash', 'Other'],
          invoiceFooterNote: 'All credit sales are subject to agreed Net credit terms.',
          sessionTimeoutMinutes: 30,
          requireReversalReason: true,
          twoFactorAdmin: true,
          emailNotifications: true,
          smsPaymentAlerts: true,
          creditThresholdAlerts: true,
          dailySummaryDigest: true
        },
        catalog: [],
        inventory: (App.MockData && typeof App.MockData.getDefaultInventory === 'function')
          ? App.MockData.getDefaultInventory(id)
          : [],
        customers: [],
        invoices: [],
        payments: [],
        transactions: [],
        staff: [
          {
            id: 'STF-OWNER',
            name: payload.ownerName || 'Organization Administrator',
            email: payload.email || '',
            phone: payload.phone || '',
            role: 'Owner / Administrator',
            branch: 'Head Office',
            status: 'Active',
            lastActive: today,
            permissions: ['Full Ledger Access', 'Approve Credit Overrides', 'Post Reversals', 'Manage Staff & Settings']
          }
        ],
        notifications: [],
        chartSeries: {
          months: ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'],
          creditSalesMonthly: [0, 0, 0, 0, 0, 0],
          collectionsMonthly: [0, 0, 0, 0, 0, 0]
        },
        subscription: {
          organization_id: id,
          plan_id: 'trial',
          plan_name: 'Free Trial',
          status: 'trialing',
          price: 0,
          currency: 'NGN',
          billing_interval: '30_days',
          customer_limit: 25,
          starts_at: today,
          expires_at: trialEnd,
          renewal_date: trialEnd,
          next_billing_date: trialEnd,
          trial_used: false,
          trial_starts_at: today,
          trial_expires_at: trialEnd,
          remaining_trial_days: 30,
          payment_status: 'no_payment_required',
          payment_method: 'Not Configured',
          auto_renew: false
        },
        billingHistory: []
      };

      saveTenantsState();
      this.setActiveOrgId(id);
      this.setActiveUser({
        id: 'STF-OWNER',
        name: state[id].ownerName,
        email: state[id].email,
        role: 'Owner / Administrator',
        branch: 'Head Office',
        orgId: id,
        orgName: state[id].name
      });

      // Dispatch to DRF Backend asynchronously unless already dispatched by completeOnboarding()
      if (!payload.skipBackendDispatch) {
        this.drfRequest(API_CONFIG.ENDPOINTS.ORGANIZATIONS, {
          method: 'POST',
          body: JSON.stringify(payload)
        }).catch(() => {});
      }

      return state[id];
    },

    /**
     * GET /api/dashboard/ — Computed KPIs & Summary Metrics for Active Tenant
     */
    getDashboardSummary(dateFilter = '30d', startDate = '', endDate = '', month = '', dailyMonth = '') {
      const params = new URLSearchParams({ range: dateFilter });
      if (month) params.set('month', month);
      if (dailyMonth) params.set('daily_month', dailyMonth);
      if (dateFilter === 'custom') {
        params.set('start', startDate);
        params.set('end', endDate);
      }
      return this.drfRequest(`${API_CONFIG.ENDPOINTS.DASHBOARD}?${params.toString()}`);
    },

    getMonthlyExpenses(month = '') {
      const query = month ? `?month=${encodeURIComponent(month)}` : '';
      return this.drfRequest(`${API_CONFIG.ENDPOINTS.EXPENSES}${query}`);
    },

    async createExpense(payload) {
      try {
        return await this.drfRequest(API_CONFIG.ENDPOINTS.EXPENSES, { method: 'POST', body: JSON.stringify(payload) });
      } catch (error) {
        const session = this.getSession ? this.getSession() : null;
        if (!session || !['Owner / Administrator', 'Platform Owner'].includes(session.role) || !/backdate/i.test(String(error.message || ''))) throw error;
        const auditReason = window.prompt('Enter a reason of at least 6 characters to backdate this Pro expense:');
        if (!auditReason) throw error;
        return this.drfRequest(API_CONFIG.ENDPOINTS.EXPENSES, { method: 'POST', body: JSON.stringify({ ...payload, auditReason: auditReason.trim() }) });
      }
    },

    async voidExpense(expenseId) {
      const subscription = this.getCurrentSubscription ? this.getCurrentSubscription() : {};
      const reason = subscription.plan_id === 'pro' && subscription.status === 'active'
        ? window.prompt('Enter a reason of at least 6 characters for the expense void audit record:')
        : '';
      if (subscription.plan_id === 'pro' && subscription.status === 'active' && !reason) throw new Error('Expense void cancelled.');
      return this.drfRequest(API_CONFIG.ENDPOINTS.EXPENSE_VOID(expenseId), {
        method: 'POST', body: JSON.stringify({ confirm: true, reason: reason ? reason.trim() : '' })
      });
    },

    /**
     * GET /api/customers/ & GET /api/customers/{id}/
     */
    async loadBusinessDataFromBackend() {
      const org = this.getActiveOrg();
      let customersData, invoicesData, paymentsData, transactionsData;
      try {
        [customersData, invoicesData, paymentsData, transactionsData] = await Promise.all([
          this.drfRequest(API_CONFIG.ENDPOINTS.CUSTOMERS),
          this.drfRequest(API_CONFIG.ENDPOINTS.INVOICES),
          this.drfRequest(API_CONFIG.ENDPOINTS.PAYMENTS),
          this.drfRequest(API_CONFIG.ENDPOINTS.TRANSACTIONS)
        ]);
      } catch (error) {
        org.customers = [];
        org.invoices = [];
        org.payments = [];
        org.transactions = [];
        saveTenantsState();
        throw error;
      }
      const rows = value => Array.isArray(value) ? value : (value && Array.isArray(value.results) ? value.results : []);
      org.customers = rows(customersData);
      org.invoices = rows(invoicesData);
      org.payments = rows(paymentsData);
      org.transactions = rows(transactionsData);
      org.transactions.forEach(txn => { txn.date = txn.date || ''; txn.runningBalance = Number(txn.runningBalance) || 0; });
      recomputeLedgerRunningBalances(org);
      saveTenantsState();
      return org;
    },

    getCustomers() {
      const org = this.getActiveOrg();
      return org.customers.map(c => {
        const availableCredit = Math.max(0, Utils.safeSubtract(c.creditLimit, c.outstandingBalance));
        const utilization = Utils.calcPercentage(c.outstandingBalance, c.creditLimit);
        return {
          ...c,
          availableCredit,
          utilization
        };
      });
    },

    getCustomerById(customerId) {
      const list = this.getCustomers();
      if (!customerId && list.length > 0) return list[0];
      return list.find(c => c.id === customerId) || list[0] || null;
    },

    /**
     * POST /api/customers/ & PUT /api/customers/{id}/
     */
    async saveCustomer(customerData) {
      const endpoint = customerData.id
        ? API_CONFIG.ENDPOINTS.CUSTOMER_DETAIL(customerData.id)
        : API_CONFIG.ENDPOINTS.CUSTOMERS;
      const response = await this.drfRequest(endpoint, {
        method: customerData.id ? 'PATCH' : 'POST',
        body: JSON.stringify(customerData)
      });
      const org = this.getActiveOrg();
      const customer = response;
      const index = org.customers.findIndex(item => String(item.id) === String(customer.id));
      if (index >= 0) org.customers[index] = customer;
      else org.customers.unshift(customer);
      saveTenantsState();
      window.dispatchEvent(new CustomEvent('ledger:tenant-changed', { detail: { orgId: org.id } }));
      return customer;
      {
      const org = this.getActiveOrg();
      const limit = Utils.fromCents(Utils.toCents(customerData.creditLimit || org.settings.defaultCreditLimit));

      if (customerData.id) {
        const idx = org.customers.findIndex(c => c.id === customerData.id);
        if (idx !== -1) {
          const existing = org.customers[idx];
          const updated = {
            ...existing,
            fullName: customerData.fullName.trim(),
            businessName: customerData.businessName.trim(),
            phone: customerData.phone.trim(),
            email: (customerData.email || '').trim(),
            address: (customerData.address || '').trim(),
            creditLimit: limit,
            creditTerms: Number(customerData.creditTerms) || existing.creditTerms || 14,
            notes: (customerData.notes || '').trim()
          };
          if (customerData.status) {
            updated.status = customerData.status;
          } else {
            updated.status = recomputeCustomerStatus(updated, org.settings);
          }
          org.customers[idx] = updated;
          saveTenantsState();
          this.drfRequest(API_CONFIG.ENDPOINTS.CUSTOMER_DETAIL(updated.id), {
            method: 'PUT',
            body: JSON.stringify(updated)
          }).catch(() => {});
          return updated;
        }
      }

      // Enforce Subscription Customer Limit & Active Subscription State on New Customer Creation
      const limitCheck = this.canAddCustomer();
      if (!limitCheck.allowed) {
        addSubscriptionNotification(
          org,
          'danger',
          `Customer Limit Reached (${limitCheck.used} / ${limitCheck.limit})`,
          limitCheck.reason
        );
        saveTenantsState();
        throw new Error(limitCheck.reason);
      }

      const newCustomer = {
        id: 'CUS-' + Math.floor(100 + Math.random() * 899),
        fullName: customerData.fullName.trim(),
        businessName: customerData.businessName.trim(),
        phone: customerData.phone.trim(),
        email: (customerData.email || '').trim(),
        address: (customerData.address || '').trim(),
        creditLimit: limit,
        creditTerms: Number(customerData.creditTerms) || org.settings.defaultCreditTerms || 14,
        totalPurchases: 0,
        totalPayments: 0,
        outstandingBalance: 0,
        overdueAmount: 0,
        status: 'Active',
        lastTransactionDate: Utils.getTodayISO(),
        notes: (customerData.notes || '').trim()
      };

      org.customers.unshift(newCustomer);
      saveTenantsState();
      this.drfRequest(API_CONFIG.ENDPOINTS.CUSTOMERS, {
        method: 'POST',
        body: JSON.stringify(newCustomer)
      }).catch(() => {});
      return newCustomer;
      }
    },

    async toggleCustomerSuspension(customerId) {
      const org = this.getActiveOrg();
      const customer = org.customers.find(item => String(item.id) === String(customerId));
      if (!customer) throw new Error('Customer not found.');
      const response = await this.drfRequest(API_CONFIG.ENDPOINTS.CUSTOMER_DETAIL(customerId), {
        method: 'PATCH', body: JSON.stringify({ is_suspended: customer.status !== 'Suspended' })
      });
      Object.assign(customer, response);
      saveTenantsState();
      return customer;
      {
      const org = this.getActiveOrg();
      const cust = org.customers.find(c => c.id === customerId);
      if (!cust) return null;
      if (cust.status === 'Suspended') {
        cust.status = 'Active';
        cust.status = recomputeCustomerStatus(cust, org.settings);
      } else {
        cust.status = 'Suspended';
      }
      saveTenantsState();
      return cust;
      }
    },

    /**
     * POST /api/credit-sales/ — Records Credit Sale, Generates Invoice & Immutable Ledger Debit Entry
     */
    async recordCreditSale(salePayload) {
      let response;
      let requestPayload = { ...salePayload };
      const session = this.getSession ? this.getSession() : null;
      const ownerSession = session && ['Owner / Administrator', 'Platform Owner'].includes(session.role);
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          response = await this.drfRequest(API_CONFIG.ENDPOINTS.CREDIT_SALES, {
            method: 'POST', body: JSON.stringify(requestPayload)
          });
          break;
        } catch (error) {
          if (!ownerSession) throw error;
          const message = String(error && error.message || '');
          if (/backdate/i.test(message) && !requestPayload.auditReason) {
            const reason = window.prompt('Pro backdate lock: enter the reason for this past-dated sale (at least 6 characters):');
            if (!reason) throw error;
            requestPayload.auditReason = reason.trim();
          } else if (/owner.*PIN|override using/i.test(message) && !requestPayload.ownerOverridePin) {
            const pin = window.prompt('This sale is blocked by the Pro credit policy. Enter the business owner override PIN to continue:');
            if (!pin) throw error;
            requestPayload.ownerOverridePin = pin;
          } else {
            throw error;
          }
        }
      }
      const org = await this.loadBusinessDataFromBackend();
      const inventory = await this.loadInventoryFromBackend();
      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', {
        detail: { orgId: org.id, source: 'credit-sale', inventory }
      }));
      const invoice = response.invoice;
      const transaction = org.transactions.find(item => String(item.reference) === String(invoice.id)) || response.transaction;
      const customer = org.customers.find(item => String(item.id) === String(invoice.customerId)) || response.customer;
      return { invoice, transaction, customer };
      {
      const org = this.getActiveOrg();
      const customer = org.customers.find(c => c.id === salePayload.customerId);
      if (!customer) {
        throw new Error('Selected customer record could not be found.');
      }
      if (customer.status === 'Suspended') {
        throw new Error('Cannot record credit sale: Customer credit facility is currently SUSPENDED.');
      }

      const items = (salePayload.items || []).filter(i => i.description && Number(i.qty) > 0);
      if (items.length === 0) {
        throw new Error('Please add at least one valid product or transaction line item.');
      }

      const totalAmount = items.reduce((sum, item) => {
        const lineSub = Utils.safeMultiply(item.qty, item.unitPrice);
        return Utils.safeAdd(sum, lineSub);
      }, 0);

      if (totalAmount <= 0) {
        throw new Error('Credit sale total amount must be greater than zero.');
      }

      const projectedDebt = Utils.safeAdd(customer.outstandingBalance, totalAmount);
      if (org.settings.blockOnExceedLimit && projectedDebt > customer.creditLimit) {
        throw new Error(
          `Credit Limit Blocked: Projected balance (${Utils.formatCurrency(projectedDebt, org.currency)}) exceeds customer credit limit (${Utils.formatCurrency(customer.creditLimit, org.currency)}).`
        );
      }

      const saleRef = salePayload.saleRef || Utils.generateRef('CS');
      const invoiceId = salePayload.invoiceId || Utils.generateRef(org.settings.invoicePrefix || 'INV');
      const saleDate = salePayload.saleDate || Utils.getTodayISO();
      const dueDate = salePayload.dueDate || Utils.addDaysISO(saleDate, customer.creditTerms || 14);
      const summaryDesc = items.map(i => `${i.qty}x ${i.description}`).join(', ');

      // 1. Create Invoice Record
      const newInvoice = {
        id: invoiceId,
        saleRef,
        customerId: customer.id,
        customerName: customer.businessName,
        issueDate: saleDate,
        dueDate,
        items: items.map(i => ({
          description: i.description,
          qty: Number(i.qty),
          unitPrice: Utils.fromCents(Utils.toCents(i.unitPrice))
        })),
        totalAmount,
        amountPaid: 0,
        remainingBalance: totalAmount,
        status: 'Unpaid',
        notes: salePayload.notes || `Credit sale under Net ${customer.creditTerms} days terms.`
      };
      org.invoices.unshift(newInvoice);

      // 2. Update Customer Balances
      customer.totalPurchases = Utils.safeAdd(customer.totalPurchases, totalAmount);
      customer.outstandingBalance = projectedDebt;
      customer.lastTransactionDate = saleDate;
      customer.status = recomputeCustomerStatus(customer, org.settings);

      // 3. Append Immutable Ledger Entry
      const newTxn = {
        id: Utils.generateRef('TXN'),
        date: saleDate,
        customerId: customer.id,
        customerName: customer.businessName,
        description: `Credit Sale — ${summaryDesc} (${invoiceId})`,
        type: 'Credit Sale',
        debit: totalAmount,
        credit: 0,
        runningBalance: 0,
        reference: invoiceId,
        recordedBy: org.ownerName,
        status: 'Posted'
      };
      org.transactions.push(newTxn);
      recomputeLedgerRunningBalances(org);

      // 4. Add Notification if approaching limit
      const newUtil = Utils.calcPercentage(customer.outstandingBalance, customer.creditLimit);
      if (newUtil >= (org.settings.warningThresholdPercent || 80)) {
        org.notifications.unshift({
          id: Utils.generateRef('NTF'),
          type: 'warning',
          category: 'Credit Alerts',
          title: `Credit Utilization at ${newUtil}%: ${customer.businessName}`,
          message: `New credit sale ${invoiceId} (${Utils.formatCurrency(totalAmount, org.currency)}) brought balance to ${Utils.formatCurrency(customer.outstandingBalance, org.currency)}.`,
          timestamp: `${saleDate} 10:30`,
          read: false,
          customerId: customer.id
        });
      }

      saveTenantsState();
      this.drfRequest(API_CONFIG.ENDPOINTS.CREDIT_SALES, {
        method: 'POST',
        body: JSON.stringify({ invoice: newInvoice, transaction: newTxn })
      }).catch(() => {});
      return { invoice: newInvoice, transaction: newTxn, customer };
      }
    },

    /**
     * POST /api/payments/ — Records Full or Partial Payment, Updates Balances & Generates Receipt
     */
    async recordPayment(paymentPayload) {
      let response;
      try {
        response = await this.drfRequest(API_CONFIG.ENDPOINTS.PAYMENTS, { method: 'POST', body: JSON.stringify(paymentPayload) });
      } catch (error) {
        const session = this.getSession ? this.getSession() : null;
        if (!session || !['Owner / Administrator', 'Platform Owner'].includes(session.role) || !/backdate/i.test(String(error.message || ''))) throw error;
        const auditReason = window.prompt('Enter a reason of at least 6 characters to backdate this Pro payment:');
        if (!auditReason) throw error;
        response = await this.drfRequest(API_CONFIG.ENDPOINTS.PAYMENTS, { method: 'POST', body: JSON.stringify({ ...paymentPayload, auditReason: auditReason.trim() }) });
      }
      const org = await this.loadBusinessDataFromBackend();
      const payment = response.payment;
      const transaction = org.transactions.find(item => String(item.reference) === String(payment.receiptNo)) || response.transaction;
      const customer = org.customers.find(item => String(item.id) === String(payment.customerId)) || response.customer;
      return { payment, transaction, customer };
      {
      const org = this.getActiveOrg();
      const customer = org.customers.find(c => c.id === paymentPayload.customerId);
      if (!customer) {
        throw new Error('Please select a valid customer.');
      }

      const amount = Utils.fromCents(Utils.toCents(paymentPayload.amount));
      if (amount <= 0) {
        throw new Error('Payment amount must be greater than zero.');
      }

      const previousBalance = customer.outstandingBalance;
      if (amount > previousBalance && previousBalance > 0) {
        throw new Error(
          `Payment amount (${Utils.formatCurrency(amount, org.currency)}) exceeds customer total outstanding balance (${Utils.formatCurrency(previousBalance, org.currency)}).`
        );
      }

      let linkedInvoice = null;
      if (paymentPayload.invoiceId) {
        linkedInvoice = org.invoices.find(inv => inv.id === paymentPayload.invoiceId);
        if (linkedInvoice && amount > linkedInvoice.remainingBalance) {
          throw new Error(
            `Payment amount (${Utils.formatCurrency(amount, org.currency)}) exceeds selected invoice remaining balance (${Utils.formatCurrency(linkedInvoice.remainingBalance, org.currency)}).`
          );
        }
      }

      const remainingBalance = Math.max(0, Utils.safeSubtract(previousBalance, amount));
      const paymentDate = paymentPayload.date || Utils.getTodayISO();
      const receiptNo = Utils.generateRef(org.settings.receiptPrefix || 'RCP');
      const payId = Utils.generateRef('PAY');

      // 1. Update Linked Invoice or Oldest Unpaid Invoices
      if (linkedInvoice) {
        linkedInvoice.amountPaid = Utils.safeAdd(linkedInvoice.amountPaid, amount);
        linkedInvoice.remainingBalance = Math.max(0, Utils.safeSubtract(linkedInvoice.totalAmount, linkedInvoice.amountPaid));
        linkedInvoice.status = linkedInvoice.remainingBalance === 0 ? 'Paid' : 'Partially Paid';
      } else {
        // Allocate across oldest unpaid invoices for this customer
        let unallocated = amount;
        const custInvoices = org.invoices
          .filter(inv => inv.customerId === customer.id && inv.remainingBalance > 0)
          .sort((a, b) => new Date(a.issueDate) - new Date(b.issueDate));

        custInvoices.forEach(inv => {
          if (unallocated <= 0) return;
          const applyAmt = Math.min(unallocated, inv.remainingBalance);
          inv.amountPaid = Utils.safeAdd(inv.amountPaid, applyAmt);
          inv.remainingBalance = Utils.safeSubtract(inv.remainingBalance, applyAmt);
          inv.status = inv.remainingBalance === 0 ? 'Paid' : 'Partially Paid';
          unallocated = Utils.safeSubtract(unallocated, applyAmt);
        });
      }

      // 2. Update Customer Balance & Overdue Amount
      customer.totalPayments = Utils.safeAdd(customer.totalPayments, amount);
      customer.outstandingBalance = remainingBalance;
      customer.overdueAmount = Math.max(0, Utils.safeSubtract(customer.overdueAmount, amount));
      customer.lastTransactionDate = paymentDate;
      customer.status = recomputeCustomerStatus(customer, org.settings);

      // 3. Create Payment Receipt Record
      const newPayment = {
        id: payId,
        receiptNo,
        customerId: customer.id,
        customerName: customer.businessName,
        invoiceId: linkedInvoice ? linkedInvoice.id : 'GENERAL-BALANCE',
        date: paymentDate,
        previousBalance,
        amount,
        remainingBalance,
        method: paymentPayload.method || 'Bank Transfer',
        reference: paymentPayload.reference || Utils.generateRef('REF'),
        recordedBy: org.ownerName,
        notes: paymentPayload.notes || 'Payment received and posted to ledger.'
      };
      org.payments.unshift(newPayment);

      // 4. Append Immutable Credit Entry to Ledger
      const newTxn = {
        id: Utils.generateRef('TXN'),
        date: paymentDate,
        customerId: customer.id,
        customerName: customer.businessName,
        description: `Payment Received (${newPayment.method}) — ${linkedInvoice ? `Inv ${linkedInvoice.id}` : 'Account Balance'} (${receiptNo})`,
        type: 'Payment',
        debit: 0,
        credit: amount,
        runningBalance: 0,
        reference: receiptNo,
        recordedBy: org.ownerName,
        status: 'Posted'
      };
      org.transactions.push(newTxn);
      recomputeLedgerRunningBalances(org);

      // 5. Add Notification
      org.notifications.unshift({
        id: Utils.generateRef('NTF'),
        type: 'success',
        category: 'Payments',
        title: `Payment Received: ${Utils.formatCurrency(amount, org.currency)} from ${customer.businessName}`,
        message: `Receipt ${receiptNo} issued. Remaining customer balance: ${Utils.formatCurrency(remainingBalance, org.currency)}.`,
        timestamp: `${paymentDate} 11:00`,
        read: false,
        customerId: customer.id
      });

      saveTenantsState();
      this.drfRequest(API_CONFIG.ENDPOINTS.PAYMENTS, {
        method: 'POST',
        body: JSON.stringify({ payment: newPayment, transaction: newTxn })
      }).catch(() => {});
      return { payment: newPayment, transaction: newTxn, customer };
      }
    },

    /**
     * POST /api/transactions/adjustments/ — Immutable Ledger Reversal / Adjustment Workflow
     */
    async recordLedgerAdjustment(adjPayload) {
      const adjustment = await this.drfRequest(API_CONFIG.ENDPOINTS.TRANSACTION_ADJUSTMENT, {
        method: 'POST', body: JSON.stringify(adjPayload)
      });
      const org = await this.loadBusinessDataFromBackend();
      return org.transactions.find(item => String(item.reference) === String(adjustment.reference)) || adjustment;
      {
      const org = this.getActiveOrg();
      const origTxn = org.transactions.find(t => t.id === adjPayload.originalTxnId || t.reference === adjPayload.originalTxnId);
      if (!origTxn) {
        throw new Error('Original posted transaction reference not found.');
      }
      if (!adjPayload.reason || adjPayload.reason.trim().length < 5) {
        throw new Error('A detailed audit reason is required to post a ledger adjustment or reversal.');
      }

      const amount = Utils.fromCents(Utils.toCents(adjPayload.amount));
      if (amount <= 0) {
        throw new Error('Adjustment amount must be greater than zero.');
      }

      const customer = org.customers.find(c => c.id === origTxn.customerId);
      const isCreditAdjustment = adjPayload.direction === 'CREDIT_REDUCE_DEBT';
      const adjRef = Utils.generateRef('ADJ');
      const today = Utils.getTodayISO();

      if (customer) {
        if (isCreditAdjustment) {
          customer.outstandingBalance = Math.max(0, Utils.safeSubtract(customer.outstandingBalance, amount));
        } else {
          customer.outstandingBalance = Utils.safeAdd(customer.outstandingBalance, amount);
        }
        customer.status = recomputeCustomerStatus(customer, org.settings);
      }

      const adjustmentTxn = {
        id: Utils.generateRef('TXN'),
        date: today,
        customerId: origTxn.customerId,
        customerName: origTxn.customerName,
        description: `Ledger Adjustment [Ref: ${origTxn.id}] — ${adjPayload.reason.trim()}`,
        type: 'Adjustment',
        debit: isCreditAdjustment ? 0 : amount,
        credit: isCreditAdjustment ? amount : 0,
        runningBalance: 0,
        reference: adjRef,
        originalTxnRef: origTxn.id,
        recordedBy: org.ownerName,
        status: 'Posted'
      };

      org.transactions.push(adjustmentTxn);
      recomputeLedgerRunningBalances(org);
      saveTenantsState();
      this.drfRequest(API_CONFIG.ENDPOINTS.TRANSACTION_ADJUSTMENT, {
        method: 'POST',
        body: JSON.stringify(adjustmentTxn)
      }).catch(() => {});
      return adjustmentTxn;
      }
    },

    /**
     * Staff Management Methods
     */
    async loadStaffFromBackend() {
      const org = this.getActiveOrg();
      org.staff = [];
      const data = await this.drfRequest(API_CONFIG.ENDPOINTS.STAFF);
      org.staff = Array.isArray(data) ? data : (data && Array.isArray(data.results) ? data.results : []);
      saveTenantsState();
      return org.staff;
    },

    async loadNotificationsFromBackend() {
      const org = this.getActiveOrg();
      const data = await this.drfRequest(API_CONFIG.ENDPOINTS.NOTIFICATIONS);
      org.notifications = Array.isArray(data) ? data : (data && Array.isArray(data.results) ? data.results : []);
      saveTenantsState();
      return org.notifications;
    },

    async loadOrganizationSettings() {
      const org = this.getActiveOrg();
      const data = await this.drfRequest(API_CONFIG.ENDPOINTS.SETTINGS);
      org.name = data.businessName || org.name;
      org.businessType = data.businessType || org.businessType;
      org.address = data.address || '';
      org.phone = data.phone || '';
      org.email = data.email || '';
      org.currency = data.currency || org.currency;
      org.taxId = data.taxId || '';
      org.logoData = data.logoData || '';
      org.creditOverridePinConfigured = Boolean(data.creditOverridePinConfigured);
      org.settings = { ...org.settings, ...(data.settings || {}), defaultCreditTerms: data.defaultCreditTerms || 14 };
      org.shortCode = Utils.getInitials(org.name);
      saveTenantsState();
      return org;
    },

    async saveStaffMember(staffPayload) {
      const payload = { ...staffPayload };
      const temporaryPassword = payload.tempPassword;
      delete payload.tempPassword;
      if (temporaryPassword) payload.password = temporaryPassword;
      const saved = await this.drfRequest(API_CONFIG.ENDPOINTS.STAFF, {
        method: 'POST', body: JSON.stringify(payload)
      });
      await this.loadStaffFromBackend();
      return saved;
    },

    async toggleStaffStatus(staffId, active) {
      const result = await this.drfRequest(API_CONFIG.ENDPOINTS.STAFF, {
        method: 'PATCH', body: JSON.stringify({ id: staffId, is_active: Boolean(active) })
      });
      await this.loadStaffFromBackend();
      return result;
    },

    async resetStaffPassword(staffId) {
      return this.drfRequest(API_CONFIG.ENDPOINTS.STAFF, {
        method: 'PATCH', body: JSON.stringify({ id: staffId, action: 'reset_password' })
      });
    },

    async sendCustomerReminder(customerId) {
      return this.drfRequest(API_CONFIG.ENDPOINTS.CUSTOMER_REMINDER(customerId), { method: 'POST' });
    },

    /**
     * Notification Methods
     */
    async markNotificationRead(notifId, readState = true) {
      const result = await this.drfRequest(API_CONFIG.ENDPOINTS.NOTIFICATIONS, {
        method: 'PATCH', body: JSON.stringify({ id: notifId, read: Boolean(readState) })
      });
      await this.loadNotificationsFromBackend();
      return result;
    },

    async markAllNotificationsRead() {
      await this.drfRequest(API_CONFIG.ENDPOINTS.NOTIFICATIONS, { method: 'POST', body: JSON.stringify({ all: true }) });
      return this.loadNotificationsFromBackend();
    },

    /**
     * Settings Update Method
     */
    async updateOrganizationSettings(sectionData) {
      const org = this.getActiveOrg();
      const saved = await this.drfRequest(API_CONFIG.ENDPOINTS.SETTINGS, {
        method: 'PATCH', body: JSON.stringify(sectionData)
      });
      org.name = saved.businessName || org.name;
      org.businessType = saved.businessType || org.businessType;
      org.address = saved.address || '';
      org.phone = saved.phone || '';
      org.email = saved.email || '';
      org.currency = saved.currency || org.currency;
      org.taxId = saved.taxId || '';
      org.logoData = saved.logoData || '';
      org.creditOverridePinConfigured = Boolean(saved.creditOverridePinConfigured);
      org.settings = { ...org.settings, ...(saved.settings || {}), defaultCreditTerms: saved.defaultCreditTerms || 14 };
      org.shortCode = Utils.getInitials(org.name);

      // Re-evaluate customer statuses in case credit warning threshold changed
      org.customers.forEach(c => {
        c.status = recomputeCustomerStatus(c, org.settings);
      });

      saveTenantsState();
      window.dispatchEvent(new CustomEvent('ledger:tenant-changed', { detail: { orgId: org.id } }));
      return org;
    },

    /* ========================================================================
       4. Centralized Subscription, Free Trial, Usage & Payment Gateway Service
       ======================================================================== */

    /**
     * Role-based authorization check: Only Owners/Administrators can manage subscriptions
     */
    canManageSubscription() {
      const user = this.getActiveUser();
      return !user || user.role === 'Owner / Administrator';
    },

    assertCanManageSubscription() {
      if (!this.canManageSubscription()) {
        const user = this.getActiveUser();
        throw new Error(`Permission Denied: Your role (${user.role}) is not authorized to modify organization subscriptions or billing. Please contact an Organization Owner / Administrator.`);
      }
    },

    /**
     * GET /api/subscriptions/plans/
     */
    getSubscriptionPlans() {
      if (Array.isArray(subscriptionPlansCache) && subscriptionPlansCache.length) {
        return subscriptionPlansCache;
      }
      if (App.MockData && App.MockData.getSubscriptionPlans) {
        return App.MockData.getSubscriptionPlans();
      }
      return [];
    },

    async loadSubscriptionPlans() {
      const plans = await this.drfRequest(API_CONFIG.ENDPOINTS.SUBSCRIPTION_PLANS);
      if (!Array.isArray(plans) || !plans.length) {
        throw new Error('Subscription plans could not be loaded from the server.');
      }
      subscriptionPlansCache = plans;
      return plans;
    },

    /**
     * GET /api/subscriptions/usage/
     */
    getSubscriptionUsage() {
      const org = this.getActiveOrg();
      ensureOrgSubscription(org);
      const sub = org.subscription;
      const actualCustomers = (org.customers || []).length;
      const used = actualCustomers;
      const unlimited = sub.unlimited === true || sub.customer_limit === null || (sub.plan_id === 'pro' && sub.customer_limit === undefined);
      const defaultLimit = sub.plan_id === 'trial' ? 25 : sub.plan_id === 'basic' ? 100 : null;
      const limit = unlimited ? null : Number(sub.customer_limit ?? defaultLimit);
      const percent = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
      const remaining = limit === null ? null : Math.max(0, limit - used);

      let warningLevel = 'normal';
      let warningMessage = '';
      if (sub.status === 'expired' || sub.status === 'cancelled') {
        warningLevel = 'expired';
        warningMessage = sub.plan_id === 'trial'
          ? 'Your 30-day Free Trial has expired. Choose a paid plan to resume customer and credit activity.'
          : `Your ${sub.plan_name} subscription has ${sub.status}. Please renew or subscribe to create new records.`;
      } else if (limit !== null && used >= limit) {
        warningLevel = 'limit_100';
        warningMessage = sub.plan_id === 'basic'
          ? `You have reached your Basic plan limit of ${limit} customers. Upgrade to Pro for unlimited customer capacity.`
          : `You have reached your ${sub.plan_name} plan limit of ${limit} customers (${used} / ${limit}). Remove an inactive customer or contact enterprise support.`;
      } else if (limit !== null && percent >= 90) {
        warningLevel = 'warning_90';
        warningMessage = `Critical Usage Alert (90%+): You are using ${used} of ${limit} customer slots on your ${sub.plan_name} plan (${remaining} remaining).`;
      } else if (limit !== null && percent >= 80) {
        warningLevel = 'warning_80';
        warningMessage = `Approaching Customer Limit (80%+): You have used ${used} of ${limit} customer slots on your ${sub.plan_name} plan.`;
      }

      return {
        organization_id: org.id,
        plan_id: sub.plan_id,
        plan_name: sub.plan_name,
        status: sub.status,
        used,
        actualCustomers,
        limit,
        unlimited: limit === null,
        percent,
        remaining,
        warningLevel,
        warningMessage
      };
    },

    /**
     * Enforce Customer Creation Limit across Customer Modal, Forms & Shortcuts
     */
    canAddCustomer() {
      const usage = this.getSubscriptionUsage();
      if (usage.status === 'expired' || usage.status === 'cancelled') {
        return {
          allowed: false,
          used: usage.used,
          limit: usage.limit,
          planName: usage.plan_name,
          status: usage.status,
          reason: usage.warningMessage
        };
      }
      if (!usage.unlimited && usage.used >= usage.limit) {
        return {
          allowed: false,
          used: usage.used,
          limit: usage.limit,
          planName: usage.plan_name,
          status: usage.status,
          reason: usage.warningMessage
        };
      }
      return {
        allowed: true,
        used: usage.used,
        limit: usage.limit,
        planName: usage.plan_name,
        status: usage.status,
        reason: ''
      };
    },

    /**
     * GET /api/subscriptions/current/
     */
    getCurrentSubscription() {
      const org = this.getActiveOrg();
      ensureOrgSubscription(org);
      const sub = org.subscription;
      const usage = this.getSubscriptionUsage();
      const plans = this.getSubscriptionPlans();
      const activePlanObj = plans.find(p => p.id === sub.plan_id) || plans[0];

      return {
        ...sub,
        organization_name: org.name,
        usage,
        plan_details: activePlanObj,
        can_manage: this.canManageSubscription(),
        is_pro_features_enabled: sub.plan_id === 'pro' && sub.status === 'active'
      };
    },

    /**
     * POST /api/subscriptions/trial/activate/
     * Activates the 30-day Free Trial (Available once per organization, no payment required)
     */
    async activateFreeTrial() {
      this.assertCanManageSubscription();
      const org = this.getActiveOrg();
      const sub = await this.drfRequest(API_CONFIG.ENDPOINTS.SUBSCRIPTION_TRIAL_ACTIVATE, {
        method: 'POST', body: JSON.stringify({ organization_id: org.id })
      });
      org.subscription = { ...org.subscription, ...sub };
      await this.syncFromBackend();
      window.dispatchEvent(new CustomEvent('ledger:subscription-changed', { detail: { orgId: org.id } }));
      return this.getCurrentSubscription();
    },

    /**
     * POST /api/payments/initialize/ & POST /api/subscriptions/checkout/
     * Step 1-5 of Payment Gateway Flow: Prepares checkout session with Django backend.
     * NEVER exposes gateway secret keys in frontend JavaScript.
     */
    async initializeGatewayPayment(checkoutPayload) {
      this.assertCanManageSubscription();
      const planId = checkoutPayload.planId || 'pro';
      const plans = this.getSubscriptionPlans();
      const targetPlan = plans.find(p => p.id === planId);
      if (!targetPlan || planId === 'trial') {
        throw new Error('Invalid paid subscription plan selected for payment initialization.');
      }
      return this.drfRequest(API_CONFIG.ENDPOINTS.PAYMENT_GATEWAY_INITIALIZE, {
        method: 'POST', body: JSON.stringify({ plan_id: planId, action_type: checkoutPayload.actionType || 'subscribe', payment_method: checkoutPayload.paymentMethod || '' })
      });
    },

    /**
     * GET /api/payments/verify/{reference}/
     * Step 8-9 of Payment Gateway Flow: Asks Django backend to verify payment status
     * before activating or updating subscription.
     */
    async verifyGatewayPayment(reference) {
      this.assertCanManageSubscription();
      const org = this.getActiveOrg();
      const result = await this.drfRequest(API_CONFIG.ENDPOINTS.PAYMENT_GATEWAY_VERIFY(reference), { method: 'GET' });
      if (result.subscription) org.subscription = { ...org.subscription, ...result.subscription };
      if (result.record) {
        const rows = org.billingHistory || [];
        const index = rows.findIndex(row => row.reference === result.record.reference);
        if (index < 0) rows.unshift(result.record); else rows[index] = result.record;
        org.billingHistory = rows;
      }
      await this.syncFromBackend();
      window.dispatchEvent(new CustomEvent('ledger:subscription-changed', { detail: { orgId: org.id } }));
      return result;
    },

    async updatePendingBillingMethod(reference, paymentMethod) {
      return this.drfRequest(API_CONFIG.ENDPOINTS.SUBSCRIPTION_CHECKOUT, {
        method: 'PATCH', body: JSON.stringify({ reference, payment_method: paymentMethod })
      });
    },

    /**
     * POST /api/subscriptions/cancel/
     * Cancels active subscription without deleting any customer or financial records
     */
    async cancelSubscription(reason = 'Cancelled by Organization Administrator') {
      this.assertCanManageSubscription();
      const org = this.getActiveOrg();
      const updated = await this.drfRequest(API_CONFIG.ENDPOINTS.SUBSCRIPTION_CANCEL, {
        method: 'POST', body: JSON.stringify({ organization_id: org.id, reason })
      });
      org.subscription = { ...org.subscription, ...updated };
      await this.syncFromBackend();
      window.dispatchEvent(new CustomEvent('ledger:subscription-changed', { detail: { orgId: org.id } }));
      return this.getCurrentSubscription();
    },

    /**
     * Update saved organization billing payment method preferences
     */
    async updateSubscriptionPaymentMethod(methodLabel) {
      this.assertCanManageSubscription();
      const org = this.getActiveOrg();
      const updated = await this.drfRequest(API_CONFIG.ENDPOINTS.SUBSCRIPTION_PAYMENT_METHOD, {
        method: 'PATCH', body: JSON.stringify({ payment_method: methodLabel.trim() })
      });
      org.subscription = { ...org.subscription, ...updated };
      await this.syncFromBackend();
      window.dispatchEvent(new CustomEvent('ledger:subscription-changed', { detail: { orgId: org.id } }));
      return this.getCurrentSubscription();
    },

    /**
     * GET /api/subscriptions/billing-history/
     */
    getBillingHistory(statusFilter = 'ALL') {
      const org = this.getActiveOrg();
      ensureOrgSubscription(org);
      const list = [...(org.billingHistory || [])];
      if (!statusFilter || statusFilter === 'ALL') return list;
      return list.filter(item => item.status.toLowerCase() === statusFilter.toLowerCase());
    },

    /* ------------------------------------------------------------------------
       Goods / Inventory Management Service Layer (DRF Ready)
       ------------------------------------------------------------------------ */

    normalizeInventoryProduct(item) {
      return { ...item, id: String(item.id), quantity: Number(item.quantity), low_stock_threshold: Number(item.low_stock_threshold), selling_price: Number(item.selling_price), cost_price: Number(item.cost_price), is_archived: Boolean(item.is_archived), history: item.history || [] };
    },

    // Shared stock status helper used by inventory forms and page previews.
    computeProductStockStatus(quantity, lowStockThreshold) {
      return computeProductStockStatus(quantity, lowStockThreshold);
    },

    async loadInventoryFromBackend() {
      // Inventory is live business data: always fetch the current server copy
      // instead of allowing a stale browser cache to make new goods disappear.
      const org = this.getActiveOrg();
      const orgId = String(org.id);
      const version = (inventoryLoadVersions.get(orgId) || 0) + 1;
      inventoryLoadVersions.set(orgId, version);
      const data = await this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_PRODUCTS, { cache: 'no-store' });
      const rows = Array.isArray(data) ? data : (data && Array.isArray(data.results) ? data.results : null);
      if (!rows) throw new Error('The inventory service returned an invalid response. Reload the page and try again.');
      // Multiple refreshes can overlap (page load, stock-change event, and a
      // just-saved item). Never let an older response overwrite newer stock.
      if (inventoryLoadVersions.get(orgId) !== version) return org.inventory || [];
      org.inventory = rows.map(item => this.normalizeInventoryProduct(item));
      saveTenantsState();
      return org.inventory;
    },

    /**
     * GET /api/inventory/products/
     * Returns all active (non-archived) goods for the active organization
     */
    getInventoryProducts(filters = {}) {
      const org = this.getActiveOrg();
      ensureOrgInventory(org);
      let list = (org.inventory || []).filter(item => !item.is_archived);

      if (filters.status === 'alerts') {
        list = list.filter(item => item.status === 'low_stock' || item.status === 'out_of_stock');
      } else if (filters.status && filters.status !== 'ALL') {
        list = list.filter(item => item.status === filters.status);
      }
      if (filters.category && filters.category !== 'ALL') {
        list = list.filter(item => String(item.category || '').toLowerCase() === String(filters.category).toLowerCase());
      }
      if (filters.search) {
        const q = String(filters.search).trim().toLowerCase();
        if (q) {
          list = list.filter(item =>
            String(item.name || '').toLowerCase().includes(q) ||
            String(item.sku || '').toLowerCase().includes(q) ||
            String(item.category || '').toLowerCase().includes(q) ||
            String(item.supplier || '').toLowerCase().includes(q)
          );
        }
      }
      return list;
    },

    /**
     * GET /api/inventory/products/{id}/
     */
    getInventoryProductById(productId) {
      const org = this.getActiveOrg();
      ensureOrgInventory(org);
      return (org.inventory || []).find(item => String(item.id) === String(productId) && !item.is_archived) || null;
    },

    /**
     * GET /api/inventory/low-stock/
     * Returns products where 0 < quantity <= low_stock_threshold
     */
    getLowStockProducts() {
      return this.getInventoryProducts().filter(item => item.status === 'low_stock');
    },

    /**
     * GET /api/inventory/out-of-stock/
     * Returns products where quantity === 0
     */
    getOutOfStockProducts() {
      return this.getInventoryProducts().filter(item => item.status === 'out_of_stock');
    },

    /**
     * Compute Inventory Summary KPIs for the Active Organization
     */
    getInventorySummary() {
      const products = this.getInventoryProducts();
      const totalGoods = products.length;
      const stockByUnit = products.reduce((totals, product) => {
        const unit = String(product.unit || 'Units').trim() || 'Units';
        totals[unit] = Utils.safeAdd(totals[unit] || 0, Number(product.quantity) || 0);
        return totals;
      }, {});
      const totalStockQuantity = Object.values(stockByUnit).reduce((sum, quantity) => sum + quantity, 0);
      const lowStockCount = products.filter(p => p.status === 'low_stock').length;
      const outOfStockCount = products.filter(p => p.status === 'out_of_stock').length;
      const inStockCount = products.filter(p => p.status === 'in_stock').length;
      const totalStockValue = products.reduce(
        (sum, p) => Utils.safeAdd(sum, Utils.safeMultiply(p.quantity, p.selling_price)),
        0
      );

      return {
        totalGoods,
        totalStockQuantity,
        stockByUnit,
        lowStockCount,
        outOfStockCount,
        inStockCount,
        totalStockValue
      };
    },

    /**
     * POST /api/inventory/products/
     * Add a new good/product to the active organization's inventory
     */
    async createInventoryProduct(payload) {
      const org = this.getActiveOrg();
      const organizationId = String(org.id);
      const response = await this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_PRODUCTS, {
        method: 'POST',
        headers: { 'X-Organization-ID': organizationId },
        body: JSON.stringify(payload)
      });
      ensureOrgInventory(org);
      if (!response || response.id == null || !response.name) {
        throw new Error('The server did not confirm that this good was saved. Please try again.');
      }
      const created = this.normalizeInventoryProduct(response);
      // Put the confirmed POST response on screen immediately, then reconcile
      // against a fresh server read. Invalidate inventory reads that began
      // before this save so a slow, stale GET cannot erase the newly added item.
      org.inventory = [created, ...(org.inventory || []).filter(item => String(item.id) !== String(created.id))];
      const loadVersion = (inventoryLoadVersions.get(organizationId) || 0) + 1;
      inventoryLoadVersions.set(organizationId, loadVersion);
      saveTenantsState();
      try {
        const data = await this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_PRODUCTS, {
          cache: 'no-store',
          headers: { 'X-Organization-ID': organizationId }
        });
        const rows = Array.isArray(data) ? data : (data && Array.isArray(data.results) ? data.results : null);
        if (rows && inventoryLoadVersions.get(organizationId) === loadVersion) {
          const canonicalRows = rows.map(item => this.normalizeInventoryProduct(item));
          // The creation response is authoritative for this request. Retain it
          // if a proxy/cache briefly returns a list that has not caught up yet.
          if (!canonicalRows.some(item => String(item.id) === String(created.id))) canonicalRows.unshift(created);
          org.inventory = canonicalRows;
          saveTenantsState();
        }
      } catch (refreshError) {
        // The POST has already succeeded. Keep the created row visible and let
        // the regular page refresh retry instead of inviting a duplicate save.
        console.warn('Inventory saved; fresh list refresh will retry:', refreshError);
      }
      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, product: created } }));
      return created;
    },

    /**
     * PATCH /api/inventory/products/{id}/
     * Update product metadata & threshold (quantity is managed via Add/Remove Stock)
     */
    async updateInventoryProduct(productId, payload) {
      const org = this.getActiveOrg();
      const response = await this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_PRODUCT_DETAIL(productId), { method: 'PATCH', body: JSON.stringify(payload) });
      const updated = this.normalizeInventoryProduct(response);
      org.inventory = (org.inventory || []).map(item => String(item.id) === String(productId) ? { ...item, ...updated } : item);
      saveTenantsState();
      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, product: updated } }));
      return updated;
      /* legacy local-only implementation retained below for migration reference */
      {
      const org = this.getActiveOrg();
      ensureOrgInventory(org);
      const product = (org.inventory || []).find(p => p.id === productId && !p.is_archived);
      if (!product) {
        throw new Error('Product not found in active inventory.');
      }

      const name = String(payload.name !== undefined ? payload.name : product.name).trim();
      const sku = String(payload.sku !== undefined ? payload.sku : product.sku).trim().toUpperCase();
      if (!name) {
        throw new Error('Product / Goods Name cannot be empty.');
      }

      const duplicateSku = org.inventory.find(
        p => !p.is_archived && p.id !== productId && String(p.sku || '').toUpperCase() === sku
      );
      if (duplicateSku) {
        throw new Error(`Another product already uses SKU "${sku}" (${duplicateSku.name}).`);
      }

      product.name = name;
      product.sku = sku;
      if (payload.category !== undefined) product.category = String(payload.category).trim() || 'General Goods';
      if (payload.description !== undefined) product.description = String(payload.description).trim();
      if (payload.selling_price !== undefined) product.selling_price = Math.max(0, Number(payload.selling_price) || 0);
      if (payload.cost_price !== undefined) product.cost_price = Math.max(0, Number(payload.cost_price) || 0);
      if (payload.unit !== undefined) product.unit = String(payload.unit).trim() || 'Units';
      if (payload.low_stock_threshold !== undefined) {
        product.low_stock_threshold = Math.max(0, Math.floor(Number(payload.low_stock_threshold) || 0));
      }
      if (payload.supplier !== undefined) product.supplier = String(payload.supplier).trim();

      product.status = computeProductStockStatus(product.quantity, product.low_stock_threshold);
      product.last_updated = `${Utils.getTodayISO()} ${new Date().toTimeString().slice(0, 5)}`;

      saveTenantsState();

      this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_PRODUCT_DETAIL(productId), {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }).catch(() => {});

      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, product } }));
      return product;
      }
    },

    /**
     * POST /api/inventory/products/{id}/add-stock/
     * Current Quantity + Added Quantity = New Quantity
     */
    async addProductStock(productId, quantityToAdd, note = '', locationId = null) {
      const org = this.getActiveOrg();
      const body = { quantity: quantityToAdd, note };
      if (locationId) body.location_id = Number(locationId);
      const response = await this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_ADD_STOCK(productId), { method: 'POST', body: JSON.stringify(body) });
      const updated = this.normalizeInventoryProduct(response);
      org.inventory = (org.inventory || []).map(item => String(item.id) === String(productId) ? { ...item, ...updated } : item);
      saveTenantsState();
      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, product: updated } }));
      return updated;
      /* legacy local-only implementation retained below for migration reference */
      {
      const org = this.getActiveOrg();
      ensureOrgInventory(org);
      const product = (org.inventory || []).find(p => p.id === productId && !p.is_archived);
      if (!product) {
        throw new Error('Product not found in active inventory.');
      }

      const addQty = Math.floor(Number(quantityToAdd) || 0);
      if (addQty <= 0) {
        throw new Error('Please enter a valid stock quantity greater than 0 to add.');
      }

      const prevQty = Math.max(0, Number(product.quantity) || 0);
      const newQty = prevQty + addQty;
      const nowStamp = `${Utils.getTodayISO()} ${new Date().toTimeString().slice(0, 5)}`;
      const activeUser = this.getActiveUser();

      product.quantity = newQty;
      product.status = computeProductStockStatus(newQty, product.low_stock_threshold);
      product.last_updated = nowStamp;

      const movement = {
        id: Utils.generateRef('MOV'),
        type: 'add',
        change: addQty,
        previous_qty: prevQty,
        new_qty: newQty,
        note: String(note || '').trim() || 'Restocked inventory',
        date: nowStamp,
        actor: activeUser ? activeUser.name : org.ownerName
      };
      if (!Array.isArray(product.history)) product.history = [];
      product.history.unshift(movement);

      saveTenantsState();

      this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_ADD_STOCK(productId), {
        method: 'POST',
        body: JSON.stringify({ quantity: addQty, note: movement.note })
      }).catch(() => {});

      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, product } }));
      return product;
      }
    },

    /**
     * POST /api/inventory/products/{id}/remove-stock/
     * Current Quantity - Removed Quantity = New Quantity (Never allows negative stock)
     */
    async removeProductStock(productId, quantityToRemove, note = '', locationId = null) {
      const org = this.getActiveOrg();
      const body = { quantity: quantityToRemove, note };
      if (locationId) body.location_id = Number(locationId);
      const response = await this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_REMOVE_STOCK(productId), { method: 'POST', body: JSON.stringify(body) });
      const updated = this.normalizeInventoryProduct(response);
      org.inventory = (org.inventory || []).map(item => String(item.id) === String(productId) ? { ...item, ...updated } : item);
      saveTenantsState();
      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, product: updated } }));
      return updated;
      /* legacy local-only implementation retained below for migration reference */
      {
      const org = this.getActiveOrg();
      ensureOrgInventory(org);
      const product = (org.inventory || []).find(p => p.id === productId && !p.is_archived);
      if (!product) {
        throw new Error('Product not found in active inventory.');
      }

      const removeQty = Math.floor(Number(quantityToRemove) || 0);
      if (removeQty <= 0) {
        throw new Error('Please enter a valid stock quantity greater than 0 to remove.');
      }

      const prevQty = Math.max(0, Number(product.quantity) || 0);
      if (removeQty > prevQty) {
        throw new Error(`Insufficient stock. Available quantity: ${prevQty}.`);
      }

      const newQty = prevQty - removeQty;
      const nowStamp = `${Utils.getTodayISO()} ${new Date().toTimeString().slice(0, 5)}`;
      const activeUser = this.getActiveUser();

      product.quantity = newQty;
      product.status = computeProductStockStatus(newQty, product.low_stock_threshold);
      product.last_updated = nowStamp;

      const movement = {
        id: Utils.generateRef('MOV'),
        type: 'remove',
        change: removeQty,
        previous_qty: prevQty,
        new_qty: newQty,
        note: String(note || '').trim() || 'Stock dispatched / removed',
        date: nowStamp,
        actor: activeUser ? activeUser.name : org.ownerName
      };
      if (!Array.isArray(product.history)) product.history = [];
      product.history.unshift(movement);

      // Alert notification if product drops to Out of Stock or Low Stock
      if (product.status === 'out_of_stock') {
        addSubscriptionNotification(
          org,
          'danger',
          `Out of Stock Alert: ${product.name}`,
          `${product.name} (${product.sku}) has reached 0 ${product.unit}. Restock required.`
        );
      } else if (product.status === 'low_stock' && prevQty > product.low_stock_threshold) {
        addSubscriptionNotification(
          org,
          'warning',
          `Low Stock Alert: ${product.name} (${newQty} ${product.unit} left)`,
          `${product.name} is at or below its low-stock threshold of ${product.low_stock_threshold} ${product.unit}.`
        );
      }

      saveTenantsState();

      this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_REMOVE_STOCK(productId), {
        method: 'POST',
        body: JSON.stringify({ quantity: removeQty, note: movement.note })
      }).catch(() => {});

      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, product } }));
      return product;
      }
    },

    /**
     * GET /api/inventory/products/{id}/history/
     */
    async getProductStockHistory(productId) {
      return this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_PRODUCT_HISTORY(productId));
      /* legacy cached history fallback retained below */
      {
      const product = this.getInventoryProductById(productId);
      if (!product) return [];
      return [...(product.history || [])];
      }
    },

    /**
     * DELETE /api/inventory/products/{id}/
     * Soft-archives the product so historical financial/transaction records are never deleted,
     * while removing the product from the active inventory list.
     */
    async deleteInventoryProduct(productId) {
      const org = this.getActiveOrg();
      const response = await this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_PRODUCT_DETAIL(productId), { method: 'DELETE' });
      org.inventory = (org.inventory || []).filter(item => String(item.id) !== String(productId));
      saveTenantsState();
      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, deletedId: productId } }));
      return response;
      /* legacy local-only implementation retained below for migration reference */
      {
      const org = this.getActiveOrg();
      ensureOrgInventory(org);
      const product = (org.inventory || []).find(p => p.id === productId && !p.is_archived);
      if (!product) {
        throw new Error('Product not found.');
      }

      product.is_archived = true;
      product.archived_at = `${Utils.getTodayISO()} ${new Date().toTimeString().slice(0, 5)}`;
      saveTenantsState();

      this.drfRequest(API_CONFIG.ENDPOINTS.INVENTORY_PRODUCT_DETAIL(productId), {
        method: 'DELETE'
      }).catch(() => {});

      window.dispatchEvent(new CustomEvent('ledger:inventory-changed', { detail: { orgId: org.id, deletedId: productId } }));
      return { archived: true, id: productId };
      }
    },

    /**
     * Synchronize Active Organization State from Live Django REST Framework Backend
     */
    async syncFromBackend() {
      const org = this.getActiveOrg();
      try {
        const [currentSub, billingData, notificationsData, settingsData, plansData, customersData] = await Promise.all([
          this.drfRequest(API_CONFIG.ENDPOINTS.SUBSCRIPTION_CURRENT).catch(() => null),
          this.drfRequest(API_CONFIG.ENDPOINTS.SUBSCRIPTION_BILLING_HISTORY).catch(() => null),
          this.drfRequest(API_CONFIG.ENDPOINTS.NOTIFICATIONS).catch(() => null),
          this.drfRequest(API_CONFIG.ENDPOINTS.SETTINGS).catch(() => null),
          this.drfRequest(API_CONFIG.ENDPOINTS.SUBSCRIPTION_PLANS).catch(() => null),
          this.drfRequest(API_CONFIG.ENDPOINTS.CUSTOMERS).catch(() => null)
        ]);

        let updated = false;
        if (Array.isArray(plansData) && plansData.length) {
          subscriptionPlansCache = plansData;
          updated = true;
        }
        if (Array.isArray(customersData)) {
          org.customers = customersData;
          updated = true;
        } else if (customersData && Array.isArray(customersData.results)) {
          org.customers = customersData.results;
          updated = true;
        }
        if (currentSub && currentSub.plan_id) {
          org.subscription = { ...org.subscription, ...currentSub };
          updated = true;
        }

        if (Array.isArray(billingData)) {
          org.billingHistory = billingData;
          updated = true;
        } else if (billingData && Array.isArray(billingData.results)) {
          org.billingHistory = billingData.results;
          updated = true;
        } else {
          org.billingHistory = [];
          updated = true;
        }

        if (Array.isArray(notificationsData)) {
          org.notifications = notificationsData;
          updated = true;
        }

        if (settingsData && settingsData.businessName) {
          org.name = settingsData.businessName;
          org.businessType = settingsData.businessType || org.businessType;
          org.address = settingsData.address || '';
          org.phone = settingsData.phone || '';
          org.email = settingsData.email || '';
          org.currency = settingsData.currency || org.currency;
          org.taxId = settingsData.taxId || '';
          org.logoData = settingsData.logoData || '';
          org.settings = { ...org.settings, ...(settingsData.settings || {}), defaultCreditTerms: settingsData.defaultCreditTerms || 14 };
          updated = true;
        }

        if (updated) {
          saveTenantsState();
          window.dispatchEvent(new CustomEvent('ledger:tenant-changed', { detail: { orgId: org.id } }));
          window.dispatchEvent(new CustomEvent('ledger:subscription-changed', { detail: { orgId: org.id } }));
        }
        return true;
      } catch (e) {
        return false;
      }
    },

    /**
     * Read Django CSRF cookie if present (for hybrid Session + JWT deployments)
     */
    getCsrfToken() {
      try {
        const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]*)/);
        return match ? decodeURIComponent(match[1]) : null;
      } catch (e) {
        return null;
      }
    },

    /**
     * Standardized Django REST Framework Fetch Wrapper (Ready for Live Backend Connection)
     * Includes Bearer JWT header, X-Organization-ID tenant header, X-CSRFToken,
     * automatic 401 SimpleJWT refresh retry, and structured serializer error parsing.
     */
    async drfRequest(endpoint, options = {}) {
      // Workspace pages and their API share this Django origin. Ignoring any
      // stale browser override prevents writes from going to a different DB.
      const baseUrl = API_CONFIG.BASE_URL;
      const token = this.getAccessToken();
      const csrfToken = this.getCsrfToken();
      const orgId = this.getActiveOrgId();

      const buildHeaders = (accessToken) => ({
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'X-Organization-ID': orgId,
        ...(accessToken ? { 'Authorization': `Bearer ${accessToken}` } : {}),
        ...(csrfToken ? { 'X-CSRFToken': csrfToken } : {}),
        ...(options.headers || {})
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs || API_CONFIG.TIMEOUT_MS);

      try {
        let response = await fetch(`${baseUrl.replace(/\/$/, '')}${endpoint}`, {
          ...options,
          credentials: 'same-origin',
          headers: buildHeaders(token),
          signal: controller.signal
        });

        // Automatic 401 Unauthorized token refresh & single retry
        if (response.status === 401 && !options.skipAuthRefresh && this.getRefreshToken()) {
          try {
            const refreshedAccess = await this.refreshAccessToken();
            if (refreshedAccess) {
              response = await fetch(`${baseUrl.replace(/\/$/, '')}${endpoint}`, {
                ...options,
                credentials: 'same-origin',
                headers: buildHeaders(refreshedAccess),
                signal: controller.signal
              });
            }
          } catch (refreshErr) {
            this.clearAuthSession();
          }
        }

        clearTimeout(timer);
        const contentType = response.headers.get('content-type') || '';
        if (response.redirected || /\/login(?:\.html)?(?:[?#]|$)/i.test(response.url || '')) {
          const authError = new Error('Your sign-in session has expired. Sign in again, then retry this inventory change.');
          authError.status = 401;
          throw authError;
        }

        let data;
        if (contentType.toLowerCase().includes('application/json')) {
          data = await response.json().catch(() => null);
        } else {
          const bodyText = await response.text().catch(() => '');
          if (response.ok) {
            const responseError = new Error('The server returned a page instead of inventory data. Reload the page and sign in again if asked.');
            responseError.status = 502;
            throw responseError;
          }
          const detail = response.status === 403
            ? 'This request was blocked. Reload the page and sign in again if asked.'
            : response.status >= 500
              ? 'The server could not complete this request. Please retry in a moment.'
              : `The request could not be completed (HTTP ${response.status}).`;
          data = { detail, responseBody: bodyText.slice(0, 500) };
        }
        if (data == null) {
          const responseError = new Error('The server returned an unreadable response. Please retry.');
          responseError.status = response.status || 502;
          throw responseError;
        }

        if (!response.ok) {
          let message = data.detail || data.message || '';
          const fieldErrors = {};

          if (!message && data && typeof data === 'object') {
            if (Array.isArray(data.non_field_errors) && data.non_field_errors.length > 0) {
              message = data.non_field_errors[0];
            } else {
              Object.keys(data).forEach((key) => {
                const val = data[key];
                if (Array.isArray(val) && val.length > 0) {
                  fieldErrors[key] = String(val[0]);
                  if (!message) message = `${key}: ${val[0]}`;
                } else if (typeof val === 'string') {
                  fieldErrors[key] = val;
                  if (!message) message = val;
                }
              });
            }
          }

          const apiErr = new Error(message || `DRF API Error (${response.status})`);
          apiErr.status = response.status;
          apiErr.data = data;
          apiErr.fieldErrors = fieldErrors;
          throw apiErr;
        }
        return data;
      } catch (err) {
        clearTimeout(timer);
        if (err && err.name === 'AbortError') {
          const timeoutError = new Error(
            endpoint === API_CONFIG.ENDPOINTS.FORGOT_PASSWORD
              ? 'The email server took too long to respond. Please retry shortly.'
              : 'The server took too long to respond. Please retry.'
          );
          timeoutError.name = 'RequestTimeoutError';
          timeoutError.status = 504;
          throw timeoutError;
        }
        throw err;
      }
    }
  };

  App.API = API;
})(window.LedgerApp);


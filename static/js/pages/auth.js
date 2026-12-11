/**
 * ==========================================================================
 * Authentication & Organization Onboarding Controller (js/pages/auth.js)
 * Handles Login, Registration, Forgot Password, Password Reset, and
 * Multi-Step Organization Onboarding with realistic validation.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

(function (App) {
  'use strict';

  const Utils = App.Utils;

  function setupPasswordToggles() {
    document.querySelectorAll('[data-toggle-password]').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-toggle-password');
        const input = document.getElementById(targetId);
        if (!input) return;
        const isPwd = input.type === 'password';
        input.type = isPwd ? 'text' : 'password';
        btn.innerHTML = `<i data-lucide="${isPwd ? 'eye-off' : 'eye'}" style="width:17px;height:17px;"></i>`;
        Utils.refreshIcons();
      });
    });
  }

  function showFieldError(inputId, errorId, message) {
    const input = document.getElementById(inputId);
    const err = document.getElementById(errorId);
    if (input) input.classList.add('is-invalid');
    if (err) {
      if (message) err.textContent = message;
      err.classList.add('visible');
    }
  }

  function clearFormErrors(form) {
    form.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
    form.querySelectorAll('.form-error').forEach(el => el.classList.remove('visible'));
  }

  function showAuthLoading(message) {
    const overlay = document.getElementById('page-loading-overlay');
    if (!overlay) return;
    const label = overlay.querySelector('.page-loading-label');
    if (label) label.textContent = message;
    overlay.classList.remove('is-hidden');
  }

  function hideAuthLoading() {
    const overlay = document.getElementById('page-loading-overlay');
    if (overlay) overlay.classList.add('is-hidden');
  }

  const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());

  function mountAuthMobileHamburger() {
    const activePage = document.body.dataset.page || 'login';
    const splitLayout = document.querySelector('.auth-split-layout');
    if (!splitLayout) return;

    let topbar = document.getElementById('auth-mobile-topbar');
    let drawer = document.getElementById('auth-mobile-nav-drawer');

    if (!topbar) {
      topbar = document.createElement('header');
      topbar.id = 'auth-mobile-topbar';
      topbar.className = 'auth-mobile-topbar';
      topbar.innerHTML = `
        <a href="index.html" class="brand-logo-link">
          <div class="brand-mark" style="width:32px;height:32px;font-size:13px;" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 44 44" fill="none">
              <path d="M22 8V34" stroke="white" stroke-width="3" stroke-linecap="round"/>
              <path d="M14 34H30" stroke="white" stroke-width="3" stroke-linecap="round"/>
              <path d="M9 15L22 12L35 15" stroke="#5EEAD4" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M9 15L6 24H12L9 15Z" fill="#5EEAD4" fill-opacity="0.35" stroke="white" stroke-width="2" stroke-linejoin="round"/>
              <path d="M35 15L32 24H38L35 15Z" fill="#5EEAD4" fill-opacity="0.35" stroke="white" stroke-width="2" stroke-linejoin="round"/>
              <circle cx="22" cy="8" r="2.8" fill="#5EEAD4"/>
            </svg>
          </div>
          <div class="brand-text">
            <span class="brand-name" style="font-size:15px;">Ramzy<span style="color:#5EEAD4;">Balance</span></span>
          </div>
        </a>
        <button type="button" class="auth-mobile-hamburger-btn" id="auth-hamburger-toggle" aria-label="Toggle Mobile Menu" aria-expanded="false">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
            <line x1="3" y1="6" x2="21" y2="6"></line>
            <line x1="3" y1="12" x2="21" y2="12"></line>
            <line x1="3" y1="18" x2="21" y2="18"></line>
          </svg>
        </button>
      `;
      document.body.insertBefore(topbar, splitLayout);
    }

    if (!drawer) {
      drawer = document.createElement('nav');
      drawer.id = 'auth-mobile-nav-drawer';
      drawer.className = 'auth-mobile-nav-drawer';
      drawer.innerHTML = `
        <a href="pages/dashboard.html" class="auth-mobile-nav-link">
          <span>Open Live Merchant Dashboard</span>
          <span>&rarr;</span>
        </a>
        <a href="login.html" class="auth-mobile-nav-link ${activePage === 'login' ? 'active' : ''}">
          <span>Merchant Sign In</span>
        </a>
        <a href="register.html" class="auth-mobile-nav-link ${activePage === 'register' ? 'active' : ''}">
          <span>Register New Organization</span>
        </a>
        <a href="onboarding.html" class="auth-mobile-nav-link ${activePage === 'onboarding' ? 'active' : ''}">
          <span>Organization Onboarding</span>
        </a>
        <a href="forgot-password.html" class="auth-mobile-nav-link ${activePage === 'forgot-password' ? 'active' : ''}">
          <span>Forgot Password Recovery</span>
        </a>
      `;
      document.body.insertBefore(drawer, splitLayout);
    }

    const toggleBtn = document.getElementById('auth-hamburger-toggle');
    if (toggleBtn && !toggleBtn.dataset.bound) {
      toggleBtn.dataset.bound = 'true';
      toggleBtn.addEventListener('click', () => {
        const isOpen = drawer.classList.toggle('open');
        toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
    }
  }

  /* ------------------------------------------------------------------------
     1. Login Page Controller (POST /api/auth/login/)
     ------------------------------------------------------------------------ */
  App.Pages.login = {
    init() {
      mountAuthMobileHamburger();
      setupPasswordToggles();

      const form = document.getElementById('login-form');
      const emailInput = document.getElementById('login-email');
      const passwordInput = document.getElementById('login-password');
      const rememberInput = document.getElementById('login-remember');

      document.querySelectorAll('a[href="login.html"]').forEach(link => {
        link.addEventListener('click', event => {
          const loginUrl = new URL(link.href, window.location.href);
          if (loginUrl.pathname === window.location.pathname && window.location.search) {
            event.preventDefault();
            window.location.replace(loginUrl.pathname);
          }
        });
      });

      if (form) {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          clearFormErrors(form);

          const email = emailInput ? emailInput.value.trim() : '';
          const password = passwordInput ? passwordInput.value : '';
          const rememberMe = rememberInput ? Boolean(rememberInput.checked) : true;
          let valid = true;

          if (!isValidEmail(email)) {
            showFieldError('login-email', 'login-email-error', 'Please enter a valid corporate email address.');
            valid = false;
          }
          if (!password || password.length < 6) {
            showFieldError('login-password', 'login-password-error', 'Password must be at least 6 characters.');
            valid = false;
          }

          if (!valid) return;

          const submitBtn = form.querySelector('button[type="submit"]');
          if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span>Authenticating Session...</span>';
          }
          showAuthLoading('Signing you in…');

          try {
            const authUser = App.API && App.API.authenticateUser
              ? await App.API.authenticateUser(email, password, rememberMe)
              : null;
            const params = new URLSearchParams(window.location.search);
            const requestedNext = params.get('next');
            let nextUrl = 'pages/dashboard.html';
            if (authUser && authUser.isSuperuser) {
              nextUrl = 'owner-control/';
            }
            if (requestedNext && !(authUser && authUser.isSuperuser)) {
              try {
                const parsedNext = new URL(requestedNext, window.location.origin);
                if (parsedNext.origin === window.location.origin) {
                  nextUrl = `${parsedNext.pathname}${parsedNext.search}${parsedNext.hash}`;
                }
              } catch (e) {}
            }
            if (authUser && authUser.onboardingComplete === false && !authUser.isSuperuser) {
              nextUrl = 'onboarding.html';
            }
            window.location.href = nextUrl;
          } catch (authErr) {
            hideAuthLoading();
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.innerHTML = '<i data-lucide="log-in"></i><span>Sign In to Merchant Ledger</span>';
              Utils.refreshIcons();
            }
            if (authErr && authErr.fieldErrors) {
              if (authErr.fieldErrors.email) {
                showFieldError('login-email', 'login-email-error', authErr.fieldErrors.email);
              }
              if (authErr.fieldErrors.password) {
                showFieldError('login-password', 'login-password-error', authErr.fieldErrors.password);
              }
            } else {
              showFieldError('login-password', 'login-password-error', authErr.message);
            }
            Utils.showToast(authErr.message, 'danger', 'Sign-In Rejected');
          }
        });
      }
    }
  };

  /* ------------------------------------------------------------------------
     2. Forgot Password Page Controller (POST /api/auth/password-reset/)
     ------------------------------------------------------------------------ */
  App.Pages['forgot-password'] = {
    init() {
      mountAuthMobileHamburger();
      const form = document.getElementById('forgot-password-form');
      const successBox = document.getElementById('forgot-success-state');
      const resendBtn = document.getElementById('forgot-resend-btn');

      if (resendBtn && form && successBox) {
        resendBtn.addEventListener('click', () => {
          successBox.classList.add('hidden');
          form.classList.remove('hidden');
        });
      }

      if (form) {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          clearFormErrors(form);

          const email = document.getElementById('forgot-email').value.trim();
          if (!isValidEmail(email)) {
            showFieldError('forgot-email', 'forgot-email-error', 'Please enter the registered email address for your organization.');
            return;
          }

          const submitBtn = form.querySelector('button[type="submit"]');
          if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span>Requesting Recovery Token...</span>';
          }

          try {
            let resetResult = null;
            if (App.API && App.API.requestPasswordReset) {
              resetResult = await App.API.requestPasswordReset(email);
            }
            try {
              sessionStorage.setItem('ramzybalance_reset_email', email);
            } catch (err) {}

            form.classList.add('hidden');
            if (successBox) {
              const targetSpan = document.getElementById('reset-sent-email');
              if (targetSpan) targetSpan.textContent = email;
              const deliveryMessage = document.getElementById('reset-delivery-message');
              if (deliveryMessage && resetResult && resetResult.email_delivery_mode === 'console') {
                deliveryMessage.textContent = 'Email delivery is not configured on this server. If an account exists, its reset code was written to the server console. Configure SMTP to deliver codes to inboxes.';
              }
              successBox.classList.remove('hidden');
            }
            if (resetResult && resetResult.email_delivery_mode === 'console') {
              Utils.showToast('No email was delivered. The reset code is in the server console when the account exists.', 'warning', 'Email Delivery Not Configured');
            } else {
              Utils.showToast('If an account matches that email, check its inbox and spam folder for reset instructions.', 'success', 'Recovery Request Received');
            }
          } catch (resetErr) {
            showFieldError('forgot-email', 'forgot-email-error', resetErr.message);
            Utils.showToast(resetErr.message, 'danger', 'Recovery Request Failed');
          } finally {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.innerHTML = '<i data-lucide="mail"></i><span>Send 4-Digit Recovery Code</span>';
              Utils.refreshIcons();
            }
          }
        });
      }
    }
  };

  /* ------------------------------------------------------------------------
     3. Password Reset Page Controller (POST /api/auth/password-reset/confirm/)
     ------------------------------------------------------------------------ */
  App.Pages['reset-password'] = {
    init() {
      mountAuthMobileHamburger();
      setupPasswordToggles();
      const form = document.getElementById('reset-password-form');
      const emailInput = document.getElementById('reset-email');
      const tokenInput = document.getElementById('reset-token');

      const params = new URLSearchParams(window.location.search);
      const urlUid = params.get('uid') || '';
      const urlToken = params.get('token') || '';
      const urlEmail = params.get('email') || '';

      try {
        const storedEmail = sessionStorage.getItem('ramzybalance_reset_email') || '';
        if (emailInput && (urlEmail || storedEmail)) {
          emailInput.value = urlEmail || storedEmail;
        }
        if (tokenInput && urlToken) {
          tokenInput.value = urlToken;
        }
      } catch (e) {}

      if (form) {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          clearFormErrors(form);

          const email = emailInput ? emailInput.value.trim() : '';
          const token = tokenInput ? tokenInput.value.trim() : urlToken;
          const pwd = document.getElementById('new-password').value;
          const confirmPwd = document.getElementById('confirm-password').value;
          let valid = true;

          if (emailInput && !isValidEmail(email)) {
            showFieldError('reset-email', 'reset-email-error', 'Please enter your registered email address.');
            valid = false;
          }
          if (!/^\d{4}$/.test(token)) {
            showFieldError('reset-token', 'reset-token-error', 'Enter the 4-digit code sent to your email.');
            valid = false;
          }
          if (!pwd || pwd.length < 8) {
            showFieldError('new-password', 'new-password-error', 'Password must be at least 8 characters long.');
            valid = false;
          }
          if (pwd !== confirmPwd) {
            showFieldError('confirm-password', 'confirm-password-error', 'Passwords do not match. Please verify.');
            valid = false;
          }

          if (!valid) return;

          const submitBtn = form.querySelector('button[type="submit"]');
          if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span>Updating Password...</span>';
          }

          try {
            if (App.API && App.API.confirmPasswordReset) {
              await App.API.confirmPasswordReset({
                uid: urlUid,
                token,
                email,
                newPassword: pwd,
                confirmPassword: confirmPwd
              });
            }
            try {
              sessionStorage.removeItem('ramzybalance_reset_email');
            } catch (err) {}

            Utils.showToast('Your password has been updated. Redirecting to login...', 'success', 'Password Reset Complete');
            setTimeout(() => {
              window.location.href = 'login.html';
            }, 900);
          } catch (err) {
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.innerHTML = '<i data-lucide="check-circle"></i><span>Update Password &amp; Sign In</span>';
              Utils.refreshIcons();
            }
            if (err && err.fieldErrors) {
              if (err.fieldErrors.email) showFieldError('reset-email', 'reset-email-error', err.fieldErrors.email);
              if (err.fieldErrors.token) showFieldError('reset-token', 'reset-token-error', err.fieldErrors.token);
              if (err.fieldErrors.new_password) showFieldError('new-password', 'new-password-error', err.fieldErrors.new_password);
              if (err.fieldErrors.re_new_password) showFieldError('confirm-password', 'confirm-password-error', err.fieldErrors.re_new_password);
            } else {
              showFieldError('new-password', 'new-password-error', err.message);
            }
            Utils.showToast(err.message, 'danger', 'Password Reset Failed');
          }
        });
      }
    }
  };

  /* ------------------------------------------------------------------------
     4. Organization Registration Page Controller (POST /api/auth/register/)
     ------------------------------------------------------------------------ */
  App.Pages.register = {
    init() {
      mountAuthMobileHamburger();
      setupPasswordToggles();
      const form = document.getElementById('register-form');

      if (form) {
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          clearFormErrors(form);

          const ownerName = document.getElementById('reg-owner-name').value.trim();
          const orgName = document.getElementById('reg-org-name').value.trim();
          const email = document.getElementById('reg-email').value.trim();
          const phone = document.getElementById('reg-phone').value.trim();
          const password = document.getElementById('reg-password').value;
          const terms = document.getElementById('reg-terms').checked;

          let valid = true;
          if (ownerName.length < 3) {
            showFieldError('reg-owner-name', 'reg-owner-error', 'Please enter your full name.');
            valid = false;
          }
          if (orgName.length < 3) {
            showFieldError('reg-org-name', 'reg-org-error', 'Please enter your legal or trading business name.');
            valid = false;
          }
          if (!isValidEmail(email)) {
            showFieldError('reg-email', 'reg-email-error', 'Please enter a valid work email address.');
            valid = false;
          }
          if (phone.length < 7) {
            showFieldError('reg-phone', 'reg-phone-error', 'Please enter a valid business phone number.');
            valid = false;
          }
          if (!password || password.length < 8) {
            showFieldError('reg-password', 'reg-password-error', 'Password must be at least 8 characters.');
            valid = false;
          }
          if (!terms) {
            Utils.showToast('Please accept the Terms of Service & Financial Ledger Policy.', 'warning');
            valid = false;
          }

          if (!valid) return;

          const submitBtn = form.querySelector('button[type="submit"]');
          if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span>Registering Administrator Account...</span>';
          }
          showAuthLoading('Creating your account…');

          try {
            let registrationResult = null;
            if (App.API && App.API.registerAccount) {
              registrationResult = await App.API.registerAccount({
                ownerName,
                orgName,
                email,
                phone,
                password,
                termsAccepted: terms
              });
            }
            if (registrationResult) {
              try {
                sessionStorage.setItem('ramzybalance_welcome_email_status', registrationResult.welcomeEmailStatus || 'unknown');
              } catch (storageErr) {}
            }
            window.location.href = 'onboarding.html';
          } catch (regErr) {
            hideAuthLoading();
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.innerHTML = '<span>Continue to Organization Onboarding</span><i data-lucide="arrow-right"></i>';
              Utils.refreshIcons();
            }
            if (regErr && regErr.fieldErrors) {
              if (regErr.fieldErrors.owner_name) showFieldError('reg-owner-name', 'reg-owner-error', regErr.fieldErrors.owner_name);
              if (regErr.fieldErrors.email) showFieldError('reg-email', 'reg-email-error', regErr.fieldErrors.email);
              if (regErr.fieldErrors.password) showFieldError('reg-password', 'reg-password-error', regErr.fieldErrors.password);
              if (regErr.fieldErrors.organization_name) showFieldError('reg-org-name', 'reg-org-error', regErr.fieldErrors.organization_name);
              if (regErr.fieldErrors.phone) showFieldError('reg-phone', 'reg-phone-error', regErr.fieldErrors.phone);
              if (regErr.fieldErrors.terms_accepted) Utils.showToast(regErr.fieldErrors.terms_accepted, 'warning', 'Terms Required');
            } else {
              showFieldError('reg-email', 'reg-email-error', regErr.message);
            }
            Utils.showToast(regErr.message, 'danger', 'Registration Failed');
          }
        });
      }
    }
  };

  /* ------------------------------------------------------------------------
     5. Organization Onboarding Page Controller (POST /api/organizations/)
     ------------------------------------------------------------------------ */
  App.Pages.onboarding = {
    init() {
      mountAuthMobileHamburger();
      const form = document.getElementById('onboarding-form');
      if (!form) return;

      try {
        const welcomeStatus = sessionStorage.getItem('ramzybalance_welcome_email_status');
        sessionStorage.removeItem('ramzybalance_welcome_email_status');
        if (welcomeStatus === 'console') {
          Utils.showToast('Email delivery is not configured yet. The welcome message was written to the server console.', 'warning', 'Welcome Email Not Delivered');
        } else if (welcomeStatus === 'failed') {
          Utils.showToast('Your account is ready, but the welcome email could not be sent. Please check the server email configuration.', 'warning', 'Welcome Email Failed');
        }
      } catch (storageErr) {}

      // Restore persisted organization values, then overlay the registration draft.
      const setSelectValue = (id, value) => {
        const select = document.getElementById(id);
        if (select && value && Array.from(select.options).some(option => option.value === String(value))) {
          select.value = String(value);
        }
      };
      const initialValues = {
        'onb-business-name': form.dataset.businessName,
        'onb-address': form.dataset.address,
        'onb-phone': form.dataset.phone,
        'onb-email': form.dataset.email,
        'onb-owner-name': form.dataset.ownerName,
        'onb-owner-role': form.dataset.ownerRole
      };
      Object.entries(initialValues).forEach(([id, value]) => {
        const input = document.getElementById(id);
        if (input && value) input.value = value;
      });
      setSelectValue('onb-business-type', form.dataset.businessType);
      setSelectValue('onb-country', form.dataset.country);
      setSelectValue('onb-currency', form.dataset.currency);
      setSelectValue('onb-credit-terms', form.dataset.creditTerms);

      const businessTypeSelect = document.getElementById('onb-business-type');
      const otherTypeGroup = document.getElementById('onb-business-type-other-group');
      const otherTypeInput = document.getElementById('onb-business-type-other');
      const syncOtherBusinessType = () => {
        const isOther = businessTypeSelect && businessTypeSelect.value === 'Others';
        if (otherTypeGroup) otherTypeGroup.classList.toggle('hidden', !isOther);
        if (otherTypeInput) otherTypeInput.required = Boolean(isOther);
      };
      if (otherTypeInput && form.dataset.businessTypeOther) otherTypeInput.value = form.dataset.businessTypeOther;
      if (businessTypeSelect) businessTypeSelect.addEventListener('change', syncOtherBusinessType);
      syncOtherBusinessType();

      // Registration details remain useful when setup is resumed in the same browser.
      try {
        const draftStr = sessionStorage.getItem('ramzybalance_onboarding_draft_v1') || sessionStorage.getItem('ledgerflow_onboarding_draft');
        if (draftStr) {
          const draft = JSON.parse(draftStr);
          if (draft.businessName && document.getElementById('onb-business-name')) {
            document.getElementById('onb-business-name').value = draft.businessName;
          }
          if (draft.ownerName && document.getElementById('onb-owner-name')) {
            document.getElementById('onb-owner-name').value = draft.ownerName;
          }
          if (draft.phone && document.getElementById('onb-phone')) {
            document.getElementById('onb-phone').value = draft.phone;
          }
          if (draft.email && document.getElementById('onb-email')) {
            document.getElementById('onb-email').value = draft.email;
          }
        }
      } catch (err) {}

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        clearFormErrors(form);

        const businessName = document.getElementById('onb-business-name').value.trim();
        const businessType = document.getElementById('onb-business-type').value;
        const businessTypeOther = otherTypeInput ? otherTypeInput.value.trim() : '';
        const address = document.getElementById('onb-address').value.trim();
        const country = document.getElementById('onb-country').value;
        const currency = document.getElementById('onb-currency').value;
        const phone = document.getElementById('onb-phone').value.trim();
        const ownerName = document.getElementById('onb-owner-name').value.trim();
        const ownerRole = document.getElementById('onb-owner-role').value.trim();
        const email = document.getElementById('onb-email').value.trim();
        const defaultCreditTerms = document.getElementById('onb-credit-terms').value;

        let valid = true;
        if (businessName.length < 3) {
          showFieldError('onb-business-name', 'onb-business-name-error', 'Business name is required.');
          valid = false;
        }
        if (!businessType) {
          showFieldError('onb-business-type', 'onb-business-type-error', 'Please select your wholesale business category.');
          valid = false;
        }
        if (businessType === 'Others' && businessTypeOther.length < 3) {
          showFieldError('onb-business-type-other', 'onb-business-type-other-error', 'Please describe your business category.');
          valid = false;
        }
        if (address.length < 5) {
          showFieldError('onb-address', 'onb-address-error', 'Please provide your business warehouse or office address.');
          valid = false;
        }
        if (phone.length < 7) {
          showFieldError('onb-phone', 'onb-phone-error', 'Valid business phone number is required.');
          valid = false;
        }
        if (ownerName.length < 3) {
          showFieldError('onb-owner-name', 'onb-owner-name-error', 'Owner / Principal administrator name is required.');
          valid = false;
        }
        if (!isValidEmail(email)) {
          showFieldError('onb-email', 'onb-email-error', 'Valid owner email address is required.');
          valid = false;
        }

        if (!valid) return;

        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = '<span>Provisioning Organization Workspace...</span>';
        }

        try {
          await App.API.completeOnboarding({
            businessName,
            businessType,
            businessTypeOther,
            address,
            country,
            currency,
            phone,
            ownerName,
            ownerRole,
            email,
            defaultCreditTerms
          });

          Utils.showToast(`Organization "${businessName}" created and activated!`, 'success', 'Workspace Provisioned');
          setTimeout(() => {
            window.location.href = 'pages/dashboard.html';
          }, 500);
        } catch (onbErr) {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i data-lucide="check-circle-2"></i><span>Complete Setup &amp; Launch Ledger</span>';
            Utils.refreshIcons();
          }
          if (onbErr && onbErr.fieldErrors) {
            const errors = onbErr.fieldErrors;
            if (errors.name) showFieldError('onb-business-name', 'onb-business-name-error', errors.name);
            if (errors.business_type) showFieldError('onb-business-type', 'onb-business-type-error', errors.business_type);
            if (errors.business_type_other) {
              syncOtherBusinessType();
              showFieldError('onb-business-type-other', 'onb-business-type-other-error', errors.business_type_other);
            }
            if (errors.address) showFieldError('onb-address', 'onb-address-error', errors.address);
            if (errors.country) showFieldError('onb-country', 'onb-country-error', errors.country);
            if (errors.currency) showFieldError('onb-currency', 'onb-currency-error', errors.currency);
            if (errors.default_credit_terms) showFieldError('onb-credit-terms', 'onb-credit-terms-error', errors.default_credit_terms);
            if (errors.phone) showFieldError('onb-phone', 'onb-phone-error', errors.phone);
            if (errors.email) showFieldError('onb-email', 'onb-email-error', errors.email);
            if (errors.owner_name) showFieldError('onb-owner-name', 'onb-owner-name-error', errors.owner_name);
            if (errors.owner_role) showFieldError('onb-owner-role', 'onb-owner-role-error', errors.owner_role);
          } else {
            Utils.showToast(onbErr.message, 'danger', 'Onboarding Error');
          }
        }
      });
    }
  };
})(window.LedgerApp);


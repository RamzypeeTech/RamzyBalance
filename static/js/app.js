/**
 * ==========================================================================
 * Main Application Entry Point & Page Dispatcher (js/app.js)
 * Bootstraps navigation, icons, and the active page controller.
 * ==========================================================================
 */

window.LedgerApp = window.LedgerApp || {};
window.LedgerApp.Pages = window.LedgerApp.Pages || {};

// All application templates share this theme controller; the public site loads
// it directly because it does not use the workspace application bootstrapper.
if (!document.querySelector('script[data-theme-controller]')) {
  const themeController = document.createElement('script');
  const appScript = document.currentScript;
  themeController.src = appScript ? new URL('theme.js', appScript.src).href : '/static/js/theme.js';
  themeController.defer = true;
  themeController.dataset.themeController = 'true';
  document.head.appendChild(themeController);
}

(function (App) {
  'use strict';

  function setLoadingMessage(message) {
    if (!document.body.classList.contains('auth-page-body')) return;
    const overlay = document.getElementById('page-loading-overlay');
    if (!overlay) return;
    const label = overlay.querySelector('.page-loading-label');
    if (label) label.textContent = message;
    overlay.classList.remove('is-hidden');
  }

  function hideLoadingOverlay() {
    const overlay = document.getElementById('page-loading-overlay');
    if (!overlay) return;
    overlay.classList.add('is-hidden');
    window.setTimeout(() => overlay.remove(), 220);
  }

  // Never leave the user behind a page-wide loader when a slow API request hangs.
  window.setTimeout(hideLoadingOverlay, 3000);

  function addWhatsAppSupportButton() {
    if (document.getElementById('whatsapp-support-fab')) return;
    const link = document.createElement('a');
    link.id = 'whatsapp-support-fab';
    link.className = 'whatsapp-support-fab';
    link.href = 'https://wa.me/2349138972386?text=Hello%20RamzyBalance%2C%20I%20would%20like%20to%20report%20an%20issue%3A%20';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', 'Report an issue to RamzyBalance on WhatsApp');
    link.title = 'Report an issue on WhatsApp';
    link.setAttribute('draggable', 'false');
    link.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20.5 3.5A11.8 11.8 0 0 0 2 17.7L.5 23.5l6-1.6A11.8 11.8 0 0 0 20.5 3.5ZM12 21a9.7 9.7 0 0 1-5-1.4l-.4-.2-3.5.9 1-3.4-.3-.5A9.7 9.7 0 1 1 12 21Zm5.3-7.3c-.3-.1-1.6-.8-1.9-.9s-.4-.1-.6.2-.7.9-.9 1.1-.3.2-.6.1a7.9 7.9 0 0 1-2.3-1.4 8.6 8.6 0 0 1-1.6-2c-.2-.3 0-.4.1-.6l.4-.4.3-.5c.1-.2 0-.4 0-.5l-.9-2.1c-.2-.5-.5-.4-.6-.4h-.5c-.2 0-.5.1-.7.3s-.9.9-.9 2.2 1 2.5 1.1 2.7a10.8 10.8 0 0 0 4.1 3.6c.6.3 1 .4 1.4.5.6.2 1.1.2 1.5.1.5-.1 1.6-.7 1.8-1.3s.2-1.2.2-1.3-.2-.2-.5-.3Z"/></svg><span>Report an issue</span>';
    document.body.appendChild(link);

    const saved = window.localStorage.getItem('ramzybalance.whatsappFabPosition');
    if (saved) {
      try {
        const position = JSON.parse(saved);
        if (Number.isFinite(position.left) && Number.isFinite(position.top)) {
          link.style.left = `${position.left}px`;
          link.style.top = `${position.top}px`;
          link.style.right = 'auto';
          link.style.bottom = 'auto';
        }
      } catch (error) { /* Ignore an invalid saved position. */ }
    }

    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let moved = false;
    link.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      pointerId = event.pointerId;
      const rect = link.getBoundingClientRect();
      startX = event.clientX;
      startY = event.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      moved = false;
      link.classList.add('is-dragging');
      link.setPointerCapture(pointerId);
    });
    link.addEventListener('pointermove', (event) => {
      if (event.pointerId !== pointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      if (!moved) return;
      const margin = 10;
      const left = Math.max(margin, Math.min(window.innerWidth - link.offsetWidth - margin, startLeft + dx));
      const top = Math.max(margin, Math.min(window.innerHeight - link.offsetHeight - margin, startTop + dy));
      link.style.left = `${left}px`;
      link.style.top = `${top}px`;
      link.style.right = 'auto';
      link.style.bottom = 'auto';
    });
    const finishDrag = (event) => {
      if (event.pointerId !== pointerId) return;
      if (moved) {
        event.preventDefault();
        const rect = link.getBoundingClientRect();
        window.localStorage.setItem('ramzybalance.whatsappFabPosition', JSON.stringify({ left: rect.left, top: rect.top }));
      }
      link.classList.remove('is-dragging');
      pointerId = null;
    };
    link.addEventListener('pointerup', finishDrag);
    link.addEventListener('pointercancel', finishDrag);
    link.addEventListener('click', (event) => {
      if (moved) {
        event.preventDefault();
        moved = false;
      }
    });
    window.addEventListener('resize', () => {
      if (!link.style.left) return;
      const rect = link.getBoundingClientRect();
      const left = Math.max(10, Math.min(window.innerWidth - link.offsetWidth - 10, rect.left));
      const top = Math.max(10, Math.min(window.innerHeight - link.offsetHeight - 10, rect.top));
      link.style.left = `${left}px`;
      link.style.top = `${top}px`;
    });
  }

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest && event.target.closest('a[href]');
    if (!link || link.hasAttribute('download') || link.target === '_blank' || link.dataset.noPageLoader === 'true') return;
    let destination;
    try { destination = new URL(link.href, window.location.href); } catch (err) { return; }
    if (!['http:', 'https:'].includes(destination.protocol) || destination.origin !== window.location.origin) return;
    if (destination.pathname === window.location.pathname && destination.search === window.location.search) return;
    setLoadingMessage('Opening page…');
  }, true);

  async function bootstrap() {
    addWhatsAppSupportButton();
    const pageId = document.body.dataset.page || 'dashboard';
    const isAuthPage = document.body.classList.contains('auth-page-body');
    try {
      if (!isAuthPage && App.Navigation) {
        App.Navigation.init(pageId);
      }

      if (App.Pages && App.Pages[pageId] && typeof App.Pages[pageId].init === 'function') {
        await App.Pages[pageId].init();
      }

      if (App.Utils) {
        App.Utils.refreshIcons();
      }

      if (!isAuthPage && App.API && typeof App.API.syncFromBackend === 'function') {
        await App.API.syncFromBackend();
      }
    } catch (error) {
      console.error('Page initialization failed:', error);
    } finally {
      hideLoadingOverlay();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(window.LedgerApp);


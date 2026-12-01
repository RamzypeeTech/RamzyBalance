/* Shared light/dark appearance toggle for public pages and the workspace. */
(function () {
  'use strict';

  const STORAGE_KEY = 'ramzybalance-theme';
  const ICONS = {
    dark: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"></path></svg>',
    light: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20.9 13A8.5 8.5 0 0 1 11 3.1 8.5 8.5 0 1 0 20.9 13Z"></path></svg>'
  };

  function getTheme() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (_) { /* Storage may be disabled; use the default appearance. */ }
    return 'light';
  }

  function updateButtons(theme) {
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      const nextTheme = theme === 'dark' ? 'light' : 'dark';
      button.innerHTML = ICONS[nextTheme];
      button.setAttribute('aria-label', `Switch to ${nextTheme} mode`);
      button.setAttribute('title', `Switch to ${nextTheme} mode`);
      button.setAttribute('aria-pressed', String(theme === 'dark'));
    });
    document.querySelectorAll('img[src*="/assets/images/logo"]').forEach((logo) => {
      const current = logo.getAttribute('src') || '';
      const source = theme === 'dark'
        ? (logo.dataset.themeLogoDark || current.replace(/logo(?:-dark)?\.svg$/, 'logo-dark.svg'))
        : (logo.dataset.themeLogoLight || current.replace(/logo(?:-dark)?\.svg$/, 'logo.svg'));
      if (source && logo.getAttribute('src') !== source) logo.setAttribute('src', source);
    });
  }

  function setTheme(theme, persist) {
    const selected = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = selected;
    document.documentElement.style.colorScheme = selected;
    updateButtons(selected);
    syncCharts(selected);
    window.dispatchEvent(new CustomEvent('ramzybalance:theme-change', { detail: { theme: selected } }));
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, selected); } catch (_) { /* Keep this choice for this page view. */ }
    }
  }

  function syncCharts(theme) {
    if (!window.Chart) return;
    const dark = theme === 'dark';
    const textColor = dark ? '#B6C2D2' : '#64748B';
    const gridColor = dark ? '#2B3A4E' : '#F1F5F9';
    window.Chart.defaults.color = textColor;
    window.Chart.defaults.borderColor = dark ? '#2B3A4E' : '#E2E8F0';
    Object.values(window.Chart.instances || {}).forEach((chart) => {
      Object.values(chart.options.scales || {}).forEach((scale) => {
        if (scale.ticks) scale.ticks.color = textColor;
        if (scale.grid && scale.grid.display !== false) scale.grid.color = gridColor;
      });
      const legendLabels = chart.options.plugins && chart.options.plugins.legend && chart.options.plugins.legend.labels;
      if (legendLabels) legendLabels.color = textColor;
      chart.data.datasets.forEach((dataset) => {
        if (chart.config.type === 'doughnut' && dataset.borderColor === '#FFFFFF') {
          dataset.borderColor = dark ? '#111C2E' : '#FFFFFF';
        }
      });
      chart.update('none');
    });
  }

  function addFloatingButton() {
    if (document.querySelector('[data-theme-toggle]') || document.getElementById('app-topbar')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme-toggle theme-toggle-floating';
    button.dataset.themeToggle = '';
    button.innerHTML = ICONS[getTheme() === 'dark' ? 'light' : 'dark'];
    button.setAttribute('aria-label', 'Switch colour mode');
    button.setAttribute('title', 'Switch colour mode');
    document.body.appendChild(button);
    updateButtons(getTheme());
  }

  window.RamzyBalanceTheme = {
    sync() { updateButtons(document.documentElement.dataset.theme || getTheme()); },
    syncCharts() { syncCharts(document.documentElement.dataset.theme || getTheme()); }
  };

  setTheme(getTheme(), false);
  document.addEventListener('click', (event) => {
    const button = event.target.closest && event.target.closest('[data-theme-toggle]');
    if (!button) return;
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
  });
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY && (event.newValue === 'dark' || event.newValue === 'light')) {
      setTheme(event.newValue, false);
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', addFloatingButton, { once: true });
  } else {
    addFloatingButton();
  }
})();

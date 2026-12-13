document.addEventListener('DOMContentLoaded', () => {
  const publicNav = document.querySelector('.public-nav');
  if (publicNav) {
    const navLinks = publicNav.querySelector('nav');
    const navActions = publicNav.querySelector('.nav-actions');
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'public-menu-toggle'; toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-label', 'Open navigation menu'); toggle.innerHTML = '<span></span><span></span><span></span>';
    publicNav.insertBefore(toggle, navLinks);
    const closeMenu = () => { publicNav.classList.remove('is-menu-open'); toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-label', 'Open navigation menu'); };
    toggle.addEventListener('click', () => { const open = publicNav.classList.toggle('is-menu-open'); toggle.setAttribute('aria-expanded', String(open)); toggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu'); });
    [navLinks, navActions].forEach((group) => group && group.addEventListener('click', (event) => { if (event.target.closest('a')) closeMenu(); }));
    window.addEventListener('resize', () => { if (window.innerWidth > 760) closeMenu(); });
  }
  const contactError = document.querySelector('.contact-form .form-error');
  if (contactError && !contactError.querySelector('.contact-fallback-link')) {
    const fallback = document.createElement('a');
    fallback.className = 'contact-fallback-link';
    fallback.href = 'mailto:ramzypeewebsolutions@gmail.com?subject=RamzyBalance%20support%20request';
    fallback.textContent = ' Email support directly';
    contactError.appendChild(fallback);
  }
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const revealItems = document.querySelectorAll('main > section:not(#product-demo):not(#dashboard-video)');
    const revealObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.08 });
    revealItems.forEach((item) => { item.classList.add('scroll-reveal'); revealObserver.observe(item); });
  }
  const teamDirectory = document.querySelector('[data-team-directory]');
  if (teamDirectory) {
    const cards = [...teamDirectory.querySelectorAll('[data-team-category]')];
    const empty = teamDirectory.querySelector('[data-team-empty]');
    teamDirectory.querySelectorAll('[data-team-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        const category = button.dataset.teamFilter;
        teamDirectory.querySelectorAll('[data-team-filter]').forEach((item) => {
          const active = item === button;
          item.classList.toggle('is-active', active);
          item.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        let visible = 0;
        cards.forEach((card) => {
          const show = category === 'ALL' || card.dataset.teamCategory === category;
          card.hidden = !show;
          if (show) visible += 1;
        });
        if (empty) empty.hidden = visible !== 0;
      });
    });
  }
  const productVideo = document.querySelector('.product-demo-video');
  if (productVideo) {
    const playlist = [productVideo.dataset.firstVideo, productVideo.dataset.secondVideo].filter(Boolean);
    let videoIndex = 0;
    productVideo.addEventListener('ended', () => {
      videoIndex = (videoIndex + 1) % playlist.length;
      productVideo.src = playlist[videoIndex];
      productVideo.play().catch(() => {});
    });
  }
  const preview = document.querySelector('#dashboard-preview');
  if (preview && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const formatNaira = (amount) => `₦${Math.round(amount).toLocaleString('en-NG')}`;
    const ranges = { collections: [760000, 980000], expenses: [160000, 310000], outstanding: [280000, 470000] };
    const updatePreview = () => {
      Object.entries(ranges).forEach(([name, [min, max]]) => {
        const field = preview.querySelector(`[data-preview-metric="${name}"]`);
        if (field) field.textContent = formatNaira(min + Math.random() * (max - min));
      });
      preview.querySelectorAll('[data-preview-chart] > div').forEach((bar) => {
        bar.style.height = `${28 + Math.random() * 68}%`;
      });
    };
    window.setInterval(updatePreview, 2600);
  }
  const player = document.querySelector('[data-demo-player]');
  if (!player) return;
  const steps = [
    ['1. Set up your workspace', 'Add your business details, customers, and opening records.'],
    ['2. Record sales and payments', 'Create credit sales, issue invoices, and record partial or full payments.'],
    ['3. Track stock and expenses', 'Keep inventory movements and business expenses in the same workspace.'],
    ['4. Read your reports', 'Use balances, collections, debtor aging, and trends to make decisions.'],
  ];
  let current = 0;
  const title = player.querySelector('[data-demo-step-title]');
  const copy = player.querySelector('[data-demo-step-copy]');
  const dots = player.querySelector('[data-demo-dots]');
  steps.forEach((_, index) => { const dot = document.createElement('i'); dot.className = `demo-dot${index === 0 ? ' is-active' : ''}`; dots.appendChild(dot); });
  const render = () => { title.textContent = steps[current][0]; copy.textContent = steps[current][1]; dots.querySelectorAll('.demo-dot').forEach((dot, index) => dot.classList.toggle('is-active', index === current)); };
  player.querySelector('[data-demo-prev]').addEventListener('click', () => { current = (current + steps.length - 1) % steps.length; render(); });
  player.querySelector('[data-demo-next]').addEventListener('click', () => { current = (current + 1) % steps.length; render(); });
  window.setInterval(() => { current = (current + 1) % steps.length; render(); }, 6000);
});

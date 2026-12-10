document.addEventListener('DOMContentLoaded', () => {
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

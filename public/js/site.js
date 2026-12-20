// Painting page: clicking a thumbnail swaps the main photo.
const main = document.querySelector('[data-gallery-main]');
if (main) {
  const img = main.querySelector('img');
  document.querySelectorAll('.thumb').forEach((btn) => {
    btn.addEventListener('click', () => {
      img.src = btn.dataset.full;
      img.alt = btn.dataset.alt;
      img.width = Number(btn.dataset.w);
      img.height = Number(btn.dataset.h);
      main.href = btn.dataset.full;
      document.querySelectorAll('.thumb').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    });
  });
}

// Admin: ask before deleting.
document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (e) => {
    if (!window.confirm(form.dataset.confirm)) e.preventDefault();
  });
});

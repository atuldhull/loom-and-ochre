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

// Admin crop page: draw a box on the photo (mouse or finger); drag inside it to move it.
const stage = document.querySelector('[data-crop]');
if (stage) {
  const box = stage.querySelector('.crop-box');
  const form = document.querySelector('.crop-form');
  const save = form.querySelector('[data-crop-save]');
  let sel = null; // {x, y, w, h} as fractions of the photo
  let drag = null;

  const clamp = (v) => Math.min(1, Math.max(0, v));
  const point = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const draw = () => {
    box.hidden = !sel;
    save.disabled = !sel || sel.w < 0.02 || sel.h < 0.02;
    if (!sel) return;
    Object.assign(box.style, {
      left: `${sel.x * 100}%`, top: `${sel.y * 100}%`, width: `${sel.w * 100}%`, height: `${sel.h * 100}%`,
    });
    for (const k of ['x', 'y', 'w', 'h']) form.elements[k].value = sel[k].toFixed(5);
  };

  stage.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    const p = point(e);
    const inside = sel && p.x > sel.x && p.x < sel.x + sel.w && p.y > sel.y && p.y < sel.y + sel.h;
    drag = inside ? { mode: 'move', start: p, orig: { ...sel } } : { mode: 'draw', start: p };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = point(e);
    if (drag.mode === 'draw') {
      sel = { x: Math.min(p.x, drag.start.x), y: Math.min(p.y, drag.start.y), w: Math.abs(p.x - drag.start.x), h: Math.abs(p.y - drag.start.y) };
    } else {
      const o = drag.orig;
      sel = { ...o, x: clamp(o.x + p.x - drag.start.x), y: clamp(o.y + p.y - drag.start.y) };
      sel.x = Math.min(sel.x, 1 - o.w);
      sel.y = Math.min(sel.y, 1 - o.h);
    }
    draw();
  });
  stage.addEventListener('pointerup', () => { drag = null; });
  form.querySelector('[data-crop-reset]').addEventListener('click', () => { sel = null; draw(); });
}

// Admin: ask before deleting.
document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (e) => {
    if (!window.confirm(form.dataset.confirm)) e.preventDefault();
  });
});

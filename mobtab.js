// Tables on the phone (2026-12-29). A table wider than the screen is shown as cards: one row = one card, every number with its name.
// Nothing is rewritten in the pages: this file only marks the rows (classes and data-l), mob.css draws the cards. The computer keeps tables.
//   • «Таблица / Карточки» above the table switches the look; the choice is remembered for that table;
//   • the column names stay above the cards as a strip of buttons: the same filter and sorting as in the table;
//   • a long list shows 10 rows, then «Показать ещё».
window.MOBT = (() => {
  const mq = matchMedia('screen and (max-width: 900px)'), PHONE = () => mq.matches;
  const KEY = 'mb_view_v1', FIRST = 10, STEP = 20;
  let pref = {}; try { pref = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { pref = {}; }
  const OPEN = new Map(), BODY = new WeakMap(); // rows opened per table (kept over a redraw) · what is watched
  const SKIP = '.upl, .matrix, .small, .mb-no, .gr-cmp, .aichat table, .print-only table, .modal .paper table';
  const txt = th => (th.textContent || '').replace(/[▲▼▾]/g, '').replace(/\s+/g, ' ').trim();
  const label = th => { if (!th.querySelector('small')) return txt(th); const c = th.cloneNode(true); c.querySelectorAll('small').forEach(x => x.remove()); return txt(c) || txt(th); };
  const keyOf = t => (location.hash || '').split('?')[0] + '|' + [...(t.tHead?.rows[0]?.cells || [])].map(txt).join('|');
  // the column a card is named by
  const NAME = [/^клиент(?!ов)/i, /^(товар|наименование|продукт)/i, /^(агент|сотрудник|имя|супервайзер)/i, /^(регион|бренд|марка|файл)/i, /^(день|дата|период|накладная)/i];
  const wide = t => { const box = t.parentElement; return !!box && box.clientWidth > 0 && t.scrollWidth > box.clientWidth * 1.08 + 4; };
  const own = t => t.matches('.xltable'); // already drawn as cards by its page: only «Показать ещё»

  function titleCol(ths, row) {
    const cells = row ? [...row.cells] : [], say = i => cells[i]?.textContent.trim() || '', usable = i => cells[i] && !cells[i].querySelector('input[type=checkbox], select') && say(i) && !/^[—–-]$/.test(say(i));
    const word = i => usable(i) && /\p{L}{2}/u.test(say(i)); // a name, not a number
    for (const re of NAME) { const i = ths.findIndex((th, j) => re.test(txt(th)) && usable(j)); if (i >= 0) return i; }
    const i = ths.findIndex((th, j) => word(j)); return i >= 0 ? i : Math.max(0, ths.findIndex((th, j) => txt(th) !== '№' && usable(j)));
  }
  function mark(t) {
    const ths = [...t.tHead.rows[0].cells], heads = ths.map(label), body = t.tBodies[0];
    const first = [...body.rows].find(r => r.cells.length === ths.length), ti = titleCol(ths, first);
    const cellOf = (td, i) => {
      if (td.dataset.mbDone) return; td.dataset.mbDone = '1';
      const box = td.querySelector('input[type=checkbox]'), s = (td.textContent || '').replace(/\s+/g, ' ').trim(), field = td.querySelector('select, input:not([type=checkbox]), textarea');
      if (heads[i] && heads[i] !== '№') td.dataset.l = heads[i];
      if (i === ti) td.classList.add('mb-t');
      else if (box && !s && i === 0) td.classList.add('mb-c'); // the tick that chooses the row
      else if (heads[i] === '№' || td.classList.contains('rn')) td.classList.add('mb-x0');
      else if (/^[—–-]$/.test(s) && !field && !td.matches('.ed')) td.classList.add('mb-x0'); // «нет значения» takes no place
      else if (!s && !heads[i] && td.querySelector('.lbbar, .meter')) td.classList.add('mb-full');
      else if (!s && !field && !td.querySelector('button, a, img, svg, .meter, .lbbar, i') && !td.matches('.ed')) td.classList.add('mb-x0');
      else if (td.querySelector('button, .btn') && !field) td.classList.add('mb-full', 'mb-act2');
      else if (s.length > 26 || td.querySelector('.mrow, .meter')) td.classList.add('mb-full');
      else if (s.length > 12 || (field && !/^(number)$/.test(field.type) && field.inputMode !== 'decimal' && field.inputMode !== 'numeric' && !td.classList.contains('n')) || td.querySelector('.pill, .lbbar')) td.classList.add('mb-two');
    };
    t.classList.toggle('mb-few', body.rows.length < 6 && !t.querySelector('th.xgx-on, th.fa')); // nothing to filter in five rows
    for (const r of body.rows) if (r.cells.length === ths.length) [...r.cells].forEach(cellOf); else r.classList.add('mb-line');
    const f = t.tFoot;
    if (f) for (const r of f.rows) {
      if (r.cells.length !== ths.length) { r.classList.add('mb-line'); continue; }
      let n = 0; [...r.cells].forEach((td, i) => { const s = td.textContent.trim(); if (heads[i]) td.dataset.l = heads[i]; const named = /^итог/i.test(s); td.classList.toggle('mb-t', named); td.classList.toggle('mb-full', !!td.querySelector('.mrow, .meter')); if (s && !named) n++; });
      r.classList.toggle('mb-x0', !n);
    }
  }
  function page(t, key) {
    const body = t.tBodies[0]; if (!body) return;
    const lim = OPEN.get(key) || FIRST, rows = [...body.rows].filter(r => !r.classList.contains('xgx-h'));
    for (const r of body.rows) if (r.classList.contains('mb-cut') && r.classList.contains('xgx-h')) r.classList.remove('mb-cut');
    const cut = rows.length > lim + 5; // no button for the last few rows
    rows.forEach((r, i) => { const c = cut && i >= lim; if (r.classList.contains('mb-cut') !== c) r.classList.toggle('mb-cut', c); });
    let b = t.nextElementSibling?.classList.contains('mb-moreb') ? t.nextElementSibling : null;
    if (!cut) { b?.remove(); return; }
    if (!b) { b = document.createElement('div'); b.className = 'mb-moreb no-print'; b.innerHTML = '<button type="button" class="btn gray" data-m="1"></button><button type="button" class="btn gray" data-m="all"></button>'; t.after(b); }
    b.onclick = e => { const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return; OPEN.set(key, m === 'all' ? 1e9 : lim + STEP); page(t, key); };
    const left = rows.length - lim; b.children[0].textContent = `Показать ещё ${Math.min(STEP, left)}`; b.children[1].textContent = `Все ${rows.length}`; b.children[1].hidden = left <= STEP;
  }
  function watch(t, key) {
    const body = t.tBodies[0]; if (!body || BODY.has(body)) return;
    let q = 0; const mo = new MutationObserver(() => { if (q) return; q = requestAnimationFrame(() => { q = 0; if (!t.isConnected || t.tBodies[0] !== body) return mo.disconnect(); apply(t, key); mo.takeRecords(); }); });
    BODY.set(body, mo); mo.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  function apply(t, key) {
    const phone = PHONE(), cards = phone && t.dataset.mb === 'c';
    t.classList.toggle('mb-cards', cards); t.parentElement?.classList.toggle('mb-box', phone && (cards || own(t)));
    if (cards) mark(t);
    if (cards || (phone && own(t))) page(t, key);
    else { t.querySelectorAll('.mb-cut').forEach(r => r.classList.remove('mb-cut')); if (t.nextElementSibling?.classList.contains('mb-moreb')) t.nextElementSibling.remove(); }
    BODY.get(t.tBodies[0])?.takeRecords();
  }
  // the switch: inside the Excel bar of the table, or a bar of its own when the table has none
  function button(t) { return PHONE() && t.dataset.mb ? `<button type="button" class="mb-sw" data-mbv="1">${t.dataset.mb === 'c' ? 'Таблица' : 'Карточки'}</button>` : ''; }
  function bar(t) {
    if (t._xgx?.status) { t._xgx.status(); return; }
    const box = t.parentElement; let b = box.previousElementSibling;
    if (!b?.classList.contains('mb-ownbar')) { b = document.createElement('div'); b.className = 'xgx-bar mb-ownbar no-print'; box.before(b); }
    b.innerHTML = `<span class="sp"></span>${button(t)}`; b.onclick = e => { if (e.target.closest('[data-mbv]')) toggle(t); };
  }
  function toggle(t) {
    const key = keyOf(t); t.dataset.mb = t.dataset.mb === 'c' ? 't' : 'c'; pref[key] = t.dataset.mb;
    try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch { /* storage blocked */ }
    apply(t, key); bar(t);
  }
  function scan() {
    if (!PHONE()) return;
    for (const t of document.querySelectorAll('#page table, .modal table, main table')) {
      const body = t.tBodies[0]; if (!body || BODY.has(body) || t.matches(SKIP) || t.closest('.tgprev, .no-mb')) continue;
      if (own(t)) { const key = keyOf(t); watch(t, key); apply(t, key); continue; }
      if (!t.tHead || t.tHead.rows.length !== 1 || !t.offsetWidth) continue; // hidden now: looked at again when it is opened
      const ths = [...t.tHead.rows[0].cells]; if (ths.length < 3 || ths.some(th => th.colSpan > 1)) continue;
      if (!t.dataset.mb && !wide(t)) continue;
      const key = keyOf(t); t.dataset.mb = pref[key] || 'c';
      watch(t, key); apply(t, key); bar(t);
    }
  }
  let q = 0; const later = () => { if (!q) q = requestAnimationFrame(() => { q = 0; scan(); }); };
  const start = () => {
    new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', () => setTimeout(later, 30), true); // «Таблица» of a chart opens a table that was hidden
    mq.addEventListener('change', () => { document.querySelectorAll('table[data-mb], .xltable').forEach(t => { if (t.tBodies[0]) { apply(t, keyOf(t)); if (t.dataset.mb) bar(t); } }); later(); });
    later();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  return { button, toggle, scan };
})();

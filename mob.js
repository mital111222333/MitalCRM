// Phone layer (2026-12-21). Only the phone (≤ 900 px) changes; the computer keeps its sidebar.
//   • bottom bar: 4 sections the person chooses («Настроить панель»), default Пульс · Отчёт · Клиенты · Долги, + «Меню»;
//   • «Меню» opens a sheet: search, recent screens, quick actions (обновить, чаты, синхронизация, тема, профиль, выйти),
//     the branch, every section as a tile, and the panel / menu-order settings — instead of a long drawer;
//   • the top bar keeps only the page title, search, the LINKO freshness button and the account button (the rest is in the sheet);
//   • the bar and the ИИ button step aside while typing (keyboard) and while scrolling down; hub tabs stay under the top bar.
// Loaded before app.js: app.js asks MOB for the bottom tabs and opens MOB.sheet() from «Меню».
(() => {
  const KEY = 'crm_tabbar_v1', N = 4;
  const PHONE = () => matchMedia('(max-width: 900px)').matches;
  const ex = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clean = t => String(t).replace(/^[^\p{L}]+/u, '');

  // icons for sections nova.js has none for (nova's own set is used first)
  const OWN = {
    daily: 'M7 3h10v4H7zM5 5h2m10 0h2v16H5V5M9 12h6m-6 4h4',
    kb: 'M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2zM4 17a2 2 0 0 1 2-2h12M9 7h5',
    agentday: 'M8 4h8l2 2v15H6V6zM9 11h6M9 15h4M10 4V2h4v2',
    cbot: 'M7 3h10v18H7zM10 18h4M10 7h4M10 10h4',
    agentchat: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5',
    rivals: 'M14.5 3 21 9.5M3 21l6-6M8 4l12 12M4 8l4-4M16 20l4-4',
    country: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
    signals: 'M12 4 2.5 20h19zM12 10v4m0 3v.01',
    'i-menu': 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    'i-search': 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm10 3-5-5',
    'i-refresh': 'M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4',
    'i-chat': 'M4 5h16v11H9l-5 4z',
    'i-cloud': 'M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z',
    'i-moon': 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
    'i-user': 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9a7 7 0 0 1 14 0',
    'i-out': 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
    'i-install': 'M12 4v11m0 0-4-4m4 4 4-4M5 20h14',
    'i-sliders': 'M4 7h10m4 0h2M4 17h4m4 0h8M14 5v4M8 15v4',
    'i-sort': 'M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3',
    'i-x': 'M6 6l12 12M18 6 6 18',
    'i-clock': 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  };
  // the computer's left menu gets these too (nova.js draws its icons from the same object)
  if (window.NV_IC) for (const k of ['daily', 'kb', 'agentday', 'agentchat', 'cbot', 'rivals', 'country']) if (!NV_IC[k]) NV_IC[k] = OWN[k];
  const icon = r => (window.NV_IC && NV_IC[r]) || OWN[r] || 'M12 12h.01';
  const svg = (r, cls = 'mb-ic') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${icon(r)}"/></svg>`;

  // short names that fit under an icon of the bottom bar
  const SHORT = { field: 'Пульс', daily: 'Отчёт', kb: 'Клиенты', collect: 'Долги', lxday: 'Заказы', leaders: 'Лидеры', agentday: 'Отчёты', agentchat: 'Переписка', aclients: 'План', abc: 'Рост', ranalytics: 'Аналитика', contracts: 'Договоры', signals: 'Сигналы', atk: 'Задания', pay: 'Зарплата', whstock: 'Склад', cloud: 'Настройки', country: 'Страна', rivals: 'Конкуренты' };

  const menu = () => (typeof MENU !== 'undefined' && Object.keys(MENU).length ? MENU : (window.EXT_MENU || {}));
  const ok = r => (typeof canOpen !== 'function' || canOpen(r)) && !(window.MENU_HIDDEN && MENU_HIDDEN(r));
  const lines = () => Object.entries(menu()).flatMap(([top, g]) => Object.values(g).flat().map(([t, r]) => ({ top: clean(top), t: clean(t), r }))).filter(x => ok(x.r));
  const title = r => { const l = lines().find(x => x.r === r); return SHORT[r] || (l ? l.t.split(' ')[0] : r); };

  const saved = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return Array.isArray(v) ? v : null; } catch { return null; } };
  const save = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage blocked */ } };
  const defaults = () => (typeof me !== 'undefined' && me?.crmRole === 'rop' ? ['country', 'field', 'kb', 'collect'] : ['field', 'daily', 'kb', 'collect']);
  // the chosen four, without screens this person may not open, topped up from the defaults and then the menu order
  function tabs() {
    const all = lines().map(x => x.r), out = [];
    for (const r of [...(saved() || []), ...defaults(), ...all]) if (all.includes(r) && !out.includes(r) && out.length < N) out.push(r);
    return out.map(r => [r, title(r)]);
  }

  // ---------- the «Меню» sheet ----------
  let sheetEl = null;
  const closeSheet = () => { if (!sheetEl) return; const s = sheetEl; sheetEl = null; s.classList.add('out'); document.body.classList.remove('mb-lock'); setTimeout(() => s.remove(), 220); };
  const cur = () => (location.hash.replace('#/', '') || '').split('?')[0];

  function sheet() {
    if (sheetEl) return closeSheet();
    const head = document.querySelector('.tabbar a.on, .sidenav a.on')?.dataset.r || cur();
    const groups = {}; lines().forEach(x => (groups[x.top] = groups[x.top] || []).push(x));
    const recent = (() => { try { return JSON.parse(localStorage.getItem('nv_recent') || '[]'); } catch { return []; } })();
    const names = {}; lines().forEach(x => { names[x.r] = x.t; });
    (window.HUBS || []).forEach(h => h.forEach(([r, t]) => { if (!names[r]) names[r] = clean(t); }));
    const rec = recent.filter(r => r !== cur() && names[r] && ok(r)).slice(0, 5);
    const q = id => document.getElementById(id);
    const cb = q('cloudBadge'), th = q('themeBtn'), ins = q('installBtn'), br = q('branch');
    const cbState = cb ? (cb.className.match(/cb-(\w+)/) || [])[1] || 'off' : '';
    const act = (id, ic, label, extra = '') => `<button type="button" class="mb-act ${extra}" data-a="${id}">${svg(ic)}<span>${ex(label)}</span></button>`;
    const who = typeof me !== 'undefined' && me ? me : { name: '', role: '' };

    const bg = document.createElement('div'); bg.className = 'mb-sheet-bg';
    bg.innerHTML = `<div class="mb-sheet" role="dialog" aria-modal="true" aria-label="Меню">
      <div class="mb-grip" aria-hidden="true"></div>
      <div class="mb-sh-top">
        <button type="button" class="mb-who" data-a="profile"><span class="mb-av">${ex((String(who.name).match(/\p{L}/u) || ['•'])[0].toUpperCase())}</span>
          <span class="mb-who-t"><b>${ex(who.name)}</b><small>${ex(who.role)}${who.branch ? ' · ' + ex(who.branch) : ''}</small></span></button>
        <button type="button" class="mb-x" data-a="close" aria-label="Закрыть">${svg('i-x')}</button>
      </div>
      <button type="button" class="mb-find" data-a="search">${svg('i-search')}<span>Экран, клиент или агент…</span></button>
      <div class="mb-acts">
        ${act('refresh', 'i-refresh', 'Обновить')}
        ${act('chat', 'i-chat', 'Чаты')}
        ${cb ? act('sync', 'i-cloud', cbState === 'ok' ? 'Синхр. ✓' : cbState === 'err' ? 'Синхр. ⚠' : 'Синхр.', 'st-' + cbState) : ''}
        ${th ? act('theme', 'i-moon', /светл/i.test(th.title) ? 'Светлая' : 'Тёмная') : ''}
        ${ins ? act('install', 'i-install', 'Установить') : ''}
        ${act('out', 'i-out', 'Выйти', 'danger')}
      </div>
      ${br ? `<label class="mb-branch"><span>Филиал</span><select id="mbBranch">${[...br.options].map(o => `<option value="${ex(o.value)}"${o.selected ? ' selected' : ''}>${ex(o.text)}</option>`).join('')}</select></label>` : ''}
      ${rec.length ? `<div class="mb-sec">Недавние</div><div class="mb-recent">${rec.map(r => `<a href="#/${r}">${svg('i-clock')}<span>${ex(names[r])}</span></a>`).join('')}</div>` : ''}
      ${Object.entries(groups).map(([g, items]) => `<div class="mb-sec">${ex(g)}</div><div class="mb-grid">${items.map(x =>
        `<a href="#/${x.r}" class="${x.r === head ? 'on' : ''}">${svg(x.r)}<span>${ex(x.t)}</span></a>`).join('')}</div>`).join('')}
      <div class="mb-foot">
        <button type="button" data-a="tabs">${svg('i-sliders')}<span>Настроить нижнюю панель</span></button>
        <button type="button" data-a="order">${svg('i-sort')}<span>Порядок разделов</span></button>
      </div>
    </div>`;
    document.body.appendChild(bg); document.body.classList.add('mb-lock'); sheetEl = bg;
    const sh = bg.firstElementChild;
    bg.addEventListener('click', e => {
      if (e.target === bg) return closeSheet();
      if (e.target.closest('a[href^="#/"]')) return closeSheet();
      const b = e.target.closest('[data-a]'); if (!b) return;
      const a = b.dataset.a, click = id => q(id)?.click();
      if (a === 'close') closeSheet();
      else if (a === 'search') { closeSheet(); setTimeout(() => document.querySelector('.nv-sbtn')?.click(), 60); }
      else if (a === 'refresh') { closeSheet(); window.REFRESH ? REFRESH.run() : click('refreshBtn'); }
      else if (a === 'chat') { closeSheet(); location.hash = '#/chat'; }
      else if (a === 'sync') { closeSheet(); location.hash = '#/cloud'; }
      else if (a === 'theme') { click('themeBtn'); const t = q('themeBtn'); b.querySelector('span').textContent = t && /светл/i.test(t.title) ? 'Светлая' : 'Тёмная'; }
      else if (a === 'install') { closeSheet(); click('installBtn'); }
      else if (a === 'profile') { closeSheet(); click('me'); }
      else if (a === 'out') { if (confirm('Выйти из аккаунта на этом устройстве?')) { closeSheet(); click('out'); } }
      else if (a === 'tabs') { closeSheet(); setTimeout(editTabs, 230); }
      else if (a === 'order') {
        closeSheet(); document.body.classList.add('drawer'); document.getElementById('burger')?.setAttribute('aria-expanded', 'true');
        setTimeout(() => document.getElementById('moEdit')?.click(), 50);
      }
    });
    const mbb = bg.querySelector('#mbBranch');
    if (mbb) mbb.onchange = () => { if (!br) return; br.value = mbb.value; br.dispatchEvent(new Event('change')); closeSheet(); };
    // swipe the sheet down to close it
    let y0 = null, dy = 0;
    sh.addEventListener('touchstart', e => { y0 = sh.scrollTop <= 0 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
    sh.addEventListener('touchmove', e => { if (y0 === null) return; dy = Math.max(0, e.touches[0].clientY - y0); if (dy > 0) sh.style.transform = `translateY(${dy}px)`; }, { passive: true });
    sh.addEventListener('touchend', () => { if (y0 === null) return; y0 = null; sh.style.transform = ''; if (dy > 90) closeSheet(); });
  }

  // ---------- choose the bottom bar ----------
  function editTabs() {
    const all = lines(); let pick = tabs().map(([r]) => r);
    const bg = document.createElement('div'); bg.className = 'mb-sheet-bg';
    bg.innerHTML = `<div class="mb-sheet" role="dialog" aria-modal="true" aria-label="Нижняя панель"><div class="mb-grip" aria-hidden="true"></div>
      <div class="mb-sh-top"><div class="mb-who-t"><b>Нижняя панель</b><small>Выберите ${N} раздела — по порядку нажатия</small></div>
        <button type="button" class="mb-x" data-a="close" aria-label="Закрыть">${svg('i-x')}</button></div>
      <div class="mb-prev"></div><div class="mb-pick"></div>
      <div class="mb-foot"><button type="button" data-a="reset">${svg('i-refresh')}<span>Как было</span></button><button type="button" class="main" data-a="save">Сохранить</button></div></div>`;
    document.body.appendChild(bg); document.body.classList.add('mb-lock');
    const close = () => { bg.classList.add('out'); document.body.classList.remove('mb-lock'); setTimeout(() => bg.remove(), 220); };
    const draw = () => {
      bg.querySelector('.mb-prev').innerHTML = Array.from({ length: N }, (_, i) => pick[i]
        ? `<span>${svg(pick[i])}<small>${ex(title(pick[i]))}</small></span>` : '<span class="empty"><small>—</small></span>').join('') + `<span>${svg('i-menu')}<small>Меню</small></span>`;
      bg.querySelector('.mb-pick').innerHTML = all.map(x => { const i = pick.indexOf(x.r);
        return `<button type="button" data-r="${x.r}" class="${i >= 0 ? 'on' : ''}" aria-pressed="${i >= 0}">${svg(x.r)}<span>${ex(x.t)}<small>${ex(x.top)}</small></span><b>${i >= 0 ? i + 1 : ''}</b></button>`; }).join('');
      bg.querySelector('[data-a="save"]').disabled = pick.length !== N;
    };
    bg.addEventListener('click', e => {
      if (e.target === bg) return close();
      const p = e.target.closest('[data-r]');
      if (p) { const r = p.dataset.r; pick = pick.includes(r) ? pick.filter(x => x !== r) : pick.length < N ? [...pick, r] : pick; if (!pick.includes(r) && pick.length >= N && !p.classList.contains('on')) toast?.(`Можно ${N} раздела — сначала уберите один`); draw(); return; }
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'close') close();
      else if (a === 'reset') { pick = defaults().filter(r => all.some(x => x.r === r)); draw(); }
      else if (a === 'save' && pick.length === N) { save(pick); close(); if (typeof render === 'function') render(); toast?.('Нижняя панель обновлена'); }
    });
    draw();
  }

  // ---------- behaviour ----------
  // «Меню» lights up when the open page is not one of the four
  const markMore = () => setTimeout(() => {
    const more = document.getElementById('tbMore'); if (!more) return;
    more.classList.toggle('on', !document.querySelector('.tabbar a[data-r].on'));
    hubFade();
  }, 0);
  addEventListener('hashchange', () => { closeSheet(); markMore(); });

  // hub tabs: a soft edge shows there are more tabs to the right / left
  function hubFade() {
    const h = document.getElementById('hubtabs'); if (!h) return;
    const set = () => { h.classList.toggle('mb-more-r', h.scrollLeft + h.clientWidth < h.scrollWidth - 4); h.classList.toggle('mb-more-l', h.scrollLeft > 4); };
    if (!h.dataset.mbf) { h.dataset.mbf = '1'; h.addEventListener('scroll', set, { passive: true }); }
    set();
  }

  // typing: the keyboard is up — the bottom bar and the ИИ button hide so they do not sit on the field
  const typing = el => el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|range|file|color)$/.test(el.type)));
  addEventListener('focusin', e => { if (PHONE() && typing(e.target)) document.body.classList.add('mb-kb'); });
  addEventListener('focusout', () => setTimeout(() => { if (!typing(document.activeElement)) document.body.classList.remove('mb-kb'); }, 120));

  // scrolling down: the ИИ button slides away, comes back on the way up
  let lastY = 0;
  addEventListener('scroll', () => {
    if (!PHONE()) return; const y = scrollY;
    if (Math.abs(y - lastY) < 8) return;
    document.body.classList.toggle('mb-down', y > lastY && y > 140); lastY = y;
  }, { passive: true });

  addEventListener('keydown', e => { if (e.key === 'Escape' && sheetEl) closeSheet(); });

  // the frame is redrawn as a whole (app.js render): mark the account button with the sync state, light «Меню»
  addEventListener('DOMContentLoaded', () => {
    const app = document.getElementById('app'); if (!app) return;
    const deco = () => {
      const top = document.querySelector('nav.top'); if (!top) return;
      if (!top.querySelector('#mbMe') && typeof me !== 'undefined' && me) {
        const b = document.createElement('button'); b.id = 'mbMe'; b.type = 'button'; b.setAttribute('aria-label', 'Меню и аккаунт');
        b.innerHTML = `<span>${ex((String(me.name).match(/\p{L}/u) || ['•'])[0].toUpperCase())}</span><i></i>`;
        b.onclick = sheet; top.appendChild(b);
      }
      const cb = document.getElementById('cloudBadge'), m = document.getElementById('mbMe');
      if (m) m.dataset.st = cb ? (cb.className.match(/cb-(\w+)/) || [])[1] || '' : '';
      markMore();
    };
    new MutationObserver(deco).observe(app, { childList: true });
    document.addEventListener('cloud-status', deco); addEventListener('hashchange', deco);
    deco(); // the frame may already be drawn before this page event
  });

  window.MOB = { tabs, sheet, icon, editTabs };
})();

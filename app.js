// Frontend: hash router + menu mirroring LINKO. Add a screen = add a MENU entry + a PAGES function.
const $ = (s, el = document) => el.querySelector(s);
const fmt = n => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const cls = n => (n < 0 ? 'neg' : n > 0 ? 'pos' : '');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let token = localStorage.getItem('token');
// Selected branch ('' = all). Sent as X-Branch (URL-encoded: header values must be ASCII-safe) with every API call.
let branch = '';
try { branch = localStorage.getItem('branch') || ''; } catch { /* storage unavailable */ }

// Current user from /api/me: {name, login, role, branch, perms[]}. The server enforces everything; the UI only hides what would be refused.
let me = null;
const can = p => !!me && me.perms.includes(p);

function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'alert'); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 4000);
}
function signOut() { token = null; me = null; try { localStorage.removeItem('token'); } catch { /* ignore */ } render(); }

async function api(url, opts = {}) {
  let r;
  try { r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Branch': encodeURIComponent(branch) }, body: opts.body && JSON.stringify(opts.body) }); }
  catch (e) { toast('Нет связи с сервером. Запустите start.bat и не закрывайте его окно.'); throw e; } // the server window was closed or never started
  if (r.status === 401) { signOut(); throw new Error('auth'); }
  const data = await r.json();
  if (r.status === 403) toast(data.error || 'Недостаточно прав');
  return data;
}

// route -> permission section. A page needs "<section>.view"; write buttons are hidden (body.ro) without "<section>.edit".
const PAGE_PERM = { country: 'team', audit: 'team', wh: 'stock', whstock: 'stock', whlow: 'stock', whmove: 'stock', whup: 'stock', agents: 'agents', leaders: 'agents', aclients: 'agents', atasks: 'agents', aup: 'agents' };
const DEMO_ROUTES = [];
const canOpen = r => (!DEMO_ROUTES.includes(r) || me?.demo !== false) && (r !== 'cbot' || me?.crmRole !== 'rop') && (!PAGE_PERM[r] || can(PAGE_PERM[r] + '.view')); // «Бот клиентов» — the owner's own; the server checks it too
// РОП runs the whole country: he starts on its overview; everyone else on «Поле» (his agents in the field now), else his own day
const landing = () => (me?.crmRole === 'rop' ? ['country'] : []).concat(['field', 'agents', 'wh']).find(canOpen);
// pages that read only the shared database (not the CRM data of this browser): open even when this device holds another account's data
const GATE_FREE = ['country', 'audit', 'users', 'field', 'reports', 'daily', 'review', 'agentday', 'agentchat', 'cbot'];

// Menu: your own data first (warehouse stock, agents), then the demo sections that mirror the old LINKO menu. top item -> groups -> [title, route]
const MENU = {};
if (window.EXT_MENU) { for (const k of Object.keys(MENU)) delete MENU[k]; Object.assign(MENU, window.EXT_MENU); } // static (serverless) version: its own, shorter menu

const table = (heads, rows) => `<table><thead><tr>${heads.map(([h, n]) => `<th class="${n ? 'n' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
const money = v => `<td class="n ${cls(v)}">${fmt(v)}</td>`;

function modal(html) {
  const bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">${html}</div>`;
  bg.onclick = e => { if (e.target === bg) bg.remove(); }; // a handler returning false would cancel clicks on checkboxes inside
  document.body.appendChild(bg);
  return { el: bg.firstChild, close: () => bg.remove() };
}

const today = () => new Date().toISOString().slice(0, 10);
const dm = d => d.slice(8) + '.' + d.slice(5, 7);
const PAGES = {
  soon: el => el.innerHTML = '<div class="soon">Этот раздел ещё не реализован</div>',
};
Object.assign(PAGES, window.EXT_PAGES); // warehouse and agents pages (wh.js, ag.js)

function profileModal() {
  const m = modal(`<h3>Профиль</h3><p><b>${esc(me.name)}</b> · ${esc(me.login)}<br>Роль: ${esc(me.role)}<br>Филиал: ${esc(me.branch || 'все филиалы')}</p>
    <h4>Сменить пароль</h4><div class="form"><label>Текущий пароль<input id="po" type="password" autocomplete="current-password"></label><label>Новый пароль (минимум 8 символов)<input id="pn" type="password" autocomplete="new-password"></label>
    <label>Повторите новый пароль<input id="pr" type="password" autocomplete="new-password"></label></div><small id="err" class="neg"></small>
    <div class="bar"><span class="spacer"></span><button class="btn gray" id="x">Закрыть</button><button class="btn" id="pwok">Сменить пароль</button></div>`);
  $('#x', m.el).onclick = m.close;
  $('#pwok', m.el).onclick = async () => {
    if ($('#pn', m.el).value !== $('#pr', m.el).value) return $('#err', m.el).textContent = 'Новые пароли не совпадают';
    const d = await api('/api/me/password', { method: 'POST', body: { old: $('#po', m.el).value, new: $('#pn', m.el).value } });
    if (d.error) return $('#err', m.el).textContent = d.error;
    m.close(); toast('Пароль изменён. Другие устройства выйдут из системы.');
  };
}

function render() {
  const app = $('#app');
  if (!token || !me) {
    app.innerHTML = `<form class="login"><h3>Вход</h3><input name="login" placeholder="Логин или почта" autocomplete="username" autofocus><input name="password" type="password" placeholder="Пароль" autocomplete="current-password"><button class="btn">Войти</button><small id="err" class="neg" role="alert"></small></form>`;
    $('form').onsubmit = async e => {
      e.preventDefault();
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: e.target.login.value, password: e.target.password.value }) });
      const d = await r.json();
      if (!d.token) return $('#err').textContent = d.error;
      token = d.token; me = d.user; try { localStorage.setItem('token', token); } catch { /* ignore */ }
      if (me.branch) branch = ''; // a locked user is always scoped by the server
      location.hash = '#/' + (landing() || 'home'); render();
    };
    return;
  }
  // left sidebar (computer) / drawer + bottom tab bar (phone)
  const sections = Object.entries(MENU).map(([top, groups]) => {
    const items = Object.values(groups).flat().filter(([, r]) => canOpen(r) && !(window.MENU_HIDDEN && MENU_HIDDEN(r)));
    return items.length ? `<div class="sgrp"><div class="sh">${esc(top.replace(/^[^\p{L}]+/u, ''))}</div>${items.map(([t, r]) => `<a href="#/${r}" data-r="${r}">${esc(t.replace(/^[^\p{L}]+/u, ''))}</a>`).join('')}</div>` : '';
  }).join('');
  const ICON = {
    up: '<path d="M12 16V4m0 0-5 5m5-5 5 5M5 20h14"/>',
    rday: '<path d="M4 20V10m6 10V4m6 16v-7m4 7H2"/>',
    leaders: '<path d="M8 21h8m-4-4v4m-6-17h12v5a6 6 0 0 1-12 0zM6 6H3a3 3 0 0 0 3 4m12-4h3a3 3 0 0 1-3 4"/>',
    amap: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zm0 0v14m6-12v14"/>',
    more: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    field: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
    collect: '<path d="M12 3v18M16.5 7.5C16.5 5.6 14.5 5 12 5S7.5 5.8 7.5 8s2 3 4.5 3.5 4.5 1.3 4.5 3.5-2 3-4.5 3-4.5-.6-4.5-2.5"/>',
    lxday: '<path d="M6 6h15l-2 8H7zM6 6 5 3H2M9 20a1 1 0 1 0 0-.1M18 20a1 1 0 1 0 0-.1"/>',
    agents: '<path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 10a7 7 0 0 1 14 0m1-10a3 3 0 1 0 0-6m2 16h3a6 6 0 0 0-4-5.6"/>',
  };
  // phone bottom bar: the four screens chosen in «Меню → Панель» (mob.js), else the old set
  const tab = (r, t) => `<a href="#/${r}" data-r="${r}"><svg viewBox="0 0 24 24" aria-hidden="true">${window.MOB ? `<path d="${MOB.icon(r)}"/>` : ICON[r]}</svg><span>${esc(t)}</span></a>`;
  const TABS = window.MOB ? MOB.tabs() : [['field', 'Пульс'], ['lxday', 'Заказы'], ['collect', 'Долги'], ['leaders', 'Лидеры']];
  const MORE = window.MOB ? '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>' : ICON.more;
  app.innerHTML = `<aside class="side" id="side" aria-label="Разделы"><a class="brandmark" href="#/${landing() || 'home'}"><b>mital</b><span>CRM супервайзера</span></a><nav class="sidenav">${sections}</nav></aside>
    <div class="shell"><nav class="top"><button class="burger" id="burger" aria-label="Меню" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON.more}</svg></button><a class="logo" href="#/${landing() || 'home'}">mital</a><span class="crumb" id="crumb"></span><span class="spacer"></span>
    ${me.branch ? `<span class="branchlock" title="Ваш доступ ограничен этим филиалом">Филиал: ${esc(me.branch)}</span>` : '<select id="branch" class="branch" title="Филиал" aria-label="Филиал"><option value="">Все филиалы</option></select>'}
        <span class="user" id="me" title="Профиль и смена пароля">${esc(me.name)}<span class="role"> · ${esc(me.role)}</span></span><span class="user" id="out">Выйти</span></nav><div class="hubwrap"><nav class="tabs no-print" id="hubtabs" aria-label="Вкладки раздела" hidden></nav></div><main id="page"></main></div>
    <nav class="tabbar" aria-label="Быстрые разделы">${TABS.map(([r, t]) => tab(r, t)).join('')}<a href="#" id="tbMore" aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true">${MORE}</svg><span>${window.MOB ? 'Меню' : 'Ещё'}</span></a></nav>
    <div class="scrim" id="scrim"></div>`;
  const burger = $('#burger'), side = $('#side');
  const setOpen = open => { document.body.classList.toggle('drawer', open); burger.setAttribute('aria-expanded', open); };
  burger.onclick = () => setOpen(!document.body.classList.contains('drawer'));
  $('#tbMore').onclick = e => { e.preventDefault(); if (window.MOB) { setOpen(false); MOB.sheet(); } else setOpen(!document.body.classList.contains('drawer')); };
  $('#scrim').onclick = () => setOpen(false);
  side.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setOpen(false)));
  $('#me').onclick = profileModal;
  $('#out').onclick = async () => { try { await api('/api/logout', { method: 'POST', body: {} }); } catch { /* already signed out */ } signOut(); };
  if (!me.branch) api('/api/branches').then(list => {
    const sel = $('#branch'); if (!sel || !Array.isArray(list)) return;
    sel.innerHTML = `<option value="">Все филиалы</option>${list.map(n => `<option ${n === branch ? 'selected' : ''}>${esc(n)}</option>`).join('')}`;
    if (branch && !list.includes(branch)) { branch = ''; try { localStorage.removeItem('branch'); } catch { /* ignore */ } }
    sel.onchange = () => { branch = sel.value; try { localStorage.setItem('branch', branch); } catch { /* ignore */ } route(); };
  }).catch(() => {});
  route();
}
function route() {
  const el = $('#page'); if (!el) return;
  if (!location.hash.replace('#/', '') && landing()) history.replaceState(null, '', '#/' + landing()); // the start page shows in the address and the menu
  const name = (location.hash.replace('#/', '') || 'field').split('?')[0]; // #/kb?c=… — the part after «?» is the page's own address
  const hub = (window.HUBS || []).find(h => h.some(x => x[0] === name)), inMenu = r => !!document.querySelector(`.sidenav a[data-r="${r}"]`);
  const head = hub ? (inMenu(name) ? name : (hub.find(x => inMenu(x[0])) || hub[0])[0]) : name; // the menu line this page belongs to
  document.querySelectorAll('.sidenav a, .tabbar a[data-r]').forEach(x => x.classList.toggle('on', x.dataset.r === head || x.dataset.r === name));
  window.MOB?.light();
  const cur = document.querySelector(`.sidenav a[data-r="${head}"]`), cr = document.getElementById('crumb');
  if (cr) cr.textContent = cur ? cur.textContent : '';
  const ht = document.getElementById('hubtabs');
  if (ht) { const tabs = hub ? hub.filter(x => canOpen(x[0])) : []; ht.hidden = tabs.length < 2; ht.innerHTML = tabs.map(([r, t]) => `<a href="#/${r}" class="${r === name ? 'on' : ''}">${esc(t)}</a>`).join(''); const on = ht.querySelector('.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'center' }); }
  if (route.last !== name) { route.last = name; window.scrollTo(0, 0); }
  document.body.classList.toggle('ro', !!PAGE_PERM[name] && !can(PAGE_PERM[name] + '.edit'));
  if (!canOpen(name)) {
    const to = landing();
    if (to && to !== name) { location.hash = '#/' + to; return; }
    el.innerHTML = '<div class="soon">Для вашей роли нет доступных разделов. Обратитесь к администратору.</div>'; return;
  }
  // the CRM data in this browser is shown only to the account it belongs to (cloud.js → CLOUD.gate); agents never see it
  const g = GATE_FREE.includes(name) && window.CLOUD?.gate?.() !== 'agent' ? null : window.CLOUD?.gate?.();
  document.body.classList.toggle('gated', !!g && g !== 'wait');
  if (g) return gatePage(el, g);
  (PAGES[name] || PAGES.soon)(el);
}
function gatePage(el, g) {
  if (g === 'wait') { el.innerHTML = '<div class="soon">Загрузка…</div>'; CRMLocal.ready.then(() => route()); return; }
  if (g === 'agent' && navigator.onLine !== false) { el.innerHTML = '<div class="soon">Открываю ваш кабинет…</div>'; location.replace('me.html'); return; } // the agent's own page
  const out = '<button class="btn gray" id="gOut" type="button">Выйти из аккаунта</button>';
  el.innerHTML = g === 'agent'
    ? `<div class="empty-state"><h3>Здравствуйте, ${esc(me?.name || '')}!</h3><p>Ваш кабинет откроется, когда появится интернет.<br>
        Или откройте его в Telegram: кнопка <b>«📱 Мой кабинет»</b> в боте руководителя.</p><div class="bar" style="justify-content:center"><a class="btn" href="me.html">Открыть кабинет</a>${out}</div></div>`
    : `<div class="empty-state"><h3>На этом устройстве данные другого аккаунта</h3><p>Чтобы не перепутать и не показать чужие данные, CRM здесь закрыта.<br>
        Если это ваше устройство, очистите его — ваши данные загрузятся из базы, а данные того аккаунта останутся у него в базе.</p>
        <div class="bar" style="justify-content:center"><button class="btn" id="gTake" type="button">Очистить устройство и загрузить мои данные</button>${out}</div><p class="neg" id="gErr" role="alert"></p></div>`;
  $('#gOut', el).onclick = async () => { try { await api('/api/logout', { method: 'POST', body: {} }); } catch { /* already signed out */ } signOut(); };
  const take = $('#gTake', el);
  if (take) take.onclick = async () => {
    if (!confirm('Удалить с этого устройства данные другого аккаунта и загрузить ваши из базы? В базе его данные останутся.')) return;
    take.disabled = true;
    try { await CLOUD.takeDevice(); route(); } catch (e) { $('#gErr', el).textContent = e.message || String(e); take.disabled = false; }
  };
}
// a device joins its owner a moment after start (cloud.js «claim»): a closed page opens by itself when that happens
document.addEventListener('cloud-status', () => { if (document.body.classList.contains('gated') && !window.CLOUD?.gate?.()) route(); });
window.onhashchange = route;

(async function boot() {
  if (token) {
    try { const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + token } }); me = r.ok ? await r.json() : null; } catch { me = null; }
    if (!me) { token = null; try { localStorage.removeItem('token'); } catch { /* ignore */ } } else if (me.branch) branch = '';
  }
  render();
})();

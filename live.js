// Live data: the open CRM takes what is new by itself every 30 seconds — «🔄 Обновить» is no longer needed.
// 1) the cloud copy: changes made on another device (GitHub answers a tiny 304 when nothing changed — it does not count towards the limit);
// 2) the files of the Google auto-loader (stock, client balance, the 30-minute sections) — the same 304 when unchanged;
// 3) today's orders, goods, payments, returns, refusals, debts, agents' day and order statuses straight from LINKO
//    (sections marked "live" in linko-jobs.json): LINKO lets the browser ask it directly, so this needs neither GitHub
//    nor the Google script and its daily limits. These rows stay in this device's memory and are never sent to the cloud,
//    so devices cannot get into a «choose a version» conflict over them. Needs the LINKO key on the device: the computer
//    gets it from the «⚡ В MITAL CRM» bookmark, a phone from the link / QR code in «Синхронизация и настройки».
// The page is redrawn only when something new came, never while you type, have a window open or touched the page
// in the last 8 seconds, or listen to a voice message; it is drawn aside and swapped in whole, so it does not blink and keeps its scroll.
window.LIVE = (() => {
  const EVERY = 30000, QUIET = 8000, STALE = 10 * 60000, API = 'https://mital.linko.uz/ru/api/v1/';
  let lastUse = 0, running = false, drawing = false, owed = false, err = '', okAt = 0, timer = null;
  for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(e, () => { lastUse = Date.now(); }, { passive: true, capture: true });

  const key = () => { try { return localStorage.getItem('crm_linko_key') || ''; } catch { return ''; } };
  const busyUser = () => {
    const ae = document.activeElement;
    return !!((ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) || document.querySelector('.modal-bg, dialog[open], #cloudConflict')
      || String(window.getSelection?.() || '') || Date.now() - lastUse < QUIET);
  };

  // 23.12: a voice is being listened to — playing, paused halfway or still downloading. A redraw removes the player and the
  // person had to start from the beginning, so it waits. Only the redraw: the data itself keeps loading (not in busyUser).
  const listening = (root = document) => !!root.querySelector('[data-rpv].busy')
    || [...root.querySelectorAll('audio, video')].some(m => !m.ended && (!m.paused || m.currentTime > 0));

  // one LINKO API answer; LINKO's "next" links may say http:// — the browser would block them on this https page
  async function api(path) {
    const k = key(); if (!k) throw new Error('нет ключа LINKO на этом устройстве');
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 20000);
    try {
      let r;
      try { r = await fetch((/^https?:/.test(path) ? path : API + path).replace(/^http:\/\//, 'https://'), { headers: { Authorization: 'Token ' + k }, cache: 'no-store', signal: ac.signal }); }
      catch (e) { throw new Error(e.name === 'AbortError' ? 'LINKO не ответил за 20 с' : 'нет связи с LINKO'); }
      if (r.status === 401) throw Object.assign(new Error('LINKO не принял ключ — нажмите закладку «⚡ В MITAL CRM» в LINKO'), { auth: true });
      if (!r.ok) throw new Error('LINKO ответил ' + r.status);
      return await r.json();
    } finally { clearTimeout(tm); }
  }
  async function rows(path) {
    let out = [], next = path, n = 0;
    while (next && n++ < 40) {
      const j = await api(next);
      if (Array.isArray(j)) { out = out.concat(j); next = null; } else if (j && Array.isArray(j.results)) { out = out.concat(j.results); next = j.next || null; } else { out.push(j); next = null; }
    }
    return out;
  }

  // the client balance of the plan period (the LINKO page «Статистика → Клиенты»), straight from LINKO every 30 seconds.
  // Kept in memory only (LIVE.bal), never in the synced state: the 5-minute auto-loader still writes the official balance.
  // Every client whose numbers moved since the previous check gets an entry in LIVE.feed (who paid / bought / returned, and when).
  let bal = null, balErr = '';
  const feed = [];
  const BALQ = 'only_out_stock=False&is_only_delivered=False&last_status=False&exclude_closed_clients=false&only_payment_with_invoice=false';
  const BALF = ['sold', 'ret', 'paid', 'oin', 'oout'];
  async function pullBal(day) {
    const from = window.PLAN ? PLAN.from(day) : day.slice(0, 8) + '01', at = new Date().toISOString();
    const list = await rows(`stats/client_balances_expanded/?${BALQ}&begin_date=${from}&end_date=${day}&page=1&page_size=500`);
    const cur = c => { const o = {}; for (const x of c.currencies || []) o[String(x.name || '').toUpperCase()] = { b0: +x.begin_balance || 0, sold: +x.order || 0, ret: +x.order_return || 0, paid: +x.payment || 0, oin: +x.none_type_plus || 0, oout: +x.none_type_minus || 0, b1: +x.end_balance || 0 }; return o; };
    const rs = list.filter(c => c && typeof c === 'object' && 'currencies' in c).map(c => ({ no: c.client_id ?? c.id, id: c.id, name: String(c.name || '').trim(), cur: cur(c) }));
    const s = JSON.stringify(rs);
    if (bal && bal.s === s && bal.from === from) { bal.at = at; return false; }
    if (bal && bal.from === from) { // what moved since the previous check
      const was = new Map(bal.rows.map(r => [r.id, r]));
      for (const r of rs) for (const [k, v] of Object.entries(r.cur)) {
        const p = was.get(r.id)?.cur[k] || { sold: 0, ret: 0, paid: 0, oin: 0, oout: 0, b1: 0 }, d = {};
        for (const f of BALF) if (Math.abs(v[f] - p[f]) >= 0.005) d[f] = v[f] - p[f];
        if (Object.keys(d).length) feed.unshift({ at, no: r.no, name: r.name, cur: k, d, b1: v.b1, was: p.b1 });
      }
      feed.splice(300);
    } else feed.length = 0; // first check or a new plan period: nothing to compare with
    bal = { at, from, to: day, rows: rs, s };
    return true;
  }

  // the balance and today's sections at the same time; true when anything new came
  async function pull() {
    if (!key()) return false;
    const [j, b] = await Promise.allSettled([pullJobs(), pullBal(UI.localDate(Date.now()))]);
    if (b.status === 'rejected') balErr = String(b.reason?.message || b.reason); else balErr = '';
    if (j.status === 'rejected') throw j.reason;
    return j.value || (b.status === 'fulfilled' && b.value);
  }

  // today's live sections, all at once; a section that failed keeps its previous live rows
  async function pullJobs() {
    const jobs = (await LX.load()).filter(j => j.live), day = UI.localDate(Date.now()), at = new Date().toISOString();
    if (!jobs.length) return false;
    const prev = LX.live && LX.live.day === day ? LX.live : null, data = {}, date = {}, src = {};
    const res = await Promise.allSettled(jobs.map(j => rows(LX.fill(j.path, day, day))));
    let auth = null, fails = 0;
    jobs.forEach((j, i) => {
      if (typeof j.live === 'string') date[j.id] = j.live;
      src[j.id] = j.every && j.every < 30 ? 'fast' : 'extra';
      const r = res[i];
      if (r.status === 'fulfilled') data[j.id] = r.value.map(x => LX.pick(x, j.pick));
      else { fails++; if (r.reason?.auth) auth = r.reason; if (prev?.data[j.id]) data[j.id] = prev.data[j.id]; }
    });
    if (auth || fails === jobs.length) { err = String((auth || res.find(r => r.status === 'rejected').reason).message); return false; }
    err = fails ? `LINKO не отдал ${fails} из ${jobs.length} разделов` : ''; okAt = Date.now();
    const s = JSON.stringify(data);
    if (prev && prev.s === s) { prev.at = at; return false; } // nothing new: only the time of the check moves
    LX.live = { v: (LX.live?.v || 0) + 1, at, day, data, date, src, s };
    LX.cache = null; if (window.VZ) VZ._refs = null;
    return true;
  }

  // ---------- redraw: the page is drawn into a hidden copy next to the old one and swapped in when it has settled ----------
  const scrolls = root => [...root.querySelectorAll('*')].map((e, i) => [i, e.scrollTop, e.scrollLeft]).filter(x => x[1] || x[2]);
  // «Пульс» (field.js) shows no LINKO live data and refreshes itself; rebuilding it reloads it from scratch,
  // the page is short while loading, so the person reading an agent's day was thrown to the top. The same for the agents'
  // reports and the agents' chat (agentday.js, agentchat.js)
  const SELF = /^#\/(field|reports|agentday|agentchat|cbot)(\?|$)/;
  async function redraw() {
    if (SELF.test(location.hash)) { owed = false; return; }
    if (busyUser() || listening() || drawing) { owed = true; return; }
    const old = document.getElementById('page');
    if (!old || typeof route !== 'function') return;
    owed = false; drawing = true;
    const keep = scrolls(old), y = scrollY, fresh = old.cloneNode(false);
    // the same width as the page, so tables and charts measure themselves right
    fresh.style.cssText += `;position:absolute;left:-300vw;top:0;width:${old.getBoundingClientRect().width}px;visibility:hidden;pointer-events:none`;
    old.id = 'page-old'; fresh.id = 'page';
    old.parentNode.insertBefore(fresh, old); // before the old one: a lookup by id finds the new page first
    try {
      const done = new Promise(res => {
        let q = null;
        const fin = () => { clearTimeout(t); clearTimeout(q); mo.disconnect(); res(); };
        const t = setTimeout(fin, 6000), mo = new MutationObserver(() => { clearTimeout(q); q = setTimeout(fin, 300); });
        mo.observe(fresh, { childList: true, subtree: true, characterData: true });
        q = setTimeout(fin, 600);
      });
      try { route(); } catch (e) { console.warn('live redraw', e); }
      await done;
      if (!old.isConnected || !fresh.isConnected) { fresh.remove(); if (old.isConnected) old.id = 'page'; return; }
      if (listening(old)) { fresh.remove(); old.id = 'page'; owed = true; return; } // «play» was pressed while the copy was being drawn
      for (const p of ['position', 'left', 'top', 'width', 'visibility', 'pointerEvents']) fresh.style[p] = '';
      old.remove();
      scrollTo(scrollX, y);
      const all = [...fresh.querySelectorAll('*')];
      for (const [i, t, l] of keep) if (all[i]) { all[i].scrollTop = t; all[i].scrollLeft = l; }
      dispatchEvent(new Event('crm:refresh'));
    } finally { drawing = false; }
  }

  // ---------- one check ----------
  async function tick() {
    if (running || document.visibilityState !== 'visible' || !window.CRMLocal) return;
    running = true; let changed = false;
    try {
      await CRMLocal.ready;
      const idle = !busyUser(), st = window.CLOUD?.on() ? CLOUD.status() : null;
      // the cloud copy first: when another device already loaded the new LINKO file, this one takes it from there instead of loading it again
      if (st && idle && !st.dirty && st.status !== 'conflict' && st.status !== 'error') await CLOUD.sync({ quiet: true });
      if (st && idle && CLOUD.status().status !== 'conflict' && window.LINKO_AUTO) { LINKO_AUTO.lastTry = 0; changed = (await LINKO_AUTO.check({ quiet: true })) || changed; }
      try { changed = (await pull()) || changed; } catch (e) { err = String(e.message || e); }
      if (window.VZ?.refresh && /^#\/visits/.test(location.hash)) changed = (await VZ.refresh()) || changed;
    } catch (e) { console.warn('live', e); }
    finally { running = false; paint(); }
    if (changed || owed) redraw();
  }
  addEventListener('crm:adopted', () => { owed = true; });

  // ---------- the top-bar button shows how fresh the LINKO data is ----------
  const hm = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : ''; };
  function paint() {
    const b = document.getElementById('refreshBtn'); if (!b || b.disabled || !window.CRMLocal?.engine) return;
    const la = CRMLocal.ext().linkoAuto || {}, files = LX.payAt?.() || la.importedAt || '', live = okAt && Date.now() - okAt < 3 * EVERY;
    const h = new Date().getHours(), work = h >= 7 && h <= 22, fileAge = files ? Date.now() - Date.parse(files) : Infinity;
    const state = live ? (err ? 'warn' : 'ok') : !work ? 'ok' : fileAge > STALE || la.error ? 'bad' : 'warn';
    b.classList.remove('lv-ok', 'lv-warn', 'lv-bad'); b.classList.add('lv-' + state);
    b.querySelector('.rt').textContent = live ? 'LINKO · сейчас' : files ? 'LINKO ' + hm(files) : 'Обновить';
    b.title = (live ? `Сегодняшние заказы, оплаты, долги, возвраты и работа агентов — прямо из LINKO, проверено в ${hm(okAt)}, дальше каждые 30 секунд.`
      : key() ? `Прямо из LINKO сейчас не получается: ${err || 'ещё не проверено'}.` : 'На этом устройстве нет ключа LINKO — данные приходят из автозагрузки раз в 5 минут. Телефон: откройте ссылку или QR-код из «Синхронизация и настройки».')
      + `\nОстатки и баланс клиентов (автозагрузка): ${hm(la.importedAt) || 'нет данных'}${la.error ? ' — ошибка: ' + la.error : ''}\nНажмите, чтобы обновить всё прямо сейчас.`;
  }

  const start = () => { clearInterval(timer); timer = setInterval(tick, EVERY); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { tick(); start(); } });
  addEventListener('load', () => { setTimeout(tick, 6000); start(); setInterval(() => { paint(); if (owed && !busyUser() && !listening()) redraw(); }, 5000); });

  return { tick, pull, api, rows, key, paint, redraw, listening, bal: () => bal, feed: () => feed, balErr: () => balErr, status: () => ({ okAt, err, live: LX.live, balAt: bal?.at, balErr }) };
})();

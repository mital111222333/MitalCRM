// Client card (click any client name): debt, plan, day-by-day history, tasks, notes and promises to pay,
// one-tap call / message to the agent / new task. Notes live in the synced state (ext.notes) and are seen by the AI.
window.EXT_PAGES = window.EXT_PAGES || {};

const NOTES = {
  all: () => (CRMLocal.ext().notes ||= {}),
  of: name => (NOTES.all()[name] || []).slice().sort((a, b) => (b.at || '').localeCompare(a.at || '')),
  add(name, n) { (NOTES.all()[name] ||= []).push({ at: new Date().toISOString(), ...n }); CRMLocal.touch(); },
  del(name, at) { const a = NOTES.all()[name] || []; NOTES.all()[name] = a.filter(x => x.at !== at); CRMLocal.touch(); },
  // promises to pay with their state: kept (a payment came after the note), overdue, today, future
  promises(d) {
    const t0 = REP.today(), byName = new Map(d.clients.map(c => [c.name, c])), out = [];
    for (const [name, list] of Object.entries(NOTES.all())) for (const n of list) {
      if (!n.promise) continue;
      const c = byName.get(name), made = (n.at || '').slice(0, 10);
      const kept = !!(c && c.lastPay && c.lastPay > made); // a payment arrived after the promise was written down
      out.push({ client: name, agent: c?.agent || '', debt: c?.debt || 0, date: n.promise, sum: n.sum || 0, text: n.text || '', at: n.at, status: kept ? 'kept' : n.promise < t0 ? 'overdue' : n.promise === t0 ? 'today' : 'future' });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  },
};

const CARD = {
  // one point per day (the latest upload of the day): balance and what was sold / paid that day
  history(S, name) {
    const ups = S.ag.uploads.slice().sort((a, b) => (a.taken_at < b.taken_at ? -1 : a.taken_at > b.taken_at ? 1 : a.id - b.id));
    const byDay = new Map(); for (const u of ups) byDay.set(u.period_from + '|' + u.taken_at, u);
    const pts = [], prevPer = new Map();
    for (const u of [...byDay.values()].sort((a, b) => (a.taken_at < b.taken_at ? -1 : 1))) {
      const r = u.rows.find(x => x.client === name); if (!r) continue;
      const p = prevPer.get(u.period_from);
      pts.push({ date: u.taken_at, b1: r.b1, sold: r.sold, paid: r.paid, ds: p ? r.sold - p.sold : r.sold, dp: p ? r.paid - p.paid : r.paid, first: !p });
      prevPer.set(u.period_from, r);
    }
    return pts;
  },

  // ---------- заказы клиента и договорённые сроки оплаты ----------
  // Откуда срок: «договорённость» — график, который вы записали на заказе (кнопка «📅 Срок», как в «Накладных»);
  // если не записан — стандартный график клиента (свой / договор / общий из «Рассрочки»). Что оплачено — считается от долга клиента:
  // оплаты закрывают самые старые заказы, долг лежит на самых новых (так же считает автозагрузка для напоминаний агентам).
  showPaid: true, tab: '',

  // ---------- период для «Оплаты» и «Накладные»: этот, прошлый, 3/6/12 месяцев или свои даты ----------
  // Текущий период берётся из уже загруженных данных LINKO, прошлые — прямо из LINKO по месяцам (кусок загружается один раз за сеанс).
  per: { mode: 'cur' }, xc: new Map(), opened: new Set(), q: '',
  addMonths(d, n) { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, dd, 12)).toISOString().slice(0, 10); },
  span() {
    const s = (typeof LX !== 'undefined' && LX.st()) || {}, today = UI.localDate(Date.now()), cf = s.from || today, p = CARD.per;
    const r = { cur: [cf, today], prev: [CARD.addMonths(cf, -1), CARD.addDays(cf, -1)], m3: [CARD.addMonths(cf, -2), today], m6: [CARD.addMonths(cf, -5), today], m12: [CARD.addMonths(cf, -11), today] }[p.mode] || [p.from || cf, p.to || today];
    return { from: r[0] <= r[1] ? r[0] : r[1], to: r[0] <= r[1] ? r[1] : r[0], cf };
  },
  chunk(from, to) {
    const key = from + '|' + to; if (CARD.xc.has(key)) return CARD.xc.get(key);
    const job = { busy: true };
    // one month after another, not all at once: LINKO answers each in pages and should not get a dozen loads together
    job.p = CARD._q = (CARD._q || Promise.resolve()).catch(() => {}).then(() => LX.rowsOf(['orders', 'items', 'pays'], from, to)).then(([o, i, p]) => {
      const M = LX.model(), inCur = r => !r['currency.name'] || r['currency.name'] === M.cur;
      const O = o.filter(x => inCur(x) && !LX.dead(x.status)), byId = new Map(O.map(x => [x.id, x]));
      Object.assign(job, { ords: LX.mapOrds(O), lines: LX.mapLines(i.filter(x => inCur(x) && byId.has(x.order_id)), byId), pays: LX.mapPays(p, M.payCur).payments, busy: false });
    }, e => Object.assign(job, { err: e?.message || String(e), busy: false }));
    CARD.xc.set(key, job); return job;
  },
  // orders, goods and payments of one client over the chosen span; {busy} while LINKO is answering (done() is called after)
  data(name, k, done) {
    const { from, to, cf } = CARD.span(), M = LX.model(), same = x => LX.norm(x) === k, parts = [];
    for (let a = from; a < cf && a <= to;) { const b = [CARD.addDays(CARD.addMonths(a, 1), -1), to, CARD.addDays(cf, -1)].sort()[0]; parts.push({ a, b, j: CARD.chunk(a, b) }); a = CARD.addDays(b, 1); }
    const pend = parts.filter(x => x.j.busy);
    if (pend.length) { Promise.all(pend.map(x => x.j.p)).then(done); return { busy: true, n: parts.length }; }
    const inR = x => x.date >= from && x.date <= to, now = x => x.date >= cf;
    const ords = [...parts.flatMap(x => x.j.ords || []), ...M.ords.filter(now)].filter(o => same(o.client) && inR(o));
    const ids = new Set(ords.map(o => String(o.id)));
    const lines = [...parts.flatMap(x => x.j.lines || []), ...M.lines.filter(now)].filter(l => ids.has(String(l.order)));
    const pays = [...parts.flatMap(x => x.j.pays || []), ...M.payments.filter(now)].filter(p => same(p.client) && inR(p));
    // card / bank payments of past periods: LINKO keeps them out of the transactions; the period's final balance («Оплачено») shows them
    const ups = CRMLocal.engine.getState().ag.uploads || [];
    for (const x of parts) {
      if (x.j.err) continue;
      const last = ups.filter(u => u.period_from === x.a && u.period_to === x.b).sort((u, v) => (u.taken_at < v.taken_at ? -1 : 1)).pop();
      const r = last && (last.rows || []).find(rr => LX.norm(rr.client) === k); if (!r) continue;
      const tx = pays.filter(p => p.date >= x.a && p.date <= x.b).reduce((s, p) => s + p.amount, 0), extra = (r.paid || 0) - tx;
      if (extra > 0.005) pays.push({ date: x.b, time: '', amount: Math.round(extra * 100) / 100, ptype: 'card', client: name, by: '', bal: true });
    }
    return { from, to, cf, ords, lines, pays, err: parts.find(x => x.j.err)?.j.err || '' };
  },
  perBar(extra = '') {
    const p = CARD.per, s = CARD.span();
    return `<div class="bar" style="margin:0 0 10px;flex-wrap:wrap;gap:6px">${[['cur', 'Этот период'], ['prev', 'Прошлый период'], ['m3', '3 месяца'], ['m6', '6 месяцев'], ['m12', '12 месяцев'], ['custom', 'Свои даты']].map(([k, n]) => `<button type="button" class="btn sm ${p.mode === k ? '' : 'gray'}" data-per="${k}">${n}</button>`).join('')}
      ${p.mode === 'custom' ? `<input type="date" id="cpF" value="${s.from}" aria-label="С"> — <input type="date" id="cpT" value="${s.to}" aria-label="По">` : `<span class="mut" style="font-size:12px">${UI.dateRu(s.from)} — ${UI.dateRu(s.to)}</span>`}<span class="spacer"></span>${extra}</div>`;
  },
  // chart points: by day up to 45 days, by week up to 4 months, then by month
  groups(from, to, rows) {
    const n = CARD.diffDays(from, to) + 1, unit = n <= 45 ? 'd' : n <= 125 ? 'w' : 'm';
    const keyOf = d => (unit === 'd' ? d : unit === 'm' ? d.slice(0, 7) : CARD.addDays(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7)));
    const MON = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    const lab = k => (unit === 'd' ? UI.dm(k) : unit === 'm' ? MON[Number(k.slice(5, 7)) - 1] + ' ' + k.slice(2, 4) : 'с ' + UI.dm(k));
    const keys = []; for (let d = from; d <= to; d = CARD.addDays(d, 1)) { const k = keyOf(d); if (keys[keys.length - 1] !== k) keys.push(k); }
    const m = new Map(keys.map(k => [k, [0, 0]])); for (const r of rows) { const g = m.get(keyOf(r.d)); if (g) g[r.i] += r.v; }
    return { unit, pts: keys.map(k => ({ label: lab(k), values: m.get(k).map(v => Math.max(0, Math.round(v * 100) / 100)) })) };
  },
  r2: v => Math.round((v || 0) * 100) / 100,
  addDays(d, n) { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); },
  diffDays: (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5),
  async load(name, c) {
    const ctx = { name, k: typeof LX !== 'undefined' ? LX.norm(name) : name, debt: Math.max(0, c.debt || 0), orders: [] };
    if (typeof LX === 'undefined' || !LX.has()) return ctx;
    const same = x => LX.norm(x) === ctx.k, map = new Map();
    for (const o of LX.model().ords) {
      if (!same(o.client) || LX.dead(o.status)) continue;
      const s = CARD.r2(o.sum - o.ret); if (s > 0.005) map.set(String(o.id), { id: String(o.id), d: o.date, s, disc: o.disc });
    }
    // заказы старше периода, на которых ещё лежит долг, — из расчёта автозагрузки (75 дней)
    try {
      if (typeof INST !== 'undefined' && INST.cfg().on && INST.cloud()) {
        const st = await INST.state(), sc = (st?.clients || []).find(x => same(x.name)), O = INST.cfg().orders || {};
        // agreed sums of invoices older than the period: only the auto-loader knows their LINKO sum, so what it took off the debt is read from its result
        const agreed = x => x.free || (x.sum != null && x.sum !== '');
        if (sc && Object.keys(O).some(id => !map.has(id) && agreed(O[id]) && (same(O[id].snap?.c || '') || (sc.orders || []).some(o => String(o.id) === id)))) ctx.cut = Math.max(0, CARD.r2(sc.debt - sc.old - (sc.orders || []).reduce((a, o) => a + o.left, 0)));
        for (const o of sc?.orders || []) if (!map.has(String(o.id))) map.set(String(o.id), { id: String(o.id), d: o.d, s: o.s, fromLoader: true });
      }
    } catch { /* без расчёта автозагрузки показываем заказы периода */ }
    ctx.orders = [...map.values()].sort((a, b) => (a.d === b.d ? Number(a.id) - Number(b.id) : a.d < b.d ? -1 : 1));
    return ctx;
  },
  calc(ctx) {
    const today = UI.localDate(Date.now()), r2 = CARD.r2;
    const ic = typeof INST !== 'undefined' ? INST.cfg() : { days: 30, parts: 4, clients: {}, contracts: [], orders: {} };
    const own = Object.entries(ic.clients || {}).find(([n]) => LX.norm(n) === ctx.k)?.[1] || {};
    const ct = (ic.contracts || []).find(x => (x.accounts || []).some(a => LX.norm(a) === ctx.k));
    const days = Number(own.days || ct?.days || ic.days) || 30, nParts = Math.max(1, Number(own.parts || ct?.parts || ic.parts) || 4), weekly = 7 * (nParts - 1) < days;
    const list = ctx.orders.map(o => ({ ...o }));
    // the sum agreed in «Накладные» (a discount, a free bonus invoice) counts instead of the LINKO sum; while LINKO still has the bigger one,
    // the difference is not owed — the same count as the auto-loader does for the reminders (autolinko.gs instCalc_)
    let cut = 0;
    for (const o of list) {
      const x = (ic.orders || {})[o.id] || {}, s = x.free ? 0 : x.sum != null && x.sum !== '' ? Math.max(0, Number(x.sum) || 0) : null;
      o.s0 = o.fromLoader ? x.snap?.s0 ?? o.s : o.s; if (s == null) continue;
      if (!o.fromLoader && s < o.s0) cut += o.s0 - s; o.s = r2(s);
    }
    let rest = Math.max(0, r2(ctx.debt - Math.max(cut, ctx.cut || 0)));
    for (let i = list.length - 1; i >= 0; i--) { const o = list[i]; o.left = r2(Math.min(o.s, rest)); rest = Math.max(0, rest - o.left); o.paid = r2(o.s - o.left); }
    for (const o of list) {
      const x = (ic.orders || {})[o.id] || {};
      let parts, src = 'std';
      if (Array.isArray(x.plan) && x.plan.length) { parts = x.plan.map(p => ({ d: p.d, s: Number(p.s) || 0 })).sort((a, b) => (a.d < b.d ? -1 : 1)); src = 'agreed'; }
      else if (Number(x.days) > 0) { parts = [{ d: CARD.addDays(o.d, Number(x.days)), s: o.s }]; src = 'agreed'; }
      else parts = Array.from({ length: nParts }, (_, i) => ({ d: CARD.addDays(o.d, i + 1 === nParts ? days : weekly ? 7 * (i + 1) : Math.round(days * (i + 1) / nParts)), s: r2(o.s / nParts) }));
      const tot = parts.reduce((a, p) => a + p.s, 0);
      if (Math.abs(tot - o.s) > 0.01) { const last = parts[parts.length - 1]; last.s = r2(Math.max(0, o.s - (tot - last.s))); }
      let cum = 0;
      for (const p of parts) { cum += p.s; p.unpaid = r2(Math.min(p.s, Math.max(0, cum - o.paid))); p.st = p.unpaid < 0.01 ? 'paid' : p.d < today ? 'late' : p.d === today ? 'today' : 'wait'; }
      o.parts = parts; o.src = src; o.cond = x.cond || ''; o.spec = !!x.spec;
      o.late = r2(parts.filter(p => p.st === 'late').reduce((a, p) => a + p.unpaid, 0));
      o.today = r2(parts.filter(p => p.st === 'today').reduce((a, p) => a + p.unpaid, 0));
      const fl = parts.find(p => p.st === 'late'); o.lateDays = fl ? CARD.diffDays(fl.d, today) : 0;
      o.next = parts.find(p => p.st === 'today' || p.st === 'wait') || null;
      o.state = o.left < 0.01 ? 'paid' : o.late > 0.005 ? 'late' : o.today > 0.005 ? 'today' : 'wait';
    }
    const open = list.filter(o => o.state !== 'paid').sort((a, b) => ({ late: 0, today: 1, wait: 2 }[a.state] - { late: 0, today: 1, wait: 2 }[b.state]) || ((a.next?.d || a.parts[0].d) < (b.next?.d || b.parts[0].d) ? -1 : 1) || (a.d < b.d ? -1 : 1));
    const done = list.filter(o => o.state === 'paid').sort((a, b) => (a.d < b.d ? 1 : -1));
    const nx = open.map(o => o.next).filter(Boolean).sort((a, b) => (a.d < b.d ? -1 : 1))[0] || null;
    return { list, open, done, old: r2(rest), late: r2(open.reduce((a, o) => a + o.late, 0)), today: r2(open.reduce((a, o) => a + o.today, 0)), nlate: open.filter(o => o.state === 'late').length, next: nx,
      T: { days, nParts, own: !!(own.days || own.parts), contract: !!ct, ex: !!own.ex }, byId: Object.fromEntries(list.map(o => [o.id, o])) };
  },
  partPill(p) {
    const f = UI.fmt0, part = p.unpaid > 0.005 && p.unpaid < p.s - 0.005 ? ` (ещё $${f(p.unpaid)})` : '';
    const k = { paid: ['good', ' ✓'], late: ['crit', ` · просрочена ${CARD.diffDays(p.d, UI.localDate(Date.now()))} дн.`], today: ['warn', ' · сегодня'], wait: ['', ''] }[p.st];
    return `<span class="pill ${k[0]}">${UI.dm(p.d)}.${p.d.slice(2, 4)} · $${f(p.s)}${part}${k[1]}</span>`;
  },
  csvOrders(name, ORD) {
    const rows = [['Заказ', 'Дата', 'Сумма', 'Оплачено', 'Осталось', 'Статус', 'Срок', 'Откуда срок', 'Части (дата · сумма · статус)']];
    for (const o of [...ORD.open, ...ORD.done]) rows.push([o.id, o.d, o.s, o.paid, o.left, { paid: 'оплачен', late: 'просрочен', today: 'срок сегодня', wait: 'ждём' }[o.state], o.next ? o.next.d : o.parts[o.parts.length - 1].d, o.src === 'agreed' ? 'договорённость' : 'стандарт', o.parts.map(p => `${p.d} ${p.s} ${p.st}`).join('; ')]);
    UI.csv('заказы-' + name, rows);
  },
  // «📅 Срок» на заказе: то же окно, что в «Накладных» — записанная договорённость попадает в напоминания агентам
  termDialog(o, name, c, after) {
    if (typeof INVO === 'undefined' || typeof INST === 'undefined') return toast('Раздел «Накладные» не загружен — откройте его один раз');
    INVO.dialog(INVO.rowOf({ id: o.id, date: o.d, client: name, agent: c.agent || '', sum: o.s0 ?? o.s, disc: o.disc }), INVO.sink(after));
  },
  async open(name) {
    const d = await REP.load(); if (d.empty) return;
    const c = d.clients.find(x => x.name === name); if (!c) return toast('Клиент не найден в последней загрузке');
    const f = UI.fmt0, end = d.forecast.period_end || d.upload.period_to;
    const tasks = d.tasks.filter(t => t.client === name), conf = (CRMLocal.ext().tg || {}), agentChat = conf.token && conf.chats?.[c.agent];
    const pct = (a, b) => (b > 0 ? Math.round(a / b * 100) + '%' : '—');
    const m = modal(`<div class="card-head"><div><h3 style="margin:0">${esc(c.name)}</h3>
        <div class="mut">${[c.type, c.landmark, c.zone].filter(Boolean).map(esc).join(' · ')}</div>
        <div style="margin-top:4px">Агент: <a class="clink" data-agent="${esc(c.agent)}">${esc(c.agent)}</a> · ${c.active ? UI.pill('good', 'АКБ', '✓') : UI.pill('muted', 'неактивен')}</div></div>
        <button class="btn gray sm" id="cX" aria-label="Закрыть">✕</button></div>
      <div class="bar" style="margin:12px 0">${(() => { const ph = c.phone || (typeof LX !== 'undefined' ? LX.phone(name) : ''); return ph ? `<a class="btn" href="tel:${esc(ph)}">📞 ${esc(ph)}</a>` : ''; })()}${agentChat ? '<button class="btn gray" id="cTg">✈ Написать агенту</button>' : ''}<a class="btn gray" href="#/kb?c=${encodeURIComponent(c.name)}" title="Всё, что известно о клиенте: с кем работает, цены, договоры, оборот">🗂 Досье</a><button class="btn gray" id="cTask">+ Задание агенту</button><button class="btn gray" id="cNote">📝 Заметка / обещание</button>${(() => { const n = typeof INST !== 'undefined' ? INST.contractsOf(name).length : 0; return n ? `<button class="btn gray" id="cCt">📄 ${n > 1 ? `Договоры (${n})` : 'Договор'}</button>` : ''; })()}</div>
      <div class="kpis kpis-sm">
        ${UI.tile('Долг', '$' + f(c.debt), { sub: c.lastPay ? `последняя оплата ${UI.dateRu(c.lastPay)}` : `нет оплат с ${UI.dm(d.hist.since)}`, tone: c.debt ? 'warn' : '' })}
        ${UI.tile('Продано за период', '$' + f(c.sold), { sub: c.plan ? `план ${f(c.plan)} · ${pct(c.sold, c.plan)}` : 'план не задан' })}
        ${UI.tile('Оплачено за период', '$' + f(c.paid), { sub: c.pool ? `пул ${f(c.pool)} · ${pct(c.paid, c.pool)}` : 'пул не задан' })}
        ${UI.tile('Соберётся к ' + UI.dm(end), '$' + f(c.paid + (c.more_pool || 0)), { sub: `ещё соберёт ${f(c.more_pool || 0)}${c.pool ? ' · ' + pct(c.paid + (c.more_pool || 0), c.pool) + ' пула' : ''}` })}
      </div>
      <div id="cBody"></div>`);
    m.el.classList.add('wide');
    let ctx = await CARD.load(name, c), ORD = CARD.calc(ctx);
    const noteDialog = (pre = '', sum = 0) => {
      const f2 = modal(`<h3>Заметка: ${esc(name)}</h3><div class="form"><label style="grid-column:1/-1">Что было (итог звонка, договорённость)<textarea id="nT" rows="3" style="font:inherit;padding:8px;border:1px solid var(--line-2);border-radius:8px">${esc(pre)}</textarea></label>
        <label>Обещал оплатить (дата)<input type="date" id="nD"></label><label>Сумма, $<input type="number" min="0" id="nS" value="${sum ? Math.round(sum) : ''}"></label></div>
        <div class="bar" style="margin-top:12px"><span class="spacer"></span><button class="btn gray" id="nX">Отмена</button><button class="btn" id="nOk">Сохранить</button></div>`);
      $('#nX', f2.el).onclick = f2.close;
      $('#nOk', f2.el).onclick = () => { const text = $('#nT', f2.el).value.trim(), promise = $('#nD', f2.el).value, s = +$('#nS', f2.el).value || 0; if (!text && !promise) return toast('Напишите заметку или дату обещания'); NOTES.add(name, { text, ...(promise ? { promise, sum: s } : {}) }); f2.close(); draw(); toast('Заметка сохранена'); };
    };
    const ordTab = () => {
      if (!ORD.list.length && !ORD.old) return `<p class="mut">${typeof LX !== 'undefined' && LX.has() ? 'Заказов клиента в загруженных данных LINKO нет.' : 'Данные LINKO не загружены — нажмите «🔄 Обновить» вверху.'}</p>`;
      const money = v => '$' + f(v), shown = CARD.showPaid ? [...ORD.open, ...ORD.done] : ORD.open;
      const tiles = `<div class="kpis kpis-sm">
        ${UI.tile('Просрочено', money(ORD.late), { sub: ORD.nlate ? `${ORD.nlate} заказ(ов)` : 'просрочек нет', tone: ORD.late > 0.005 ? 'bad' : 'good' })}
        ${UI.tile('Срок сегодня', money(ORD.today), { tone: ORD.today > 0.005 ? 'warn' : '' })}
        ${UI.tile('Ближайший срок', ORD.next ? UI.dm(ORD.next.d) : '—', { sub: ORD.next ? `$${f(ORD.next.unpaid)} по заказу` : 'нет ближайших' })}
        ${ORD.old > 0.5 ? UI.tile('Долг прошлых периодов', money(ORD.old), { sub: 'заказы старше известных — срок неизвестен', tone: 'bad' }) : ''}</div>`;
      const stPill = o => (o.state === 'paid' ? UI.pill('good', 'оплачен', '✓') : o.state === 'late' ? UI.pill('crit', `просрочен ${o.lateDays} дн.`) : o.state === 'today' ? UI.pill('warn', 'срок сегодня') : UI.pill('info', `до ${UI.dm(o.next ? o.next.d : o.parts[o.parts.length - 1].d)}`));
      const rows = shown.map(o => `<tr${o.state === 'late' ? ' style="background:rgba(220,60,60,.08)"' : ''}>
        <td><b>№${esc(o.id)}</b><br><small class="mut">${UI.dateRu(o.d)}</small></td>
        <td class="n">${f(o.s)}</td><td class="n">${o.paid > 0.005 ? f(o.paid) : '—'}</td><td class="n ${o.state === 'late' ? 'neg' : ''}"><b>${o.left > 0.005 ? f(o.left) : '—'}</b></td>
        <td><div style="display:flex;gap:4px;flex-wrap:wrap">${o.parts.map(CARD.partPill).join('')}</div>
          <small class="mut">${o.src === 'agreed' ? '🤝 по договорённости' : `стандарт: ${o.parts.length} ч. за ${ORD.T.days} дн.${ORD.T.own ? ' (свой график клиента)' : ORD.T.contract ? ' (договор)' : ''}`}${o.cond ? ' · ' + esc(o.cond) : ''}${o.spec ? ' · спец.' : ''}</small></td>
        <td>${stPill(o)}</td>
        <td style="white-space:nowrap">${o.state !== 'paid' ? `<button class="btn gray sm" data-prom="${esc(o.id)}" type="button" title="Записать обещание клиента по этому заказу">📝</button> ` : ''}<button class="btn gray sm" data-term="${esc(o.id)}" type="button" title="Записать или изменить срок оплаты по этому заказу">📅 Срок</button> <button class="btn gray sm" data-doc="${esc(o.id)}" type="button" title="Разовый договор: печать и картинка">📄</button></td></tr>`).join('');
      const oldRow = ORD.old > 0.5 ? `<tr><td colspan="7" class="neg">Долг прошлых периодов: <b>${money(ORD.old)}</b> — заказы старше ${ORD.list.length ? 'известных' : ''} (больше 75 дней), срок оплаты не известен. Считается просроченным.</td></tr>` : '';
      return `${tiles}
        <div class="bar" style="margin:10px 0 6px"><label class="mut" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="cShowPaid" ${CARD.showPaid ? 'checked' : ''}> показывать оплаченные заказы (${ORD.done.length})</label><span class="spacer"></span><button class="btn gray sm" id="cOrdCsv" type="button">⬇ Excel</button></div>
        ${rows || oldRow ? `<div class="tscroll" style="max-height:380px"><table><thead><tr><th>Заказ</th><th class="n">Сумма $</th><th class="n">Оплачено</th><th class="n">Осталось</th><th>Когда должен оплатить</th><th>Статус</th><th></th></tr></thead><tbody>${rows}${oldRow}</tbody></table></div>` : '<p class="pos"><b>✓ Все заказы оплачены</b></p>'}
        <p class="mut" style="margin-top:6px"><small>«📅 Срок» — записать, как договорились по заказу (дата, части, «сразу», 2 недели, 1 месяц…): запись сохранится в «Накладных» и попадёт в напоминания агенту. Без записи действует стандартный график клиента. Что оплачено — считается от долга: оплаты закрывают самые старые заказы.</small></p>`;
    };
    const noLx = '<p class="mut">Данные LINKO не загружены — нажмите «🔄 Обновить» вверху.</p>';
    const again = () => { if (m.el.isConnected) draw(); };
    const busyMsg = D => `<p class="mut">⏳ Загружаю из LINKO оплаты и накладные за ${D.n} ${UI.plural(D.n, 'месяц', 'месяца', 'месяцев')}… Первый раз за год это может занять до минуты, дальше — сразу.</p>`;
    const errMsg = D => (D.err ? `<p class="neg" style="margin:0 0 8px">⚠ Часть данных из LINKO не загрузилась: ${esc(D.err)}. <a href="#" id="cRetry">Повторить</a></p>` : '');
    const payHow = p => (p.bal ? 'карта / банк <small class="mut">(по балансу LINKO)</small>' : esc(LX.pt(p.ptype || p.type)));
    // «Оплаты»: за выбранный период, по дням вместе с покупками
    const payTab = () => {
      if (typeof LX === 'undefined' || !LX.has()) return noLx;
      const D = CARD.data(name, ctx.k, again), head = CARD.perBar('<button class="btn gray sm" id="cPayCsv" type="button">⬇ Excel</button>');
      if (D.busy) return head + busyMsg(D);
      const P = D.pays.slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)), tot = P.reduce((a, p) => a + p.amount, 0);
      const net = o => o.sum - o.ret, bought = D.ords.reduce((a, o) => a + net(o), 0);
      const G = CARD.groups(D.from, D.to, [...D.ords.map(o => ({ d: o.date, i: 0, v: net(o) })), ...P.map(p => ({ d: p.date, i: 1, v: p.amount }))]);
      const days = new Map(); const day = dt => days.get(dt) || days.set(dt, { buy: 0, n: 0, pays: [] }).get(dt);
      for (const o of D.ords) { const x = day(o.date); x.buy += net(o); x.n++; }
      for (const p of P) day(p.date).pays.push(p);
      const rows = [...days.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
      const nP = P.filter(p => !p.bal).length;
      return `${head}${errMsg(D)}
        <div class="kpis kpis-sm">
          ${UI.tile('Оплатил', '$' + f(tot), { sub: `${nP} ${UI.plural(nP, 'оплата', 'оплаты', 'оплат')}${P.some(p => p.bal) ? ' + карта/банк' : ''}`, tone: tot > 0 ? 'good' : '' })}
          ${UI.tile('Купил', '$' + f(bought), { sub: `${D.ords.length} ${UI.plural(D.ords.length, 'накладная', 'накладные', 'накладных')}` })}
          ${UI.tile('Купил − оплатил', (bought - tot >= 0 ? '+$' : '−$') + f(Math.abs(bought - tot)), { sub: bought - tot > 0.5 ? 'долг за это время вырос' : bought - tot < -0.5 ? 'долг за это время уменьшился' : 'ровно', tone: bought - tot > 0.5 ? 'warn' : 'good' })}
          ${UI.tile('Последняя оплата', P.find(p => !p.bal) ? UI.dateRu(P.find(p => !p.bal).date) : '—', { sub: P.find(p => !p.bal) ? '$' + f(P.find(p => !p.bal).amount) : 'нет оплат за это время' })}
        </div>
        ${G.pts.length > 1 ? `<h4 class="ch">Купил и оплатил ${G.unit === 'd' ? 'по дням' : G.unit === 'w' ? 'по неделям' : 'по месяцам'}</h4>${CH.columns(G.pts, [{ name: 'Купил', color: 'var(--c1)' }, { name: 'Оплатил', color: 'var(--c3)' }], { fmt: UI.fmt0, height: 190 })}` : ''}
        ${rows.length ? `<div class="tscroll" style="max-height:360px;margin-top:8px"><table><thead><tr><th>День</th><th class="n">Купил $</th><th class="n">Оплатил $</th><th>Оплаты: сумма · как · кто принял</th></tr></thead><tbody>${rows.map(([dt, x]) => { const pd = x.pays.reduce((a, p) => a + p.amount, 0); return `<tr><td style="white-space:nowrap">${UI.dateRu(dt)}</td><td class="n">${x.buy ? f(x.buy) + (x.n > 1 ? ` <small class="mut">(${x.n})</small>` : '') : '—'}</td><td class="n">${pd ? `<b class="pos">${f(pd)}</b>` : '—'}</td><td>${x.pays.map(p => `<div><b>$${f(p.amount)}</b> · ${payHow(p)}${p.courier || p.by ? ' · ' + esc(p.courier || p.by) : ''}${p.time ? ` <small class="mut">${esc(p.time)}</small>` : ''}</div>`).join('') || '<span class="mut">—</span>'}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="mut">За это время ни покупок, ни оплат.</p>'}
        ${D.from < D.cf ? '<p class="mut" style="margin-top:6px"><small>Прошлые периоды загружаются из LINKO. Оплаты картой или перечислением, которых нет в списке оплат LINKO, показаны одной строкой «по балансу LINKO» в последний день периода — так итог совпадает с «Оплачено» в балансе.</small></p>' : ''}`;
    };
    // «Накладные»: каждая накладная за период и что в ней — товары, количество, цена
    const invTab = () => {
      if (typeof LX === 'undefined' || !LX.has()) return noLx;
      const D = CARD.data(name, ctx.k, again), head = CARD.perBar(`<input type="search" id="cInvQ" placeholder="Поиск товара" value="${esc(CARD.q)}" style="min-width:160px"><button class="btn gray sm" id="cInvAll" type="button">${CARD.opened.has('*') ? 'Свернуть все' : 'Раскрыть все'}</button><button class="btn gray sm" id="cInvCsv" type="button">⬇ Excel</button>`);
      if (D.busy) return head + busyMsg(D);
      const q = CARD.q.trim().toLowerCase(), byO = new Map();
      for (const l of D.lines) { const k = String(l.order); if (!byO.has(k)) byO.set(k, []); byO.get(k).push(l); }
      const hit = l => !q || l.product.toLowerCase().includes(q) || String(l.art).toLowerCase().includes(q) || String(l.brand).toLowerCase().includes(q);
      const O = D.ords.filter(o => !q || (byO.get(String(o.id)) || []).some(hit)).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
      const net = o => o.sum - o.ret, tot = O.reduce((a, o) => a + net(o), 0);
      const top = new Map(); for (const o of O) for (const l of (byO.get(String(o.id)) || []).filter(hit)) { const t = top.get(l.product) || top.set(l.product, { q: 0, s: 0, n: new Set(), brand: l.brand }).get(l.product); t.q += l.qty - l.ret; t.s += l.sum; t.n.add(String(o.id)); }
      const TOP = [...top.entries()].sort((a, b) => b[1].s - a[1].s);
      const isOpen = o => CARD.opened.has('*') || CARD.opened.has(String(o.id)) || !!q;
      const q2 = v => (Math.round(v * 100) / 100).toLocaleString('ru-RU');
      const items = o => { const L = (byO.get(String(o.id)) || []).filter(hit); return L.length ? `<table style="margin:4px 0 6px;font-size:12px;box-shadow:none"><thead><tr><th>Товар</th><th>Бренд</th><th class="n">Кол-во</th><th class="n">Возврат</th><th class="n">Цена $</th><th class="n">Сумма $</th></tr></thead><tbody>${L.map(l => { const k = l.qty - l.ret; return `<tr><td>${esc(l.product)}${l.art ? ` <small class="mut">${esc(l.art)}</small>` : ''}${l.bonus ? ' ' + UI.pill('good', 'бонус') : ''}</td><td>${esc(l.brand)}</td><td class="n">${q2(l.qty)}</td><td class="n">${l.ret ? `<span class="neg">${q2(l.ret)}</span>` : '—'}</td><td class="n">${!l.bonus && k > 0 ? f(l.sum / k) : '—'}</td><td class="n"><b>${l.bonus ? '0' : f(l.sum)}</b></td></tr>`; }).join('')}</tbody></table>` : '<p class="mut" style="margin:4px 0">Товары этой накладной LINKO не отдал.</p>'; };
      return `${head}${errMsg(D)}
        <p style="margin:0 0 8px">${O.length} ${UI.plural(O.length, 'накладная', 'накладные', 'накладных')} на <b>$${f(tot)}</b>${q ? ` · с товаром «${esc(CARD.q)}»` : ''}</p>
        ${O.length ? `<div class="tscroll no-xg" style="max-height:420px"><table><thead><tr><th>Накладная</th><th>Дата</th><th class="n">Сумма $</th><th class="n">Возврат</th><th class="n">Итого $</th><th>Статус</th><th class="n">Позиций</th><th></th></tr></thead><tbody>${O.map(o => { const n = (byO.get(String(o.id)) || []).length, op = isOpen(o); return `<tr data-oid="${esc(String(o.id))}" style="cursor:pointer"><td style="white-space:nowrap">${op ? '▾' : '▸'} <b>№${esc(String(o.id))}</b></td><td style="white-space:nowrap">${UI.dateRu(o.date)} <small class="mut">${esc(o.time || '')}</small></td><td class="n">${f(o.sum)}</td><td class="n">${o.ret > 0.005 ? `<span class="neg">${f(o.ret)}</span>` : '—'}</td><td class="n"><b>${f(net(o))}</b></td><td><small>${esc(LX.st2(o.status))}</small></td><td class="n">${n}</td><td>${o.date >= D.cf ? `<button class="btn gray sm" type="button" data-doc="${esc(String(o.id))}" title="Накладная: печать и картинка">📄</button>` : ''}</td></tr>${op ? `<tr><td colspan="8" style="padding:0 8px 4px 24px">${items(o)}</td></tr>` : ''}`; }).join('')}</tbody></table></div>` : '<p class="mut">Накладных за это время нет.</p>'}
        ${TOP.length ? `<details style="margin-top:10px" ${CARD.topOpen ? 'open' : ''} id="cTop"><summary><b>Что берёт за это время</b> <span class="mut">(${TOP.length} ${UI.plural(TOP.length, 'товар', 'товара', 'товаров')})</span></summary><div class="tscroll" style="max-height:300px;margin-top:6px"><table><thead><tr><th>Товар</th><th>Бренд</th><th class="n">Кол-во</th><th class="n">Сумма $</th><th class="n">В накладных</th></tr></thead><tbody>${TOP.map(([p, t]) => `<tr><td>${esc(p)}</td><td>${esc(t.brand)}</td><td class="n">${q2(t.q)}</td><td class="n"><b>${f(t.s)}</b></td><td class="n">${t.n.size}</td></tr>`).join('')}</tbody></table></div></details>` : ''}`;
    };
    const bindPer = () => {
      m.el.querySelectorAll('[data-per]').forEach(b => b.onclick = () => { const s = CARD.span(); CARD.per = b.dataset.per === 'custom' ? { mode: 'custom', from: s.from, to: s.to } : { mode: b.dataset.per }; draw(); });
      const cf = $('#cpF', m.el), ct = $('#cpT', m.el);
      if (cf) cf.onchange = () => { if (cf.value) { CARD.per.from = cf.value; draw(); } };
      if (ct) ct.onchange = () => { if (ct.value) { CARD.per.to = ct.value; draw(); } };
      const rt = $('#cRetry', m.el); if (rt) rt.onclick = e => { e.preventDefault(); for (const [k, j] of CARD.xc) if (j.err) CARD.xc.delete(k); draw(); };
      const pc = $('#cPayCsv', m.el); if (pc) pc.onclick = () => { const D = CARD.data(name, ctx.k, () => {}); if (D.busy) return toast('Ещё загружается'); UI.csv(`оплаты-${name}-${D.from}-${D.to}`, [['Дата', 'Время', 'Сумма $', 'Как', 'Кто принял'], ...D.pays.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map(p => [p.date, p.time || '', UI.c2 ? UI.c2(p.amount) : p.amount, p.bal ? 'карта / банк (по балансу LINKO)' : LX.pt(p.ptype || p.type), p.courier || p.by || ''])]); };
      const ic = $('#cInvCsv', m.el); if (ic) ic.onclick = () => { const D = CARD.data(name, ctx.k, () => {}); if (D.busy) return toast('Ещё загружается'); const od = new Map(D.ords.map(o => [String(o.id), o])); UI.csv(`накладные-${name}-${D.from}-${D.to}`, [['Накладная', 'Дата', 'Товар', 'Артикул', 'Бренд', 'Кол-во', 'Возврат', 'Цена $', 'Сумма $', 'Бонус'], ...D.lines.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map(l => { const k = l.qty - l.ret; return [l.order, od.get(String(l.order))?.date || l.date, l.product, l.art, l.brand, l.qty, l.ret, !l.bonus && k > 0 ? Math.round(l.sum / k * 100) / 100 : '', Math.round(l.sum * 100) / 100, l.bonus ? 'да' : '']; })]); };
      const iq = $('#cInvQ', m.el); if (iq) { iq.oninput = () => { clearTimeout(CARD._qT); CARD._qT = setTimeout(() => { CARD.q = iq.value; draw(); const n = $('#cInvQ', m.el); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 350); }; }
      const ia = $('#cInvAll', m.el); if (ia) ia.onclick = () => { if (CARD.opened.has('*')) CARD.opened.clear(); else CARD.opened.add('*'); draw(); };
      const tp = $('#cTop', m.el); if (tp) tp.ontoggle = () => { CARD.topOpen = tp.open; };
      m.el.querySelectorAll('tr[data-oid]').forEach(tr => tr.onclick = e => { if (e.target.closest('button,a')) return; const k = tr.dataset.oid; if (CARD.opened.has('*')) { CARD.opened.clear(); } else if (CARD.opened.has(k)) CARD.opened.delete(k); else CARD.opened.add(k); draw(); });
    };
    const draw = () => {
      const notes = NOTES.of(name), prom = NOTES.promises(d).filter(p => p.client === name);
      const notesTab = () => `        <h4 class="ch">Заметки и обещания</h4>
        ${notes.length ? `<ul class="notes">${notes.map(n => { const pr = prom.find(p => p.at === n.at); return `<li><div><small class="mut">${new Date(n.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</small> ${n.promise ? UI.pill(pr?.status === 'kept' ? 'good' : pr?.status === 'overdue' ? 'crit' : pr?.status === 'today' ? 'warn' : 'info', `обещал оплатить ${UI.dm(n.promise)}${n.sum ? ' $' + f(n.sum) : ''}${pr?.status === 'kept' ? ' · оплатил' : pr?.status === 'overdue' ? ' · просрочено' : ''}`) : ''}<div>${esc(n.text || '')}</div></div><button class="btn gray sm" data-ndel="${esc(n.at)}" aria-label="Удалить заметку">✕</button></li>`; }).join('')}</ul>` : '<p class="mut">Заметок нет. Запишите итог звонка или обещание оплатить — ИИ и сигналы будут это учитывать.</p>'}
        <h4 class="ch">Задания</h4>
        ${tasks.length ? `<ul class="notes">${tasks.map(t => `<li><div>${UI.pill(t.status === 'done' ? 'good' : t.status === 'overdue' ? 'crit' : 'info', t.status === 'done' ? 'выполнено' : t.status === 'overdue' ? 'просрочено' : 'в работе')} <b>${esc(t.kind)}</b>${t.target ? ' $' + f(t.target) : ''}${t.due ? ` до ${UI.dateRu(t.due)}` : ''}${t.fact ? ` · сделано $${f(t.fact)}` : ''}<div>${esc(t.text || '')}</div></div></li>`).join('')}</ul>` : '<p class="mut">Заданий по клиенту нет.</p>'}`;
      const tabs = [['ord', `📦 Заказы и сроки${ORD.nlate ? ` <span class="pill crit">${ORD.nlate}</span>` : ''}`], ['pay', '💵 Оплаты'], ['inv', '🧾 Накладные'], ['notes', '📝 Заметки и задания']];
      if (!CARD.tab || !tabs.some(t => t[0] === CARD.tab)) CARD.tab = 'ord';
      const body = { ord: ordTab, pay: payTab, inv: invTab, notes: notesTab }[CARD.tab]();
      $('#cBody', m.el).innerHTML = `<nav class="tabs" style="margin:14px 0 12px">${tabs.map(([k, t]) => `<a href="#" data-ctab="${k}" class="${CARD.tab === k ? 'on' : ''}">${t}</a>`).join('')}</nav>${body}`;
      m.el.querySelectorAll('[data-ctab]').forEach(a => a.onclick = e => { e.preventDefault(); CARD.tab = a.dataset.ctab; draw(); });
      const sp = $('#cShowPaid', m.el); if (sp) sp.onchange = () => { CARD.showPaid = sp.checked; draw(); };
      const cv = $('#cOrdCsv', m.el); if (cv) cv.onclick = () => CARD.csvOrders(name, ORD);
      const refresh = () => { ORD = CARD.calc(ctx); draw(); };
      m.el.querySelectorAll('[data-term]').forEach(b => b.onclick = () => CARD.termDialog(ORD.byId[b.dataset.term], name, c, refresh));
      bindPer();
      m.el.querySelectorAll('[data-doc]').forEach(b => b.onclick = () => { if (typeof INVO === 'undefined') return toast('Раздел «Накладные» не загружен — откройте его один раз'); const o = ORD.byId[b.dataset.doc]; if (!o) return toast('Эта накладная не найдена среди заказов периода'); INVO.orderCard(INVO.rowOf({ id: o.id, date: o.d, client: name, agent: c.agent || '', sum: o.s0 ?? o.s, disc: o.disc }), refresh); });
      m.el.querySelectorAll('[data-prom]').forEach(b => b.onclick = () => { const o = ORD.byId[b.dataset.prom]; noteDialog(`По заказу №${o.id} от ${UI.dm(o.d)}: `, o.left); });
      m.el.querySelectorAll('[data-ndel]').forEach(b => b.onclick = () => { if (confirm('Удалить заметку?')) { NOTES.del(name, b.dataset.ndel); draw(); } });
    };
    draw();
    $('#cX', m.el).onclick = m.close;
    m.el.addEventListener('click', e => { if (e.target.closest('[data-agent]')) m.close(); });
    $('#cNote', m.el).onclick = () => noteDialog();
    const ct = $('#cCt', m.el); if (ct) ct.onclick = () => INST.cardDialog(name);
    $('#cTask', m.el).onclick = () => {
      const kinds = d.kinds || ['Сбор оплаты', 'Продажа', 'Погашение долга', 'Другое'];
      const f2 = modal(`<h3>Задание агенту ${esc(c.agent)}</h3><p class="mut" style="margin-top:0">Клиент: ${esc(name)} · долг $${f(c.debt)}</p><div class="form">
        <label>Тип<select id="tK">${kinds.map(k => `<option>${esc(k)}</option>`).join('')}</select></label><label>Цель, $<input type="number" min="0" id="tT" value="${c.debt ? Math.round(Math.min(c.debt, 1000)) : ''}"></label>
        <label>Срок<input type="date" id="tD" value="${UI.localDate(Date.now() + 3 * 864e5)}"></label><label style="grid-column:1/-1">Что сделать<input id="tX" value="${c.debt ? 'Собрать оплату по долгу' : 'Взять заказ'}"></label></div>
        <div class="bar" style="margin-top:12px"><span class="spacer"></span><button class="btn gray" id="tCx">Отмена</button><button class="btn" id="tOk">Создать</button></div>`);
      $('#tCx', f2.el).onclick = f2.close;
      $('#tOk', f2.el).onclick = async () => { const r = await CRMLocal.request('POST', '/api/ag/tasks', { client: name, kind: $('#tK', f2.el).value, target: +$('#tT', f2.el).value || 0, due: $('#tD', f2.el).value, text: $('#tX', f2.el).value }); if (r.error) return toast(r.error); await CRMLocal.flush(); f2.close(); m.close(); toast('Задание создано'); CARD.open(name); };
    };
    const tg = $('#cTg', m.el);
    if (tg) tg.onclick = () => {
      const def = `По клиенту ${name}: долг $${f(c.debt)}${c.lastPay ? `, последняя оплата ${UI.dateRu(c.lastPay)}` : ', оплат не было'}${c.pool ? `, план сбора $${f(c.pool)} (собрано ${pct(c.paid, c.pool)})` : ''}. ${ORD.nlate ? `\nПросрочено по заказам: ${ORD.open.filter(o => o.state === 'late').map(o => `№${o.id} от ${UI.dm(o.d)} — $${f(o.late)} (срок был ${UI.dm(o.parts.find(p => p.st === 'late').d)})`).join('; ')}.` : ''} Свяжитесь с клиентом и сообщите результат.`;
      const f2 = modal(`<h3>Сообщение агенту ${esc(c.agent)}</h3><textarea id="gT" rows="5" style="width:100%;font:inherit;padding:8px;border:1px solid var(--line-2);border-radius:8px">${esc(def)}</textarea>
        <div class="bar" style="margin-top:12px"><span class="spacer"></span><button class="btn gray" id="gX">Отмена</button><button class="btn" id="gOk">✈ Отправить</button></div>`);
      $('#gX', f2.el).onclick = f2.close;
      $('#gOk', f2.el).onclick = async () => { try { await TG.send(conf.chats[c.agent].id, esc($('#gT', f2.el).value)); f2.close(); toast('Отправлено агенту'); } catch (e) { toast(e.message); } };
    };
  },
};

// any client / agent name marked with data-client / data-agent opens its card / page
document.addEventListener('click', e => {
  const a = e.target.closest('[data-client],[data-agent]'); if (!a || e.target.closest('input,select,textarea')) return;
  e.preventDefault();
  if (a.dataset.client) CARD.open(a.dataset.client);
  else { AGP.agent = a.dataset.agent; if (location.hash === '#/agent') route(); else location.hash = '#/agent'; }
});
// a client name shown as plain text on any page (Пульс, Договоры, Накладные, На проверке, Сводка, Задания…) opens the client card too:
// a cell whose whole text is exactly a client of the latest LINKO balance gets data-client. Links, buttons and the client
// base (its own dossier links) are left alone. Runs after each redraw of the page, a little later, so typing is never slowed.
(() => {
  let names = null, namesAt = 0, timer = 0;
  const known = () => {
    if (names && Date.now() - namesAt < 60000) return names;
    try { const S = CRMLocal.engine.getState(), u = S.ag.uploads.slice().sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : b.id - a.id))[0]; names = new Set((u?.rows || []).map(r => String(r.client || '').trim()).filter(n => n.length > 2)); namesAt = names.size ? Date.now() : 0; } // data not loaded yet: ask again next time
    catch { names = names || new Set(); }
    return names;
  };
  const scan = () => {
    timer = 0;
    const page = document.getElementById('page'); if (!page || /^#\/kb\b/.test(location.hash)) return;
    const N = known(); if (!N.size) return;
    for (const e of page.querySelectorAll('td, b, strong, span, div.ct-sub, small, li')) {
      if (e.childElementCount || e.dataset.client) continue;
      const t = e.textContent.trim(); if (!N.has(t) || e.closest('a,button,label,select,[data-client],[data-agent],[contenteditable],.modal-bg')) continue;
      e.dataset.client = t; e.classList.add('clink'); e.setAttribute('role', 'link'); e.title = e.title || 'Открыть карточку клиента';
    }
  };
  const later = () => { if (!timer) timer = setTimeout(scan, 250); };
  // the whole document is watched: the app builds #page anew after sign-in, an observer on the first one would see nothing
  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true });
  later();
})();
// windows close with Esc and when you go to another section
addEventListener('hashchange', () => document.querySelectorAll('.modal-bg').forEach(m => m.remove()));
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const all = document.querySelectorAll('.modal-bg'); if (all.length) all[all.length - 1].remove(); } });

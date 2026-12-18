// Ready-made reports (section «Отчёты»): day report, receivables with ageing, sleeping clients, month-to-month dynamics.
// Everything is computed from the uploads already in the CRM: every «Баланс клиентов» upload is a dated snapshot,
// so comparing snapshots tells when a client last paid or bought (to the accuracy of how often files are uploaded).
window.EXT_PAGES = window.EXT_PAGES || {};

const REP = {
  TABS: [['signals', '🚨 Сигналы'], ['rdebt', 'Дебиторка'], ['rsleep', 'Спящие клиенты'], ['rdays', 'По дням и неделям'], ['rdyn', 'Динамика по периодам'], ['tg', 'Telegram агентам']],
  BUCKETS: [['b7', 'до 7 дней', 'var(--c3)'], ['b30', '8–30 дней', 'var(--c4)'], ['b60', '31–60 дней', 'var(--c2)'], ['b99', 'больше 60 дней', 'var(--c8)']],
  MONTHS: ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'],
  today: () => UI.localDate(Date.now()),
  days: (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5),
  month: d => { const m = REP.MONTHS[+d.slice(5, 7) - 1]; return m[0].toUpperCase() + m.slice(1) + ' ' + d.slice(0, 4); },
  money: n => '$' + UI.fmt0(n),
  bucket(c) { if (!c.debt) return null; const d = c.payDays ?? 999; return d <= 7 ? 'b7' : d <= 30 ? 'b30' : d <= 60 ? 'b60' : 'b99'; },

  // when each client last paid / bought, from the sequence of snapshots
  history(S) {
    const ups = S.ag.uploads.slice().sort((a, b) => (a.taken_at < b.taken_at ? -1 : a.taken_at > b.taken_at ? 1 : a.id - b.id));
    const prev = new Map(), out = new Map(), first = ups[0]?.period_from || null;
    for (const u of ups) {
      for (const r of u.rows) {
        const key = u.period_from + '|' + r.client, p = prev.get(key) || { paid: 0, sold: 0 };
        const c = out.get(r.client) || { lastPay: null, lastBuy: null, firstSeen: u.taken_at };
        if (r.paid > p.paid + 0.005) c.lastPay = u.taken_at;
        if (r.sold > p.sold + 0.005) c.lastBuy = u.taken_at;
        prev.set(key, { paid: r.paid, sold: r.sold }); out.set(r.client, c);
      }
    }
    // month by month: the latest snapshot of each period
    const byPeriod = new Map();
    for (const u of ups) { const cur = byPeriod.get(u.period_from); if (!cur || u.taken_at >= cur.taken_at) byPeriod.set(u.period_from, u); }
    const rule = S.ag.akb || 'paid', act = { paid: r => r.paid > 0, sold: r => r.sold > 0, any: r => r.paid > 0 || r.sold > 0 }[rule] || (r => r.paid > 0);
    const months = [...byPeriod.values()].sort((a, b) => (a.period_from < b.period_from ? -1 : 1)).map(u => {
      const agents = {}, t = { sold: 0, paid: 0, ret: 0, debt: 0, akb: 0, okb: 0 }, active = new Set();
      for (const r of u.rows) {
        const name = r.agent || S.ag.clients[r.client]?.agent || 'Без агента', a = (agents[name] ||= { sold: 0, paid: 0, ret: 0, debt: 0, akb: 0, okb: 0 });
        for (const x of [a, t]) { x.sold += r.sold; x.paid += r.paid; x.ret += r.ret; x.okb++; if (r.b1 < 0) x.debt -= r.b1; if (act(r)) x.akb++; }
        if (act(r)) active.add(r.client);
      }
      return { from: u.period_from, to: u.period_to, taken: u.taken_at, label: PLAN.label(u.period_from), agents, total: t, active };
    });
    return { clients: out, months, since: first, uploads: ups.length };
  },

  async load() {
    await CRMLocal.ready;
    const d = await CRMLocal.request('GET', '/api/ag/dashboard');
    if (d.empty) return d;
    const S = CRMLocal.engine.getState(), h = REP.history(S), t0 = REP.today();
    REP.since = h.since;
    const prevMonth = h.months.filter(m => m.from < d.upload.period_from).at(-1) || null;
    for (const c of d.clients) {
      const x = h.clients.get(c.name) || {};
      c.debt = c.b1 < 0 ? -c.b1 : 0;
      c.lastPay = x.lastPay || null; c.lastBuy = x.lastBuy || null;
      c.payDays = c.lastPay ? REP.days(c.lastPay, t0) : (h.since ? REP.days(h.since, t0) : null);
      c.buyDays = c.lastBuy ? REP.days(c.lastBuy, t0) : (h.since ? REP.days(h.since, t0) : null);
      c.bucket = REP.bucket(c);
      c.lost = !!prevMonth && prevMonth.active.has(c.name) && !c.active;
      c.score = c.debt * (1 + Math.min(c.payDays ?? 60, 90) / 30);
    }
    let low = null; try { const l = await CRMLocal.request('GET', '/api/wh/low'); if (l.items?.length) low = l; } catch { /* no stock data */ }
    return { ...d, hist: h, prevMonth, low };
  },

  shell(el, tab, d, tools = '') {
    el.innerHTML = `<div class="page-head"><div><h2>${esc((REP.TABS.find(x => x[0] === tab) || [0, 'Отчёты'])[1].replace(/^[^\p{L}]+/u, ''))}</h2><div class="sub">${d.empty ? 'Нет загруженных данных' : `Данные на <b>${UI.dateRu(d.upload.taken_at)}</b> · период ${UI.dateRu(d.upload.period_from)} — ${UI.dateRu(d.upload.period_to)} · все суммы в долларах`}</div></div>
      <div class="actions no-print">${tools}</div></div>
      <div id="repBody"></div>`;
    return $('#repBody', el);
  },
  empty(body) { body.innerHTML = UI.empty('Отчётов пока нет', 'Загрузите выгрузку «Баланс клиентов» на странице <a href="#/up">⬆ Загрузить</a>. Чем чаще загружаете (лучше каждый день), тем точнее «дни без оплаты» и «дни без покупок».'); },
  agentFilter(d, cur) { const names = [...new Set(d.clients.map(c => c.agent))].sort((a, b) => a.localeCompare(b)); return `<select id="repAg" aria-label="Агент"><option value="">Все агенты</option>${names.map(n => `<option ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`; },
  pay(c) { return c.lastPay ? `${UI.dateRu(c.lastPay)}<br><small>${c.payDays} дн. назад</small>` : `<span class="pill crit" title="В загруженных файлах оплат от клиента нет">нет оплат${REP.since ? ' с ' + UI.dm(REP.since) : ''}</span>`; },
  buy(c) { return c.lastBuy ? `${UI.dateRu(c.lastBuy)}<br><small>${c.buyDays} дн. назад</small>` : `<span class="pill muted">нет покупок${REP.since ? ' с ' + UI.dm(REP.since) : ''}</span>`; },
  print() { window.print(); },
};

// ---------- texts for Telegram / clipboard ----------
REP.teamText = d => {
  const T = agTotals(d), fc = d.forecast, f = REP.money, lines = [];
  lines.push(`<b>📊 Отчёт на ${UI.dateRu(d.upload.taken_at)}</b>`);
  lines.push(`Продано: <b>${f(T.sold)}</b>${T.plan ? ` из ${f(T.plan)} (${UI.pct(T.sold, T.plan)}%)` : ''}${T.d_sold ? ` · за день +${f(T.d_sold)}` : ''}`);
  lines.push(`Собрано: <b>${f(T.paid)}</b>${T.pool ? ` из ${f(T.pool)} (${UI.pct(T.paid, T.pool)}%)` : ''}${T.d_paid ? ` · за день +${f(T.d_paid)}` : ''}`);
  lines.push(`Долг клиентов: <b>${f(T.debt)}</b> · должников ${T.debtors}`);
  lines.push(`АКБ: ${T.akb} из ${T.okb} (${UI.pct(T.akb, T.okb) ?? 0}%)`);
  if (fc.projectable) lines.push(`Период плана ${UI.dateRu(d.upload.period_from)}–${UI.dateRu(fc.period_end)}: прошло ${Math.round(fc.elapsed / fc.month_days * 100)}%, осталось ${fc.days_left} дн.`);
  lines.push('', '<b>По агентам</b> (продажи / сбор):');
  for (const a of d.agents) lines.push(`${a.plan && a.sold >= a.plan ? '🟢' : a.plan && fc.projectable && a.sold / a.plan < fc.elapsed / fc.month_days * 0.8 ? '🔴' : '🟡'} ${esc(a.agent)}: ${f(a.sold)}${a.plan ? ` (${UI.pct(a.sold, a.plan)}%)` : ''} / ${f(a.paid)}${a.pool ? ` (${UI.pct(a.paid, a.pool)}%)` : ''}`);
  return lines.join('\n');
};
REP.agentText = (d, name) => {
  const a = d.agents.find(x => x.agent === name); if (!a) return '';
  const f = REP.money, fc = d.forecast, mine = d.clients.filter(c => c.agent === name), lines = [];
  const rank = [...d.agents].sort((x, y) => y.sold - x.sold).findIndex(x => x.agent === name) + 1;
  lines.push(`<b>${esc(name)}, отчёт на ${UI.dateRu(d.upload.taken_at)}</b>`);
  lines.push(`🛒 Продано: <b>${f(a.sold)}</b>${a.plan ? ` из ${f(a.plan)} — ${UI.pct(a.sold, a.plan)}%` : ''}${a.d_sold ? ` (за день +${f(a.d_sold)})` : ''}`);
  lines.push(`💰 Собрано: <b>${f(a.paid)}</b>${a.pool ? ` из ${f(a.pool)} — ${UI.pct(a.paid, a.pool)}%` : ''}${a.d_paid ? ` (за день +${f(a.d_paid)})` : ''}`);
  if (fc.projectable && fc.days_left) lines.push(`📅 Осталось ${fc.days_left} дн. Нужно в день: продавать ${f(a.need_sell_day || 0)}, собирать ${f(a.need_collect_day || 0)}`);
  lines.push(`📌 Долг ваших клиентов: <b>${f(a.debt)}</b> (${a.debtors} кл.) · АКБ ${a.akb} из ${a.okb} · место в рейтинге: ${rank} из ${d.agents.length}`);
  {
    const debt = mine.filter(c => c.debt > 0).sort((x, y) => y.score - x.score).slice(0, 7);
    if (debt.length) { lines.push('', '<b>Собрать в первую очередь:</b>'); for (const c of debt) lines.push(`• ${esc(c.name)} — ${f(c.debt)}${c.lastPay ? `, без оплаты ${c.payDays} дн.` : `, нет оплат с ${UI.dm(d.hist.since)}`}`); }
  }
  const sleep = mine.filter(c => c.buyDays !== null && c.buyDays > 30 && c.lastBuy).sort((x, y) => y.buyDays - x.buyDays).slice(0, 5);
  if (sleep.length) { lines.push('', '<b>Давно не покупали:</b>'); for (const c of sleep) lines.push(`• ${esc(c.name)} — ${c.buyDays} дн.`); }
  const tasks = d.tasks.filter(t => t.agent === name && t.status !== 'done');
  if (tasks.length) { lines.push('', '<b>Ваши задания:</b>'); for (const t of tasks.slice(0, 8)) lines.push(`${t.status === 'overdue' ? '❌' : '⏳'} ${esc(t.client)}: ${esc(t.kind)}${t.target ? ` ${f(t.target)}` : ''}${t.due ? ` до ${UI.dateRu(t.due)}` : ''}${t.fact ? ` (сделано ${f(t.fact)})` : ''}`); }
  return lines.join('\n');
};

// ---------- hero: where the plan period stands (sales and money against the plan and the calendar) ----------
// «today» (pulse.js): { sold, paid, needSold, needPaid, grace } — what is done today and how much this day needs; «who» — one agent's panel
REP.hero = (d, { today = null, who = '' } = {}) => {
  const T = agTotals(d), fc = d.forecast, pace = agPace(d), f = UI.fmt0, end = fc.period_end || d.upload.period_to;
  const day = (now, need, grace) => `<div class="gd"><span>Сегодня</span><b>$${f(now)}</b>${need > 0 ? `<div class="oilbar"><i class="${now >= need ? 'done' : ''}" style="width:${Math.max(0, Math.min(now / need, 1)) * 100}%"></i></div><small>${now >= need ? `план на сегодня $${f(need)} выполнен ✓` : `план на сегодня $${f(need)} · осталось $${f(need - now)} · ${Math.round(now / need * 100)}%`}</small>` : grace ? '<small>16–17 числа оплаты идут в прошлый период, новый сбор начнётся 18-го</small>' : ''}</div>`;
  const g = (title, now, plan, more, dayDelta, word, dayHtml = '') => {
    const p = plan > 0 ? now / plan : null, cls = p === null ? '' : p >= 1 ? 'done' : pace !== null && p < pace * 0.6 ? 'low' : '';
    const tag = p === null ? '' : `<span class="pct-tag ${p >= 1 ? 'ok' : pace !== null && p < pace * 0.6 ? 'lag' : pace !== null && p < pace * 0.9 ? 'mid' : ''}">${Math.round(p * 100)}%</span>`;
    return `<div class="gauge2"><div class="gt"><span>${title}</span>${tag}</div><div class="gv">$${f(now)}${plan ? ` <span>из $${f(plan)}</span>` : ''}</div>
      <div class="oilbar" title="${p === null ? 'План не задан' : Math.round(p * 100) + '% плана'}"><i class="${cls}" style="width:${p === null ? 0 : Math.min(p, 1) * 100}%"></i>${pace !== null && p !== null ? `<b style="left:calc(${Math.min(pace, 1) * 100}% - 1.5px)" title="По графику: ${Math.round(pace * 100)}%"></b>` : ''}</div>
      <div class="gs">${dayHtml ? '' : `<span>${dayDelta ? `за день <b>+$${f(dayDelta)}</b>` : 'за день —'}</span>`}<span>${plan ? (now < plan ? `осталось ${word} <b>$${f(plan - now)}</b>` : '<b>план закрыт ✓</b>') : 'план не задан'}</span>${more ? `<span>с ожиданиями <b>$${f(now + more)}</b></span>` : ''}</div>${dayHtml}</div>`;
  };
  return `<section class="hero" aria-label="Итоги периода">
    <div class="hp"><h3>${who ? esc(who) + ' · период' : 'Период плана'} ${UI.dm(d.upload.period_from)} — ${UI.dm(end)}</h3>
      ${fc.projectable ? `<div class="big">${fc.days_left}<small>${UI.plural(fc.days_left, 'день', 'дня', 'дней')} до конца</small></div>
      <div><div class="track"><i style="width:${Math.round(pace * 100)}%"></i></div><div class="track-l"><span>${UI.dm(d.upload.period_from)}</span><span>прошло ${Math.round(pace * 100)}%</span><span>${UI.dm(end)}</span></div></div>` : `<div class="big">${UI.dm(d.upload.taken_at)}</div>`}
      <div style="font-size:12px;color:#8ea4b5">Данные на ${UI.dateRu(d.upload.taken_at)}. Белая метка на полосах — где команда должна быть по графику.</div></div>
    <div class="gauges">${g('🛒 Продажи', T.sold, T.plan, T.more_sale || 0, T.d_sold, 'продать', today ? day(today.sold, today.needSold) : '')}${g('💰 Сбор денег', T.paid, T.pool, T.more_pool || 0, T.d_paid, 'собрать', today ? day(today.paid, today.needPaid, today.grace) : '')}</div>
  </section>`;
};


// ---------- График оплат клиентов: «13-500$, 14-1000$» (ext.payPlan) ----------
const PAYPLAN = {
  all: () => (CRMLocal.ext().payPlan ||= {}),
  of: name => (PAYPLAN.all()[name] || []).slice().sort((a, b) => a.d.localeCompare(b.d)),
  set(name, list) { if (list.length) PAYPLAN.all()[name] = list; else delete PAYPLAN.all()[name]; CRMLocal.touch(); },
  // "13-500$, 14-1000$" or "15.10-3500" → [{d:'2026-10-13', s:500}]; a bare day is this month (next month if it is far in the past)
  parse(text) {
    const t0 = REP.today(), [Y, M] = t0.split('-').map(Number), ok = [], bad = [];
    const parts = String(text || '').split(/\s*[;\n]+\s*|,\s+(?=\d{1,2}(?:[.\/]\d{1,2})?\s*[-–—:=])/).map(x => x.trim()).filter(Boolean);
    for (const part of parts) {
      const m = part.match(/^(\d{1,2})(?:[.\/](\d{1,2}))?\s*[-–—:=]\s*\$?\s*([\d\s.,']+?)\s*\$?$/);
      if (!m) { bad.push(part); continue; }
      let amt = m[3].replace(/[\s']/g, ''); amt = /^\d{1,3}(,\d{3})+$/.test(amt) ? amt.replace(/,/g, '') : amt.replace(',', '.');
      const sum = Number(amt), day = +m[1], mon = m[2] ? +m[2] : M;
      const mk = (y, mo) => { const dt = new Date(y, mo - 1, day); return dt.getMonth() === mo - 1 && dt.getDate() === day ? UI.localDate(dt.getTime()) : null; };
      let d = mon >= 1 && mon <= 12 ? mk(Y, mon) : null;
      if (d && !m[2] && REP.days(d, t0) > 15) d = mk(M === 12 ? Y + 1 : Y, M === 12 ? 1 : M + 1);
      if (d && m[2] && REP.days(d, t0) > 180) d = mk(Y + 1, mon); // «05.01» written in December is next January
      if (!d || !(sum > 0)) { bad.push(part); continue; }
      ok.push({ d, s: Math.round(sum * 100) / 100 });
    }
    return { ok: ok.sort((a, b) => a.d.localeCompare(b.d)), bad };
  },
  // always with the month: a bare «15-500$» would be read back as the NEXT month once the 15th is more than 15 days ago,
  // so just opening the cell and pressing Enter used to move an old promise forward by a month
  text(list) { return list.map(x => `${x.d.slice(8)}.${x.d.slice(5, 7)}-${x.s}$`).join(', '); },
  // small popover under a table cell (used by the Excel-like grid)
  pop(name, anchor, done) {
    const cur = PAYPLAN.of(name), f = UI.fmt0, pop = document.createElement('div'); pop.className = 'xf-pop'; pop.style.width = '300px';
    pop.innerHTML = `<div class="xp"><b style="font-size:12px">${esc(name)}</b><div class="mut" style="font-size:11px;margin:2px 0 6px">Когда и сколько заплатит: <b>13-500$, 14-1000$</b> (или 15.11-500). Enter — сохранить, Esc — закрыть.</div><input id="ppT" value="${esc(PAYPLAN.text(cur))}" placeholder="13-500$, 14-1000$"><div id="ppP" style="margin:6px 0;min-height:20px;font-size:12px"></div><div class="xb" style="padding:0">${cur.length ? '<button class="btn gray sm" id="ppDel">Очистить</button>' : ''}<button class="btn sm" id="ppOk">Сохранить</button></div></div>`;
    xgOpen(pop, anchor);
    const t = pop.querySelector('#ppT'), pv = () => { const r = PAYPLAN.parse(t.value), tot = r.ok.reduce((a, x) => a + x.s, 0); pop.querySelector('#ppP').innerHTML = (r.ok.length ? `${r.ok.map(x => `<span class="chip">${UI.dm(x.d)} · $${f(x.s)}</span>`).join(' ')} <b>Σ $${f(tot)}</b>` : '<span class="mut">Пока пусто</span>') + (r.bad.length ? `<div class="neg">Не понял: ${esc(r.bad.join('; '))}</div>` : ''); pop.querySelector('#ppOk').disabled = !!r.bad.length; };
    const save = () => { const r = PAYPLAN.parse(t.value); if (r.bad.length) return; PAYPLAN.set(name, r.ok); xgClose(); done(); };
    t.oninput = pv; t.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); save(); } }; pv(); t.focus(); t.select();
    pop.querySelector('#ppOk').onclick = save;
    const del = pop.querySelector('#ppDel'); if (del) del.onclick = () => { PAYPLAN.set(name, []); xgClose(); done(); };
  },
  edit(name, done) {
    const cur = PAYPLAN.of(name), f = UI.fmt0;
    const m = modal(`<h3 style="margin:0 0 4px">${esc(name)}</h3><p class="mut" style="margin:0 0 10px">Когда и сколько клиент ещё заплатит. Пишите через запятую: <b>13-500$, 14-1000$, 15-1000$</b>. Число — день этого месяца (или <b>15.11-500</b>, если другой месяц).</p>
      <textarea id="ppT" rows="3" style="width:100%" placeholder="13-500$, 14-1000$">${esc(PAYPLAN.text(cur))}</textarea><div id="ppP" style="margin:8px 0;min-height:22px"></div>
      <div class="bar"><span class="spacer"></span>${cur.length ? '<button class="btn gray" id="ppDel">Очистить</button>' : ''}<button class="btn gray" id="ppX">Отмена</button><button class="btn" id="ppOk">Сохранить</button></div>`);
    const t = $('#ppT', m.el), pv = () => { const r = PAYPLAN.parse(t.value), tot = r.ok.reduce((a, x) => a + x.s, 0); $('#ppP', m.el).innerHTML = (r.ok.length ? `${r.ok.map(x => `<span class="chip">${UI.dateRu(x.d)} · $${f(x.s)}</span>`).join(' ')} <b>Итого $${f(tot)}</b>` : '<span class="mut">Пока пусто</span>') + (r.bad.length ? `<div class="neg" style="margin-top:4px">Не понял: ${esc(r.bad.join('; '))}. Пример: 13-500$</div>` : ''); $('#ppOk', m.el).disabled = !!r.bad.length; };
    t.oninput = pv; pv(); t.focus();
    $('#ppX', m.el).onclick = () => m.close();
    if ($('#ppDel', m.el)) $('#ppDel', m.el).onclick = () => { PAYPLAN.set(name, []); m.close(); done(); };
    $('#ppOk', m.el).onclick = () => { PAYPLAN.set(name, PAYPLAN.parse(t.value).ok); m.close(); done(); };
  },
};

// Excel-like grid: frozen header, frozen № and client columns, compact font, grid lines, totals row, Excel-style filter popup
function injectGridCss() {
  if (document.getElementById('xgCss')) return;
  const st = document.createElement('style'); st.id = 'xgCss';
  st.textContent = `
.xg-wrap{height:calc(100vh - 215px);min-height:320px;overflow:auto;border:1px solid var(--line-2,var(--line));border-radius:6px;background:var(--card)}
table.xg{border-collapse:separate;border-spacing:0;width:100%;box-shadow:none;border:0;border-radius:0;overflow:visible!important;font-size:12px}
table.xg th,table.xg td{padding:2px 6px;border-right:1px solid var(--line);border-bottom:1px solid var(--line);white-space:nowrap;vertical-align:middle;line-height:1.25;background:var(--card)}
table.xg tbody tr:nth-child(even) td{background:color-mix(in srgb,var(--text) 3.5%,var(--card))}
table.xg tbody tr:hover td{background:color-mix(in srgb,var(--c1,#2a9d8f) 11%,var(--card))}
table.xg tbody tr.sel td{background:color-mix(in srgb,var(--c1,#2a9d8f) 20%,var(--card));box-shadow:inset 0 1px 0 var(--c1,#2a9d8f),inset 0 -1px 0 var(--c1,#2a9d8f)}
table.xg thead th{position:sticky;top:0;z-index:4;background:color-mix(in srgb,var(--text) 10%,var(--card));font-size:11.5px;white-space:normal;vertical-align:bottom;cursor:pointer;user-select:none;padding:3px 4px 3px 6px;border-bottom:2px solid var(--line-2,var(--line))}
table.xg thead th:hover{background:color-mix(in srgb,var(--text) 17%,var(--card))}
table.xg .th{display:flex;align-items:flex-end;justify-content:space-between;gap:3px;min-width:44px}
table.xg .th .tt{line-height:1.15;font-weight:600;word-break:normal}
table.xg .th .fb{font-style:normal;flex:none;width:16px;height:16px;line-height:15px;text-align:center;border:1px solid var(--line-2,var(--line));border-radius:3px;background:var(--card);font-size:10px;color:var(--text-2)}
table.xg th.fa .fb{background:var(--c1,#2a9d8f);color:#fff;border-color:var(--c1,#2a9d8f)}
table.xg th .si{font-size:9px;color:var(--c1,#2a9d8f);margin-left:2px}
table.xg th.n .th{flex-direction:row}
table.xg td.n{text-align:right;font-variant-numeric:tabular-nums}
table.xg .rn{position:sticky;left:0;z-index:2;width:30px;min-width:30px;text-align:center;color:var(--muted);font-size:10.5px;padding:2px 3px;background:color-mix(in srgb,var(--text) 7%,var(--card))!important}
table.xg .c1{position:sticky;left:30px;z-index:2;min-width:150px;max-width:200px;white-space:normal;box-shadow:2px 0 0 var(--line-2,var(--line))}
table.xg thead .rn,table.xg thead .c1,table.xg tfoot .rn,table.xg tfoot .c1{z-index:6}
table.xg tfoot td{position:sticky;bottom:0;z-index:3;font-weight:600;background:color-mix(in srgb,var(--text) 10%,var(--card))!important;border-top:2px solid var(--line-2,var(--line))}
table.xg td small{font-weight:400;font-size:10.5px}
table.xg td.ed{cursor:cell}
table.xg td.ed:hover{outline:1px solid var(--c1,#2a9d8f);outline-offset:-1px}
table.xg td .ph{color:var(--muted);opacity:.6}
table.xg td.ed input,table.xg td.ed select{width:100%;min-width:60px;box-sizing:border-box;font:inherit;padding:1px 4px;min-height:22px;border:2px solid var(--c1,#2a9d8f);border-radius:2px;background:var(--card);color:var(--text)}
table.xg td.ed input.num{text-align:right}
.xf-pop{position:fixed;z-index:300;width:262px;background:var(--card);color:var(--text);border:1px solid var(--line-2,var(--line));border-radius:6px;box-shadow:0 10px 30px rgba(0,0,0,.35);font-size:13px;padding:4px 0}
.xf-pop .xi{padding:5px 12px;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px}
.xf-pop .xi:hover{background:color-mix(in srgb,var(--c1,#2a9d8f) 16%,var(--card))}
.xf-pop .xi.dis{opacity:.4;pointer-events:none}
.xf-pop .xi.sub{padding-left:26px}
.xf-pop .xs{border-top:1px solid var(--line);margin:4px 0}
.xf-pop .xq{display:block;width:calc(100% - 20px);margin:4px 10px;box-sizing:border-box;padding:4px 8px;font-size:12px}
.xf-pop .xl{max-height:200px;overflow:auto;border:1px solid var(--line);margin:4px 10px;padding:2px 0;background:var(--card)}
.xf-pop .xl label{display:flex;gap:6px;align-items:center;padding:2px 8px;cursor:pointer;font-size:12px}
.xf-pop .xl label:hover{background:color-mix(in srgb,var(--c1,#2a9d8f) 12%,var(--card))}
.xf-pop .xl small{margin-left:auto;color:var(--muted)}
.xf-pop .xb{display:flex;gap:8px;justify-content:flex-end;padding:6px 10px 4px}
.xf-pop .xp{padding:6px 10px}
.xf-pop .xp textarea,.xf-pop .xp input{width:100%;box-sizing:border-box;font-size:13px}
table.xg thead th .rz{position:absolute;top:0;right:-4px;bottom:0;width:8px;cursor:col-resize;z-index:3}
table.xg thead th .rz:hover{background:color-mix(in srgb,var(--c1,#2a9d8f) 45%,transparent)}
table.xg thead th.drg{opacity:.45}
table.xg thead th.dl{box-shadow:inset 3px 0 0 var(--c1,#2a9d8f)}
table.xg thead th.dr{box-shadow:inset -3px 0 0 var(--c1,#2a9d8f)}
table.xg tbody{user-select:none}
table.xg tbody td.xs{background-color:color-mix(in srgb,#3b82f6 22%,var(--card))!important}
table.xg tbody td.xa{outline:2px solid #3b82f6;outline-offset:-2px}
.an-dates{display:inline-flex;flex-wrap:wrap;gap:8px;align-items:center}
.an-d{display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:0 12px;border-radius:99px;border:1px solid transparent;background:var(--fill);color:var(--text);font-size:14px;cursor:pointer}
.an-d span{color:var(--text-2,var(--muted));white-space:nowrap}.an-d.on{border-color:var(--tint,var(--c1))}.an-d:focus-within{outline:2px solid var(--tint,var(--c1));outline-offset:1px}
.an-d input{width:auto!important;min-width:0;min-height:0!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;box-shadow:none!important;outline:none;color:inherit;font:inherit;font-weight:600;cursor:pointer}
[data-theme=dark] .an-d input{color-scheme:dark}.an-d input::-webkit-calendar-picker-indicator{display:none}
@media (max-width:700px){.an-dates{gap:6px}.an-d{padding:0 10px;gap:5px;font-size:13px}}
.an-note{margin:0 0 8px;font-size:13px}
.xg-wrap:focus{outline:none}
.xg-status{display:flex;flex-wrap:wrap;gap:4px 16px;justify-content:space-between;align-items:center;padding:6px 4px 0;font-size:12px;min-height:22px}
.xg-status #xgSum{font-weight:600;font-variant-numeric:tabular-nums}
@media print{.xg-wrap{height:auto!important;overflow:visible}.xg-status{display:none}}`;
  document.head.appendChild(st);
}
let XPOP = null;
const xgOutside = e => { if (XPOP && !XPOP.contains(e.target) && !e.target.closest('.modal')) xgClose(); };
const xgEsc = e => { if (e.key === 'Escape') xgClose(); };
function xgClose() { if (XPOP) { XPOP.remove(); XPOP = null; } document.removeEventListener('mousedown', xgOutside, true); document.removeEventListener('keydown', xgEsc, true); }
function xgOpen(pop, anchor) {
  xgClose(); XPOP = pop; document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(6, Math.min(r.left, innerWidth - w - 8)) + 'px';
  pop.style.top = Math.max(6, r.bottom + h + 8 > innerHeight ? Math.min(r.top - h - 2, innerHeight - h - 8) : r.bottom + 2) + 'px';
  document.addEventListener('mousedown', xgOutside, true); document.addEventListener('keydown', xgEsc, true);
}
let xgKeep = null, xgNext = null;

// ---------- Дебиторка ----------
let repDebt = { agent: '', f: {}, sort: { k: 'score', dir: -1 }, selName: '' };
// «Аналитика», свои даты («От» — «До»): what every client bought, returned and paid on exactly these days and his debt at the end of the last one.
// LINKO itself counts it (the same «Баланс клиентов» request as the auto-loader's, for any dates), so it equals LINKO to the cent. Memory only.
// No LINKO key on the device or LINKO is silent — the orders / payments / balances saved in the CRM, and the page says so.
const REPDATES = {
  from: '', to: '', cache: new Map(), // from '' — the plan period, as everywhere in the CRM
  on: () => !!(REPDATES.from && REPDATES.to),
  ok: v => /^20[2-9]\d-\d\d-\d\d$/.test(v || '') && v <= REP.today(),
  ru: (a, b) => (a === b ? UI.dateRu(a) : `${UI.dateRu(a)} — ${UI.dateRu(b)}`),
  async linko(from, to) {
    const q = `stats/client_balances_expanded/?only_out_stock=False&is_only_delivered=False&last_status=False&exclude_closed_clients=false&only_payment_with_invoice=false&begin_date=${from}&end_date=${to}&page=1&page_size=500`;
    let list; try { list = await LIVE.rows(q); } catch (e) { if (e.auth) throw e; list = await LIVE.rows(q); } // an old period may be slow the first time
    const m = new Map(), n = v => Number(v) || 0;
    for (const c of list) {
      const u = (c?.currencies || []).find(x => String(x.name || '').toUpperCase() === 'USD'), k = LX.norm(c?.name); if (!u || !k) continue;
      const x = m.get(k) || m.set(k, { name: c.name, sold: 0, ret: 0, paid: 0, b1: 0 }).get(k);
      x.sold += Math.abs(n(u.order)); x.ret += n(u.order_return); x.paid += n(u.payment); x.b1 += n(u.end_balance);
    }
    if (!m.size) throw new Error('LINKO вернул пустой баланс');
    return { m, debt: true, note: '' };
  },
  saved(from, to, why) {
    const base = PULSE.base(), z = to < base ? to : PULSE.add(base, -1), B = from < base ? PULSE.fromBalances(from, z) : { rows: [] };
    if (B.bad) throw new Error(`${why}, а в CRM не за все эти дни есть сохранённые балансы`);
    const m = new Map(), f = { pay: 'paid', ord: 'sold', ret: 'ret' };
    for (const r of B.rows.concat(to >= base ? PULSE.now().filter(x => x.d >= from && x.d <= to) : [])) {
      const k = LX.norm(r.client), x = m.get(k) || m.set(k, { name: r.client, sold: 0, ret: 0, paid: 0 }).get(k); x[f[r.k]] += r.sum;
    }
    return { m, debt: false, note: `${why} — посчитано по данным, сохранённым в CRM, возможны расхождения с LINKO${B.gap ? '; если в какой-то день баланс не загружался, его сумма попала в следующий день' : ''}. «Долг» — на сегодня` };
  },
  // { busy } while LINKO is answering, { m, debt, note } when ready, { err } when there is nothing to show
  get(from, to) {
    const key = from + '|' + to; let j = REPDATES.cache.get(key);
    const ttl = j?.err || j?.note ? 60000 : to >= REP.today() ? 2 * 60000 : 15 * 60000;
    if (j && (j.run || Date.now() - j.at < ttl)) return j;
    j = REPDATES.cache.get(key) || { busy: true }; REPDATES.cache.set(key, j);
    const job = j; // figures already on screen stay there while fresh ones are on the way
    job.run = (async () => {
      let x;
      try {
        if (!LIVE.key()) x = REPDATES.saved(from, to, 'На этом устройстве нет ключа LINKO');
        else try { x = await REPDATES.linko(from, to); } catch (e) { if (job.m && job.debt) return; x = REPDATES.saved(from, to, `LINKO не ответил (${e.message || e})`); }
      } catch (e) { x = { m: null, err: String(e.message || e), note: '' }; }
      Object.assign(job, { err: '' }, x);
    })().finally(() => { job.busy = false; job.run = null; job.at = Date.now(); });
    return job;
  },
};
// «Аналитика» (Деньги → Аналитика): все клиенты в одной таблице с фильтрами и правкой
REP.anShell = (el, d) => {
  el.innerHTML = `<div class="page-head"><div><h2>Аналитика</h2><div class="sub">${d.empty ? 'Нет загруженных данных' : `Все клиенты в одной таблице · данные на <b>${UI.dateRu(d.upload.taken_at)}</b> · период ${UI.dateRu(d.upload.period_from)} — ${UI.dateRu(d.upload.period_to)} · суммы в долларах`}</div></div><div class="actions no-print"><button class="btn gray" id="rRem">🔔 Напоминания</button><button class="btn gray" id="rCsv">⬇ Excel (CSV)</button></div></div><div id="repBody"></div>`;
  const rb = $('#rRem', el); if (rb) rb.onclick = () => (typeof REMIND !== 'undefined' ? REMIND.dialog() : toast('Обновите страницу'));
  return $('#repBody', el);
};
EXT_PAGES.rdebt = el => REP.debt(el, 'plan');
EXT_PAGES.ranalytics = el => REP.debt(el, 'grid');
REP.debt = async (el, mode) => {
  const d = await REP.load(), body = mode === 'grid' ? REP.anShell(el, d) : REP.shell(el, 'rdebt', d, '<button class="btn gray" id="rPrint">Печать / PDF</button>');
  if (d.empty) return REP.empty(body);
  const S = repDebt, f = UI.fmt0, debtors = d.clients.filter(c => c.debt > 0);
  const sumB = (list, b) => list.filter(c => c.bucket === b).reduce((s, c) => s + c.debt, 0);
  const total = debtors.reduce((s, c) => s + c.debt, 0), old = sumB(debtors, 'b60') + sumB(debtors, 'b99'), never = debtors.filter(c => !c.lastPay).reduce((s, c) => s + c.debt, 0);
  const agents = d.agents.map(a => a.agent);
  const list = d.clients.filter(c => (!S.agent || c.agent === S.agent)).sort((a, b) => b.score - a.score);
  // «От» — «До»: the plan period by default; other dates change «Продано», «Возврат», «Собрано» and «Долг», the plans stay of the plan period
  const RD = REPDATES, per0 = [d.upload.period_from, d.upload.taken_at], own = mode === 'grid' && RD.on(), RX = own ? RD.get(RD.from, RD.to) : null;
  const [dA, dB] = own ? [RD.from, RD.to] : per0, zero = { sold: 0, ret: 0, paid: 0, b1: 0 };
  const fact = (c, k) => (!own ? c[k] || 0 : RX.m ? (RX.m.get(LX.norm(c.name)) || zero)[k] || 0 : null); // null — not known (yet)
  const debtOf = c => { if (!own || (RX.m && !RX.debt)) return c.debt; const b = fact(c, 'b1'); return b === null ? null : Math.max(0, -b); };
  // overpayments (client paid ahead) are the other side of the balance
  const ahead = d.clients.filter(c => c.b1 > 0).reduce((s, c) => s + c.b1, 0);
  const planHtml = () => `<div class="kpis">
    ${UI.tile('Долг клиентов', '$' + f(total), { sub: `${debtors.length} должников`, tone: 'warn' })}
    ${UI.tile('Просрочено больше 30 дней', '$' + f(sumB(debtors, 'b60') + sumB(debtors, 'b99')), { sub: `${UI.pct(old, total) ?? 0}% всего долга`, tone: old ? 'bad' : '' })}
    ${UI.tile('Нет ни одной оплаты', '$' + f(never), { sub: `${debtors.filter(c => !c.lastPay).length} должников не платили с ${UI.dateRu(d.hist.since)} (начало загрузок)` })}
    ${UI.tile('Собрано за период', '$' + f(agTotals(d).paid), { sub: `переплаты клиентов: $${f(ahead)}` })}
  </div>
  ${(() => { const T = agTotals(d), mp = T.more_pool || 0, left = Math.max(0, T.pool - T.paid), gap = Math.max(0, T.pool - T.paid - mp), end = d.forecast.period_end || d.upload.period_to;
    return T.pool ? `<div class="kpis">
    ${UI.tile('План сбора (пул)', '$' + f(T.pool), { sub: `собрано ${f(T.paid)} · ${UI.pct(T.paid, T.pool)}%` })}
    ${UI.tile('Осталось собрать по плану', '$' + f(left), { sub: d.forecast.projectable ? `до ${UI.dateRu(end)}, ≈ $${f(left / Math.max(d.forecast.days_left, 1))} в день` : '', tone: left ? 'warn' : 'good' })}
    ${UI.tile('Ещё соберётся (ожидание)', '$' + f(mp), { sub: `итого к ${UI.dm(end)}: $${f(T.paid + mp)} · ${UI.pct(T.paid + mp, T.pool)}% пула` })}
    ${UI.tile('Не хватает до плана', '$' + f(gap), { sub: gap ? 'даже с учётом ожиданий — нужны новые оплаты' : 'план закрывается с учётом ожиданий', tone: gap ? 'bad' : 'good' })}
  </div>` : ''; })()}
  <div class="grid">
    ${UI.panel('План сбора по агентам', `<div class="scroll" style="max-height:none"><table><thead><tr><th>Агент</th><th class="n">Пул</th><th class="n">Собрано</th><th class="n">%</th><th class="n">Осталось собрать</th><th class="n">Ещё соберёт</th><th class="n">Итого к ${UI.dm(d.forecast.period_end || d.upload.period_to)}</th><th class="n">Не хватает</th><th class="n">Долг клиентов</th></tr></thead><tbody>${d.agents.map(a => { const mp = a.more_pool || 0, tot = a.paid + mp, gap = Math.max(0, a.pool - tot); return `<tr><td><a class="clink" data-agent="${esc(a.agent)}">${esc(a.agent)}</a></td><td class="n">${a.pool ? f(a.pool) : '—'}</td><td class="n"><b>${f(a.paid)}</b></td><td class="n">${a.pool ? UI.pct(a.paid, a.pool) + '%' : '—'}</td><td class="n">${a.pool ? f(Math.max(0, a.pool - a.paid)) : '—'}</td><td class="n">${mp ? f(mp) : '—'}</td><td class="n"><b>${f(tot)}</b>${a.pool ? `<br><small>${UI.pct(tot, a.pool)}%</small>` : ''}</td><td class="n">${a.pool ? (gap ? `<b class="neg">${f(gap)}</b>` : UI.pill('good', 'закрыт', '✓')) : '—'}</td><td class="n">${f(a.debt)}</td></tr>`; }).join('')}</tbody></table></div>`, { cls: 'w12', sub: 'Сколько ещё нужно собрать до конца периода и сколько закроется с учётом ваших ожиданий' })}
    ${UI.panel('Возраст долга по агентам', CH.stack100(d.agents.filter(a => a.debt > 0).map(a => ({ label: `${a.agent} · $${f(a.debt)}`, segs: REP.BUCKETS.map(([k, n, color]) => ({ name: n, value: sumB(debtors.filter(c => c.agent === a.agent), k), color })) }))), { cls: 'w7', sub: 'Сколько дней прошло с последней оплаты клиента' })}
    ${UI.panel('Весь долг по сроку', CH.hbars(REP.BUCKETS.map(([k, n, color]) => ({ label: n, value: sumB(debtors, k), color, sub: `${debtors.filter(c => c.bucket === k).length} кл.` })), { fmt: UI.fmt0 }), { cls: 'w5' })}
  </div>`;
  const HINT = 'Как в Excel:\n• Название столбца — фильтр и сортировка. Перетащите заголовок — столбец встанет в другое место. Потяните за правый край заголовка — ширина (двойной клик — вернуть).\n• Выделите ячейки мышкой (или Shift + стрелки) — внизу сумма, среднее, мин и макс. Ctrl+C — скопировать в Excel.\n• Стрелки — ходить по ячейкам, Enter — править (Агент, План продаж, План сбора, Дата оплаты, Ещё оплатит, Заметка), Esc — отмена.\n• «Столбцы» — показать или скрыть, порядок; «Вид» — готовые и свои наборы столбцов и фильтров.\n• Красная дата — уже прошла. «Остаток клиента» = план сбора минус собрано.';
  const gridHtml = () => `    ${UI.panel('Все клиенты', `<div class="bar">${REP.agentFilter(d, S.agent)}<span class="an-dates" role="group" aria-label="За какие дни">${[['rFrom', 'От', dA], ['rTo', 'До', dB]].map(([id, t, v]) => `<label class="an-d${own ? ' on' : ''}"><span>📅 ${t}</span><input type="date" id="${id}" value="${v}" min="2020-01-01" max="${REP.today()}" aria-label="${t} какого дня"></label>`).join('')}${own ? '<button class="btn gray sm" id="rPer" type="button" title="Вернуть текущий период плана">✕ Этот период</button>' : ''}</span><select id="xgView" aria-label="Вид таблицы" title="Готовые и ваши наборы столбцов и фильтров"></select><button class="btn gray sm" id="xgCols" type="button">▦ Столбцы</button><span class="spacer"></span><button class="btn gray sm" id="xgReset" style="display:none">✕ Снять все фильтры</button><button class="btn gray sm" id="xgHelp" type="button" title="${esc(HINT)}" aria-label="Подсказка">?</button></div>
      ${own ? `<p class="an-note mut" role="status">${RX.err ? `<span class="neg">⚠ ${esc(RX.err)}.</span> Выберите другие даты.` : RX.m ? `Продано, возврат, собрано${RX.debt ? ' и долг на конец' : ''} — за <b>${RD.ru(dA, dB)}</b>. Планы и остаток клиента — за текущий период.${RX.note ? ` <span class="neg">⚠ ${esc(RX.note)}.</span>` : ''}` : `⏳ Беру из LINKO ${RD.ru(dA, dB)}…`}</p>` : ''}
      <div class="xg-wrap" id="xgW" tabindex="0"></div>
      <div class="xg-status"><span id="xgInfo" class="mut"></span><span id="xgSum"></span></div>`, { cls: 'w12' })}
`;
  body.innerHTML = mode === 'plan' ? planHtml() : `<div class="grid">${gridHtml()}</div><div id="xgSp"></div>`;
  if (mode === 'plan') { $('#rPrint', el).onclick = REP.print; return; }
  injectGridCss();
  const t0g = REP.today(), EMPTY = '(Пустые)', agentNames = [...new Set(d.clients.map(c => c.agent).concat(agents))].filter(Boolean).sort((x, y) => x.localeCompare(y));
  for (const k of Object.keys(S.f)) if (!S.f[k] || typeof S.f[k] !== 'object') delete S.f[k]; // an older saved format
  const sum0 = c => PAYPLAN.of(c.name).reduce((a, x) => a + x.s, 0);
  // terms of the invoices (🧾 Накладные: сроки) as the auto-loader counted them: overdue and the next part due
  let IS = null; try { if (typeof INST !== 'undefined' && INST.cfg().on && INST.cloud()) IS = await INST.state(); } catch { IS = null; }
  const invOf = new Map((IS?.clients || []).map(x => [x.name, x])), inv = c => invOf.get(c.name) || null;
  const firstDate = c => PAYPLAN.of(c.name)[0]?.d || '';
  const kNum = (col, fmt = f) => c => { const v = col.v(c); return v === null ? [[EMPTY, -Infinity]] : [[fmt(v), v]]; };
  const kText = col => c => { const v = String(col.v(c) ?? '').trim(); return v ? [[v, v.toLowerCase()]] : [[EMPTY, '']]; };
  const fx = (v, show) => (v === null ? `<span class="ph">${RX?.err ? '—' : '…'}</span>` : show(v));
  const COLS = [
    { k: 'name', t: 'Клиент', kind: 'text', v: c => c.name },
    { k: 'agent', t: 'Агент', kind: 'text', v: c => c.agent, edit: 'agent' },
    { k: 'debt', t: 'Долг', kind: 'num', v: debtOf, tot: true, cell: c => fx(debtOf(c), v => `<b>${f(v)}</b>`) },
    { k: 'pay', t: 'Посл. оплата', kind: 'num', v: c => (c.lastPay ? c.payDays : null), kfmt: v => `${v} дн. назад`, cell: c => (c.lastPay ? `${UI.dm(c.lastPay)}<small class="mut"> · ${c.payDays} дн.</small>` : `<span class="neg" title="Оплат нет с ${UI.dateRu(d.hist.since)}">нет</span>`) },
    { k: 'buy', t: 'Посл. покупка', kind: 'num', v: c => (c.lastBuy ? c.buyDays : null), kfmt: v => `${v} дн. назад`, cell: c => (c.lastBuy ? `${UI.dm(c.lastBuy)}<small class="mut"> · ${c.buyDays} дн.</small>` : `<span class="mut" title="Покупок нет с ${UI.dateRu(d.hist.since)}">нет</span>`) },
    { k: 'plan', t: 'План продаж', kind: 'num', v: c => c.plan || 0, tot: true, edit: 'num', field: 'plan', cell: c => (c.plan ? f(c.plan) : '<span class="ph">—</span>') },
    { k: 'sold', t: 'Продано', kind: 'num', v: c => fact(c, 'sold'), tot: true, cell: c => fx(fact(c, 'sold'), f) },
    { k: 'ret', t: 'Возврат', kind: 'num', v: c => fact(c, 'ret'), tot: true, cell: c => fx(fact(c, 'ret'), v => (v ? `<span class="neg">${f(v)}</span>` : '<span class="ph">—</span>')) },
    { k: 'pool', t: 'План сбора', kind: 'num', v: c => c.pool || 0, tot: true, edit: 'num', field: 'pool', cell: c => (c.pool ? f(c.pool) : '<span class="ph">—</span>') },
    { k: 'paid', t: 'Собрано', kind: 'num', v: c => fact(c, 'paid'), tot: true, cell: c => fx(fact(c, 'paid'), v => `<b>${f(v)}</b>`) },
    { k: 'left', t: 'Остаток клиента', kind: 'num', v: c => (c.pool ? Math.max(0, c.pool - c.paid) : null), tot: true,
      // more left to collect than the client owes at all (a return or a too big План сбора): such a plan cannot be met — shown, not hidden
      cell: c => { const l = c.pool ? Math.max(0, c.pool - c.paid) : 0; return c.pool ? (l ? `<b class="neg">${f(l)}</b>${l > c.debt + 0.5 ? `<br><small class="mut" title="План сбора больше, чем клиент должен: остаток ${f(l)}, а долг всего ${f(c.debt)}. Проверьте «План сбора».">⚠ долг ${f(c.debt)}</small>` : ''}` : UI.pill('good', 'закрыт', '✓')) : '—'; } },
    { k: 'date', t: 'Дата оплаты', kind: 'text', v: c => PAYPLAN.of(c.name).map(x => UI.dm(x.d)).join(' '), sv: c => firstDate(c) || '9999', edit: 'pay',
      keys: c => { const pl = PAYPLAN.of(c.name); return pl.length ? pl.map(x => [UI.dm(x.d), x.d]) : [[EMPTY, '']]; },
      cell: c => { const pl = PAYPLAN.of(c.name); return pl.length ? pl.map(x => `<div class="${x.d < t0g ? 'neg' : ''}" title="${x.d < t0g ? 'дата прошла' : ''}">${UI.dm(x.d)}</div>`).join('') : '<span class="ph">＋</span>'; } },
    { k: 'tot', t: 'Ещё оплатит', kind: 'num', v: c => sum0(c) || null, vt: c => sum0(c), tot: true, edit: 'pay',
      cell: c => { const pl = PAYPLAN.of(c.name); return pl.length ? pl.map(x => `<div>$${f(x.s)}</div>`).join('') + (pl.length > 1 ? `<b>Σ $${f(sum0(c))}</b>` : '') : '<span class="ph">＋</span>'; } },
    { k: 'inv', t: 'Срок по накладным', kind: 'num', v: c => { const x = inv(c); return x && (x.late > 0.5 || x.next) ? (x.late > 0.5 ? -x.late : REP.days(t0g, x.next.d)) : null; }, kfmt: v => (v < 0 ? 'просрочено' : `через ${v} дн.`),
      sv: c => { const x = inv(c); return x ? (x.late > 0.5 ? '0000' : x.next?.d || '9999') : '9999'; },
      cell: c => { const x = inv(c); if (!x) return '<span class="ph">—</span>'; return `${x.late > 0.5 ? `<div class="neg"><b>просрочено ${f(x.late)}</b></div>` : ''}${x.today > 0.5 ? `<div><b>сегодня ${f(x.today)}</b></div>` : ''}${x.next ? `<div>${UI.dm(x.next.d)} · ${f(x.next.s)}</div>` : ''}${!x.late && !x.today && !x.next ? '<span class="ph">—</span>' : ''}`; } },
    { k: 'note', t: 'Заметка', kind: 'text', v: c => c.note || '', edit: 'text', field: 'note', cell: c => (c.note ? `<small>${esc(c.note)}</small>` : '<span class="ph">＋</span>') },
  ];
  for (const col of COLS) if (!col.keys) col.keys = col.kind === 'num' ? kNum(col, col.kfmt || f) : kText(col);

  // ----- filter model: per column a set of ticked values and/or a condition (Excel autofilter) -----
  const parseN = x => { const n = Number(String(x ?? '').replace(/[\s']/g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
  const TXT_OPS = [['eq', 'Равно'], ['ne', 'Не равно'], ['sw', 'Начинается с'], ['ew', 'Заканчивается на'], ['has', 'Содержит'], ['nhas', 'Не содержит']];
  const NUM_OPS = [['eq', 'Равно'], ['ne', 'Не равно'], ['gt', 'Больше'], ['ge', 'Больше или равно'], ['lt', 'Меньше'], ['le', 'Меньше или равно'], ['bw', 'Между'], ['empty', 'Пусто'], ['nonempty', 'Не пусто']];
  const opName = (col, op) => (col.kind === 'num' ? NUM_OPS : TXT_OPS).find(x => x[0] === op)?.[1] || op;
  const passCond = (col, c, cd) => {
    if (col.kind !== 'num') { const v = String(col.v(c) ?? '').toLowerCase(), a = String(cd.a ?? '').toLowerCase(); return { eq: v === a, ne: v !== a, sw: v.startsWith(a), ew: v.endsWith(a), has: v.includes(a), nhas: !v.includes(a) }[cd.op] ?? true; }
    const v = col.v(c), a = parseN(cd.a), b = parseN(cd.b);
    if (cd.op === 'empty') return v === null; if (cd.op === 'nonempty') return v !== null; if (v === null) return false;
    return { eq: v === a, ne: v !== a, gt: v > a, ge: v >= a, lt: v < a, le: v <= a, bw: v >= Math.min(a, b) && v <= Math.max(a, b) }[cd.op] ?? true;
  };
  const compile = () => COLS.map(col => { const st = S.f[col.k]; return st ? { col, sel: st.sel ? new Set(st.sel) : null, cond: st.cond || null } : null; }).filter(Boolean);
  const rowPass = (c, flt, skip) => flt.every(x => x.col.k === skip || ((!x.sel || x.col.keys(c).some(([k]) => x.sel.has(k))) && (!x.cond || passCond(x.col, c, x.cond))));
  const view = () => {
    const flt = compile(), rows = list.filter(c => rowPass(c, flt)), sc = COLS.find(x => x.k === S.sort.k), dir = S.sort.dir;
    const val = c => (sc ? (sc.sv ? sc.sv(c) : sc.v(c)) : c.score);
    rows.sort((a, b) => { const x = val(a), y = val(b); if (x === y) return sc ? 0 : (b.sold || 0) - (a.sold || 0); if (x === null) return 1; if (y === null) return -1; return (typeof x === 'string' ? x.localeCompare(y, 'ru') : x - y) * dir; });
    return rows;
  };

  // ----- column layout: order, hidden, widths (kept in the synced state, so the same on every device) -----
  const XGS = (CRMLocal.ext().xg ||= {}), L = (XGS.an ||= {});
  L.order ||= []; L.hide ||= []; L.w ||= {}; L.views ||= []; if (L.bars === undefined) L.bars = true;
  const saveL = () => CRMLocal.touch();
  const REST = COLS.slice(1);
  const orderAll = () => { const known = L.order.map(k => REST.find(c => c.k === k)).filter(Boolean); return known.concat(REST.filter(c => !known.includes(c))); };
  let VC = [];
  const applyW = () => { let s = document.getElementById('xgWcss'); if (!s) { s = document.createElement('style'); s.id = 'xgWcss'; document.head.appendChild(s); } s.textContent = Object.entries(L.w).filter(([k, w]) => /^\w+$/.test(k) && w > 0).map(([k, w]) => `#xgW table.xg [data-k="${k}"],#xgW table.xg [data-t="${k}"]{width:${w}px;min-width:${w}px;max-width:${w}px;overflow:hidden;text-overflow:ellipsis}`).join('\n'); };
  // ready-made views + your own: which columns, in which order, filters and sorting
  const VIEWS = [
    { id: 'all', name: 'Все столбцы', cols: REST.map(c => c.k), f: {}, sort: { k: 'score', dir: -1 } },
    { id: 'collect', name: 'Сбор оплат', cols: ['agent', 'debt', 'pay', 'pool', 'paid', 'left', 'date', 'tot', 'inv', 'note'], f: {}, sort: { k: 'debt', dir: -1 } },
    { id: 'sales', name: 'Продажи', cols: ['agent', 'buy', 'plan', 'sold', 'ret', 'debt', 'note'], f: {}, sort: { k: 'sold', dir: -1 } },
    { id: 'debtors', name: 'Должники', cols: ['agent', 'debt', 'pay', 'buy', 'inv', 'date', 'tot', 'note'], f: { debt: { sel: null, cond: { op: 'gt', a: '0' } } }, sort: { k: 'debt', dir: -1 } },
  ];
  const applyView = v => {
    const cols = (v.cols || v.order || []).filter(k => REST.some(c => c.k === k));
    L.order = cols.concat(REST.map(c => c.k).filter(k => !cols.includes(k)));
    L.hide = v.hide ? v.hide.slice() : REST.map(c => c.k).filter(k => !cols.includes(k));
    S.f = JSON.parse(JSON.stringify(v.f || {})); S.sort = { ...(v.sort || { k: 'score', dir: -1 }) }; L.cur = v.id || 'u:' + v.name;
    saveL(); skel(); draw();
  };

  // ----- table skeleton (rebuilt when columns move, hide or show) -----
  const wrap = $('#xgW', body), stEl = $('.xg-status', body), spEl = $('#xgSp', body);
  let tb = null, cur = [], sel = null; const MAX = 1000;
  const skel = () => {
    VC = [COLS[0], ...orderAll().filter(c => !L.hide.includes(c.k))];
    wrap.innerHTML = `<table class="xg"><thead><tr><th class="rn" style="cursor:default">№</th>${VC.map((col, i) => `<th class="${i === 0 ? 'c1' : ''} ${col.kind === 'num' ? 'n' : ''}" data-k="${col.k}"${i ? ' draggable="true"' : ''} title="Нажмите — фильтр и сортировка${i ? '. Перетащите — переставить столбец' : ''}"><div class="th"><span class="tt">${col.t}<span class="si"></span></span><i class="fb">▾</i></div><span class="rz" title="Потяните — ширина столбца. Двойной клик — как было"></span></th>`).join('')}</tr></thead>
    <tbody></tbody><tfoot><tr><td class="rn"></td>${VC.map((col, i) => `<td class="${i === 0 ? 'c1' : ''} ${col.kind === 'num' ? 'n' : ''}" data-t="${col.k}"></td>`).join('')}</tr></tfoot></table>`;
    tb = $('tbody', wrap); sel = null; applyW();
  };
  // Excel-style data bars in money columns (share of the biggest value on screen)
  const BARS = { debt: '#e76f51', sold: 'var(--c1,#2a9d8f)', paid: 'var(--c3,#2a9d8f)', plan: 'var(--c1,#2a9d8f)', pool: 'var(--c3,#2a9d8f)' };
  const draw = () => {
    cur = view();
    const mx = {}; if (L.bars) for (const k of Object.keys(BARS)) { const col = COLS.find(x => x.k === k); mx[k] = Math.max(0, ...cur.map(c => col.v(c) || 0)); }
    const bar = (col, c) => { if (!L.bars || !mx[col.k]) return ''; const v = col.v(c) || 0; if (v <= 0) return ''; const p = Math.max(2, Math.round(v / mx[col.k] * 100)); return ` style="background-image:linear-gradient(90deg,color-mix(in srgb,${BARS[col.k]} 26%,transparent) ${p}%,transparent ${p}%)"`; };
    tb.innerHTML = cur.slice(0, MAX).map((c, i) => `<tr data-n="${esc(c.name)}" class="${S.selName === c.name ? 'sel' : ''}"><td class="rn">${i + 1}</td>${VC.map((col, j) => `<td data-k="${col.k}" class="${j === 0 ? 'c1' : ''} ${col.kind === 'num' ? 'n' : ''} ${col.edit ? 'ed' : ''}"${bar(col, c)}>${j === 0 ? `<a class="clink" data-client="${esc(c.name)}">${esc(c.name)}</a>` : col.cell ? col.cell(c) : esc(String(col.v(c) ?? ''))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${VC.length + 1}" class="mut" style="padding:18px;text-align:center">По фильтрам никого нет</td></tr>`;
    for (const col of VC) $(`[data-t="${col.k}"]`, wrap).textContent = col.tot && !(own && !RX.m && ['debt', 'sold', 'ret', 'paid'].includes(col.k)) ? f(cur.reduce((a, c) => a + ((col.vt ? col.vt(c) : col.v(c)) || 0), 0)) : '';
    $('tfoot td:nth-child(2)', wrap).textContent = `Итого · ${cur.length}`;
    wrap.querySelectorAll('thead th[data-k]').forEach(th => { const k = th.dataset.k; th.classList.toggle('fa', !!S.f[k]); th.querySelector('.si').textContent = S.sort.k === k ? (S.sort.dir > 0 ? ' ▲' : ' ▼') : ''; });
    $('#xgInfo', body).textContent = `Показано ${cur.length} из ${list.length}${cur.length > MAX ? ` (на экране первые ${MAX})` : ''} · ${own && !RX.m ? '' : `долг $${f(cur.reduce((a, c) => a + debtOf(c), 0))} · `}${own && RX.m ? `за ${RD.ru(dA, dB)}: продано $${f(cur.reduce((a, c) => a + fact(c, 'sold'), 0))}, собрано $${f(cur.reduce((a, c) => a + fact(c, 'paid'), 0))} · ` : ''}остаток клиентов $${f(cur.reduce((a, c) => a + (c.pool ? Math.max(0, c.pool - c.paid) : 0), 0))} · вписано $${f(cur.reduce((a, c) => a + sum0(c), 0))}`;
    $('#xgInfo', body).title = `пул − собрано = $${f(cur.reduce((a, c) => a + (c.pool || 0) - (c.paid || 0), 0))}: разница с остатком — переплаты и оплаты вне плана`;
    $('#xgReset', body).style.display = Object.keys(S.f).length ? '' : 'none';
    viewSel(); sel = null; paintSel(); fit();
  };

  // ----- views select -----
  const viewSel = () => {
    const vs = $('#xgView', body); if (!vs) return;
    vs.innerHTML = `<option value="" ${!L.cur ? 'selected' : ''}>Вид: свой</option>${VIEWS.map(v => `<option value="${v.id}" ${L.cur === v.id ? 'selected' : ''}>Вид: ${esc(v.name)}</option>`).join('')}${L.views.map(v => `<option value="u:${esc(v.name)}" ${L.cur === 'u:' + v.name ? 'selected' : ''}>★ ${esc(v.name)}</option>`).join('')}<option value="+save">💾 Сохранить как вид…</option>${L.views.length ? '<option value="+del">🗑 Удалить свой вид…</option>' : ''}`;
  };
  $('#xgView', body).onchange = e => {
    const v = e.target.value;
    if (v === '+save') {
      const name = (prompt('Название вида (например «Утренний обзвон»):', '') || '').trim().slice(0, 40);
      if (name) { L.views = L.views.filter(x => x.name !== name).concat({ name, order: orderAll().map(c => c.k), hide: L.hide.slice(), f: JSON.parse(JSON.stringify(S.f)), sort: { ...S.sort } }); L.cur = 'u:' + name; saveL(); toast(`Вид «${name}» сохранён`); }
      return viewSel();
    }
    if (v === '+del') {
      const name = prompt('Какой вид удалить? Впишите название:\n' + L.views.map(x => '• ' + x.name).join('\n'), '');
      if (name && L.views.some(x => x.name === name.trim())) { L.views = L.views.filter(x => x.name !== name.trim()); if (L.cur === 'u:' + name.trim()) L.cur = ''; saveL(); toast('Вид удалён'); }
      return viewSel();
    }
    if (!v) { L.cur = ''; saveL(); return; }
    const one = v.startsWith('u:') ? L.views.find(x => 'u:' + x.name === v) : VIEWS.find(x => x.id === v);
    if (one) applyView(one);
  };

  // ----- «Столбцы»: show / hide, order, data bars, reset -----
  $('#xgCols', body).onclick = e => {
    const pop = document.createElement('div'); pop.className = 'xf-pop';
    const paint = () => {
      const all = orderAll();
      pop.innerHTML = `<div class="xp mut" style="font-size:12px;padding:4px 12px 6px">Галочка — показать столбец, стрелки — порядок. «Клиент» всегда первый.</div>
        <div class="xl" style="max-height:340px">${all.map((c, i) => `<label style="justify-content:space-between"><span style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-c="${c.k}" ${L.hide.includes(c.k) ? '' : 'checked'}> ${esc(c.t)}</span><span><button class="btn gray sm" type="button" data-up="${i}" ${i ? '' : 'disabled'} aria-label="Выше">↑</button><button class="btn gray sm" type="button" data-dn="${i}" ${i < all.length - 1 ? '' : 'disabled'} aria-label="Ниже">↓</button></span></label>`).join('')}</div>
        <div class="xs"></div><label class="xp" style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" id="xgBars" ${L.bars ? 'checked' : ''}> Цветные полосы в суммах (долг, продано, собрано, планы)</label>
        <div class="xb"><button class="btn gray sm" type="button" data-a="reset">Вернуть как было</button><button class="btn sm" type="button" data-a="ok">Готово</button></div>`;
    };
    const redo = () => { L.cur = ''; saveL(); skel(); draw(); paint(); };
    paint(); xgOpen(pop, e.currentTarget);
    pop.onchange = ev => {
      const t = ev.target;
      if (t.id === 'xgBars') { L.bars = t.checked; saveL(); draw(); return; }
      if (t.dataset.c) { const k = t.dataset.c; L.hide = t.checked ? L.hide.filter(x => x !== k) : L.hide.concat(k); redo(); }
    };
    pop.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return; ev.preventDefault();
      const all = orderAll().map(c => c.k);
      if (b.dataset.up || b.dataset.dn) { const i = Number(b.dataset.up ?? b.dataset.dn), j = b.dataset.up ? i - 1 : i + 1; if (j < 0 || j >= all.length) return; [all[i], all[j]] = [all[j], all[i]]; L.order = all; redo(); }
      else if (b.dataset.a === 'reset') { L.order = []; L.hide = []; L.w = {}; L.bars = true; redo(); }
      else if (b.dataset.a === 'ok') xgClose();
    };
  };

  // ----- height: the table fills the screen; scrolling the page down hides the page title, the totals row stays visible -----
  const fit = () => {
    if (!wrap.isConnected) { removeEventListener('scroll', onFit); removeEventListener('resize', onFit); return; }
    const nav = document.querySelector('nav.top'), navB = nav ? Math.max(0, nav.getBoundingClientRect().bottom) : 0;
    if (innerWidth < 700) { wrap.style.height = ''; spEl.style.height = '0'; return; }
    const r = wrap.getBoundingClientRect(), top = r.top, lim = navB + 6, sp0 = spEl.offsetHeight, docH = document.documentElement.scrollHeight;
    // everything under the table (status line, paddings) has to fit on screen too; the spacer itself does not count
    const below = Math.max(0, docH - sp0 - (scrollY + r.bottom));
    const h = Math.max(260, Math.floor(innerHeight - Math.max(top, lim) - below));
    // a spacer under the table keeps exactly enough page to scroll the title away, no more (both set together: no scroll jump)
    const have = docH - sp0 - r.height + h - innerHeight, want = scrollY + Math.max(0, top - lim);
    wrap.style.height = h + 'px'; spEl.style.height = Math.max(0, Math.ceil(want - have)) + 'px';
  };
  const onFit = () => fit(); // scroll / resize events already come once per frame
  if (REP._fitOff) REP._fitOff();
  addEventListener('scroll', onFit, { passive: true }); addEventListener('resize', onFit);
  REP._fitOff = () => { removeEventListener('scroll', onFit); removeEventListener('resize', onFit); };
  // the wheel over the table first scrolls the page title away, then the rows
  wrap.addEventListener('wheel', e => {
    if (e.deltaY <= 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY) || innerWidth < 700) return;
    const nav = document.querySelector('nav.top'), lim = (nav ? Math.max(0, nav.getBoundingClientRect().bottom) : 0) + 6, gap = wrap.getBoundingClientRect().top - lim;
    if (gap > 1) { e.preventDefault(); scrollBy(0, Math.min(gap, e.deltaY)); }
  }, { passive: false });

  // ----- cell selection, status bar sums, copy, arrow keys -----
  const numOf = (col, c) => (col.tot ? (col.vt ? col.vt(c) : col.v(c)) || 0 : null); // only money columns are summed
  const txtOf = (col, c) => {
    if (col.k === 'pay') return c.lastPay ? UI.dateRu(c.lastPay) : '';
    if (col.k === 'buy') return c.lastBuy ? UI.dateRu(c.lastBuy) : '';
    if (col.k === 'date') return PAYPLAN.of(c.name).map(x => UI.dateRu(x.d)).join(', ');
    if (col.k === 'inv') { const x = inv(c); return x ? [x.late > 0.5 ? 'просрочено ' + Math.round(x.late) : '', x.next ? UI.dateRu(x.next.d) + ' ' + Math.round(x.next.s) : ''].filter(Boolean).join('; ') : ''; }
    if (col.tot) return String(Math.round((numOf(col, c) || 0) * 100) / 100).replace('.', ',');
    return String(col.v(c) ?? '');
  };
  const rng = () => sel && { r1: Math.min(sel.a.r, sel.b.r), r2: Math.max(sel.a.r, sel.b.r), c1: Math.min(sel.a.c, sel.b.c), c2: Math.max(sel.a.c, sel.b.c) };
  const cellAt = (r, c) => tb.rows[r]?.cells[c + 1];
  const paintSel = () => {
    wrap.querySelectorAll('td.xs,td.xa').forEach(x => x.classList.remove('xs', 'xa'));
    const sumEl = $('#xgSum', body); if (!sel) { sumEl.textContent = ''; return; }
    const R = rng(); let n = 0, nums = [];
    for (let r = R.r1; r <= R.r2; r++) for (let c = R.c1; c <= R.c2; c++) { const td = cellAt(r, c); if (td) td.classList.add('xs'); n++; const v = numOf(VC[c], cur[r]); if (v !== null && v !== undefined) nums.push(v); }
    const a = cellAt(sel.b.r, sel.b.c); if (a) a.classList.add('xa');
    const fm = v => (Math.abs(v) < 1000 ? UI.fmt0(Math.round(v * 100) / 100) : UI.fmt0(v));
    sumEl.textContent = n < 2 && !nums.length ? '' : nums.length ? `Ячеек: ${n} · Сумма: ${fm(nums.reduce((s, v) => s + v, 0))} · Среднее: ${fm(nums.reduce((s, v) => s + v, 0) / nums.length)} · Мин: ${fm(Math.min(...nums))} · Макс: ${fm(Math.max(...nums))}` : `Ячеек: ${n}`;
  };
  const posOf = td => { const tr = td?.closest('tbody tr'); if (!tr || !tr.dataset.n || !wrap.contains(tr)) return null; return { r: tr.sectionRowIndex, c: Math.max(0, td.cellIndex - 1) }; };
  let drag = null;
  wrap.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    const td = e.target.closest('tbody td'); if (!td || e.target.closest('input,select,textarea,button')) return;
    const p = posOf(td); if (!p) return;
    if (td.classList.contains('rn')) { sel = { a: { r: p.r, c: 0 }, b: { r: p.r, c: VC.length - 1 } }; drag = { moved: true }; paintSel(); e.preventDefault(); return; }
    if (e.shiftKey && sel) { sel.b = p; drag = { moved: true }; } else { sel = { a: p, b: { ...p } }; drag = { moved: false }; }
    paintSel(); wrap.focus({ preventScroll: true });
    if (!e.target.closest('a')) e.preventDefault(); // no text selection while dragging over cells
  });
  wrap.addEventListener('mouseover', e => { if (!drag || !sel) return; const p = posOf(e.target.closest('tbody td')); if (p && (p.r !== sel.b.r || p.c !== sel.b.c)) { sel.b = p; drag.moved = true; paintSel(); } });
  const onUp = () => { if (drag) setTimeout(() => { drag = null; }, 0); };
  document.addEventListener('mouseup', onUp);
  const copySel = () => {
    const R = rng(); if (!R) return;
    const rows = []; for (let r = R.r1; r <= R.r2; r++) { if (!cur[r]) continue; const line = []; for (let c = R.c1; c <= R.c2; c++) line.push(c === 0 ? cur[r].name : txtOf(VC[c], cur[r]).replace(/[\t\r\n]+/g, ' ')); rows.push(line.join('\t')); }
    const txt = rows.join('\r\n');
    (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => toast(`Скопировано ${rows.length} × ${R.c2 - R.c1 + 1} — вставьте в Excel (Ctrl+V)`), () => { const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast('Скопировано'); });
  };
  const keyNav = e => {
    if (!wrap.isConnected) return document.removeEventListener('keydown', keyNav);
    if (!sel || XPOP || document.querySelector('.modal-bg') || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
    const k = e.key, last = Math.min(cur.length, MAX) - 1;
    if ((e.ctrlKey || e.metaKey) && (k === 'c' || k === 'C' || e.code === 'KeyC')) { e.preventDefault(); return copySel(); }
    if (k === 'Escape') { sel = null; paintSel(); return; }
    const mv = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, e.shiftKey ? -1 : 1] }[k];
    if (mv) {
      e.preventDefault();
      const b = { r: Math.max(0, Math.min(last, sel.b.r + mv[0])), c: Math.max(0, Math.min(VC.length - 1, sel.b.c + mv[1])) };
      if (e.shiftKey && k !== 'Tab') sel.b = b; else sel = { a: b, b: { ...b } };
      paintSel(); scrollToCell(cellAt(b.r, b.c)); return;
    }
    if (k === 'Enter' || k === 'F2') {
      const td = cellAt(sel.b.r, sel.b.c); if (!td) return; e.preventDefault();
      if (td.classList.contains('ed')) td.click(); else if (sel.b.c === 0) { const a = td.querySelector('a'); if (a) a.click(); } else if (k === 'Enter') { const b = { r: Math.min(last, sel.b.r + 1), c: sel.b.c }; sel = { a: b, b: { ...b } }; paintSel(); scrollToCell(cellAt(b.r, b.c)); }
    }
  };
  // keep the active cell out from under the frozen header, totals row and first columns
  const scrollToCell = td => {
    if (!td) return; const w = wrap.getBoundingClientRect(), r = td.getBoundingClientRect();
    const head = wrap.querySelector('thead')?.offsetHeight || 0, foot = wrap.querySelector('tfoot')?.offsetHeight || 0, left = (wrap.querySelector('thead .c1')?.getBoundingClientRect().right || w.left) - w.left;
    if (r.top < w.top + head) wrap.scrollTop -= w.top + head - r.top; else if (r.bottom > w.bottom - foot) wrap.scrollTop += r.bottom - (w.bottom - foot);
    if (!td.classList.contains('c1')) { if (r.left < w.left + left) wrap.scrollLeft -= w.left + left - r.left; else if (r.right > w.right) wrap.scrollLeft += r.right - w.right + 4; }
  };
  if (REP._keyOff) REP._keyOff();
  document.addEventListener('keydown', keyNav); REP._keyOff = () => { document.removeEventListener('keydown', keyNav); document.removeEventListener('mouseup', onUp); };

  // ----- move columns by dragging the header, resize by its right edge -----
  let dragK = null, resizing = false;
  wrap.addEventListener('dragstart', e => { const th = e.target.closest?.('thead th[data-k]'); if (!th || resizing) return e.preventDefault(); dragK = th.dataset.k; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragK); th.classList.add('drg'); });
  wrap.addEventListener('dragend', () => { dragK = null; wrap.querySelectorAll('.drg,.dl,.dr').forEach(x => x.classList.remove('drg', 'dl', 'dr')); });
  wrap.addEventListener('dragover', e => {
    const th = e.target.closest?.('thead th[data-k]'); if (!dragK || !th || th.dataset.k === COLS[0].k) return;
    e.preventDefault(); const r = th.getBoundingClientRect(), right = e.clientX > r.left + r.width / 2;
    wrap.querySelectorAll('.dl,.dr').forEach(x => x.classList.remove('dl', 'dr')); if (th.dataset.k !== dragK) th.classList.add(right ? 'dr' : 'dl');
  });
  wrap.addEventListener('drop', e => {
    const th = e.target.closest?.('thead th[data-k]'); if (!dragK || !th || th.dataset.k === dragK || th.dataset.k === COLS[0].k) return;
    e.preventDefault(); const right = th.classList.contains('dr'), all = orderAll().map(c => c.k).filter(k => k !== dragK);
    all.splice(all.indexOf(th.dataset.k) + (right ? 1 : 0), 0, dragK); L.order = all; L.cur = ''; saveL(); dragK = null; skel(); draw();
  });
  wrap.addEventListener('mousedown', e => {
    const h = e.target.closest('.rz'); if (!h) return; e.preventDefault(); e.stopPropagation();
    const th = h.closest('th'), k = th.dataset.k, x0 = e.clientX, w0 = th.getBoundingClientRect().width; resizing = true;
    const mv = ev => { L.w[k] = Math.max(36, Math.round(w0 + ev.clientX - x0)); applyW(); };
    const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); saveL(); setTimeout(() => { resizing = false; }, 0); };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  }, true);
  wrap.addEventListener('dblclick', e => { const h = e.target.closest('.rz'); if (!h) return; delete L.w[h.closest('th').dataset.k]; applyW(); saveL(); });
  skel();

  // ----- Excel-style filter popup -----
  const setF = (k, patch) => { const st = { sel: null, cond: null, ...(S.f[k] || {}), ...patch }; if (!st.sel && !st.cond) delete S.f[k]; else S.f[k] = st; draw(); };
  const condDialog = (col, op) => {
    const ops = col.kind === 'num' ? NUM_OPS : TXT_OPS, old = S.f[col.k]?.cond || {};
    const m = modal(`<h3 style="margin:0 0 6px">Пользовательский автофильтр</h3><p class="mut" style="margin:0 0 10px">Столбец: <b>${esc(col.t)}</b></p>
      <div style="display:grid;gap:8px"><select id="coP">${ops.map(([o, n]) => `<option value="${o}" ${o === op ? 'selected' : ''}>${n}</option>`).join('')}</select><input id="coA" placeholder="значение" value="${esc(old.op === op ? old.a ?? '' : '')}"><input id="coB" placeholder="и" value="${esc(old.op === op ? old.b ?? '' : '')}"></div>
      <div class="bar" style="margin-top:12px"><span class="spacer"></span><button class="btn gray" id="coX">Отмена</button><button class="btn" id="coOk">OK</button></div>`);
    const sync = () => { const o = $('#coP', m.el).value; $('#coA', m.el).style.display = o === 'empty' || o === 'nonempty' ? 'none' : ''; $('#coB', m.el).style.display = o === 'bw' ? '' : 'none'; };
    $('#coP', m.el).onchange = sync; sync(); $('#coA', m.el).focus();
    $('#coX', m.el).onclick = () => m.close();
    const ok = () => { const o = $('#coP', m.el).value, a = $('#coA', m.el).value.trim(), b2 = $('#coB', m.el).value.trim(); if (!['empty', 'nonempty'].includes(o) && a === '') return toast('Впишите значение'); if (col.kind === 'num' && !['empty', 'nonempty'].includes(o) && (Number.isNaN(parseN(a)) || (o === 'bw' && Number.isNaN(parseN(b2))))) return toast('Для числа впишите цифры'); m.close(); setF(col.k, { cond: { op: o, a, b: b2 } }); };
    $('#coOk', m.el).onclick = ok; m.el.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
  };
  const openFilter = th => {
    const col = COLS.find(x => x.k === th.dataset.k), st = S.f[col.k] || {}, num = col.kind === 'num';
    const src = list.filter(c => rowPass(c, compile(), col.k)), mp = new Map();
    for (const c of src) for (const [k, sv] of col.keys(c)) { const o = mp.get(k) || { sv, n: 0 }; o.n++; mp.set(k, o); }
    const keys = [...mp.entries()].sort((x, y) => (typeof x[1].sv === 'string' ? x[1].sv.localeCompare(y[1].sv, 'ru') : x[1].sv === y[1].sv ? 0 : x[1].sv < y[1].sv ? -1 : 1));
    const chosen = new Set(st.sel || keys.map(([k]) => k)), pop = document.createElement('div'); pop.className = 'xf-pop';
    pop.innerHTML = `<div class="xi" data-a="asc">${num ? 'Сортировка по возрастанию' : 'Сортировка от А до Я'}</div><div class="xi" data-a="desc">${num ? 'Сортировка по убыванию' : 'Сортировка от Я до А'}</div><div class="xs"></div>
      <div class="xi ${S.f[col.k] ? '' : 'dis'}" data-a="clear">Снять фильтр с «${esc(col.t)}»</div><div class="xs"></div>
      <div class="xi" data-a="cond">${num ? 'Числовые фильтры' : 'Текстовые фильтры'}<span>▸</span></div><div id="xsub" hidden>${(num ? NUM_OPS : TXT_OPS).map(([o, n]) => `<div class="xi sub" data-op="${o}">${n}${['empty', 'nonempty'].includes(o) ? '' : '…'}</div>`).join('')}</div>
      ${st.cond ? `<div class="xp mut" style="padding-top:2px;font-size:11px">Условие: ${opName(col, st.cond.op)} ${esc(st.cond.a ?? '')}${st.cond.op === 'bw' ? ' и ' + esc(st.cond.b) : ''}</div>` : ''}<div class="xs"></div>
      <input class="xq" placeholder="Поиск" autocomplete="off"><div class="xl"><label><input type="checkbox" data-all> (Выделить все)</label>${keys.map(([k, o], i) => `<label data-s="${esc(k.toLowerCase())}"><input type="checkbox" data-i="${i}"> <span>${esc(k)}</span><small>${o.n}</small></label>`).join('')}</div>
      <div class="xb"><button class="btn sm" data-a="ok">OK</button><button class="btn gray sm" data-a="cancel">Отмена</button></div>`;
    xgOpen(pop, th);
    const boxes = [...pop.querySelectorAll('input[data-i]')], all = pop.querySelector('input[data-all]'), q = pop.querySelector('.xq'), okb = pop.querySelector('[data-a=ok]');
    const vis = () => boxes.filter(b => b.closest('label').style.display !== 'none');
    const refresh = () => { const v = vis(); all.checked = v.length > 0 && v.every(b => b.checked); all.indeterminate = !all.checked && v.some(b => b.checked); okb.disabled = !boxes.some(b => b.checked); };
    boxes.forEach((b, i) => { b.checked = chosen.has(keys[i][0]); b.onchange = refresh; });
    all.onchange = () => { vis().forEach(b => { b.checked = all.checked; }); refresh(); };
    q.oninput = () => { const w = q.value.trim().toLowerCase(); pop.querySelectorAll('label[data-s]').forEach(l => { l.style.display = !w || l.dataset.s.includes(w) ? '' : 'none'; }); refresh(); };
    refresh(); q.focus();
    pop.onclick = e => {
      const it = e.target.closest('[data-a],[data-op]'); if (!it) return;
      if (it.dataset.op) { xgClose(); if (['empty', 'nonempty'].includes(it.dataset.op)) setF(col.k, { cond: { op: it.dataset.op } }); else condDialog(col, it.dataset.op); return; }
      const a = it.dataset.a;
      if (a === 'asc' || a === 'desc') { xgClose(); S.sort = { k: col.k, dir: a === 'asc' ? 1 : -1, n: 2 }; draw(); }
      else if (a === 'clear') { xgClose(); delete S.f[col.k]; draw(); }
      else if (a === 'cond') pop.querySelector('#xsub').hidden = !pop.querySelector('#xsub').hidden;
      else if (a === 'cancel') xgClose();
      else if (a === 'ok') { const pick = keys.filter((_, i) => boxes[i].checked).map(([k]) => k); xgClose(); setF(col.k, { sel: pick.length === keys.length ? null : pick }); }
    };
  };
  const onHead = e => { if (resizing || e.target.closest('.rz')) return; const th = e.target.closest('thead th[data-k]'); if (th) { if (XPOP && XPOP.dataset.for === th.dataset.k) return xgClose(); openFilter(th); if (XPOP) XPOP.dataset.for = th.dataset.k; } };
  $('#xgReset', body).onclick = () => { S.f = {}; draw(); };

  // ----- editing right in the table -----
  const rerender = () => { xgKeep = { t: wrap.scrollTop, l: wrap.scrollLeft }; return REP.debt(el, 'grid'); };
  const goNext = (c, col) => { const i = cur.indexOf(c); if (i >= 0 && cur[i + 1]) xgNext = { name: cur[i + 1].name, k: col.k }; };
  const saveField = async (c, field, val) => { const r = await api('/api/ag/client', { method: 'POST', body: { name: c.name, [field]: val } }); if (r.error) { toast(r.error); return false; } c[field] = val; return true; };
  const startEdit = (td, c, col) => {
    if (col.edit === 'pay') return PAYPLAN.pop(c.name, td, () => { goNextNone(); draw(); });
    const old = col.edit === 'agent' ? c.agent : col.edit === 'num' ? (c[col.field] || '') : (c.note || '');
    let el2;
    if (col.edit === 'agent') { el2 = document.createElement('select'); el2.innerHTML = agentNames.map(n => `<option ${n === c.agent ? 'selected' : ''}>${esc(n)}</option>`).join(''); }
    else { el2 = document.createElement('input'); el2.value = old; if (col.edit === 'num') { el2.className = 'num'; el2.inputMode = 'decimal'; } else el2.maxLength = 500; }
    td.textContent = ''; td.appendChild(el2); el2.focus(); if (el2.select) el2.select();
    let done = false;
    const finish = async (commit, move) => {
      if (done) return; done = true;
      if (!commit) return draw();
      let v = el2.value;
      if (col.edit === 'num') { v = String(v).trim() === '' ? 0 : parseN(v); if (!(v >= 0)) { toast('Число не меньше 0'); return draw(); } }
      if (String(v) === String(old) || (col.edit === 'num' && v === (Number(old) || 0))) return draw();
      const field = col.edit === 'agent' ? 'agent' : col.field;
      if (!(await saveField(c, field, col.edit === 'text' ? String(v).trim() : v))) return draw();
      if (move) goNext(c, col);
      if (col.edit === 'text') draw(); else rerender();
    };
    el2.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); finish(true, true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } };
    el2.onblur = () => finish(true, false);
    if (col.edit === 'agent') el2.onchange = () => finish(true, false);
  };
  const goNextNone = () => { xgNext = null; };
  wrap.onclick = e => {
    if (e.target.closest('thead')) return onHead(e);
    if (!e.target.closest('tbody')) return;
    if (drag?.moved || e.shiftKey || e.ctrlKey || e.metaKey) return; // a range was selected, not a click on one cell
    const tr = e.target.closest('tr'); if (!tr || !tr.dataset.n) return;
    const td = e.target.closest('td.ed');
    if (td && !td.querySelector('input,select') && !e.target.closest('a')) { const c = cur.find(x => x.name === tr.dataset.n), col = COLS.find(x => x.k === td.dataset.k); if (c && col) { tb.querySelectorAll('tr.sel').forEach(x => x.classList.remove('sel')); tr.classList.add('sel'); S.selName = c.name; startEdit(td, c, col); return; } }
    if (e.target.closest('a,button,input,select')) return;
    const was = tr.classList.contains('sel'); tb.querySelectorAll('tr.sel').forEach(x => x.classList.remove('sel')); S.selName = was ? '' : tr.dataset.n; if (!was) tr.classList.add('sel');
  };
  draw();
  if (xgKeep) { wrap.scrollTop = xgKeep.t; wrap.scrollLeft = xgKeep.l; xgKeep = null; }
  if (xgNext) { const nx = xgNext; xgNext = null; const tr = [...tb.rows].find(r => r.dataset.n === nx.name), td = tr && tr.querySelector(`td[data-k="${nx.k}"]`); if (td) { td.scrollIntoView?.({ block: 'nearest' }); td.click(); } }
  $('#repAg', body).onchange = e => { S.agent = e.target.value; REP.debt(el, 'grid'); };
  const setDates = (a, b) => { const def = a === per0[0] && b === per0[1]; RD.from = def ? '' : a; RD.to = def ? '' : b; xgKeep = { t: 0, l: wrap.scrollLeft }; REP.debt(el, 'grid'); };
  const now = () => (RD.on() ? [RD.from, RD.to] : per0); // not dA / dB: the other date may have been changed while this page is still being redrawn
  for (const id of ['rFrom', 'rTo']) {
    const i = $('#' + id, body); let typed = false, tm = null;
    const take = () => {
      clearTimeout(tm); const v = i.value, [a, b] = now(); if (!i.isConnected || v === (id === 'rFrom' ? a : b)) return;
      if (!RD.ok(v)) return; // the year is still being typed
      if (id === 'rFrom') setDates(v, b < v ? v : b); else setDates(a > v ? v : a, v);
    };
    i.onclick = () => { try { i.showPicker?.(); } catch { /* the browser opens it itself */ } };
    i.onkeydown = e => { typed = true; if (e.key === 'Enter') take(); };
    i.onchange = () => { clearTimeout(tm); if (typed) tm = setTimeout(take, 1200); else take(); }; // typed by hand: wait for the whole date
    i.onblur = () => { if (!RD.ok(i.value)) i.value = id === 'rFrom' ? dA : dB; else take(); };
  }
  const rp = $('#rPer', body); if (rp) rp.onclick = () => setDates(...per0);
  // LINKO has answered: show it, but never under the hands (a cell being edited, an open filter or calendar)
  if (RX?.run) RX.run.then(function show() {
    if (!wrap.isConnected || RD.from !== dA || RD.to !== dB) return;
    if (XPOP || document.querySelector('.modal-bg') || (document.activeElement?.matches('input,select,textarea') && body.contains(document.activeElement) && !document.activeElement.closest('.an-dates'))) return setTimeout(show, 1000);
    rerender();
  });
  const perT = own ? ` ${RD.ru(dA, dB)}` : '';
  $('#rCsv', el).onclick = () => own && !RX.m ? toast(RX.err || 'Подождите, данные ещё загружаются') : UI.csv(`аналитика-${own ? `${dA}_${dB}` : d.upload.taken_at}.csv`, [['Клиент', 'Агент', 'Долг $', 'Последняя оплата', 'Дней без оплаты', 'Последняя покупка', 'Срок долга', 'План продаж', ...['Продано', 'Возврат'].map(x => x + perT), 'План сбора', 'Собрано' + perT, 'Остаток клиента', 'Дата оплаты → сумма', 'Ещё оплатит всего', 'Заметка'], ...cur.map(c => { const pl = PAYPLAN.of(c.name); return [c.name, c.agent, Math.round(debtOf(c)), c.lastPay ? UI.dateRu(c.lastPay) : 'не платил', c.payDays ?? '', c.lastBuy ? UI.dateRu(c.lastBuy) : '', REP.BUCKETS.find(b => b[0] === c.bucket)?.[1] || '', Math.round(c.plan || 0), Math.round(fact(c, 'sold')), Math.round(fact(c, 'ret')), Math.round(c.pool || 0), Math.round(fact(c, 'paid')), c.pool ? Math.round(Math.max(0, c.pool - c.paid)) : '', pl.map(x => UI.dm(x.d) + ' - ' + Math.round(x.s) + '$').join(', '), Math.round(pl.reduce((a, x) => a + x.s, 0)), c.note || '']; })]);
};

// ---------- Спящие клиенты ----------
let repSleep = { agent: '', days: 30, view: 'sleep' };
EXT_PAGES.rsleep = async el => {
  const d = await REP.load(), body = REP.shell(el, 'rsleep', d, '<button class="btn gray" id="rCsv">⬇ Excel (CSV)</button>');
  if (d.empty) return REP.empty(body);
  const S = repSleep, f = UI.fmt0;
  const sleeping = d.clients.filter(c => c.lastBuy && c.buyDays > S.days), never = d.clients.filter(c => !c.lastBuy), lost = d.clients.filter(c => c.lost);
  const pool = S.view === 'lost' ? lost : S.view === 'never' ? never : sleeping;
  const list = pool.filter(c => !S.agent || c.agent === S.agent).sort((a, b) => (b.buyDays ?? 0) - (a.buyDays ?? 0) || b.debt - a.debt);
  const byAgent = d.agents.map(a => ({ a: a.agent, s: sleeping.filter(c => c.agent === a.agent).length, l: lost.filter(c => c.agent === a.agent).length, n: never.filter(c => c.agent === a.agent).length, okb: a.okb, akb: a.akb }));
  body.innerHTML = `<div class="kpis">
    ${UI.tile(`Не покупали больше ${S.days} дн.`, f(sleeping.length), { sub: `из ${d.clients.length} клиентов`, tone: sleeping.length ? 'warn' : '' })}
    ${UI.tile('Выпали из АКБ', f(lost.length), { sub: d.prevMonth ? `были активны в прошлом периоде (${d.prevMonth.label}), сейчас нет` : 'появится, когда будет выгрузка прошлого месяца', tone: lost.length ? 'bad' : '' })}
    ${UI.tile('Ни одной покупки', f(never.length), { sub: d.hist.since ? `с ${UI.dateRu(d.hist.since)}` : '' })}
    ${UI.tile('АКБ', `${agTotals(d).akb} / ${agTotals(d).okb}`, { sub: 'активные / все клиенты' })}
  </div>
  <div class="grid">
    ${d.hist.since && REP.days(d.hist.since, REP.today()) < S.days ? `<p class="mut w12" style="margin:0">История загрузок начинается с ${UI.dateRu(d.hist.since)} — это меньше ${S.days} дней, поэтому «давно не покупали» пока считается только с этой даты. Загрузите выгрузки за прошлые месяцы, чтобы видеть картину полностью.</p>` : ''}
    ${UI.panel('По агентам', `<div class="scroll" style="max-height:none"><table><thead><tr><th>Агент</th><th class="n">АКБ / ОКБ</th><th class="n">Спят > ${S.days} дн.</th><th class="n">Выпали из АКБ</th><th class="n">Без покупок</th></tr></thead><tbody>${byAgent.map(x => `<tr><td>${esc(x.a)}</td><td class="n">${x.akb} / ${x.okb}</td><td class="n">${x.s ? UI.pill('warn', String(x.s)) : '0'}</td><td class="n">${x.l ? UI.pill('crit', String(x.l)) : '0'}</td><td class="n">${x.n}</td></tr>`).join('')}</tbody></table></div>`, { cls: 'w12' })}
    ${UI.panel('Клиенты', `<div class="bar"><select id="rV" aria-label="Список"><option value="sleep" ${S.view === 'sleep' ? 'selected' : ''}>Давно не покупали</option><option value="lost" ${S.view === 'lost' ? 'selected' : ''}>Выпали из АКБ</option><option value="never" ${S.view === 'never' ? 'selected' : ''}>Ни одной покупки</option></select>
      ${S.view === 'sleep' ? `<select id="rD" aria-label="Дней">${[14, 30, 45, 60, 90].map(n => `<option value="${n}" ${n === S.days ? 'selected' : ''}>больше ${n} дней</option>`).join('')}</select>` : ''}${REP.agentFilter(d, S.agent)}
      <span class="spacer"></span><button class="btn needs-edit" id="rTask" disabled>Дать задание агентам по выбранным</button></div>
      <div class="scroll"><table><thead><tr><th><input type="checkbox" id="rAll" aria-label="Выбрать все"></th><th>Клиент</th><th>Агент</th><th class="n">Последняя покупка</th><th class="n">Последняя оплата</th><th class="n">Долг</th><th>Заметка</th></tr></thead><tbody>${list.slice(0, 400).map((c, i) => `<tr><td><input type="checkbox" data-i="${i}" aria-label="Выбрать"></td><td><a class="clink" data-client="${esc(c.name)}">${esc(c.name)}</a>${c.phone ? `<br><small><a href="tel:${esc(c.phone)}">${esc(c.phone)}</a></small>` : ''}</td><td>${esc(c.agent)}</td><td class="n">${REP.buy(c)}</td><td class="n">${REP.pay(c)}</td><td class="n">${c.debt ? f(c.debt) : '—'}</td><td><small>${esc(c.note || '')}</small></td></tr>`).join('') || '<tr><td colspan="7" class="empty">Таких клиентов нет 👍</td></tr>'}</tbody></table></div>`, { cls: 'w12' })}
  </div>`;
  const re = () => EXT_PAGES.rsleep(el);
  $('#rV', body).onchange = e => { S.view = e.target.value; re(); };
  const rd = $('#rD', body); if (rd) rd.onchange = e => { S.days = +e.target.value; re(); };
  $('#repAg', body).onchange = e => { S.agent = e.target.value; re(); };
  const boxes = () => [...body.querySelectorAll('input[data-i]')], btn = $('#rTask', body);
  const upd = () => { const n = boxes().filter(b => b.checked).length; btn.disabled = !n; btn.textContent = n ? `Дать задание по ${n} кл.` : 'Дать задание агентам по выбранным'; };
  boxes().forEach(b => b.onchange = upd);
  $('#rAll', body).onchange = e => { boxes().forEach(b => b.checked = e.target.checked); upd(); };
  btn.onclick = async () => {
    const chosen = boxes().filter(b => b.checked).map(b => list[+b.dataset.i]);
    const due = new Date(Date.now() + 7 * 864e5), dueS = UI.localDate(due);
    const text = prompt(`Задание для ${chosen.length} клиентов (срок ${UI.dateRu(dueS)}):`, S.view === 'never' ? 'Сделать первую продажу' : 'Вернуть клиента: визит и заказ');
    if (text === null) return;
    for (const c of chosen) await CRMLocal.request('POST', '/api/ag/tasks', { client: c.name, kind: 'Продажа', text, target: 0, due: dueS });
    if (typeof WK !== 'undefined') WK.give(chosen); // «Возврат спящих» follows whether they buy again
    await CRMLocal.flush(); toast(`Создано заданий: ${chosen.length} · результат — в «Агенты → Возврат спящих»`); re();
  };
  $('#rCsv', el).onclick = () => UI.csv(`спящие-клиенты-${d.upload.taken_at}.csv`, [['Клиент', 'Агент', 'Телефон', 'Последняя покупка', 'Дней без покупок', 'Последняя оплата', 'Долг $'], ...list.map(c => [c.name, c.agent, c.phone || '', c.lastBuy ? UI.dateRu(c.lastBuy) : 'нет', c.lastBuy ? c.buyDays : '', c.lastPay ? UI.dateRu(c.lastPay) : 'нет', UI.c2(c.debt)])]);
};

// ---------- Динамика по месяцам ----------
let repDyn = { agent: '' };
EXT_PAGES.rdyn = async el => {
  const d = await REP.load(), body = REP.shell(el, 'rdyn', d);
  if (d.empty) return REP.empty(body);
  const S = repDyn, f = UI.fmt0, M = d.hist.months.slice(-12), pick = m => (S.agent ? m.agents[S.agent] || { sold: 0, paid: 0, ret: 0, debt: 0, akb: 0, okb: 0 } : m.total);
  if (M.length < 2) {
    body.innerHTML = UI.empty('Нужны данные хотя бы за два месяца', `Сейчас загружен только ${M[0] ? M[0].label.toLowerCase() : 'один период'}. Загрузите в «Агенты → Загрузки» выгрузку «Баланс клиентов» за прошлые месяцы (период с 1-го по последнее число месяца) — и здесь появится сравнение месяц к месяцу.`);
    return;
  }
  const cur = pick(M.at(-1)), prev = pick(M.at(-2)), dp = (a, b) => (b ? Math.round((a - b) / b * 100) : null);
  const chip = (a, b, inv) => { const p = dp(a, b); return p === null ? '' : UI.delta(p, { unit: '%', inverse: inv, title: `К периоду ${M.at(-2).label}` }); };
  const agents = [...new Set(M.flatMap(m => Object.keys(m.agents)))].sort((a, b) => a.localeCompare(b));
  const partial = M.at(-1).to < PLAN.end(M.at(-1).from);
  body.innerHTML = `<div class="bar">${`<select id="repAg" aria-label="Агент"><option value="">Вся команда</option>${agents.map(n => `<option ${n === S.agent ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`}${partial ? `<span class="mut">Период ${M.at(-1).label} ещё не закончился (данные по ${UI.dateRu(M.at(-1).to)}) — сравнивайте с осторожностью.</span>` : ''}</div>
  <div class="kpis">
    ${UI.tile('Продано · ' + M.at(-1).label, '$' + f(cur.sold), { sub: `${M.at(-2).label}: $${f(prev.sold)}`, delta: chip(cur.sold, prev.sold) })}
    ${UI.tile('Собрано', '$' + f(cur.paid), { sub: `было $${f(prev.paid)}`, delta: chip(cur.paid, prev.paid) })}
    ${UI.tile('Долг на конец', '$' + f(cur.debt), { sub: `было $${f(prev.debt)}`, delta: chip(cur.debt, prev.debt, true) })}
    ${UI.tile('АКБ', `${cur.akb}`, { sub: `было ${prev.akb} · ОКБ ${cur.okb}`, delta: chip(cur.akb, prev.akb) })}
  </div>
  <div class="grid">
    ${REP.recordsHTML(REP.records(CRMLocal.engine.getState()), repRec.metric, S.agent)}
    ${UI.panel('Продажи и сбор по месяцам', CH.columns(M.map(m => ({ label: m.from.endsWith('-01') ? m.label.slice(0, 3) + ' ' + m.from.slice(2, 4) : UI.dm(m.from), values: [pick(m).sold, pick(m).paid] })), [{ name: 'Продано', color: 'var(--c1)' }, { name: 'Собрано', color: 'var(--c3)' }], { fmt: UI.fmt0 }), { cls: 'w7' })}
    ${UI.panel('Долг клиентов на конец месяца', CH.columns(M.map(m => ({ label: m.from.endsWith('-01') ? m.label.slice(0, 3) + ' ' + m.from.slice(2, 4) : UI.dm(m.from), values: [pick(m).debt] })), [{ name: 'Долг', color: 'var(--c2)' }], { fmt: UI.fmt0 }), { cls: 'w5' })}
    ${UI.panel('Продажи агентов по месяцам', `<div class="scroll" style="max-height:none"><table><thead><tr><th>Агент</th>${M.map(m => `<th class="n">${m.label}</th>`).join('')}<th class="n">Изменение</th></tr></thead><tbody>${agents.map(a => { const v = M.map(m => m.agents[a]?.sold || 0); return `<tr><td>${esc(a)}</td>${v.map(x => `<td class="n">${f(x)}</td>`).join('')}<td class="n">${UI.delta(dp(v.at(-1), v.at(-2)), { unit: '%' }) || '—'}</td></tr>`; }).join('')}</tbody></table></div>`, { cls: 'w12', sub: 'Продано за месяц (по последней загрузке каждого месяца)' })}
    ${UI.panel('Сбор денег агентов по месяцам', `<div class="scroll" style="max-height:none"><table><thead><tr><th>Агент</th>${M.map(m => `<th class="n">${m.label}</th>`).join('')}<th class="n">Изменение</th></tr></thead><tbody>${agents.map(a => { const v = M.map(m => m.agents[a]?.paid || 0); return `<tr><td>${esc(a)}</td>${v.map(x => `<td class="n">${f(x)}</td>`).join('')}<td class="n">${UI.delta(dp(v.at(-1), v.at(-2)), { unit: '%' }) || '—'}</td></tr>`; }).join('')}</tbody></table></div>`, { cls: 'w12' })}
  </div>`;
  $('#repAg', body).onchange = e => { S.agent = e.target.value; EXT_PAGES.rdyn(el); };
  const rec = $('#repRec', body); if (rec) rec.onclick = e => { const b = e.target.closest('[data-recm]'); if (!b) return; repRec.metric = b.dataset.recm; EXT_PAGES.rdyn(el); };
};

// ---------- Рекорды агентов: the period so far vs the best past period on the same day ----------
// Every upload is a cumulative snapshot of its period, so «sold by the 20th» of any period = its latest upload on or before
// that day. The record of an agent for day N = the best such value over all past periods; compared with the current one.
let repRec = { metric: 'sold' };
REP.records = S => {
  const agentOf = r => r.agent || S.ag.clients[r.client]?.agent || 'Без агента';
  const byP = new Map();
  for (const u of S.ag.uploads) {
    if (u.taken_at < u.period_from || u.taken_at > PLAN.end(u.period_from)) continue; // finals stored as «16.10–16.11» are dated after the period
    (byP.get(u.period_from) || byP.set(u.period_from, []).get(u.period_from)).push(u);
  }
  if (!byP.size) return { k: 0, day: 1, from: '', to: '', periods: 0, past: 0, team: null, agents: [] };
  const curFrom = [...byP.keys()].sort().at(-1), curTaken = byP.get(curFrom).reduce((m, u) => (u.taken_at > m ? u.taken_at : m), curFrom);
  for (const l of byP.values()) l.sort((a, b) => (a.taken_at < b.taken_at ? -1 : a.taken_at > b.taken_at ? 1 : (a.uploaded_at || '') < (b.uploaded_at || '') ? -1 : (a.uploaded_at || '') > (b.uploaded_at || '') ? 1 : a.id - b.id));
  const sumCache = new Map(), sums = u => {
    if (!sumCache.has(u)) { const o = { _: { sold: 0, paid: 0 } }; for (const r of u.rows) { const a = (o[agentOf(r)] ||= { sold: 0, paid: 0 }); a.sold += r.sold || 0; a.paid += r.paid || 0; o._.sold += r.sold || 0; o._.paid += r.paid || 0; } sumCache.set(u, o); }
    return sumCache.get(u);
  };
  const add = (d, n) => UI.localDate(Date.parse(d + 'T12:00:00') + n * 864e5);
  const at = (P, n) => { const t = add(P, n), e = PLAN.end(P), lim = t < e ? t : e; let best = null; for (const u of byP.get(P) || []) if (u.taken_at <= lim) best = u; return best; };
  const k = REP.days(curFrom, curTaken), past = [...byP.keys()].filter(P => P < curFrom).sort();
  const cur = at(curFrom, k), curS = cur ? sums(cur) : { _: { sold: 0, paid: 0 } };
  const names = new Set(Object.keys(curS).filter(a => a !== '_'));
  const cands = past.map(P => { const u = at(P, k); return u && { P, u, s: sums(u) }; }).filter(Boolean);
  for (const c of cands) for (const a of Object.keys(c.s)) if (a !== '_') names.add(a);
  const curve = (P, who, m) => Array.from({ length: k + 1 }, (_, i) => { const u = at(P, i); return u ? sums(u)[who]?.[m] || 0 : null; });
  const one = who => {
    const o = {};
    for (const m of ['sold', 'paid']) {
      let best = null; for (const c of cands) { const v = c.s[who]?.[m] || 0; if (v > 0 && (!best || v > best.v)) best = { v, P: c.P, taken: c.u.taken_at }; }
      const now = curS[who]?.[m] || 0;
      o[m] = { now, best, pct: best ? now / best.v * 100 : null, beat: !!best && now > best.v, curve: curve(curFrom, who, m), bestCurve: best ? curve(best.P, who, m) : null };
    }
    return o;
  };
  const agents = [...names].sort((a, b) => a.localeCompare(b)).map(a => ({ a, ...one(a) }));
  return { k, day: k + 1, from: curFrom, to: curTaken, periods: cands.length, past: past.length, team: one('_'), agents };
};
// the user's dates: «16.09–20.09.2026»
REP.recLabel = (P, n) => { const t = UI.localDate(Date.parse(P + 'T12:00:00') + n * 864e5), e = PLAN.end(P), x = t < e ? t : e; return `${UI.dm(P)}–${UI.dm(x)}.${x.slice(0, 4)}`; };
REP.recSpark = (now, best, beat) => {
  const all = [...now, ...(best || [])].filter(v => v !== null), max = Math.max(1, ...all), n = Math.max(now.length, 2), W = 260, H = 54;
  const xy = arr => arr.map((v, i) => (v === null ? null : [i / (n - 1) * W, H - 3 - v / max * (H - 8)])).filter(Boolean);
  const pts = arr => xy(arr).map(p => p.map(c => c.toFixed(1)).join(',')).join(' ');
  const cur = xy(now), last = cur.at(-1), b = beat ? ' beat' : '';
  return `<svg class="rec-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    ${best ? `<polyline class="rs-best" points="${pts(best)}"/>` : ''}
    ${cur.length ? `<polygon class="rs-area${b}" points="${cur[0][0].toFixed(1)},${H} ${pts(now)} ${last[0].toFixed(1)},${H}"/><polyline class="rs-now${b}" points="${pts(now)}"/>` : ''}
  </svg>${cur.length ? `<i class="rs-dot${b}" style="left:${(last[0] / W * 100).toFixed(2)}%;top:${(last[1] / H * 100).toFixed(2)}%"></i>` : ''}`;
};
REP.recordsHTML = (R, metric, only) => {
  if (!R.from) return '';
  const f = UI.fmt0, M = { sold: 'Продажи', paid: 'Сбор денег' }, curL = REP.recLabel(R.from, R.k);
  const list = R.agents.filter(x => !only || x.a === only), withRec = list.filter(x => x[metric].best);
  const beat = withRec.filter(x => x[metric].beat).length;
  const sorted = list.slice().sort((a, b) => (b[metric].pct ?? -1) - (a[metric].pct ?? -1) || b[metric].now - a[metric].now);
  const metricBlock = (x, m, main) => {
    const o = x[m], pct = o.pct, w = pct === null ? 0 : Math.min(100, pct), over = o.beat ? Math.min(100, (o.now - o.best.v) / o.best.v * 100) : 0;
    const status = !o.best ? `<span class="rec-st new">рекорда ещё нет</span>`
      : o.beat ? `<span class="rec-st beat">🏆 Новый рекорд +${Math.round(pct - 100)}%</span>`
      : `<span class="rec-st gap">до рекорда $${f(o.best.v - o.now)}</span>`;
    const fill = o.beat ? 100 - over / 2 : w;
    return `<div class="rec-m ${main ? 'main' : 'sub'}${o.beat ? ' is-beat' : ''}">
      <div class="rec-mh"><span class="rec-ml">${M[m]}</span>${status}</div>
      <div class="rec-nums"><div><div class="rec-cap">Сейчас · ${curL}</div><div class="rec-now">$${f(o.now)}</div></div>
        <div class="rec-vs">${o.best ? `<div class="rec-cap">Рекорд · ${REP.recLabel(o.best.P, R.k)}</div><div class="rec-best">$${f(o.best.v)}</div>` : '<div class="rec-cap">Рекорд</div><div class="rec-best">—</div>'}</div></div>
      <div class="rec-bar" role="img" aria-label="${M[m]}: ${pct === null ? 'нет рекорда' : Math.round(pct) + '% от рекорда'}"><i style="width:${fill}%"></i>${o.beat ? `<b style="left:${fill}%;width:${100 - fill}%"></b>` : ''}${o.best ? `<s style="left:${o.beat ? fill : 100}%"></s>` : ''}<em>${pct === null ? '' : Math.round(pct) + '%'}</em></div>
      ${main ? `<div class="rec-sw">${REP.recSpark(o.curve, o.bestCurve, o.beat)}</div>` : ''}
    </div>`;
  };
  const initials = n => n.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const card = (x, i) => {
    const other = metric === 'sold' ? 'paid' : 'sold', both = x.sold.beat && x.paid.beat;
    return `<article class="rec-card${x[metric].beat ? ' beat' : ''}">
      <header><span class="rec-rank">${x[metric].best ? i + 1 : '·'}</span><span class="rec-av">${esc(initials(x.a))}</span><div class="rec-who"><b>${esc(x.a)}</b><small>${x[metric].best ? `${Math.round(x[metric].pct)}% от своего рекорда` : 'нет прошлых периодов'}</small></div>${both ? '<span class="rec-crown" title="Рекорд и по продажам, и по сбору">👑</span>' : ''}</header>
      ${metricBlock(x, metric, true)}${metricBlock(x, other, false)}
    </article>`;
  };
  const t = R.team[metric];
  const tools = `<div class="rec-seg" role="tablist" aria-label="Показатель">${Object.entries(M).map(([k, v]) => `<button type="button" role="tab" data-recm="${k}" aria-selected="${k === metric}">${v}</button>`).join('')}</div>`;
  return UI.panel(`🏆 Рекорды агентов · ${R.day}-й день периода`, R.periods ? `<div class="rec-hero">
      <div class="rec-k"><span>Сравниваем</span><b>${curL}</b><small>с теми же днями ${R.periods} ${UI.plural(R.periods, 'прошлого периода', 'прошлых периодов', 'прошлых периодов')}</small></div>
      <div class="rec-k gold"><span>Побили свой рекорд</span><b>${beat}<em> из ${withRec.length}</em></b><small>${M[metric].toLowerCase()} · пересчёт с каждой загрузкой</small></div>
      <div class="rec-k"><span>Команда · ${M[metric].toLowerCase()}</span><b>$${f(t.now)}</b><small>${t.best ? `рекорд $${f(t.best.v)} · ${REP.recLabel(t.best.P, R.k)} · ${t.beat ? `<span class="pos">+${Math.round(t.pct - 100)}%</span>` : `${Math.round(t.pct)}%`}` : 'рекорда пока нет'}</small></div>
    </div><div class="rec-legend"><span><i class="now"></i>этот период по дням</span><span><i class="best"></i>рекордный период по дням</span></div><div class="rec-grid">${sorted.map(card).join('')}</div>`
    : UI.empty('Пока не с чем сравнивать', `Нужна хотя бы одна загрузка прошлого периода, сделанная не позже ${R.day}-го дня периода. С ежедневными загрузками рекорды появятся автоматически.`),
  { cls: 'w12', sub: 'Рекорд — лучший результат агента за такое же число дней в любом прошлом периоде. Побил — этот период станет новой планкой для следующих.', tools: `<span id="repRec">${tools}</span>` });
};

// ---------- По дням / неделям / месяцам: what was sold and collected each day (the difference between daily uploads) ----------
REP.daily = S => {
  const ups = S.ag.uploads.slice().sort((a, b) => (a.taken_at < b.taken_at ? -1 : a.taken_at > b.taken_at ? 1 : a.id - b.id));
  const last = new Map(); for (const u of ups) last.set(u.period_from + '|' + u.taken_at, u); // one (the latest) upload per day and period
  const byPer = new Map(); for (const u of last.values()) (byPer.get(u.period_from) || byPer.set(u.period_from, []).get(u.period_from)).push(u);
  const days = new Map();
  for (const list of byPer.values()) {
    list.sort((a, b) => (a.taken_at < b.taken_at ? -1 : 1));
    let prev = null;
    for (const u of list) {
      const was = new Map(prev ? prev.rows.map(r => [r.client, r]) : []), day = (days.get(u.taken_at) || days.set(u.taken_at, { date: u.taken_at, sold: 0, paid: 0, ret: 0, agents: {}, first: !prev }).get(u.taken_at));
      for (const r of u.rows) {
        const p = was.get(r.client) || { sold: 0, paid: 0, ret: 0 }, agent = r.agent || S.ag.clients[r.client]?.agent || 'Без агента';
        const ds = r.sold - p.sold, dp = r.paid - p.paid, dr = r.ret - p.ret, a = (day.agents[agent] ||= { sold: 0, paid: 0, ret: 0 });
        day.sold += ds; day.paid += dp; day.ret += dr; a.sold += ds; a.paid += dp; a.ret += dr;
      }
      if (!prev) day.from = u.period_from;
      prev = u;
    }
  }
  return [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
};
REP.weekStart = d => { const x = new Date(d + 'T12:00:00'), wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); return UI.localDate(x.getTime()); };
let repDays = { by: 'day', agent: '' };
EXT_PAGES.rdays = async el => {
  const d = await REP.load(), body = REP.shell(el, 'rdays', d, '<button class="btn gray" id="rCsv">⬇ Excel (CSV)</button>');
  if (d.empty) return REP.empty(body);
  const S = repDays, f = UI.fmt0, days = REP.daily(CRMLocal.engine.getState());
  const agents = [...new Set(days.flatMap(x => Object.keys(x.agents)))].sort((a, b) => a.localeCompare(b));
  const val = (x, k) => (S.agent ? x.agents[S.agent]?.[k] || 0 : x[k]);
  const key = x => (S.by === 'day' ? x.date : S.by === 'week' ? REP.weekStart(x.date) : x.date.slice(0, 7));
  const label = k => (S.by === 'day' ? UI.dateRu(k) : S.by === 'week' ? `${UI.dm(k)}–${UI.dm(UI.localDate(Date.parse(k + 'T12:00:00') + 6 * 864e5))}` : REP.month(k + '-01'));
  const groups = new Map();
  for (const x of days) { const k = key(x), g = groups.get(k) || groups.set(k, { k, sold: 0, paid: 0, ret: 0, n: 0, first: false, agents: {} }).get(k); g.sold += val(x, 'sold'); g.paid += val(x, 'paid'); g.ret += val(x, 'ret'); g.n++; if (x.first) g.first = true; for (const [a, v] of Object.entries(x.agents)) { const t = (g.agents[a] ||= { sold: 0, paid: 0 }); t.sold += v.sold; t.paid += v.paid; } }
  const G = [...groups.values()];
  const firstNote = days.length && days[0].first ? `Первая загрузка (${UI.dateRu(days[0].date)}) содержит всё, что было с ${UI.dateRu(days[0].from)} — поэтому этот день большой. Дальше каждый день — только прирост.` : '';
  body.innerHTML = `<div class="bar"><select id="dBy" aria-label="Шаг"><option value="day" ${S.by === 'day' ? 'selected' : ''}>По дням</option><option value="week" ${S.by === 'week' ? 'selected' : ''}>По неделям (пн–вс)</option><option value="month" ${S.by === 'month' ? 'selected' : ''}>По календарным месяцам</option></select>
      <select id="repAg" aria-label="Агент"><option value="">Вся команда</option>${agents.map(n => `<option ${n === S.agent ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <span class="mut">Загружено дней: ${days.length}${days.length ? ` · с ${UI.dateRu(days[0].date)} по ${UI.dateRu(days.at(-1).date)}` : ''}</span></div>
    ${days.length < 2 ? `<p class="mut">Пока загружен ${days.length} день. Загружайте баланс каждый день (можно несколько раз — сохранится последний за день), и здесь появится, сколько продано и собрано в каждый день, неделю и месяц.</p>` : ''}
    <div class="grid">
      ${UI.panel(`Продано и собрано ${S.by === 'day' ? 'по дням' : S.by === 'week' ? 'по неделям' : 'по месяцам'}`, CH.columns(G.slice(-31).map(g => ({ label: S.by === 'day' ? UI.dm(g.k) : S.by === 'week' ? UI.dm(g.k) : REP.MONTHS[+g.k.slice(5, 7) - 1].slice(0, 3), values: [Math.max(0, g.sold), Math.max(0, g.paid)] })), [{ name: 'Продано', color: 'var(--c1)' }, { name: 'Собрано', color: 'var(--c3)' }], { fmt: UI.fmt0 }), { cls: 'w12', sub: firstNote })}
      ${UI.panel('Таблица', `<div class="scroll"><table><thead><tr><th>${S.by === 'day' ? 'День' : S.by === 'week' ? 'Неделя' : 'Месяц'}</th><th class="n">Продано</th><th class="n">Возвраты</th><th class="n">Собрано денег</th>${S.agent ? '' : agents.map(a => `<th class="n">${esc(a.split(' ')[0])}<br><small>прод. / сбор</small></th>`).join('')}</tr></thead><tbody>${G.slice().reverse().map(g => `<tr><td>${label(g.k)}${g.first ? ' <small class="mut">(с начала периода)</small>' : ''}${S.by !== 'day' ? `<br><small class="mut">загрузок за дни: ${g.n}</small>` : ''}</td><td class="n"><b>${f(g.sold)}</b></td><td class="n">${f(g.ret)}</td><td class="n"><b>${f(g.paid)}</b></td>${S.agent ? '' : agents.map(a => `<td class="n">${f(g.agents[a]?.sold || 0)}<br><small>${f(g.agents[a]?.paid || 0)}</small></td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr><td><b>Всего</b></td><td class="n"><b>${f(G.reduce((a, g) => a + g.sold, 0))}</b></td><td class="n">${f(G.reduce((a, g) => a + g.ret, 0))}</td><td class="n"><b>${f(G.reduce((a, g) => a + g.paid, 0))}</b></td>${S.agent ? '' : agents.map(() => '<td></td>').join('')}</tr></tfoot></table></div>`, { cls: 'w12', sub: 'Сколько продано и собрано именно за этот день / неделю / месяц — разница между ежедневными загрузками' })}
    </div>`;
  $('#dBy', body).onchange = e => { S.by = e.target.value; EXT_PAGES.rdays(el); };
  $('#repAg', body).onchange = e => { S.agent = e.target.value; EXT_PAGES.rdays(el); };
  $('#rCsv', el).onclick = () => UI.csv(`продажи-и-сбор-${S.by}.csv`, [['Период', 'Продано', 'Возвраты', 'Собрано', ...agents.flatMap(a => [a + ' продано', a + ' собрано'])], ...G.map(g => [label(g.k), UI.c2(g.sold), UI.c2(g.ret), UI.c2(g.paid), ...agents.flatMap(a => [UI.c2(g.agents[a]?.sold || 0), UI.c2(g.agents[a]?.paid || 0)])])]);
};

// The money part of «Пульс» (16.12.2026, the owner: «Оплаты», «Мой день» and «Пульс» are one page now).
//   PULSE.hero    — the blue strip: the plan period (sales and collection against the plan) + today;
//   (21.12.2026, the owner: the board «Кто сколько собрал и продал» is gone — the agents' cards show the same sums; the strip is one low row)
//   PULSE.overlay — puts the same sums into the agents' cards, the day and the table of «Пульс» (field.js);
//   PULSE.dayMoney — every client's money of one agent's day (in the opened day of field.js).
// Whose money it is: the agent the CLIENT belongs to (as in LINKO's balance and in the plans), whoever typed the payment in and whether
// the client was on today's route or not. The server (field-watch) counts by the LINKO user who made the record, so a payment typed in
// by the supervisor and the card payments «по балансу» were missing there.
// Sources: the plan period loaded in the CRM — LX.model() (live from LINKO); earlier days — LINKO directly (memory only),
// and when LINKO does not answer — the difference between the saved client balances.
window.EXT_PAGES = window.EXT_PAGES || {};

const PULSE = {
  cache: new Map(), // 'from|to' → { busy, rows, err, at }
  redraw: null, // field.js: called when an earlier day has come from LINKO
  t0: () => UI.localDate(Date.now()),
  add: (d, n) => UI.localDate(Date.parse(d + 'T12:00:00') + n * 864e5),
  m: v => ((+v || 0) < -0.004 ? '−' : '') + '$' + UI.fmt0(Math.abs(+v || 0)),
  nk: s => LX.norm(s),
  ups: () => CRMLocal.engine?.getState().ag.uploads || [],
  // the CRM data of this browser belongs to the person signed in (otherwise «Пульс» shows only the shared database)
  has: () => !window.CLOUD?.gate?.() && typeof LX !== 'undefined' && (LX.has() || PULSE.ups().length > 0),
  base: () => (LX.has() && LX.st()?.from) || '9999-12-31',

  // ---------- who paid and ordered ----------
  // one row = one payment / order / return: { k: 'pay'|'ord'|'ret', d, time, client, agent, sum, way, by, bal }
  rowsOf: M => [
    ...M.payments.map(p => ({ k: 'pay', d: p.date, time: p.time, client: p.client, agent: p.agent, sum: p.amount, way: LX.pt(p.ptype), by: p.courier || p.by, bal: !!p.bal })),
    ...M.ords.map(o => ({ k: 'ord', d: o.date, time: o.time, client: o.client, agent: o.agent, sum: o.sum, id: o.id })),
    ...M.returns.map(r => ({ k: 'ret', d: r.date, time: '', client: r.client, agent: r.agent, sum: r.sum }))],
  now() { const M = LX.model(); if (PULSE._m !== M) { PULSE._m = M; PULSE._r = PULSE.rowsOf(M); } return PULSE._r; },
  // the final balance of a plan period: the one that runs past its last day, LINKO's own file before the one the CRM glued together
  finalOf: P => PULSE.ups().filter(u => u.period_from === P).sort((a, b) => (a.period_to < b.period_to ? 1 : a.period_to > b.period_to ? -1 : !!a.synth - !!b.synth || b.id - a.id))[0] || null,
  async fetch(from, to) {
    const [pays, orders, rets] = await LX.rowsOf(['pays', 'orders', 'returns'], from, to);
    const cur = LX.curOf(orders) || LX.model().cur, inDays = r => r.date >= from && r.date <= to;
    const { payments } = LX.mapPays(pays, LX.curOf(pays) || cur);
    const rows = PULSE.rowsOf({ payments: payments.filter(inDays), returns: LX.mapRets(rets, cur).filter(inDays),
      ords: LX.mapOrds(orders.filter(o => !o['currency.name'] || o['currency.name'] === cur)).filter(o => inDays(o) && !LX.dead(o.status)) });
    // a whole plan period: what LINKO's balance counts over the payments list (card, bank) is added, as LX.model does for the current one
    const fin = PLAN.from(from) === from && PLAN.end(from) === to ? PULSE.finalOf(from) : null;
    if (fin && fin.period_to >= to) {
      const tx = new Map(); for (const r of rows) if (r.k === 'pay') tx.set(r.client, (tx.get(r.client) || 0) + r.sum);
      for (const r of fin.rows) { const x = (r.paid || 0) - (tx.get(r.client) || 0); if (x > 0.005) rows.push({ k: 'pay', d: to, time: '', client: r.client, agent: LX.clientAgent(r.client, '') || r.agent, sum: x, way: LX.pt('card'), by: '', bal: true }); }
    }
    return rows;
  },
  // without LINKO: what each client's balance gained between two saved balances; a gap between them comes as one sum on the later day
  fromBalances(from, to) {
    const out = [], by = new Map(); let gap = false, bad = true; // bad: a sum would take in days before «from» (or there is no balance at all) — not shown
    for (const u of PULSE.ups()) (by.get(u.period_from) || by.set(u.period_from, []).get(u.period_from)).push(u);
    // a plan period without a single balance inside the dates: the sum would silently miss it; balances that stop before «to» — a gap
    for (let P = PLAN.from(from); P <= to; P = PULSE.add(PLAN.end(P), 1)) {
      const z = PLAN.end(P) < to ? PLAN.end(P) : to, L = by.get(P);
      if (!L) return { rows: [], gap, bad: true };
      if (!L.some(u => u.taken_at >= z)) gap = true;
    }
    for (const [P, list] of by) {
      const end = PLAN.end(P);
      list.sort((a, b) => (a.taken_at < b.taken_at ? -1 : a.taken_at > b.taken_at ? 1 : a.id - b.id));
      let was = new Map(), last = PULSE.add(P, -1);
      for (const u of list) {
        const d = u.taken_at > end ? end : u.taken_at; // the final balance is dated after the period: its money belongs to the last day
        if (d >= from && d <= to) {
          if (PULSE.add(last, 1) < from) return { rows: [], gap, bad: true };
          bad = false; if (PULSE.add(last, 1) < d) gap = true;
          for (const r of u.rows) {
            const p = was.get(r.client) || {};
            for (const [k, f] of [['pay', 'paid'], ['ord', 'sold'], ['ret', 'ret']]) { const x = (r[f] || 0) - (p[f] || 0); if (Math.abs(x) > 0.005) out.push({ k, d, time: '', client: r.client, agent: LX.clientAgent(r.client, '') || r.agent, sum: x, way: '', by: '' }); }
          }
        }
        was = new Map(u.rows.map(r => [r.client, r])); last = d;
      }
    }
    return { rows: out, gap, bad };
  },
  // rows of any days + how they were got: { rows, busy, note }
  get(from, to) {
    const base = PULSE.base(), rows = to >= base ? PULSE.now().filter(r => r.d >= from && r.d <= to) : [];
    if (from >= base) return { rows, busy: false, note: '' };
    const z = to < base ? to : PULSE.add(base, -1), key = from + '|' + z, can = typeof LIVE !== 'undefined' && !!LIVE.key();
    let c = PULSE.cache.get(key);
    if (can && (!c || (!c.busy && Date.now() - c.at > (c.err ? 60000 : 15 * 60000)))) {
      c = { busy: true, rows: c?.rows || null, at: Date.now() }; PULSE.cache.set(key, c);
      const job = c;
      PULSE.fetch(from, z).then(r => { job.rows = r; }, e => { job.err = String(e.message || e); }).finally(() => { job.busy = false; job.at = Date.now(); PULSE.redraw?.(); });
    }
    if (c?.rows) return { rows: c.rows.concat(rows), busy: false, note: '' };
    if (c?.busy) return { rows, busy: true, note: '' };
    const B = PULSE.fromBalances(from, z), why = c?.err ? 'LINKO не ответил' : 'На этом устройстве нет ключа LINKO';
    if (B.bad) return { rows, busy: false, none: true, note: `${why}, поэтому ${to >= base ? `показаны только дни с ${UI.dateRu(base)}` : 'списка клиентов за эти дни нет'}.` };
    return { rows: B.rows.concat(rows), busy: false, note: `${why} — прошлые дни взяты из сохранённых балансов${B.gap ? '; если в какой-то день баланс не загружался, его сумма попала в следующий день' : ''}.` };
  },
  // sums of one day by agent; null — that day is not known exactly (an earlier day not asked from LINKO yet)
  daySums(day) {
    let rows = null;
    if (day >= PULSE.base()) rows = PULSE.now().filter(r => r.d === day);
    else for (const [k, c] of PULSE.cache) { const [a, b] = k.split('|'); if (c.rows && a <= day && day <= b) { rows = c.rows.filter(r => r.d === day); break; } }
    if (!rows) return null;
    const m = new Map();
    for (const r of rows) {
      const k = PULSE.nk(r.agent), x = m.get(k) || m.set(k, PULSE.zero()).get(k);
      if (r.k === 'pay') { x.paid += r.sum; x.paid_n++; } else if (r.k === 'ord') { x.orders += r.sum; x.orders_n++; } else x.returns += r.sum;
    }
    return m;
  },
  zero: () => ({ orders: 0, orders_n: 0, paid: 0, paid_n: 0, returns: 0 }),
  crmAgents() { const s = new Set(); for (const c of Object.values(CRMLocal.engine.getState().ag.clients || {})) if (c.agent) s.add(PULSE.nk(c.agent)); return s; },
  overlay(D) {
    const days = new Map(), mine = PULSE.crmAgents();
    const put = (day, name, L) => {
      if (!name) return L;
      const k = PULSE.nk(LX.agentName(name)); if (!mine.has(k)) return L;
      if (!days.has(day)) days.set(day, PULSE.daySums(day));
      const S = days.get(day); return S ? { ...(L || {}), ...(S.get(k) || PULSE.zero()) } : L;
    };
    for (const r of D.rows) r.linko = put(r.day, r.agent_name, r.linko);
    for (const r of D.routes) r.stats = put(D.range[0], r.agent_name, r.stats);
  },
  // the route of the day: agent → client → true (planned) / false (a visit LINKO calls «внеплановый»)
  routes(D) {
    const R = new Map();
    for (const r of D.routes) R.set(PULSE.nk(LX.agentName(r.agent_name)), new Map((r.stops || []).map(s => [PULSE.nk(s.name), !(s.tasks || []).some(t => t.type === 'no_plan_visit')])));
    return R;
  },

  // ---------- the blue strip ----------
  // whose money is shown: the agents chosen above; nothing when they are not in this browser's data (another supervisor's agents)
  match(D, agent) {
    const mine = PULSE.crmAgents(), names = D.agents.filter(a => !agent || a.id === agent).map(a => a.linko && PULSE.nk(LX.agentName(a.linko))).filter(n => n && mine.has(n));
    return { names: new Set(names), show: agent || D.scope !== 'all' ? names.length > 0 : true };
  },
  // in a supervisor's scope: his agents and those without any GPS device (nobody else would show them)
  mine(D, agent, X, name) { const k = PULSE.nk(name); return agent ? X.names.has(k) : D.scope === 'all' || X.names.has(k) || !D.known?.has(k); },
  async hero(D, agent) {
    if (D.range[0] < PULSE.base()) PULSE.get(D.range[0], D.range[0]); // an earlier day: its exact sums are asked from LINKO, then the page is redrawn
    const X = PULSE.match(D, agent); if (!X.show) return '';
    const Q = await MY.cached(); if (Q.empty || !Q.d) return '';
    const t0 = PULSE.t0(), one = agent || D.scope !== 'all' ? Q.d.agents.filter(a => PULSE.mine(D, agent, X, a.agent)) : Q.d.agents;
    if (!one.length) return '';
    const d = { ...Q.d, agents: one }, ok = new Set(one.map(a => PULSE.nk(a.agent))), T = agTotals(d), S = LX.has() ? PULSE.daySums(t0) : null;
    let today = null;
    if (S) {
      const s = PULSE.zero(); for (const [k, x] of S) if (one === Q.d.agents || ok.has(k)) { s.orders += x.orders; s.paid += x.paid; }
      const grace = PLAN.day() === 16 && REP.days(PLAN.from(t0), t0) < (CRMLocal.grace?.DAYS || 0); // the 16th–17th: the money still belongs to the period that has ended
      today = { sold: s.orders, paid: s.paid, grace };
    }
    return PULSE.strip(d, T, today, agent ? one.map(a => a.agent).join(', ') : '');
  },
  // one low row: the period, sales, collection; the white mark on a bar — where the team should be by the calendar
  strip(d, T, today, who) {
    const f = UI.fmt0, fc = d.forecast, pace = agPace(d), end = fc.period_end || d.upload.period_to;
    const g = (title, now, plan, word, day, grace) => {
      const p = plan > 0 ? now / plan : null, tone = p === null ? '' : p >= 1 ? ' ok' : pace !== null && p < pace * 0.6 ? ' lag' : pace !== null && p < pace * 0.9 ? ' mid' : '';
      const left = plan ? (now < plan ? `осталось ${word} <b>$${f(plan - now)}</b>` : '<b>план закрыт ✓</b>') : 'план не задан';
      // «Сегодня» — a big green tile with the sum alone: the owner looks at it first and wants no daily target next to it
      const t = day == null ? '' : `<div class="pl-day"${grace ? ' title="Деньги 16–17 числа идут в прошлый период"' : ''}><span>Сегодня</span><b>$${f(day)}</b></div>`;
      return `<div class="pl-g"><div class="pl-m"><div class="pl-g1"><span>${title}</span><b>$${f(now)}</b>${plan ? `<small>из $${f(plan)}</small>` : ''}${p === null ? '' : `<span class="pct-tag${tone}">${Math.round(p * 100)}%</span>`}</div>
        <div class="oilbar"><i class="${p >= 1 ? 'done' : tone === ' lag' ? 'low' : ''}" style="width:${p === null ? 0 : Math.min(p, 1) * 100}%"></i>${pace !== null && p !== null ? `<b style="left:calc(${Math.min(pace, 1) * 100}% - 1.5px)" title="По графику: ${Math.round(pace * 100)}%"></b>` : ''}</div>
        <div class="pl-g2">${left}</div></div>${t}</div>`;
    };
    // what LINKO has today but the sums do not take in (another currency and the like) must stay visible
    const t0 = PULSE.t0(), skip = LX.has() ? LX.model().skipped.filter(p => p.date === t0 && p.amount > 0 && !/возврат/.test(p.why)) : [];
    return `<section class="hero pl-strip" aria-label="Итоги периода"><div class="pl-per" title="Данные на ${UI.dateRu(d.upload.taken_at)}"><b>${UI.dm(d.upload.period_from)} — ${UI.dm(end)}</b><span>${who ? esc(who) + ' · ' : ''}${fc.projectable ? `${fc.days_left} ${UI.plural(fc.days_left, 'день', 'дня', 'дней')} до конца` : `данные на ${UI.dm(d.upload.taken_at)}`}</span></div>
      ${g('Продажи', T.sold, T.plan, 'продать', today?.sold)}${g('Сбор', T.paid, T.pool, 'собрать', today?.paid, today?.grace)}</section>
      ${skip.length ? `<p class="mut fd-note pl-skip">⚠ Сегодня не вошло в сумму: ${skip.map(p => `${LX.cl(p.client)} ${UI.fmt0(p.amount)} ${esc(p.cur)} (${esc(p.why)})`).join(' · ')}</p>` : ''}`;
  },

  // ---------- the clients of a day ----------
  debts() { const u = PULSE.ups().slice().sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : b.id - a.id))[0], m = new Map(); for (const r of u?.rows || []) if (r.b1 < 0) m.set(r.client, -r.b1); return m; },
  NAME: { pay: 'оплата', ord: 'заказ', ret: 'возврат' },
  // the clients of some rows: one line per client with his payments and orders together
  clients(rows, R) {
    const m = new Map();
    for (const r of rows) {
      const k = r.agent + '\u0001' + r.client;
      const c = m.get(k) || m.set(k, { client: r.client, agent: r.agent, pay: 0, ord: 0, ret: 0, rows: [], plan: R ? R.get(PULSE.nk(r.agent))?.get(PULSE.nk(r.client)) === true : null }).get(k);
      c[r.k] += r.sum; c.rows.push(r);
    }
    return [...m.values()].sort((a, b) => b.pay - a.pay || b.ord - a.ord);
  },
  when: (r, multi) => `${multi ? UI.dm(r.d) + ' ' : ''}${esc(r.time || (r.bal ? 'по балансу' : ''))}`.trim(),
  plain: html => html.replace('<table>', '<table class="noxg">'), // no Excel-like filters over this table
  table(C, { agent = false, multi = false } = {}) {
    const debt = PULSE.debts(), m = PULSE.m, dash = '<span class="mut">—</span>', hasR = C.some(c => c.plan !== null);
    return PULSE.plain(LX.table(['Клиент', ...(agent ? ['Агент'] : []), '#Собрано', '#Заказ', ...(hasR ? ['Где'] : []), 'Когда', 'Способ оплаты', '#Долг остался'], C.map(c => {
      const when = c.rows.slice().sort((a, b) => (a.d + a.time).localeCompare(b.d + b.time)).map(r => `${PULSE.when(r, multi)} ${PULSE.NAME[r.k]}${c.rows.length > 1 ? ' ' + m(r.sum) : ''}`.trim());
      const ways = [...new Set(c.rows.filter(r => r.k === 'pay' && r.way).map(r => r.way))], owe = debt.get(c.client);
      return `<tr><td>${LX.cl(c.client)}</td>${agent ? `<td>${esc(c.agent)}</td>` : ''}
        <td class="n">${c.pay ? `<b class="pos">${m(c.pay)}</b>` : dash}</td><td class="n">${c.ord ? `<b>${m(c.ord)}</b>` : dash}${c.ret ? `<br><small class="neg">возврат ${m(c.ret)}</small>` : ''}</td>
        ${hasR ? `<td><em class="fd-tag${c.plan ? '' : ' out'}">${c.plan ? 'маршрут' : 'вне маршрута'}</em></td>` : ''}
        <td><small>${when.slice(0, 6).join('<br>')}${when.length > 6 ? `<br>…ещё ${when.length - 6}` : ''}</small></td><td>${ways.map(x => `<span class="chip">${esc(x)}</span>`).join(' ') || dash}</td>
        <td class="n">${owe ? m(owe) : '<span class="pos">0</span>'}</td></tr>`;
    }), { max: '620px' }));
  },
  // the money of one agent on the opened day — every client, on the route or not (in the day view of field.js)
  dayMoney(D, name, day) {
    if (!name || !PULSE.has()) return '';
    const k = PULSE.nk(LX.agentName(name)); if (!PULSE.crmAgents().has(k) || !PULSE.daySums(day)) return '';
    const R = day === D.range[0] && D.routes.length ? PULSE.routes(D) : null; // the route is loaded for the first day of the page only
    const C = PULSE.clients(PULSE.get(day, day).rows.filter(r => PULSE.nk(r.agent) === k), R), out = C.filter(c => c.plan === false), sum = (l, f) => l.reduce((a, c) => a + c[f], 0);
    return `<h4 class="fd-h4">Заказы и оплаты дня <small class="mut">все клиенты агента — и по маршруту, и вне маршрута</small></h4>${C.length
      ? `<p class="dp-tot">собрано <b class="pos">${PULSE.m(sum(C, 'pay'))}</b> · заказы <b>${PULSE.m(sum(C, 'ord'))}</b>${out.length ? ` · из них вне маршрута: собрано <b>${PULSE.m(sum(out, 'pay'))}</b>, заказы <b>${PULSE.m(sum(out, 'ord'))}</b>` : ''}</p>${PULSE.table(C)}`
      : '<p class="mut">За этот день заказов и оплат нет.</p>'}`;
  },

  css() {
    if (document.getElementById('plCss')) return;
    const s = document.createElement('style'); s.id = 'plCss';
    s.textContent = `#fdHero .pl-strip{display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1fr);gap:6px 28px;align-items:center;padding:10px 18px;margin:0 0 12px;border-radius:16px}
.pl-per{display:flex;flex-direction:column;gap:2px;white-space:nowrap}.pl-per b{font-size:16px;color:#fff}.pl-per span{font-size:12.5px;color:rgba(255,255,255,.85);max-width:240px;overflow:hidden;text-overflow:ellipsis}
.pl-g{min-width:0;display:flex;align-items:stretch;gap:16px}.pl-m{flex:1;min-width:0}.pl-g1{display:flex;align-items:baseline;gap:8px;color:rgba(255,255,255,.85);font-size:13px}.pl-g1 b{font-size:20px;color:#fff;font-variant-numeric:tabular-nums}.pl-g1 small{color:rgba(255,255,255,.85)}.pl-g1 .pct-tag{margin-left:auto}
.pl-g .oilbar{height:7px;margin:5px 0}.pl-g2{font-size:12.5px;color:rgba(255,255,255,.88)}.pl-g2 b{color:#fff;font-variant-numeric:tabular-nums}
.pl-day{flex:0 0 250px;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;padding:0 14px;border-radius:12px;background:rgba(48,209,88,.3);box-shadow:inset 0 0 0 1px rgba(127,240,164,.6);color:rgba(255,255,255,.92);font-size:12.5px;line-height:1.2;white-space:nowrap}
.pl-day b{font-size:41px;line-height:1.05;letter-spacing:-.03em;color:#fff;font-variant-numeric:tabular-nums}
.pl-skip{margin:-4px 0 12px}
@media (max-width:1400px){.pl-g{gap:12px}.pl-day{flex-basis:190px;padding:0 12px}.pl-day b{font-size:32px}}
@media (max-width:1240px){.pl-g{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 12px;align-items:baseline}.pl-m{display:contents}.pl-g1,.pl-g .oilbar{grid-column:1/-1}.pl-day{flex-direction:row;justify-content:flex-start;align-items:baseline;gap:6px;order:1;padding:0;background:none;box-shadow:none}.pl-day b{font-size:24px;line-height:20px;color:#a6ffc0}.pl-g2{order:2;text-align:right;line-height:1.2}.pl-g .oilbar{margin-bottom:3px}}
@media (max-width:760px){#fdHero .pl-strip{grid-template-columns:1fr 1fr;align-items:start;gap:8px 14px;padding:10px 14px}.pl-per{grid-column:1/-1;flex-direction:row;justify-content:space-between;align-items:baseline}.pl-g1{flex-wrap:wrap;gap:0 6px}.pl-g1>span:first-child{flex:1}.pl-g1 b{order:3;flex-basis:100%;font-size:18px}.pl-g1 small{order:4}.pl-g{grid-template-columns:minmax(0,1fr)}.pl-g .oilbar{margin-bottom:6px}.pl-day{flex-direction:column;align-items:stretch;gap:2px;margin-bottom:3px}.pl-day b{font-size:24px;line-height:1}.pl-g2{text-align:left}}`;
    document.head.appendChild(s);
  },
};
window.PULSE = PULSE;
// the pages that became parts of «Пульс»: old links, bookmarks and the bots' buttons go there
for (const r of ['my', 'lxpay', 'rday']) EXT_PAGES[r] = el => { el.innerHTML = ''; location.replace('#/field'); };

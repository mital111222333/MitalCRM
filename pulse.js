// The money part of «Пульс» (16.12.2026, the owner: «Оплаты», «Мой день» and «Пульс» are one page now).
//   PULSE.hero    — the blue panel of the former «Мой день»: the plan period (sales and collection against the plan) + today;
//   PULSE.board   — the former «Оплаты»: who collected and sold how much on the day opened in «Пульс», over 7 days, the plan period,
//                   the previous one or any dates; a click on an agent lists his clients (on the route or not, when, how, the debt left);
//   PULSE.overlay — puts the same sums into the agents' cards, the day and the table of «Пульс» (field.js).
// Whose money it is: the agent the CLIENT belongs to (as in LINKO's balance and in the plans), whoever typed the payment in and whether
// the client was on today's route or not. The server (field-watch) counts by the LINKO user who made the record, so a payment typed in
// by the supervisor and the card payments «по балансу» were missing there.
// Sources: the plan period loaded in the CRM — LX.model() (live from LINKO); earlier days — LINKO directly (memory only),
// and when LINKO does not answer — the difference between the saved client balances.
window.EXT_PAGES = window.EXT_PAGES || {};

const PULSE = {
  st: { per: 'day', a: '', b: '', ag: '', q: '', view: '', days: false }, // per: day | week | plan | prev | own; view: '' cards only, 'cl' clients, 'tm' by time
  PER: [['day', 'За день'], ['week', '7 дней'], ['plan', 'Этот период'], ['prev', 'Прошлый период'], ['own', 'Свои даты']],
  cache: new Map(), // 'from|to' → { busy, rows, err, at }
  redraw: null, // field.js: called when an earlier period has come from LINKO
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

  // ---------- the blue panel ----------
  // whose money is shown: the agents chosen above; nothing when they are not in this browser's data (another supervisor's agents)
  match(D, agent) {
    const mine = PULSE.crmAgents(), names = D.agents.filter(a => !agent || a.id === agent).map(a => a.linko && PULSE.nk(LX.agentName(a.linko))).filter(n => n && mine.has(n));
    return { names: new Set(names), show: agent || D.scope !== 'all' ? names.length > 0 : true };
  },
  // in a supervisor's scope: his agents and those without any GPS device (nobody else would show them)
  mine(D, agent, X, name) { const k = PULSE.nk(name); return agent ? X.names.has(k) : D.scope === 'all' || X.names.has(k) || !D.known?.has(k); },
  async hero(D, agent) {
    const X = PULSE.match(D, agent); if (!X.show) return '';
    const Q = await MY.cached(); if (Q.empty || !Q.d) return '';
    const t0 = PULSE.t0(), one = agent || D.scope !== 'all' ? Q.d.agents.filter(a => PULSE.mine(D, agent, X, a.agent)) : Q.d.agents;
    if (!one.length) return '';
    const d = { ...Q.d, agents: one }, ok = new Set(one.map(a => PULSE.nk(a.agent))), T = agTotals(d), up = d.upload, S = LX.has() ? PULSE.daySums(t0) : null;
    let today = null;
    if (S) {
      const s = PULSE.zero(); for (const [k, x] of S) if (one === Q.d.agents || ok.has(k)) { s.orders += x.orders; s.paid += x.paid; }
      const P = PLAN.from(t0), left = P === up.period_from ? REP.days(t0, PLAN.end(P)) + 1 : 0, inc = up.taken_at >= t0; // days left with today
      const grace = PLAN.day() === 16 && REP.days(P, t0) < (CRMLocal.grace?.DAYS || 0); // the 16th–17th: the money still belongs to the period that has ended
      const need = (plan, fact, now) => (left > 0 && plan > 0 ? Math.max(0, plan - fact + (inc ? now : 0)) / left : 0); // what was needed this morning
      today = { sold: s.orders, paid: s.paid, needSold: need(T.plan, T.sold, s.orders), needPaid: grace ? 0 : need(T.pool, T.paid, s.paid), grace };
    }
    return REP.hero(d, { today, who: agent ? one.map(a => a.agent).join(', ') : '' });
  },

  // ---------- the board ----------
  range(day) {
    const U = PULSE.st, t0 = PULSE.t0(), P = PLAN.from(t0);
    if (U.per === 'week') return [PULSE.add(t0, -6), t0];
    if (U.per === 'plan') return [P, t0];
    if (U.per === 'prev') return [PLAN.from(PULSE.add(P, -1)), PULSE.add(P, -1)];
    if (U.per === 'own' && U.a && U.b) return U.a <= U.b ? [U.a, U.b] : [U.b, U.a];
    return [day, day];
  },
  label([a, b]) { const t0 = PULSE.t0(); return a !== b ? `${UI.dateRu(a)} — ${UI.dateRu(b)}` : a === t0 ? 'сегодня' : a === PULSE.add(t0, -1) ? 'вчера' : UI.dateRu(a); },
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

  board(D, agent) {
    const X = PULSE.match(D, agent); if (!X.show) return '';
    const U = PULSE.st, f = PULSE.m, per = PULSE.range(D.range[0]), multi = per[0] !== per[1], G = PULSE.get(per[0], per[1]), today = PULSE.t0();
    const rows = G.rows.filter(r => PULSE.mine(D, agent, X, r.agent)), R = !multi && per[0] === D.range[0] && D.routes.length ? PULSE.routes(D) : null, C = PULSE.clients(rows, R);
    const A = new Map(), of = n => A.get(n) || A.set(n, { n, pay: 0, ord: 0, ret: 0, out: 0, cl: new Set() }).get(n);
    for (const a of D.agents) if (a.linko && X.names.has(PULSE.nk(LX.agentName(a.linko)))) of(LX.agentName(a.linko)); // an agent with nothing yet is seen too
    for (const c of C) { const a = of(c.agent); a.pay += c.pay; a.ord += c.ord; a.ret += c.ret; a.cl.add(c.client); if (c.plan === false) a.out += c.pay + c.ord; }
    // an earlier day without LINKO: the agents' sums the server keeps for that day (no client list)
    if (G.none && !multi && per[0] === D.range[0]) for (const r of D.rows) if (r.day === per[0] && r.linko && r.agent_name && PULSE.mine(D, agent, X, LX.agentName(r.agent_name))) { const a = of(LX.agentName(r.agent_name)); a.pay += +r.linko.paid || 0; a.ord += +r.linko.orders || 0; a.srv = true; }
    const L = [...A.values()].sort((a, b) => b.pay - a.pay || b.ord - a.ord), tot = k => L.reduce((s, a) => s + a[k], 0), pay = tot('pay');
    if (U.ag && !G.busy && !A.has(U.ag)) U.ag = '';
    const q = U.q.trim().toLowerCase(), hit = r => (!U.ag || r.agent === U.ag) && (!q || r.client.toLowerCase().includes(q)), shown = C.filter(hit), open = !!(U.ag || q || U.view);
    PULSE.csv = { per, rows: rows.filter(hit) };
    const nCl = k => `${k} ${UI.plural(k, 'клиент', 'клиента', 'клиентов')}`;
    const card = (n, title, a, sub) => `<button type="button" class="dp-ag pl-ag${U.ag === n ? ' on' : ''}${a.pay || a.ord ? '' : ' zero'}" data-plag="${esc(n)}" aria-pressed="${U.ag === n}"><span class="dp-n">${esc(title)}</span>
      <span class="pl-2"><span><small>собрано</small><b>${f(a.pay)}</b></span><span><small>заказы</small><b class="o">${f(a.ord)}</b></span></span><small>${sub}</small>${n && pay > 0 ? `<i style="width:${Math.max(0, Math.round(a.pay / pay * 100))}%"></i>` : ''}</button>`;
    const head = `<div class="dp-bar"><div class="dp-seg" role="group" aria-label="За какие дни">${PULSE.PER.map(([v, t]) => `<button type="button" data-plper="${v}" class="${U.per === v ? 'on' : ''}" aria-pressed="${U.per === v}">${t}</button>`).join('')}</div>
      ${U.per === 'own' ? `<span class="pl-own"><input type="date" id="plA" value="${per[0]}" max="${today}" aria-label="С даты"> — <input type="date" id="plB" value="${per[1]}" max="${today}" aria-label="По дату"></span>` : ''}
      <input id="plQ" type="search" placeholder="🔍 Найти клиента" value="${esc(U.q)}" aria-label="Найти клиента"></div>`;
    const foot = [], byDay = () => {
      const sums = new Map(); for (const r of rows) if (r.k !== 'ret') for (const n of ['', r.agent]) { const k = r.d + '|' + r.k + '|' + n; sums.set(k, (sums.get(k) || 0) + r.sum); }
      const on = (d, k, n = '') => sums.get(d + '|' + k + '|' + n) || 0, days = [...new Set(rows.map(r => r.d))].sort();
      if (days.length < 2) return '';
      return `<details class="pl-days" ${U.days ? 'open' : ''}><summary>По дням: график и таблица</summary>${CH.columns(days.slice(-31).map(d => ({ label: UI.dm(d), values: [Math.max(0, on(d, 'pay', U.ag)), Math.max(0, on(d, 'ord', U.ag))] })), [{ name: 'Собрано', color: 'var(--c3)' }, { name: 'Заказы', color: 'var(--c1)' }], { fmt: UI.fmt0, height: 220 })}
        ${PULSE.plain(LX.table(['День', ...L.map(a => '#' + a.n), '#Собрано', '#Заказы'], days.slice().reverse().map(d => `<tr><td>${UI.dateRu(d)}</td>${L.map(a => `<td class="n">${on(d, 'pay', a.n) ? f(on(d, 'pay', a.n)) : '<span class="mut">—</span>'}</td>`).join('')}<td class="n"><b>${f(on(d, 'pay'))}</b></td><td class="n">${f(on(d, 'ord'))}</td></tr>`), { max: '420px' }))}<p class="mut fd-note">В столбцах агентов — собранные деньги.</p></details>`;
    };
    if (rows.some(r => r.bal)) foot.push('«По балансу» — оплаты картой или перечислением: в списке оплат LINKO их нет, CRM видит их по балансу клиента. У закрытого периода сюда же входят оплаты 16–17 числа.');
    if (U.per === 'plan' && PLAN.day() === 16 && rows.some(r => r.k === 'pay' && REP.days(per[0], r.d) < (CRMLocal.grace?.DAYS || 0))) foot.push('Оплаты 16–17 числа видны здесь по дням, а в план сбора идут прошлому периоду, поэтому в синей панели сбор периода меньше.');
    if (per[1] >= today && per[0] <= today && LX.has()) {
      const skip = LX.model().skipped.filter(p => p.date === today && p.amount > 0 && !/возврат/.test(p.why));
      if (skip.length) foot.push(`⚠ Сегодня не вошло в сумму: ${skip.map(p => `${LX.cl(p.client)} ${UI.fmt0(p.amount)} ${esc(p.cur)} (${esc(p.why)})`).join(' · ')}`);
    }
    if (G.note) foot.push(esc(G.note));
    const list = !open ? '' : !shown.length ? '<p class="mut">Ничего не найдено.</p>' : U.view === 'tm'
      ? PULSE.plain(LX.table(['Когда', 'Клиент', 'Агент', 'Что', '#Сумма', 'Способ', 'Принял'], rows.filter(hit).sort((a, b) => (b.d + b.time).localeCompare(a.d + a.time)).slice(0, 1500).map(r => `<tr><td>${PULSE.when(r, multi) || '—'}</td><td>${LX.cl(r.client)}</td><td>${esc(r.agent)}</td><td>${PULSE.NAME[r.k]}${r.id ? ' №' + esc(r.id) : ''}</td><td class="n"><b class="${{ pay: 'pos', ret: 'neg' }[r.k] || ''}">${f(r.sum)}</b></td><td>${esc(r.way || '')}</td><td>${esc(r.by || '')}</td></tr>`), { max: '620px' }))
      : PULSE.table(shown, { agent: !U.ag, multi });
    const body = G.busy ? '<p class="mut" role="status">⏳ Загружаю эти дни из LINKO… до минуты.</p>' : `
      <div class="dp-ags">${agent ? '' : card('', 'Вся команда', { pay, ord: tot('ord') }, `${C.length || !G.none ? nCl(new Set(C.map(c => c.client)).size) : ''}${tot('ret') ? ` · возвраты ${f(tot('ret'))}` : ''}`)}
        ${L.map(a => card(a.n, a.n, a, [a.cl.size ? nCl(a.cl.size) : a.srv ? '' : 'пока ничего', pay > 0 && a.pay && !agent ? Math.round(a.pay / pay * 100) + '% сбора' : '', a.out ? `вне маршрута ${f(a.out)}` : '', a.ret ? `возвраты ${f(a.ret)}` : ''].filter(Boolean).join(' · '))).join('')}</div>
      ${C.length ? `<div class="dp-bar"><div class="dp-seg" role="group" aria-label="Список">${[['cl', 'Клиенты'], ['tm', 'По времени']].map(([v, t]) => `<button type="button" data-plview="${v}" class="${open && (U.view || 'cl') === v ? 'on' : ''}">${t}</button>`).join('')}${open ? '<button type="button" data-plview="">Свернуть ✕</button>' : ''}</div>${open ? '' : '<span class="mut">Нажмите на агента — откроются его клиенты</span>'}</div>` : ''}
      ${open && shown.length ? `<p class="dp-tot pl-list"><b>${esc(U.ag || 'Все агенты')}${q ? ` · «${esc(U.q)}»` : ''}:</b> собрано <b class="pos">${f(shown.reduce((s, c) => s + c.pay, 0))}</b> · заказы <b>${f(shown.reduce((s, c) => s + c.ord, 0))}</b> · ${nCl(shown.length)}</p>` : ''}${list}
      ${multi ? byDay() : ''}${foot.map(t => `<p class="mut fd-note">${t}</p>`).join('')}`;
    return `<section class="fd-sec pl-board"><h3>Кто сколько собрал и продал <small>${PULSE.label(per)} · клиенты по маршруту и вне маршрута${per[1] >= today && LX.payAt() ? ` · LINKO на ${new Date(LX.payAt()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : ''}</small><button type="button" class="twin" id="plCsv">⬇ Excel</button></h3>${head}${body}</section>`;
  },
  // draws the board into its box; a click here redraws only the board, not the rest of «Пульс»
  mount(box, D, agent) {
    const U = PULSE.st, draw = () => { box.innerHTML = PULSE.board(D, agent); };
    box.onclick = e => {
      const t = s => e.target.closest(s); let b;
      if ((b = t('[data-plper]'))) { U.per = b.dataset.plper; if (U.per === 'own' && !U.a) { U.b = PULSE.t0(); U.a = PLAN.from(U.b); } draw(); }
      else if ((b = t('[data-plag]'))) { U.ag = U.ag === b.dataset.plag ? '' : b.dataset.plag; draw(); const l = U.ag && $('.pl-list', box); if (l && l.getBoundingClientRect().top > innerHeight - 160) l.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
      else if ((b = t('[data-plview]'))) { U.view = b.dataset.plview; if (!U.view) { U.ag = ''; U.q = ''; } draw(); }
      else if (t('#plCsv')) UI.csv(`собрано-и-заказы-${PULSE.csv.per.join('_')}.csv`, [['Дата', 'Время', 'Агент', 'Клиент', 'Что', 'Сумма $', 'Способ', 'Принял'], ...PULSE.csv.rows.map(r => [r.d, r.time, r.agent, r.client, PULSE.NAME[r.k], UI.c2(r.sum), r.way || '', r.by || ''])]);
    };
    box.onchange = e => { if (/^pl[AB]$/.test(e.target.id) && e.target.value) { U.a = $('#plA', box).value; U.b = $('#plB', box).value; draw(); } };
    box.oninput = e => {
      if (e.target.id !== 'plQ') return;
      clearTimeout(PULSE._q);
      PULSE._q = setTimeout(() => { const i = $('#plQ', box); if (!i) return; U.q = i.value; const p = i.selectionStart; draw(); const n = $('#plQ', box); if (n) { n.focus(); n.setSelectionRange(p, p); } }, 250);
    };
    if (!box._tg) { box._tg = true; box.addEventListener('toggle', e => { if (e.target.matches?.('.pl-days')) U.days = e.target.open; }, true); }
    draw();
  },
  css() {
    if (document.getElementById('plCss')) return;
    const s = document.createElement('style'); s.id = 'plCss';
    s.textContent = `.pl-board h3 .twin{margin-left:auto}.pl-board .dp-seg{flex-wrap:wrap}.pl-board .dp-ags{grid-template-columns:repeat(auto-fill,minmax(min(230px,100%),1fr))}
.pl-ag{cursor:pointer;gap:6px!important;overflow:hidden;color:var(--text);font:inherit}.pl-ag:focus-visible{outline:2px solid var(--tint);outline-offset:2px}.pl-ag.zero{opacity:.65}
.pl-ag .dp-n{white-space:normal!important}.pl-2{display:grid;grid-template-columns:1fr 1fr;gap:8px}.pl-2>span{display:flex;flex-direction:column;min-width:0}.pl-2 b{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.pl-2 b.o{color:var(--text)}
.pl-ag small{color:var(--text-2,var(--muted))}.pl-own{display:inline-flex;align-items:center;gap:6px}.pl-own input{min-height:36px}
.pl-list{scroll-margin-top:90px}.pl-days{margin-top:12px}.pl-days>summary{cursor:pointer;font-weight:600;padding:8px 0}
.gauge2 .gd{display:grid;grid-template-columns:1fr auto;gap:6px 10px;align-items:baseline;margin-top:12px;padding-top:12px;border-top:1px solid rgba(255,255,255,.22);font-size:13px;color:rgba(255,255,255,.85)}
.gauge2 .gd b{font-size:20px;color:#fff;font-variant-numeric:tabular-nums}.gauge2 .gd .oilbar{grid-column:1/-1;height:8px}.gauge2 .gd small{grid-column:1/-1;font-size:12px;color:rgba(255,255,255,.85)}
#fdHero .hero{padding:16px 18px;margin-bottom:14px}#fdHero .hp>div:last-child{display:none}#fdHero .hp .big{font-size:30px}
@media (max-width:760px){.pl-board .dp-seg>button{padding:9px 11px}#fdHero .hero{display:block;padding:14px}#fdHero .hp{display:grid;grid-template-columns:1fr auto;gap:8px 12px;align-items:center;margin:0 0 12px}#fdHero .hp h3{margin:0;font-size:15px}#fdHero .hp .big{font-size:22px;margin:0}#fdHero .hp>div:nth-child(3){grid-column:1/-1}#fdHero .track-l{display:none}
#fdHero .gauges{display:grid;grid-template-columns:1fr 1fr;gap:8px}#fdHero .gauge2{padding:11px;min-width:0}#fdHero .gv{font-size:19px}#fdHero .gv span{display:block;font-size:12px}#fdHero .gs{font-size:12px}#fdHero .gd{grid-template-columns:1fr}#fdHero .gd b{font-size:18px}}`;
    document.head.appendChild(s);
  },
};
window.PULSE = PULSE;
// the pages that became parts of «Пульс»: old links, bookmarks and the bots' buttons go there
for (const r of ['my', 'lxpay', 'rday']) EXT_PAGES[r] = el => { el.innerHTML = ''; location.replace('#/field'); };

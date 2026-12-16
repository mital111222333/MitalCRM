// «Рост агентов» (#/growth, a tab of «Пульс», 16.12.2026): how every agent moves from one plan period (16–15) to the next —
// sales, money collected, client base, clients who bought — against the previous period and the one before it, with the change in %.
// Source: the balance snapshots already in the CRM (ag.uploads). A finished period = its final snapshot (with the payments of the 16th–17th,
// the same one «Зарплата» and the leaderboard take). The period that is still running is never compared with a whole one: its figures stand
// against the earlier periods on the same day number (the newest snapshot taken by that day).
// Older periods (GROW.fetch / GROW.file): one button takes LINKO's client balance of exactly 16–15 for every missing period, or a file per
// period is dropped in. They are stored as history=1 uploads: clients, agents, phones and plans of today are not touched.
window.EXT_PAGES = window.EXT_PAGES || {};

const GROW = {
  st: { P: '', m: 'sold', n: 12, files: false }, // P — the period opened; m — the measure of the big table; n — how many periods are shown (0 = all)
  job: null, // loading of the old periods: { busy, text, log: [[ok, text]] }
  M: { // the measures: [title, money]
    sold: ['Продажи', true], paid: ['Сбор денег', true], buy: ['Клиентов купили', false], base: ['Клиентов в базе', false], payers: ['Клиентов заплатили', false], avg: ['Продажи на одного покупателя', true],
  },
  f: (k, v) => (v === null || v === undefined ? '—' : ((GROW.M[k]?.[1] ?? true) ? '$' : '') + UI.fmt0(v)),
  whole: (k, v) => ((GROW.M[k]?.[1] ?? true) ? '$' : '') + UI.fmt0(Math.round(v || 0)), // over the columns: whole dollars, the exact sum is in the hint and in the tables
  has: v => v !== null && v !== undefined,
  pct: (a, b) => (b > 0 && GROW.has(a) ? (a - b) / b * 100 : null),
  nk: s => LX.norm(s),
  add: (d, n) => UI.localDate(Date.parse(d + 'T12:00:00') + n * 864e5),
  short: P => `${UI.dm(P)}–${UI.dm(PLAN.end(P))}`,
  long: P => `${GROW.short(P)}.${PLAN.end(P).slice(0, 4)}`,

  // ---------- figures ----------
  zero: () => ({ sold: 0, paid: 0, ret: 0, debt: 0, base: 0, buy: 0, payers: 0, plan: 0, pool: 0, avg: 0 }),
  // loaded long after the period: LINKO lists today's clients there, so only those with a balance or a movement count as the base of that time
  retro: u => (u.uploaded_at || '').slice(0, 10) > GROW.add(PLAN.end(u.period_from), 20),
  sums(u, names) { // agent → figures of one snapshot; '' — the whole team, '?' — clients without an agent
    const S = CRMLocal.engine.getState(), m = new Map([['', GROW.zero()]]), old = GROW.retro(u);
    for (const r of u.rows) {
      if (old && !['b0', 'sold', 'ret', 'paid', 'b1'].some(k => Math.abs(r[k] || 0) > 0.005)) continue;
      const name = r.agent || S.ag.clients[r.client]?.agent || '', k = name ? GROW.nk(name) : '?';
      if (name) names.set(k, name);
      for (const x of [m.get(''), m.get(k) || m.set(k, GROW.zero()).get(k)]) {
        x.base++; x.sold += r.sold || 0; x.paid += r.paid || 0; x.ret += r.ret || 0; if (r.b1 < 0) x.debt -= r.b1; if (r.sold > 0) x.buy++; if (r.paid > 0) x.payers++;
      }
    }
    for (const x of m.values()) x.avg = x.buy ? x.sold / x.buy : 0;
    return m;
  },
  async load() {
    const S = CRMLocal.engine.getState(), ups = S.ag.uploads || [], names = new Map(), t0 = UI.localDate(Date.now()), out = [];
    for (const P of [...new Set(ups.map(u => u.period_from))].sort()) {
      const D = await PAY.dash(P); if (!D) continue;
      const u = ups.find(x => x.id === D.d.upload.id); if (!u) continue;
      const F = GROW.sums(u, names), planned = !!(Object.keys(S.ext?.clientPlans?.[P] || {}).length || Object.keys(S.ext?.agentPlans?.[P] || {}).length);
      // a period without its own plan: the engine falls back to today's plan of the clients, which says nothing about that time
      if (planned) for (const a of D.d.agents) { const x = F.get(GROW.nk(a.agent)); for (const y of [x, F.get('')]) if (y) { y.plan += a.plan || 0; y.pool += a.pool || 0; } }
      const end = PLAN.end(P);
      out.push({ P, end, S: F, taken: u.taken_at, retro: GROW.retro(u), open: t0 <= end, cut: u.taken_at < end && t0 > end,
        wait: t0 > end && t0 <= GROW.add(end, 2) }); // cut: the last snapshot was taken before the end; wait: the payments of the 16th–17th are still coming
    }
    return { all: out, list: out, names, ups };
  },
  // the figures of period P on its n-th day (0 = the first): the newest snapshot by that day, at most 3 days older; null — there is none
  at(G, P, n) {
    const lim = GROW.add(P, n), u = G.ups.filter(x => x.period_from === P && x.taken_at >= P && x.taken_at <= lim && x.taken_at >= GROW.add(lim, -3))
      .sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : b.id - a.id))[0];
    return u ? { S: GROW.sums(u, G.names), taken: u.taken_at, retro: GROW.retro(u) } : null;
  },
  // the opened period and the two before it, newest first; a running period — everything on the same day. A missing month in between ends the row
  trio(G) {
    const i = G.all.findIndex(x => x.P === GROW.st.P), cur = G.all[i], n = REP.days(cur.P, cur.taken), T = [cur];
    for (const x of [G.all[i - 1], G.all[i - 2]]) {
      if (!x || GROW.add(PLAN.end(x.P), 1) !== T.at(-1).P) break;
      T.push(cur.open ? { P: x.P, ...(GROW.at(G, x.P, n) || { S: null, taken: '' }) } : x);
    }
    return { T, n, open: cur.open, cur };
  },
  val: (x, k, m) => (x?.S ? x.S.get(k)?.[m] ?? null : null),
  // the change of one measure from period b to period a; the base of a period loaded later is counted in another way — not compared
  ch(a, b, k, m) { return !a || !b || (m === 'base' && !!a.retro !== !!b.retro) ? null : GROW.pct(GROW.val(a, k, m) ?? 0, GROW.val(b, k, m)); },
  // the period right before list item x (finished ones only)
  before(G, x) { const p = G.all[G.all.indexOf(x) - 1]; return p && !x.open && GROW.add(p.end, 1) === x.P ? p : null; },

  // ---------- words ----------
  // the verdict of one agent: both lines count, ±3% is «на месте»
  verdict(X, k) {
    const a = GROW.ch(X.T[0], X.T[1], k, 'sold'), b = GROW.ch(X.T[0], X.T[1], k, 'paid');
    if (a === null && b === null) return { c: 'muted', t: X.T[1] ? 'не с чем сравнить' : 'первый период', a, b };
    const s = v => (v === null ? 0 : v > 3 ? 1 : v < -3 ? -1 : 0), x = s(a), y = s(b);
    if (x + y > 0) return { c: 'good', t: '▲ растёт', a, b };
    if (x + y < 0) return { c: 'crit', t: '▼ падает', a, b };
    return { c: 'warn', t: !x ? 'на месте' : x > 0 ? 'продажи ▲, сбор ▼' : 'сбор ▲, продажи ▼', a, b };
  },
  delta: (p, title = 'К периоду перед ним') => (p === null ? '<span class="mut">—</span>' : Math.abs(p) < 0.5 ? `<span class="delta flat" title="${title}">0%</span>` : UI.delta(Math.round(p), { unit: '%', title })),
  words(p) { return p === null ? 'не с чем сравнить' : Math.abs(p) < 0.5 ? 'без изменений' : `${p > 0 ? '+' : '−'}${Math.abs(Math.round(p))}%`; },
  text(G, X, k) {
    const L = [`📈 ${G.names.get(k)}`, `Период ${GROW.short(X.cur.P)}${X.open ? ` (на ${UI.dm(X.cur.taken)}, сравнение на тот же день)` : ''}`, ''];
    for (const m of ['sold', 'paid', 'buy', 'base']) {
      const [a, b, c] = X.T.map(x => GROW.val(x, k, m)), p = GROW.ch(X.T[0], X.T[1], k, m);
      L.push(`${GROW.M[m][0]}: ${GROW.f(m, a)}${p === null ? '' : ` (${GROW.words(p)})`}`);
      if (GROW.has(b)) L.push(`   прошлый: ${GROW.f(m, b)}${GROW.has(c) ? ` · позапрошлый: ${GROW.f(m, c)}` : ''}`);
    }
    const A = GROW.total(G, k); if (A.n > 2) L.push('', `За ${A.n} ${UI.plural(A.n, 'период', 'периода', 'периодов')}: продал ${GROW.f('sold', A.sold)}, собрал ${GROW.f('paid', A.paid)}`, `Лучший по продажам: ${GROW.long(A.best.P)} — ${GROW.f('sold', A.best.v)}`);
    return L.join('\n');
  },
  // all finished periods on the page together
  total(G, k) {
    const L = G.list.filter(x => !x.open && x.S.get(k)), v = (x, m) => x.S.get(k)[m], sum = (l, m) => l.reduce((a, x) => a + v(x, m), 0);
    const top = m => L.map(x => ({ P: x.P, v: v(x, m) })).sort((a, b) => b.v - a.v)[0] || { P: '', v: 0 };
    const h = Math.floor(L.length / 2), tr = m => (h >= 2 ? GROW.pct(sum(L.slice(-h), m) / h, sum(L.slice(0, h), m) / h) : null); // the newer half against the older one
    return { n: L.length, h, sold: sum(L, 'sold'), paid: sum(L, 'paid'), best: top('sold'), bestPaid: top('paid'), trSold: tr('sold'), trPaid: tr('paid') };
  },

  // ---------- blocks ----------
  // the best period of one measure over everything loaded (also outside the chosen range), the running one counts when it is already ahead
  record: (G, k, m) => G.all.map(x => ({ P: x.P, v: x.S.get(k)?.[m] || 0 })).reduce((a, b) => (b.v > a.v ? b : a), { P: '', v: 0 }),
  // one measure over the periods: a column per period, its figure above, below — how much of the record period it is; a click opens that period
  time(G, k, m, color, sub) {
    const v = x => x.S.get(k)?.[m] || 0, max = Math.max(1, ...G.list.map(v)), R = GROW.record(G, k, m);
    const of = x => { // «100%» only for a period as good as the record
      if (!R.v) return '<span class="mut">—</span>';
      if (x.P === R.P) return '<span class="delta up">рекорд</span>';
      const p = v(x) >= R.v ? 100 : Math.min(99, Math.round(Math.max(0, v(x)) / R.v * 100));
      return `<span class="delta ${x.open ? 'flat' : p >= 80 ? 'up' : p >= 50 ? 'flat' : 'down'}" title="${p}% от рекорда ${GROW.f(m, R.v)} (${GROW.long(R.P)})">${p}%</span>`;
    };
    return UI.panel(GROW.M[m][0], `<div class="gr-tl" style="--n:${G.list.length};--bar:${color}" tabindex="0" role="group" aria-label="${GROW.M[m][0]} по периодам">${G.list.map(x => {
      return `<button type="button" class="gr-col${x.P === GROW.st.P ? ' on' : ''}${x.open ? ' open' : ''}" data-grp="${x.P}" aria-pressed="${x.P === GROW.st.P}" title="${GROW.long(x.P)}: ${GROW.f(m, v(x))}"><span class="gr-bar"><b>${GROW.whole(m, v(x))}</b><i style="height:${Math.max(1, Math.round(Math.max(0, v(x)) / max * 130))}px"></i></span>
        <span class="gr-p">${UI.dm(x.P)}<br>${UI.dm(x.end)}</span><span class="gr-d">${of(x)}${x.open ? '<small class="mut">идёт</small>' : ''}</span></button>`;
    }).join('')}</div>`, { cls: G.list.length > 7 ? 'w12' : 'w6', sub: `${sub}${R.v ? `, под столбиком процент от рекорда: ${GROW.f(m, R.v)} за ${GROW.long(R.P)}` : ''}` }); // a year does not fit into half of the page
  },
  // the opened period next to the two before it, left to right in time
  compare(X, k) {
    const T = X.T.slice().reverse(), name = ['выбранный', 'прошлый', 'позапрошлый'], cls = i => (i === T.length - 1 ? ' now' : i === T.length - 3 ? ' far' : ''), col = (x, i) => `<th class="n${cls(i)}"><small>${name[T.length - 1 - i]}</small>${GROW.short(x.P)}${X.open && x.taken ? `<small>на ${UI.dm(x.taken)}</small>` : ''}</th>`;
    const row = m => `<tr><th scope="row">${GROW.M[m][0]}</th>${T.map((x, i) => `<td class="n${cls(i)}">${GROW.f(m, GROW.val(x, k, m))}</td>`).join('')}<td class="n">${GROW.delta(GROW.ch(X.T[0], X.T[1], k, m), 'К прошлому периоду')}</td>${X.T[2] ? `<td class="n far">${GROW.delta(GROW.ch(X.T[0], X.T[2], k, m), 'К позапрошлому периоду')}</td>` : ''}</tr>`;
    return UI.panel('Сравнение периодов', `<div class="scroll" style="max-height:none"><table class="noxg gr-cmp"><thead><tr><th></th>${T.map(col).join('')}<th class="n"><small>изменение</small>к прошлому</th>${X.T[2] ? '<th class="n far"><small>изменение</small>к позапрошлому</th>' : ''}</tr></thead><tbody>${['sold', 'paid', 'buy', 'avg', 'base'].map(row).join('')}</tbody></table></div>`, { cls: 'w12', sub: GROW.how(X) });
  },
  how(X) {
    const b = X.T[1];
    return !b ? 'Периода перед этим в CRM нет, сравнивать не с чем.' : X.open ? `Период ещё идёт (${X.n + 1}-й день), поэтому прошлые взяты на тот же день, а не целиком.${b.S ? '' : ' Данных прошлого периода на этот день нет.'}`
      : X.cur.cut ? `Баланс за выбранный период загружен только по ${UI.dm(X.cur.taken)}.` : X.cur.wait ? 'Оплаты 16–17 числа в выбранный период ещё досчитываются.' : 'Чтобы выбрать другой период, нажмите на его столбик.';
  },
  totals(G, k) {
    const A = GROW.total(G, k); if (A.n < 2) return '';
    const tr = (m, p) => (p === null ? '' : `последние ${A.h} к первым ${A.h}: ${GROW.words(p)}`), w = UI.plural(A.n, 'период', 'периода', 'периодов');
    return `<div class="kpis gr-kpis">${UI.tile(`Продано за ${A.n} ${w}`, GROW.f('sold', A.sold), { sub: `в среднем ${GROW.f('sold', A.sold / A.n)}<br>${tr('sold', A.trSold)}` })}${UI.tile(`Собрано за ${A.n} ${w}`, GROW.f('paid', A.paid), { sub: `в среднем ${GROW.f('paid', A.paid / A.n)}<br>${tr('paid', A.trPaid)}` })}
      ${UI.tile('Лучший период по продажам', GROW.f('sold', A.best.v), { sub: GROW.long(A.best.P) })}${UI.tile('Лучший период по сбору', GROW.f('paid', A.bestPaid.v), { sub: GROW.long(A.bestPaid.P) })}</div>`;
  },
  bars(G, k, m) { // tiny columns in a card, the opened period is bright
    const v = G.list.map(x => x.S.get(k)?.[m] || 0), max = Math.max(1, ...v);
    return `<span class="gr-bars" aria-hidden="true">${G.list.map((x, i) => `<i class="${x.P === GROW.st.P ? 'on' : ''}${x.open ? ' open' : ''}" style="height:${Math.max(4, Math.round(v[i] / max * 100))}%"></i>`).join('')}</span>`;
  },
  line(G, X, k, m, bars) {
    const [a, b, c] = X.T.map(x => GROW.val(x, k, m));
    return `<span class="gr-l"><span class="gr-t">${GROW.M[m][0]}</span><span class="gr-v"><b>${GROW.f(m, a ?? 0)}</b>${GROW.ch(X.T[0], X.T[1], k, m) === null ? '' : GROW.delta(GROW.ch(X.T[0], X.T[1], k, m), 'К прошлому периоду')}</span>${bars ? GROW.bars(G, k, m) : ''}
      <small>${GROW.has(b) ? `прошлый ${GROW.f(m, b)}${GROW.has(c) ? ` · позапрошлый ${GROW.f(m, c)}` : ''}` : 'раньше данных нет'}</small></span>`;
  },
  card(G, X, k) {
    const V = GROW.verdict(X, k);
    return `<a class="gr-card" href="${GROW.link(G, k)}"><span class="gr-h"><b>${esc(G.names.get(k))}</b><span class="pill ${V.c}">${V.t}</span></span>
      ${GROW.line(G, X, k, 'sold', true)}${GROW.line(G, X, k, 'paid', true)}
      <span class="gr-2">${GROW.line(G, X, k, 'buy')}${GROW.line(G, X, k, 'base')}</span><span class="gr-more">Вся история →</span></a>`;
  },
  link: (G, k) => `#/growth${k ? `?a=${encodeURIComponent(G.names.get(k))}` : ''}`,
  // every period of one agent: the figure and under it the change against the period before
  history(G, k) {
    const cols = ['sold', 'paid', 'buy', 'base', 'payers'], of = (v, t) => (t > 0 ? `${Math.round(v / t * 100)}%` : '<span class="mut">—</span>');
    return LX.table(['Период', ...cols.map(m => '#' + GROW.M[m][0]), '#План продаж', '#План сбора', '#Возвраты', '#Долг на конец'], G.list.map(r => {
      const x = r.S.get(k) || GROW.zero(), b = GROW.before(G, r);
      return `<tr${r.P === GROW.st.P ? ' class="gr-on"' : ''}><td><b>${GROW.long(r.P)}</b>${r.open ? `<br><small class="mut">идёт, на ${UI.dm(r.taken)}</small>` : r.cut ? `<br><small class="mut">данные только по ${UI.dm(r.taken)}</small>` : ''}</td>${cols.map(m => `<td class="n"><b>${GROW.f(m, x[m])}</b><br>${b ? GROW.delta(GROW.ch(r, b, k, m)) : '<span class="mut">—</span>'}</td>`).join('')}
        <td class="n">${of(x.sold, x.plan)}</td><td class="n">${of(x.paid, x.pool)}</td><td class="n">${GROW.f('ret', x.ret)}</td><td class="n">${GROW.f('debt', x.debt)}</td></tr>`;
    }).reverse(), { max: 'none' }).replace('<table>', '<table class="noxg">');
  },
  // all agents × periods by one measure, the newest period first
  matrix(G, keys) {
    const m = GROW.st.m, L = G.list.slice().reverse(), row = k => `<tr${k ? '' : ' class="gr-on"'}><td>${k ? `<a href="${GROW.link(G, k)}">${esc(G.names.get(k))}</a>` : '<b>Вся команда</b>'}</td>${L.map(r => { const b = GROW.before(G, r); return `<td class="n"><b>${GROW.f(m, r.S.get(k)?.[m] ?? null)}</b><br>${r.open ? '<small class="mut">идёт</small>' : b && r.S.get(k) ? GROW.delta(GROW.ch(r, b, k, m)) : '<span class="mut">—</span>'}</td>`; }).join('')}</tr>`;
    return `<div class="dp-bar"><div class="dp-seg gr-seg" role="group" aria-label="Что показать">${Object.entries(GROW.M).filter(([x]) => x !== 'avg').map(([x, t]) => `<button type="button" data-grm="${x}" class="${m === x ? 'on' : ''}" aria-pressed="${m === x}">${t[0]}</button>`).join('')}</div></div>
      ${LX.table(['Агент', ...L.map(r => '#' + GROW.short(r.P))], [...keys.map(row), row('')], { max: 'none' }).replace('<table>', '<table class="noxg">')}`;
  },
  // what the figures say, in a sentence or two
  story(G, X, k) {
    const V = GROW.verdict(X, k), [a, b] = X.T, v = (x, m) => GROW.val(x, k, m);
    if (V.a === null && V.b === null) return 'За прошлый период у этого агента нет данных, сравнивать не с чем.';
    const dir = (one, less, more, p, m) => (p === null ? '' : Math.abs(p) < 0.5 ? `${one} столько же` : `${one} ${p > 0 ? more : less} на ${Math.abs(Math.round(p))}% (${GROW.f(m, v(b, m))} → ${GROW.f(m, v(a, m) ?? 0)})`);
    const dy = (v(a, 'buy') || 0) - (v(b, 'buy') || 0);
    return `${[dir('Продал', 'меньше', 'больше', V.a, 'sold'), dir('Собрал', 'меньше', 'больше', V.b, 'paid')].filter(Boolean).join('. ')}. Купили ${v(a, 'buy') || 0} ${UI.plural(v(a, 'buy') || 0, 'клиент', 'клиента', 'клиентов')}${dy ? `, это на ${Math.abs(dy)} ${dy > 0 ? 'больше' : 'меньше'}` : ', столько же'}.`;
  },

  // ---------- older periods ----------
  // the last n finished periods, newest first
  closed(n) { const out = []; let p = PLAN.from(UI.localDate(Date.now())); for (let i = 0; i < n; i++) { p = PLAN.from(GROW.add(p, -1)); out.push(p); } return out; },
  missing(n) { const have = new Set((CRMLocal.engine.getState().ag.uploads || []).map(u => u.period_from)); return GROW.closed(n).filter(P => !have.has(P)); },
  key: () => typeof LIVE !== 'undefined' && !!LIVE.key(),
  async store(P, file) {
    const d = await UI.rawUpload(`/api/ag/upload?file=${encodeURIComponent(file.name)}&date=${PLAN.end(P)}&from=${P}&to=${PLAN.end(P)}&history=1`, file);
    if (d.error) throw new Error(d.error);
    const ups = CRMLocal.engine.getState().ag.uploads, u = ups.find(x => x.id === d.id), sum = (x, f) => x.rows.reduce((a, r) => a + (r[f] || 0), 0);
    // the balance at the end of a period is the balance at the start of the next one: a file of other dates gives itself away
    const next = ups.filter(x => x.period_from === GROW.add(PLAN.end(P), 1)).sort((a, b) => (a.taken_at < b.taken_at ? 1 : -1))[0], gap = next ? Math.abs(sum(u, 'b1') - sum(next, 'b0')) : 0;
    return { text: `${GROW.long(P)}: продажи ${GROW.f('sold', u.sold)}, сбор ${GROW.f('paid', u.paid)}`, warn: next && gap > Math.max(100, Math.abs(sum(next, 'b0')) * 0.03) ? `баланс на конец не сходится с началом следующего периода на ${GROW.f('sold', gap)} — проверьте, что файл ровно за ${GROW.long(P)}` : '' };
  },
  // LINKO «Статистика → Клиенты» of exactly 16–15, the same request as the auto-loader's; clients without a balance and a movement are left out
  async fetch(P) {
    const q = `stats/client_balances_expanded/?only_out_stock=False&is_only_delivered=False&last_status=False&exclude_closed_clients=false&only_payment_with_invoice=false&begin_date=${P}&end_date=${PLAN.end(P)}&page=1&page_size=500`;
    let list; try { list = await LIVE.rows(q); } catch (e) { if (e.auth) throw e; list = await LIVE.rows(q); } // an old period may be slow the first time
    const n = v => Number(v) || 0, rows = [];
    for (const c of list) {
      const u = (c?.currencies || []).find(x => String(x.name || '').toUpperCase() === 'USD'); if (!u) continue;
      const v = [u.begin_balance, u.order, u.order_return, u.payment, u.none_type_plus, u.none_type_minus, u.end_balance].map(n);
      if (v.some(x => Math.abs(x) > 0.005)) rows.push([c.client_id ?? c.id, c.name, '', ...v]);
    }
    if (!rows.some(r => r[4] || r[6])) return null; // nothing sold or paid: the company was not in LINKO yet
    const csv = [['№', 'Клиент', 'Агент', 'Баланс на начало периода', 'Продано', 'Возврат', 'Оплачено', 'Прочие приходы', 'Прочие расходы', 'Баланс на конец'], ...rows].map(r => r.map(x => `"${String(x ?? '').replace(/"/g, '""')}"`).join(';')).join('\n');
    return GROW.store(P, new File(['\ufeff' + csv], `balance ${P}_${PLAN.end(P)}.csv`));
  },
  async run(n, draw) {
    if (GROW.job?.busy) return;
    const L = GROW.missing(n), J = (GROW.job = { busy: true, text: '', log: [] }); let empty = 0, i = 0;
    for (const P of L) {
      J.text = `Загружаю ${GROW.long(P)} (${++i} из ${L.length})…`; draw();
      try {
        const r = await GROW.fetch(P);
        if (r) { J.log.push([true, r.text]); empty = 0; } else { J.log.push([null, `${GROW.long(P)}: в LINKO нет ни продаж, ни оплат`]); if (++empty > 1) break; }
      } catch (e) { J.log.push([false, `${GROW.long(P)}: ${e.message || e}`]); if (e.auth || J.log.filter(x => x[0] === false).length > 1) break; }
    }
    J.busy = false; J.text = ''; if (J.log.some(x => x[0])) GROW.st.n = L.length > 6 || GROW.st.n === 12 ? 12 : GROW.st.n;
    await CRMLocal.save(); draw();
  },
  loader(G) {
    const J = GROW.job, half = GROW.missing(6).length, year = GROW.missing(12).length, done = G.all.filter(x => !x.open).length, key = GROW.key(), have = new Map(G.all.map(x => [x.P, x]));
    const w = k => `${k} ${UI.plural(k, 'период', 'периода', 'периодов')}`;
    const btns = !key ? '' : `${half ? `<button class="btn" type="button" data-grload="6" ${J?.busy ? 'disabled' : ''}>⚡ Загрузить полгода</button>` : ''}${year ? `<button class="btn ${half ? 'gray' : ''}" type="button" data-grload="12" ${J?.busy ? 'disabled' : ''}>⚡ Загрузить год</button>` : ''}`;
    const lead = !year ? `В CRM есть все периоды за год: ${w(done)}.` : `Сейчас в CRM ${w(done)}. ${key ? 'CRM сама возьмёт прошлые периоды из LINKO, скачивать файлы не нужно.' : 'На этом устройстве нет ключа LINKO: откройте страницу на компьютере, где CRM связана с LINKO, или загрузите файлы.'}`;
    return `<section class="panel gr-load no-print"><div class="gr-loadh"><div><h4>История за прошлые периоды</h4><p class="mut">${lead}</p></div><div class="gr-btns">${btns}<button class="btn gray" type="button" id="grFiles" aria-expanded="${GROW.st.files}">${GROW.st.files ? 'Скрыть файлы' : 'Загрузить файлами'}</button></div></div>
      ${J ? `<div role="status">${J.text ? `<p>⏳ ${esc(J.text)}</p>` : ''}${J.log.length ? `<ul class="gr-log">${J.log.map(([ok, t, x]) => `<li class="${ok === false ? 'neg' : ok ? 'pos' : 'mut'}">${ok === false ? '✕' : ok ? '✓' : '·'} ${esc(t)}${x ? `<br><span class="neg">⚠ ${esc(x)}</span>` : ''}</li>`).join('')}</ul>` : ''}</div>` : ''}
      ${GROW.st.files ? `<p class="mut">В LINKO: «Статистика» → «Клиенты», поставьте ровно даты периода и выгрузите Excel. Затем нажмите «Выбрать файл» у этого же периода.</p><ul class="gr-slots">${GROW.closed(12).map(P => { const x = have.get(P); return `<li><b>${GROW.long(P)}</b><span class="${x ? 'pos' : 'mut'}">${x ? `✓ продажи ${GROW.whole('sold', x.S.get('').sold)}, сбор ${GROW.whole('paid', x.S.get('').paid)}` : 'не загружен'}</span>${x && !x.retro ? '' : `<label class="btn gray">${x ? 'Заменить' : 'Выбрать файл'}<input type="file" accept=".xlsx,.csv" data-grfile="${P}"></label>`}</li>`; }).join('')}</ul>` : ''}</section>`;
  },

  css() {
    if (document.getElementById('grCss')) return;
    const s = document.createElement('style'); s.id = 'grCss';
    s.textContent = `.gr-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}.gr-chips a{display:inline-flex;align-items:center;min-height:40px;padding:0 16px;border-radius:99px;background:var(--fill);color:var(--text);text-decoration:none;font-size:14px}.gr-chips a.on{background:var(--tint,var(--c1));color:#fff;font-weight:600}.gr-chips a:focus-visible,.gr-col:focus-visible,.gr-card:focus-visible{outline:2px solid var(--tint);outline-offset:2px}
.gr-name{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:4px 0 6px;font-size:24px}.gr-story{font-size:16px;line-height:1.5;margin:0 0 16px;max-width:75ch}
.gr-tl{display:grid;grid-template-columns:repeat(var(--n),minmax(66px,1fr));gap:4px;overflow-x:auto;padding:2px 2px 6px}
.gr-col{display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 2px;border:0;border-radius:12px;background:transparent;color:var(--text);font:inherit;cursor:pointer;min-width:0}.gr-col:hover{background:var(--fill)}.gr-col.on{background:var(--fill)}
.gr-bar{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:5px;height:156px;width:100%;border-bottom:1px solid var(--axis,var(--line))}.gr-bar b{font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}.gr-bar i{width:min(34px,70%);border-radius:5px 5px 0 0;background:var(--bar);opacity:.5}.gr-col.on .gr-bar i{opacity:1}.gr-col.open .gr-bar i{background:repeating-linear-gradient(135deg,var(--bar) 0 4px,transparent 4px 7px)}
.gr-p{font-size:12px;line-height:1.3;color:var(--text-2,var(--muted));font-variant-numeric:tabular-nums}.gr-col.on .gr-p{color:var(--text);font-weight:600}.gr-d{display:flex;flex-direction:column;align-items:center;gap:2px;font-size:12px;min-height:20px}
.gr-cmp th,.gr-cmp td{padding:12px 14px!important;font-variant-numeric:tabular-nums}.gr-cmp thead small{display:block;font-weight:400;color:var(--text-2,var(--muted))}.gr-cmp tbody th{text-align:left;font-weight:500;white-space:normal;min-width:120px;position:static}.gr-cmp td{font-size:15px}.gr-cmp .now{background:var(--fill)}.gr-cmp td.now{font-weight:700;font-size:17px}
.gr-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(320px,100%),1fr));gap:14px;margin:0 0 18px}
.gr-card{display:flex;flex-direction:column;gap:14px;padding:16px;border:1px solid var(--line);border-radius:18px;background:var(--card);color:var(--text);text-decoration:none}.gr-card:hover{border-color:var(--line-2)}
.gr-h{display:flex;justify-content:space-between;align-items:center;gap:10px}.gr-h b{font-size:16px;min-width:0;overflow-wrap:anywhere}
.gr-l{display:grid;grid-template-columns:1fr auto;gap:2px 12px;align-items:end;min-width:0}.gr-t{grid-column:1/-1;font-size:12px;color:var(--text-2,var(--muted))}
.gr-v{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.gr-v b{font-size:20px;font-variant-numeric:tabular-nums}.gr-l small{grid-column:1/-1;font-size:12px;color:var(--text-2,var(--muted));font-variant-numeric:tabular-nums}
.gr-bars{display:flex;align-items:flex-end;gap:2px;height:34px;max-width:110px}.gr-bars i{flex:1 1 10px;width:10px;max-width:10px;min-width:4px;border-radius:3px 3px 0 0;background:var(--c1);opacity:.35}.gr-bars i.on{opacity:1}.gr-bars i.open{background:repeating-linear-gradient(135deg,var(--c1) 0 3px,transparent 3px 5px)}
.gr-2{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding-top:12px;border-top:1px solid var(--line)}.gr-more{font-size:13px;color:var(--tint,var(--c1))}.gr-on td{background:var(--fill)}
.gr-load{margin:0 0 16px}.gr-loadh{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;justify-content:space-between}.gr-loadh>div:first-child{flex:1 1 280px}.gr-loadh h4{margin:0 0 4px}.gr-loadh p{margin:0}.gr-btns{display:flex;flex-wrap:wrap;gap:8px}.gr-log,.gr-slots{list-style:none;margin:12px 0 0;padding:0}.gr-log li{padding:3px 0}
.gr-slots li{display:grid;grid-template-columns:170px 1fr auto;gap:4px 12px;align-items:center;min-height:48px;border-top:1px solid var(--line);font-variant-numeric:tabular-nums}.gr-slots label{position:relative;overflow:hidden;cursor:pointer;grid-column:3}.gr-slots input{position:absolute;inset:0;opacity:0;cursor:pointer;font-size:0}.gr-slots label:focus-within{outline:2px solid var(--tint);outline-offset:2px}
#page .gr-kpis{grid-template-columns:repeat(4,1fr)}@media (max-width:1199px){#page .gr-kpis{grid-template-columns:1fr 1fr}#page .grid>.gr-w6{grid-column:1/-1}}
@media (max-width:600px){.gr-cmp .far{display:none}.gr-seg{flex-wrap:wrap}.gr-cmp th,.gr-cmp td{padding:10px 5px!important}.gr-cmp thead th{white-space:normal;font-size:11px}.gr-cmp thead small{font-size:10px}.gr-cmp tbody th{min-width:76px;font-size:12px}.gr-cmp td,.gr-cmp td.now{font-size:13px}.gr-slots li{grid-template-columns:1fr auto;padding:8px 0}.gr-slots li>b{grid-column:1}.gr-slots li>span{grid-column:1}.gr-slots label{grid-column:2;grid-row:1/3}}
@media print{.gr-card,.panel{break-inside:avoid}}`;
    document.head.appendChild(s);
  },
};
window.GROW = GROW;

EXT_PAGES.growth = async el => {
  GROW.css(); await CRMLocal.ready;
  const head = (sub, tools = '') => `<div class="page-head"><div><h2>Рост агентов</h2><div class="sub">${sub}</div></div><div class="actions no-print">${tools}</div></div>`;
  const on = () => /^#\/growth/.test(location.hash), re = async () => { if (!on()) return; const y = window.scrollY, tl = el.querySelector('.gr-tl')?.scrollLeft; await EXT_PAGES.growth(el); window.scrollTo(0, y); if (tl !== undefined) el.querySelectorAll('.gr-tl').forEach(x => { x.scrollLeft = tl; }); };
  let G; try { G = await GROW.load(); } catch (e) { el.innerHTML = head('') + UI.empty('Не удалось посчитать', esc(e.message || e)); return; }
  if (!on()) return; // gone to another page meanwhile
  if (!G.all.length) { el.innerHTML = head('Нет загруженных данных') + UI.empty('Данных пока нет', 'Как только придёт баланс клиентов из LINKO, здесь появится история агентов.'); return; }
  const U = GROW.st, last = G.all.at(-1), done = G.all.filter(x => !x.open).at(-1);
  G.list = U.n ? G.all.slice(-(U.n + (last.open ? 1 : 0))) : G.all; // n finished periods and the running one
  // a running period says something from its second week on; before that the last finished one is opened
  if (!G.list.some(x => x.P === U.P)) U.P = last.open && done && REP.days(last.P, last.taken) < 7 ? done.P : last.P;
  const X = GROW.trio(G), want = GROW.nk(new URLSearchParams(location.hash.split('?')[1] || '').get('a') || ''), k = want && G.names.has(want) ? want : '';
  // agents of the opened and the previous period first; somebody who left earlier is in the table and the list, without a card
  const live = [...G.names.keys()].filter(n => [X.T[0], X.T[1]].some(x => x?.S?.get(n))).sort((a, b) => (GROW.val(X.T[0], b, 'sold') || 0) - (GROW.val(X.T[0], a, 'sold') || 0));
  const all = [...G.names.keys()].filter(n => G.list.some(x => x.S.get(n))).sort((a, b) => live.includes(b) - live.includes(a) || G.names.get(a).localeCompare(G.names.get(b)));
  const best = m => live.map(n => ({ n, p: GROW.ch(X.T[0], X.T[1], n, m) })).filter(x => x.p !== null && x.p > 0.5).sort((a, b) => b.p - a.p)[0];
  const top = ['sold', 'paid'].map(m => [m, best(m)]).filter(x => x[1]).map(([m, x]) => `${m === 'sold' ? 'по продажам' : 'по сбору'} — <b>${esc(G.names.get(x.n))}</b> ${GROW.words(x.p)}`);
  const nobody = X.cur.S.get('?'), V = k ? GROW.verdict(X, k) : null, retro = G.list.some(x => x.retro);
  const seg = `<div class="dp-seg" role="group" aria-label="Сколько периодов показать">${[[6, 'Полгода'], [12, 'Год'], [0, 'Всё']].map(([n, t]) => `<button type="button" data-grn="${n}" class="${U.n === n ? 'on' : ''}" aria-pressed="${U.n === n}">${t}</button>`).join('')}</div>`;
  const per = `<label class="mut">Период <select id="grP" aria-label="Период">${G.list.slice().reverse().map(x => `<option value="${x.P}" ${x.P === U.P ? 'selected' : ''}>${GROW.long(x.P)}${x.open ? ' · идёт' : ''}</option>`).join('')}</select></label>`;
  const few = G.all.filter(x => !x.open).length < 6 || GROW.job || U.files, load = GROW.loader(G);

  el.innerHTML = head('Как меняются продажи, сбор и клиенты каждого агента от периода к периоду', `${k ? '<button class="btn gray" id="grCopy" type="button">Скопировать текст</button>' : ''}<button class="btn gray" id="grCsv" type="button">⬇ Excel</button><button class="btn gray" id="grPrint" type="button">Печать</button>`)
    + `<nav class="gr-chips no-print" aria-label="Агенты"><a href="#/growth" class="${k ? '' : 'on'}" ${k ? '' : 'aria-current="page"'}>Все агенты</a>${all.map(n => `<a href="${GROW.link(G, n)}" class="${n === k ? 'on' : ''}" ${n === k ? 'aria-current="page"' : ''}>${esc(G.names.get(n))}</a>`).join('')}</nav>
    <div class="dp-bar no-print">${seg}${per}</div>${few ? load : ''}
    ${k ? `<h3 class="gr-name">${esc(G.names.get(k))} <span class="pill ${V.c}">${V.t}</span></h3><p class="gr-story">${esc(GROW.story(G, X, k))}</p>` : top.length ? `<p class="gr-story">За ${GROW.short(U.P)} сильнее всех вырос ${top.join(', ')}.</p>` : ''}
    <div class="grid">${GROW.time(G, k, 'sold', 'var(--c1)', 'сколько продано за каждый период')}${GROW.time(G, k, 'paid', 'var(--c3)', 'сколько денег собрано за каждый период')}${GROW.compare(X, k)}</div>
    ${k ? '' : `<h3 class="gr-name">Агенты, ${GROW.short(U.P)}</h3><div class="gr-cards">${live.map(n => GROW.card(G, X, n)).join('')}</div>`}
    ${GROW.totals(G, k)}
    <div class="grid">${k ? GROW.time(G, k, 'buy', 'var(--c1)', 'сколько разных клиентов купили за период') + GROW.time(G, k, 'avg', 'var(--c3)', 'продажи, делённые на число купивших клиентов') : ''}${UI.panel(k ? 'Все цифры по периодам' : 'Все агенты по периодам', k ? GROW.history(G, k) : GROW.matrix(G, all), { sub: 'под каждой цифрой изменение к периоду перед ним' })}</div>
    ${!k && nobody ? `<p class="mut">В итогах команды есть ${nobody.base} ${UI.plural(nobody.base, 'клиент', 'клиента', 'клиентов')} без агента: продажи ${GROW.f('sold', nobody.sold)}, сбор ${GROW.f('paid', nobody.paid)}.</p>` : ''}
    ${retro ? '<p class="mut">Периоды, загруженные позже: деньги ровно за даты 16–15. Если в данных LINKO не указан прежний агент, клиент считается за тем агентом, за которым закреплён сейчас. В базе того времени только клиенты с балансом, продажами или оплатами, поэтому с нынешней базой она не сравнивается.</p>' : ''}${few ? '' : load}`;

  el.querySelectorAll('.gr-tl').forEach(x => { x.closest('.panel').classList.add('gr-w6'); x.scrollLeft = x.scrollWidth; }); // on a phone the newest periods are in sight
  const pick = P => { U.P = P; return re(); };
  $('#grP', el).onchange = e => pick(e.target.value);
  el.querySelectorAll('[data-grp]').forEach(b => b.onclick = () => pick(b.dataset.grp));
  el.querySelectorAll('[data-grn]').forEach(b => b.onclick = () => { U.n = +b.dataset.grn; re(); });
  el.querySelectorAll('[data-grm]').forEach(b => b.onclick = () => { U.m = b.dataset.grm; re(); });
  el.querySelectorAll('[data-grload]').forEach(b => b.onclick = () => GROW.run(+b.dataset.grload, re));
  $('#grFiles', el).onclick = () => { U.files = !U.files; re(); };
  el.querySelectorAll('[data-grfile]').forEach(i => i.onchange = async () => {
    const f = i.files[0], P = i.dataset.grfile; if (!f || GROW.job?.busy) return;
    const J = (GROW.job = { busy: true, text: `Читаю ${f.name}…`, log: GROW.job?.log || [] });
    try { const r = await GROW.store(P, f); J.log.push([true, r.text, r.warn]); } catch (e) { J.log.push([false, `${GROW.long(P)}: ${e.message || e}`]); }
    J.busy = false; J.text = ''; await CRMLocal.save(); re();
  });
  $('#grPrint', el).onclick = () => window.print();
  if (k) $('#grCopy', el).onclick = async () => { try { await navigator.clipboard.writeText(GROW.text(G, X, k)); toast('Текст скопирован — можно отправить агенту'); } catch { toast('Браузер не дал скопировать'); } };
  $('#grCsv', el).onclick = () => UI.csv(`рост-агентов${k ? '-' + G.names.get(k).replace(/\s+/g, '-') : ''}.csv`, [['Агент', 'Период', 'По дату', 'Продано $', 'Продажи к прошлому, %', 'Собрано $', 'Сбор к прошлому, %', 'Клиентов в базе', 'Купили', 'Заплатили', 'План продаж $', 'План сбора $', 'Возвраты $', 'Долг на конец $'],
    ...(k ? [k] : all).flatMap(n => G.list.map(r => {
      const x = r.S.get(n); if (!x) return null;
      const b = GROW.before(G, r), d = m => { const q = b ? GROW.ch(r, b, n, m) : null; return q === null ? '' : Math.round(q); };
      return [G.names.get(n), GROW.long(r.P), r.taken > r.end ? r.end : r.taken, UI.c2(x.sold), d('sold'), UI.c2(x.paid), d('paid'), x.base, x.buy, x.payers, x.plan ? UI.c2(x.plan) : '', x.pool ? UI.c2(x.pool) : '', UI.c2(x.ret), UI.c2(x.debt)];
    }).filter(Boolean))]);
};

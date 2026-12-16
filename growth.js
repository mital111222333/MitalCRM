// «Рост агентов» (#/growth, a tab of «Пульс», 16.12.2026): how every agent moves from one plan period (16–15) to the next —
// sales, money collected, client base, clients who bought — against the previous period and the one before it, with the change in %.
// Source: the balance snapshots already in the CRM (ag.uploads). A finished period = its final snapshot (with the payments of the 16th–17th,
// the same one «Зарплата» and the leaderboard take). The period that is still running is never compared with a whole one: its figures stand
// against the earlier periods on the same day number (the newest snapshot taken by that day).
window.EXT_PAGES = window.EXT_PAGES || {};

const GROW = {
  st: { P: '', m: 'sold' }, // P — the period opened; m — the measure of the table «все агенты по периодам»
  M: { // the measures: [title, what it is called in a sentence, money]
    sold: ['Продажи', 'продажи', true], paid: ['Сбор денег', 'сбор', true], base: ['База клиентов', 'база', false], buy: ['Купили', 'покупающие клиенты', false], payers: ['Заплатили', 'платящие клиенты', false],
  },
  f: (k, v) => (v === null || v === undefined ? '—' : ((GROW.M[k]?.[2] ?? true) ? '$' : '') + UI.fmt0(v)),
  pct: (a, b) => (b > 0 && a !== null && a !== undefined ? (a - b) / b * 100 : null),
  nk: s => LX.norm(s),
  add: (d, n) => UI.localDate(Date.parse(d + 'T12:00:00') + n * 864e5),
  short: P => `${UI.dm(P)}–${UI.dm(PLAN.end(P))}`,

  // ---------- figures ----------
  zero: () => ({ sold: 0, paid: 0, ret: 0, debt: 0, base: 0, buy: 0, payers: 0, plan: 0, pool: 0 }),
  sums(u, names) { // agent → figures of one snapshot; '' — the whole team, '?' — clients without an agent
    const S = CRMLocal.engine.getState(), m = new Map([['', GROW.zero()]]);
    for (const r of u.rows) {
      const name = r.agent || S.ag.clients[r.client]?.agent || '', k = name ? GROW.nk(name) : '?';
      if (name) names.set(k, name);
      for (const x of [m.get(''), m.get(k) || m.set(k, GROW.zero()).get(k)]) {
        x.base++; x.sold += r.sold || 0; x.paid += r.paid || 0; x.ret += r.ret || 0; if (r.b1 < 0) x.debt -= r.b1; if (r.sold > 0) x.buy++; if (r.paid > 0) x.payers++;
      }
    }
    return m;
  },
  async load() {
    const ups = CRMLocal.engine.getState().ag.uploads || [], names = new Map(), t0 = UI.localDate(Date.now()), out = [];
    for (const P of [...new Set(ups.map(u => u.period_from))].sort().slice(-12)) {
      const D = await PAY.dash(P); if (!D) continue;
      const u = ups.find(x => x.id === D.d.upload.id); if (!u) continue;
      const S = GROW.sums(u, names);
      for (const a of D.d.agents) { const x = S.get(GROW.nk(a.agent)); for (const y of [x, S.get('')]) if (y) { y.plan += a.plan || 0; y.pool += a.pool || 0; } }
      out.push({ P, end: PLAN.end(P), S, taken: u.taken_at, final: D.final, open: t0 <= PLAN.end(P),
        cut: u.taken_at < PLAN.end(P) && t0 > PLAN.end(P) }); // cut: the period is over, but its last snapshot was taken before the end
    }
    return { list: out, names, ups };
  },
  // the figures of period P on its n-th day (0 = the first): the newest snapshot by that day, at most 3 days older; null — there is none
  at(G, P, n) {
    const lim = GROW.add(P, n), u = G.ups.filter(x => x.period_from === P && x.taken_at >= P && x.taken_at <= lim && x.taken_at >= GROW.add(lim, -3))
      .sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : b.id - a.id))[0];
    return u ? { S: GROW.sums(u, G.names), taken: u.taken_at } : null;
  },
  // the opened period and the two before it: [{ P, S, taken }] newest first; a running period — everything on the same day
  trio(G) {
    const i = G.list.findIndex(x => x.P === GROW.st.P), cur = G.list[i], n = REP.days(cur.P, cur.taken), T = [cur];
    for (const x of [G.list[i - 1], G.list[i - 2]]) { if (!x) break; T.push(cur.open ? { P: x.P, ...(GROW.at(G, x.P, n) || { S: null, taken: '' }) } : x); }
    return { T, n, open: cur.open, cur };
  },
  val: (x, k, m) => (x?.S ? x.S.get(k)?.[m] ?? null : null),

  // ---------- words ----------
  // the verdict of one agent: both lines count, ±3% is «на месте»
  verdict(X, k) {
    const a = GROW.pct(GROW.val(X.T[0], k, 'sold'), GROW.val(X.T[1], k, 'sold')), b = GROW.pct(GROW.val(X.T[0], k, 'paid'), GROW.val(X.T[1], k, 'paid'));
    if (a === null && b === null) return { c: 'muted', t: X.T[1] ? 'не с чем сравнить' : 'первый период', a, b };
    const s = v => (v === null ? 0 : v > 3 ? 1 : v < -3 ? -1 : 0), x = s(a), y = s(b);
    if (x + y > 0) return { c: 'good', t: '▲ растёт', a, b };
    if (x + y < 0) return { c: 'crit', t: '▼ падает', a, b };
    return { c: 'warn', t: !x ? 'на месте' : x > 0 ? 'продажи ▲, сбор ▼' : 'сбор ▲, продажи ▼', a, b };
  },
  delta: (p, title = 'К прошлому периоду') => (p === null ? '<span class="mut">—</span>' : Math.abs(p) < 0.5 ? `<span class="delta flat" title="${title}">0%</span>` : UI.delta(Math.round(p), { unit: '%', title })),
  words(p) { return p === null ? 'не с чем сравнить' : Math.abs(p) < 0.5 ? 'без изменений' : `${p > 0 ? '+' : '−'}${Math.abs(Math.round(p))}%`; },
  text(G, X, k) {
    const L = [`📈 ${G.names.get(k)}`, `Период ${GROW.short(X.cur.P)}${X.open ? ` (на ${UI.dm(X.cur.taken)}, сравнение на тот же день)` : ''}`, ''];
    for (const m of ['sold', 'paid', 'base', 'buy']) {
      const [a, b, c] = X.T.map(x => GROW.val(x, k, m)), has = v => v !== null && v !== undefined;
      L.push(`${GROW.M[m][0]}: ${GROW.f(m, a)} (${GROW.words(GROW.pct(a, b))})`);
      if (has(b)) L.push(`   прошлый: ${GROW.f(m, b)}${has(c) ? ` · позапрошлый: ${GROW.f(m, c)}` : ''}`);
    }
    return L.join('\n');
  },

  // ---------- blocks ----------
  bars(G, k, m) { // tiny columns of every period, the opened one is bright
    const v = G.list.map(x => x.S.get(k)?.[m] || 0), max = Math.max(1, ...v);
    return `<span class="gr-bars" aria-hidden="true">${G.list.map((x, i) => `<i class="${x.P === GROW.st.P ? 'on' : ''}${x.open ? ' open' : ''}" style="height:${Math.max(4, Math.round(v[i] / max * 100))}%" title="${GROW.short(x.P)}: ${GROW.f(m, v[i])}"></i>`).join('')}</span>`;
  },
  line(G, X, k, m, bars) {
    const [a, b, c] = X.T.map(x => GROW.val(x, k, m)), has = v => v !== null && v !== undefined;
    return `<span class="gr-l"><span class="gr-t">${GROW.M[m][0]}</span><span class="gr-v"><b>${GROW.f(m, a ?? 0)}</b>${has(b) ? GROW.delta(GROW.pct(a ?? 0, b)) : ''}</span>${bars ? GROW.bars(G, k, m) : ''}
      <small>${has(b) ? `прошлый ${GROW.f(m, b)}${has(c) ? ` · позапрошлый ${GROW.f(m, c)}` : ''}` : 'раньше данных нет'}</small></span>`;
  },
  card(G, X, k) {
    const V = GROW.verdict(X, k);
    return `<a class="gr-card" href="#/growth?a=${encodeURIComponent(G.names.get(k))}"><span class="gr-h"><b>${esc(G.names.get(k))}</b><span class="pill ${V.c}">${V.t}</span></span>
      ${GROW.line(G, X, k, 'sold', true)}${GROW.line(G, X, k, 'paid', true)}
      <span class="gr-2">${GROW.line(G, X, k, 'base')}${GROW.line(G, X, k, 'buy')}</span><span class="gr-more">Вся история →</span></a>`;
  },
  // every period of one agent: the figure and under it the change against the period before
  history(G, k) {
    const cols = ['sold', 'paid', 'base', 'buy', 'payers'], cell = (x, p, r, m) => `<td class="n"><b>${GROW.f(m, x[m])}</b><br>${p && !r.open ? GROW.delta(GROW.pct(x[m], p[m])) : '<span class="mut">—</span>'}</td>`;
    const of = (v, t) => (t > 0 ? `${Math.round(v / t * 100)}%` : '<span class="mut">—</span>');
    return LX.table(['Период', ...cols.map(m => '#' + GROW.M[m][0]), '#План продаж', '#План сбора', '#Возвраты', '#Долг на конец'], G.list.map((r, i) => {
      const x = r.S.get(k) || GROW.zero(), p = i ? G.list[i - 1].S.get(k) : null;
      return `<tr${r.P === GROW.st.P ? ' class="gr-on"' : ''}><td><b>${GROW.short(r.P)}</b><br><small class="mut">${r.open ? `идёт, на ${UI.dm(r.taken)}` : r.cut ? `данные только по ${UI.dm(r.taken)}` : r.P.slice(0, 4)}</small></td>${cols.map(m => cell(x, p, r, m)).join('')}
        <td class="n">${of(x.sold, x.plan)}</td><td class="n">${of(x.paid, x.pool)}</td><td class="n">${GROW.f('ret', x.ret)}</td><td class="n">${GROW.f('debt', x.debt)}</td></tr>`;
    }).reverse(), { max: 'none' }).replace('<table>', '<table class="noxg">');
  },
  // all agents × periods by one measure
  matrix(G, keys) {
    const m = GROW.st.m, row = (k, name) => `<tr${k ? '' : ' class="gr-on"'}><td>${k ? `<a href="#/growth?a=${encodeURIComponent(name)}">${esc(name)}</a>` : '<b>Вся команда</b>'}</td>${G.list.map((r, i) => { const v = r.S.get(k)?.[m] ?? null, p = i ? G.list[i - 1].S.get(k)?.[m] : null; return `<td class="n"><b>${GROW.f(m, v)}</b>${r.open ? '<br><small class="mut">идёт</small>' : i ? '<br>' + GROW.delta(GROW.pct(v, p)) : ''}</td>`; }).join('')}</tr>`;
    return `<div class="dp-bar"><div class="dp-seg" role="group" aria-label="Что показать">${Object.entries(GROW.M).map(([x, t]) => `<button type="button" data-grm="${x}" class="${m === x ? 'on' : ''}" aria-pressed="${m === x}">${t[0]}</button>`).join('')}</div></div>
      ${LX.table(['Агент', ...G.list.map(r => '#' + GROW.short(r.P))], [...keys.map(k => row(k, G.names.get(k))), row('')], { max: 'none' }).replace('<table>', '<table class="noxg">')}`;
  },
  charts(G, k) {
    const g = (a, b) => G.list.map(r => ({ label: GROW.short(r.P), values: [a, b].map(m => r.S.get(k)?.[m] || 0) }));
    return `${UI.panel('Продажи и сбор по периодам', CH.columns(g('sold', 'paid'), [{ name: 'Продано', color: 'var(--c1)' }, { name: 'Собрано', color: 'var(--c3)' }], { fmt: v => '$' + UI.fmt0(v), height: 230 }), { cls: 'w6' })}
      ${UI.panel('Клиентская база', CH.columns(g('base', 'buy'), [{ name: 'Вся база', color: 'var(--c1)' }, { name: 'Купили', color: 'var(--c3)' }], { fmt: UI.fmt0, height: 230 }), { cls: 'w6', sub: 'сколько клиентов закреплено и сколько из них купили' })}`;
  },
  // what the figures say, in a sentence or two
  story(G, X, k) {
    const V = GROW.verdict(X, k), [a, b] = X.T, v = (x, m) => GROW.val(x, k, m);
    if (V.a === null && V.b === null) return 'За прошлый период у этого агента нет данных, сравнивать не с чем.';
    const dir = (m, p) => (p === null ? '' : Math.abs(p) < 0.5 ? `${GROW.M[m][0]} — без изменений` : `${GROW.M[m][0]}: ${p > 0 ? 'больше' : 'меньше'} на ${Math.abs(Math.round(p))}% (${GROW.f(m, v(b, m))} → ${GROW.f(m, v(a, m))})`);
    const db = (v(a, 'base') || 0) - (v(b, 'base') || 0), dy = (v(a, 'buy') || 0) - (v(b, 'buy') || 0), w = n => `${n > 0 ? '+' : '−'}${Math.abs(n)}`;
    return `${[dir('sold', V.a), dir('paid', V.b)].filter(Boolean).join('. ')}. Клиентов в базе ${v(a, 'base') || 0}${db ? ` (${w(db)})` : ', как и было'}, купили ${v(a, 'buy') || 0}${dy ? ` (${w(dy)})` : ', как и было'}.`;
  },
  css() {
    if (document.getElementById('grCss')) return;
    const s = document.createElement('style'); s.id = 'grCss';
    s.textContent = `.gr-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(320px,100%),1fr));gap:14px;margin:0 0 18px}
.gr-card{display:flex;flex-direction:column;gap:14px;padding:16px;border:1px solid var(--line);border-radius:18px;background:var(--card);color:var(--text);text-decoration:none}
.gr-card:hover{border-color:var(--line-2)}.gr-card:focus-visible{outline:2px solid var(--tint);outline-offset:2px}
.gr-h{display:flex;justify-content:space-between;align-items:center;gap:10px}.gr-h b{font-size:16px;min-width:0;overflow-wrap:anywhere}
.gr-l{display:grid;grid-template-columns:1fr auto;gap:2px 12px;align-items:end;min-width:0}.gr-t{grid-column:1/-1;font-size:12px;color:var(--text-2,var(--muted))}
.gr-v{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.gr-v b{font-size:20px;font-variant-numeric:tabular-nums}.gr-l small{grid-column:1/-1;font-size:12px;color:var(--text-2,var(--muted));font-variant-numeric:tabular-nums}
.gr-bars{display:flex;align-items:flex-end;gap:3px;height:34px}.gr-bars i{width:10px;border-radius:3px 3px 0 0;background:var(--c1);opacity:.35}.gr-bars i.on{opacity:1}.gr-bars i.open{background:repeating-linear-gradient(135deg,var(--c1) 0 3px,transparent 3px 5px)}
.gr-2{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding-top:12px;border-top:1px solid var(--line)}.gr-more{font-size:13px;color:var(--tint,var(--c1))}
.gr-story{font-size:16px;line-height:1.5;margin:0 0 16px;max-width:75ch}.gr-on td{background:var(--fill)}
@media (min-width:1200px){#page .gr-kpis{grid-template-columns:repeat(4,1fr)}}@media (max-width:1199px){#page .gr-kpis{grid-template-columns:1fr 1fr}}
@media print{.gr-card{break-inside:avoid}}`;
    document.head.appendChild(s);
  },
};
window.GROW = GROW;

EXT_PAGES.growth = async el => {
  GROW.css(); await CRMLocal.ready;
  const head = (sub, tools = '') => `<div class="page-head"><div><h2>Рост агентов</h2><div class="sub">${sub}</div></div><div class="actions no-print">${tools}</div></div>`;
  let G; try { G = await GROW.load(); } catch (e) { el.innerHTML = head('') + UI.empty('Не удалось посчитать', esc(e.message || e)); return; }
  if (!/^#\/growth/.test(location.hash)) return; // gone to another page meanwhile
  if (!G.list.length) { el.innerHTML = head('Нет загруженных данных') + UI.empty('Данных пока нет', 'Как только придёт баланс клиентов из LINKO, здесь появится история агентов.'); return; }
  const U = GROW.st, last = G.list.at(-1), done = G.list.filter(x => !x.open).at(-1);
  // a running period says something from its second week on; before that the last finished one is opened
  if (!G.list.some(x => x.P === U.P)) U.P = last.open && done && REP.days(last.P, last.taken) < 7 ? done.P : last.P;
  const X = GROW.trio(G), want = GROW.nk(new URLSearchParams(location.hash.split('?')[1] || '').get('a') || ''), k = want && G.names.has(want) ? want : '';
  // agents of the opened and the previous period (somebody who left two periods ago is in the table below only)
  const live = [...G.names.keys()].filter(n => [X.T[0], X.T[1]].some(x => x?.S?.get(n))).sort((a, b) => (GROW.val(X.T[0], b, 'sold') || 0) - (GROW.val(X.T[0], a, 'sold') || 0));
  const all = [...G.names.keys()].sort((a, b) => live.includes(b) - live.includes(a) || G.names.get(a).localeCompare(G.names.get(b)));
  const per = `<label class="mut">Период <select id="grP" aria-label="Период">${G.list.slice().reverse().map(x => `<option value="${x.P}" ${x.P === U.P ? 'selected' : ''}>${esc(PLAN.label(x.P))}${x.open ? ' · идёт' : ''}</option>`).join('')}</select></label>`;
  const who = `<label class="mut">Агент <select id="grA" aria-label="Агент"><option value="">Все агенты</option>${all.map(n => `<option value="${esc(G.names.get(n))}" ${n === k ? 'selected' : ''}>${esc(G.names.get(n))}</option>`).join('')}</select></label>`;
  const prev = X.T[1], how = !prev ? 'Это первый период в CRM, сравнивать пока не с чем.'
    : X.open ? `Период ещё идёт (${X.n + 1}-й день), поэтому сравниваем с тем же днём прошлых периодов${prev.S ? ` (на ${UI.dm(prev.taken)})` : ''}.${prev.S ? '' : ' Данных прошлого периода на этот день нет.'}`
      : `Сравнение с прошлым периодом ${GROW.short(prev.P)}${X.T[2] ? ` и позапрошлым ${GROW.short(X.T[2].P)}` : ''}.`;
  const warn = X.cur.cut ? ` Баланс за этот период загружен только по ${UI.dm(X.cur.taken)}.` : !X.open && !X.cur.final ? ' Оплаты 16–17 числа в этот период ещё досчитываются.' : '';
  const tile = (n, m) => { const [a, b, c] = X.T.map(x => GROW.val(x, n, m)), p = GROW.pct(a ?? 0, b); return UI.tile(GROW.M[m][0], GROW.f(m, a ?? 0), { delta: p === null ? '' : GROW.delta(p), sub: b === null || b === undefined ? 'раньше данных нет' : `прошлый ${GROW.f(m, b)}${c === null || c === undefined ? '' : `<br>позапрошлый ${GROW.f(m, c)}`}` }); };
  const tiles = n => `<div class="kpis gr-kpis">${['sold', 'paid', 'base', 'buy'].map(m => tile(n, m)).join('')}</div>`;
  const best = m => live.map(n => ({ n, p: GROW.pct(GROW.val(X.T[0], n, m) || 0, GROW.val(X.T[1], n, m)) })).filter(x => x.p !== null && x.p > 0.5).sort((a, b) => b.p - a.p)[0];
  const top = ['sold', 'paid'].map(m => [m, best(m)]).filter(x => x[1]).map(([m, x]) => `${m === 'sold' ? 'по продажам' : 'по сбору'} — <b>${esc(G.names.get(x.n))}</b> ${GROW.words(x.p)}`);
  const nobody = X.cur.S.get('?');

  el.innerHTML = head(`${how}${warn}`, `${k ? '<button class="btn gray" id="grCopy" type="button">Скопировать текст</button>' : ''}<button class="btn gray" id="grCsv" type="button">⬇ Excel</button><button class="btn gray" id="grPrint" type="button">Печать</button>`)
    + `<div class="dp-bar no-print">${k ? '<a class="btn gray" href="#/growth">← Все агенты</a>' : ''}${per}${who}</div>` + (k
    ? `<h3 class="gr-h" style="justify-content:flex-start;margin:4px 0 8px"><b style="font-size:22px">${esc(G.names.get(k))}</b><span class="pill ${GROW.verdict(X, k).c}">${GROW.verdict(X, k).t}</span></h3>
      <p class="gr-story">${esc(GROW.story(G, X, k))}</p>${tiles(k)}<div class="grid">${GROW.charts(G, k)}${UI.panel('Все периоды', GROW.history(G, k), { sub: 'под каждой цифрой — изменение к периоду перед ним; «План» — на сколько процентов он выполнен' })}</div>`
    : `${tiles('')}${top.length ? `<p class="gr-story">Сильнее всех вырос ${top.join(', ')}.</p>` : ''}<div class="gr-cards">${live.map(n => GROW.card(G, X, n)).join('')}</div>
      <div class="grid">${GROW.charts(G, '')}${UI.panel('Все агенты по периодам', GROW.matrix(G, all), { sub: 'под каждой цифрой — изменение к периоду перед ним' })}</div>
      ${nobody ? `<p class="mut">В итогах команды есть ${nobody.base} ${UI.plural(nobody.base, 'клиент', 'клиента', 'клиентов')} без агента: продажи ${GROW.f('sold', nobody.sold)}, сбор ${GROW.f('paid', nobody.paid)}.</p>` : ''}`);

  const re = () => EXT_PAGES.growth(el);
  $('#grP', el).onchange = e => { U.P = e.target.value; re(); };
  $('#grA', el).onchange = e => { location.hash = e.target.value ? '#/growth?a=' + encodeURIComponent(e.target.value) : '#/growth'; };
  el.querySelectorAll('[data-grm]').forEach(b => b.onclick = async () => { const y = window.scrollY; U.m = b.dataset.grm; await re(); window.scrollTo(0, y); });
  $('#grPrint', el).onclick = () => window.print();
  if (k) $('#grCopy', el).onclick = async () => { try { await navigator.clipboard.writeText(GROW.text(G, X, k)); toast('Текст скопирован — можно отправить агенту'); } catch { toast('Браузер не дал скопировать'); } };
  $('#grCsv', el).onclick = () => UI.csv(`рост-агентов${k ? '-' + G.names.get(k).replace(/\s+/g, '-') : ''}.csv`, [['Агент', 'Период', 'По дату', 'Продано $', 'Продажи к прошлому, %', 'Собрано $', 'Сбор к прошлому, %', 'Клиентов в базе', 'Купили', 'Заплатили', 'План продаж $', 'План сбора $', 'Возвраты $', 'Долг на конец $'],
    ...(k ? [k] : all).flatMap(n => G.list.map((r, i) => {
      const x = r.S.get(n); if (!x) return null;
      const p = i && !r.open ? G.list[i - 1].S.get(n) : null, d = m => { const q = p ? GROW.pct(x[m], p[m]) : null; return q === null ? '' : Math.round(q); };
      return [G.names.get(n), GROW.short(r.P), r.taken > r.end ? r.end : r.taken, UI.c2(x.sold), d('sold'), UI.c2(x.paid), d('paid'), x.base, x.buy, x.payers, UI.c2(x.plan), UI.c2(x.pool), UI.c2(x.ret), UI.c2(x.debt)];
    }).filter(Boolean))]);
};

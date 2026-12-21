// «Маршрут агента» (21.12.2026, the owner): a button on the agent's card in «Пульс» opens TODAY's route only — the clients in order, where he
// has already been, what happened there, and everything the assistant JUMAVOY tells the agent about each client: debt and overdue, orders,
// payments, returns, contract, what was agreed, the last talks, what is in the shop, what to ask today.
// Read-only, with the viewer's own login (RLS). Sources: team_shifts / team_day_plans (the route as the agent got it), agent_cabinets (money),
// team_visit_reports (talks, 31 days), team_client_notes (dossier), client_prices, field_routes (LINKO today), GPS stops of «Пульс».
const AROUTE = {
  key: s => String(s || '').toLowerCase().replace(/[ʻʼ'’`‘]/g, '').replace(/[^a-z0-9а-яёўқғҳ]+/gi, ' ').trim(),
  // whose place it is among the route's clients: the same name, else every word of the shorter name is in the longer one («Bobur Irvadon» =
  // «Kosonsoy Bobur Irvadon»). A name that is another client's own name, or fits two route clients, is nobody's: a wrong visit is worse than none
  match(name, route, others = []) {
    const k = AROUTE.key(name); if (!k) return null;
    const same = route.find(c => AROUTE.key(c) === k); if (same) return same;
    if (others.some(c => AROUTE.key(c) === k)) return null;
    const hit = route.filter(c => { const [x, y] = [k.split(' '), AROUTE.key(c).split(' ')].sort((p, q) => p.length - q.length); return x.length >= 2 && x.every(w => y.includes(w)); });
    return hit.length === 1 ? hit[0] : null;
  },
  // what the client still has to pay and when — the same rule as the agents' bot (jumavoy, team-bot/debt.ts): the parts of the orders and the
  // client's promises are two views of ONE debt, so by any date the bigger of the two counts; never more than the debt itself
  dues(cab, client, today) {
    const n = v => Number(v) || 0, r2 = v => Math.round(v * 100) / 100, all = (cab.cal || []).filter(x => x?.client === client && x.d);
    const debt = (cab.clients || []).find(c => c?.name === client)?.debt ?? Infinity; if (debt <= 0.5 || !all.length) return [];
    const open = all.filter(x => x.st !== 'paid'), prom = open.filter(x => x.kind === 'prom');
    const parts = all.some(x => x.kind === 'spec') ? (cab.cards?.[client]?.ord || []).flatMap(o => o?.parts || []).filter(p => p?.d && p.u != null) : [];
    const months = (cab.long || []).filter(k => k?.client === client).flatMap(k => k.months || []);
    const base = [...parts.map(p => ({ d: p.d, s: n(p.u) })), ...open.filter(x => x.kind !== 'prom' && !(x.kind === 'spec' && parts.length)).map(x => {
      const m = x.kind === 'ct' ? months.find(m => m.to === x.d && Math.abs(n(m.plan) - n(x.s)) < 0.01) : null; return m ? { d: x.d, s: Math.max(0, n(x.s) - n(m.paid)) } : { d: x.d, s: n(x.s) }; })];
    const upTo = (rows, d) => rows.reduce((s, x) => (x.d <= d ? s + n(x.s) : s), 0), out = []; let told = 0;
    for (const d of [...new Set([...base, ...prom].map(x => x.d))].sort()) {
      const s = r2(Math.min(debt, Math.max(upTo(base, d), upTo(prom, d))) - told);
      if (s > 0.5) { out.push({ d, s, late: d < today }); told = r2(told + s); }
    }
    return out;
  },
  // the bot's own phrases for the agent (plan.ts, day.ts) in Russian; anything else stays as it is
  RU: [[/^bugun (\$[\d ]+) to'lov kutilmoqda$/, 'сегодня ждём оплату $1'], [/^muddati o'tgan (\$[\d ]+) — qachon to'laydi\?$/, 'просрочено $1 — когда заплатит?'],
    [/^(\d\d\.\d\d) ga (\$[\d ]+ )?to'lashni va'da qilgan$/, (m, d, s) => `обещал заплатить ${s || ''}${d}`], [/^qarz (\$[\d ]+) — to'lov so'rang$/, 'долг $1 — попросить оплату'],
    [/^(\d+) kundan beri to'lamagan — to'lov so'rang$/, 'не платил $1 дн. — попросить оплату'], [/^va'da bergansiz: ([^]*)$/, 'агент обещал: $1'],
    [/^([^]*) o'rniga ([^]*)$/, 'вместо $1 предложить $2'], [/^([^]*) narxi o'zgarganmi\?$/, 'не изменилась ли цена: $1?'],
    [/^(\d+) kundan beri olmagan — zakaz so'rang$/, 'не покупал $1 дн. — попросить заказ'], [/^qoldiqni ko'ring, zakaz so'rang$/, 'посмотреть остаток, попросить заказ'],
    [/^bugun ([^]*?) ?to'lashga va'da bergan$/, 'обещал сегодня заплатить $1']],
  ru(t) { const s = String(t || '').trim(); for (const [re, to] of AROUTE.RU) if (re.test(s)) return s.replace(re, to).replace(/\s+/g, ' ').trim(); return s; },
  // «1. 09:15 — Client · 20 daq» of the morning message → the time the agent should be there
  times(text) { const m = new Map(); for (const x of String(text || '').matchAll(/^\d+\. (\d\d:\d\d) — (.+)$/gm)) m.set(AROUTE.key(x[2].split(' · ')[0].replace('🆕', '')), x[1]); return m; },

  async load(D, devId) {
    const sb = FIELD.sb(), day = FIELD.today(), agent = FIELD.linkoOf(D, devId);
    if (!agent) throw new Error('этот GPS не привязан к агенту');
    const must = r => { if (r.error) throw new Error(r.error.message || String(r.error)); return r.data; };
    const [cb, planQ] = await Promise.all([
      sb.from('agent_cabinets').select('agent_id,updated_at,clients:data->clients,cards:data->cards,cal:data->cal,long:data->contracts->long').eq('data->>agent', agent).limit(1),
      sb.from('team_day_plans').select('user_id,agent,text,sent_at,data').eq('day', day).eq('agent', agent).limit(1)]);
    const cab = must(cb)?.[0] || {}, plan = must(planQ)?.[0] || null, uid = plan?.user_id || cab.agent_id;
    const shift = uid ? (await sb.from('team_shifts').select('route,status,started_at,ended_at').eq('day', day).eq('user_id', uid).limit(1)).data?.[0] || null : null;
    const live = D.live.find(l => l.device_id === devId), linko = D.routes.find(r => (live?.agent_id && r.agent_id === live.agent_id) || r.agent_name === agent)?.stops || [];
    const planned = linko.filter(s => !(s.tasks || []).some(t => t.type === 'no_plan_visit')).map(s => s.name);
    const route = [shift?.route, (plan?.data?.lines || []).map(l => l.client), planned].find(r => Array.isArray(r) && r.length) || [];
    const names = (cab.clients || []).map(c => c.name);
    const q = p => Promise.resolve(p).then(r => (r.error ? (console.warn('Маршрут агента', r.error), null) : r.data || []), () => null);
    const [talks, notes, prices] = route.length ? await Promise.all([
      q(sb.from('team_visit_reports').select('id,agent,day,client,crm_client,started_at,data').in('crm_client', route).eq('status', 'done').order('day', { ascending: false }).order('started_at', { ascending: false }).limit(300)),
      q(sb.from('team_client_notes').select('client,notes').in('client', route)),
      q(sb.from('client_prices').select('client,ours,brand,product,pack,per,buy,sell,currency,sell_currency,day,pkey').in('client', route).neq('status', 'no').order('day', { ascending: false }).limit(400))]) : [[], [], []];
    return { day, devId, agent, name: live?.device_name || agent, cab, plan, shift, route, names, linko, talks, notes, prices, live, partial: !talks || !notes || !prices,
      row: D.rows.find(r => r.device_id === devId && r.day === day), open: D.visits.find(v => v.device_id === devId && !v.ended_at), vr: FIELD.reps(D, devId, day).vr };
  },

  // the route's clients with what happened today
  state(X) {
    const of = n => AROUTE.match(n, X.route, X.names), items = X.route.map(c => ({ c, stops: [], tasks: [], vr: null, been: false, at: '' })), by = new Map(items.map(i => [i.c, i])), off = [];
    const own = n => /(^|\s)007(\s|$)/.test(n);
    for (const s of (X.row?.stops || []).filter(FIELD.isClient)) { const i = by.get(of(s.name)); if (i) { i.stops.push(s); i.been = true; } else if (!own(s.name)) off.push({ name: s.name, at: s.a }); }
    for (const s of X.linko) { const i = by.get(of(s.name)); if (i) { i.tasks = (s.tasks || []).filter(t => t.type !== 'no_plan_visit'); if (s.done) i.been = true; } else if (s.done && !own(s.name) && !off.some(o => AROUTE.key(o.name) === AROUTE.key(s.name))) off.push({ name: s.name, at: (s.tasks || [])[0]?.at || null }); }
    for (const v of X.vr) if (v.status !== 'skipped') { const i = by.get(of(v.crm_client || v.client)); if (i) { i.vr = v; i.been = true; } }
    if (X.open) { const i = by.get(of(X.open.place_name)); if (i) { i.now = true; i.been = true; i.since = X.open.started_at; } }
    for (const i of items) { const a = [...i.stops.map(s => Date.parse(s.a)), i.since && Date.parse(i.since), i.vr && Date.parse(i.vr.started_at), ...i.tasks.map(t => +t.at)].filter(t => t > 0); i.t = a.length ? Math.min(...a) : 0; }
    // the next one: the first not visited after the one he was at last, those left behind — at the end (as the bot counts)
    const last = items.reduce((b, i, x) => (i.t && i.t >= (items[b]?.t || 0) ? x : b), -1);
    const nx = X.shift?.status === 'done' ? null : [...items.slice(last + 1), ...items.slice(0, last + 1)].find(i => !i.been); if (nx) nx.next = true;
    return { items, off };
  },

  block: (t, html) => (html ? `<div class="ar-b"><h5>${t}</h5>${html}</div>` : ''),
  ul: rows => (rows.length ? `<ul>${rows.map(r => `<li>${r}</li>`).join('')}</ul>` : ''),
  client(X, i, n) {
    const m = v => '$' + UI.fmt0(+v || 0), dm = d => UI.dm(String(d).slice(0, 10)), c = i.c, row = (X.cab.clients || []).find(r => r.name === c), card = X.cab.cards?.[c] || {}, U = AROUTE.ul, B = AROUTE.block;
    const line = (X.plan?.data?.lines || []).find(l => l.client === c), due = AROUTE.dues(X.cab, c, X.day), late = due.filter(x => x.late), lateSum = late.reduce((s, x) => s + x.s, 0), soon = due.filter(x => !x.late);
    const time = X.times.get(AROUTE.key(c)), spent = i.stops.reduce((s, x) => s + FIELD.stopMs(x), 0), rej = i.tasks.some(t => t.type === 'rejection') && !i.tasks.some(t => t.type === 'order' || t.type === 'payment');
    const st = i.now ? ['wait', `сейчас здесь · ${FIELD.mins(Date.now() - Date.parse(i.since))}`] : i.been ? [rej ? 'crit' : 'good', `${rej ? 'был, отказ' : 'был'}${i.t ? ' в ' + FIELD.hm(i.t) : ''}${spent ? ' · ' + FIELD.mins(spent) : ''}`] : i.next ? ['warn', 'следующий'] : ['mut', 'ещё не был'];
    const ordered = i.tasks.some(t => t.type === 'order');
    const outs = i.tasks.filter(t => FIELD.OUT[t.type] && t.type !== 'service_time').map(t => { const [k, w] = FIELD.OUT[t.type]; return `<span class="fd-out ${k}">${w}: ${esc(String(t.text).replace(/^Оформили (заказ|возврат) |^Оплатили |^Отказ: /, ''))}</span>`; }).join(' ');
    const list = (a, f) => (Array.isArray(a) ? a : []).slice().sort((x, y) => String(y.d).localeCompare(String(x.d))).slice(0, 5).map(f);
    const past = (X.talks || []).filter(t => t.crm_client === c && t.id !== i.vr?.id).slice(0, 3), L = past[0]?.data;
    const talk = d => [d.talk || d.summary, d.offered && `Предложил: ${d.offered}`, d.answer && `Ответ: ${d.answer}`, d.order?.made === true ? `Заказ: ${d.order.what || 'да'}` : d.order?.made === false ? `Заказа нет${d.order.why_not ? ': ' + d.order.why_not : ''}` : ''].filter(Boolean).map(esc).join('<br>');
    const agreed = [...new Set([...(line?.info?.agreed || []).map(AROUTE.ru), ...past.flatMap(t => [t.data?.next && `${t.data.next}${t.data.next_date ? ` (до ${dm(t.data.next_date)})` : ''}`, t.data?.terms,
      t.data?.payment?.promise_date || t.data?.payment?.promise_amount ? `обещал заплатить${t.data.payment.promise_amount ? ' ' + (t.data.payment.currency === 'UZS' ? UI.fmt0(Math.round(t.data.payment.promise_amount)) + ' сум' : m(t.data.payment.promise_amount)) : ''}${t.data.payment.promise_date ? ' до ' + dm(t.data.payment.promise_date) : ''}` : '']).filter(Boolean)])];
    // the overdue sum is said from the money of now, not from the morning message
    const goal = [lateSum > 0.5 ? `просрочено ${m(lateSum)} — когда заплатит?` : '', ...[...(line?.ask || []), ...(line?.offer || [])].filter(a => !/^muddati o'tgan/.test(a) && !(ordered && /zakaz so'rang$/.test(a))).map(AROUTE.ru)].filter(Boolean);
    const money = (v, cur) => (cur === 'UZS' ? UI.fmt0(Math.round(v)) + ' сум' : m(v)), seen = new Set();
    const prices = (X.prices || []).filter(p => p.client === c && !seen.has(p.pkey) && seen.add(p.pkey)).slice(0, 10).map(p => `${p.ours ? '' : 'конкурент · '}<b>${esc([p.brand, p.product, p.pack].filter(Boolean).join(' '))}</b> — ${[p.buy != null && `берёт по ${money(p.buy, p.currency)}`, p.sell != null && `продаёт по ${money(p.sell, p.sell_currency || p.currency)}`].filter(Boolean).join(', ') || 'цену не назвал'} <span class="mut">(${dm(p.day)})</span>`);
    const deals = (X.cab.long || []).filter(k => k.client === c).map(k => { const cur = (k.months || []).find(x => x.from <= X.day && X.day <= x.to) || (k.months || []).find(x => x.st !== 'paid'); return `${k.title && k.title !== c ? esc(k.title) + ' — ' : ''}${(k.months || []).length} мес.${cur ? `, до ${dm(cur.to)} план ${m(cur.plan)}${cur.paid != null ? `, оплачено ${m(cur.paid)}` : ''}` : ''}`; });
    const today = i.vr && typeof RPT !== 'undefined' ? `<div class="rp">${RPT.visitDetail(i.vr)}</div>` : '';
    return `<details class="ar-c${i.now ? ' now' : i.next ? ' next' : i.been ? ' been' : ''}"${i.now || i.next ? ' open' : ''}><summary><span class="ar-n">${n}</span><span class="ar-m"><b>${esc(c)}</b><span class="ar-s">${time ? `<span class="mut">по плану ${time}</span>` : ''}<span class="fd-rb ${st[0]}">${st[1]}</span>${outs}</span></span>
      <span class="ar-d">${row ? (row.debt > 0.5 ? `долг <b>${m(row.debt)}</b>` : 'долга нет') : 'нет в базе CRM'}${lateSum > 0.5 ? `<small>просрочено ${m(lateSum)}</small>` : ''}</span>${FIELD.ic('chev', 'fd-i fd-chev')}</summary>
      <div class="ar-body">${row?.phone || row?.landmark ? `<p class="ar-ph">${row.phone ? `<a href="tel:${esc(String(row.phone).replace(/[^+\d]/g, ''))}">${esc(row.phone)}</a>` : ''}${row.landmark ? ` <span class="mut">${esc(row.landmark)}</span>` : ''}</p>` : ''}
      ${B('Что сделать сегодня', U(goal.map(esc)))}
      <div class="ar-g">${B('Заказы', U(list(card.ord, o => `${dm(o.d)} — <b>${m(o.s)}</b>${o.left > 0.5 ? ` <span class="mut">не оплачено ${m(o.left)}</span>` : ''}${o.cond ? ` <span class="mut">${esc(o.cond)}</span>` : ''}`)) || (row?.lastBuy ? `последний ${dm(row.lastBuy)}` : '<span class="mut">нет</span>'))}
        ${B('Оплаты', U(list(card.pay, p => `${dm(p.d)}${p.t ? ' ' + esc(p.t) : ''} — <b class="pos">${m(p.s)}</b>`)) || (row?.lastPay ? `последняя ${dm(row.lastPay)}` : '<span class="mut">нет</span>'))}
        ${B('Возвраты', U(list(card.ret, r => `${dm(r.d)} — <b class="neg">${m(r.s)}</b>${r.why ? ' ' + esc(r.why) : ''}`)) || '<span class="mut">нет</span>')}
        ${B('Должен заплатить', U([...late.slice(-4).map(x => `<span class="neg">${dm(x.d)} — ${m(x.s)}, просрочено</span>`), ...soon.slice(0, 4).map(x => `${dm(x.d)} — ${m(x.s)}`)]))}</div>
      ${B('Договор', U(deals))}${B('Договорённости', U(agreed.map(esc)))}
      ${B('О чём говорили раньше', past.map(t => `<div class="ar-t"><b>${dm(t.day)}</b>${t.agent !== X.agent ? ` <span class="mut">${esc(t.agent)}</span>` : ''}<br>${talk(t.data || {})}</div>`).join(''))}
      ${B('Остаток у клиента', L?.stock ? esc(L.stock) : '')}${B('Цены в магазине', U(prices))}
      ${B('Коротко о клиенте', ((X.notes || []).find(x => x.client === c)?.notes || '').split('\n').map(esc).join('<br>'))}
      ${B('Отчёт о сегодняшнем визите', today)}
      <a class="clink" data-client="${esc(row ? c : '')}"${row ? '' : ' hidden'}>Карточка клиента</a></div></details>`;
  },
  render(X) {
    X.times = AROUTE.times(X.plan?.text);
    const { items, off } = AROUTE.state(X), done = items.filter(i => i.been).length, l = X.live, now = X.open ? `сейчас у клиента: ${X.open.place_name}` : !l ? '' : Date.now() - Date.parse(l.fix_at || 0) > 30 * 60000 ? `нет связи с ${FIELD.hm(l.fix_at)}` : l.speed >= 3 ? `едет ${Math.round(l.speed)} км/ч` : `стоит${l.near_name ? ': ' + l.near_name : ', не у клиента'}`;
    const debt = items.reduce((s, i) => s + Math.max(0, (X.cab.clients || []).find(c => c.name === i.c)?.debt || 0), 0);
    return `<p class="ar-sub">${FIELD.dlabel(X.day, true)} · был у <b>${done}</b> из <b>${items.length}</b>${debt > 0.5 ? ` · долг по маршруту <b>$${UI.fmt0(debt)}</b>` : ''}${now ? ` · ${esc(now)}` : ''}</p>
      ${X.partial ? '<p class="neg ar-sub">Часть сведений (разговоры, досье или цены) не загрузилась — откройте маршрут ещё раз.</p>' : ''}
      ${items.length ? `<div class="ar-l">${items.map((i, n) => AROUTE.client(X, i, n + 1)).join('')}</div>` : '<p class="mut">На сегодня маршрута нет.</p>'}
      ${off.length ? `<p class="ar-sub">Вне маршрута: ${off.map(o => `${o.at ? FIELD.hm(o.at) + ' ' : ''}${esc(o.name)}`).join(' · ')}</p>` : ''}
      ${X.cab.updated_at ? `<p class="mut ar-ft">Деньги — из кабинета агента на ${FIELD.hm(X.cab.updated_at)}.</p>` : ''}`;
  },
  async open(D, devId) {
    AROUTE.css(); if (typeof RPT !== 'undefined') RPT.css();
    const back = document.activeElement, name = D.agents.find(a => a.id === devId)?.name || '';
    const m = modal(`<div class="ar-h"><h3>Маршрут на сегодня: ${esc(name)}</h3><button type="button" class="btn gray sm" data-ar="all" hidden>Раскрыть всех</button><button type="button" class="btn gray sm" data-ar="x">Закрыть</button></div><div id="arBody" role="status">Загружаю…</div>`);
    m.el.classList.add('wide', 'ar'); m.el.setAttribute('role', 'dialog'); m.el.setAttribute('aria-modal', 'true'); m.el.setAttribute('aria-label', 'Маршрут агента на сегодня');
    const body = m.el.querySelector('#arBody'), all = m.el.querySelector('[data-ar=all]'), x = m.el.querySelector('[data-ar=x]'); x.focus();
    const off = () => { removeEventListener('keydown', esc_); removeEventListener('hashchange', close); }, close = () => { off(); m.close(); (back?.isConnected ? back : document.querySelector(`[data-fdr="${CSS.escape(devId)}"]`))?.focus(); };
    // a client card opened over the route is closed first
    const esc_ = e => { if (!m.el.isConnected) return off(); if (e.key === 'Escape' && [...document.querySelectorAll('.modal-bg')].pop() === m.el.parentNode) close(); };
    addEventListener('keydown', esc_); addEventListener('hashchange', close); x.onclick = close;
    all.onclick = () => { const L = [...body.querySelectorAll('.ar-c')], on = L.some(d => !d.open); for (const d of L) d.open = on; all.textContent = on ? 'Свернуть всех' : 'Раскрыть всех'; };
    try { const X = await AROUTE.load(D, devId); body.innerHTML = AROUTE.render(X); body.removeAttribute('role'); all.hidden = !X.route.length; } catch (e) { console.warn('Маршрут агента', e); body.innerHTML = `<p class="neg">Маршрут не загрузился: ${esc(e.message || e)}</p>`; }
  },
  css() {
    if (document.getElementById('arCss')) return;
    const s = document.createElement('style'); s.id = 'arCss';
    s.textContent = `.ar-h{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.ar-h h3{flex:1 1 240px;margin:0!important;font-size:20px!important}
.ar-sub{margin:8px 0 12px;font-size:14px;color:var(--text-2,var(--muted))}.ar-sub b{color:var(--text)}.ar-sub.neg{color:var(--st-crit-text)}.ar-ft{font-size:12px;margin:10px 0 0}
.ar-l{display:flex;flex-direction:column;gap:8px}.ar-c{border:1px solid var(--line);border-radius:14px;background:var(--fill,var(--card-2))}.ar-c.now{border-color:var(--tint)}.ar-c.next{border-color:var(--st-warn)}
.ar-c>summary{list-style:none;cursor:pointer;display:grid;grid-template-columns:28px minmax(0,1fr) auto 18px;gap:10px;align-items:center;padding:10px 12px;border-radius:14px}.ar-c>summary::-webkit-details-marker{display:none}.ar-c>summary:focus-visible{outline:2px solid var(--tint);outline-offset:-2px}
.ar-n{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;font-size:13px;font-weight:700;background:color-mix(in srgb,var(--text) 12%,transparent)}.ar-c.been .ar-n{background:var(--st-good-bg);color:var(--st-good-text)}.ar-c.now .ar-n{background:var(--tint);color:#fff}
.ar-m{min-width:0;display:flex;flex-direction:column;gap:4px}.ar-m>b{font-size:15px;overflow-wrap:anywhere}.ar-s{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;font-size:13px}
.ar-d{text-align:right;font-size:13px;color:var(--text-2,var(--muted));font-variant-numeric:tabular-nums}.ar-d b{font-size:16px;color:var(--text)}.ar-d small{display:block;color:var(--st-crit-text)}
.ar-body{padding:2px 14px 14px 50px;font-size:14px;line-height:1.45}.ar-ph{margin:0 0 8px}.ar-b{margin:0 0 12px;min-width:0;overflow-wrap:anywhere}.ar-b h5{margin:0 0 3px;font-size:13px;font-weight:600;color:var(--text-2,var(--muted))}.ar-b ul{margin:0;padding-left:16px}
.ar-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:0 18px}.ar-t+.ar-t{margin-top:8px}
@media (max-width:600px){.ar-c>summary{grid-template-columns:28px minmax(0,1fr) auto}.ar-c>summary .fd-chev{display:none}.ar-body{padding-left:14px}}`;
    document.head.appendChild(s);
  },
};
window.AROUTE = AROUTE;

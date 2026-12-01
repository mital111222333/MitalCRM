// «Отчёты агентов» (#/reports, Пульс → Отчёты агентов): what the agents told the JUMAVOY team bot by voice, as a database the
// supervisor reads here instead of Telegram (01.12.2026).
//   team_reports       — the morning report (8:30–9:00): every client visited yesterday by LINKO, what was said and offered, payment
//                        promises, competitors, plan of the day, problems; red flags counted by the bot against the CRM;
//   team_visit_reports — the report right after each visit (GPS saw the agent leave the client): who he talked to, what he offered,
//                        what the client answered, why there was no order, payment, competitor, next step.
// Both are written by the team-bot function and kept 31 days. Read only, filtered by the database itself (RLS): a supervisor sees
// only his agents, admin / РОП everybody.
// Layout (redesign 01.12 evening), read top-down in the order the owner asks his questions:
//   1. «Требует внимания» — what to act on: missed reports, visits without an order, red flags (click → that agent's entry);
//   2. a quiet line of the day's numbers;
//   3. «Агенты» — one row per agent: morning status, a strip with one segment per visit coloured by its status, remarks; click = filter;
//   4. each agent's day: the morning report, then the visits as a timeline (time · client · verdict first, details below, words folded).
// Search over the whole month (a client, a brand, a word); CSV of the day's visits.
window.EXT_PAGES = window.EXT_PAGES || {};

const RPT = {
  st: { day: '', agent: '', q: '', open: {} },
  KEEP: 31,
  sb: () => window.AUTH?.sb || null,
  dayOf: ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms),
  today: () => RPT.dayOf(Date.now()),
  add: (d, n) => RPT.dayOf(Date.parse(d + 'T12:00:00+05:00') + n * 86400000),
  dl: (d, long) => new Date(d + 'T12:00:00+05:00').toLocaleDateString('ru-RU', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' }).replace('.', ''),
  hm: t => (t ? new Date(t).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }) : '—'),
  usd: v => '$' + UI.fmt0(Math.round(Number(v) || 0)),
  money: (v, c) => (c === 'UZS' ? UI.fmt0(Math.round(Number(v) || 0)) + ' сум' : RPT.usd(v)),
  ls(k, v) { try { if (v === undefined) return localStorage.getItem('rp_' + k); localStorage.setItem('rp_' + k, v); } catch { return null; } return null; },
  // status → [tone, words]; tones map to the CRM status colours (good / warn / crit / mut)
  MS: { asked: ['warn', 'ждём ответ'], open: ['warn', 'отвечает'], done: ['good', 'сдал'], missed: ['crit', 'не отчитался'], off: ['mut', 'выходной'] },
  VS: { asked: ['warn', 'ждём ответ'], open: ['warn', 'отвечает'], done: ['good', 'отчитался'], absent: ['mut', 'клиента не было'], skipped: ['mut', 'не клиент'], missed: ['crit', 'не ответил'] },
  INT: { hot: ['good', 'готов покупать'], warm: ['warn', 'думает'], cold: ['mut', 'не интересно'] },
  chip: ([tone, t], icon) => `<span class="rp-chip ${tone}">${icon ? RPT.i(icon) : ''}${esc(t)}</span>`,

  // one stroke icon set (24 grid, 1.75 stroke) instead of emoji, so the page reads like the rest of the CRM
  ICO: {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    store: '<path d="M3 10 5 4h14l2 6"/><path d="M4 10v10h16V10"/><path d="M3 10h18"/><path d="M10 20v-5h4v5"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    no: '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/>',
    cash: '<rect x="2" y="6" width="20" height="13" rx="2"/><circle cx="12" cy="12.5" r="2.5"/><path d="M6 12.5h.01M18 12.5h.01"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    list: '<path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    flag: '<path d="M5 22V4M5 4h12l-2 4 2 4H5"/>',
    left: '<path d="m15 18-6-6 6-6"/>', right: '<path d="m9 18 6-6-6-6"/>',
    down: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    chart: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
    calm: '<path d="M20 6 9 17l-5-5"/>',
  },
  i: (n, cls = '') => `<svg class="rp-i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${RPT.ICO[n] || ''}</svg>`,

  async load(day) {
    const sb = RPT.sb(); if (!sb) throw new Error('Войдите в CRM, чтобы видеть отчёты агентов');
    const [m, v] = await Promise.all([
      sb.from('team_reports').select('id,agent,user_id,day,about,status,transcript,data,facts,flags,checks,asked_at,done_at').eq('day', day).order('agent'),
      sb.from('team_visit_reports').select('id,agent,user_id,day,client,crm_client,planned,started_at,ended_at,minutes,facts,status,transcript,data,flags,asked_at,done_at').eq('day', day).order('started_at'),
    ]);
    const err = m.error || v.error;
    if (err) throw new Error(/team_|relation|permission/i.test(err.message || '') ? 'Отчёты ещё не подключены к этой базе (миграция 20261201000002_team_visit_reports.sql)' : err.message || String(err));
    return { morning: m.data || [], visits: v.data || [] };
  },
  async search(q) {
    const sb = RPT.sb(); if (!sb) return { morning: [], visits: [] };
    const from = RPT.add(RPT.today(), -RPT.KEEP);
    const [m, v] = await Promise.all([
      sb.from('team_reports').select('id,agent,user_id,day,about,status,transcript,data').gte('day', from).order('day', { ascending: false }).limit(400),
      sb.from('team_visit_reports').select('id,agent,user_id,day,client,crm_client,started_at,minutes,status,transcript,data').gte('day', from).order('started_at', { ascending: false }).limit(2000),
    ]);
    const n = s => String(s || '').toLowerCase().replace(/[ʻʼ'’`‘]/g, ''), words = n(q).split(/\s+/).filter(Boolean);
    const hit = r => { const t = n(JSON.stringify(r.data || {}) + ' ' + (r.transcript || '') + ' ' + (r.client || '') + ' ' + (r.crm_client || '') + ' ' + r.agent); return words.every(w => t.includes(w)); };
    return { morning: (m.data || []).filter(hit), visits: (v.data || []).filter(hit) };
  },

  // ---------- day model ----------
  agents(D) {
    const map = new Map();
    for (const r of D.morning) map.set(r.user_id, { id: r.user_id, name: r.agent });
    for (const r of D.visits) if (!map.has(r.user_id)) map.set(r.user_id, { id: r.user_id, name: r.agent });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  },
  vname: v => v.crm_client || v.client || 'клиент',
  answered: v => v.status === 'done' || v.status === 'absent', // «клиента не было» is an answer too
  first: s => String(s || '').split(/\s+/)[0],
  // what the owner has to act on, most serious first; each line jumps to the agent's entry
  attention(D, agents) {
    const out = [], name = id => agents.find(a => a.id === id)?.name || '';
    for (const m of D.morning) {
      if (m.status === 'missed') out.push({ tone: 'crit', who: m.agent, uid: m.user_id, to: 'rpm-' + m.id, text: 'не сдал утренний отчёт' });
      for (const f of Array.isArray(m.flags) ? m.flags : []) out.push({ tone: 'crit', who: m.agent, uid: m.user_id, to: 'rpm-' + m.id, text: f });
    }
    for (const v of D.visits) {
      const at = `${RPT.vname(v)}, ${RPT.hm(v.started_at)}`;
      if (v.status === 'missed') out.push({ tone: 'crit', who: v.agent, uid: v.user_id, to: 'rpv-' + v.id, text: `не ответил про визит — ${at}` });
      for (const f of Array.isArray(v.flags) ? v.flags : []) out.push({ tone: 'crit', who: v.agent, uid: v.user_id, to: 'rpv-' + v.id, text: `${f} — ${at}` });
      if (v.status === 'done' && v.data?.order?.made === false) out.push({ tone: 'warn', who: v.agent, uid: v.user_id, to: 'rpv-' + v.id, text: `без заказа — ${at}${v.data.order.why_not ? ': ' + v.data.order.why_not : ''}` });
    }
    // still waiting: one quiet line per agent, not one per visit
    for (const m of D.morning) if (m.status === 'asked' || m.status === 'open') out.push({ tone: 'wait', who: m.agent, uid: m.user_id, to: 'rpm-' + m.id, text: 'утренний отчёт ещё не сдан' });
    const wait = new Map();
    for (const v of D.visits) if (v.status === 'asked' || v.status === 'open') wait.set(v.user_id, [...(wait.get(v.user_id) || []), v]);
    for (const [uid, vs] of wait) out.push({ tone: 'wait', who: name(uid), uid, to: 'rpv-' + vs[0].id, text: `ждём ответ по ${vs.length} ${vs.length === 1 ? 'визиту' : 'визитам'}: ${vs.map(RPT.vname).slice(0, 3).join(', ')}${vs.length > 3 ? '…' : ''}` });
    const rank = { crit: 0, warn: 1, wait: 2 };
    return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
  },

  // ---------- pieces ----------
  summary(D) {
    const work = D.morning.filter(r => r.status !== 'off'), done = work.filter(r => r.status === 'done');
    const vAll = D.visits.filter(r => r.status !== 'skipped'), vDone = vAll.filter(r => r.status === 'done'), vAns = vAll.filter(RPT.answered);
    const orders = vDone.filter(r => r.data?.order?.made === true).length, noOrder = vDone.filter(r => r.data?.order?.made === false).length;
    const comp = [...D.morning.flatMap(r => r.data?.competitors || []), ...D.visits.flatMap(r => r.data?.competitors || [])].length;
    const s = (l, v, of, tone = '') => `<div class="rp-stat ${tone}"><dt>${l}</dt><dd><b>${v}</b>${of != null ? `<span> из ${of}</span>` : ''}</dd></div>`;
    return `<dl class="rp-stats" aria-label="Итог дня">
      ${s('Утренние отчёты', done.length, work.length, work.length && done.length < work.length ? 'warn' : '')}
      ${s('Ответы после визитов', vAns.length, vAll.length, vAll.length && vAns.length < vAll.length ? 'warn' : '')}
      ${s('Визиты с заказом', orders, vDone.length || null)}
      ${s('Без заказа', noOrder, null, noOrder ? 'warn' : '')}
      ${s('Цены конкурентов', comp, null)}
    </dl>`;
  },
  attnBox(list) {
    if (!list.length) return `<section class="rp-attn calm" aria-label="Требует внимания"><p>${RPT.i('calm')} Всё спокойно: замечаний и пропущенных отчётов нет.</p></section>`;
    const MAX = 8, shown = list.slice(0, MAX);
    const ico = { crit: 'alert', warn: 'no', wait: 'clock' };
    return `<section class="rp-attn" aria-labelledby="rpAttnH"><h3 id="rpAttnH">Требует внимания <span>${list.length}</span></h3><ul>
      ${shown.map(x => `<li><button type="button" class="rp-al ${x.tone}" data-rpjump="${esc(x.uid)}|${esc(x.to)}">${RPT.i(ico[x.tone])}<b>${esc(RPT.first(x.who))}</b><span>${esc(x.text)}</span></button></li>`).join('')}
      </ul>${list.length > MAX ? `<p class="rp-more">и ещё ${list.length - MAX} — смотрите по агентам ниже</p>` : ''}</section>`;
  },
  roster(agents, D) {
    const row = a => {
      const m = D.morning.find(r => r.user_id === a.id), vs = D.visits.filter(r => r.user_id === a.id && r.status !== 'skipped');
      const vd = vs.filter(RPT.answered).length;
      const fl = (m?.flags?.length || 0) + vs.reduce((s, r) => s + (r.flags?.length || 0), 0) + vs.filter(r => r.status === 'missed').length + (m?.status === 'missed' ? 1 : 0);
      const ms = m ? RPT.MS[m.status] || ['mut', m.status] : ['mut', 'не спрашивали'];
      const seg = vs.length ? `<span class="rp-seg" aria-hidden="true">${vs.map(v => `<i class="${(RPT.VS[v.status] || ['mut'])[0]}" title="${esc(RPT.hm(v.started_at) + ' ' + RPT.vname(v) + ' — ' + (RPT.VS[v.status] || ['', v.status])[1])}"></i>`).join('')}</span>` : '';
      const on = RPT.st.agent === a.id;
      return `<li><button type="button" class="rp-row${on ? ' on' : ''}" data-rpa="${esc(a.id)}" aria-pressed="${on}">
        <span class="rp-who"><span class="rp-av" aria-hidden="true">${esc(a.name.slice(0, 1))}</span><b>${esc(a.name)}</b></span>
        <span class="rp-col"><small>Утро</small>${RPT.chip(ms)}</span>
        <span class="rp-col rp-vcol"><small>Визиты</small><span class="rp-vv">${seg}<span class="rp-n">${vs.length ? `ответил по ${vd} из ${vs.length}` : 'нет'}</span></span></span>
        <span class="rp-col rp-fcol"><small>Замечания</small>${fl ? `<span class="rp-bad">${fl}</span>` : '<span class="rp-dim">нет</span>'}</span>
      </button></li>`;
    };
    return `<section class="rp-roster" aria-labelledby="rpRosH"><div class="rp-h"><h3 id="rpRosH">Агенты</h3><small>${RPT.st.agent ? '<button type="button" class="rp-link" data-rpa="">Показать всех</button>' : 'нажмите на агента, чтобы смотреть только его'}</small></div>
      <ul>${agents.map(row).join('')}</ul></section>`;
  },
  list: (icon, label, items) => (items.length ? `<div class="rp-blk"><h5>${RPT.i(icon)}${label}</h5><ul>${items.join('')}</ul></div>` : ''),
  flagsBox: fl => (Array.isArray(fl) && fl.length ? `<div class="rp-flags" role="note">${RPT.i('alert')}<div><b>Обратить внимание</b><ul>${fl.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div></div>` : ''),
  words: (t, id) => (t ? `<details class="rp-words" ${RPT.st.open[id] ? 'open' : ''} data-rpw="${id}"><summary>${RPT.i('mic')}Что сказал агент, дословно</summary><pre>${esc(t)}</pre></details>` : ''),
  quote: s => (s ? `<p class="rp-sum">${esc(s)}</p>` : ''),

  morning(m) {
    if (!m) return `<section class="rp-part"><h4>${RPT.i('sun')}Утренний отчёт</h4><p class="rp-dim">В этот день агента утром не спрашивали.</p></section>`;
    const d = m.data || {}, f = m.facts || {}, st = RPT.MS[m.status] || ['mut', m.status];
    const head = `<h4>${RPT.i('sun')}Утренний отчёт <span class="rp-hsub">о дне ${RPT.dl(m.about, true)}</span>${RPT.chip(st)}${m.done_at ? `<span class="rp-hsub">${RPT.hm(m.done_at)}</span>` : ''}</h4>`;
    if (m.status === 'off') return `<section class="rp-part" id="rpm-${m.id}">${head}<p class="rp-dim">Агент нажал «Сегодня не работаю».</p></section>`;
    if (!d.visits && m.status !== 'done') return `<section class="rp-part" id="rpm-${m.id}">${head}<p class="rp-dim">${m.status === 'missed' ? 'Агент не ответил на утренние вопросы.' : `Вопросы отправлены в ${RPT.hm(m.asked_at)}, агент ещё не ответил.`}</p>${RPT.words(m.transcript, 'm' + m.id)}</section>`;
    const lk = new Map((f.visited || []).map(v => [v.client, v]));
    const crm = `<p class="rp-facts">${RPT.i('chart')}<span>По CRM за ${RPT.dl(m.about)}: заказов <b>${(f.orders || []).length}</b> на ${RPT.usd(f.orders_sum)}, оплат <b>${(f.pays || []).length}</b> на ${RPT.usd(f.pays_sum)}${Array.isArray(f.visited) ? `, визитов по LINKO <b>${f.visited.length}</b>` : ''}</span></p>`;
    const res = v => [v.answer, v.ordered && `заказ: ${v.ordered}`, v.paid && `оплата ${RPT.money(v.paid, v.currency)}`].filter(Boolean).map(x => esc(String(x))).join(' · ') || '—';
    const visits = (d.visits || []).length ? `<div class="rp-tw"><table class="rp-tab"><caption>Клиенты вчерашнего дня</caption><thead><tr><th scope="col">Клиент</th><th scope="col">О чём говорил</th><th scope="col">Что предложил</th><th scope="col">Итог</th><th scope="col">Дальше</th></tr></thead><tbody>
      ${d.visits.map(v => `<tr><th scope="row"><b>${esc(v.client)}</b>${lk.has(v.client) ? `<small>${esc((lk.get(v.client).acts || []).join(', ') || 'был по LINKO')}</small>` : Array.isArray(f.visited) ? '<small class="rp-bad">нет в LINKO</small>' : ''}</th>
        <td data-l="О чём говорил">${esc(v.talk || '—')}</td><td data-l="Что предложил">${esc(v.offered || '—')}</td><td data-l="Итог">${res(v)}</td><td data-l="Дальше">${esc(v.next || '—')}${v.next_date ? ` <small>${RPT.dl(v.next_date)}</small>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '';
    const pl = d.plan || {}, plan = [pl.clients != null && `${pl.clients} клиентов`, pl.collect != null && `собрать ${RPT.money(pl.collect, pl.collect_currency)}`, pl.orders != null && `заказов ${pl.orders}`].filter(Boolean).join(', ');
    const lists = [
      RPT.list('cash', 'Обещания оплат', (d.promises || []).map(p => `<li><b>${esc(p.client)}</b> — ${p.amount ? RPT.money(p.amount, p.currency) : 'сумма не названа'}${p.date ? ` до ${RPT.dl(p.date)}` : ''}${p.note ? ` <small>${esc(p.note)}</small>` : ''}</li>`)),
      RPT.list('target', 'Конкуренты', (d.competitors || []).map(c => `<li><b>${esc(c.client || '—')}</b>: ${esc([c.product, c.competitor && '«' + c.competitor + '»'].filter(Boolean).join(' у '))}${c.price ? ` — ${RPT.money(c.price, c.currency)}${c.unit ? '/' + esc(c.unit) : ''}` : ''}</li>`)),
      RPT.list('alert', 'Проблемы', (d.problems || []).map(x => `<li>${esc(x)}</li>`)),
      RPT.list('msg', 'Просит', (d.requests || []).map(x => `<li>${esc(x)}</li>`)),
      RPT.list('list', 'План на сегодня', [plan || pl.note ? `<li>${esc(plan || '')}${pl.note ? ` <small>${esc(pl.note)}</small>` : ''}</li>` : '', (f.route_today || []).length ? `<li><small>маршрут: ${esc(f.route_today.join(', '))}</small></li>` : ''].filter(Boolean)),
      RPT.list('flag', 'Обещал сегодня клиентам', (f.steps || []).map(s => `<li><b>${esc(s.client)}</b> — ${esc(s.what)}</li>`)),
    ].filter(Boolean);
    return `<section class="rp-part" id="rpm-${m.id}">${head}${RPT.quote(d.summary)}${RPT.flagsBox(m.flags)}${crm}${visits}
      ${lists.length ? `<div class="rp-grid">${lists.join('')}</div>` : ''}${RPT.words(m.transcript, 'm' + m.id)}</section>`;
  },
  verdict(d) {
    const o = d.order || {}, p = d.payment || {}, out = [];
    if (o.made === true) out.push(`<span class="rp-v-ok">${RPT.i('ok')}Заказ${o.what ? ': ' + esc(o.what) : ''}${o.sum ? ' · ' + RPT.money(o.sum, o.currency) : ''}</span>`);
    if (o.made === false) out.push(`<span class="rp-v-no">${RPT.i('no')}Без заказа${o.why_not ? ' — ' + esc(o.why_not) : ' — <em>причину не назвал</em>'}</span>`);
    const pay = [p.paid != null && `оплатил ${RPT.money(p.paid, p.currency)}`, (p.promise_amount || p.promise_date) && `обещал ${p.promise_amount ? RPT.money(p.promise_amount, p.currency) : ''}${p.promise_date ? ' до ' + RPT.dl(p.promise_date) : ''}`].filter(Boolean).join(', ');
    if (pay) out.push(`<span class="rp-v-pay">${RPT.i('cash')}${esc(pay)}</span>`);
    if (d.interest && RPT.INT[d.interest]) out.push(RPT.chip(RPT.INT[d.interest]));
    return out.length ? `<div class="rp-verdict">${out.join('')}</div>` : '';
  },
  visit(v) {
    const d = v.data || {}, f = v.facts || {}, st = RPT.VS[v.status] || ['mut', v.status];
    const tag = x => `<span class="rp-tag">${x}</span>`;
    const facts = [!v.planned && tag('вне маршрута'), f.debt > 0.5 && tag(`долг ${RPT.usd(f.debt)}`), f.due > 0.5 && `<span class="rp-tag ${f.late ? 'crit' : ''}">${f.late ? 'просрочено' : 'к оплате'} ${RPT.usd(f.due)}</span>`, f.linko && tag('LINKO: ' + esc(f.linko))].filter(Boolean).join('');
    const field = (l, x) => (x ? `<div><dt>${l}</dt><dd>${x}</dd></div>` : '');
    const answered = v.status === 'done' || v.status === 'open';
    const body = answered ? `${RPT.verdict(d)}${RPT.quote(d.summary)}
      <dl class="rp-dl">${field('С кем говорил', esc(d.contact))}${field('О чём говорил', esc(d.talk))}${field('Что предложил', esc(d.offered))}${field('Что ответил клиент', esc(d.answer))}
        ${field('Конкурент', (d.competitors || []).map(c => esc([c.product, c.competitor && '«' + c.competitor + '»'].filter(Boolean).join(' у ')) + (c.price ? ' — ' + RPT.money(c.price, c.currency) : '')).join('; '))}
        ${field('Следующий шаг', d.next ? esc(d.next) + (d.next_date ? ` <small>${RPT.dl(d.next_date)}</small>` : '') : '')}${field('Проблемы и просьбы', esc((d.problems || []).concat(d.requests || []).join('; ')))}${field('Оплата, примечание', esc(d.payment?.note))}</dl>`
      : v.status === 'asked' ? `<p class="rp-dim">Вопросы отправлены в ${RPT.hm(v.asked_at)} — ждём голосовой ответ.</p>`
      : v.status === 'missed' ? '<p class="rp-dim">Агент так и не ответил про этот визит.</p>' : '';
    return `<li class="rp-ev ${st[0]}" id="rpv-${v.id}">
      <div class="rp-time"><b>${RPT.hm(v.started_at)}</b><small>${v.minutes} мин</small></div>
      <div class="rp-dot" aria-hidden="true"></div>
      <div class="rp-evb"><div class="rp-evh"><h5>${esc(RPT.vname(v))}</h5>${RPT.chip(st)}</div>
        ${facts ? `<div class="rp-tags">${facts}</div>` : ''}${RPT.flagsBox(v.flags)}${body}${RPT.words(v.transcript, 'v' + v.id)}</div></li>`;
  },
  agentDay(a, D) {
    const m = D.morning.find(r => r.user_id === a.id), vs = D.visits.filter(r => r.user_id === a.id);
    const vd = vs.filter(RPT.answered).length, vn = vs.filter(r => r.status !== 'skipped').length;
    return `<article class="rp-agent" id="rpa-${esc(a.id)}"><header><span class="rp-av" aria-hidden="true">${esc(a.name.slice(0, 1))}</span><div><h3>${esc(a.name)}</h3><small>${RPT.dl(D.day, true)}</small></div></header>
      ${RPT.morning(m)}
      <section class="rp-part"><h4>${RPT.i('store')}Визиты за день <span class="rp-hsub">${vn ? `ответил по ${vd} из ${vn}` : ''}</span></h4>
      ${vs.length ? `<ol class="rp-line">${vs.map(RPT.visit).join('')}</ol>` : '<p class="rp-dim">Визитов, после которых бот спрашивал, нет. Бот спрашивает после визита от 5 минут, с 7:00 до 20:30.</p>'}</section></article>`;
  },
  found(R, q) {
    const n = R.morning.length + R.visits.length;
    const line = (day, uid, kind, agent, client, text) => `<li><button type="button" class="rp-hit" data-rpgo="${esc(day)}|${esc(uid || '')}"><span class="rp-hd">${RPT.dl(day)}</span><span class="rp-hk">${kind}</span><b>${esc(agent)}</b><span>${esc(client)}</span><small>${esc(String(text || '').slice(0, 180))}</small></button></li>`;
    return `<section class="rp-found"><div class="rp-h"><h3>«${esc(q)}» за ${RPT.KEEP} дней</h3><small>найдено: ${n} · нажмите — откроется этот день</small></div>${n ? `<ul class="rp-hits">
      ${R.visits.map(v => line(v.day, v.user_id, 'визит', v.agent, v.crm_client || v.client, v.data?.summary || v.data?.talk || v.transcript)).join('')}
      ${R.morning.map(m => line(m.day, m.user_id, 'утро', m.agent, (m.data?.visits || []).map(x => x.client).slice(0, 3).join(', '), m.data?.summary || m.transcript)).join('')}
      </ul>` : '<p class="rp-dim">Ничего не нашлось. Попробуйте имя клиента или марку масла.</p>'}</section>`;
  },
  csv(D) {
    const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const head = ['Дата', 'Агент', 'Клиент', 'Начало', 'Конец', 'Минут', 'Статус', 'С кем', 'О чём говорил', 'Что предложил', 'Ответ клиента', 'Заказ', 'Почему нет заказа', 'Оплатил', 'Обещал', 'Срок', 'Конкурент', 'Интерес', 'Дальше', 'Замечания', 'Дословно'];
    const rows = D.visits.map(v => { const d = v.data || {}, o = d.order || {}, p = d.payment || {};
      return [v.day, v.agent, v.crm_client || v.client, RPT.hm(v.started_at), RPT.hm(v.ended_at), v.minutes, (RPT.VS[v.status] || ['', v.status])[1], d.contact, d.talk, d.offered, d.answer, o.made === true ? 'да' : o.made === false ? 'нет' : '', o.why_not, p.paid, p.promise_amount, p.promise_date,
        (d.competitors || []).map(c => [c.product, c.competitor, c.price].filter(Boolean).join(' ')).join('; '), (RPT.INT[d.interest] || [])[1], d.next, (v.flags || []).join('; '), v.transcript]; });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + [head, ...rows].map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `визиты-${D.day}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  },
  css() {
    if (document.getElementById('rpCss')) return;
    const s = document.createElement('style'); s.id = 'rpCss';
    // spacing scale 4/8/12/16/24; surfaces and status colours come from the CRM theme (light + dark)
    s.textContent = `
.rp{--rp-surf:var(--card,#fff);--rp-line:var(--line,rgba(127,127,127,.22));--rp-sub:var(--text-2,var(--muted));--rp-good:var(--st-good-text,#15803d);--rp-good-bg:var(--st-good-bg,rgba(34,197,94,.14));
  --rp-warn:var(--st-warn-text,#8a5a00);--rp-warn-bg:var(--st-warn-bg,rgba(234,179,8,.16));--rp-crit:var(--st-crit-text,#b42318);--rp-crit-bg:var(--st-crit-bg,rgba(239,68,68,.14));--rp-acc:var(--accent,var(--brand,#2f7cf6));
  display:flex;flex-direction:column;gap:24px;font-variant-numeric:tabular-nums}
.rp-i{width:16px;height:16px;flex:none;vertical-align:-3px}
.rp-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.rp-day{display:inline-flex;align-items:stretch;border:1px solid var(--rp-line);border-radius:12px;background:var(--rp-surf);overflow:hidden}
.rp-day button{all:unset;box-sizing:border-box;cursor:pointer;display:grid;place-items:center;width:40px;min-height:40px;color:var(--text)}
.rp-day button:hover:not(:disabled){background:var(--fill)}.rp-day button:disabled{opacity:.35;cursor:default}.rp-day button:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}
.rp-day input{border:0;border-inline:1px solid var(--rp-line);border-radius:0;background:transparent;color:var(--text);padding:0 10px;min-height:40px;font:inherit;font-weight:600}
.rp-q{flex:1 1 240px;min-width:0;position:relative}.rp-q .rp-i{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--rp-sub);pointer-events:none}
.rp-q input{width:100%;box-sizing:border-box;min-height:40px;padding:0 12px 0 36px;border:1px solid var(--rp-line);border-radius:12px;background:var(--rp-surf);color:var(--text);font:inherit}
.rp-q input:focus-visible,.rp-day input:focus-visible{outline:2px solid var(--rp-acc);outline-offset:1px}
.rp h3{margin:0;font-size:16px;font-weight:700;letter-spacing:-.01em}.rp-h{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px;margin:0 0 8px}.rp-h small{color:var(--rp-sub);font-size:13px}
.rp-dim{color:var(--rp-sub);margin:0;font-size:14px}.rp-bad{color:var(--rp-crit);font-weight:700}
.rp-link{all:unset;cursor:pointer;color:var(--rp-acc);font-weight:600}.rp-link:focus-visible{outline:2px solid var(--rp-acc);border-radius:4px}
.rp-stats{display:flex;flex-wrap:wrap;margin:0;border:1px solid var(--rp-line);border-radius:14px;background:var(--rp-surf);overflow:hidden}
.rp-stat{flex:1 1 150px;padding:12px 16px;border-inline-start:1px solid var(--rp-line);margin-inline-start:-1px}
.rp-stat dt{font-size:12px;color:var(--rp-sub)}.rp-stat dd{margin:2px 0 0}.rp-stat b{font-size:22px;line-height:1.2}.rp-stat dd span{color:var(--rp-sub);font-size:14px}.rp-stat.warn b{color:var(--rp-warn)}
.rp-attn{border:1px solid var(--rp-line);border-radius:14px;background:var(--rp-surf);padding:16px}
.rp-attn h3{display:flex;align-items:center;gap:8px;margin:0 0 8px}.rp-attn h3 span{font-size:12px;font-weight:700;padding:1px 8px;border-radius:999px;background:var(--fill);color:var(--rp-sub)}
.rp-attn ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.rp-al{all:unset;box-sizing:border-box;cursor:pointer;width:100%;display:grid;grid-template-columns:20px minmax(88px,auto) 1fr;gap:10px;align-items:start;padding:8px 10px;border-radius:10px;font-size:14px;line-height:1.4}
.rp-al:hover{background:var(--fill)}.rp-al:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}.rp-al .rp-i{margin-top:2px}
.rp-al.crit .rp-i{color:var(--rp-crit)}.rp-al.warn .rp-i{color:var(--rp-warn)}.rp-al.wait .rp-i,.rp-al.wait span{color:var(--rp-sub)}
.rp-more{margin:6px 10px 0;font-size:13px;color:var(--rp-sub)}
.rp-attn.calm{padding:12px 16px}.rp-attn.calm p{margin:0;display:flex;gap:8px;align-items:center;color:var(--rp-good);font-weight:600;font-size:14px}
.rp-roster ul{list-style:none;margin:0;padding:0;border:1px solid var(--rp-line);border-radius:14px;background:var(--rp-surf);overflow:hidden}
.rp-roster li+li{border-top:1px solid var(--rp-line)}
.rp-row{all:unset;box-sizing:border-box;cursor:pointer;width:100%;display:grid;grid-template-columns:minmax(180px,1.4fr) minmax(130px,.8fr) minmax(190px,1.2fr) minmax(90px,.5fr);gap:12px;align-items:center;padding:10px 16px;font-size:14px}
.rp-row:hover{background:var(--fill)}.rp-row:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}
.rp-row.on{background:color-mix(in srgb,var(--rp-acc) 12%,transparent)}
.rp-who{display:flex;align-items:center;gap:10px;min-width:0}.rp-who b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rp-av{display:grid;place-items:center;flex:none;width:32px;height:32px;border-radius:50%;background:color-mix(in srgb,var(--rp-acc) 16%,transparent);color:var(--rp-acc);font-weight:700;font-size:14px}
.rp-row.on .rp-av{background:var(--rp-acc);color:#fff}
.rp-col{display:flex;flex-direction:column;align-items:flex-start;gap:3px}.rp-col>small{font-size:11px;color:var(--rp-sub)}
.rp-vv{display:flex;align-items:center;gap:8px}.rp-n{white-space:nowrap}
.rp-seg{display:flex;gap:3px}.rp-seg i{width:14px;height:8px;border-radius:3px;background:var(--fill)}
.rp-seg i.good{background:var(--rp-good)}.rp-seg i.warn{background:var(--rp-warn)}.rp-seg i.crit{background:var(--rp-crit)}.rp-seg i.mut{background:var(--rp-line)}
.rp-chip{display:inline-flex;align-items:center;gap:4px;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap;background:var(--fill);color:var(--rp-sub)}
.rp-chip .rp-i{width:13px;height:13px}.rp-chip.good{color:var(--rp-good);background:var(--rp-good-bg)}.rp-chip.warn{color:var(--rp-warn);background:var(--rp-warn-bg)}.rp-chip.crit{color:var(--rp-crit);background:var(--rp-crit-bg)}
.rp-agent{border:1px solid var(--rp-line);border-radius:16px;background:var(--rp-surf);padding:20px;display:flex;flex-direction:column;gap:24px;scroll-margin-top:80px}
.rp-agent>header{display:flex;align-items:center;gap:12px}.rp-agent>header .rp-av{width:40px;height:40px;font-size:16px}.rp-agent>header h3{font-size:18px}.rp-agent>header small{color:var(--rp-sub);font-size:13px}
.rp-part{display:flex;flex-direction:column;gap:12px;scroll-margin-top:80px}
.rp-part+.rp-part{padding-top:24px;border-top:1px solid var(--rp-line)}
.rp-part h4{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin:0;font-size:15px;font-weight:700}.rp-part h4>.rp-i{color:var(--rp-sub)}
.rp-hsub{font-weight:400;font-size:13px;color:var(--rp-sub)}
.rp-sum{margin:0;font-size:15px;line-height:1.5;max-width:75ch;padding:10px 14px;border-radius:12px;background:var(--fill)}
.rp-facts{display:flex;gap:8px;margin:0;font-size:13px;color:var(--rp-sub)}.rp-facts b{color:var(--text)}.rp-facts .rp-i{margin-top:1px}
.rp-flags{display:flex;gap:10px;padding:10px 14px;border-radius:12px;background:var(--rp-crit-bg);color:var(--rp-crit);font-size:14px}.rp-flags .rp-i{margin-top:2px}
.rp-flags ul{margin:4px 0 0;padding-left:18px}.rp-flags li{color:var(--text)}
.rp-tw{overflow-x:auto;border:1px solid var(--rp-line);border-radius:12px}
.rp-tab{width:100%;border-collapse:collapse;font-size:14px;line-height:1.45}.rp-tab caption{text-align:left;padding:10px 14px 0;font-size:12px;color:var(--rp-sub)}
.rp-tab th,.rp-tab td{padding:10px 14px;text-align:left;vertical-align:top}.rp-tab thead th{font-size:12px;font-weight:600;color:var(--rp-sub);border-bottom:1px solid var(--rp-line)}
.rp-tab tbody tr+tr>*{border-top:1px solid var(--rp-line)}.rp-tab tbody th{min-width:150px;font-weight:400;color:var(--text)}.rp-tab tbody th small{display:block;font-size:12px;color:var(--rp-sub);margin-top:2px}
.rp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px 24px}
.rp-blk h5{display:flex;align-items:center;gap:6px;margin:0 0 6px;font-size:13px;font-weight:700}.rp-blk h5 .rp-i{color:var(--rp-sub)}
.rp-blk ul{margin:0;padding-left:22px;font-size:14px;line-height:1.5}.rp-blk small,.rp-dl small{color:var(--rp-sub)}
.rp-words{font-size:13px}.rp-words summary{display:inline-flex;align-items:center;gap:6px;cursor:pointer;color:var(--rp-sub);padding:4px 0;list-style:none}.rp-words summary::-webkit-details-marker{display:none}
.rp-words summary:hover{color:var(--text)}.rp-words summary:focus-visible{outline:2px solid var(--rp-acc);border-radius:4px}
.rp-words pre{white-space:pre-wrap;font:inherit;font-size:14px;line-height:1.5;margin:6px 0 0;padding:12px 14px;border-radius:12px;background:var(--fill);max-width:80ch}
.rp-line{list-style:none;margin:0;padding:0}
.rp-ev{display:grid;grid-template-columns:56px 20px 1fr;gap:0 12px}
.rp-time{text-align:right;padding-top:1px}.rp-time b{display:block;font-size:14px}.rp-time small{font-size:12px;color:var(--rp-sub)}
.rp-dot{position:relative}.rp-dot::before{content:"";position:absolute;left:50%;top:0;bottom:0;width:2px;transform:translateX(-50%);background:var(--rp-line)}
.rp-ev:first-child .rp-dot::before{top:8px}.rp-ev:last-child .rp-dot::before{bottom:auto;height:8px}.rp-ev:only-child .rp-dot::before{display:none}
.rp-dot::after{content:"";position:absolute;left:50%;top:4px;width:12px;height:12px;border-radius:50%;transform:translateX(-50%);background:var(--rp-surf);border:2px solid var(--rp-sub)}
.rp-ev.good .rp-dot::after{background:var(--rp-good);border-color:var(--rp-good)}.rp-ev.warn .rp-dot::after{border-color:var(--rp-warn)}.rp-ev.crit .rp-dot::after{background:var(--rp-crit);border-color:var(--rp-crit)}
.rp-evb{display:flex;flex-direction:column;gap:8px;padding-bottom:24px;min-width:0}.rp-ev:last-child .rp-evb{padding-bottom:0}
.rp-evh{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}.rp-evh h5{margin:0;font-size:15px;font-weight:700}
.rp-tags{display:flex;flex-wrap:wrap;gap:6px}.rp-tag{font-size:12px;padding:2px 8px;border-radius:6px;background:var(--fill);color:var(--rp-sub)}.rp-tag.crit{color:var(--rp-crit);background:var(--rp-crit-bg)}
.rp-verdict{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;font-size:14px;font-weight:600}.rp-verdict>span{display:inline-flex;align-items:center;gap:6px}
.rp-v-ok{color:var(--rp-good)}.rp-v-no{color:var(--rp-warn)}.rp-v-no em{font-style:normal;color:var(--rp-crit)}.rp-v-pay{color:var(--text)}.rp-v-pay .rp-i{color:var(--rp-sub)}
.rp-dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px 24px;margin:0}.rp-dl dt{font-size:12px;color:var(--rp-sub);margin-bottom:2px}.rp-dl dd{margin:0;font-size:14px;line-height:1.5}
.rp-hits{list-style:none;margin:0;padding:0;border:1px solid var(--rp-line);border-radius:14px;background:var(--rp-surf);overflow:hidden}.rp-hits li+li{border-top:1px solid var(--rp-line)}
.rp-hit{all:unset;box-sizing:border-box;cursor:pointer;width:100%;display:grid;grid-template-columns:64px 52px minmax(140px,auto) 1fr;gap:4px 12px;padding:10px 16px;font-size:14px}
.rp-hit:hover{background:var(--fill)}.rp-hit:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}.rp-hd,.rp-hk{color:var(--rp-sub)}.rp-hit small{grid-column:3/-1;color:var(--rp-sub);font-size:13px}
@media (max-width:720px){
  .rp{gap:20px}.rp-stat{flex-basis:40%}.rp-stats{border-radius:12px}
  .rp-row{grid-template-columns:1fr auto;gap:8px 12px;padding:12px 14px}.rp-who{grid-column:1/-1}.rp-col{flex-direction:row;align-items:center;gap:8px}.rp-fcol{justify-self:end}.rp-vcol{grid-column:1/-1;order:3}
  .rp-agent{padding:16px 14px;border-radius:14px}
  .rp-ev{grid-template-columns:44px 16px 1fr;gap:0 8px}
  .rp-tw{border:0;overflow:visible}.rp-tab caption{padding:0 0 6px}.rp-tab thead{display:none}.rp-tab,.rp-tab tbody,.rp-tab tr,.rp-tab th,.rp-tab td{display:block}
  .rp-tab tr{border:1px solid var(--rp-line);border-radius:12px;padding:10px 12px;margin-bottom:8px}.rp-tab tbody tr+tr>*{border-top:0}.rp-tab th,.rp-tab td{padding:4px 0}
  .rp-tab td::before{content:attr(data-l);display:block;font-size:12px;color:var(--rp-sub)}
  .rp-attn{padding:12px}.rp-al{grid-template-columns:20px 1fr;gap:0 10px;padding:8px 6px}.rp-al span{grid-column:2}
  .rp-hit{grid-template-columns:auto auto 1fr}.rp-hit b{grid-column:3}.rp-hit>span:nth-of-type(3){grid-column:1/-1}.rp-hit small{grid-column:1/-1}
}
@media (prefers-reduced-motion:no-preference){.rp-row,.rp-al,.rp-hit,.rp-day button{transition:background-color .15s ease-out}}`;
    document.head.appendChild(s);
  },
};

EXT_PAGES.reports = async el => {
  RPT.css();
  const S = RPT.st, t = RPT.today(), min = RPT.add(t, -RPT.KEEP);
  if (!S.day || S.day < min || S.day > t) S.day = t;
  S.agent = S.agent || RPT.ls('agent') || '';
  el.innerHTML = `<div class="page-head"><div><h2>Отчёты агентов</h2><div class="sub" id="rpSub">Загружаю…</div></div>
    <div class="actions"><button class="btn gray" type="button" id="rpCsv">${RPT.i('down')} Визиты дня в Excel (CSV)</button></div></div>
    <div class="rp">
      <div class="rp-bar"><div class="rp-day" role="group" aria-label="День"><button type="button" id="rpPrev" aria-label="Предыдущий день">${RPT.i('left')}</button>
        <input type="date" id="rpDay" aria-label="День" min="${min}" max="${t}" value="${S.day}">
        <button type="button" id="rpNext" aria-label="Следующий день">${RPT.i('right')}</button></div>
        <label class="rp-q">${RPT.i('search')}<input type="search" id="rpQ" placeholder="Клиент, марка масла, слово — поиск за месяц" aria-label="Поиск по отчётам за месяц" value="${esc(S.q)}"></label></div>
      <div id="rpBody" class="rp" aria-live="polite"></div>
    </div>`;
  let D = null, busy = false;
  const body = $('#rpBody', el);
  const draw = async soft => {
    if (!el.isConnected || busy) return; busy = true;
    try {
      if (S.q.trim().length >= 2) {
        const R = await RPT.search(S.q.trim()); busy = false;
        $('#rpSub', el).textContent = `Поиск по отчётам за ${RPT.KEEP} дней`;
        body.innerHTML = RPT.found(R, S.q.trim()); return;
      }
      D = { day: S.day, ...(await RPT.load(S.day)) };
    } catch (e) { busy = false; body.innerHTML = UI.empty('Не удалось загрузить отчёты', esc(e.message || e)); return; }
    busy = false;
    if (!el.isConnected) return;
    const agents = RPT.agents(D);
    if (S.agent && !agents.some(a => a.id === S.agent)) S.agent = '';
    $('#rpSub', el).textContent = `${RPT.dl(S.day, true)} · агентов: ${agents.length}${S.day === t ? ' · обновляется каждую минуту' : ''} · хранится ${RPT.KEEP} дней`;
    $('#rpPrev', el).disabled = S.day <= min; $('#rpNext', el).disabled = S.day >= t;
    const keep = soft ? window.scrollY : null;
    const shown = S.agent ? agents.filter(a => a.id === S.agent) : agents;
    body.innerHTML = !agents.length ? UI.empty('Отчётов за этот день нет', S.day === t ? 'Утренние вопросы приходят агентам в 8:30, вопросы после визита — сразу, как агент вышел от клиента (визит от 5 минут).' : 'Выберите другой день.')
      : `${RPT.attnBox(RPT.attention(D, agents))}${RPT.summary(D)}${RPT.roster(agents, D)}${shown.map(a => RPT.agentDay(a, D)).join('')}`;
    if (keep != null) window.scrollTo(0, keep);
  };
  const go = id => { const n = id && document.getElementById(id); if (n) n.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); };
  const setDay = d => { S.day = d < min ? min : d > t ? t : d; $('#rpDay', el).value = S.day; S.q = ''; $('#rpQ', el).value = ''; return draw(); };
  $('#rpPrev', el).onclick = () => setDay(RPT.add(S.day, -1));
  $('#rpNext', el).onclick = () => setDay(RPT.add(S.day, 1));
  $('#rpDay', el).onchange = e => e.target.value && setDay(e.target.value);
  let qt = null;
  $('#rpQ', el).oninput = e => { S.q = e.target.value; clearTimeout(qt); qt = setTimeout(draw, 400); };
  $('#rpCsv', el).onclick = () => (D && D.visits.length ? RPT.csv(D) : toast('В этот день отчётов после визитов нет'));
  el.addEventListener('click', e => {
    const c = e.target.closest('[data-rpa]');
    if (c) { const id = c.dataset.rpa; S.agent = id && S.agent !== id ? id : ''; RPT.ls('agent', S.agent); draw().then(() => go(S.agent && 'rpa-' + S.agent)); return; }
    const j = e.target.closest('[data-rpjump]');
    if (j) { const [uid, to] = j.dataset.rpjump.split('|'); if (S.agent && S.agent !== uid) { S.agent = uid; RPT.ls('agent', uid); draw().then(() => go(to)); } else go(to); return; }
    const g = e.target.closest('[data-rpgo]');
    if (g) { const [day, uid] = g.dataset.rpgo.split('|'); S.agent = uid || ''; RPT.ls('agent', S.agent); setDay(day).then(() => go(S.agent && 'rpa-' + S.agent)); }
  });
  el.addEventListener('toggle', e => { const w = e.target.closest?.('[data-rpw]'); if (w) S.open[w.dataset.rpw] = w.open; }, true);
  await draw();
  // today: new answers come in all day — redraw quietly every minute (not while searching or typing)
  clearInterval(RPT.timer);
  RPT.timer = setInterval(() => { if (!el.isConnected) { clearInterval(RPT.timer); return; } if (S.day === RPT.today() && !S.q && !document.hidden && !el.contains(document.activeElement)) draw(true); }, 60000);
};
window.RPT = RPT;

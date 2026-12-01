// «Отчёты агентов» (#/reports, Пульс → Отчёты агентов): what the agents told the JUMAVOY team bot by voice, as a database the
// supervisor reads here instead of Telegram (01.12.2026).
//   team_reports       — the morning report (8:30–9:00): every client visited yesterday by LINKO, what was said and offered, payment
//                        promises, competitors, plan of the day, problems; red flags counted by the bot against the CRM;
//   team_visit_reports — the report right after each visit (GPS saw the agent leave the client): who he talked to, what he offered,
//                        what the client answered, why there was no order, payment, competitor, next step.
// Both are written by the team-bot function and kept 31 days. Read only, filtered by the database itself (RLS): a supervisor sees
// only his agents, admin / РОП everybody. Layout: day + agent → KPI → agent cards → each agent's morning report and visit timeline;
// search over the whole month (a client, a brand, a word); CSV of the day's visits.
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
  MS: { asked: ['wait', 'ждём ответ'], open: ['wait', 'отвечает'], done: ['ok', 'сдал'], missed: ['bad', 'не отчитался'], off: ['mut', 'выходной'] },
  VS: { asked: ['wait', 'ждём ответ'], open: ['wait', 'отвечает'], done: ['ok', 'отчитался'], absent: ['mut', 'клиента не было'], skipped: ['mut', 'не клиент'], missed: ['bad', 'не ответил'] },
  INT: { hot: '🔥 готов покупать', warm: '🙂 думает', cold: '❄️ не интересно' },
  chip: ([tone, t]) => `<span class="rp-chip ${tone}">${esc(t)}</span>`,

  async load(day) {
    const sb = RPT.sb(); if (!sb) throw new Error('Войдите в CRM, чтобы видеть отчёты агентов');
    const [m, v] = await Promise.all([
      sb.from('team_reports').select('id,agent,user_id,day,about,status,transcript,data,facts,flags,checks,asked_at,done_at').eq('day', day).order('agent'),
      sb.from('team_visit_reports').select('id,agent,user_id,day,client,crm_client,planned,started_at,ended_at,minutes,facts,status,transcript,data,flags,done_at').eq('day', day).order('started_at'),
    ]);
    const err = m.error || v.error;
    if (err) throw new Error(/team_|relation|permission/i.test(err.message || '') ? 'Отчёты ещё не подключены к этой базе (миграция 20261201000002_team_visit_reports.sql)' : err.message || String(err));
    return { morning: m.data || [], visits: v.data || [] };
  },
  async search(q) {
    const sb = RPT.sb(); if (!sb) return { morning: [], visits: [] };
    const from = RPT.add(RPT.today(), -RPT.KEEP);
    const [m, v] = await Promise.all([
      sb.from('team_reports').select('id,agent,day,about,status,transcript,data').gte('day', from).order('day', { ascending: false }).limit(400),
      sb.from('team_visit_reports').select('id,agent,day,client,crm_client,started_at,minutes,status,transcript,data').gte('day', from).order('started_at', { ascending: false }).limit(2000),
    ]);
    const n = s => String(s || '').toLowerCase().replace(/[ʻʼ'’`‘]/g, ''), words = n(q).split(/\s+/).filter(Boolean);
    const hit = r => { const t = n(JSON.stringify(r.data || {}) + ' ' + (r.transcript || '') + ' ' + (r.client || '') + ' ' + (r.crm_client || '') + ' ' + r.agent); return words.every(w => t.includes(w)); };
    return { morning: (m.data || []).filter(hit), visits: (v.data || []).filter(hit) };
  },

  // ---------- pieces ----------
  agents(D) {
    const map = new Map();
    for (const r of D.morning) map.set(r.user_id, { id: r.user_id, name: r.agent });
    for (const r of D.visits) if (!map.has(r.user_id)) map.set(r.user_id, { id: r.user_id, name: r.agent });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  },
  kpi(D) {
    const work = D.morning.filter(r => r.status !== 'off'), done = work.filter(r => r.status === 'done');
    const vAll = D.visits.filter(r => r.status !== 'skipped'), vDone = vAll.filter(r => r.status === 'done');
    const flags = [...D.morning, ...D.visits].reduce((s, r) => s + (Array.isArray(r.flags) ? r.flags.length : 0), 0);
    const comp = [...D.morning.flatMap(r => r.data?.competitors || []), ...D.visits.flatMap(r => r.data?.competitors || [])].length;
    const noOrder = vDone.filter(r => r.data?.order?.made === false).length;
    const t = (l, v, sub, tone = '') => `<div class="rp-kpi ${tone}"><span>${l}</span><b>${v}</b><small>${sub}</small></div>`;
    return `<div class="rp-kpis">
      ${t('Утренние отчёты', `${done.length}<i>/${work.length}</i>`, work.length ? 'сдали' : 'вопросов не было', work.length && done.length < work.length ? 'warn' : '')}
      ${t('Отчёты после визитов', `${vDone.length}<i>/${vAll.length}</i>`, vAll.length ? `без ответа: ${vAll.filter(r => ['asked', 'missed'].includes(r.status)).length}` : 'визитов не было', vAll.length && vDone.length < vAll.length / 2 ? 'warn' : '')}
      ${t('Без заказа', noOrder, 'визитов, где не взяли')}
      ${t('Замечания', flags, 'красные флажки', flags ? 'bad' : 'ok')}
      ${t('Конкуренты', comp, 'упоминаний марок и цен')}
    </div>`;
  },
  card(a, D) {
    const m = D.morning.find(r => r.user_id === a.id), vs = D.visits.filter(r => r.user_id === a.id);
    const vd = vs.filter(r => r.status === 'done').length, va = vs.filter(r => r.status !== 'skipped').length;
    const fl = (m?.flags?.length || 0) + vs.reduce((s, r) => s + (r.flags?.length || 0), 0);
    return `<button type="button" class="rp-card${RPT.st.agent === a.id ? ' on' : ''}" data-rpa="${esc(a.id)}" aria-pressed="${RPT.st.agent === a.id}">
      <b>${esc(a.name)}</b>
      <span>☀️ утро: ${m ? RPT.chip(RPT.MS[m.status] || ['', m.status]) : '<span class="rp-chip mut">не спрашивали</span>'}</span>
      <span>🏪 визиты: <b>${vd}</b> из ${va} с отчётом</span>
      ${fl ? `<span class="rp-red">🔴 замечаний: ${fl}</span>` : '<span class="rp-okt">без замечаний</span>'}
    </button>`;
  },
  rows: (label, list) => (list.length ? `<div class="rp-blk"><h5>${label}</h5><ul>${list.join('')}</ul></div>` : ''),
  flagsBox: fl => (Array.isArray(fl) && fl.length ? `<div class="rp-flags" role="note"><b>Обратить внимание</b><ul>${fl.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''),
  words: (t, id) => (t ? `<details class="rp-words" ${RPT.st.open[id] ? 'open' : ''} data-rpw="${id}"><summary>🎤 Что сказал агент (дословно)</summary><pre>${esc(t)}</pre></details>` : ''),

  morning(m) {
    if (!m) return '';
    const d = m.data || {}, f = m.facts || {}, st = RPT.MS[m.status] || ['', m.status];
    const head = `<h4>☀️ Утренний отчёт <small>о дне ${RPT.dl(m.about, true)}</small> ${RPT.chip(st)}${m.done_at ? ` <small>· ${RPT.hm(m.done_at)}</small>` : ''}</h4>`;
    if (m.status === 'off') return `<section class="rp-sec">${head}<p class="mut">Агент нажал «Сегодня не работаю».</p></section>`;
    if (!d.visits && m.status !== 'done') return `<section class="rp-sec">${head}<p class="mut">${m.status === 'missed' ? 'Агент не ответил на утренние вопросы.' : 'Вопросы отправлены, агент ещё не ответил.'}</p>${RPT.words(m.transcript, 'm' + m.id)}</section>`;
    const lk = new Map((f.visited || []).map(v => [v.client, v]));
    const crm = `<p class="rp-crm">📊 CRM за ${RPT.dl(m.about)}: заказы ${(f.orders || []).length} (${RPT.usd(f.orders_sum)}), оплаты ${(f.pays || []).length} (${RPT.usd(f.pays_sum)})${Array.isArray(f.visited) ? `, визитов по LINKO ${f.visited.length}` : ''}</p>`;
    const visits = (d.visits || []).length ? `<div class="tscroll"><table class="rp-tab"><thead><tr><th scope="col">Клиент</th><th scope="col">LINKO</th><th scope="col">О чём говорил</th><th scope="col">Что предложил</th><th scope="col">Что ответил клиент</th><th scope="col">Дальше</th></tr></thead><tbody>
      ${d.visits.map(v => `<tr><th scope="row">${esc(v.client)}${lk.has(v.client) ? '' : Array.isArray(f.visited) ? ' <small class="rp-red">нет в LINKO</small>' : ''}</th><td>${esc((lk.get(v.client)?.acts || []).join(', ') || '—')}</td><td>${esc(v.talk || '—')}</td><td>${esc(v.offered || '—')}</td><td>${esc(v.answer || '—')}${v.ordered ? ` · заказ ${esc(v.ordered)}` : ''}${v.paid ? ` · оплата ${RPT.money(v.paid, v.currency)}` : ''}</td><td>${esc(v.next || '—')}${v.next_date ? ` <small>${RPT.dl(v.next_date)}</small>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '';
    const pl = d.plan || {}, plan = [pl.clients != null && `${pl.clients} клиентов`, pl.collect != null && `сбор ${RPT.money(pl.collect, pl.collect_currency)}`, pl.orders != null && `заказов ${pl.orders}`].filter(Boolean).join(', ');
    return `<section class="rp-sec">${head}${RPT.flagsBox(m.flags)}${crm}${visits}
      <div class="rp-grid">
      ${RPT.rows('💵 Обещания оплат', (d.promises || []).map(p => `<li><b>${esc(p.client)}</b> — ${p.amount ? RPT.money(p.amount, p.currency) : 'сумма не названа'}${p.date ? ` до ${RPT.dl(p.date)}` : ''}${p.note ? ` <small>(${esc(p.note)})</small>` : ''}</li>`))}
      ${RPT.rows('🥊 Конкуренты', (d.competitors || []).map(c => `<li><b>${esc(c.client || '—')}</b>: ${esc([c.product, c.competitor && '«' + c.competitor + '»'].filter(Boolean).join(' у '))}${c.price ? ` — ${RPT.money(c.price, c.currency)}${c.unit ? '/' + esc(c.unit) : ''}` : ''}</li>`))}
      ${RPT.rows('⚠️ Проблемы', (d.problems || []).map(x => `<li>${esc(x)}</li>`))}
      ${RPT.rows('🙋 Просит', (d.requests || []).map(x => `<li>${esc(x)}</li>`))}
      ${RPT.rows('📋 План на день', [plan || pl.note ? `<li>${esc(plan || '—')}${pl.note ? ` <small>(${esc(pl.note)})</small>` : ''}</li>` : '', (f.route_today || []).length ? `<li><small>маршрут: ${esc(f.route_today.join(', '))}</small></li>` : ''].filter(Boolean))}
      ${RPT.rows('📌 Обещал сегодня клиентам', (f.steps || []).map(s => `<li><b>${esc(s.client)}</b> — ${esc(s.what)}</li>`))}
      </div>
      ${d.summary ? `<p class="rp-sum">💬 ${esc(d.summary)}</p>` : ''}${RPT.words(m.transcript, 'm' + m.id)}</section>`;
  },
  visit(v) {
    const d = v.data || {}, f = v.facts || {}, st = RPT.VS[v.status] || ['', v.status], o = d.order || {}, p = d.payment || {};
    const field = (l, x) => (x ? `<div><dt>${l}</dt><dd>${x}</dd></div>` : '');
    const order = o.made === true ? `✅ ${esc(o.what || 'заказ')}${o.sum ? ' · ' + RPT.money(o.sum, o.currency) : ''}` : o.made === false ? `❌ нет${o.why_not ? ' — ' + esc(o.why_not) : ' — <span class="rp-red">причину не назвал</span>'}` : '';
    const pay = [p.paid != null && `оплатил ${RPT.money(p.paid, p.currency)}`, (p.promise_amount || p.promise_date) && `обещал ${p.promise_amount ? RPT.money(p.promise_amount, p.currency) : ''}${p.promise_date ? ' до ' + RPT.dl(p.promise_date) : ''}`, p.note && esc(p.note)].filter(Boolean).join(' · ');
    const crm = [f.debt > 0.5 && `долг ${RPT.usd(f.debt)}`, f.due > 0.5 && `${f.late ? 'просрочено' : 'к оплате'} ${RPT.usd(f.due)}`, f.linko && `LINKO: ${esc(f.linko)}`].filter(Boolean).join(' · ');
    return `<li class="rp-v ${st[0]}">
      <div class="rp-vh"><span class="rp-vt">${RPT.hm(v.started_at)}–${RPT.hm(v.ended_at)}<small>${v.minutes} мин</small></span>
        <b>${esc(v.crm_client || v.client)}</b>${v.planned ? '' : ' <small class="mut">вне маршрута</small>'} ${RPT.chip(st)}${d.interest ? ` <span class="rp-int">${RPT.INT[d.interest] || ''}</span>` : ''}</div>
      ${crm ? `<p class="rp-crm">${crm}</p>` : ''}${RPT.flagsBox(v.flags)}
      ${v.status === 'done' || v.status === 'open' ? `<dl class="rp-dl">${field('С кем', esc(d.contact))}${field('О чём говорил', esc(d.talk))}${field('Что предложил', esc(d.offered))}${field('Что ответил клиент', esc(d.answer))}${field('Заказ', order)}${field('Оплата', pay)}
        ${field('Конкурент', (d.competitors || []).map(c => esc([c.product, c.competitor && '«' + c.competitor + '»'].filter(Boolean).join(' у ')) + (c.price ? ' — ' + RPT.money(c.price, c.currency) : '')).join('; '))}
        ${field('Дальше', d.next ? esc(d.next) + (d.next_date ? ` <small>${RPT.dl(d.next_date)}</small>` : '') : '')}${field('Проблемы и просьбы', esc((d.problems || []).concat(d.requests || []).join('; ')))}</dl>
        ${d.summary ? `<p class="rp-sum">💬 ${esc(d.summary)}</p>` : ''}` : ''}
      ${RPT.words(v.transcript, 'v' + v.id)}</li>`;
  },
  agentDay(a, D) {
    const m = D.morning.find(r => r.user_id === a.id), vs = D.visits.filter(r => r.user_id === a.id);
    return `<article class="rp-agent" id="rpa-${esc(a.id)}"><h3>${esc(a.name)} <small>${RPT.dl(D.day, true)}</small></h3>
      ${RPT.morning(m) || '<p class="mut">Утреннего отчёта в этот день нет.</p>'}
      <section class="rp-sec"><h4>🏪 Отчёты после визитов <small>${vs.length ? `${vs.filter(r => r.status === 'done').length} из ${vs.length}` : ''}</small></h4>
      ${vs.length ? `<ol class="rp-vis">${vs.map(RPT.visit).join('')}</ol>` : '<p class="mut">Визитов, после которых бот спрашивал, нет (бот спрашивает после визита от 5 минут, с 7:00 до 20:30).</p>'}</section></article>`;
  },
  found(R, q) {
    const n = R.morning.length + R.visits.length;
    const line = (day, agent, kind, client, text, key) => `<li><button type="button" class="rp-hit" data-rpgo="${esc(day)}|${esc(key)}"><span>${RPT.dl(day)}</span><b>${esc(agent)}</b><i>${kind}</i><span>${esc(client)}</span><small>${esc(String(text || '').slice(0, 160))}</small></button></li>`;
    return `<section class="rp-sec"><h4>🔎 «${esc(q)}» за ${RPT.KEEP} дней <small>найдено: ${n} · нажмите — откроется этот день</small></h4>${n ? `<ul class="rp-hits">
      ${R.visits.map(v => line(v.day, v.agent, 'визит', v.crm_client || v.client, v.data?.summary || v.data?.talk || v.transcript, v.agent)).join('')}
      ${R.morning.map(m => line(m.day, m.agent, 'утро', (m.data?.visits || []).map(x => x.client).slice(0, 3).join(', '), m.data?.summary || m.transcript, m.agent)).join('')}
      </ul>` : '<p class="mut">Ничего не нашлось.</p>'}</section>`;
  },
  csv(D) {
    const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const head = ['Дата', 'Агент', 'Клиент', 'Начало', 'Конец', 'Минут', 'Статус', 'С кем', 'О чём говорил', 'Что предложил', 'Ответ клиента', 'Заказ', 'Почему нет заказа', 'Оплатил', 'Обещал', 'Срок', 'Конкурент', 'Интерес', 'Дальше', 'Замечания', 'Дословно'];
    const rows = D.visits.map(v => { const d = v.data || {}, o = d.order || {}, p = d.payment || {};
      return [v.day, v.agent, v.crm_client || v.client, RPT.hm(v.started_at), RPT.hm(v.ended_at), v.minutes, (RPT.VS[v.status] || ['', v.status])[1], d.contact, d.talk, d.offered, d.answer, o.made === true ? 'да' : o.made === false ? 'нет' : '', o.why_not, p.paid, p.promise_amount, p.promise_date,
        (d.competitors || []).map(c => [c.product, c.competitor, c.price].filter(Boolean).join(' ')).join('; '), d.interest, d.next, (v.flags || []).join('; '), v.transcript]; });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + [head, ...rows].map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `визиты-${D.day}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  },
  css() {
    if (document.getElementById('rpCss')) return;
    const s = document.createElement('style'); s.id = 'rpCss';
    s.textContent = `.rp-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px}.rp-bar input[type=search]{flex:1 1 220px;min-width:0}
.rp-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:0 0 14px}
.rp-kpi{display:flex;flex-direction:column;gap:2px;padding:12px 14px;border-radius:12px;background:var(--fill)}.rp-kpi span,.rp-kpi small{font-size:12px;color:var(--text-2,var(--muted))}
.rp-kpi b{font-size:24px;font-variant-numeric:tabular-nums;line-height:1.2}.rp-kpi b i{font-style:normal;font-size:15px;opacity:.6}.rp-kpi.warn b{color:var(--st-warn-text)}.rp-kpi.bad b{color:var(--st-crit-text)}
.rp-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;margin:0 0 18px}
.rp-card{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:5px;padding:12px 14px;border-radius:12px;background:var(--fill);border:2px solid transparent;font-size:13px}
.rp-card b{font-size:15px}.rp-card.on{border-color:var(--accent,#3b82f6)}.rp-card:focus-visible{outline:2px solid var(--accent,#3b82f6);outline-offset:2px}
.rp-chip{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;background:var(--fill)}.rp-chip.ok{color:var(--st-ok-text,#15803d);background:var(--st-ok-bg,rgba(34,197,94,.14))}
.rp-chip.wait{color:var(--st-warn-text);background:var(--st-warn-bg,rgba(234,179,8,.16))}.rp-chip.bad{color:var(--st-crit-text);background:var(--st-crit-bg,rgba(239,68,68,.14))}.rp-chip.mut{color:var(--text-2,var(--muted))}
.rp-red{color:var(--st-crit-text)}.rp-okt{color:var(--text-2,var(--muted))}
.rp-agent{margin:0 0 22px;padding:14px 16px;border-radius:14px;border:1px solid var(--line,rgba(127,127,127,.25))}.rp-agent>h3{margin:0 0 10px}.rp-agent h3 small,.rp-sec h4 small{font-weight:400;color:var(--text-2,var(--muted));font-size:13px}
.rp-sec{margin:12px 0 0}.rp-sec h4{margin:0 0 8px;font-size:15px}
.rp-flags{margin:6px 0 10px;padding:10px 12px;border-radius:10px;background:var(--st-crit-bg,rgba(239,68,68,.1));color:var(--st-crit-text)}.rp-flags ul{margin:4px 0 0;padding-left:18px}
.rp-crm{margin:4px 0 8px;font-size:13px;color:var(--text-2,var(--muted))}
.rp-tab{width:100%;border-collapse:collapse;font-size:13px}.rp-tab th,.rp-tab td{padding:6px 8px;border-bottom:1px solid var(--line,rgba(127,127,127,.2));text-align:left;vertical-align:top}.rp-tab tbody th{min-width:140px}
.rp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px 18px;margin-top:10px}.rp-blk h5{margin:0 0 4px;font-size:13px}.rp-blk ul{margin:0;padding-left:18px;font-size:13px}
.rp-sum{margin:10px 0 0;font-size:14px}.rp-words{margin-top:8px;font-size:13px}.rp-words summary{cursor:pointer;color:var(--text-2,var(--muted))}.rp-words pre{white-space:pre-wrap;font:inherit;margin:6px 0 0;padding:10px;border-radius:8px;background:var(--fill)}
.rp-vis{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}.rp-v{padding:10px 12px;border-radius:12px;background:var(--fill)}
.rp-vh{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline}.rp-vt{font-variant-numeric:tabular-nums;font-size:13px;color:var(--text-2,var(--muted))}.rp-vt small{margin-left:6px}.rp-int{font-size:12px}
.rp-dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 16px;margin:8px 0 0}.rp-dl dt{font-size:12px;color:var(--text-2,var(--muted))}.rp-dl dd{margin:0;font-size:14px}
.rp-hits{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}.rp-hit{all:unset;box-sizing:border-box;cursor:pointer;width:100%;display:grid;grid-template-columns:70px 160px 50px 1fr;gap:4px 10px;padding:8px 10px;border-radius:10px;background:var(--fill);font-size:13px}
.rp-hit small{grid-column:1/-1;color:var(--text-2,var(--muted))}.rp-hit i{font-style:normal;color:var(--text-2,var(--muted))}.rp-hit:focus-visible{outline:2px solid var(--accent,#3b82f6)}
@media (max-width:640px){.rp-hit{grid-template-columns:1fr 1fr}.rp-agent{padding:12px}}`;
    document.head.appendChild(s);
  },
};

EXT_PAGES.reports = async el => {
  RPT.css();
  const S = RPT.st, t = RPT.today(), min = RPT.add(t, -RPT.KEEP);
  if (!S.day || S.day < min || S.day > t) S.day = t;
  S.agent = S.agent || RPT.ls('agent') || '';
  el.innerHTML = `<div class="page-head"><div><h2>Отчёты агентов</h2><div class="sub" id="rpSub">Загружаю…</div></div>
    <div class="actions"><button class="btn gray" type="button" id="rpCsv">⬇ Визиты дня (CSV)</button></div></div>
    <div class="rp-bar"><button class="btn gray" type="button" id="rpPrev" aria-label="Предыдущий день">◀</button>
      <input type="date" id="rpDay" aria-label="День" min="${min}" max="${t}" value="${S.day}">
      <button class="btn gray" type="button" id="rpNext" aria-label="Следующий день">▶</button>
      <select id="rpAgent" aria-label="Агент"><option value="">Все агенты</option></select>
      <input type="search" id="rpQ" placeholder="Клиент, марка масла, слово — поиск за месяц" aria-label="Поиск по отчётам за месяц" value="${esc(S.q)}"></div>
    <div id="rpBody"></div>`;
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
    $('#rpAgent', el).innerHTML = `<option value="">Все агенты (${agents.length})</option>${agents.map(a => `<option value="${esc(a.id)}" ${a.id === S.agent ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}`;
    $('#rpSub', el).textContent = `${RPT.dl(S.day, true)} · агентов: ${agents.length} · хранится ${RPT.KEEP} дней${S.day === t ? ' · обновляется каждую минуту' : ''}`;
    $('#rpPrev', el).disabled = S.day <= min; $('#rpNext', el).disabled = S.day >= t;
    const keep = soft ? window.scrollY : null;
    const shown = S.agent ? agents.filter(a => a.id === S.agent) : agents;
    body.innerHTML = !agents.length ? UI.empty('Отчётов за этот день нет', S.day === t ? 'Утренние вопросы приходят агентам в 8:30, вопросы после визита — сразу как агент вышел от клиента (визит от 5 минут).' : 'Выберите другой день.')
      : `${RPT.kpi(D)}<div class="rp-cards">${agents.map(a => RPT.card(a, D)).join('')}</div>${shown.map(a => RPT.agentDay(a, D)).join('')}`;
    if (keep != null) window.scrollTo(0, keep);
  };
  const setDay = d => { S.day = d < min ? min : d > t ? t : d; $('#rpDay', el).value = S.day; S.q = ''; $('#rpQ', el).value = ''; draw(); };
  $('#rpPrev', el).onclick = () => setDay(RPT.add(S.day, -1));
  $('#rpNext', el).onclick = () => setDay(RPT.add(S.day, 1));
  $('#rpDay', el).onchange = e => e.target.value && setDay(e.target.value);
  $('#rpAgent', el).onchange = e => { S.agent = e.target.value; RPT.ls('agent', S.agent); draw(); };
  let qt = null;
  $('#rpQ', el).oninput = e => { S.q = e.target.value; clearTimeout(qt); qt = setTimeout(draw, 400); };
  $('#rpCsv', el).onclick = () => (D && D.visits.length ? RPT.csv(D) : toast('В этот день отчётов после визитов нет'));
  el.addEventListener('click', e => {
    const c = e.target.closest('[data-rpa]');
    if (c) { S.agent = S.agent === c.dataset.rpa ? '' : c.dataset.rpa; RPT.ls('agent', S.agent); draw().then(() => S.agent && document.getElementById('rpa-' + S.agent)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })); return; }
    const g = e.target.closest('[data-rpgo]');
    if (g) { const [day] = g.dataset.rpgo.split('|'); S.agent = ''; setDay(day); }
  });
  el.addEventListener('toggle', e => { const w = e.target.closest?.('[data-rpw]'); if (w) S.open[w.dataset.rpw] = w.open; }, true);
  await draw();
  // today: new answers come in all day — redraw quietly every minute (not while searching or typing)
  clearInterval(RPT.timer);
  RPT.timer = setInterval(() => { if (!el.isConnected) { clearInterval(RPT.timer); return; } if (S.day === RPT.today() && !S.q && !document.hidden && !el.contains(document.activeElement)) draw(true); }, 60000);
};
window.RPT = RPT;

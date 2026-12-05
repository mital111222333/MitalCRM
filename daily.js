// «Отчёт и план» (#/daily, Сегодня → Отчёт и план; 05.12.2026, владелец):
//   📋 Отчёт за день — к 9:00 по каждому агенту готовый отчёт о прошлом рабочем дне (в понедельник — о субботе): у кого был и во
//      сколько, что говорил, что предложил, что ответил клиент, заказ, оплата и обещания, остатки нашего товара у клиента, конкуренты,
//      следующий шаг, кого из маршрута не посетил, проблемы и просьбы; деньги — из LINKO (кабинет агента), слова — из отчётов после
//      визитов. Утренний отчёт агенты больше не сдают. Собирает функция team-bot (team_day_reports); «⚙️ Пересобрать» — заново.
//   🗺 План на день — ровно то, что агент получил в 8:50 в своём ассистенте JUMAVOY: маршрут, по каждому клиенту долг, что
//      спросить и предложить, о чём договаривались, последний визит, остатки, досье; с кого начать (team_day_plans).
// Видят: супервайзер — своих агентов, РОП и админ — всех (RLS). SQL: supabase/migrations/20261205000001_review_day_plan.sql.
window.EXT_PAGES = window.EXT_PAGES || {};

const DL = {
  st: { tab: 'report', day: '', agent: '', raw: false },
  rows: [], err: '', noSql: false,
  sb: () => window.AUTH?.sb || null,
  dayOf: ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms),
  today: () => DL.dayOf(Date.now()),
  add: (d, n) => DL.dayOf(Date.parse(d + 'T12:00:00+05:00') + n * 864e5),
  wd: d => new Date(d + 'T12:00:00+05:00').getUTCDay(),
  // the working day the report is about: yesterday; on Monday — Saturday (Sunday is the day off)
  lastWork: () => { let d = DL.add(DL.today(), -1); if (DL.wd(d) === 0) d = DL.add(d, -1); return d; },
  hourTk: () => +new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', hour12: false }).format(Date.now()),
  dl: d => new Date(d + 'T12:00:00+05:00').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Tashkent' }),
  m: v => '$' + UI.fmt0(Number(v) || 0), // to the cent, as LINKO
  mc: (v, c) => (c === 'UZS' ? UI.fmt0(Math.round(Number(v) || 0)) + ' сум' : DL.m(v)),
  first: s => String(s || '').split(/\s+/)[0],
  b: (tone, t) => `<span class="dl-b ${tone}">${esc(t)}</span>`,
  ST: { done: ['good', 'отчёт есть'], open: ['warn', 'отчёт не дослан'], missed: ['crit', 'нет отчёта'], linko: ['crit', 'в LINKO, без отчёта'], absent: ['mut', 'клиента не было'], skipped: ['mut', 'не клиент'], crm: ['mut', 'без визита'] },
  isNoSql: e => /team_day_|42P01|PGRST20[0-9]|schema cache|does not exist/i.test(String(e?.message || '') + ' ' + String(e?.code || '')),

  async load() {
    const sb = DL.sb(); if (!sb) { DL.err = 'Войдите в CRM своим логином'; DL.rows = []; return; }
    const t = DL.st.tab === 'report' ? 'team_day_reports' : 'team_day_plans';
    const { data, error } = await sb.from(t).select('*').eq('day', DL.st.day).order('agent');
    if (error) { DL.rows = []; if (DL.isNoSql(error)) { DL.noSql = true; DL.err = ''; } else DL.err = 'Не удалось загрузить: ' + (error.message || error); return; }
    DL.rows = data || []; DL.noSql = false; DL.err = '';
  },
  async rebuild() {
    const sb = DL.sb(); const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('Войдите в CRM');
    const base = sb.supabaseUrl || 'https://oxchgcfyzszemqlvdjjr.supabase.co';
    const r = await fetch(`${base}/functions/v1/team-bot?act=day`, { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ day: DL.st.day }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || 'функция не ответила');
    return j;
  },

  // ───── the report ─────
  tiles(t) {
    const tile = (label, value, sub = '', tone = '') => `<div class="dl-t ${tone}"><small>${label}</small><b>${value}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    return `<div class="dl-tiles">${tile('Визиты', `${t.visited ?? 0}${t.planned != null ? ` <i>из ${t.planned}</i>` : ''}`, t.skipped ? `пропустил ${t.skipped}` : t.planned ? 'весь маршрут' : '', t.skipped ? 'warn' : '')}
      ${tile('Отчёты после визитов', `${t.reports ?? 0}`, t.no_report ? `без отчёта ${t.no_report}` : 'по всем визитам', t.no_report ? 'crit' : 'good')}
      ${tile('Заказы', DL.m(t.orders), `${t.orders_n || 0} ${UI.plural(t.orders_n || 0, 'клиент', 'клиента', 'клиентов')}${t.returns ? ` · возврат ${DL.m(t.returns)}` : ''}`)}
      ${tile('Оплаты', DL.m(t.paid), t.promised ? `обещали ${DL.m(t.promised)}` : '')}
      ${tile('Полнота отчётов', t.score == null ? '—' : t.score + '%', 'из 7 вопросов', t.score == null ? '' : t.score >= 90 ? 'good' : t.score >= 80 ? 'warn' : 'crit')}
      ${t.first ? tile('Первый выезд', esc(t.first)) : ''}</div>`;
  },
  client(c) {
    const st = DL.ST[c.status] || ['mut', c.status], r = c.report;
    const money = [c.ord ? `🛒 ${DL.m(c.ord)}` : '', c.paid ? `💵 ${DL.m(c.paid)}` : '', c.ret ? `↩ ${DL.m(c.ret)}` : ''].filter(Boolean).join(' · ');
    const row = (k, v) => (v ? `<div class="dl-r"><span>${k}</span><div>${v}</div></div>` : '');
    let body = '';
    if (r) {
      const o = r.order, p = r.payment;
      const order = o ? (o.made === true ? `да${o.what ? ' — ' + esc(o.what) : ''}${o.sum ? ` (${esc(DL.mc(o.sum, o.currency))} со слов агента)` : ''}` : o.made === false ? `нет${o.why_not ? ' — ' + esc(o.why_not) : ' — причину не назвал'}` : '') : '';
      const pay = p ? [p.paid != null ? `заплатил ${esc(DL.mc(p.paid, p.currency))}` : '', p.promise_amount || p.promise_date ? `обещал${p.promise_amount ? ' ' + esc(DL.mc(p.promise_amount, p.currency)) : ''}${p.promise_date ? ' до ' + UI.dm(p.promise_date) : ''}` : ''].filter(Boolean).join(' · ') : '';
      const rivals = (r.competitors || []).map(x => `${esc([x.brand, x.product].filter(Boolean).join(' '))}${x.price != null ? ' — ' + esc(DL.mc(x.price, x.currency)) : ''}${x.note ? ` <span class="mut">(${esc(x.note)})</span>` : ''}`).join('<br>');
      body = row('Итог', esc(r.summary)) + row('С кем', esc(r.contact)) + row('О чём', esc(r.talk)) + row('Предложил', esc(r.offered)) + row('Ответ клиента', esc(r.answer))
        + row('Заказ', order) + row('Оплата', pay) + row('Остатки у клиента', esc(r.stock)) + row('Конкуренты', rivals)
        + row('Следующий шаг', r.next ? `${esc(r.next)}${r.next_date ? ' · ' + UI.dm(r.next_date) : ''}` : '')
        + row('Проблемы', (r.problems || []).map(esc).join('<br>')) + row('Просьбы', (r.requests || []).map(esc).join('<br>'));
    }
    body += row('LINKO', c.linko?.length ? esc(c.linko.join(', ')) + (c.why ? ` · отказ: ${esc(c.why)}` : '') : '')
      + row('Деньги (LINKO)', money) + row('Долг сейчас', c.debt != null ? DL.m(c.debt) : '')
      + row('Замечания', (c.flags || []).map(f => `<span class="dl-red">${esc(f)}</span>`).join('<br>'));
    if (!r && c.status !== 'crm') body = `<p class="mut dl-p">${c.status === 'absent' ? 'Агент отметил: клиента не было на месте.' : c.status === 'skipped' ? 'Агент отметил: это не клиент.' : 'Агент не рассказал об этом визите.'}</p>` + body;
    return `<details class="dl-c"><summary><span class="dl-tm">${esc(c.time || '—')}</span><b>${esc(c.client)}</b>${DL.b(st[0], st[1])}${c.score != null ? DL.b(c.score === 7 ? 'good' : c.score >= 5 ? 'warn' : 'crit', `${c.score}/7`) : ''}${!c.planned && c.status !== 'crm' ? DL.b('mut', 'вне маршрута') : ''}
      <span class="dl-mn">${money}${c.debt > 0.5 ? ` <span class="mut">долг ${DL.m(c.debt)}</span>` : ''}</span></summary><div class="dl-cb">${body || '<p class="mut dl-p">Нет подробностей.</p>'}</div></details>`;
  },
  report(row) {
    const d = row.data || {}, t = d.totals || {};
    const list = d.clients || [], pr = [...(d.problems || []), ...(d.requests || [])];
    const sec = (title, html) => (html ? `<section class="dl-s"><h3>${title}</h3>${html}</section>` : '');
    return `<div class="dl-ah"><h3>${esc(row.agent)}</h3><span class="mut">${DL.dl(row.day)} · собран ${new Date(row.built_at).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${d.linko ? '' : ' · данных LINKO за этот день нет'}</span></div>
      ${DL.tiles(t)}
      ${sec(`Клиенты за день (${list.length})`, list.length ? `<div class="dl-cl">${list.map(DL.client).join('')}</div>` : '<p class="mut">Ни визитов, ни заказов, ни оплат в этот день.</p>')}
      ${sec(`Не посетил из маршрута (${(d.skipped || []).length})`, (d.skipped || []).length ? `<div class="dl-chips">${d.skipped.map(c => `<span>${esc(c)}</span>`).join('')}</div>` : '')}
      ${sec('Обещания оплат', (d.promises || []).length ? `<ul class="dl-ul">${d.promises.map(p => `<li><b>${esc(p.client)}</b> — ${p.amount ? esc(DL.mc(p.amount, p.currency)) : 'оплата'}${p.date ? ' до ' + UI.dm(p.date) : ''}</li>`).join('')}</ul>` : '')}
      ${sec('О чём договорились — следующие шаги', (d.steps || []).length ? `<ul class="dl-ul">${d.steps.map(s => `<li><b>${esc(s.client)}</b> — ${esc(s.next)}${s.date ? ' · ' + UI.dm(s.date) : ''}</li>`).join('')}</ul>` : '')}
      ${sec('Проблемы и просьбы', pr.length ? `<ul class="dl-ul">${pr.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '')}`;
  },
  reportAll(rows) {
    const sum = rows.reduce((s, r) => { const t = r.data?.totals || {}; s.v += t.visited || 0; s.o += t.orders || 0; s.p += t.paid || 0; s.nr += t.no_report || 0; s.sk += t.skipped || 0; return s; }, { v: 0, o: 0, p: 0, nr: 0, sk: 0 });
    return `<div class="dl-tiles"><div class="dl-t"><small>Агентов</small><b>${rows.length}</b></div><div class="dl-t"><small>Визитов</small><b>${sum.v}</b>${sum.sk ? `<span>пропущено ${sum.sk}</span>` : ''}</div>
      <div class="dl-t"><small>Заказы</small><b>${DL.m(sum.o)}</b></div><div class="dl-t"><small>Оплаты</small><b>${DL.m(sum.p)}</b></div><div class="dl-t ${sum.nr ? 'crit' : 'good'}"><small>Визитов без отчёта</small><b>${sum.nr}</b></div></div>
      <div class="tscroll dl-s"><table class="dl-tab"><thead><tr><th>Агент</th><th>Визиты</th><th>Отчёты</th><th>Без отчёта</th><th>Заказы</th><th>Оплаты</th><th>Полнота</th><th>Пропустил</th></tr></thead><tbody>
      ${rows.map(r => { const t = r.data?.totals || {}; return `<tr data-ag="${esc(r.user_id)}"><th><a href="#" data-ag="${esc(r.user_id)}">${esc(r.agent)}</a></th><td>${t.visited ?? 0}${t.planned != null ? ' / ' + t.planned : ''}</td><td>${t.reports ?? 0}</td><td class="${t.no_report ? 'dl-red' : ''}">${t.no_report || ''}</td><td>${DL.m(t.orders)}</td><td>${DL.m(t.paid)}</td><td>${t.score == null ? '—' : t.score + '%'}</td><td class="${t.skipped ? 'dl-red' : ''}">${t.skipped || ''}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  },

  // ───── the plan ─────
  sent(row) {
    if (row.sent_at) return DL.b('good', `доставлен в ${new Date(row.sent_at).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' })}`);
    return row.chat_id ? DL.b('warn', 'ещё не доставлен') : DL.b('crit', 'не доставлен — агент не подключил ассистента');
  },
  plan(row) {
    const d = row.data || {}, k = d.kpi || {}, lines = d.lines || [];
    const kpi = [k.plan ? `план продаж ${DL.m(k.sold)} из ${DL.m(k.plan)} (${Math.round((k.sold || 0) / k.plan * 100)}%)` : '', k.paid != null ? `сбор ${DL.m(k.paid)}` : '', d.days_left != null ? `осталось ${d.days_left} дн.` : '', d.target && (d.target.sell || d.target.collect) ? `сегодня нужно: продать ${DL.m(d.target.sell)}, собрать ${DL.m(d.target.collect)}` : ''].filter(Boolean).join(' · ');
    const info = i => {
      if (!i) return '';
      const out = [];
      for (const a of i.agreed || []) out.push(`🤝 ${esc(a)}`);
      if (i.last && (i.last.note || i.last.summary || i.last.order)) out.push(`🕘 ${UI.dm(i.last.day)}: ${esc(i.last.summary || i.last.note || '')}${i.last.order ? ' · ' + esc(i.last.order) : ''}`);
      if (i.last?.next) out.push(`➡️ ${esc(i.last.next)}`);
      if (i.stock) out.push(`📦 ${esc(i.stock)}`);
      if (i.note) out.push(`📝 ${esc(i.note)}`);
      return out.join('<br>');
    };
    const debt = lines.reduce((s, l) => s + (l.debt > 0.5 ? l.debt : 0), 0);
    return `<div class="dl-ah"><h3>${esc(row.agent)}</h3>${DL.sent(row)}<span class="mut">${DL.dl(row.day)} · маршрут ${d.src === 'linko' ? 'из LINKO' : 'недельный (CRM)'}</span></div>
      ${kpi ? `<p class="dl-kpi">📊 ${kpi}</p>` : ''}
      ${(d.top || []).length ? `<section class="dl-s"><h3>⭐ С кого начать</h3><ol class="dl-ul">${d.top.map(t => `<li><b>${esc(t.client)}</b>${t.why ? ' — ' + esc(t.why) : ''}</li>`).join('')}</ol></section>` : ''}
      <section class="dl-s"><h3>🗺 Маршрут: ${lines.length} ${UI.plural(lines.length, 'клиент', 'клиента', 'клиентов')}${debt > 0.5 ? `, долг ${DL.m(debt)}` : ''}</h3>
      ${lines.length ? `<div class="tscroll"><table class="dl-tab dl-pt"><thead><tr><th>#</th><th>Клиент</th><th>Долг</th><th>Спросить</th><th>Предложить</th><th>Что знать</th></tr></thead><tbody>
        ${lines.map((l, i) => `<tr><td>${i + 1}</td><th>${esc(l.client)}</th><td>${l.debt > 0.5 ? DL.m(l.debt) : ''}</td><td>${(l.ask || []).map(esc).join('<br>')}</td><td>${(l.offer || []).map(esc).join('<br>')}</td><td class="dl-inf">${info(l.info)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="mut">Маршрута на этот день нет (ни в LINKO, ни в недельном маршруте CRM).</p>'}</section>
      <section class="dl-s"><button class="btn gray" type="button" data-raw="1">${DL.st.raw ? 'Скрыть' : 'Показать'} сообщение, как его видит агент</button>
      ${DL.st.raw ? `<pre class="dl-raw">${esc(row.text || '')}${row.details ? '\n\n' + esc(row.details) : ''}</pre>` : ''}</section>`;
  },
  planAll(rows) {
    return `<div class="tscroll dl-s"><table class="dl-tab"><thead><tr><th>Агент</th><th>Клиентов</th><th>Долг по маршруту</th><th>С кого начать</th><th>В Telegram</th></tr></thead><tbody>
      ${rows.map(r => { const l = r.data?.lines || [], dbt = l.reduce((s, x) => s + (x.debt > 0.5 ? x.debt : 0), 0); return `<tr data-ag="${esc(r.user_id)}"><th><a href="#" data-ag="${esc(r.user_id)}">${esc(r.agent)}</a></th><td>${l.length}</td><td>${dbt > 0.5 ? DL.m(dbt) : ''}</td><td>${esc((r.data?.top || []).slice(0, 3).map(t => t.client).join(', '))}</td><td>${DL.sent(r)}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  },
};

window.EXT_PAGES.daily = async el => {
  DL.css();
  const P = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
  if (P.tab === 'plan' || P.tab === 'report') { DL.st.tab = P.tab; DL.st.day = ''; }
  if (!DL.st.day) DL.st.day = DL.st.tab === 'plan' ? DL.today() : DL.lastWork();
  el.innerHTML = `<div class="dl">
    <div class="page-head"><div><h2>Отчёт и план</h2><div class="sub" id="dlSub"></div></div>
      <div class="actions"><button class="btn gray" id="dlRe" type="button" title="Обновить">🔄</button><button class="btn gray" id="dlBuild" type="button" title="Собрать отчёт за этот день заново">⚙️ Пересобрать</button></div></div>
    <div class="dl-bar"><div class="kb-filt dl-tabs"><button type="button" class="kb-fb" data-tab="report">📋 Отчёт за день</button><button type="button" class="kb-fb" data-tab="plan">🗺 План на день</button></div>
      <div class="dl-day"><button type="button" data-d="-1" aria-label="Предыдущий день">‹</button><input type="date" id="dlDay" aria-label="День"><button type="button" data-d="1" aria-label="Следующий день">›</button></div></div>
    <div id="dlMsg"></div><div id="dlAg"></div><div id="dlBody"><div class="soon">Загрузка…</div></div></div>`;
  const root = $('.dl', el), body = $('#dlBody', root);
  const draw = () => {
    const tab = DL.st.tab, rows = DL.rows;
    root.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    const inp = $('#dlDay', root); inp.value = DL.st.day; inp.max = DL.today();
    root.querySelector('[data-d="1"]').disabled = DL.st.day >= DL.today();
    $('#dlBuild', root).hidden = tab !== 'report' || DL.noSql || DL.st.day >= DL.today();
    $('#dlSub', root).textContent = tab === 'report' ? `Готовый отчёт о рабочем дне — к 9:00 каждое утро · ${DL.dl(DL.st.day)}` : `План, который агенты получили в 8:50 в ассистенте · ${DL.dl(DL.st.day)}`;
    $('#dlMsg', root).innerHTML = DL.noSql ? `<div class="panel kb-warn"><b>Нужно один раз включить.</b> Supabase → SQL Editor → вставьте SQL → Run (этот же SQL включает «На проверке»).
        <div class="bar" style="margin-top:8px"><button class="btn" id="dlSql" type="button">📋 Скопировать SQL</button><a class="btn gray" href="https://supabase.com/dashboard/project/oxchgcfyzszemqlvdjjr/sql/new" target="_blank" rel="noopener">Открыть SQL Editor</a></div></div>`
      : DL.err ? `<div class="panel kb-warn">${esc(DL.err)}</div>` : '';
    if (DL.st.agent && !rows.some(r => r.user_id === DL.st.agent)) DL.st.agent = '';
    $('#dlAg', root).innerHTML = rows.length > 1 ? `<div class="dl-ags"><button type="button" class="dl-ag${!DL.st.agent ? ' on' : ''}" data-ag="">Все агенты</button>${rows.map(r => `<button type="button" class="dl-ag${DL.st.agent === r.user_id ? ' on' : ''}" data-ag="${esc(r.user_id)}">${esc(DL.first(r.agent))}</button>`).join('')}</div>` : '';
    if (DL.noSql) { body.innerHTML = ''; return; }
    if (!rows.length) {
      const sun = DL.wd(DL.st.day) === 0, today = DL.st.day === DL.today();
      body.innerHTML = UI.empty(sun ? 'Воскресенье — выходной' : tab === 'report' ? 'Отчёта за этот день нет' : 'Плана на этот день нет',
        sun ? 'В этот день отчёт и план не готовятся.'
          : tab === 'report' ? (today ? 'Отчёт о сегодняшнем дне будет готов завтра в 9:00.' : DL.st.day === DL.lastWork() && DL.hourTk() < 9 ? 'Отчёт собирается в 9:00.' : 'Нажмите «⚙️ Пересобрать», чтобы собрать его сейчас.')
            : today ? 'План уходит агентам в 8:50 — после этого он появится здесь.' : 'В этот день план не отправлялся.');
      return;
    }
    const one = rows.find(r => r.user_id === DL.st.agent) || (rows.length === 1 ? rows[0] : null);
    body.innerHTML = one ? (tab === 'report' ? DL.report(one) : DL.plan(one)) : (tab === 'report' ? DL.reportAll(rows) : DL.planAll(rows));
  };
  const reload = async () => { await DL.load(); if (root.isConnected) draw(); };
  root.addEventListener('click', async ev => {
    const t = ev.target.closest('button,a[data-ag],tr[data-ag]'); if (!t || !root.contains(t)) return;
    if (t.tagName === 'A' || t.tagName === 'TR') ev.preventDefault();
    if (t.dataset.tab) { if (DL.st.tab !== t.dataset.tab) { DL.st.tab = t.dataset.tab; DL.st.day = t.dataset.tab === 'plan' ? DL.today() : DL.lastWork(); DL.st.raw = false; body.innerHTML = '<div class="soon">Загрузка…</div>'; await reload(); } return; }
    if (t.dataset.d) { const d = DL.add(DL.st.day, +t.dataset.d); if (d <= DL.today()) { DL.st.day = d; await reload(); } return; }
    if (t.dataset.ag !== undefined) { DL.st.agent = t.dataset.ag; draw(); window.scrollTo(0, 0); return; }
    if (t.dataset.raw) { DL.st.raw = !DL.st.raw; draw(); return; }
    if (t.id === 'dlRe') { t.disabled = true; await reload(); t.disabled = false; return; }
    if (t.id === 'dlSql') {
      try { await navigator.clipboard.writeText(await (await fetch('supabase/migrations/20261205000001_review_day_plan.sql', { cache: 'no-cache' })).text()); toast('SQL скопирован — вставьте в SQL Editor и нажмите Run'); }
      catch { toast('Не удалось скопировать SQL'); }
      return;
    }
    if (t.id === 'dlBuild') {
      t.disabled = true; toast('Собираю отчёт…');
      try { const j = await DL.rebuild(); const n = +j.built || 0; toast(`Готово: ${n} ${UI.plural(n, 'агент', 'агента', 'агентов')}`); await reload(); }
      catch (e) { toast('Не удалось: ' + (e.message || e)); }
      t.disabled = false;
    }
  });
  $('#dlDay', root).onchange = async ev => { const v = ev.target.value; if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v <= DL.today()) { DL.st.day = v; await reload(); } };
  draw(); await reload();
};

DL.css = () => {
  if (document.getElementById('dlCss')) return;
  const s = document.createElement('style'); s.id = 'dlCss';
  s.textContent = `
.dl{display:flex;flex-direction:column;gap:12px;font-variant-numeric:tabular-nums}
.dl-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}.dl-tabs{margin:0}
.dl-day{display:inline-flex;border:1px solid var(--line);border-radius:12px;background:var(--card);overflow:hidden}
.dl-day button{all:unset;cursor:pointer;min-width:40px;min-height:40px;display:grid;place-items:center;font-size:20px;color:var(--text)}.dl-day button:disabled{opacity:.3;cursor:default}
.dl-day input{border:0;border-inline:1px solid var(--line);border-radius:0;background:transparent;color:var(--text);padding:0 8px;font:inherit;font-weight:600}
.dl-ags{display:flex;gap:6px;overflow-x:auto;padding-bottom:2px}.dl-ag{all:unset;cursor:pointer;white-space:nowrap;padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);font-size:14px}
.dl-ag.on{background:var(--brand);color:#fff;border-color:var(--brand)}
.dl-ah{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}.dl-ah h3{margin:0;font-size:18px}.dl-ah .mut{font-size:13px;flex-basis:100%}
.dl-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.dl-t{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
.dl-t small{color:var(--text-2);font-size:12.5px}.dl-t b{font-size:22px}.dl-t b i{font-size:14px;font-style:normal;color:var(--text-2);font-weight:500}.dl-t span{font-size:12.5px;color:var(--text-2)}
.dl-t.good b{color:var(--st-good-text)}.dl-t.warn b{color:var(--st-warn-text)}.dl-t.crit b{color:var(--st-crit-text)}
.dl-s{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}.dl-s h3{margin:0 0 8px;font-size:15px}
.dl-cl{display:flex;flex-direction:column}
.dl-c{border-top:1px solid var(--line)}.dl-c:first-child{border-top:0}
.dl-c summary{cursor:pointer;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:9px 2px;list-style:none}.dl-c summary::-webkit-details-marker{display:none}
.dl-c summary::before{content:'›';color:var(--text-2);transition:transform .15s}.dl-c[open] summary::before{transform:rotate(90deg)}
.dl-tm{color:var(--text-2);font-size:13px;min-width:40px}.dl-mn{margin-left:auto;font-size:13.5px;white-space:nowrap}
.dl-cb{padding:2px 0 12px 20px;display:flex;flex-direction:column;gap:5px}
.dl-r{display:grid;grid-template-columns:150px 1fr;gap:10px;font-size:14px;line-height:1.45}.dl-r>span{color:var(--text-2);font-size:13px}
.dl-p{margin:0;font-size:14px}.dl-red{color:var(--st-crit-text)}
.dl-b{display:inline-flex;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700;white-space:nowrap;background:var(--card-2);color:var(--text-2)}
.dl-b.good{color:var(--st-good-text);background:var(--st-good-bg)}.dl-b.warn{color:var(--st-warn-text);background:var(--st-warn-bg)}.dl-b.crit{color:var(--st-crit-text);background:var(--st-crit-bg)}
.dl-chips{display:flex;flex-wrap:wrap;gap:6px}.dl-chips span{padding:4px 10px;border-radius:999px;background:var(--st-warn-bg);color:var(--st-warn-text);font-size:13px}
.dl-ul{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px;font-size:14px}
.dl-kpi{margin:0;font-size:14px}
.dl-tab{width:100%;border-collapse:collapse;font-size:14px}.dl-tab th,.dl-tab td{padding:8px;border-top:1px solid var(--line);text-align:left;vertical-align:top}
.dl-tab thead th{border-top:0;font-size:12px;color:var(--text-2);font-weight:500}.dl-tab tbody tr[data-ag]{cursor:pointer}.dl-tab tbody tr[data-ag]:hover{background:var(--card-2)}
.dl-tab a{color:var(--brand);text-decoration:none;font-weight:600}
.dl-pt td:nth-child(4),.dl-pt td:nth-child(5){min-width:170px}.dl-inf{min-width:220px;font-size:13px;color:var(--text-2)}
.dl-raw{white-space:pre-wrap;background:var(--card-2);border-radius:10px;padding:10px 12px;font:13px/1.5 ui-monospace,monospace;margin:10px 0 0;max-height:520px;overflow:auto}
@media (max-width:640px){.dl-r{grid-template-columns:1fr;gap:0}.dl-mn{margin-left:0;flex-basis:100%}.dl-cb{padding-left:6px}}`;
  document.head.appendChild(s);
};

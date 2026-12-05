// «Отчёт и план» (#/daily, Сегодня → Отчёт и план; 05.12.2026, владелец):
//   📋 Отчёт за день — к 9:00 по каждому агенту готовый отчёт о прошлом рабочем дне (в понедельник — о субботе): у кого был и во
//      сколько, что говорил, что предложил, что ответил клиент, заказ, оплата и обещания, остатки нашего товара у клиента, конкуренты,
//      следующий шаг, кого из маршрута не посетил, проблемы и просьбы; деньги — из LINKO (кабинет агента), слова — из отчётов после
//      визитов. Утренний отчёт агенты больше не сдают. Собирает функция team-bot (team_day_reports); «⚙️ Пересобрать» — заново.
//   🗺 План на день — ровно то, что агент получил в 8:50 в своём ассистенте JUMAVOY: маршрут, по каждому клиенту долг, что
//      спросить и предложить, о чём договаривались, последний визит, остатки, досье; с кого начать (team_day_plans).
//   ⭐ Заявки клиентов (05.12, владелец) — каждый агент в день минимум от 3 клиентов узнаёт, что именно клиент хочет купить, сколько
//      и по какой цене («Golden Booster 5W-30 4л по $20, прайс $29,32»). Агент говорит это в отчёте после визита, team-bot кладёт
//      заявку в client_wants (нашу цену по прайсу ставит код). Руководитель одобряет (можно со своей ценой) или отказывает с ответом —
//      бот сразу пишет агенту. Одобренная заявка → продажа → спецпредложение (разовый договор, «Договоры → Спецпредложения»).
//   📅 Итог периода (16–15) — по каждому агенту за весь период: продажи, возврат, сбор и план — из LINKO (те же цифры, что в «Зарплате»),
//      визиты, отчёты, полнота, пропуски маршрута, заявки клиентов (сколько из нужных, сколько одобрено), спецпредложения, обещания;
//      слабые места — чтобы поставить план на следующий период и чтобы агент видел, что исправить.
// Видят: супервайзер — своих агентов, РОП и админ — всех (RLS). SQL: supabase/migrations/20261205000001_review_day_plan.sql
// и 20261205000002_client_wants.sql.
window.EXT_PAGES = window.EXT_PAGES || {};

const DL = {
  st: { tab: 'report', day: '', agent: '', raw: false, from: '', wf: 'new' },
  rows: [], err: '', noSql: false, wants: [], P: null,
  WANTS: 3, // заявок клиентов в день на агента (владелец, 05.12)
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
  isNoSql: e => /team_day_|client_wants|want_decide|42P01|42883|PGRST20[0-9]|schema cache|does not exist/i.test(String(e?.message || '') + ' ' + String(e?.code || '')),
  SQL: ['supabase/migrations/20261205000001_review_day_plan.sql', 'supabase/migrations/20261205000002_client_wants.sql'],
  periodFrom: () => (typeof PLAN !== 'undefined' ? PLAN.from(DL.today()) : DL.today().slice(0, 8) + '16'),
  periodEnd: f => (typeof PLAN !== 'undefined' ? PLAN.end(f) : f),
  periodLabel: f => (typeof PLAN !== 'undefined' ? PLAN.label(f) : f),
  periods: () => { try { return typeof PAY !== 'undefined' ? PAY.periods() : [DL.periodFrom()]; } catch { return [DL.periodFrom()]; } },
  // the client's wishes of one agent and day (client_wants) — with the leaders' decisions; [] when the table is not there yet
  async wantsOf(day, users) {
    const sb = DL.sb(); if (!sb) return [];
    let qy = sb.from('client_wants').select('*').order('created_at');
    qy = Array.isArray(day) ? qy.gte('day', day[0]).lte('day', day[1]) : qy.eq('day', day);
    if (users) qy = qy.in('user_id', users);
    const { data, error } = await qy.limit(3000);
    if (error) { if (!DL.isNoSql(error)) console.warn('client_wants', error); return []; }
    return data || [];
  },

  async load() {
    const sb = DL.sb(); if (!sb) { DL.err = 'Войдите в CRM своим логином'; DL.rows = []; return; }
    if (DL.st.tab === 'wants') return DL.loadWants();
    if (DL.st.tab === 'period') return DL.loadPeriod();
    const t = DL.st.tab === 'report' ? 'team_day_reports' : 'team_day_plans';
    const { data, error } = await sb.from(t).select('*').eq('day', DL.st.day).order('agent');
    if (error) { DL.rows = []; if (DL.isNoSql(error)) { DL.noSql = true; DL.err = ''; } else DL.err = 'Не удалось загрузить: ' + (error.message || error); return; }
    DL.rows = data || []; DL.noSql = false; DL.err = '';
    DL.wants = DL.st.tab === 'report' && DL.rows.length ? await DL.wantsOf(DL.st.day) : [];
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
      ${tile('Заявки клиентов', `${t.wants ?? 0} <i>из ${DL.WANTS}</i>`, (t.wants ?? 0) >= DL.WANTS ? 'задание выполнено' : `не хватает ${DL.WANTS - (t.wants ?? 0)}`, (t.wants ?? 0) >= DL.WANTS ? 'good' : 'crit')}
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
        + row('⭐ Заявка клиента', (r.wants || []).map(DL.wantLine).join('<br>'))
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
      ${sec(`⭐ Заявки клиентов (${t.wants || 0} из ${DL.WANTS})`, DL.wantsBlock(row))}
      ${sec(`Не посетил из маршрута (${(d.skipped || []).length})`, (d.skipped || []).length ? `<div class="dl-chips">${d.skipped.map(c => `<span>${esc(c)}</span>`).join('')}</div>` : '')}
      ${sec('Обещания оплат', (d.promises || []).length ? `<ul class="dl-ul">${d.promises.map(p => `<li><b>${esc(p.client)}</b> — ${p.amount ? esc(DL.mc(p.amount, p.currency)) : 'оплата'}${p.date ? ' до ' + UI.dm(p.date) : ''}</li>`).join('')}</ul>` : '')}
      ${sec('О чём договорились — следующие шаги', (d.steps || []).length ? `<ul class="dl-ul">${d.steps.map(s => `<li><b>${esc(s.client)}</b> — ${esc(s.next)}${s.date ? ' · ' + UI.dm(s.date) : ''}</li>`).join('')}</ul>` : '')}
      ${sec('Проблемы и просьбы', pr.length ? `<ul class="dl-ul">${pr.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '')}`;
  },
  reportAll(rows) {
    const sum = rows.reduce((s, r) => { const t = r.data?.totals || {}; s.w += t.wants || 0; s.v += t.visited || 0; s.o += t.orders || 0; s.p += t.paid || 0; s.nr += t.no_report || 0; s.sk += t.skipped || 0; return s; }, { v: 0, o: 0, p: 0, nr: 0, sk: 0, w: 0 });
    return `<div class="dl-tiles"><div class="dl-t"><small>Агентов</small><b>${rows.length}</b></div><div class="dl-t"><small>Визитов</small><b>${sum.v}</b>${sum.sk ? `<span>пропущено ${sum.sk}</span>` : ''}</div>
      <div class="dl-t"><small>Заказы</small><b>${DL.m(sum.o)}</b></div><div class="dl-t"><small>Оплаты</small><b>${DL.m(sum.p)}</b></div><div class="dl-t ${sum.nr ? 'crit' : 'good'}"><small>Визитов без отчёта</small><b>${sum.nr}</b></div>
      <div class="dl-t ${sum.w < rows.length * DL.WANTS ? 'crit' : 'good'}"><small>Заявки клиентов</small><b>${sum.w} <i>из ${rows.length * DL.WANTS}</i></b></div></div>
      <div class="tscroll dl-s"><table class="dl-tab"><thead><tr><th>Агент</th><th>Визиты</th><th>Отчёты</th><th>Без отчёта</th><th>Заказы</th><th>Оплаты</th><th>Заявки</th><th>Полнота</th><th>Пропустил</th></tr></thead><tbody>
      ${rows.map(r => { const t = r.data?.totals || {}; return `<tr data-ag="${esc(r.user_id)}"><th><a href="#" data-ag="${esc(r.user_id)}">${esc(r.agent)}</a></th><td>${t.visited ?? 0}${t.planned != null ? ' / ' + t.planned : ''}</td><td>${t.reports ?? 0}</td><td class="${t.no_report ? 'dl-red' : ''}">${t.no_report || ''}</td><td>${DL.m(t.orders)}</td><td>${DL.m(t.paid)}</td><td class="${(t.wants || 0) < DL.WANTS ? 'dl-red' : ''}">${t.wants || 0} / ${DL.WANTS}</td><td>${t.score == null ? '—' : t.score + '%'}</td><td class="${t.skipped ? 'dl-red' : ''}">${t.skipped || ''}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  },

  // ───── ⭐ заявки клиентов ─────
  wantLine: w => `<b>${esc(w.product)}</b>${w.qty ? ' · ' + esc(w.qty) : ''}${w.price != null || w.want_price != null ? ` — хочет по <b>${esc(DL.mc(w.want_price ?? w.price, w.currency))}</b>` : ''}${w.note ? ` <span class="mut">(${esc(w.note)})</span>` : ''}`,
  gap(w) {
    if (w.want_price == null || w.our_price == null || w.currency === 'UZS' || !(w.our_price > 0)) return '';
    const p = Math.round((w.want_price / w.our_price - 1) * 100);
    return ` · прайс ${DL.m2(w.our_price)} <span class="${p < 0 ? 'dl-red' : ''}">(${p > 0 ? '+' : ''}${p}%)</span>`;
  },
  m2: v => '$' + (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 }),
  wState(w) {
    if (w.status === 'new') return DL.b('warn', 'ждёт решения');
    const told = w.told_at ? ' · агенту сообщено' : ' · сообщение агенту в пути';
    return w.status === 'ok' ? DL.b('good', `одобрено${w.ok_price != null ? ' по ' + DL.mc(w.ok_price, w.currency) : ''}${told}`) : DL.b('crit', 'отказано' + told);
  },
  wantCard(w, who = true) {
    const edit = w.status === 'new' || DL.st.redo === w.id;
    return `<div class="dl-w" data-w="${w.id}"><div class="dl-wh"><b>${esc(w.product)}</b>${w.qty ? ' · ' + esc(w.qty) : ''}<span class="mut"> · ${esc(w.client)}${who ? ' · ' + esc(DL.first(w.agent)) : ''} · ${UI.dm(w.day)}</span> ${DL.wState(w)}</div>
      <div class="dl-wp">${w.want_price != null ? `Клиент хочет по <b>${esc(DL.mc(w.want_price, w.currency))}</b>` : 'Цену не назвал'}${DL.gap(w)}${w.our_item ? ` <span class="mut">· ${esc(w.our_item)}</span>` : ''}${w.note ? `<br><span class="mut">${esc(w.note)}</span>` : ''}${w.answer ? `<br>💬 ${esc(w.answer)}` : ''}</div>
      ${edit ? `<div class="dl-wd"><label>Цена <input type="number" step="0.01" min="0" inputmode="decimal" data-wp value="${w.ok_price ?? w.want_price ?? ''}"></label><input type="text" data-wa maxlength="500" placeholder="Ответ агенту (необязательно)" value="${esc(w.answer || '')}">
        <button class="btn" type="button" data-wok="${w.id}">✅ Одобрить</button><button class="btn gray" type="button" data-wno="${w.id}">❌ Отказать</button></div>`
      : `<div class="dl-wd"><button class="btn gray" type="button" data-wredo="${w.id}">Изменить решение</button></div>`}</div>`;
  },
  // the report's wish list: the table rows (with decisions) when there are any, else what the report itself carries
  wantsBlock(row) {
    const mine = DL.wants.filter(w => w.user_id === row.user_id);
    if (mine.length) return mine.map(w => DL.wantCard(w, false)).join('');
    const l = row.data?.wants || [];
    return l.length ? `<ul class="dl-ul">${l.map(w => `<li><b>${esc(w.client)}</b> — ${DL.wantLine(w)}</li>`).join('')}</ul>` : `<p class="dl-red dl-p">Ни одной заявки — агент не узнал, что хотят клиенты (нужно минимум ${DL.WANTS} в день).</p>`;
  },
  async loadWants() {
    const sb = DL.sb(), f = DL.st.from || DL.periodFrom();
    let qy = sb.from('client_wants').select('*').order('created_at', { ascending: false }).limit(1000);
    qy = DL.st.wf === 'new' ? qy.eq('status', 'new') : qy.gte('day', f).lte('day', DL.periodEnd(f));
    const { data, error } = await qy;
    if (error) { DL.rows = []; if (DL.isNoSql(error)) { DL.noSql = true; DL.err = ''; } else DL.err = 'Не удалось загрузить: ' + (error.message || error); return; }
    DL.rows = (data || []).map(w => ({ ...w, user_id: w.user_id })); DL.noSql = false; DL.err = '';
  },
  wantsPage(rows) {
    const f = DL.st.from || DL.periodFrom();
    const head = `<div class="kb-filt dl-tabs"><button type="button" class="kb-fb${DL.st.wf === 'new' ? ' on' : ''}" data-wf="new">Ждут решения</button><button type="button" class="kb-fb${DL.st.wf === 'all' ? ' on' : ''}" data-wf="all">Все за период ${esc(DL.periodLabel(f))}</button></div>`;
    if (!rows.length) return head + UI.empty(DL.st.wf === 'new' ? 'Новых заявок нет' : 'Заявок за этот период нет', DL.st.wf === 'new' ? 'Когда агент расскажет в отчёте после визита, что хочет клиент, заявка появится здесь.' : 'Агенты ещё не приносили заявок клиентов.');
    const by = new Map(); for (const w of rows) { const k = w.agent || '—'; by.set(k, [...(by.get(k) || []), w]); }
    const sumLine = DL.st.wf === 'all' ? `<p class="mut dl-p">Всего ${rows.length}: одобрено ${rows.filter(w => w.status === 'ok').length}, отказано ${rows.filter(w => w.status === 'no').length}, ждут ${rows.filter(w => w.status === 'new').length}.</p>` : '';
    return head + sumLine + [...by].map(([a, l]) => `<section class="dl-s"><h3>${esc(a)} — ${l.length}</h3>${l.map(w => DL.wantCard(w, false)).join('')}</section>`).join('');
  },
  async decide(id, ok, el) {
    const box = el.closest('.dl-w'), price = box?.querySelector('[data-wp]')?.value, ans = box?.querySelector('[data-wa]')?.value || '';
    const { error } = await DL.sb().rpc('want_decide', { p_id: +id, p_ok: ok, p_answer: ans.trim(), p_price: ok && price !== '' && Number(price) >= 0 ? Number(price) : null });
    if (error) throw new Error(DL.isNoSql(error) ? 'Сначала включите SQL (кнопка вверху)' : error.message || String(error));
  },

  // ───── 📅 итог периода (16–15) ─────
  async loadPeriod() {
    if (typeof CRMLocal !== 'undefined' && CRMLocal.ready) await CRMLocal.ready;
    const sb = DL.sb(), f = DL.st.from || DL.periodFrom(), e = DL.periodEnd(f);
    const [rep, wants, dash] = await Promise.all([
      sb.from('team_day_reports').select('user_id,agent,day,data').gte('day', f).lte('day', e).order('day').limit(5000),
      DL.wantsOf([f, e]),
      typeof PAY !== 'undefined' ? PAY.dash(f).catch(() => null) : null]);
    if (rep.error) { DL.rows = []; if (DL.isNoSql(rep.error)) { DL.noSql = true; DL.err = ''; } else DL.err = 'Не удалось загрузить: ' + (rep.error.message || rep.error); return; }
    let specs = [];
    try { if (typeof INVO !== 'undefined') specs = INVO.list().filter(r => INVO.isSpec(r) && r.d >= f && r.d <= e); } catch (x) { console.warn('specs', x); }
    DL.noSql = false; DL.err = '';
    DL.P = { from: f, end: e, dash, days: [...new Set((rep.data || []).map(r => r.day))].sort() };
    DL.rows = DL.aggregate(rep.data || [], wants, dash?.d?.agents || [], specs);
  },
  key: s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(),
  aggregate(reps, wants, money, specs) {
    const by = new Map();
    const get = (name, uid) => { const k = DL.key(name); let a = by.get(k); if (!a) { a = { agent: name, user_id: uid || '', days: 0, visited: 0, planned: 0, skipped: 0, reports: 0, no_report: 0, sGot: 0, sN: 0, orders_n: 0, promised: 0, wDays: 0, w: 0, wOk: 0, wNo: 0, wNew: 0, wl: [], specs: [], why: new Map(), problems: [], money: null, dlist: [] }; by.set(k, a); } if (uid && !a.user_id) a.user_id = uid; return a; };
    for (const r of reps) {
      const t = r.data?.totals || {}, a = get(r.agent, r.user_id);
      if ((t.visited || 0) > 0 || (t.orders || 0) > 0) a.days++;
      a.visited += t.visited || 0; a.planned += t.planned || 0; a.skipped += t.skipped || 0; a.reports += t.reports || 0; a.no_report += t.no_report || 0;
      if (t.score != null && t.reports) { a.sGot += t.score * t.reports; a.sN += t.reports; }
      a.orders_n += t.orders_n || 0; a.promised += t.promised || 0; a.wDays += t.wants || 0;
      a.dlist.push({ day: r.day, v: t.visited || 0, p: t.planned, w: t.wants || 0, nr: t.no_report || 0, o: t.orders || 0, pd: t.paid || 0 });
      for (const c of r.data?.clients || []) { const o = c.report?.order; if (o?.made === false && o.why_not) { const k = o.why_not.toLowerCase().slice(0, 90); a.why.set(k, (a.why.get(k) || 0) + 1); } }
      for (const p of [...(r.data?.problems || []), ...(r.data?.requests || [])]) if (a.problems.length < 30) a.problems.push(`${UI.dm(r.day)} ${p}`);
    }
    for (const w of wants) { const a = get(w.agent, w.user_id); a.w++; a.wl.push(w); if (w.status === 'ok') a.wOk++; else if (w.status === 'no') a.wNo++; else a.wNew++; }
    for (const m of money) if (m.agent && m.agent !== 'Без агента') get(m.agent).money = m;
    for (const sp of specs) if (sp.agent) get(sp.agent).specs.push(sp);
    return [...by.values()].map(a => ({ ...a, score: a.sN ? Math.round(a.sGot / a.sN) : null, need: a.days * DL.WANTS, wClients: Math.max(a.wDays, new Set(a.wl.map(w => w.day + '|' + w.client)).size) }))
      .sort((x, y) => (y.money?.sold || 0) - (x.money?.sold || 0) || x.agent.localeCompare(y.agent));
  },
  pace() { const P = DL.P; if (!P) return 1; const t = DL.today(); if (t > P.end) return 1; const all = (Date.parse(P.end) - Date.parse(P.from)) / 864e5 + 1, gone = (Date.parse(t) - Date.parse(P.from)) / 864e5 + 1; return Math.min(1, Math.max(0, gone / all)); },
  pct: (x, y) => (y > 0 ? Math.round(x / y * 100) : null),
  weak(a) {
    const out = [], m = a.money, pace = DL.pace();
    if (m?.plan > 0) { const p = DL.pct(m.sold, m.plan); if (p < Math.round(pace * 100) - 10) out.push(`Продажи ${p}% плана, а прошло ${Math.round(pace * 100)}% периода`); }
    if (m?.pool > 0) { const p = DL.pct(m.paid, m.pool); if (p < Math.round(pace * 100) - 10) out.push(`Сбор ${p}% от суммы к сбору (${DL.m(m.paid)} из ${DL.m(m.pool)})`); }
    if (a.days && a.wClients < a.need) out.push(`Заявки клиентов: ${a.wClients} из ${a.need} нужных (${DL.WANTS} в день) — мало узнаёт, что хотят клиенты`);
    if (a.planned && a.skipped / a.planned > 0.1) out.push(`Пропустил ${a.skipped} из ${a.planned} клиентов маршрута (${DL.pct(a.skipped, a.planned)}%)`);
    if (a.no_report) out.push(`${a.no_report} ${UI.plural(a.no_report, 'визит', 'визита', 'визитов')} без отчёта`);
    if (a.score != null && a.score < 80) out.push(`Полнота отчётов ${a.score}% — отвечает не на все вопросы`);
    if (a.visited && a.orders_n / a.visited < 0.25) out.push(`Заказ только у ${a.orders_n} из ${a.visited} посещений (${DL.pct(a.orders_n, a.visited)}%)`);
    return out;
  },
  periodHead() {
    const P = DL.P, list = DL.periods(), f = P?.from || DL.st.from || DL.periodFrom();
    const dash = P?.dash, money = dash ? `деньги — LINKO ${dash.final ? 'за весь период (окончательно)' : 'на ' + UI.dm(dash.at)}` : 'цифр LINKO за этот период нет';
    const work = []; if (P) for (let d = P.from; d <= P.end && d < DL.today(); d = DL.add(d, 1)) if (DL.wd(d) !== 0) work.push(d);
    const miss = work.filter(d => !P.days.includes(d) && d >= '2026-12-01');
    return `<div class="dl-bar"><label class="mut">Период <select id="dlPer">${list.map(x => `<option value="${x}"${x === f ? ' selected' : ''}>${esc(DL.periodLabel(x))}</option>`).join('')}</select></label>
      <span class="mut">${money} · отчёты за день: ${P ? P.days.length : 0} из ${work.length} рабочих дней</span>
      ${miss.length ? `<button class="btn gray" type="button" id="dlMiss" data-days="${miss.join(',')}">⚙️ Собрать недостающие дни (${miss.length})</button>` : ''}</div>`;
  },
  periodAll(rows) {
    if (!rows.length) return UI.empty('За этот период данных нет', 'Отчёты за день собираются каждое утро в 9:00.');
    const T = rows.reduce((s, a) => { const m = a.money || {}; s.plan += m.plan || 0; s.sold += m.sold || 0; s.paid += m.paid || 0; s.w += a.wClients; s.need += a.need; s.ok += a.wOk; s.v += a.visited; return s; }, { plan: 0, sold: 0, paid: 0, w: 0, need: 0, ok: 0, v: 0 });
    return `<div class="dl-tiles"><div class="dl-t"><small>Продано</small><b>${DL.m(T.sold)}</b>${T.plan ? `<span>${DL.pct(T.sold, T.plan)}% плана ${DL.m(T.plan)}</span>` : ''}</div><div class="dl-t"><small>Собрано</small><b>${DL.m(T.paid)}</b></div>
      <div class="dl-t"><small>Визитов</small><b>${T.v}</b></div><div class="dl-t ${T.w < T.need ? 'crit' : 'good'}"><small>Заявки клиентов</small><b>${T.w} <i>из ${T.need}</i></b><span>одобрено ${T.ok}</span></div></div>
      <div class="tscroll dl-s"><table class="dl-tab"><thead><tr><th>Агент</th><th>План</th><th>Продано</th><th>%</th><th>Возврат</th><th>Собрано</th><th>Дней</th><th>Визиты</th><th>Пропустил</th><th>Без отчёта</th><th>Полнота</th><th>Заявки</th><th>Одобрено</th><th>Спецпредл.</th><th>Слабых мест</th></tr></thead><tbody>
      ${rows.map(a => { const m = a.money || {}, p = DL.pct(m.sold, m.plan), wk = DL.weak(a).length; return `<tr data-ag="${esc(a.agent)}"><th><a href="#" data-ag="${esc(a.agent)}">${esc(a.agent)}</a></th><td>${m.plan ? DL.m(m.plan) : '—'}</td><td>${m.sold != null ? DL.m(m.sold) : '—'}</td><td>${p == null ? '' : p + '%'}</td><td>${m.ret ? DL.m(m.ret) : ''}</td><td>${m.paid != null ? DL.m(m.paid) : '—'}</td>
        <td>${a.days}</td><td>${a.visited}${a.days ? ` <span class="mut">(${Math.round(a.visited / a.days * 10) / 10}/день)</span>` : ''}</td><td class="${a.skipped ? 'dl-red' : ''}">${a.skipped || ''}</td><td class="${a.no_report ? 'dl-red' : ''}">${a.no_report || ''}</td><td>${a.score == null ? '—' : a.score + '%'}</td>
        <td class="${a.wClients < a.need ? 'dl-red' : ''}">${a.wClients} / ${a.need}</td><td>${a.wOk || ''}</td><td>${a.specs.length || ''}</td><td class="${wk ? 'dl-red' : ''}">${wk || '✓'}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  },
  periodOne(a) {
    const m = a.money || {}, P = DL.P, weak = DL.weak(a), why = [...a.why].sort((x, y) => y[1] - x[1]).slice(0, 5);
    const tile = (l, v, sub = '', tone = '') => `<div class="dl-t ${tone}"><small>${l}</small><b>${v}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
    const sec = (title, html) => (html ? `<section class="dl-s"><h3>${title}</h3>${html}</section>` : '');
    const p = DL.pct(m.sold, m.plan);
    return `<div class="dl-ah"><h3>${esc(a.agent)}</h3><span class="mut">Итог периода ${esc(DL.periodLabel(P.from))}</span></div>
      <div class="dl-tiles">${tile('Продано', m.sold != null ? DL.m(m.sold) : '—', m.plan ? `${p}% плана ${DL.m(m.plan)}` : 'план не задан', m.plan ? (p >= Math.round(DL.pace() * 100) ? 'good' : 'crit') : '')}
        ${tile('Возврат', m.ret != null ? DL.m(m.ret) : '—')}${tile('Собрано', m.paid != null ? DL.m(m.paid) : '—', m.pool ? `${DL.pct(m.paid, m.pool)}% от ${DL.m(m.pool)}` : '')}
        ${tile('Рабочих дней', a.days)}${tile('Визиты', a.visited, a.days ? `${Math.round(a.visited / a.days * 10) / 10} в день${a.skipped ? ` · пропустил ${a.skipped}` : ''}` : '', a.skipped ? 'warn' : '')}
        ${tile('Заказы', a.orders_n, a.visited ? `у ${DL.pct(a.orders_n, a.visited)}% посещений` : '')}
        ${tile('Заявки клиентов', `${a.wClients} <i>из ${a.need}</i>`, `одобрено ${a.wOk} · отказано ${a.wNo}${a.wNew ? ` · ждут ${a.wNew}` : ''}`, a.wClients >= a.need ? 'good' : 'crit')}
        ${tile('Спецпредложения', a.specs.length, a.specs.length ? DL.m(a.specs.reduce((s, x) => s + (x.s || 0), 0)) : 'разовых договоров нет')}
        ${tile('Полнота отчётов', a.score == null ? '—' : a.score + '%', a.no_report ? `без отчёта ${a.no_report}` : '', a.score == null ? '' : a.score >= 90 ? 'good' : a.score >= 80 ? 'warn' : 'crit')}
        ${m.akb != null ? tile('Активных клиентов', `${m.akb}${m.okb ? ` <i>из ${m.okb}</i>` : ''}`) : ''}</div>
      ${sec('⚠️ Слабые места — что исправить', weak.length ? `<ul class="dl-ul">${weak.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="dl-p">Явных слабых мест нет 👍</p>')}
      ${sec('Почему клиенты не заказывали (со слов агента)', why.length ? `<ul class="dl-ul">${why.map(([k, c]) => `<li>${esc(k)}${c > 1 ? ` <b>× ${c}</b>` : ''}</li>`).join('')}</ul>` : '')}
      ${sec(`⭐ Заявки клиентов (${a.wl.length})`, a.wl.length ? a.wl.map(w => DL.wantCard(w, false)).join('') : '')}
      ${sec(`Спецпредложения (${a.specs.length})`, a.specs.length ? `<ul class="dl-ul">${a.specs.map(x => `<li>${UI.dm(x.d)} <b>${esc(x.client)}</b> — ${DL.m(x.s)}</li>`).join('')}</ul>` : '')}
      ${sec('По дням', a.dlist.length ? `<div class="tscroll"><table class="dl-tab"><thead><tr><th>День</th><th>Визиты</th><th>Без отчёта</th><th>Заявки</th><th>Заказы</th><th>Оплаты</th></tr></thead><tbody>${a.dlist.map(d => `<tr><td>${UI.dm(d.day)}</td><td>${d.v}${d.p != null ? ' / ' + d.p : ''}</td><td class="${d.nr ? 'dl-red' : ''}">${d.nr || ''}</td><td class="${d.w < DL.WANTS ? 'dl-red' : ''}">${d.w}</td><td>${DL.m(d.o)}</td><td>${DL.m(d.pd)}</td></tr>`).join('')}</tbody></table></div>` : '')}
      ${sec('Проблемы и просьбы', a.problems.length ? `<ul class="dl-ul">${a.problems.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '')}
      <section class="dl-s"><div class="bar"><a class="btn" href="#/leaders">🎯 Поставить план на следующий период</a><button class="btn gray" type="button" data-copy="${esc(a.agent)}">📋 Скопировать итог для агента</button></div></section>`;
  },
  copyText(a) {
    const m = a.money || {}, P = DL.P, L = [`Итог периода ${DL.periodLabel(P.from)} — ${a.agent}`];
    if (m.sold != null) L.push(`Продано: ${DL.m(m.sold)}${m.plan ? ` (${DL.pct(m.sold, m.plan)}% плана ${DL.m(m.plan)})` : ''}${m.ret ? `, возврат ${DL.m(m.ret)}` : ''}`);
    if (m.paid != null) L.push(`Собрано: ${DL.m(m.paid)}`);
    L.push(`Рабочих дней: ${a.days}, визитов: ${a.visited}${a.skipped ? `, пропущено из маршрута: ${a.skipped}` : ''}, заказов: ${a.orders_n}`);
    L.push(`Заявки клиентов: ${a.wClients} из ${a.need} (одобрено ${a.wOk}), спецпредложений: ${a.specs.length}`);
    if (a.score != null) L.push(`Полнота отчётов: ${a.score}%`);
    const w = DL.weak(a); if (w.length) L.push('', 'Что исправить:', ...w.map(x => '• ' + x));
    return L.join('\n');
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
  if (['plan', 'report', 'wants', 'period'].includes(P.tab)) { DL.st.tab = P.tab; DL.st.day = ''; }
  if (!DL.st.day) DL.st.day = DL.st.tab === 'plan' ? DL.today() : DL.lastWork();
  el.innerHTML = `<div class="dl">
    <div class="page-head"><div><h2>Отчёт и план</h2><div class="sub" id="dlSub"></div></div>
      <div class="actions"><button class="btn gray" id="dlRe" type="button" title="Обновить">🔄</button><button class="btn gray" id="dlBuild" type="button" title="Собрать отчёт за этот день заново">⚙️ Пересобрать</button></div></div>
    <div class="dl-bar"><div class="kb-filt dl-tabs"><button type="button" class="kb-fb" data-tab="report">📋 Отчёт за день</button><button type="button" class="kb-fb" data-tab="plan">🗺 План на день</button><button type="button" class="kb-fb" data-tab="wants">⭐ Заявки</button><button type="button" class="kb-fb" data-tab="period">📅 Итог периода</button></div>
      <div class="dl-day"><button type="button" data-d="-1" aria-label="Предыдущий день">‹</button><input type="date" id="dlDay" aria-label="День"><button type="button" data-d="1" aria-label="Следующий день">›</button></div></div>
    <div id="dlMsg"></div><div id="dlAg"></div><div id="dlBody"><div class="soon">Загрузка…</div></div></div>`;
  const root = $('.dl', el), body = $('#dlBody', root);
  const draw = () => {
    const tab = DL.st.tab, rows = DL.rows;
    root.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    const dayTab = tab === 'report' || tab === 'plan';
    $('.dl-day', root).hidden = !dayTab;
    const inp = $('#dlDay', root); inp.value = DL.st.day; inp.max = DL.today();
    root.querySelector('[data-d="1"]').disabled = DL.st.day >= DL.today();
    $('#dlBuild', root).hidden = tab !== 'report' || DL.noSql || DL.st.day >= DL.today();
    $('#dlSub', root).textContent = tab === 'report' ? `Готовый отчёт о рабочем дне — к 9:00 каждое утро · ${DL.dl(DL.st.day)}` : tab === 'plan' ? `План, который агенты получили в 8:50 в ассистенте · ${DL.dl(DL.st.day)}`
      : tab === 'wants' ? `Что хотят клиенты: товар, сколько, по какой цене — минимум ${DL.WANTS} в день от каждого агента. Решение сразу уходит агенту в JUMAVOY.`
        : 'Всё, что агент сделал за период 16–15: деньги из LINKO, визиты, отчёты, заявки, спецпредложения и слабые места — для зарплаты и плана на следующий период.';
    $('#dlMsg', root).innerHTML = DL.noSql ? `<div class="panel kb-warn"><b>Нужно один раз включить.</b> Supabase → SQL Editor → вставьте SQL → Run (этот же SQL включает «На проверке»).
        <div class="bar" style="margin-top:8px"><button class="btn" id="dlSql" type="button">📋 Скопировать SQL</button><a class="btn gray" href="https://supabase.com/dashboard/project/oxchgcfyzszemqlvdjjr/sql/new" target="_blank" rel="noopener">Открыть SQL Editor</a></div></div>`
      : DL.err ? `<div class="panel kb-warn">${esc(DL.err)}</div>` : '';
    const idOf = r => (tab === 'period' ? r.agent : r.user_id);
    if (DL.st.agent && !rows.some(r => idOf(r) === DL.st.agent)) DL.st.agent = '';
    $('#dlAg', root).innerHTML = rows.length > 1 && tab !== 'wants' ? `<div class="dl-ags"><button type="button" class="dl-ag${!DL.st.agent ? ' on' : ''}" data-ag="">Все агенты</button>${rows.map(r => `<button type="button" class="dl-ag${DL.st.agent === idOf(r) ? ' on' : ''}" data-ag="${esc(idOf(r))}">${esc(DL.first(r.agent))}</button>`).join('')}</div>` : '';
    if (DL.noSql) { body.innerHTML = ''; return; }
    if (tab === 'wants') { body.innerHTML = DL.wantsPage(rows); return; }
    if (tab === 'period') { const one = rows.find(r => r.agent === DL.st.agent) || (rows.length === 1 ? rows[0] : null); body.innerHTML = DL.periodHead() + (one ? DL.periodOne(one) : DL.periodAll(rows)); return; }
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
    if ((t.tagName === 'A' && t.dataset.ag !== undefined) || t.tagName === 'TR') ev.preventDefault();
    if (t.dataset.tab) { if (DL.st.tab !== t.dataset.tab) { DL.st.tab = t.dataset.tab; DL.st.day = t.dataset.tab === 'plan' ? DL.today() : DL.lastWork(); DL.st.raw = false; DL.st.agent = ''; body.innerHTML = '<div class="soon">Загрузка…</div>'; await reload(); } return; }
    if (t.dataset.wf) { DL.st.wf = t.dataset.wf; body.innerHTML = '<div class="soon">Загрузка…</div>'; await reload(); return; }
    if (t.dataset.wredo) { DL.st.redo = +t.dataset.wredo; draw(); return; }
    if (t.dataset.wok || t.dataset.wno) {
      t.disabled = true;
      try { await DL.decide(t.dataset.wok || t.dataset.wno, !!t.dataset.wok, t); DL.st.redo = 0; toast(t.dataset.wok ? 'Одобрено — агенту придёт сообщение в JUMAVOY' : 'Отказано — агенту придёт ответ в JUMAVOY'); await reload(); }
      catch (e) { toast('Не удалось: ' + (e.message || e)); t.disabled = false; }
      return;
    }
    if (t.dataset.copy) { const a = DL.rows.find(r => r.agent === t.dataset.copy); try { await navigator.clipboard.writeText(DL.copyText(a)); toast('Итог скопирован — отправьте агенту'); } catch { toast('Не удалось скопировать'); } return; }
    if (t.id === 'dlMiss') {
      const days = t.dataset.days.split(','), keep = DL.st.day; t.disabled = true; let ok = 0;
      for (const d of days) { t.textContent = `⚙️ Собираю ${UI.dm(d)}… (${ok}/${days.length})`; DL.st.day = d; try { await DL.rebuild(); ok++; } catch (e) { console.warn('rebuild', d, e); } }
      DL.st.day = keep; toast(`Собрано дней: ${ok} из ${days.length}`); await reload(); return;
    }
    if (t.dataset.d) { const d = DL.add(DL.st.day, +t.dataset.d); if (d <= DL.today()) { DL.st.day = d; await reload(); } return; }
    if (t.dataset.ag !== undefined) { DL.st.agent = t.dataset.ag; draw(); window.scrollTo(0, 0); return; }
    if (t.dataset.raw) { DL.st.raw = !DL.st.raw; draw(); return; }
    if (t.id === 'dlRe') { t.disabled = true; await reload(); t.disabled = false; return; }
    if (t.id === 'dlSql') {
      try { const parts = await Promise.all(DL.SQL.map(async u => (await fetch(u, { cache: 'no-cache' })).text())); await navigator.clipboard.writeText(parts.join('\n\n')); toast('SQL скопирован — вставьте в SQL Editor и нажмите Run'); }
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
  root.addEventListener('change', async ev => { if (ev.target.id === 'dlPer') { DL.st.from = ev.target.value; DL.st.agent = ''; body.innerHTML = '<div class="soon">Загрузка…</div>'; await reload(); } });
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
.dl-w{border-top:1px solid var(--line);padding:10px 0;display:flex;flex-direction:column;gap:6px}.dl-w:first-of-type{border-top:0}
.dl-wh{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:14.5px}.dl-wp{font-size:14px;line-height:1.45}
.dl-wd{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.dl-wd label{display:inline-flex;gap:6px;align-items:center;font-size:13px;color:var(--text-2)}
.dl-wd input{border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--text);padding:8px 10px;font:inherit;min-height:40px}.dl-wd input[data-wp]{width:100px}.dl-wd input[data-wa]{flex:1;min-width:200px}
.dl-raw{white-space:pre-wrap;background:var(--card-2);border-radius:10px;padding:10px 12px;font:13px/1.5 ui-monospace,monospace;margin:10px 0 0;max-height:520px;overflow:auto}
@media (max-width:640px){.dl-r{grid-template-columns:1fr;gap:0}.dl-mn{margin-left:0;flex-basis:100%}.dl-cb{padding-left:6px}}`;
  document.head.appendChild(s);
};

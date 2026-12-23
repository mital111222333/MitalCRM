// «Отчёты агентов» (#/agentday, Клиенты → Отчёты агентов; 19.12.2026, владелец): рабочий день агента в JUMAVOY глазами руководителя.
//   1. «Ждут вас» — отчёты о визитах, которые агент прочитал и подтвердил: с кем говорил, договорённости, заказ, оплата и цены
//      магазина. Одна кнопка подтверждает всё сразу: сведения — в «Базу клиентов», конкуренты — в «Конкуренты». «Исправить» (21.12) —
//      руководитель правит сам, агенту ничего не возвращается (team-bot?act=vedit); «Подтверждённые» правятся так же, вместе с базой.
//      Подозрительное видно сразу («Проверьте», adcheck.js), «подтвердить все» такие отчёты пропускает.
//      Голосовые агента слушаются прямо в карточке (reports.js: RPT.playVoice). «Старое и фото» — прежняя страница «На проверке».
//   2. «Цены в магазинах» — почём клиент ПОКУПАЕТ и почём ПРОДАЁТ каждое масло, конкурентов и наше: наценка, сравнение с нами, история.
//   3. «Дни агентов» — итог каждого дня: начал, закончил, кого посетил, подтвердил ли.
// Пишет team-bot (jumavoy, flow.ts); решения — функции базы visit_review / shift_review. SQL: 20261219000001_agent_day.sql
window.EXT_PAGES = window.EXT_PAGES || {};

const AD = {
  SQL: 'supabase/migrations/20261219000001_agent_day.sql',
  st: { tab: 'ok', agent: '', q: '', ours: false },
  rows: [], done: [], prices: [], shifts: [], noSql: false, err: '', ver: 0,
  sb: () => window.AUTH?.sb || null,
  isNoSql: e => /client_prices|team_shifts|owner_state|visit_review|42P01|42703|42883|PGRST20[0-9]|schema cache|does not exist/i.test(String(e?.message || '') + String(e?.code || '')),
  params() { const i = location.hash.indexOf('?'); return Object.fromEntries(new URLSearchParams(i < 0 ? '' : location.hash.slice(i + 1))); },
  hm: t => (t ? new Date(t).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }) : ''),
  ago: n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() - n * 864e5),
  first: s => String(s || '').split(/\s+/)[0],
  money: (v, c) => (v == null || v === '' ? '—' : c === 'UZS' ? UI.fmt0(Math.round(+v)) + ' сум' : '$' + UI.fmt0(+v)),
  name: p => [p.brand, p.product, p.pack].filter(Boolean).join(' '),
  norm: s => String(s || '').toLowerCase().replace(/[ʻʼ'’`‘]/g, ''),
  // the shop's mark-up — only when both prices are in one currency (nothing is converted behind the reader's back)
  mark: p => (p.buy > 0 && p.sell > 0 && p.currency === p.sell_currency ? Math.round((p.sell / p.buy - 1) * 100) : null),
  // all rows of a query, page by page (the server gives at most 1000 at once)
  async all(make, max = 10000) {
    const out = [];
    for (let i = 0; i < max; i += 1000) { const { data, error } = await make().range(i, i + 999); if (error) throw error; out.push(...(data || [])); if ((data || []).length < 1000) break; }
    return out;
  },
  VSEL: 'id,agent,user_id,day,client,crm_client,planned,started_at,ended_at,minutes,facts,data,transcript,agent_ok_at,owner_state,owner_note,voices',
  DONE_DAYS: 14, EVERY: 60000,
  // quiet (the check every minute): a failure changes nothing on the screen; an answer older than your own decision is dropped
  async pull(quiet) {
    const sb = AD.sb(), ver = AD.ver; if (!sb) { if (!quiet) AD.err = 'Войдите в CRM своим логином'; return false; }
    if (!quiet) { AD.err = ''; AD.noSql = false; }
    try {
      const [wait, done, shifts, prices] = await Promise.all([
        AD.all(() => sb.from('team_visit_reports').select(AD.VSEL).eq('owner_state', 'new').order('agent_ok_at', { ascending: false }).order('id')),
        AD.all(() => sb.from('team_visit_reports').select(AD.VSEL).eq('owner_state', 'ok').gte('day', AD.ago(AD.DONE_DAYS)).order('owner_at', { ascending: false }).order('id')),
        AD.all(() => sb.from('team_shifts').select('*').gte('day', AD.ago(30)).order('day', { ascending: false }).order('id')),
        AD.all(() => sb.from('client_prices').select('*').neq('status', 'no').order('day', { ascending: false }).order('id', { ascending: false }))]);
      if (quiet && ver !== AD.ver) return false;
      AD.rows = wait; AD.done = done; AD.shifts = shifts; AD.prices = prices; AD.err = ''; AD.noSql = false; return true;
    } catch (e) { if (quiet) return false; if (AD.isNoSql(e)) AD.noSql = true; else AD.err = 'Не удалось загрузить: ' + (e.message || e); }
  },
  async decide(id, ok, note = '') {
    const { data, error } = await AD.sb().rpc('visit_review', { p_id: id, p_ok: ok, p_note: note }); if (error) throw error;
    const was = AD.rows.find(r => r.id === id); AD.rows = AD.rows.filter(r => r.id !== id); if (ok && was) AD.done.unshift({ ...was, owner_state: 'ok' });
    if (ok) AD.prices.forEach(p => { if (p.report_id === id) p.status = 'ok'; }); else AD.prices = AD.prices.filter(p => p.report_id !== id || p.status !== 'new');
    AD.stale(); return data;
  },
  // the base pages and the counters read their tables again
  stale() { AD.ver++; if (typeof RV !== 'undefined') RV.loaded = false; if (typeof KB !== 'undefined') KB.loaded = false; if (typeof REV !== 'undefined') REV.n = null; },
  // the owner's own correction: the bot function rebuilds everything the report brings into the base
  async save(id, data, dossier, client) {
    const sb = AD.sb(), { data: { session } } = await sb.auth.getSession(); if (!session) throw new Error('Войдите в CRM');
    const r = await fetch(`${sb.supabaseUrl || 'https://oxchgcfyzszemqlvdjjr.supabase.co'}/functions/v1/team-bot?act=vedit`, { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ id, data, ...(dossier == null ? {} : { dossier }), ...(client ? { client } : {}) }) });
    const j = await r.json().catch(() => ({})); AD.stale(); if (!r.ok || !j.ok) throw new Error(j.error || 'сервер не ответил'); return j;
  },
  // ── 21.12 «Что выучил помощник»: the spellings he took from the corrections (team_words; team-bot learn.ts); wrong ones are removed here ──
  async learnt() {
    const sb = AD.sb(), { data: { session } } = await sb.auth.getSession(), me = session?.user?.id;
    const load = async () => { const { data, error } = await sb.from('team_words').select('id,kind,wrong,good,client,created_at').eq('owner_id', me).order('id', { ascending: false }).limit(200); if (error) throw error; return data || []; };
    let list = await load();
    const m = modal(`<h3>Что выучил помощник</h3><p class="mut">Когда вы исправляете марку или класс масла в отчёте, помощник запоминает это и дальше пишет правильно в отчётах всех ваших агентов. Если он запомнил лишнее, уберите строку.</p><div id="adWl"></div>
      <h4>Добавить самому</h4><div class="ad-wa"><label>Он пишет<input id="adWw" maxlength="80" placeholder="Cortex"></label><label>Правильно<input id="adWg" maxlength="80" placeholder="Kortex"></label><button class="btn" type="button" id="adWadd">Запомнить</button></div>
      <p class="neg" id="adErr" role="alert"></p><div class="bar"><span class="spacer"></span><button class="btn gray" id="adX" type="button">Закрыть</button></div>`);
    m.el.classList.add('ad-modal', 'ad-wm'); $('#adX', m.el).onclick = m.close;
    const draw = () => { $('#adWl', m.el).innerHTML = list.map(w => `<div class="ad-w"><div><s>${esc(w.wrong)}</s> → <b>${esc(w.good)}</b><small>${w.kind === 'hint' ? 'подсказка: решает по голосу агента' : 'исправляет всегда'}${w.client ? ' · из отчёта ' + esc(w.client) : ''} · ${UI.dateRu(String(w.created_at).slice(0, 10))}</small></div><button class="btn gray" type="button" data-wdel="${w.id}" aria-label="Убрать ${esc(w.wrong)}">Убрать</button></div>`).join('') || '<p class="mut">Пока пусто. Исправьте марку в любом отчёте, и она появится здесь.</p>'; };
    const act = async (b, fn) => { b.disabled = true; $('#adErr', m.el).textContent = ''; try { await fn(); list = await load(); draw(); } catch (e) { $('#adErr', m.el).textContent = 'Не удалось: ' + (e.message || e); } b.disabled = false; };
    const run = async q => { const { error } = await q; if (error) throw error; };
    m.el.addEventListener('click', e => {
      const d = e.target.closest('[data-wdel]'); if (d) return act(d, () => run(sb.from('team_words').delete().eq('id', +d.dataset.wdel)));
      if (e.target.id !== 'adWadd') return;
      const W = $('#adWw', m.el), G = $('#adWg', m.el), wrong = W.value.trim().replace(/\s+/g, ' '), good = G.value.trim().replace(/\s+/g, ' ');
      if (wrong.length < 3 || good.length < 2 || wrong.toLowerCase() === good.toLowerCase()) { $('#adErr', m.el).textContent = 'Напишите оба слова: как он пишет (от 3 букв) и как правильно.'; return; }
      act(e.target, async () => { for (const x of list.filter(w => [wrong, good].some(y => y.toLowerCase() === w.wrong.toLowerCase()))) await run(sb.from('team_words').delete().eq('id', x.id)); await run(sb.from('team_words').insert({ kind: 'word', wrong, good })); W.value = G.value = ''; W.focus(); });
    });
    draw();
  },
  // the current price of every oil of every shop: the newest day wins; a price not told that day stays from before; «was» — the last change
  current(rows) {
    const by = new Map();
    for (const r of [...rows].sort((a, b) => String(b.day).localeCompare(String(a.day)) || b.id - a.id)) {
      const k = AD.norm(r.client) + '|' + r.pkey, e = by.get(k), x = { ...r, buy: r.buy == null ? null : +r.buy, sell: r.sell == null ? null : +r.sell };
      if (!e) { by.set(k, { ...x, was: null }); continue; }
      if (e.buy == null && x.buy != null) { e.buy = x.buy; e.currency = x.currency; e.buyDay = x.day; if (!e.vs) e.vs = x.vs; }
      if (e.sell == null && x.sell != null) { e.sell = x.sell; e.sell_currency = x.sell_currency; e.sellDay = x.day; }
      if (!e.was && ((x.buy != null && x.buy !== e.buy) || (x.sell != null && x.sell !== e.sell))) e.was = x;
    }
    return [...by.values()];
  },
  vsText(p) {
    const v = p.vs; if (!v) return '';
    if (p.ours) return v.price != null ? `прайс ${AD.money(v.price, 'USD')}${p.per === 'l' ? '/л' : ''}` : '';
    if (v.pct == null) return '';
    return `<span class="${v.pct > 0 ? 'pos' : v.pct < 0 ? 'neg' : ''}">${v.pct > 0 ? `наше дешевле на ${v.pct}%` : v.pct < 0 ? `наше дороже на ${-v.pct}%` : 'цена та же'}</span><small>${esc(v.ours)}: ${UI.fmt0(v.our_l)} против ${UI.fmt0(v.rival_l)} сум/л</small>`;
  },
  // one table for every place a price is shown; who — the first column is the shop (else the oil)
  table(list, who = false) {
    const u = p => (p.per === 'l' ? '/л' : '');
    return `<div class="ad-tw"><table class="ad-t"><thead><tr><th>${who ? 'Магазин' : 'Масло'}</th><th class="n">Закупка</th><th class="n">Продажа</th><th class="n">Наценка</th><th>Против нас</th><th>Подробно</th></tr></thead><tbody>${list.map(p => {
      const m = AD.mark(p), was = p.was ? `было ${UI.dm(p.was.day)}: ${AD.money(p.was.buy, p.was.currency)} → ${AD.money(p.was.sell, p.was.sell_currency)}` : '';
      return `<tr><td><b>${esc(who ? p.client : AD.name(p))}</b>${p.top ? ' <span title="продаётся лучше всего">🔥</span>' : ''}${p.status === 'new' ? ' <small class="mut">ждёт вас</small>' : ''}</td>
        <td class="n" data-l="Закупка">${AD.money(p.buy, p.currency)}${p.buy != null ? u(p) : ''}</td><td class="n" data-l="Продажа">${AD.money(p.sell, p.sell_currency)}${p.sell != null ? u(p) : ''}</td><td class="n" data-l="Наценка">${m == null ? '—' : m + '%'}</td><td data-l="Против нас">${AD.vsText(p) || '—'}</td>
        <td><small>${[who ? `${esc(AD.first(p.agent))}, ${UI.dm(p.day)}` : p.day ? UI.dm(p.day) : '', p.supplier && `берёт у: ${esc(p.supplier)}`, esc(p.terms || ''), p.stock && `остаток: ${esc(p.stock)}`, was].filter(Boolean).join(' · ')}</small></td></tr>`; }).join('')}</tbody></table></div>`;
  },
  pricesHtml(list) {
    const riv = list.filter(p => !p.ours), our = list.filter(p => p.ours);
    return (riv.length ? `<h5>Конкуренты</h5>${AD.table(riv)}` : '') + (our.length ? `<h5>Наши масла</h5>${AD.table(our)}` : '');
  },
  // the words of a report; used on the card and in the history
  words(r) {
    const d = r.data || {}, o = d.order || {}, p = d.payment || {}, f = (t, v) => (v ? `<div><dt>${t}</dt><dd>${v}</dd></div>` : '');
    const pay = [p.paid != null && `заплатил ${AD.money(p.paid, p.currency)}`, (p.promise_amount != null || p.promise_date) && `обещал ${p.promise_amount != null ? AD.money(p.promise_amount, p.currency) : ''}${p.promise_date ? ' до ' + UI.dm(p.promise_date) : ''}`].filter(Boolean).join(', ');
    return `<dl class="ad-d">${f('С кем', esc(d.contact))}${f('Разговор', esc(d.talk))}${f('Предложил', esc(d.offered))}${f('Ответ клиента', esc(d.answer))}${f('Условия', esc(d.terms))}
      ${f('Клиент хочет', (d.wants || []).map(w => esc([w.product, w.qty].filter(Boolean).join(' — ')) + (w.price != null ? ` по <b>${AD.money(w.price, w.currency)}</b>` : '') + (w.note ? ` <small>(${esc(w.note)})</small>` : '')).join('<br>'))}
      ${f('Заказ', o.made === true ? `есть${o.what ? ': ' + esc(o.what) : ''}${o.sum != null ? ', ' + AD.money(o.sum, o.currency) : ''}` : o.made === false ? `нет${o.why_not ? ': ' + esc(o.why_not) : ''}` : '')}${f('Оплата', esc(pay))}
      ${f('Акции конкурентов', (d.others || []).map(c => esc([c.competitor, c.product, c.note].filter(Boolean).join(' — '))).join('<br>'))}${f('Остаток нашего', esc(d.stock))}${f('Проблемы и просьбы', esc([...(d.problems || []), ...(d.requests || [])].join('; ')))}
      ${f('Дальше', d.next ? esc(d.next) + (d.next_date ? `, ${UI.dm(d.next_date)}` : '') : '')}</dl>`;
  },
  warns: r => (typeof ADC === 'undefined' ? [] : ADC.check(r, AD.prices)),
  // form: a named rival can be put into the table with one click
  warnHtml(r, form = false) {
    const l = AD.warns(r); if (!l.length) return '';
    return `<div class="ad-w8" role="note"><b>Проверьте перед подтверждением</b><ul>${l.map(w => `<li>${esc(w.text)}${form && w.brand ? ` <button class="btn gray" type="button" data-wadd="${esc(w.brand)}">Добавить ${esc(w.brand)} в таблицу</button>` : ''}</li>`).join('')}</ul></div>`.replace('Проверьте перед подтверждением', r.owner_state === 'ok' ? 'Проверьте: отчёт уже в базе' : 'Проверьте перед подтверждением');
  },
  card(r) {
    const pr = AD.prices.filter(p => p.report_id === r.id), miss = +r.data?.miss || 0;
    const ok = r.owner_state === 'ok', fixed = r.data?.owner_edit;
    return `<article class="panel ad-c" data-id="${r.id}" id="adv${r.id}"><div class="ad-h"><div><h4>${esc(r.crm_client || r.client)}</h4><span class="mut">${esc(r.agent)} · ${UI.dateRu(r.day)}, ${AD.hm(r.started_at)}${r.ended_at ? '–' + AD.hm(r.ended_at) : ''}${r.minutes ? `, ${r.minutes} мин` : ''}${r.facts?.debt > 0.5 ? ` · долг ${AD.money(r.facts.debt, 'USD')}` : ''}${r.planned === false ? ' · вне маршрута' : ''}</span></div>${ok || fixed ? `<span class="ad-tag">${[ok && 'в базе', fixed && 'исправлено вами'].filter(Boolean).join(' · ')}</span>` : ''}</div>
      ${AD.voices(r)}${AD.warnHtml(r)}
      ${pr.length ? AD.pricesHtml(pr.map(p => ({ ...p, status: '' }))) : '<p class="mut">Цен в этом отчёте нет.</p>'}${miss ? `<p class="mut">Не узнал цен: ${miss}.</p>` : ''}${AD.words(r)}
      <div class="ad-a">${ok ? '' : `<button class="btn" type="button" data-ok="${r.id}">Подтвердить</button>`}<button class="btn gray" type="button" data-ed="${r.id}">Исправить</button></div></article>`;
  },
  // the agent's own voices; the text only for a report without a single voice (typed, or older than 04.12)
  voices(r) {
    const l = Array.isArray(r.voices) ? r.voices : [], sec = x => { const k = Math.max(0, Math.round(+x || 0)); return Math.floor(k / 60) + ':' + String(k % 60).padStart(2, '0'); };
    if (!l.length) return r.transcript ? `<details><summary>Слова агента (текстом, голосовых нет)</summary><pre class="ad-pre">${esc(r.transcript)}</pre></details>` : '';
    return `<div class="ad-vo"><span class="mut">Голосовые агента</span>${l.map((x, i) => `<button type="button" class="rp-play" data-rpv="vr:${r.id}:${i}" aria-label="Прослушать голосовое ${i + 1}, ${esc(x.t || '')}">▶ <span>${esc(x.t || i + 1)}</span><small>${sec(x.sec)}</small></button>`).join('')}</div>`;
  },
  // the clients of the report's agent, for moving a report written down under the wrong one
  async clientsOf(uid) {
    const { data, error } = await AD.sb().from('agent_cabinets').select('list:data->clients').eq('agent_id', uid).maybeSingle();
    return error || !Array.isArray(data?.list) ? [] : [...new Set(data.list.map(c => c?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  },
  // what the server could not put right by itself after a move
  movedNote(mv) {
    const l = [!mv.old && `Досье «${mv.from}» после этого отчёта уже переписывалось. Откройте этого клиента в «Базе клиентов» и уберите из досье чужие сведения.`, !mv.dossier && `Досье «${mv.to}» не обновилось: помощник не ответил. Цены и сведения перенесены, досье дополнится после следующего визита.`].filter(Boolean);
    if (!l.length) return;
    const m = modal(`<h3>Отчёт перенесён, но проверьте досье</h3>${l.map(x => `<p>${esc(x)}</p>`).join('')}<div class="bar"><span class="spacer"></span><button class="btn" id="adMv" type="button">Понятно</button></div>`); $('#adMv', m.el).onclick = () => m.close();
  },
  // ── «Исправить»: every field of the report; only what was changed is sent ──
  async form(r, after) {
    const d = r.data || {}, o = d.order || {}, p = d.payment || {}, ok = r.owner_state === 'ok', v0 = x => esc(x ?? '');
    let dos = null; const was = r.crm_client || r.client, names = await AD.clientsOf(r.user_id).catch(() => []);
    if (!ok) { const { data } = await AD.sb().from('kb_pending').select('id,row').eq('report_id', r.id).eq('kind', 'dossier').eq('status', 'new').limit(1); dos = data?.[0]?.row?.notes ?? null; }
    const cur = (f, c) => `<select data-p="${f}" aria-label="Валюта"><option value="USD">$</option><option value="UZS" ${c === 'UZS' ? 'selected' : ''}>сум</option></select>`;
    const numb = (f, v, l) => `<input data-p="${f}" type="number" step="0.01" min="0" inputmode="decimal" value="${v0(v)}" aria-label="${l}" placeholder="—">`;
    const prow = (x = {}) => `<div class="ad-pr" data-key="${v0(x.key)}"><label>Марка<input data-p="brand" list="adBr" value="${v0(x.brand)}"></label><label>Масло, класс<input data-p="product" list="adPd" value="${v0(x.product)}" placeholder="10W-40 CI-4"></label><label>Фасовка<input data-p="pack" value="${v0(x.pack)}" placeholder="4L"></label>
      <label>Закупка<span>${numb('buy', x.buy, 'Закупка')}${cur('currency', x.currency)}</span></label><label>Продажа<span>${numb('sell', x.sell, 'Продажа')}${cur('sell_currency', x.sell_currency)}</span></label><label>Цена за<select data-p="per"><option value="pack">упаковку</option><option value="l" ${x.per === 'l' ? 'selected' : ''}>литр</option></select></label>
      <label>Чьё<select data-p="ours"><option value="">конкурент</option><option value="1" ${x.ours ? 'selected' : ''}>наше</option></select></label><button class="btn gray" type="button" data-prdel>Убрать</button></div>`;
    const area = (f, t, v, rows = 2) => `<label class="w">${t}<textarea data-f="${f}" rows="${rows}">${v0(v)}</textarea></label>`, inp = (f, t, v, x = '') => `<label>${t}<input data-f="${f}" value="${v0(v)}" ${x}></label>`;
    const cu = (f, c) => `<label>Валюта<select data-f="${f}"><option value="USD">$</option><option value="UZS" ${c === 'UZS' ? 'selected' : ''}>сум</option></select></label>`, N = 'type="number" step="0.01" min="0" inputmode="decimal"';
    const uniq = f => [...new Set(AD.prices.map(x => x[f]).filter(Boolean))].sort().map(x => `<option value="${esc(x)}">`).join('');
    const m = modal(`<h3>Исправить отчёт</h3><p class="mut">${esc(r.crm_client || r.client)} · ${esc(r.agent)}, ${UI.dateRu(r.day)}. Марку или класс масла достаточно исправить в таблице цен: в тексте отчёта они поменяются сами.</p>${AD.voices(r)}${AD.warnHtml(r, true)}
      <datalist id="adBr">${['Mitanol', 'Golden Booster', 'Liman', 'DELPIN', 'MATTEX', 'ECO FILTER'].map(x => `<option value="${x}">`).join('')}${uniq('brand')}</datalist><datalist id="adPd"><option value="10W-40 CI-4"><option value="10W-40 SL">${uniq('product')}</datalist>
      <datalist id="adCl">${names.map(x => `<option value="${esc(x)}">`).join('')}</datalist><div class="form ad-form"><label class="w">Клиент<input id="adCli" list="adCl" value="${esc(was)}" autocomplete="off" ${names.length ? '' : 'disabled'}></label></div>
      <p class="mut" id="adCln">${names.length ? 'Отчёт не про этого клиента? Сотрите имя и выберите другого.' : 'Список клиентов агента не загрузился, сменить клиента сейчас нельзя.'}</p>
      <h4>Цены в магазине</h4><div id="adPrs">${(d.prices || []).map(prow).join('')}</div><button class="btn gray" type="button" id="adPrAdd">Добавить масло</button>
      <h4>Отчёт</h4><div class="form ad-form">${inp('contact', 'С кем', d.contact)}${inp('stock', 'Остаток нашего', d.stock)}${area('talk', 'Разговор', d.talk, 4)}${area('offered', 'Предложил', d.offered)}${area('answer', 'Ответ клиента', d.answer, 3)}${area('terms', 'Условия', d.terms)}
        <label>Заказ<select data-f="order.made"><option value="">не сказал</option><option value="1" ${o.made === true ? 'selected' : ''}>есть</option><option value="0" ${o.made === false ? 'selected' : ''}>нет</option></select></label>${inp('order.what', 'Что заказал', o.what)}${inp('order.sum', 'Сумма заказа', o.sum, N)}${cu('order.currency', o.currency)}${area('order.why_not', 'Почему нет заказа', o.why_not)}
        ${inp('payment.paid', 'Заплатил', p.paid, N)}${cu('payment.currency', p.currency)}${inp('payment.promise_amount', 'Обещал заплатить', p.promise_amount, N)}${inp('payment.promise_date', 'Обещал до', p.promise_date, 'type="date"')}
        ${area('problems', 'Проблемы (каждая с новой строки)', (d.problems || []).join('\n'))}${area('requests', 'Просьбы (каждая с новой строки)', (d.requests || []).join('\n'))}${inp('next', 'Дальше', d.next)}${inp('next_date', 'Когда', d.next_date, 'type="date"')}${dos != null ? area('dossier', 'Досье клиента: так оно запишется в «Базу клиентов»', dos, 7) : ''}</div>
      <p class="neg" id="adErr" role="alert"></p><div class="bar ad-save"><button class="btn gray" id="adX" type="button">Отмена</button><span class="spacer"></span>${ok ? '<button class="btn" data-sv="1" type="button">Сохранить и исправить в базе</button>' : '<button class="btn gray" data-sv="0" type="button">Сохранить</button><button class="btn" data-sv="1" type="button">Сохранить и подтвердить</button>'}</div>`);
    m.el.classList.add('ad-modal'); m.el.parentNode.onclick = null; // a stray click beside the window must not lose the corrections
    const read = () => {
      const f = {}; m.el.querySelectorAll('[data-f]').forEach(e => { f[e.dataset.f] = e.value.trim(); });
      f.prices = [...m.el.querySelectorAll('.ad-pr')].map(l => { const x = { key: l.dataset.key }; l.querySelectorAll('[data-p]').forEach(e => { x[e.dataset.p] = e.value.trim(); }); return x; }).filter(x => x.brand || x.product);
      return f;
    };
    const cli = $('#adCli', m.el), pick = () => { const v = cli.value.trim(); return cli.disabled || v === was ? '' : names.find(x => x === v) || names.find(x => x.toLowerCase() === v.toLowerCase()) || null; }; // '' — the same, null — no such client
    cli.oninput = () => {
      const to = pick(), box = m.el.querySelector('[data-f="dossier"]')?.closest('label'); if (box) box.hidden = !!to;
      $('#adCln', m.el).textContent = to ? `Отчёт, цены, сведения и досье перейдут к «${to}», у «${was}» они уберутся.` : to === '' ? 'Отчёт не про этого клиента? Сотрите имя и выберите другого.' : 'Выберите клиента из списка.';
    };
    const start = read(), old = new Map((d.prices || []).map(x => [x.key, x]));
    $('#adX', m.el).onclick = () => { if ((JSON.stringify(read()) === JSON.stringify(start) && pick() === '') || confirm('Закрыть без сохранения? Исправления пропадут.')) m.close(); };
    $('#adPrAdd', m.el).onclick = () => { $('#adPrs', m.el).insertAdjacentHTML('beforeend', prow()); $('#adPrs', m.el).lastElementChild.querySelector('input').focus(); };
    m.el.addEventListener('click', async e => {
      if (e.target.closest('[data-prdel]')) { e.target.closest('.ad-pr').remove(); return; }
      const wa = e.target.closest('[data-wadd]'); if (wa) { $('#adPrs', m.el).insertAdjacentHTML('beforeend', prow({ brand: wa.dataset.wadd })); wa.remove(); const n = $('#adPrs', m.el).lastElementChild; n.scrollIntoView({ block: 'center' }); n.querySelector('[data-p="buy"]').focus({ preventScroll: true }); return; }
      const b = e.target.closest('[data-sv]'); if (!b) return;
      const to = pick(); if (to === null) { $('#adErr', m.el).textContent = 'Такого клиента нет у этого агента. Выберите имя из списка.'; cli.focus(); return; }
      const now = read(), out = {}; let dossier = null;
      for (const [k, v] of Object.entries(now)) {
        if (JSON.stringify(v) === JSON.stringify(start[k])) continue;
        if (k === 'dossier') dossier = to ? null : v; else if (k === 'order.made') out[k] = v === '1' ? true : v === '0' ? false : null;
        else if (k === 'problems' || k === 'requests') out[k] = v.split('\n').map(x => x.trim()).filter(Boolean);
        else if (k === 'prices') out[k] = v.map(x => ({ ...(old.get(x.key) || {}), ...x, ours: x.ours === '1', buy: x.buy === '' ? null : +x.buy, sell: x.sell === '' ? null : +x.sell }));
        else out[k] = v;
      }
      const bs = m.el.querySelectorAll('.ad-save button'), go = b.dataset.sv === '1'; bs.forEach(x => { x.disabled = true; }); $('#adErr', m.el).textContent = '';
      let saved = false, learned = [], mv = null; const txt = b.textContent; if (to) b.textContent = 'Переношу…';
      try {
        if (Object.keys(out).length || dossier != null || to) { const j = await AD.save(r.id, out, dossier, to); learned = j.learned || []; mv = j.moved || null; saved = true; }
        if (go && !ok) await AD.decide(r.id, true);
        m.close(); toast(mv ? `Отчёт перенесён: ${mv.to}` : ok ? (saved ? 'Исправлено — в базе тоже' : 'Изменений нет') : go ? 'Подтверждено — сведения и цены в базе' : (saved ? 'Исправлено, отчёт ждёт подтверждения' : 'Изменений нет')); if (learned.length) setTimeout(() => toast('Помощник запомнил: ' + learned.map(w => `${w.wrong} → ${w.good}`).join(', ')), 2600); await after(); if (mv) AD.movedNote(mv);
      } catch (x) { bs.forEach(y => { y.disabled = false; }); b.textContent = txt; $('#adErr', m.el).textContent = `${saved ? 'Исправления сохранены, но подтвердить не удалось' : 'Не сохранено'}: ${x.message || x}`; }
    });
  },
  DAY: { active: 'идёт', review: 'агент ещё не подтвердил', auto: 'закрыт без подтверждения агента', done: 'агент подтвердил' },
  VIS: { absent: 'клиента не было', missed: 'без отчёта', linko: 'без отчёта (есть в LINKO)', open: 'агент не подтвердил', review: 'агент не подтвердил' },
  shift(s, open) {
    const rep = s.data?.report, t = rep?.totals || {}, cl = (rep?.clients || []).filter(c => c.status !== 'crm' && c.status !== 'skipped');
    return `<details class="panel ad-s" id="ads${s.id}"${open ? ' open' : ''}><summary><b>${esc(s.agent)}</b><span>${UI.dateRu(s.day)}, ${AD.hm(s.started_at)}${s.ended_at ? '–' + AD.hm(s.ended_at) : ''}</span><span class="${s.status === 'done' ? 'pos' : s.status === 'auto' ? 'neg' : 'mut'}">${AD.DAY[s.status] || s.status}</span>${s.owner_state === 'ok' ? '<span class="pos">вы приняли</span>' : ''}${rep ? `<span class="mut">визитов ${cl.length}, отчётов ${t.reports ?? 0}, заказы ${AD.money(t.orders || 0, 'USD')}, оплаты ${AD.money(t.paid || 0, 'USD')}</span>` : ''}</summary>
      ${rep ? cl.map(c => `<div class="ad-v"><b>${esc(c.client)}</b> <span class="mut">${c.time || ''}${c.minutes ? `, ${c.minutes} мин` : ''}</span>${AD.VIS[c.status] ? ` <span class="neg">${AD.VIS[c.status]}</span>` : ''}
        <div>${[c.ord > 0 && `заказ ${AD.money(c.ord, 'USD')}`, !(c.ord > 0) && c.report?.order?.made === false && `без заказа${c.report.order.why_not ? ': ' + esc(c.report.order.why_not) : ''}`, c.paid > 0 && `оплата ${AD.money(c.paid, 'USD')}`, c.report?.answer && esc(c.report.answer), c.report?.next && `дальше: ${esc(c.report.next)}${c.report.next_date ? ' ' + UI.dm(c.report.next_date) : ''}`].filter(Boolean).join(' · ')}</div>${(c.prices || []).length ? AD.pricesHtml(c.prices) : ''}</div>`).join('') + (rep.skipped?.length ? `<p class="mut">Не заехал (${rep.skipped.length}): ${rep.skipped.map(esc).join(', ')}</p>` : '') : '<p class="mut">Итог появится, когда агент закончит день.</p>'}
      ${s.owner_state === 'new' ? `<div class="ad-a"><button class="btn" type="button" data-day="${s.id}">Принять день</button></div>` : ''}</details>`;
  },
  // «База клиентов» → one client: the prices in his shop
  async clientPrices(el, names) {
    const sb = AD.sb(); if (!el || !sb || !names.length) return;
    const { data, error } = await sb.from('client_prices').select('*').in('client', names).neq('status', 'no').order('day', { ascending: false }).limit(1000);
    if (error || !data?.length || !el.isConnected) return;
    AD.css(); const cur = AD.current(data);
    el.innerHTML = UI.panel(`Цены в магазине (${cur.length})`, AD.pricesHtml(cur), { cls: 'w12', sub: 'почём клиент покупает и продаёт — со слов агента' });
  },
};
window.AD = AD;

window.EXT_PAGES.agentday = async el => {
  AD.css();
  const P = AD.params(); if (P.d) AD.st.tab = 'days'; else if (P.t === 'old') AD.st.tab = 'old'; else if (P.v) { AD.st.tab = 'ok'; AD.st.agent = ''; }
  el.innerHTML = `<div class="kb ad"><div class="page-head"><div><h2>Отчёты агентов</h2><div class="sub" id="adSub">Загрузка…</div></div><div class="actions"><button class="btn gray" id="adWo" type="button">Что выучил помощник</button><button class="btn gray" id="adXl" type="button">⬇ Excel</button><button class="btn gray" id="adRe" type="button">Обновить</button></div></div>
    <div id="adMsg"></div><div id="adBar"></div><div id="adNew" aria-live="polite"></div><div id="adBody"><div class="soon">Загрузка…</div></div></div>`;
  const root = $('.ad', el), body = $('#adBody', root), S = AD.st;
  const mine = l => l.filter(r => !S.agent || r.agent === S.agent);
  const found = () => { const w = AD.norm(S.q).split(/\s+/).filter(Boolean); return AD.current(mine(AD.prices)).filter(p => p.ours === S.ours && w.every(x => AD.norm([AD.name(p), p.client, p.supplier, p.region, p.terms].join(' ')).includes(x))); };
  const sub = () => `${AD.rows.length} ${UI.plural(AD.rows.length, 'отчёт ждёт', 'отчёта ждут', 'отчётов ждут')} вашего подтверждения`;
  const counts = () => ({ ok: AD.rows.length, done: AD.done.length, prices: AD.prices.length ? AD.current(AD.prices).length : 0, days: AD.shifts.filter(s => s.owner_state === 'new').length });
  let seen = new Set(); // the waiting reports already on the screen
  const draw = () => {
    seen = new Set(AD.rows.map(r => r.id)); $('#adNew', root).innerHTML = '';
    const rest = typeof REV !== 'undefined' ? REV.rows.length : 0; if (S.tab === 'old' && !rest && REV.loaded) S.tab = 'ok';
    const n = counts();
    $('#adSub', root).textContent = AD.noSql ? 'нужно один раз включить' : AD.err ? '' : sub();
    $('#adMsg', root).innerHTML = AD.noSql ? `<div class="panel kb-warn"><b>Нужно один раз включить.</b> Supabase → SQL Editor → вставьте SQL → Run.<div class="bar" style="margin-top:8px"><button class="btn" id="adSql" type="button">Скопировать SQL</button><a class="btn gray" href="https://supabase.com/dashboard/project/oxchgcfyzszemqlvdjjr/sql/new" target="_blank" rel="noopener">Открыть SQL Editor</a></div></div>` : AD.err ? `<div class="panel kb-warn">${esc(AD.err)}</div>` : '';
    if (AD.noSql || AD.err) { $('#adBar', root).innerHTML = ''; body.innerHTML = ''; return; }
    const agents = [...new Set([...AD.rows, ...AD.done, ...AD.shifts, ...AD.prices].map(r => r.agent).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
    $('#adBar', root).innerHTML = `<div class="kb-filt">${[['ok', 'Ждут вас', n.ok], ['done', 'Подтверждённые', n.done], ['prices', 'Цены в магазинах', n.prices], ['days', 'Дни агентов', n.days], ...(rest ? [['old', 'Старое и фото', rest]] : [])].map(([k, t, n]) => `<button type="button" class="kb-fb${S.tab === k ? ' on' : ''}" data-tab="${k}" aria-pressed="${S.tab === k}">${t} <small>${n}</small></button>`).join('')}
      ${agents.length > 1 && S.tab !== 'old' ? `<select id="adAg" class="rv-reg" aria-label="Агент"><option value="">Все агенты</option>${agents.map(a => `<option ${S.agent === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>` : ''}</div>`;
    $('#adXl', root).hidden = S.tab !== 'prices';
    if (S.tab === 'ok') {
      const l = mine(AD.rows), clean = l.filter(r => !AD.warns(r).length).length;
      body.innerHTML = (l.length > 1 && clean ? `<div class="bar" style="margin-bottom:12px"><button class="btn gray" id="adAll" type="button">${clean < l.length ? 'Подтвердить все без замечаний' : 'Подтвердить все'} (${clean})</button></div>` : '') + (l.map(AD.card).join('') || UI.empty('Всё подтверждено', 'Новый отчёт появится здесь, когда агент прочитает его в JUMAVOY и нажмёт «Tasdiqlayman».'));
    } else if (S.tab === 'done') {
      body.innerHTML = mine(AD.done).map(AD.card).join('') || UI.empty('Пока пусто', `Здесь отчёты, которые вы подтвердили за ${AD.DONE_DAYS} дней. Их можно исправить: база клиентов и конкуренты исправятся тоже.`);
    } else if (S.tab === 'old') { body.innerHTML = '<div id="adOld"></div>'; REV.page($('#adOld', body), () => { const b = $('[data-tab="old"] small', root); if (b) b.textContent = REV.rows.length; });
    } else if (S.tab === 'prices') {
      body.innerHTML = `<div class="ad-f"><div class="kb-filt" style="margin:0"><button type="button" class="kb-fb${!S.ours ? ' on' : ''}" data-ours="0">Конкуренты</button><button type="button" class="kb-fb${S.ours ? ' on' : ''}" data-ours="1">Наши масла</button></div><input id="adQ" type="search" placeholder="Масло, магазин, поставщик" aria-label="Поиск по ценам" value="${esc(S.q)}"></div><div id="adP"></div>`;
      drawPrices();
    } else body.innerHTML = mine(AD.shifts).map(s => AD.shift(s, String(s.id) === P.d)).join('') || UI.empty('Дней пока нет', 'День появится, когда агент нажмёт «Kunni boshlash» в JUMAVOY.');
  };
  const drawPrices = () => {
    const by = new Map(); for (const p of found()) { if (by.has(p.pkey)) by.get(p.pkey).push(p); else by.set(p.pkey, [p]); }
    const span = (l, f, c) => { const v = l.filter(p => p[f] != null); if (!v.length) return '—'; if (new Set(v.map(p => p[c])).size > 1) return 'в разных валютах'; const a = v.map(p => p[f]), lo = Math.min(...a), hi = Math.max(...a); return lo === hi ? AD.money(lo, v[0][c]) : `${AD.money(lo, v[0][c]).replace(' сум', '')}–${AD.money(hi, v[0][c])}`; };
    $('#adP', root).innerHTML = [...by.values()].sort((a, b) => b.length - a.length || AD.name(a[0]).localeCompare(AD.name(b[0]))).map(l => `<section class="panel ad-c"><div class="ad-h"><h4>${esc(AD.name(l[0]))}</h4><span class="mut">${l.length} ${UI.plural(l.length, 'магазин', 'магазина', 'магазинов')} · закупка ${span(l, 'buy', 'currency')} · продажа ${span(l, 'sell', 'sell_currency')}${l[0].per === 'l' ? ' за литр' : ''}</span></div>${AD.table(l, true)}</section>`).join('')
      || UI.empty(S.q ? 'Ничего не найдено' : 'Цен пока нет', S.q ? 'Измените поиск.' : 'Агент называет их голосом после визита — здесь они собираются по магазинам.');
  };
  const reload = async () => { await Promise.all([AD.pull(), typeof REV !== 'undefined' ? REV.pull().catch(() => {}) : null]); if (root.isConnected) draw(); };
  const act = async (b, fn) => { b.disabled = true; try { await fn(); draw(); } catch (e) { b.disabled = false; toast('Не удалось: ' + (e.message || e)); } };
  root.addEventListener('click', async ev => {
    const t = ev.target.closest('button'); if (!t) return;
    if (t.dataset.tab) { S.tab = t.dataset.tab; draw(); return; }
    if (t.dataset.ours) { S.ours = t.dataset.ours === '1'; draw(); return; }
    if (t.closest('#adOld')) return; // that part has its own buttons (review.js)
    if (t.dataset.ok) return act(t, async () => { const r = await AD.decide(+t.dataset.ok, true); toast(r?.already ? (r.status === 'ok' ? 'Уже подтверждён' : 'Отчёт уже у агента') : 'Подтверждено — сведения и цены в базе'); });
    if (t.dataset.day) return act(t, async () => { const { error } = await AD.sb().rpc('shift_review', { p_id: +t.dataset.day }); if (error) throw error; const s = AD.shifts.find(x => x.id === +t.dataset.day); if (s) s.owner_state = 'ok'; toast('День принят'); });
    if (t.dataset.ed && !t.closest('#adOld')) { const r = [...AD.rows, ...AD.done].find(x => x.id === +t.dataset.ed); if (!r) return; t.disabled = true; try { await AD.form(r, reload); } catch (e) { toast('Не удалось: ' + (e.message || e)); } t.disabled = false; return; }
    if (t.id === 'adAll') {
      const l = mine(AD.rows).filter(r => !AD.warns(r).length); if (!l.length || !confirm(`Подтвердить ${l.length} ${UI.plural(l.length, 'отчёт', 'отчёта', 'отчётов')} и записать в базу?`)) return;
      t.disabled = true; let good = 0; for (const r of l) { try { await AD.decide(r.id, true); good++; } catch { /* counted below */ } }
      toast(`Подтверждено: ${good}${good < l.length ? `, не удалось: ${l.length - good}` : ''}`); draw(); return;
    }
    if (t.id === 'adWo') { t.disabled = true; try { await AD.learnt(); } catch (e) { toast('Не удалось открыть: ' + (e.message || e)); } t.disabled = false; return; }
    if (t.id === 'adShow') { S.tab = 'ok'; S.agent = ''; draw(); return; }
    if (t.id === 'adRe') { t.disabled = true; await reload(); t.disabled = false; return; }
    if (t.id === 'adSql') { try { await navigator.clipboard.writeText(await (await fetch(AD.SQL, { cache: 'no-cache' })).text()); toast('SQL скопирован — вставьте в SQL Editor и нажмите Run'); } catch { toast('Не удалось скопировать: файл ' + AD.SQL); } return; }
    if (t.id === 'adXl') UI.csv(`Цены в магазинах ${AD.ago(0)}.xlsx`, [['Масло', 'Фасовка', 'Магазин', 'Регион', 'Агент', 'Дата', 'Закупка', 'Валюта', 'Продажа', 'Валюта продажи', 'За', 'Наценка, %', 'Наше против него, %', 'Поставщик', 'Условия', 'Остаток'],
      ...found().map(p => [[p.brand, p.product].filter(Boolean).join(' '), p.pack, p.client, p.region, p.agent, UI.dateRu(p.day), p.buy ?? '', p.buy != null ? p.currency : '', p.sell ?? '', p.sell != null ? p.sell_currency : '', p.per === 'l' ? 'литр' : 'упаковка', AD.mark(p) ?? '', p.ours ? '' : p.vs?.pct ?? '', p.supplier, p.terms, p.stock])]);
  });
  root.addEventListener('change', ev => { if (ev.target.id === 'adAg') { S.agent = ev.target.value; draw(); } });
  root.addEventListener('input', ev => { if (ev.target.id === 'adQ') { S.q = ev.target.value; drawPrices(); } });
  await reload();
  // new reports come in all day: every minute the numbers are read again, but the cards stay as they are — nothing jumps while you
  // read or listen; new reports wait behind a button
  clearInterval(AD.timer);
  AD.timer = setInterval(async () => {
    if (!root.isConnected) { clearInterval(AD.timer); return; }
    if (document.hidden) return;
    const bad = AD.err || AD.noSql;
    if (!await AD.pull(true) || !root.isConnected) return;
    if (bad) { draw(); return; }
    $('#adSub', root).textContent = sub();
    for (const [k, v] of Object.entries(counts())) { const b = $(`[data-tab="${k}"] small`, root); if (b) b.textContent = v; }
    const fresh = AD.rows.filter(r => !seen.has(r.id)).length;
    $('#adNew', root).innerHTML = fresh ? `<div class="bar" style="margin-bottom:12px"><button class="btn" id="adShow" type="button">Показать новые отчёты (${fresh})</button></div>` : '';
  }, AD.EVERY);
  const to = P.v ? document.getElementById('adv' + P.v) : P.d ? document.getElementById('ads' + P.d) : null;
  if (to) to.scrollIntoView({ block: 'start' }); else if (P.v && root.isConnected && !AD.err && !AD.noSql) toast('Этот отчёт уже обработан');
};

// several voices of one report play one after another (media events do not bubble — hence the capture)
if (!window.__adNext) { window.__adNext = 1; document.addEventListener('ended', e => { const a = e.target; if (!a.matches?.('.ad-vo audio')) return; let n = a.nextElementSibling; while (n && !n.matches('[data-rpv]')) n = n.nextElementSibling; if (n) n.click(); }, true); }

AD.css = () => {
  if (document.getElementById('adCss')) return;
  const s = document.createElement('style'); s.id = 'adCss';
  s.textContent = `
.ad-vo{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}.ad-vo>.mut{font-size:13px;margin-right:4px}.ad-vo audio{height:40px;max-width:100%}
.ad-vo .rp-play{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:var(--card-2);color:var(--text);font:inherit;font-size:13px;font-weight:600;cursor:pointer}.ad-vo .rp-play small{font-weight:500;color:var(--text-2)}
.ad-vo .rp-play:hover{border-color:var(--brand)}.ad-vo .rp-play:focus-visible{outline:2px solid var(--brand);outline-offset:2px}.ad-vo .rp-play.busy{opacity:.6;cursor:progress}.ad-vo .rp-play.err{border-color:var(--st-crit-text)}
.ad-w8{border:1px solid color-mix(in srgb,var(--st-warn-text) 35%,transparent);background:var(--st-warn-bg);border-radius:12px;padding:10px 14px;margin:0 0 12px;font-size:14px;line-height:1.45}.ad-w8>b{color:var(--st-warn-text)}.ad-w8 ul{margin:6px 0 0;padding-left:18px}.ad-w8 li+li{margin-top:6px}.ad-w8 .btn{margin:4px 0 2px;padding:5px 12px;min-height:36px;font-size:13px}
.ad-tag{margin-left:auto;font-size:12px;font-weight:600;color:var(--st-good-text);background:var(--st-good-bg);border-radius:999px;padding:3px 10px}
.modal.ad-modal{width:min(960px,96vw);max-width:96vw}.ad-modal h4{margin:18px 0 8px;font-size:15px}.ad-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px 12px}.ad-form .w{grid-column:1/-1}.ad-modal textarea,.ad-modal input,.ad-modal select{width:100%;min-width:0;box-sizing:border-box;font-size:14px}.ad-modal textarea{resize:vertical;line-height:1.45}
.ad-pr{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 10px;align-items:end;padding:10px;border:1px solid var(--line);border-radius:12px;margin-bottom:8px}.ad-pr label{display:grid;gap:4px;font-size:12px;color:var(--text-2);font-weight:600}.ad-pr label>span{display:grid;grid-template-columns:minmax(0,1fr) 68px;gap:4px}
.modal.ad-modal{padding-bottom:0}.modal.ad-wm{width:min(640px,96vw);padding-bottom:22px}.ad-w{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}.ad-w s{color:var(--text-2)}.ad-w small{display:block;margin-top:3px;font-size:12px;color:var(--text-2)}
.ad-wa{display:grid;grid-template-columns:1fr 1fr auto;gap:10px;align-items:end}.ad-wa label{display:grid;gap:4px;font-size:12px;color:var(--text-2);font-weight:600}@media (max-width:640px){.ad-wa{grid-template-columns:1fr 1fr}.ad-wa .btn{grid-column:1/-1}}
.ad-save{position:sticky;bottom:0;z-index:2;margin-top:14px;padding:12px 0 calc(16px + env(safe-area-inset-bottom));background:var(--card)}
@media (max-width:640px){.ad-pr{grid-template-columns:1fr 1fr}}
.ad-c{margin-bottom:12px;scroll-margin-top:70px}.ad-h{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;margin-bottom:8px}.ad-h h4{margin:0;font-size:16px}
.ad h5,.ad-tw+h5,#kbPr h5{margin:10px 0 4px;font-size:13px;color:var(--text-2)}
.ad-tw{overflow-x:auto}.ad-t{width:100%;border-collapse:collapse;font-size:13.5px;min-width:680px}.ad-t th{text-align:left;font-weight:600;font-size:12px;color:var(--text-2);padding:5px 8px 5px 0}.ad-t td{padding:7px 8px 7px 0;border-top:1px solid var(--line);vertical-align:top}
.ad-t .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;padding-right:14px}.ad-t td:first-child{min-width:150px}.ad-t td small{display:block;color:var(--text-2)}.ad-t td:first-child small{display:inline}
.ad-d{margin:10px 0 0;display:grid;gap:5px}.ad-d>div{display:grid;grid-template-columns:150px 1fr;gap:10px}.ad-d dt{color:var(--text-2);font-size:13px}.ad-d dd{margin:0;overflow-wrap:anywhere}
.ad-pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:13.5px;background:var(--card-2);border-radius:10px;padding:10px;margin:6px 0 0}.ad details summary{cursor:pointer;padding:6px 0}
.ad-a{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.ad-a .btn{min-height:40px}
.ad-f{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:12px}.ad-f input{flex:1;min-width:200px;min-height:38px}
.ad-s{margin-bottom:10px;scroll-margin-top:70px}.ad-s>summary>*{margin-right:12px}.ad-v{border-top:1px solid var(--line);padding:9px 0}
@media (max-width:640px){.ad-tw{overflow:visible}.ad-t{min-width:0;display:block}.ad-t thead{display:none}.ad-t tbody{display:block}.ad-t tr{display:grid;grid-template-columns:1fr 1fr auto;gap:4px 12px;padding:10px;border-top:1px solid var(--line)}.ad-t td,.ad-t td.n{display:block;border:0;padding:0;text-align:left;min-width:0}.ad-t td:first-child,.ad-t td:nth-child(5),.ad-t td:last-child{grid-column:1/-1}.ad-t td[data-l]::before{content:attr(data-l);display:block;font-size:12px;color:var(--text-2)}.ad-d>div{grid-template-columns:1fr;gap:0}}`;
  document.head.appendChild(s);
};

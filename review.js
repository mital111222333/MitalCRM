// «На проверке» (#/review, Клиенты → На проверке; 05.12.2026, владелец): всё, что агенты рассказали ассистенту JUMAVOY о клиентах и
// конкурентах (факты из отчётов после визитов, конкуренты и их цены / акции / договоры, фото ценников и полок, досье клиента от ИИ),
// больше не попадает в «Базу клиентов» и «Конкуренты» само. team-bot кладёт это в kb_pending; здесь владелец (РОП, админ) по каждой
// записи: ✅ подтверждает как есть, ✏️ исправляет и подтверждает, ✕ отклоняет. Подтверждение делает функция базы kb_review —
// одной транзакцией пишет в ai_client_info / competitor_info / kb_photos / team_client_notes, старое значение того же товара уходит
// в историю («было → стало»), как раньше. Повторы бот в очередь не ставит; если агент потом назвал новую цену, старая запись в
// очереди уходит сама («устарело»). SQL: supabase/migrations/20261205000001_review_day_plan.sql.
window.EXT_PAGES = window.EXT_PAGES || {};

const REV = {
  SQL: '20261205000001_review_day_plan.sql',
  KINDS: { fact: ['🧾', 'О клиенте'], rival: ['🥊', 'Конкурент'], photo: ['📷', 'Фото'], dossier: ['🧠', 'Досье'] },
  RIVAL_KINDS: [['price', '💲 Цена'], ['promo', '🎁 Акция'], ['discount', '🏷 Скидка'], ['contract', '📄 Условия договора'], ['product', '📦 Товар'], ['note', '📝 Заметка']],
  st: { kind: 'all', agent: '', done: false },
  rows: [], hist: [], err: '', noSql: false, busy: false, n: null, nAt: 0,
  sb: () => window.AUTH?.sb || null,
  who: s => String(s || '').replace(/(^|\s*·\s*)(со слов агента|с фото агента)[^·]*$/i, '').trim(),
  money: (v, c) => (v == null || v === '' ? '' : ((typeof KB !== 'undefined') ? KB.money(Number(v), c || 'USD') : '$' + v)),
  isNoSql: e => /kb_pending|kb_review|42P01|42883|PGRST20[0-9]|schema cache|does not exist/i.test(String(e?.message || e?.code || e)),

  async pull() {
    const sb = REV.sb(); if (!sb) { REV.err = 'Войдите в CRM своим логином'; return; }
    const { data, error } = await sb.from('kb_pending').select('*').eq('status', 'new').order('created_at', { ascending: false }).limit(1000);
    if (error) { if (REV.isNoSql(error)) { REV.noSql = true; REV.err = ''; } else REV.err = 'Не удалось загрузить: ' + (error.message || error); return; }
    // 19.12: what came with a visit report is approved there, all at once (agentday.js), not one record at a time
    REV.inRep = (data || []).filter(r => r.report_id).length; REV.rows = (data || []).filter(r => !r.report_id); REV.noSql = false; REV.err = ''; REV.n = REV.rows.length; REV.nAt = Date.now();
    if (REV.st.done) {
      const since = new Date(Date.now() - 14 * 864e5).toISOString();
      const h = await sb.from('kb_pending').select('*').neq('status', 'new').gte('created_at', since).order('reviewed_at', { ascending: false, nullsFirst: false }).limit(300);
      REV.hist = h.data || [];
    }
  },
  // how many wait (for the banners on «База клиентов» / «Конкуренты»), asked at most once a minute
  async count() {
    if (REV.n != null && Date.now() - REV.nAt < 60e3) return REV.n;
    const sb = REV.sb(); if (!sb || !(typeof KB !== 'undefined' && KB.owner())) return 0;
    const ask = () => sb.from('kb_pending').select('id', { count: 'exact', head: true }).eq('status', 'new');
    let { count, error } = await ask().is('report_id', null); if (error) ({ count, error } = await ask()); // before the SQL of 19.12 there is no such column
    REV.n = error ? 0 : count || 0; REV.nAt = Date.now(); return REV.n;
  },
  async banner(el) {
    try {
      const k = await REV.count(); if (!k || !el.isConnected || el.querySelector('.kq-ban')) return;
      const head = el.querySelector('.page-head'); if (!head) return;
      REV.css();
      head.insertAdjacentHTML('afterend', `<a class="panel kq-ban" href="#/review">🕐 <b>${k}</b> ${UI.plural(k, 'запись ждёт', 'записи ждут', 'записей ждут')} вашей проверки — от агентов. Без подтверждения в базу не попадают →</a>`);
    } catch { /* the banner is a hint only */ }
  },
  // one confirm / reject; row — the corrected row, old — what it replaces (null = as the bot found it)
  async review(id, ok, row = null, old = null) {
    const { data, error } = await REV.sb().rpc('kb_review', { p_id: id, p_ok: ok, p_row: row, p_old: old });
    if (error) throw error;
    REV.rows = REV.rows.filter(r => r.id !== id); REV.n = REV.rows.length;
    // the base pages read their tables again next time
    if ((typeof RV !== 'undefined')) RV.loaded = false;
    if ((typeof KB !== 'undefined')) KB.loaded = false;
    return data;
  },

  title(r) {
    const x = r.row || {};
    if (r.kind === 'rival') return [x.brand, x.product].filter(Boolean).join(' ') || 'Конкурент';
    return r.client || x.client || x.brand || (r.kind === 'dossier' ? 'Досье' : r.kind === 'photo' ? 'Фото' : 'Клиент');
  },
  // what is proposed, in one or two lines
  body(r) {
    const x = r.row || {};
    if (r.kind === 'rival') {
      const k = REV.RIVAL_KINDS.find(z => z[0] === x.kind)?.[1] || x.kind;
      const price = x.price != null ? `<b>${esc(REV.money(x.price, x.currency))}${x.unit ? '/' + esc(x.unit) : ''}</b> ${x.side === 'sell' ? 'на полке' : x.side === 'buy' ? 'опт для точки' : ''}` : '';
      return `<div class="kq-v">${esc(k)} ${price}</div>${REV.who(x.detail) ? `<div>${esc(REV.who(x.detail))}</div>` : ''}${x.valid_to ? `<div class="kq-m">до ${UI.dateRu(x.valid_to)}</div>` : ''}${x.client ? `<div class="kq-m">у клиента: ${esc(x.client)}${x.region ? ' · ' + esc(x.region) : ''}</div>` : ''}`;
    }
    if (r.kind === 'fact') {
      const cat = (typeof KB !== 'undefined') ? KB.cat(x.category) : ['', '', x.category];
      const price = x.price != null ? ` · <b>${esc(REV.money(x.price, x.currency))}${x.unit ? '/' + esc(x.unit) : ''}</b>${x.side === 'buy' ? ' закупает' : x.side === 'sell' ? ' продаёт' : ''}` : '';
      return `<div class="kq-v">${esc(cat[1] || '')} ${esc(cat[2] || '')}: <b>${esc([x.subject, x.party].filter(Boolean).join(' — ') || '—')}</b>${price}</div>${REV.who(x.detail) ? `<div>${esc(REV.who(x.detail))}</div>` : ''}`;
    }
    if (r.kind === 'photo') return `<div class="kq-ph"><img data-p="${esc(x.path)}" alt="${esc(x.caption || 'фото')}" loading="lazy"></div><div class="kq-v">${esc(x.caption || '')}</div><div class="kq-m">${x.kind === 'rival' ? 'фото конкурента' : 'фото клиента'}${x.brand ? ' · ' + esc(x.brand) : ''}</div>`;
    return `<div class="kq-dos">${esc(x.notes || '')}</div>`;
  },
  card(r) {
    const k = REV.KINDS[r.kind] || ['•', r.kind];
    const prev = r.prev ? (r.kind === 'dossier'
      ? `<details class="kq-prev"><summary>Было в досье</summary><div class="kq-dos old">${esc(r.prev)}</div></details>`
      : `<div class="kq-prev">Было: <s>${esc(r.prev)}</s></div>`) : (r.kind === 'rival' || r.kind === 'fact' ? '<div class="kq-m kq-new">новое</div>' : '');
    return `<article class="kq-c" data-id="${r.id}">
      <div class="kq-h"><span class="kq-k" title="${esc(k[1])}">${k[0]}</span><b class="kq-t">${esc(REV.title(r))}</b><span class="kq-m">${esc(k[1])} · ${esc(String(r.agent || '').split(' ')[0] || '—')} · ${UI.dm(r.day)}${r.src === 'photo' ? ' · с фото' : ''}</span></div>
      <div class="kq-b">${REV.body(r)}${prev}</div>
      <div class="kq-a"><button class="btn" data-ok="${r.id}" type="button">✅ Подтвердить</button><button class="btn gray" data-ed="${r.id}" type="button">✏️ Исправить</button><button class="btn gray" data-no="${r.id}" type="button">✕ Отклонить</button></div></article>`;
  },
  histRow(r) {
    const k = REV.KINDS[r.kind] || ['•', r.kind];
    const st = { ok: ['good', 'подтверждено'], edited: ['good', 'исправлено'], no: ['crit', 'отклонено'], auto: ['mut', 'устарело — агент сказал новее'] }[r.status] || ['mut', r.status];
    return `<li><span>${k[0]}</span><span class="kq-ht">${esc(REV.title(r))}${r.kind === 'rival' && r.row?.price != null ? ' · ' + esc(REV.money(r.row.price, r.row.currency)) : ''}</span><span class="kq-hs ${st[0]}">${st[1]}</span><small class="kq-m">${esc(String(r.agent || '').split(' ')[0])} · ${UI.dm(r.day)}</small></li>`;
  },

  // the correction form: the fields of the target table; what was said stays attributed to the agent
  form(r, done) {
    const x = { ...(r.row || {}) }, d = REV.who(x.detail);
    const tail = String(x.detail || '').slice(d.length).replace(/^\s*·\s*/, '').trim(); // «со слов агента …» — kept after the corrected words
    const inp = (id, label, v, extra = '') => `<label>${label}<input id="${id}" value="${esc(v ?? '')}" ${extra}></label>`;
    const cur = (id, v) => `<label>Валюта<select id="${id}">${['USD', 'UZS', 'RUB', 'EUR'].map(c => `<option ${c === (v || 'USD') ? 'selected' : ''}>${c}</option>`).join('')}</select></label>`;
    let f = '';
    if (r.kind === 'rival') f = `${inp('qB', 'Бренд / фирма', x.brand)}<label>Что<select id="qK">${REV.RIVAL_KINDS.map(([k, t]) => `<option value="${k}" ${k === x.kind ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label style="grid-column:1/-1">Товар<input id="qP" value="${esc(x.product || '')}"></label>
      ${inp('qPr', 'Цена', x.price, 'type="number" step="0.01" min="0" inputmode="decimal"')}${cur('qCu', x.currency)}
      ${inp('qU', 'За (шт / л / коробка)', x.unit)}<label>Цена для<select id="qS"><option value="buy" ${x.side !== 'sell' ? 'selected' : ''}>опт для точки</option><option value="sell" ${x.side === 'sell' ? 'selected' : ''}>на полке</option></select></label>
      <label style="grid-column:1/-1">Условия / подробно<textarea id="qD" rows="3">${esc(d)}</textarea></label>
      ${inp('qR', 'Регион', x.region)}${inp('qC', 'У какого клиента', x.client)}${inp('qT', 'Акция до', x.valid_to, 'type="date"')}`;
    else if (r.kind === 'fact') f = `${inp('qC', 'Клиент', x.client)}<label>Раздел<select id="qK">${((typeof KB !== 'undefined') ? KB.CATS : []).map(c => `<option value="${c[0]}" ${c[0] === x.category ? 'selected' : ''}>${c[1]} ${c[2]}</option>`).join('')}</select></label>
      ${inp('qP', 'Что (товар / тема)', x.subject)}${inp('qY', 'С кем (поставщик / чья цена)', x.party)}
      ${inp('qPr', 'Цена', x.price, 'type="number" step="0.01" min="0" inputmode="decimal"')}${cur('qCu', x.currency)}
      ${inp('qU', 'За', x.unit)}<label>Сторона<select id="qS"><option value="" ${!x.side ? 'selected' : ''}>—</option><option value="buy" ${x.side === 'buy' ? 'selected' : ''}>закупает</option><option value="sell" ${x.side === 'sell' ? 'selected' : ''}>продаёт</option></select></label>
      <label style="grid-column:1/-1">Подробно<textarea id="qD" rows="3">${esc(d)}</textarea></label>`;
    else if (r.kind === 'photo') f = `${inp('qC', 'Клиент', x.client)}<label>Чьё фото<select id="qK"><option value="client" ${x.kind !== 'rival' ? 'selected' : ''}>клиента (точка, полка)</option><option value="rival" ${x.kind === 'rival' ? 'selected' : ''}>конкурента (ценник, листовка)</option></select></label>
      ${inp('qB', 'Бренд (для фото конкурента)', x.brand)}<label style="grid-column:1/-1">Подпись<input id="qD" value="${esc(x.caption || '')}"></label>`;
    else f = `${inp('qC', 'Клиент', x.client)}<label style="grid-column:1/-1">Досье (по-узбекски, коротко: кто хозяин, что берёт, как платит, чьё масло стоит)<textarea id="qD" rows="9">${esc(x.notes || '')}</textarea></label>`;
    const m = modal(`<h3>Исправить и подтвердить</h3><div class="form kb-form">${f}</div>
      <p class="mut" style="margin:8px 0 0">Сохранится то, что вы исправили; агент и дата останутся.</p>
      <div class="bar" style="margin-top:12px"><span class="spacer"></span><button class="btn gray" id="qX" type="button">Отмена</button><button class="btn" id="qOk" type="button">✅ Сохранить в базу</button></div>`);
    const v = id => (m.el.querySelector('#' + id)?.value ?? '').trim();
    const num = id => { const s = v(id); return s === '' ? null : Number(s); };
    $('#qX', m.el).onclick = m.close;
    $('#qOk', m.el).onclick = async () => {
      let row, old = null;
      if (r.kind === 'rival') {
        row = { brand: v('qB'), kind: v('qK'), product: v('qP'), price: num('qPr'), currency: v('qCu'), unit: v('qU'), side: num('qPr') != null ? v('qS') : '', detail: [v('qD'), tail].filter(Boolean).join(' · '), region: v('qR'), client: v('qC'), valid_to: v('qT') || null };
        if (!row.brand) return toast('Какой бренд / фирма?');
        if (row.price != null && !(row.price >= 0)) return toast('Цена — число');
        // another brand / product / kind / side / region → another thing: nothing of the base is replaced
        const k = z => [KB.norm(z.brand).replace(/ /g, ''), KB.norm(z.product).replace(/ /g, ''), z.kind, z.side || '', KB.norm(z.region).replace(/ /g, '')].join('|');
        if (k(row) !== k(x)) old = [];
      } else if (r.kind === 'fact') {
        row = { client: v('qC'), category: v('qK'), subject: v('qP'), party: v('qY'), price: num('qPr'), currency: v('qCu'), unit: v('qU'), side: v('qS'), detail: [v('qD'), tail].filter(Boolean).join(' · ') };
        if (!row.client) return toast('Какой клиент?');
        if (row.price != null && !(row.price >= 0)) return toast('Цена — число');
        if (KB.key(row) !== KB.key(x)) old = [];
      } else if (r.kind === 'photo') {
        row = { client: v('qC'), crm_client: v('qC') === x.client ? x.crm_client : null, kind: v('qK'), brand: v('qB'), caption: v('qD') };
      } else {
        row = { client: v('qC'), notes: v('qD') };
        if (!row.client || !row.notes) return toast('Нужны клиент и текст досье');
      }
      $('#qOk', m.el).disabled = true;
      try { await REV.review(r.id, true, row, old); m.close(); toast('Исправлено и сохранено в базу'); done(); }
      catch (e) { $('#qOk', m.el).disabled = false; toast('Не удалось: ' + (e.message || e)); }
    };
  },
};

window.EXT_PAGES.review = async el => {
  REV.css();
  el.innerHTML = `<div class="kq">
    <div class="page-head"><div><h2>На проверке</h2><div class="sub" id="kqSub">Загрузка…</div></div>
      <div class="actions"><button class="btn gray" id="kqRe" type="button" title="Обновить">🔄</button><button class="btn" id="kqAll" type="button" hidden>✅ Подтвердить все</button></div></div>
    <p class="mut kq-intro">Что агенты рассказали ассистенту о клиентах и конкурентах. В «Базу клиентов» и «Конкуренты» попадает только то, что вы подтвердили или исправили.</p>
    <div id="kqMsg"></div><div id="kqBar"></div><div id="kqBody"><div class="soon">Загрузка…</div></div></div>`;
  // the listeners sit on this page's own wrapper: #page itself lives on, a listener there would stay after leaving the page
  const root = $('.kq', el), body = $('#kqBody', root);
  el = root;
  const vis = () => REV.rows.filter(r => (REV.st.kind === 'all' || r.kind === REV.st.kind) && (!REV.st.agent || r.agent === REV.st.agent));
  const draw = () => {
    const list = vis();
    $('#kqSub', el).textContent = REV.noSql ? 'нужно один раз включить' : `${REV.rows.length} ${UI.plural(REV.rows.length, 'запись ждёт', 'записи ждут', 'записей ждут')} проверки`;
    $('#kqMsg', el).innerHTML = REV.noSql ? `<div class="panel kb-warn"><b>Нужно один раз включить проверку.</b> Supabase → SQL Editor → вставьте SQL → Run. Тот же SQL включает «Отчёт за вчера» и «План на сегодня».
        <div class="bar" style="margin-top:8px"><button class="btn" id="kqSql" type="button">📋 Скопировать SQL</button><a class="btn gray" href="https://supabase.com/dashboard/project/oxchgcfyzszemqlvdjjr/sql/new" target="_blank" rel="noopener">Открыть SQL Editor</a></div></div>`
      : REV.err ? `<div class="panel kb-warn">${esc(REV.err)}</div>` : REV.inRep ? `<a class="panel kq-ban" href="#/agentday">Ещё <b>${REV.inRep}</b> ${UI.plural(REV.inRep, 'запись', 'записи', 'записей')} — внутри отчётов о визитах, подтверждаются вместе с отчётом →</a>` : '';
    const agents = [...new Set(REV.rows.map(r => r.agent).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
    const cnt = k => REV.rows.filter(r => (k === 'all' || r.kind === k) && (!REV.st.agent || r.agent === REV.st.agent)).length;
    $('#kqBar', el).innerHTML = REV.noSql ? '' : `<div class="kb-filt">${[['all', 'Все'], ...Object.entries(REV.KINDS).map(([k, v]) => [k, `${v[0]} ${v[1]}`])].map(([k, t]) => `<button type="button" class="kb-fb${REV.st.kind === k ? ' on' : ''}" data-k="${k}">${t} <small>${cnt(k)}</small></button>`).join('')}
      ${agents.length > 1 ? `<select id="kqAg" class="rv-reg" aria-label="Агент"><option value="">Все агенты</option>${agents.map(a => `<option ${REV.st.agent === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>` : ''}
      <label class="kq-hist"><input type="checkbox" id="kqDone" ${REV.st.done ? 'checked' : ''}> проверенные за 14 дней</label></div>`;
    const all = $('#kqAll', el); all.hidden = !list.length; all.textContent = `✅ Подтвердить все (${list.length})`;
    if (REV.noSql) { body.innerHTML = ''; return; }
    // newest day first; inside a day — by client, so one client's records stand together
    const days = [...new Set(list.map(r => r.day))].sort().reverse();
    body.innerHTML = (list.length ? days.map(d => { const dl = list.filter(r => r.day === d); return `<h3 class="kq-day">${UI.dateRu(d)} <small>${dl.length}</small></h3><div class="kq-list">${dl.sort((a, b) => String(a.client).localeCompare(String(b.client), 'ru') || a.id - b.id).map(REV.card).join('')}</div>`; }).join('')
      : UI.empty('Всё проверено', 'Новые сведения от агентов появятся здесь — после отчётов после визитов и фото, которые они присылают ассистенту.'))
      + (REV.st.done && REV.hist.length ? UI.panel(`Проверенные (${REV.hist.length})`, `<ul class="kq-hl">${REV.hist.map(REV.histRow).join('')}</ul>`) : '');
    if ((typeof KB !== 'undefined')) KB.fill(body).catch(() => {});
  };
  const reload = async () => { REV.busy = true; try { await REV.pull(); } finally { REV.busy = false; } if (root.isConnected) draw(); };
  const act = async (btn, fn) => { const c = btn.closest('.kq-c'); btn.disabled = true; c?.classList.add('busy'); try { await fn(); draw(); } catch (e) { btn.disabled = false; c?.classList.remove('busy'); toast('Не удалось: ' + (e.message || e)); } };
  el.addEventListener('click', async ev => {
    const t = ev.target.closest('button,[data-k]'); if (!t || !el.contains(t)) return;
    if (t.dataset.k) { REV.st.kind = t.dataset.k; draw(); return; }
    const byId = id => REV.rows.find(r => r.id === +id);
    if (t.id === 'kqSql') {
      try { await navigator.clipboard.writeText(await (await fetch('supabase/migrations/' + REV.SQL, { cache: 'no-cache' })).text()); toast('SQL скопирован — вставьте в SQL Editor и нажмите Run'); }
      catch { toast('Не удалось скопировать: файл supabase/migrations/' + REV.SQL); }
      return;
    }
    if (t.dataset.ok) return act(t, () => REV.review(+t.dataset.ok, true));
    if (t.dataset.no) {
      const r = byId(t.dataset.no); if (!r) return;
      return act(t, async () => {
        await REV.review(r.id, false);
        // a rejected photo: its file goes too (only the owner of the base may delete it — otherwise it simply stays unseen)
        if (r.kind === 'photo' && r.row?.path) await REV.sb().storage.from('kb-photos').remove([r.row.path]).catch(() => {});
      });
    }
    if (t.dataset.ed) { const r = byId(t.dataset.ed); if (r) REV.form(r, draw); return; }
    if (t.id === 'kqRe') { t.disabled = true; await reload(); t.disabled = false; return; }
    if (t.id === 'kqAll') {
      const list = vis(); if (!list.length) return;
      if (!confirm(`Подтвердить все ${list.length} ${UI.plural(list.length, 'запись', 'записи', 'записей')} как есть и записать в базу?`)) return;
      t.disabled = true; let okN = 0, bad = 0;
      for (const r of list) { try { await REV.review(r.id, true); okN++; } catch { bad++; } }
      t.disabled = false; toast(`Подтверждено: ${okN}${bad ? `, не удалось: ${bad}` : ''}`); draw();
    }
  });
  el.addEventListener('change', ev => {
    if (ev.target.id === 'kqAg') { REV.st.agent = ev.target.value; draw(); }
    if (ev.target.id === 'kqDone') { REV.st.done = ev.target.checked; reload(); }
  });
  await reload();
};

REV.css = () => {
  if (document.getElementById('kqCss')) return;
  const s = document.createElement('style'); s.id = 'kqCss';
  s.textContent = `
.kq-intro{margin:-4px 0 12px;font-size:14px}
.kq-ban{display:block;text-decoration:none;color:var(--text);border-left:4px solid var(--st-warn-text);background:var(--st-warn-bg);margin-bottom:12px}
.kq-day{font-size:15px;margin:18px 0 8px}.kq-day small{color:var(--text-2);font-weight:400}
.kq-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px}
.kq-c{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.kq-c.busy{opacity:.5;pointer-events:none}
.kq-h{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px}.kq-k{font-size:18px}.kq-t{font-size:15px}
.kq-m{color:var(--text-2);font-size:12.5px}.kq-h .kq-m{flex-basis:100%}
.kq-b{font-size:14px;line-height:1.45;display:flex;flex-direction:column;gap:4px}.kq-v b{font-size:15px}
.kq-prev{font-size:13px;color:var(--text-2)}.kq-prev s{color:var(--st-crit-text)}.kq-new{color:var(--st-good-text)}
.kq-dos{white-space:pre-wrap;background:var(--card-2);border-radius:10px;padding:8px 10px;font-size:13.5px}.kq-dos.old{opacity:.75}
.kq-ph img{max-width:100%;max-height:220px;border-radius:10px;display:block;background:var(--card-2);min-height:60px}
.kq-a{display:flex;flex-wrap:wrap;gap:6px;margin-top:auto}.kq-a .btn{min-height:36px}
.kq-hist{margin-left:auto;font-size:13px;display:inline-flex;gap:6px;align-items:center;color:var(--text-2)}
.kq-hl{list-style:none;margin:0;padding:0}.kq-hl li{display:flex;gap:8px;align-items:baseline;padding:6px 0;border-top:1px solid var(--line);font-size:13.5px}
.kq-ht{flex:1}.kq-hs{font-size:12px;font-weight:600}.kq-hs.good{color:var(--st-good-text)}.kq-hs.crit{color:var(--st-crit-text)}.kq-hs.mut{color:var(--text-2)}
@media (max-width:640px){.kq-list{grid-template-columns:1fr}.kq-hist{margin-left:0}}`;
  document.head.appendChild(s);
};

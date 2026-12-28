// «Бот клиентов» (#/cbot, Клиенты → Бот клиентов; 29.12.2026, владелец): у пунктов замены масла есть приложение в Telegram — долг,
// накладные, прайс, акции. Клиент сам подтверждает каждую оплату; если сумма не та, это видно только здесь (агент не знает).
// Всё хранит и отправляет client-bot (репозиторий jumavoy, app.ts → crmApi); сервер пускает только тех, кто в client_settings.bosses.
window.EXT_PAGES = window.EXT_PAGES || {};

const CB = {
  st: { tab: 'sig', chat: 0, f: '', q: '', to: { kind: 'all', value: '' }, text: '', promo: '' }, d: null, timer: 0,
  async api(act, body = {}) {
    const sb = window.AUTH?.sb; if (!sb) throw new Error('Войдите в CRM своим логином');
    const { data: { session } } = await sb.auth.getSession(); if (!session) throw new Error('Войдите в CRM заново');
    let r; try { r = await fetch(`${sb.supabaseUrl || 'https://oxchgcfyzszemqlvdjjr.supabase.co'}/functions/v1/client-bot?api=crm`, { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ act, ...body }) }); } catch { throw new Error('Нет интернета'); }
    const d = await r.json().catch(() => ({})); if (!r.ok || d.error) throw new Error(d.error || 'Сервер не ответил, попробуйте ещё раз'); return d;
  },
  usd: v => (Number(v) < 0 ? '−' : '') + '$' + UI.fmt0(Math.abs(Number(v) || 0)),
  cash: (v, c) => v == null ? 'не указал' : c === 'UZS' ? UI.fmt0(v) + ' сум' : CB.usd(v),
  parts: p => Array.isArray(p) && (p.length > 1 || p[0]?.uzs) ? p.map(x => x.uzs ? UI.fmt0(x.uzs) + ' сум' : CB.usd(x.usd)).join(' + ') : '',
  at: t => new Date(t).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
  lt: t => `${UI.dm(String(t).slice(0, 10))}, ${String(t).slice(11, 16)}`, // a LINKO time is already Tashkent's
  WHOM: { agent: 'агенту', boss: 'вам', card: 'на карту / счёт' },
  agentOf: c => CB.d.clients.find(x => x.client === c)?.agent || '',
  signals() {
    const D = CB.d;
    return { bad: D.receipts.filter(r => r.status === 'bad' || r.status === 'changed'), claims: D.claims.filter(c => c.status === 'new'), wait: D.receipts.filter(r => r.status === 'wait'), links: D.links.filter(l => l.st === 'pending'), lost: D.links.filter(l => l.st === 'active' && l.lost) };
  },
  unread: () => new Set(CB.d.talk.filter(t => t.who === 'client' && !t.read_at).map(t => t.chat_id)),
  row: (h, body, btns = '', cls = '') => `<div class="cb-row ${cls}"><div class="cb-m"><b>${h}</b>${body}</div>${btns ? `<div class="cb-b">${btns}</div>` : ''}</div>`,
  btn: (act, id, t, k = 'gray', x = '') => `<button type="button" class="btn ${k} sm" data-do="${act}" data-id="${id}" ${x}>${t}</button>`,

  TABS: { sig: 'Сигналы', talk: 'Чат', orders: 'Заказы', clients: 'Клиенты', cast: 'Рассылка', promo: 'Акции' },
  view: {
    sig() {
      const s = CB.signals(), D = CB.d, R = CB.row, B = CB.btn;
      const by = {}; for (const r of D.receipts) { const a = by[r.agent || '—'] ||= { all: 0, ok: 0, bad: 0 }; a.all++; if (r.status === 'ok') a.ok++; if (r.claimed != null && r.status !== 'ok' || r.was != null) a.bad++; }
      const bad = s.bad.map(r => R(esc(r.client), r.status === 'changed'
        ? `<p class="neg">Оплату изменили в LINKO: было ${CB.usd(r.was)}, стало ${Number(r.amount) ? CB.usd(r.amount) : '0 (удалена)'}</p><p class="mut">Внёс ${esc(r.agent)}, ${CB.lt(r.paid_at)}</p>`
        : `<p class="neg">Клиент: ${r.claimed == null ? 'сумма неверная' : CB.cash(r.claimed, r.claimed_cur)} · в LINKO: ${CB.usd(r.amount)}${CB.parts(r.parts) ? ` (${CB.parts(r.parts)})` : ''}</p><p class="mut">Внёс ${esc(r.agent)}, ${CB.lt(r.paid_at)}</p>${r.note ? `<p>«${esc(r.note)}»</p>` : ''}`, B('close', r.id, 'Разобрались', ''), 'crit'));
      const cl = s.claims.map(c => { const h = (Date.now() - Date.parse(c.created_at)) / 36e5; return R(esc(c.client), `<p class="${h > 24 ? 'neg' : ''}">Говорит, что отдал ${CB.cash(c.amount, c.cur)} ${CB.WHOM[c.whom]}, в LINKO пока нет${h > 24 ? ' больше суток' : ''}</p><p class="mut">Агент ${esc(CB.agentOf(c.client))}, сказал ${CB.at(c.created_at)}</p>${c.note ? `<p>«${esc(c.note)}»</p>` : ''}`, B('closeClaim', c.id, 'Разобрались', ''), h > 24 ? 'crit' : 'warn'); });
      const ln = [...s.links.map(l => R(esc(l.client), `<p>Просит доступ: +998${esc(l.phone)}, ${esc(l.tg)}</p><p class="mut">Этот номер в LINKO стоит у нескольких клиентов. Это хозяин?</p>`, B('link', l.id, 'Да, открыть', '', 'data-yes="1"') + B('link', l.id, 'Нет'), 'warn')),
        ...s.lost.map(l => R(esc(l.client), '<p class="neg">В LINKO сменили телефон или имя, приложение клиента закрыто</p><p class="mut">Верните прежний номер в LINKO или попросите клиента отправить новый номер боту.</p>', '', 'warn'))];
      const wt = s.wait.map(r => R(esc(r.client), `<p>${CB.usd(r.amount)}${CB.parts(r.parts) ? ` (${CB.parts(r.parts)})` : ''}</p><p class="mut">Внёс ${esc(r.agent)}, ${CB.lt(r.paid_at)}${r.asked ? '' : ' · <span class="neg">вопрос не доставлен</span>'}</p>`, B('close', r.id, 'Проверил сам')));
      return UI.panel('Суммы не сходятся', bad.length || cl.length ? bad.concat(cl).join('') : '<p class="mut">Расхождений нет.</p>', { sub: 'Агент об этих сигналах не знает' })
        + (ln.length ? UI.panel('Доступ клиентов', ln.join('')) : '')
        + UI.panel(`Клиент ещё не подтвердил${wt.length ? `: ${wt.length}` : ''}`, wt.join('') || '<p class="mut">Все оплаты подтверждены.</p>')
        + (Object.keys(by).length ? UI.panel('Оплаты по агентам', `<div class="tscroll"><table><thead><tr><th>Агент</th><th class="n">Оплат</th><th class="n">Подтвердили</th><th class="n">Расхождений</th></tr></thead><tbody>${Object.entries(by).sort((a, b) => b[1].bad - a[1].bad).map(([a, x]) => `<tr><td>${esc(a)}</td><td class="n">${x.all}</td><td class="n">${x.ok}</td><td class="n ${x.bad ? 'neg' : ''}">${x.bad}</td></tr>`).join('')}</tbody></table></div>`, { sub: 'Только клиенты с приложением, последние 300 оплат' }) : '');
    },
    talk() {
      const D = CB.d, un = CB.unread(), chats = [...new Set(D.talk.map(t => t.chat_id))], S = CB.st, name = id => D.links.filter(l => l.chat === id && l.st === 'active').map(l => l.client).join(', ') || D.talk.find(t => t.chat_id === id && t.client)?.client || 'Клиент';
      for (const l of D.links) if (l.st === 'active' && l.chat === S.chat && !chats.includes(l.chat)) chats.unshift(l.chat);
      if (!chats.length) return UI.panel('Чат', '<p class="mut">Сообщений пока нет. Вопросы и жалобы клиентов появятся здесь, агенты их не видят.</p>');
      if (!S.chat) return UI.panel('Сообщения', chats.map(id => { const t = D.talk.find(x => x.chat_id === id); return `<button type="button" class="cb-chat" data-chat="${id}"><span><b>${esc(name(id))}</b>${un.has(id) ? ' <span class="wk-badge">новое</span>' : ''}${D.talk.some(x => x.chat_id === id && x.kind === 'complaint' && !x.read_at) ? ' <span class="pill crit">жалоба</span>' : ''}<small>${t ? `${t.who === 'boss' ? 'Вы: ' : ''}${esc(t.text.slice(0, 90))}` : ''}</small></span><small>${t ? CB.at(t.created_at) : ''}</small></button>`; }).join(''));
      return UI.panel(esc(name(S.chat)), `<div class="cb-th">${D.talk.filter(t => t.chat_id === S.chat).reverse().map(t => `<div class="cb-msg ${t.who}${t.kind === 'complaint' ? ' bad' : ''}">${t.kind === 'complaint' ? '<b class="neg">Жалоба</b><br>' : ''}${esc(t.text)}<small>${CB.at(t.created_at)}</small></div>`).join('') || '<p class="mut">Напишите первым.</p>'}</div>
        <textarea id="cbTx" rows="3" maxlength="3000" aria-label="Ответ клиенту" placeholder="Ответ придёт клиенту в Telegram">${esc(S.reply || '')}</textarea><div class="bar" style="margin-top:8px"><span class="spacer"></span><button type="button" class="btn" id="cbSay">Отправить</button></div>`, { sub: `Агент: ${esc(CB.agentOf(D.links.find(l => l.chat === S.chat)?.client || '')) || '—'}`, tools: '<button type="button" class="btn gray sm" data-chat="0">Все чаты</button>' });
    },
    orders() {
      const L = CB.d.requests.filter(r => r.kind === 'order' || r.kind === 'promise'), P = { new: ['warn', 'без ответа'], accepted: ['good', 'принят'], rejected: ['muted', 'отказ'] };
      return UI.panel('Заказы и обещания', L.length ? L.map(r => CB.row(`${r.kind === 'order' ? 'Заказ' : 'Обещает оплату'}: ${esc(r.client)} ${UI.pill(...P[r.status])}`, `<p style="white-space:pre-wrap">${esc(r.text)}</p><p class="mut">Агент ${esc(CB.agentOf(r.client))}, ${CB.at(r.created_at)}</p>`, r.status === 'new' ? CB.btn('request', r.id, 'Принять', '', 'data-yes="1"') + CB.btn('request', r.id, 'Не можем') : '')).join('') : '<p class="mut">Заказов из приложения пока нет.</p>', { sub: 'Агент получает их тоже. В LINKO заказ вносит агент.' });
    },
    clients() {
      const D = CB.d, S = CB.st, on = new Map(D.links.filter(l => l.st === 'active').map(l => [l.client, l])), n = on.size, k = s => s.toLowerCase().replace(/[^a-zа-я0-9]/g, '');
      const list = D.clients.filter(c => (!S.f || (S.f === 'on') === on.has(c.client)) && k(c.client + c.agent + c.phone).includes(k(S.q))).sort((a, b) => on.has(b.client) - on.has(a.client) || b.debt - a.debt);
      return UI.panel('Как подключить клиента', `<p>Отправьте клиенту ссылку. Он нажмёт «Старт» и отправит свой номер. Если номер совпал с LINKO, приложение откроется сразу.</p><div class="bar cb-inv"><code>${D.bot ? `https://t.me/${esc(D.bot)}` : 'бот не отвечает'}</code><button type="button" class="btn sm" id="cbCopy">Скопировать приглашение</button></div>
          <label class="cb-sw"><input type="checkbox" id="cbAuto" ${D.auto ? 'checked' : ''}> Напоминать об оплате автоматически: за 3 дня, за день, в день оплаты и при просрочке раз в 3 дня</label>`)
        + UI.panel(`Клиенты: подключено ${n} из ${D.clients.length}`, `<div class="wk-seg">${[['', 'Все'], ['on', 'С приложением'], ['off', 'Без приложения']].map(([v, t]) => `<button type="button" data-f="${v}" class="${S.f === v ? 'on' : ''}">${t}</button>`).join('')}</div><input id="cbQ" type="search" placeholder="Имя, агент или телефон" aria-label="Поиск клиента" value="${esc(S.q)}">
          <div id="cbL">${list.slice(0, 120).map(c => { const l = on.get(c.client); return CB.row(esc(c.client), `<p class="mut">${esc(c.agent)} · +998${esc(c.phone)} · долг ${CB.usd(Math.max(0, c.debt))}</p>${l ? `<p>${UI.pill('good', 'подключён')} <span class="mut">${esc(l.tg)}${l.app_at ? `, был ${CB.at(l.app_at)}` : ', ещё не открывал'}${l.muted ? ', сам отключил напоминания' : ''}</span></p>` : ''}`,
            l ? `<button type="button" class="btn sm" data-chat="${l.chat}">Написать</button>${CB.btn('remind', l.id, l.remind ? 'Не напоминать' : 'Напоминать', 'gray', `data-on="${l.remind ? '' : 1}"`)}${CB.btn('off', l.id, 'Отключить')}` : `<button type="button" class="btn gray sm" data-inv="${esc(c.phone)}">Пригласить</button>`); }).join('') || '<p class="mut">Никого не нашлось.</p>'}</div>`);
    },
    cast() {
      const D = CB.d, S = CB.st, act = new Set(D.links.filter(l => l.st === 'active').map(l => l.client)), mine = D.clients.filter(c => act.has(c.client)), uniq = a => [...new Set(a)].sort(), opt = (l, v) => l.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('');
      const K = [['all', 'Всем'], ['city', 'По городу'], ['agent', 'По агенту'], ['debt', 'У кого просрочка'], ['sleep', 'Не брали 30 дней']];
      return UI.panel('Новое сообщение', `<div class="wk-seg">${K.map(([k, t]) => `<button type="button" data-to="${k}" class="${S.to.kind === k ? 'on' : ''}">${t}</button>`).join('')}</div>
          ${S.to.kind === 'city' ? `<select id="cbVal" aria-label="Город"><option value="">Выберите город</option>${opt(uniq(mine.map(c => c.city)), S.to.value)}</select>` : S.to.kind === 'agent' ? `<select id="cbVal" aria-label="Агент"><option value="">Выберите агента</option>${opt(uniq(mine.map(c => c.agent)), S.to.value)}</select>` : ''}
          <textarea id="cbTx" rows="5" maxlength="3500" aria-label="Текст рассылки" placeholder="Текст на узбекском: так его увидят клиенты">${esc(S.text)}</textarea>
          <select id="cbPr" aria-label="Акция"><option value="">Без картинки</option>${D.promos.filter(p => p.active && p.image).map(p => `<option value="${p.id}" ${String(p.id) === String(S.promo) ? 'selected' : ''}>С картинкой: ${esc(p.title || 'акция ' + p.id)}</option>`).join('')}</select>
          <div class="bar" style="margin-top:10px"><span class="mut" id="cbN"></span><span class="spacer"></span><button type="button" class="btn" id="cbCast">Отправить</button></div>`)
        + UI.panel('Отправленные', D.casts.length ? D.casts.map(c => CB.row(`${esc(c.audience || 'Всем')} · ${CB.at(c.created_at)}`, `<p style="white-space:pre-wrap">${esc(c.text || 'Картинка акции')}</p><p class="mut">Доставлено ${c.sent} из ${c.total}${c.failed ? `, <span class="neg">не доставлено ${c.failed}</span>` : ''}</p>`)).join('') : '<p class="mut">Рассылок ещё не было.</p>');
    },
    promo() {
      return UI.panel('Новая акция', `<div class="form"><label>Картинка<input type="file" id="cbImg" accept="image/*"></label><label>Название<input id="cbT" maxlength="120"></label><label>Действует до<input id="cbU" type="date"></label></div><textarea id="cbTx" rows="3" maxlength="2000" aria-label="Описание" placeholder="Описание (не обязательно)"></textarea><img id="cbPv" alt="" hidden><div class="bar" style="margin-top:10px"><span class="spacer"></span><button type="button" class="btn" id="cbAdd">Добавить в приложение</button></div>`, { sub: 'Клиенты увидят её в разделе «Aksiya». Чтобы пришло сообщение, отправьте рассылку.' })
        + UI.panel('Акции', CB.d.promos.length ? `<div class="cb-pr">${CB.d.promos.map(p => `<div class="cb-p${p.active ? '' : ' off'}">${p.url ? `<img src="${esc(p.url)}" alt="${esc(p.title)}" loading="lazy">` : ''}<b>${esc(p.title || 'Без названия')}</b><small class="mut">${p.until ? 'до ' + UI.dateRu(p.until) : 'без срока'}${p.active ? '' : ', скрыта'}</small>${CB.btn('promoOn', p.id, p.active ? 'Скрыть' : 'Показать', 'gray', `data-on="${p.active ? '' : 1}"`)}</div>`).join('')}</div>` : '<p class="mut">Акций пока нет.</p>');
    },
  },
  // a phone photo of 5–10 MB → a JPEG up to 1600 px
  async shrink(file) {
    const u = URL.createObjectURL(file); try {
      const i = new Image(); i.src = u; await i.decode(); const k = Math.min(1, 1600 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.86);
    } catch { throw new Error('Не получилось открыть картинку. Возьмите JPG или PNG.'); } finally { URL.revokeObjectURL(u); }
  },
};

window.EXT_PAGES.cbot = async page => {
  const S = CB.st; clearInterval(CB.timer);
  // everything lives in its own box: #page stays for the next page, and its clicks must not come here
  page.innerHTML = '<div id="cbRoot"></div>'; const el = $('#cbRoot', page);
  el.innerHTML = `<div class="page-head"><div><h2>Бот клиентов</h2><div class="sub" id="cbSub">Клиенты видят свой долг и накладные и сами подтверждают оплаты</div></div></div><div id="cbTabs" class="wk-seg"></div><div id="cbBody" class="cb"><p class="mut">Загружаю…</p></div>`;
  const body = $('#cbBody', el);
  const load = async () => { CB.d = await CB.api('home'); if (el.isConnected) draw(); };
  const run = async (b, f, ok = '') => { if (b.disabled) return; b.disabled = true; try { const r = await f(); if (ok || r?.text) toast(r?.text || ok); await load(); } catch (e) { toast(e.message); } finally { b.disabled = false; } };
  const keep = () => { const t = $('#cbTx', el); if (t) S[S.tab === 'cast' ? 'text' : 'reply'] = t.value; };
  const label = () => { const t = S.to; return { all: 'Всем', city: 'Город: ' + t.value, agent: 'Агент: ' + t.value, debt: 'У кого просрочка', sleep: 'Не брали 30 дней' }[t.kind]; };
  function draw() {
    if (!body.isConnected) return; const s = CB.signals(), n = { sig: s.bad.length + s.claims.length + s.links.length + s.lost.length, talk: CB.unread().size, orders: CB.d.requests.filter(r => r.status === 'new').length };
    $('#cbTabs', el).innerHTML = Object.entries(CB.TABS).map(([k, t]) => `<button type="button" data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${t}${n[k] ? `<span class="wk-badge">${n[k]}</span>` : ''}</button>`).join('');
    body.innerHTML = CB.view[S.tab](); if (CB.d.at) $('#cbSub', el).textContent = `Данные LINKO: ${CB.at(CB.d.at)}`;
    if (S.tab === 'cast') { const N = $('#cbN', el), key = JSON.stringify(S.to); N.textContent = 'Считаю…'; CB.api('audience', { to: S.to }).then(r => { if (key === JSON.stringify(S.to) && N.isConnected) { N.textContent = `Получат: ${r.n}`; N.dataset.n = r.n; } }).catch(() => { N.textContent = ''; }); }
    if (S.tab === 'talk') { const t = $('.cb-th', el); if (t) t.scrollTop = t.scrollHeight; }
  }
  el.oninput = e => { if (e.target.id === 'cbQ') { S.q = e.target.value; const x = document.createElement('div'); x.innerHTML = CB.view.clients(); $('#cbL', el).innerHTML = x.querySelector('#cbL').innerHTML; } };
  el.onchange = async e => {
    const t = e.target; if (t.id === 'cbVal') { keep(); S.to.value = t.value; draw(); } if (t.id === 'cbPr') S.promo = t.value;
    if (t.id === 'cbAuto') { try { await CB.api('auto', { on: t.checked }); CB.d.auto = t.checked; toast(t.checked ? 'Напоминания включены' : 'Напоминания выключены'); } catch (x) { t.checked = !t.checked; toast(x.message); } }
    if (t.id === 'cbImg' && t.files[0]) { try { CB.img = await CB.shrink(t.files[0]); const p = $('#cbPv', el); p.src = CB.img; p.hidden = false; } catch (x) { CB.img = ''; t.value = ''; toast(x.message); } }
  };
  el.onclick = async e => {
    const b = e.target.closest('button'); if (!b || !CB.d) return; const d = b.dataset, invite = `Assalomu alaykum! MITAL mijozlari uchun ilova: qarzingiz, nakladnoylar, to'lovlar va narxlar.\nHavolani oching, «Start» bosing va raqamingizni yuboring:\nhttps://t.me/${CB.d.bot}`;
    if (d.tab) { keep(); S.tab = d.tab; draw(); return; }
    if (d.f !== undefined) { S.f = d.f; draw(); return; }
    if (d.to) { keep(); S.to = { kind: d.to, value: '' }; draw(); return; }
    if (d.chat !== undefined) { S.chat = +d.chat; S.tab = 'talk'; S.reply = ''; draw(); if (S.chat && CB.unread().has(S.chat)) CB.api('read', { chat: S.chat }).then(load).catch(() => {}); return; }
    if (b.id === 'cbCopy' || d.inv !== undefined) { try { await navigator.clipboard.writeText(invite); toast('Приглашение скопировано. Отправьте его клиенту.'); } catch { modal(`<h3>Приглашение</h3><textarea rows="6" style="width:100%" readonly>${esc(invite)}</textarea>`); } return; }
    if (b.id === 'cbSay') { const text = $('#cbTx', el).value.trim(); if (!text) return toast('Напишите ответ'); return run(b, async () => { const r = await CB.api('say', { chat: S.chat, text }); S.reply = ''; return r; }, 'Отправлено клиенту'); }
    if (b.id === 'cbCast') {
      keep(); const n = +($('#cbN', el).dataset.n || 0); if (!S.text.trim() && !S.promo) return toast('Напишите текст'); if (['city', 'agent'].includes(S.to.kind) && !S.to.value) return toast('Выберите, кому отправить'); if (!n) return toast('В этой группе нет клиентов с приложением');
      if (!confirm(`Отправить сообщение клиентам: ${n}?\n${label()}`)) return; return run(b, async () => { const r = await CB.api('cast', { text: S.text, promo: S.promo || null, to: S.to, label: label() }); S.text = ''; S.promo = ''; return r; }, 'Рассылка отправляется');
    }
    if (b.id === 'cbAdd') return run(b, async () => { const r = await CB.api('promo', { title: $('#cbT', el).value, text: $('#cbTx', el).value, until: $('#cbU', el).value, data: CB.img || '' }); CB.img = ''; return r; }, 'Акция добавлена');
    if (d.do) {
      const body = { id: +d.id }; if (d.on !== undefined) body.on = !!d.on; if (['link', 'request'].includes(d.do)) body.yes = !!d.yes;
      if (d.do === 'off' && !confirm('Отключить клиента от приложения?')) return;
      if (d.do === 'close') { const v = prompt('Что ответить клиенту? Можно оставить пустым, тогда он узнает только, что проверка закончена.', ''); if (v === null) return; body.note = v; }
      return run(b, () => CB.api(d.do, body), 'Готово');
    }
  };
  try { await load(); } catch (e) { body.innerHTML = `<p class="neg" role="alert">${esc(e.message)}</p>`; return; }
  CB.timer = setInterval(() => {
    if (!body.isConnected) return clearInterval(CB.timer);
    const a = document.activeElement; if (document.hidden || (el.contains(a) && /TEXTAREA|INPUT|SELECT/.test(a.tagName)) || S.tab === 'promo') return; keep(); load().catch(() => {});
  }, 45000);
};

document.head.insertAdjacentHTML('beforeend', `<style>
.cb{display:flex;flex-direction:column;gap:14px;max-width:860px}.cb>*{min-width:0}.cb textarea,.cb select,.cb input[type=search]{width:100%;margin-top:10px;font:inherit;min-height:44px}
.cb-row{display:flex;gap:12px;justify-content:space-between;align-items:flex-start;padding:13px 0;border-top:1px solid var(--line)}.cb-row:first-child{border-top:0}.cb-row p{margin:3px 0 0;overflow-wrap:anywhere}
.cb-m{flex:1;min-width:0}.cb-b{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}.cb-b .btn{min-height:40px}
.cb-chat{display:flex;width:100%;gap:12px;justify-content:space-between;text-align:left;background:none;border:0;border-top:1px solid var(--line);padding:13px 0;font:inherit;color:var(--text);cursor:pointer;min-height:56px}.cb-chat:first-child{border-top:0}.cb-chat small{color:var(--text-2);display:block;margin-top:3px}.cb-chat>small{white-space:nowrap}
.cb-th{display:flex;flex-direction:column;gap:8px;max-height:52vh;overflow:auto;padding:4px 0}.cb-msg{align-self:flex-start;max-width:86%;padding:10px 14px;border-radius:14px 14px 14px 4px;background:var(--card-2);border:1px solid var(--line);white-space:pre-wrap;overflow-wrap:anywhere}.cb-msg small{display:block;color:var(--text-2);font-size:12px;margin-top:4px}
.cb-msg.boss{align-self:flex-end;background:var(--brand-50);border-color:var(--brand-100);border-radius:14px 14px 4px 14px}.cb-msg.bad{border-color:var(--st-crit-text)}
.cb-inv{gap:10px;flex-wrap:wrap;margin:10px 0}.cb-sw{display:flex;gap:10px;align-items:flex-start;margin-top:12px;cursor:pointer}.cb-sw input{width:20px;height:20px;flex:none;margin:1px 0 0}
.cb-pr{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px}.cb-p{display:flex;flex-direction:column;gap:6px}.cb-p img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:14px}.cb-p.off{opacity:.55}#cbPv{max-width:220px;border-radius:14px;margin-top:10px}#cbPv[hidden]{display:none}
@media(max-width:640px){.cb .form{display:grid;grid-template-columns:minmax(0,1fr)}.cb .form input{width:100%;min-width:0;max-width:100%}.cb-row{flex-direction:column}.cb-b{justify-content:flex-start}}
</style>`);

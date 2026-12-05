// Конкуренты (#/rivals, 04.12.2026): всё о конкурентах в одном месте — их товары и цены (опт для точки и цена на полке), акции,
// скидки, условия договоров, где их товар стоит, фото ценников и листовок. Заполняется само: агенты рассказывают ассистенту
// (утренний отчёт, отчёт после визита, фото) → team-bot пишет competitor_info; можно дописать и здесь. Повторы не пишутся,
// новая цена того же товара не стирает старую — она уходит в историю («было → стало»).
// Дорога: Бренды → Бренд (цены · акции и скидки · договоры · товары · где стоит · фото). Поиск сверху: бренд, товар, клиент.
// SQL: supabase/migrations/20261204000001_rivals_photos.sql. Фото — общие функции базы клиентов (kb.js: KB.gallery/fill/upload/view).
window.EXT_PAGES = window.EXT_PAGES || {};

const RV = {
  SQL: '20261204000001_rivals_photos.sql', CACHE: 'crm_rv_v1', FRESH_DAYS: 7, PROMO_DAYS: 45,
  KINDS: [['price', '💲', 'Цены'], ['promo', '🎁', 'Акции'], ['discount', '🏷', 'Скидки'], ['contract', '📄', 'Условия договора'], ['product', '📦', 'Товары'], ['note', '📝', 'Заметки']],
  SIDE: { buy: 'опт для точки', sell: 'на полке' },
  rows: [], loaded: false, err: '', noSql: false, at: null, q: '', reg: '', kind: 'all', busy: false,

  kindOf: k => RV.KINDS.find(x => x[0] === k) || RV.KINDS[5],
  key: s => KB.norm(s).replace(/ /g, ''),
  rkey: r => [RV.key(r.brand), RV.key(r.product), r.kind, r.side || '', RV.key(r.region)].join('|'),
  day: r => String(r.seen_day || r.created_at || '').slice(0, 10),
  fresh: r => !r.replaced_by && RV.day(r) >= UI.localDate(Date.now() - RV.FRESH_DAYS * 864e5),
  price: r => (r.price == null ? '' : `${KB.money(Number(r.price), r.currency)}${r.unit ? '/' + r.unit : ''}`),
  // a promo / discount is «active» until its date, or 45 days after it was last heard of when nobody said until when
  active: r => !r.replaced_by && (r.valid_to ? r.valid_to >= UI.localDate(Date.now()) : RV.day(r) >= UI.localDate(Date.now() - RV.PROMO_DAYS * 864e5)),
  who: r => [r.agent, r.source === 'crm' ? 'CRM' : r.photo ? 'фото' : 'Telegram'].filter(Boolean).join(' · '),
  detail: r => String(r.detail || '').replace(/(^|\s*·\s*)(со слов агента|с фото агента)[^·]*$/i, '').trim(),

  cacheLoad() { try { const c = JSON.parse(localStorage.getItem(RV.CACHE) || 'null'); if (c && c.owner === KB.owner() && Array.isArray(c.rows)) { RV.rows = c.rows; RV.at = c.at; RV.loaded = true; } } catch { /* none */ } },
  cacheSave() { try { localStorage.setItem(RV.CACHE, JSON.stringify({ owner: KB.owner(), at: RV.at, rows: RV.rows })); } catch { /* full */ } },
  async pull() {
    const sb = window.AUTH?.sb, me = KB.owner();
    if (!sb || !me) { RV.err = 'Войдите в CRM своим логином, чтобы увидеть конкурентов'; return; }
    if (navigator.onLine === false) return;
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('competitor_info').select('*').eq('owner_id', me).order('id').range(from, from + 999);
      if (error) { if (/competitor_info|42P01|PGRST20[45]|schema cache|permission denied/i.test(error.message || error.code || '')) { RV.noSql = true; RV.err = ''; } else RV.err = 'Не удалось загрузить: ' + (error.message || error); return; }
      all.push(...data); if (data.length < 1000) break;
    }
    RV.rows = all; RV.at = new Date().toISOString(); RV.loaded = true; RV.noSql = false; RV.err = ''; RV.cacheSave();
    if (!KB.photos.length) await KB.pullExtra();
  },
  // a new record: the same thing (brand + product + kind + side + region) with a new value replaces the old one
  async add(r, replaces = 0) {
    const sb = window.AUTH?.sb, me = KB.owner(); if (!sb || !me) throw new Error('Войдите в CRM');
    const body = { owner_id: me, source: 'crm', brand: r.brand, product: r.product || '', kind: r.kind, price: r.price, currency: r.price != null ? r.currency || 'USD' : null, unit: r.unit || '', side: r.price != null ? r.side || 'buy' : '',
      detail: r.detail || '', region: r.region || '', client: r.client || '', agent: window.AUTH?.profile?.full_name || '', seen_day: r.seen_day || UI.localDate(Date.now()), valid_to: r.valid_to || null };
    const { data, error } = await sb.from('competitor_info').insert(body).select().single(); if (error) throw error;
    const old = RV.rows.filter(x => !x.replaced_by && x.id !== data.id && ((data.kind !== 'note' && RV.rkey(x) === RV.rkey(data)) || x.id === replaces)).map(x => x.id);
    if (old.length) { const { error: e2 } = await sb.from('competitor_info').update({ replaced_by: data.id }).in('id', old); if (e2) throw e2; for (const x of RV.rows) if (old.includes(x.id)) x.replaced_by = data.id; }
    RV.rows.push(data); RV.cacheSave(); return data;
  },
  async del(id) {
    const { error } = await window.AUTH.sb.from('competitor_info').delete().eq('id', id); if (error) throw error;
    RV.rows = RV.rows.filter(r => r.id !== id); for (const r of RV.rows) if (r.replaced_by === id) r.replaced_by = null; RV.cacheSave();
  },

  // one card per brand (spelling, case and Cyrillic do not split a brand)
  brands() {
    const m = new Map();
    for (const r of RV.rows) {
      const k = RV.key(r.brand); if (!k) continue;
      const b = m.get(k) || { key: k, names: new Map(), all: [], now: [], photos: [] };
      b.names.set(r.brand, (b.names.get(r.brand) || 0) + 1); b.all.push(r); if (!r.replaced_by) b.now.push(r);
      m.set(k, b);
    }
    for (const p of KB.photos) if (p.brand) { const b = m.get(RV.key(p.brand)); if (b) b.photos.push(p); }
    for (const b of m.values()) {
      b.name = [...b.names].sort((x, y) => y[1] - x[1])[0][0];
      b.updated = b.all.reduce((s, r) => (RV.day(r) > s ? RV.day(r) : s), '');
      b.fresh = b.now.filter(RV.fresh).length;
      b.promos = b.now.filter(r => ['promo', 'discount'].includes(r.kind) && RV.active(r)).length;
      b.prices = b.now.filter(r => r.kind === 'price' && r.price != null);
      b.regions = [...new Set(b.now.map(r => r.region).filter(Boolean))];
      b.clients = [...new Set(b.now.map(r => r.client).filter(Boolean))];
    }
    return [...m.values()];
  },
  params() { const i = location.hash.indexOf('?'); return Object.fromEntries(new URLSearchParams(i < 0 ? '' : location.hash.slice(i + 1))); },
  href(p) { const s = new URLSearchParams(Object.entries(p).filter(([, v]) => v)).toString(); return '#/rivals' + (s ? '?' + s : ''); },
  inReg: r => !RV.reg || r.region === RV.reg,
};

window.EXT_PAGES.rivals = async el => {
  const P = RV.params();
  if (!RV.loaded) RV.cacheLoad();
  el.innerHTML = `<div class="kb rv">
    <div class="page-head"><div><h2>Конкуренты</h2><div class="sub" id="rvSub">Загрузка…</div></div>
      <div class="actions"><button class="btn gray" id="rvXl" type="button">⬇ Excel</button><button class="btn gray" id="rvRe" type="button" title="Обновить из базы">🔄</button><button class="btn" id="rvNew" type="button">＋ Записать</button></div></div>
    <div class="kb-search"><input id="rvQ" type="search" placeholder="Поиск: бренд, товар (5W-30), клиент, условие («10+1», «отсрочка»)…" autocomplete="off" aria-label="Поиск по конкурентам"><span class="kb-qx" id="rvQx" hidden>✕</span></div>
    <div id="rvMsg"></div><div id="rvBody"><div class="soon">Загрузка…</div></div></div>`;
  const body = $('#rvBody', el), q = $('#rvQ', el);
  if (typeof REV !== 'undefined') REV.banner($('.kb', el)); // 05.12: «N записей ждут вашей проверки» → #/review
  q.value = RV.q;
  let B = RV.brands();

  const head = () => {
    const now = RV.rows.filter(r => !r.replaced_by);
    $('#rvSub', el).textContent = `${B.length} ${UI.plural(B.length, 'бренд', 'бренда', 'брендов')} · записей ${now.length}${RV.at ? ` · обновлено ${new Date(RV.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : ''}`;
    $('#rvMsg', el).innerHTML = RV.noSql ? `<div class="panel kb-warn"><b>Нужно один раз включить раздел «Конкуренты».</b> Supabase → SQL Editor → вставьте SQL → Run. Он же включает фото в базе клиентов.
        <div class="bar" style="margin-top:8px"><button class="btn" id="rvSql" type="button">📋 Скопировать SQL</button><a class="btn gray" href="https://supabase.com/dashboard/project/oxchgcfyzszemqlvdjjr/sql/new" target="_blank" rel="noopener">Открыть SQL Editor</a></div></div>`
      : RV.err ? `<div class="panel kb-warn">${esc(RV.err)}</div>` : '';
    const sq = $('#rvSql', el); if (sq) sq.onclick = async () => {
      try { await navigator.clipboard.writeText(await (await fetch('supabase/migrations/' + RV.SQL, { cache: 'no-cache' })).text()); toast('SQL скопирован — вставьте в SQL Editor и нажмите Run'); }
      catch { toast('Не удалось скопировать: файл supabase/migrations/' + RV.SQL); }
    };
  };

  const regions = () => [...new Set(RV.rows.map(r => r.region).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
  const filters = () => {
    const rs = regions();
    return `<div class="kb-filt">${[['all', 'Все'], ['price', '💲 Цены'], ['promo', '🎁 Акции и скидки'], ['contract', '📄 Договоры']].map(([k, t]) => `<button type="button" class="kb-fb${RV.kind === k ? ' on' : ''}" data-k="${k}">${t}</button>`).join('')}
      ${rs.length > 1 ? `<select id="rvReg" class="rv-reg" aria-label="Регион"><option value="">Все регионы</option>${rs.map(r => `<option ${RV.reg === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select>` : ''}</div>`;
  };
  const kindOk = r => RV.kind === 'all' || r.kind === RV.kind || (RV.kind === 'promo' && r.kind === 'discount');

  // what changed lately: new prices (with the old one), new promos
  const feed = () => {
    const last = RV.rows.filter(r => RV.fresh(r) && RV.inReg(r) && kindOk(r)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 10);
    if (!last.length) return '';
    return UI.panel(`🆕 Новое за ${RV.FRESH_DAYS} дней`, `<div class="kb-feed">${last.map(r => {
      const was = RV.rows.filter(x => x.replaced_by === r.id && x.price != null).sort((a, b) => b.id - a.id)[0];
      const up = was && r.price != null ? (Number(r.price) > Number(was.price) ? ' <span class="rv-up">▲ дороже</span>' : Number(r.price) < Number(was.price) ? ' <span class="rv-dn">▼ дешевле</span>' : '') : '';
      return `<a class="kb-fi" href="${RV.href({ b: r.brand })}"><span class="kb-fc">${RV.kindOf(r.kind)[1]}</span><div><b>${esc(r.brand)}</b> ${esc(r.product)} ${r.price != null ? `<b>${esc(RV.price(r))}</b>${was ? ` <s class="mut">${esc(RV.price(was))}</s>` : ''}${up}` : ''}
        ${RV.detail(r) ? `<div>${esc(RV.detail(r))}</div>` : ''}<small class="mut">${UI.dm(RV.day(r))} · ${esc([r.region, r.client, RV.who(r)].filter(Boolean).join(' · '))}</small></div></a>`;
    }).join('')}</div>`, { cls: 'w12' });
  };

  const tile = b => {
    const pr = b.prices.filter(RV.inReg), ps = pr.map(r => Number(r.price)).filter(Number.isFinite), one = new Set(pr.map(r => r.currency)).size === 1;
    return `<a class="kb-tile rv-tile" href="${RV.href({ b: b.name })}"><div class="kb-tn">${esc(b.name)}${b.fresh ? ` <span class="kb-new">${b.fresh} нов.</span>` : ''}</div>
      <div class="rv-tl">${ps.length ? `💲 ${ps.length} ${UI.plural(ps.length, 'цена', 'цены', 'цен')}${one ? ` · ${KB.money(Math.min(...ps), pr[0].currency)}${Math.max(...ps) !== Math.min(...ps) ? '–' + KB.money(Math.max(...ps), pr[0].currency) : ''}` : ''}` : '<span class="mut">цен пока нет</span>'}</div>
      <div class="rv-tl">${b.promos ? `🎁 <b>${b.promos}</b> ${UI.plural(b.promos, 'акция', 'акции', 'акций')} сейчас` : '<span class="mut">акций не слышно</span>'}${b.photos.length ? ` · 📷 ${b.photos.length}` : ''}</div>
      <div class="kb-ts">${b.clients.length ? `стоит у ${b.clients.length} ${UI.plural(b.clients.length, 'клиента', 'клиентов', 'клиентов')} · ` : ''}${b.updated ? UI.dm(b.updated) : ''}${b.regions.length ? ' · ' + esc(b.regions.slice(0, 2).join(', ')) : ''}</div></a>`;
  };
  const brandsView = () => {
    const list = B.filter(b => b.now.some(r => RV.inReg(r) && kindOk(r))).sort((x, y) => y.now.length - x.now.length || x.name.localeCompare(y.name));
    return filters() + feed() + (list.length ? `<div class="kb-tiles">${list.map(tile).join('')}</div>`
      : UI.empty('Пока пусто', 'Агенты рассказывают ассистенту о конкурентах в отчётах и присылают фото ценников и листовок — всё появится здесь само. Или нажмите «＋ Записать».'));
  };

  // one brand: prices table, promos / discounts, contract terms, products, where it stands, photos
  const brandView = b => {
    const now = b.now.filter(RV.inReg), hist = r => b.all.filter(x => x.replaced_by && RV.rkey(x) === RV.rkey(r)).length;
    const was = r => b.all.filter(x => x.replaced_by === r.id).sort((a, c) => c.id - a.id)[0];
    const acts = r => `<span class="rv-acts">${hist(r) ? `<a href="#" data-h="${r.id}" title="История">🕘 ${hist(r)}</a>` : ''}<button class="btn gray sm" data-ed="${r.id}" type="button" title="Новое значение (старое уйдёт в историю)">✏️</button><button class="btn gray sm" data-del="${r.id}" type="button" title="Удалить ошибочную запись">✕</button></span>`;
    const prices = now.filter(r => r.kind === 'price').sort((a, c) => String(a.product).localeCompare(String(c.product)) || (a.side === 'sell') - (c.side === 'sell'));
    const promos = now.filter(r => ['promo', 'discount'].includes(r.kind)).sort((a, c) => RV.active(c) - RV.active(a) || RV.day(c).localeCompare(RV.day(a)));
    const timed = r => ['promo', 'discount'].includes(r.kind);
    const block = (t, rows) => rows.length ? UI.panel(t, `<ul class="kb-fl">${rows.map(r => `<li class="kb-f${!timed(r) || RV.active(r) ? '' : ' old'}"><div class="kb-fm">
        ${r.product ? `<div class="kb-ft"><b>${esc(r.product)}</b></div>` : ''}${r.price != null ? `<div class="kb-price"><b>${esc(RV.price(r))}</b></div>` : ''}<div class="kb-fd">${esc(RV.detail(r) || (r.kind === 'product' ? 'их товар стоит у клиента' : ''))}</div>
        <div class="kb-fx"><span>${UI.dateRu(RV.day(r))}</span>${r.valid_to ? `<span>до ${UI.dateRu(r.valid_to)}</span>` : ''}${timed(r) ? (RV.active(r) ? '<span class="pos">действует</span>' : '<span>прошла</span>') : ''}${r.region ? `<span>${esc(r.region)}</span>` : ''}${r.client ? `<a href="#/kb?c=${encodeURIComponent(r.client)}">${esc(r.client)}</a>` : ''}<span>${esc(RV.who(r))}</span>${RV.fresh(r) ? '<span class="kb-new">новое</span>' : ''}</div></div>${acts(r)}</li>`).join('')}</ul>`, { cls: 'w12' }) : '';
    const priceTable = prices.length ? UI.panel(`💲 Цены (${prices.length})`, `<div class="rv-tw"><table class="rv-t"><thead><tr><th>Товар</th><th>Цена</th><th>Было</th><th>Где / кто</th><th>Дата</th><th></th></tr></thead><tbody>${prices.map(r => {
      const w = was(r), diff = w && w.price != null && r.price != null ? Number(r.price) - Number(w.price) : 0;
      return `<tr><td><b>${esc(r.product || '—')}</b>${r.side ? `<br><span class="kb-side ${r.side}">${RV.SIDE[r.side]}</span>` : ''}${RV.detail(r) ? `<div class="mut rv-sm">${esc(RV.detail(r))}</div>` : ''}</td>
        <td class="rv-p">${esc(RV.price(r))}${diff ? ` <span class="${diff > 0 ? 'rv-up' : 'rv-dn'}">${diff > 0 ? '▲' : '▼'}</span>` : ''}</td><td class="mut">${w && w.price != null ? esc(RV.price(w)) : ''}</td>
        <td class="rv-sm">${esc([r.region, r.client].filter(Boolean).join(' · '))}<div class="mut">${esc(RV.who(r))}</div></td><td class="rv-sm">${UI.dm(RV.day(r))}</td><td>${acts(r)}</td></tr>`;
    }).join('')}</tbody></table></div>`, { cls: 'w12' }) : '';
    const where = [...new Set(now.map(r => r.client).filter(Boolean))];
    return `<div class="kb-dh panel"><div class="kb-dn"><h3>${esc(b.name)}</h3><div class="mut">${[b.regions.join(', '), `${b.now.length} ${UI.plural(b.now.length, 'запись', 'записи', 'записей')}`, b.updated ? 'последнее: ' + UI.dateRu(b.updated) : ''].filter(Boolean).map(esc).join(' · ')}</div></div>
        <div class="bar kb-da"><button class="btn" id="rvAdd" type="button">＋ Записать о ${esc(b.name)}</button><label class="btn gray kb-up">📷 Фото<input type="file" accept="image/*" multiple hidden id="rvPh"></label></div></div>
      ${filters()}
      ${RV.kind === 'all' || RV.kind === 'price' ? priceTable : ''}
      ${RV.kind === 'all' || RV.kind === 'promo' ? block(`🎁 Акции и скидки (${promos.filter(RV.active).length} действуют)`, promos) : ''}
      ${RV.kind === 'all' || RV.kind === 'contract' ? block('📄 Условия договора', now.filter(r => r.kind === 'contract')) : ''}
      ${RV.kind === 'all' ? block('📦 Товары без цены', now.filter(r => r.kind === 'product')) + block('📝 Заметки', now.filter(r => r.kind === 'note')) : ''}
      ${where.length ? UI.panel(`🏪 Где стоит (${where.length})`, `<div class="rv-where">${where.map(c => `<a class="kb-chip" href="#/kb?c=${encodeURIComponent(c)}">${esc(c)}</a>`).join('')}</div>`, { cls: 'w12' }) : ''}
      ${UI.panel(`📷 Фото${b.photos.length ? ` (${b.photos.length})` : ''}`, b.photos.length ? KB.gallery(b.photos) : '<p class="mut" style="margin:0">Агент фотографирует ценник, листовку акции или договор конкурента и шлёт ассистенту — фото и цены с него появятся здесь.</p>', { cls: 'w12' })}`;
  };

  const searchView = s => {
    const w = KB.norm(s).split(' ').filter(Boolean);
    const rows = RV.rows.filter(r => !r.replaced_by && RV.inReg(r) && w.every(x => KB.norm([r.brand, r.product, r.detail, r.client, r.region].join(' ')).includes(x))).sort((a, b) => RV.day(b).localeCompare(RV.day(a))).slice(0, 60);
    return rows.length ? `<div class="kb-list">${rows.map(r => `<a class="kb-row" href="${RV.href({ b: r.brand })}"><div class="kb-av on">${RV.kindOf(r.kind)[1]}</div><div class="kb-rm"><div class="kb-rn">${esc(r.brand)} ${esc(r.product)} ${r.price != null ? `· ${esc(RV.price(r))}` : ''}</div><div class="kb-rs">${esc([RV.detail(r), r.client, r.region].filter(Boolean).join(' · '))}</div></div><div class="kb-rr"><small>${UI.dm(RV.day(r))}</small></div></a>`).join('')}</div>`
      : `<p class="mut" style="padding:14px">Ничего не найдено по «${esc(s)}».</p>`;
  };

  const form = (pre = {}, replaces = 0) => {
    const r = pre, m = modal(`<h3>${replaces ? 'Новое значение' : 'Записать о конкуренте'}</h3>
      <div class="form kb-form">
        <label>Бренд / фирма<input id="fB" value="${esc(r.brand || '')}" placeholder="Mannol, ZIC, «Ravshan Oil»" list="rvBrands"></label><datalist id="rvBrands">${B.map(b => `<option value="${esc(b.name)}">`).join('')}</datalist>
        <label>Что<select id="fK">${RV.KINDS.map(([k, i, t]) => `<option value="${k}" ${k === (r.kind || 'price') ? 'selected' : ''}>${i} ${t}</option>`).join('')}</select></label>
        <label style="grid-column:1/-1">Товар<input id="fPr0" value="${esc(r.product || '')}" placeholder="5W-30 SN 4л"></label>
        <label data-for="price">Цена<input id="fPr" type="number" step="0.01" min="0" inputmode="decimal" value="${r.price ?? ''}"></label>
        <label data-for="price">Валюта<select id="fCu">${['USD', 'UZS', 'RUB', 'EUR'].map(x => `<option ${x === (r.currency || 'USD') ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label data-for="price">За<input id="fU" value="${esc(r.unit || 'шт')}" placeholder="шт / л / коробка"></label>
        <div data-for="price" class="kb-sides"><label><input type="radio" name="fSd" value="buy" ${r.side !== 'sell' ? 'checked' : ''}> опт для точки</label><label><input type="radio" name="fSd" value="sell" ${r.side === 'sell' ? 'checked' : ''}> цена на полке</label></div>
        <label style="grid-column:1/-1">Условия / подробно<textarea id="fD" rows="3" placeholder="10+1 до конца месяца; скидка 5% от 50 коробок; отсрочка 30 дней…">${esc(RV.detail(r))}</textarea></label>
        <label>Регион<input id="fR" value="${esc(r.region || RV.reg || '')}" list="rvRegs"></label><datalist id="rvRegs">${regions().map(x => `<option value="${esc(x)}">`).join('')}</datalist>
        <label>У какого клиента<input id="fC" value="${esc(r.client || '')}"></label>
        <label data-for="to">Акция до<input id="fT" type="date" value="${r.valid_to || ''}"></label></div>
      ${replaces ? '<p class="mut" style="margin:8px 0 0">Прежнее значение не удалится — уйдёт в историю.</p>' : ''}
      <div class="bar" style="margin-top:12px"><span class="spacer"></span><button class="btn gray" id="fX" type="button">Отмена</button><button class="btn" id="fOk" type="button">Сохранить</button></div>`);
    const K = $('#fK', m.el), show = () => m.el.querySelectorAll('[data-for]').forEach(x => { x.hidden = x.dataset.for === 'price' ? !['price', 'discount'].includes(K.value) : !['promo', 'discount', 'contract'].includes(K.value); });
    K.onchange = show; show();
    $('#fX', m.el).onclick = m.close;
    $('#fOk', m.el).onclick = async () => {
      const brand = $('#fB', m.el).value.trim(); if (!brand) return toast('Какой бренд / фирма?');
      const pr = $('#fPr', m.el).value.trim(), k = K.value;
      const rec = { brand, kind: k, product: $('#fPr0', m.el).value.trim(), price: ['price', 'discount'].includes(k) && pr !== '' ? Number(pr) : null, currency: $('#fCu', m.el).value, unit: $('#fU', m.el).value.trim(),
        side: m.el.querySelector('[name=fSd]:checked')?.value, detail: $('#fD', m.el).value.trim(), region: $('#fR', m.el).value.trim(), client: $('#fC', m.el).value.trim(), valid_to: ['promo', 'discount', 'contract'].includes(k) ? $('#fT', m.el).value : '' };
      if (!rec.product && !rec.detail && rec.price == null) return toast('Заполните товар, цену или условия');
      $('#fOk', m.el).disabled = true;
      try { await RV.add(rec, replaces); m.close(); toast('Записано'); B = RV.brands(); location.hash = RV.href({ b: brand }); route(); }
      catch (err) { $('#fOk', m.el).disabled = false; toast(err.message || String(err)); }
    };
  };

  const draw = () => {
    head();
    const s = RV.q.trim(); $('#rvQx', el).hidden = !s;
    const b = P.b && B.find(x => x.key === RV.key(P.b));
    body.innerHTML = s ? searchView(s) : P.b ? `<nav class="kb-crumbs"><a href="#/rivals">Все конкуренты</a><i>›</i><span>${esc(b?.name || P.b)}</span></nav>` + (b ? brandView(b) : UI.empty('Бренд не найден', 'Возможно, записи удалены.')) : brandsView();
    bind(s ? null : b);
  };
  const bind = b => {
    body.querySelectorAll('[data-k]').forEach(x => x.onclick = () => { RV.kind = x.dataset.k; draw(); });
    const rg = $('#rvReg', body); if (rg) rg.onchange = () => { RV.reg = rg.value; draw(); };
    KB.fill(body);
    if (!b) return;
    const byId = id => b.all.find(r => r.id === +id);
    $('#rvAdd', body).onclick = () => form({ brand: b.name, region: RV.reg });
    body.querySelectorAll('[data-ph]').forEach(x => x.onclick = () => KB.view(b.photos.find(p => p.id === +x.dataset.ph), () => { B = RV.brands(); draw(); }));
    const up = $('#rvPh', body);
    up.onchange = async () => {
      const files = [...up.files]; if (!files.length) return;
      toast('Загружаю фото…');
      try { for (const fl of files) await KB.upload(fl, { kind: 'rival', brand: b.name, client: '' }); toast('Фото добавлено'); B = RV.brands(); draw(); }
      catch (err) { toast('Не удалось: ' + (err.message || err)); }
    };
    body.querySelectorAll('[data-ed]').forEach(x => x.onclick = () => { const r = byId(x.dataset.ed); form(r, r.id); });
    body.querySelectorAll('[data-del]').forEach(x => x.onclick = async () => {
      const r = byId(x.dataset.del); if (!confirm(`Удалить ошибочную запись?\n\n${r.brand} ${r.product} ${RV.price(r)} ${RV.detail(r)}\n\nЕсли это новое значение — нажмите ✏️, тогда старое останется в истории.`)) return;
      try { await RV.del(r.id); toast('Удалено'); B = RV.brands(); draw(); } catch (err) { toast(err.message || String(err)); }
    });
    body.querySelectorAll('[data-h]').forEach(a => a.onclick = ev => {
      ev.preventDefault(); const r = byId(a.dataset.h), all = b.all.filter(x => RV.rkey(x) === RV.rkey(r)).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
      const m = modal(`<h3>История: ${esc(`${r.brand} ${r.product}`.trim())}</h3><ul class="kb-fl kb-tl">${all.map(x => `<li class="kb-f${x.replaced_by ? ' old' : ''}"><div class="kb-fm"><div class="kb-fd"><b>${esc(x.price != null ? RV.price(x) : RV.detail(x) || '—')}</b>${x.price != null && RV.detail(x) ? ' · ' + esc(RV.detail(x)) : ''}</div><div class="kb-fx"><span>${UI.dateRu(RV.day(x))}</span><span>${esc(RV.who(x))}</span>${x.replaced_by ? '' : '<span class="pos">сейчас</span>'}</div></div></li>`).join('')}</ul><div class="bar"><span class="spacer"></span><button class="btn gray" id="hX" type="button">Закрыть</button></div>`);
      $('#hX', m.el).onclick = m.close;
    });
  };

  let t = 0;
  q.oninput = () => { clearTimeout(t); t = setTimeout(() => { RV.q = q.value; draw(); }, 120); };
  q.onkeydown = ev => { if (ev.key === 'Escape') { q.value = RV.q = ''; draw(); } };
  $('#rvQx', el).onclick = () => { q.value = RV.q = ''; draw(); q.focus(); };
  body.addEventListener('click', ev => { if (ev.target.closest('.kb-row')) { RV.q = ''; q.value = ''; } });
  $('#rvNew', el).onclick = () => form({ region: RV.reg });
  $('#rvRe', el).onclick = async () => { $('#rvRe', el).disabled = true; await RV.pull(); await KB.pullExtra(); B = RV.brands(); draw(); $('#rvRe', el).disabled = false; if (!RV.err && !RV.noSql) toast('Обновлено'); };
  $('#rvXl', el).onclick = () => {
    const rows = [['Бренд', 'Что', 'Товар', 'Цена', 'Валюта', 'За', 'Опт / полка', 'Условия', 'Регион', 'Клиент', 'Кто сообщил', 'Дата', 'Акция до', 'Актуально']];
    for (const r of RV.rows.slice().sort((a, b) => String(a.brand).localeCompare(String(b.brand)) || a.id - b.id)) rows.push([r.brand, RV.kindOf(r.kind)[2], r.product, r.price ?? '', r.price != null ? r.currency : '', r.unit, RV.SIDE[r.side] || '', RV.detail(r), r.region, r.client, RV.who(r), RV.day(r), r.valid_to || '', r.replaced_by ? 'старое' : 'да']);
    if (rows.length < 2) return toast('Пока пусто');
    UI.csv('конкуренты-' + UI.localDate(Date.now()), rows);
  };
  if (P.b !== RV.shown) window.scrollTo(0, 0);
  RV.shown = P.b || null;

  draw();
  if (!RV.busy) { RV.busy = true; try { await RV.pull(); } finally { RV.busy = false; } if (document.body.contains(body)) { B = RV.brands(); draw(); } }
};

(() => {
  const css = document.createElement('style');
  css.textContent = `
.rv-tile .rv-tl{font-size:13.5px;margin-top:6px;color:var(--text-2)}
.rv-reg{margin-left:auto;min-height:32px;border-radius:16px;padding:4px 10px;font:inherit;font-size:13px}
.rv-tw{overflow-x:auto}.rv-t{width:100%;border-collapse:collapse;font-size:14px}.rv-t th{text-align:left;font-size:12px;color:var(--muted);font-weight:500;padding:6px 8px;border-bottom:1px solid var(--line)}
.rv-t td{padding:8px;border-top:1px solid var(--line);vertical-align:top}.rv-t .rv-p{font-weight:700;font-size:16px;white-space:nowrap}.rv-sm{font-size:12.5px}
.rv-up{color:#c0392b;font-size:12px;font-weight:600}.rv-dn{color:#1b7a36;font-size:12px;font-weight:600}
.rv-acts{flex:none;display:inline-flex;gap:4px;align-items:center;white-space:nowrap}.rv-acts a{font-size:12px;color:var(--brand);text-decoration:none;margin-right:4px}.rv-acts .btn{min-height:28px;padding:2px 7px}
.rv-where{display:flex;flex-wrap:wrap;gap:6px}.rv-where .kb-chip{text-decoration:none;font-size:13px;padding:4px 10px}
@media (max-width:640px){.rv-t th:nth-child(3),.rv-t td:nth-child(3){display:none}.rv-reg{margin-left:0;width:100%}}`;
  document.head.appendChild(css);
})();

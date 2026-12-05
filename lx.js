// Extra LINKO data (orders, products, payments, returns, debt by age, buying frequency, agents' working day,
// refusals, LINKO stock recommendation, profit by product). The list of LINKO sections lives in linko-jobs.json:
// both the bookmark and the Google auto-loader take it from there, so new data needs no new bookmark or script.
// Everything is kept in the synced state (ext.lx) and shown on the pages below and in the client card.
window.EXT_PAGES = window.EXT_PAGES || {};

const LX = {
  jobs: [],
  ready: null,
  load() { return (LX.ready ||= fetch('linko-jobs.json', { cache: 'no-cache' }).then(r => r.json()).then(j => (LX.jobs = Array.isArray(j) ? j : [])).catch(() => [])); },
  fill(path, from, to) { return path.replace(/\{from\}/g, from).replace(/\{to\}/g, to); },
  // the same picking as in the auto-loader script: dotted paths, kept flat ("user.first_name")
  get(o, k) { if (o == null) return undefined; if (Object.prototype.hasOwnProperty.call(o, k)) return o[k]; return k.split('.').reduce((v, p) => (v == null ? undefined : v[p]), o); },
  pick(row, keys) { if (!keys || !keys.length || row == null || typeof row !== 'object') return row; const o = {}; for (const k of keys) { const v = LX.get(row, k); if (v !== undefined && v !== null && v !== '') o[k] = v; } return o; },
  st() { return CRMLocal.ext().lx || null; },
  d(id) {
    const base = (LX.st()?.d || {})[id] || [], L = LX.live, rows = L?.data?.[id];
    if (!rows) return base;
    const s = LX.st() || {};
    const fileAt = L.src[id] === 'fast' ? s.fastAt || s.at : s.at;
    if (fileAt && fileAt > L.at) return base; // the Google file (or «🔄 Обновить») is newer than the live answer
    if (!L.date[id]) return rows; // a snapshot (debts, agents' day): the live one replaces it whole
    if (s.from && s.from > L.day) return base; // a new plan period has not reached this device yet
    const k = id + '|' + L.v + '|' + (s.at || '') + '|' + (s.fastAt || ''), m = LX._live || (LX._live = {});
    if (m[id]?.k === k) return m[id].rows;
    // today's rows come live from LINKO, the earlier days of the period stay from the files
    const f = L.date[id], out = base.filter(r => LX.day(r[f]) !== L.day).concat(rows.filter(r => LX.day(r[f]) === L.day));
    m[id] = { k, rows: out };
    return out;
  },
  // today's sections straight from LINKO (live.js): { v, at, day, data: {id: rows}, date: {id: date field}, src: {id: 'fast'|'extra'} }; memory only
  live: null,
  has() { const s = LX.st(); return !!(s && s.d && Object.keys(s.d).length); },
  // bookmark: one message per section; auto-loader: one file with all sections
  put(id, rows, meta = {}) {
    const x = CRMLocal.ext(), job = LX.jobs.find(j => j.id === id);
    const cur = x.lx && x.lx.from === meta.from ? x.lx : { d: {}, errors: {} };
    if (!(meta.error && !(rows || []).length && cur.d[id])) cur.d[id] = (rows || []).map(r => LX.pick(r, job?.pick)); // a failed section keeps the previous data
    if (meta.error) cur.errors[id] = meta.error; else delete cur.errors[id];
    x.lx = { ...cur, at: meta.at || new Date().toISOString(), from: meta.from, to: meta.to, src: meta.src || 'bookmark' };
    LX.cache = null; CRMLocal.touch();
  },
  importSnap(snap) {
    if (!snap || !snap.data) return false;
    const x = CRMLocal.ext();
    const prev = x.lx && x.lx.from === snap.from ? x.lx.d || {} : {};
    const fastAt = x.lx && x.lx.from === snap.from ? x.lx.fastAt : undefined;
    x.lx = { at: snap.at, from: snap.from, to: snap.to, src: 'auto', errors: snap.errors || {}, d: {}, fastAt };
    for (const id of Object.keys(prev)) if (!snap.data[id]) x.lx.d[id] = prev[id]; // a section that failed this time, or comes in its own 5-minute file (payments), keeps its data
    for (const [id, rows] of Object.entries(snap.data)) { const job = LX.jobs.find(j => j.id === id); x.lx.d[id] = (rows || []).map(r => LX.pick(r, job?.pick)); }
    LX.cache = null; CRMLocal.touch(); return true;
  },

  // payments every 5 minutes (linko-fast.json): only these sections are replaced
  importFast(snap) {
    if (!snap || !snap.data) return false;
    const x = CRMLocal.ext();
    if (!x.lx || x.lx.from !== snap.from) x.lx = { at: snap.at, from: snap.from, to: snap.to, src: 'auto', errors: {}, d: {} };
    for (const [id, rows] of Object.entries(snap.data)) { const job = LX.jobs.find(j => j.id === id); x.lx.d[id] = (rows || []).map(r => LX.pick(r, job?.pick)); delete x.lx.errors?.[id]; }
    x.lx.fastAt = snap.at; LX.cache = null; CRMLocal.touch(); return true;
  },
  // when the payments were last taken from LINKO
  // …or straight from LINKO a moment ago (live.js), when that is newer
  liveAt(id, f) { const L = LX.live; return L?.data?.[id] && (!f || L.at > f) ? L.at : f; },
  payAt() { const s = LX.st(); return LX.liveAt('pays', s ? s.fastAt || s.at : null); },
  ordAt() { const s = LX.st(), fast = LX.jobs.find(j => j.id === 'orders')?.every; return LX.liveAt('orders', s ? (fast && s.fastAt) || s.at : null); },

  // ---------- helpers ----------
  n: v => Number(v) || 0,
  day: v => String(v || '').slice(0, 10),
  person(o, p) { return [LX.get(o, p + '.first_name'), LX.get(o, p + '.second_name')].filter(Boolean).join(' ').trim(); },
  norm: s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9ʻ' ]+/gi, ' ').split(/\s+/).filter(Boolean).sort().join(' '),
  // LINKO user → the agent name used in the CRM (from the balance file), matching by the set of words
  agentName(raw) {
    if (!raw) return '';
    const S = CRMLocal.engine.getState();
    if (!LX._ag) { LX._ag = new Map(); for (const c of Object.values(S.ag.clients || {})) if (c.agent) LX._ag.set(LX.norm(c.agent), c.agent); }
    const k = LX.norm(raw); if (LX._ag.has(k)) return LX._ag.get(k);
    const words = k.split(' '); for (const [nk, name] of LX._ag) { const w2 = nk.split(' '); if (words.every(w => w2.includes(w)) || w2.every(w => words.includes(w))) return name; }
    return raw;
  },
  clientAgent(name, raw) { const S = CRMLocal.engine.getState(); return S.ag.clients?.[name]?.agent || LX.agentName(raw) || 'Без агента'; },
  // which currency the CRM shows: the most used one in the rows (dollars at MITAL)
  curOf(rows) { const c = {}; for (const r of rows) { const k = r['currency.name'] || ''; c[k] = (c[k] || 0) + 1; } return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; },
  sym(cur) { return !cur || /usd|\$|долл/i.test(cur) ? '$' : cur + ' '; },
  u(cur) { return !cur || /usd|\$|долл/i.test(cur) ? ' $' : ' ' + cur; },
  money(v, cur) { return LX.sym(cur) + UI.fmt0(v); },
  // LINKO API gives the order status as a number: 1 — new, 3 — shipped, 4 — cancelled, 5 — a request nobody has accepted yet
  // (old exports had words). Status 5 is not a sale in LINKO's client balance (05.12: №5439 $3 652,88 — «Продано» without it),
  // so it is left out of every sum like a cancelled one until LINKO accepts it; the orders page lists it apart as «ждёт подтверждения».
  dead: s => { const t = String(s ?? '').trim().toLowerCase(); return t === '4' || t === '5' || /cancel|reject|отмен|отклон|request|запрос|unconfirm/.test(t); },
  wait: s => { const t = String(s ?? '').trim().toLowerCase(); return t === '5' || /request|запрос|unconfirm/.test(t); },
  ORDER_ST: { 1: 'новый', 3: 'отгружен', 4: 'отменён', 5: 'ждёт подтверждения', new: 'новый', requested: 'запрошен', request: 'запрошен', unconfirmed: 'не подтверждён', confirmed: 'подтверждён', accepted: 'принят', ready: 'готов к отгрузке', given: 'отгружен', delivering: 'в пути', on_way: 'в пути', delivered: 'доставлен', finished: 'завершён', done: 'завершён', cancelled: 'отменён', canceled: 'отменён', rejected: 'отклонён', returned: 'возвращён', draft: 'черновик' },
  st2: s => LX.ORDER_ST[String(s).toLowerCase()] || String(s ?? '—'),
  closed: s => LX.dead(s) || String(s ?? '').trim() === '3' || /deliver|finish|done|return|достав|заверш/i.test(String(s)),
  PAY_T: { cash: 'наличные', bank: 'перечисление', card: 'карта / перечисление', transfer: 'перевод', terminal: 'терминал', click: 'Click', payme: 'Payme' },
  pt: s => LX.PAY_T[String(s).toLowerCase()] || String(s || '—'),

  // brand of a product: from the warehouse files (by name or article), otherwise the first word of the name
  brandOf(name, art) {
    if (!LX._br) {
      LX._br = { byName: new Map(), byArt: new Map() };
      for (const u of CRMLocal.engine.getState().wh.uploads || []) for (const r of u.rows || []) if (r.brand) { LX._br.byName.set(LX.norm(r.name), r.brand); if (r.art) LX._br.byArt.set(String(r.art), r.brand); }
    }
    return (art && LX._br.byArt.get(String(art))) || LX._br.byName.get(LX.norm(name)) || String(name || '').trim().split(/\s+/)[0] || '—';
  },

  // ---------- everything the pages need, computed once per data version ----------
  model() {
    const key = (LX.st()?.at || '') + '|' + (LX.st()?.fastAt || '') + '|' + (LX.live?.v || 0) + '|' + (CRMLocal.engine.getState().ag.uploads || []).length + '|' + (CRMLocal.engine.getState().wh.uploads || []).length;
    if (LX.cache && LX.cacheKey === key) return LX.cache;
    LX._ag = null; LX._br = null; LX.cacheKey = key;
    const orders = LX.d('orders'), items = LX.d('items'), pays = LX.d('pays'), rets = LX.d('returns');
    const cur = LX.curOf(orders.length ? orders : items), inCur = r => !r['currency.name'] || r['currency.name'] === cur;
    const ordById = new Map(orders.map(o => [o.id, o]));
    // a cancelled order (LINKO status 4) is not a sale: it and its goods are left out of every sum; kept aside in «dead»
    const lines = LX.mapLines(items.filter(i => inCur(i) && !LX.dead(ordById.get(i.order_id)?.status)), ordById);
    const payCur = LX.curOf(pays) || cur;
    // a payment counts when it is in the main currency (any dollar spelling counts as dollars, e.g. a card payment in "USD karta"),
    // is not a return and is positive; everything else is kept with the reason so the page can show what was left out
    const sameCur = c => !c || c === payCur || (LX.sym(c) === '$' && LX.sym(payCur) === '$');
    const why = p => !sameCur(p['currency.name']) ? 'другая валюта: ' + p['currency.name'] : p.order_return || /return|возврат/i.test(String(p.type)) ? 'возврат' : !(LX.n(p.amount) > 0) ? 'сумма ' + (p.amount ?? 'пусто') : '';
    const skipped = pays.filter(p => why(p)).map(p => ({ date: LX.day(p.created_date || p.accepted_time), time: String(p.created_date || p.accepted_time || '').slice(11, 16), ts: Date.parse(p.created_date || p.accepted_time) || 0, amount: LX.n(p.amount), real: LX.n(p.real_amount), cur: p['currency.name'] || '', type: p.type, ptype: p.payment_type, client: p['client.name'] || '', by: LX.person(p, 'user'), why: why(p) }));
    const payments = pays.filter(p => !why(p))
      .map(p => ({ date: LX.day(p.created_date || p.accepted_time), time: String(p.created_date || p.accepted_time || '').slice(11, 16), ts: Date.parse(p.created_date || p.accepted_time) || 0, amount: LX.n(p.amount), type: p.type, ptype: p.payment_type, cur: p['currency.name'] || '', client: p['client.name'] || '', agent: p['client.name'] ? LX.clientAgent(p['client.name'], LX.person(p, 'user')) : LX.agentName(LX.person(p, 'user')) || 'Без агента', by: LX.person(p, 'user'), courier: LX.person(p, 'delivery_man') }));
    // Card / bank payments: LINKO keeps them out of the transactions list, but the client balance (its «Оплачено») counts them.
    // Between two balance snapshots, per client: growth of «Оплачено» − transactions created in that same time window = paid by card / bank.
    // The window is the snapshots' own times, so a payment entered in the evening after the last snapshot is not taken for a card payment the next day.
    const ups = (CRMLocal.engine.getState().ag.uploads || []).slice().sort((a, b) => (a.taken_at < b.taken_at ? -1 : a.taken_at > b.taken_at ? 1 : a.id - b.id));
    const at = u => Date.parse(u.snap_at || u.uploaded_at || (u.taken_at + 'T23:59:59')) || 0;
    const firstTx = payments.map(p => p.date).sort()[0] || '';
    const byClient = new Map(); for (const p of payments) { if (!byClient.has(p.client)) byClient.set(p.client, []); byClient.get(p.client).push(p); }
    for (const u of ups) {
      if (firstTx && u.taken_at < firstTx) continue;
      const prev = ups.filter(x => x.period_from === u.period_from && x.taken_at < u.taken_at).pop();
      if (!prev && u.taken_at !== u.period_from) continue; // no snapshot of the day before: can't tell what was paid that day
      const t1 = prev ? at(prev) : Date.parse(u.period_from + 'T00:00:00'), t2 = at(u);
      const before = new Map((prev?.rows || []).map(r => [r.client, r.paid || 0]));
      for (const r of u.rows || []) {
        const grew = (r.paid || 0) - (before.get(r.client) || 0); if (grew <= 0.005) continue;
        const tx = (byClient.get(r.client) || []).filter(p => p.ts > t1 && p.ts <= t2).reduce((a, p) => a + p.amount, 0);
        const extra = grew - tx;
        if (extra > 0.005) payments.push({ date: u.taken_at, time: '', ts: t2, amount: Math.round(extra * 1e6) / 1e6, type: 'по балансу', ptype: 'card', cur: '', client: r.client, agent: LX.clientAgent(r.client, ''), by: '', courier: '', bal: true });
      }
    }
    // A client's «по балансу» payments can never be more than LINKO's «Оплачено» for the period minus his listed payments.
    // Without this cap a snapshot window shifted by the 16–17 grace upload (made on the 18th) missed a real payment of the 18th
    // and counted it a second time «по балансу» (05.12: Toshloq Boburjon Spets 597,52 instead of LINKO 298,76; period +$319).
    const last = ups.filter(u => !firstTx || u.taken_at >= firstTx).pop();
    if (last) {
      const paidL = new Map((last.rows || []).map(r => [r.client, r.paid || 0]));
      const txOf = new Map(); for (const p of payments) if (!p.bal && p.date >= last.period_from && p.ts <= at(last)) txOf.set(p.client, (txOf.get(p.client) || 0) + p.amount);
      const room = new Map(), drop = new Set();
      for (const p of payments.filter(x => x.bal).sort((a, b) => b.ts - a.ts)) { // newest first keep their place
        if (!room.has(p.client)) room.set(p.client, Math.max(0, (paidL.get(p.client) || 0) - (txOf.get(p.client) || 0)));
        const left = room.get(p.client);
        if (left <= 0.005) { drop.add(p); continue; }
        if (p.amount > left) p.amount = Math.round(left * 1e6) / 1e6;
        room.set(p.client, left - p.amount);
      }
      if (drop.size) for (let i = payments.length - 1; i >= 0; i--) if (drop.has(payments[i])) payments.splice(i, 1);
    }
    const ordsAll = LX.mapOrds(orders.filter(inCur)), ords = ordsAll.filter(o => !LX.dead(o.status)), dead = ordsAll.filter(o => LX.dead(o.status));
    const returns = rets.filter(r => (!r['currency.name'] || r['currency.name'] === (LX.curOf(rets) || cur)) && !/cancel|reject|отмен|отклон/i.test(String(r.status ?? ''))).map(r => ({ date: LX.day(r.created_date), status: r.status, sum: LX.n(r.total_price), client: r['client.name'] || '', agent: r['client.name'] ? LX.clientAgent(r['client.name'], LX.person(r, 'responsible_agent')) : LX.agentName(LX.person(r, 'responsible_agent')) || 'Без агента', reason: [r.reason, r.comment].filter(Boolean).join(' · ') }));
    return (LX.cache = { cur, payCur, lines, payments, skipped, ords, dead, returns });
  },
  // LINKO order rows / order product rows → the rows the pages use
  // the order's sum unrounded: total_price comes rounded to cents, fact_price (= sum − returns) is exact — 56 roundings drifted «Продано» by a cent
  mapOrds(orders) { return orders.map(o => ({ id: o.id, date: LX.day(o.created_date), time: String(o.created_date || '').slice(11, 16), status: o.status, ptype: o.payment_type, sum: o.fact_price != null && o.fact_price !== '' ? LX.n(o.fact_price) + LX.n(o.total_return_price) : LX.n(o.total_price), fact: LX.n(o.fact_price), ret: LX.n(o.total_return_price), paid: !!o.is_paid, deliver: LX.day(o.date_delivery), client: o['client.name'] || '', address: o['market.address'] || '', agent: o['client.name'] ? LX.clientAgent(o['client.name'], LX.person(o, 'user')) : LX.agentName(LX.person(o, 'user')) || 'Без агента' })); },
  mapLines(items, ordById) {
    return items.map(i => {
      const o = ordById.get(i.order_id) || {}, client = o['client.name'] || '', qty = LX.n(i.amount), ret = LX.n(i.return_amount), price = LX.n(i.price);
      return { order: i.order_id, date: LX.day(i.order_created_date || o.created_date), product: i.product_name || '—', art: i['product.vendor_code'] || i['product.code'] || '', brand: LX.brandOf(i.product_name, i['product.vendor_code'] || i['product.code']),
        qty, ret, sum: i.is_bonus ? 0 : (qty - ret) * price, bonus: !!i.is_bonus, client, agent: client ? LX.clientAgent(client, LX.person(o, 'user')) : LX.agentName(LX.person(o, 'user')) || 'Без агента' };
    });
  },
  // orders of any period before the loaded plan period, straight from LINKO (needs the LINKO key on the device); memory only
  ordX: null,
  async fetchOrds(from, to) {
    await LX.load();
    const job = id => LX.jobs.find(j => j.id === id), all = async path => {
      let out = [], next = path, n = 0;
      while (next && n++ < 400) { const j = await LIVE.api(next); if (Array.isArray(j)) { out = out.concat(j); next = null; } else { out = out.concat(j?.results || []); next = j?.next || null; } }
      return out;
    };
    const [o, i] = await Promise.all(['orders', 'items'].map(id => all(LX.fill(job(id).path, from, to)).then(r => r.map(x => LX.pick(x, job(id).pick)))));
    const cur = LX.model().cur, inCur = r => !r['currency.name'] || r['currency.name'] === cur;
    const O = o.filter(x => inCur(x) && !LX.dead(x.status)), byId = new Map(O.map(x => [x.id, x]));
    return { ords: LX.mapOrds(O), lines: LX.mapLines(i.filter(x => inCur(x) && byId.has(x.order_id)), byId) };
  },
  agentsOf(rows) { return [...new Set(rows.map(r => r.agent).filter(Boolean))].sort((a, b) => a.localeCompare(b)); },
  sumBy(rows, key, val = r => r.sum) { const m = new Map(); for (const r of rows) { const k = typeof key === 'function' ? key(r) : r[key]; m.set(k, (m.get(k) || 0) + val(r)); } return [...m.entries()].sort((a, b) => b[1] - a[1]); },

  // ---------- page frame ----------
  TABS: [['lxbrand', 'Бренды и товары'], ['lxcross', 'Кому что предложить'], ['lxpay', 'Оплаты по дням'], ['lxday', 'Заказы по дням'], ['lxage', 'Просрочка долга'], ['lxprof', 'Прибыль']],
  agent: '',
  async shell(el, tab, tools = '') {
    await CRMLocal.ready; await LX.load();
    const s = LX.st(), t = v => new Date(v).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    el.innerHTML = `<div class="page-head"><div><h2>${esc((LX.TABS.find(x => x[0] === tab) || [0, 'Данные LINKO'])[1])}</h2><div class="sub">${s ? `Заказы, оплаты, долги из LINKO на <b>${t(s.fastAt || s.at)}</b>${s.fastAt && s.fastAt !== s.at ? ` · остальные разделы на ${t(s.at)}` : ''} · период ${UI.dateRu(s.from)} — ${UI.dateRu(s.to)}${s.src === 'auto' ? ' · автозагрузка' : ' · закладка'}` : 'Ещё не загружены'}</div></div><div class="actions no-print">${tools}</div></div>
      <div id="lxBody"></div>`;
    const body = $('#lxBody', el);
    if (!LX.has()) { body.innerHTML = UI.empty('Данных из LINKO ещё нет', 'Они появятся сами после обновления скрипта автозагрузки (<a href="#/cloud">Данные → Синхронизация и настройки</a> → «Скопировать готовый скрипт» → вставить в script.google.com → setup) или сразу после нажатия закладки «⚡ В MITAL CRM» в LINKO.'); return null; }
    const errs = Object.entries(s.errors || {}); if (errs.length) body.insertAdjacentHTML('beforebegin', `<p class="mut">Не получено из LINKO: ${errs.map(([id, e]) => `${esc(LX.jobs.find(j => j.id === id)?.title || id)} (${esc(maskKey(e).slice(0, 60))})`).join(', ')}</p>`);
    return body;
  },
  agentSel(names) { return `<select id="lxAg" aria-label="Агент"><option value="">Все агенты</option>${names.map(n => `<option ${n === LX.agent ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`; },
  bindAgent(body, page) { const s = $('#lxAg', body); if (s) s.onchange = e => { LX.agent = e.target.value; route(); }; },
  cl: n => `<a class="clink" data-client="${esc(n)}">${esc(n)}</a>`,
  ag: n => `<a class="clink" data-agent="${esc(n)}">${esc(n)}</a>`,
  table(heads, rows, { max = '', id = '' } = {}) { return `<div class="tscroll"${max ? ` style="max-height:${max}"` : ''}${id ? ` id="${id}"` : ''}><table><thead><tr>${heads.map(h => `<th class="${h.startsWith('#') ? 'n' : ''}">${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`; },
  pct: (a, b) => (b > 0 ? Math.round(a / b * 100) + '%' : '—'),
};
LX.load();

// ---------- Бренды и товары ----------
EXT_PAGES.lxbrand = async el => {
  const body = await LX.shell(el, 'lxbrand', '<button class="btn gray" id="lxCsv">⬇ Excel</button>'); if (!body) return;
  const M = LX.model(), f = UI.fmt0, $$ = v => LX.money(v, M.cur);
  const L = M.lines.filter(l => !LX.agent || l.agent === LX.agent);
  if (!L.length) { body.innerHTML = LX.agentSel(LX.agentsOf(M.lines)) + UI.empty('Продаж по товарам нет', 'В этом периоде LINKO не отдал строки заказов.'); LX.bindAgent(body); return; }
  const brands = LX.sumBy(L, 'brand'), prods = new Map();
  for (const l of L) { const p = prods.get(l.product) || prods.set(l.product, { name: l.product, brand: l.brand, qty: 0, ret: 0, sum: 0, bonus: 0, clients: new Set() }).get(l.product); if (l.bonus) p.bonus += l.qty; else { p.qty += l.qty; p.ret += l.ret; p.sum += l.sum; } if (l.client) p.clients.add(l.client); }
  const P = [...prods.values()].sort((a, b) => b.sum - a.sum), total = L.reduce((a, l) => a + l.sum, 0), qty = L.reduce((a, l) => a + (l.bonus ? 0 : l.qty - l.ret), 0);
  const agents = LX.agentsOf(L), top = brands.slice(0, 8).map(b => b[0]);
  const ab = agents.map(a => { const m = new Map(LX.sumBy(L.filter(l => l.agent === a), 'brand')); return [a, m]; });
  body.innerHTML = `<div class="bar">${LX.agentSel(LX.agentsOf(M.lines))}</div>
    <div class="kpis">${UI.tile('Продано товаров', $$(total), { sub: `${f(qty)} шт. · без бонусов и возвратов`, hero: true })}${UI.tile('Брендов', String(brands.length))}${UI.tile('Товаров', String(P.length))}${UI.tile('Клиентов купили', String(new Set(L.map(l => l.client).filter(Boolean)).size))}</div>
    <div class="grid">
    ${UI.panel('Доля брендов', CH.donut(brands.map(([label, value]) => ({ label, value })), { unit: LX.u(M.cur), center: 'продано', fmt: f }), { cls: 'w6' })}
    ${UI.panel('Топ-10 товаров', CH.hbars(P.slice(0, 10).map(p => ({ label: p.name, value: p.sum })), { unit: LX.u(M.cur), fmt: f }), { cls: 'w6' })}
    ${LX.agent ? '' : UI.panel('Агенты × бренды', LX.table(['Агент', ...top.map(b => '#' + b), '#Всего'], ab.map(([a, m]) => `<tr><td>${LX.ag(a)}</td>${top.map(b => `<td class="n">${m.get(b) ? f(m.get(b)) : '<span class="mut">—</span>'}</td>`).join('')}<td class="n"><b>${f([...m.values()].reduce((x, y) => x + y, 0))}</b></td></tr>`)), { cls: 'w12', sub: 'Пустая клетка — агент этот бренд в периоде не продавал' })}
    ${UI.panel(`Товары (${P.length})`, LX.table(['Товар', 'Бренд', '#Шт.', '#Возврат', '#Сумма', '#Клиентов', '#Ср. цена', '#Бонус шт.'], P.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.brand)}</td><td class="n">${f(p.qty)}</td><td class="n">${p.ret ? `<span class="neg">${f(p.ret)}</span>` : '—'}</td><td class="n"><b>${f(p.sum)}</b></td><td class="n">${p.clients.size}</td><td class="n">${p.qty - p.ret > 0 ? UI.fmt0(p.sum / (p.qty - p.ret)) : '—'}</td><td class="n">${p.bonus ? f(p.bonus) : '—'}</td></tr>`), { max: '520px' }), { cls: 'w12' })}
    </div>`;
  LX.bindAgent(body);
  $('#lxCsv', el).onclick = () => UI.csv('товары-' + (LX.st().to || ''), [['Товар', 'Бренд', 'Шт', 'Возврат', 'Сумма', 'Клиентов'], ...P.map(p => [p.name, p.brand, p.qty, p.ret, UI.c2(p.sum), p.clients.size])]);
};

// ---------- Кому что предложить: brands a client does not take + clients who are late for their usual order ----------
EXT_PAGES.lxcross = async el => {
  const body = await LX.shell(el, 'lxcross'); if (!body) return;
  const M = LX.model(), f = UI.fmt0;
  const freq = LX.d('freq').map(r => ({ name: r.name, agent: LX.clientAgent(r.name, LX.person(r, 'responsible_agent') || (typeof r.responsible_agent === 'string' ? r.responsible_agent : '')), every: LX.n(r.frequency), last: LX.day(r.last_trade_date), days: LX.n(r.not_trade_from_day) }));
  const late = freq.filter(r => r.every > 0 && r.days > r.every && (!LX.agent || r.agent === LX.agent)).sort((a, b) => b.days / b.every - a.days / a.every);
  const L = M.lines.filter(l => l.client && (!LX.agent || l.agent === LX.agent));
  const brands = LX.sumBy(M.lines, 'brand').map(b => b[0]).slice(0, 8);
  const byClient = new Map();
  for (const l of L) { const c = byClient.get(l.client) || byClient.set(l.client, { name: l.client, agent: l.agent, sum: 0, brands: new Set() }).get(l.client); c.sum += l.sum; if (!l.bonus) c.brands.add(l.brand); }
  const C = [...byClient.values()].map(c => ({ ...c, miss: brands.filter(b => !c.brands.has(b)) })).filter(c => c.miss.length).sort((a, b) => b.sum - a.sum);
  const allAgents = [...new Set([...LX.agentsOf(M.lines), ...freq.map(r => r.agent)])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  body.innerHTML = `<div class="bar">${LX.agentSel(allAgents)}</div>
    <div class="grid">
    ${UI.panel(`⏰ Пора заказывать (${late.length})`, late.length ? LX.table(['Клиент', 'Агент', '#Обычно берёт раз в', '#Не брал', 'Последняя покупка', '#Долг'], late.slice(0, 300).map(r => `<tr><td>${LX.cl(r.name)}</td><td>${esc(r.agent)}</td><td class="n">${r.every} дн.</td><td class="n"><b class="${r.days > r.every * 2 ? 'neg' : ''}">${r.days} дн.</b></td><td>${r.last ? UI.dateRu(r.last) : '—'}</td><td class="n">${(() => { const d = LX.debtOf(r.name); return d ? f(d) : '—'; })()}</td></tr>`), { max: '420px' }) : '<p class="mut">Все клиенты берут в своём обычном ритме 👍</p>', { cls: 'w12', sub: 'LINKO знает, как часто клиент обычно покупает. Здесь те, кто уже пропустил свой срок — им стоит позвонить или заехать' })}
    ${UI.panel(`🎯 Что предложить клиенту (${C.length})`, C.length ? LX.table(['Клиент', 'Агент', '#Купил за период', 'Берёт', 'Не берёт — предложить'], C.slice(0, 400).map(c => `<tr><td>${LX.cl(c.name)}</td><td>${esc(c.agent)}</td><td class="n">${f(c.sum)}</td><td>${[...c.brands].map(b => UI.pill('good', b)).join(' ')}</td><td>${c.miss.map(b => UI.pill('warn', b)).join(' ')}</td></tr>`), { max: '560px' }) : '<p class="mut">Все клиенты берут все основные бренды.</p>', { cls: 'w12', sub: `Основные бренды: ${brands.map(esc).join(', ')}. Клиенты сверху покупают больше всех — им проще предложить ещё бренд` })}
    </div>`;
  LX.bindAgent(body);
};
LX.debtOf = name => { try { const S = CRMLocal.engine.getState(), u = S.ag.uploads.slice().sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : b.id - a.id))[0]; const r = u?.rows.find(x => x.client === name); return r && r.b1 < 0 ? -r.b1 : 0; } catch { return 0; } };

// ---------- Оплаты по дням ----------
EXT_PAGES.lxpay = async el => {
  const body = await LX.shell(el, 'lxpay', '<button class="btn gray" id="lxCsv">⬇ Excel</button>'); if (!body) return;
  const M = LX.model(), f = UI.fmt0, $$ = v => LX.money(v, M.payCur), t0 = UI.localDate(Date.now()), y0 = UI.localDate(Date.now() - 864e5);
  const P = M.payments.filter(p => !LX.agent || p.agent === LX.agent);
  const sumD = d => P.filter(p => p.date === d).reduce((a, p) => a + p.amount, 0), wk = UI.localDate(Date.now() - 6 * 864e5);
  const days = [...new Set(P.map(p => p.date))].sort(), agents = LX.agentsOf(P);
  const byDay = days.map(d => ({ d, total: sumD(d), ag: new Map(LX.sumBy(P.filter(p => p.date === d), 'agent', p => p.amount)) }));
  const today = P.filter(p => p.date === t0).sort((a, b) => b.time.localeCompare(a.time));
  body.innerHTML = `<div class="bar">${LX.agentSel(LX.agentsOf(M.payments))}</div>
    <div class="kpis">${UI.tile('Сегодня', $$(sumD(t0)), { sub: `${today.length} оплат · данные на ${LX.payAt() ? new Date(LX.payAt()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '—'}`, hero: true })}${UI.tile('Вчера', $$(sumD(y0)))}${UI.tile('За 7 дней', $$(P.filter(p => p.date >= wk).reduce((a, p) => a + p.amount, 0)))}${UI.tile('За период', $$(P.reduce((a, p) => a + p.amount, 0)), { sub: `${P.length} оплат` })}</div>
    <div class="grid">
    ${UI.panel('Кто сколько собрал', '<div id="dpBox"></div>', { cls: 'w12', sub: 'Выберите день · нажмите на агента, чтобы оставить только его клиентов · поиск по клиенту', tools: '<button class="twin" id="dpCsv" type="button">⬇ Excel за день</button>' })}
    ${UI.panel('Собрано по дням', days.length > 1 ? CH.columns(byDay.slice(-31).map(x => ({ label: UI.dm(x.d), values: [x.total] })), [{ name: 'Оплаты', color: 'var(--c3)' }], { fmt: f, height: 230 }) : '<p class="mut">Мало дней для графика.</p>', { cls: 'w12' })}
    ${UI.panel('По способу оплаты', CH.hbars(LX.sumBy(P, p => LX.pt(p.ptype), p => p.amount).map(([label, value]) => ({ label, value })), { unit: LX.u(M.payCur), fmt: f, share: true }), { cls: 'w6' })}
    ${UI.panel('По агентам за период', CH.hbars(LX.sumBy(P, 'agent', p => p.amount).map(([label, value]) => ({ label, value })), { unit: LX.u(M.payCur), fmt: f }), { cls: 'w6' })}
    ${(() => { const sk = M.skipped.filter(p => p.date === t0 && (!LX.agent || LX.agentName(p.by) === LX.agent || !p.by)); return sk.length ? UI.panel(`⚠ Не вошли в сумму сегодня (${sk.length})`, LX.table(['Время', 'Клиент', 'Тип', 'Способ', 'Валюта', '#Сумма', 'Почему'], sk.map(p => `<tr><td>${esc(p.time)}</td><td>${LX.cl(p.client)}</td><td>${esc(p.type)}</td><td>${esc(LX.pt(p.ptype))}</td><td>${esc(p.cur)}</td><td class="n">${f(p.amount)}</td><td>${esc(p.why)}</td></tr>`)), { cls: 'w12', sub: 'Эти операции LINKO есть, но в «Сегодня» не посчитаны. Если какая-то должна считаться — пришлите скриншот этого блока' }) : ''; })()}
    ${UI.panel('Таблица: дни × агенты', LX.table(['День', ...agents.map(a => '#' + a), '#Всего'], byDay.slice().reverse().map(x => `<tr><td>${UI.dateRu(x.d)}</td>${agents.map(a => `<td class="n">${x.ag.get(a) ? f(x.ag.get(a)) : '<span class="mut">—</span>'}</td>`).join('')}<td class="n"><b>${f(x.total)}</b></td></tr>`), { max: '420px' }), { cls: 'w12' })}
    </div>`;
  LX.bindAgent(body);
  LX.payDay(body, P, M, days);
  $('#lxCsv', el).onclick = () => UI.csv('оплаты-' + t0, [['Дата', 'Время', 'Клиент', 'Агент', 'Способ', 'Сумма'], ...P.map(p => [p.date, p.time, p.client, p.agent, LX.pt(p.ptype), p.amount])]);
};
// «Кто сколько собрал» за выбранный день: карточки агентов сверху, ниже — клиенты каждого агента (сумма за день, сколько раз платил, во сколько, каким способом, сколько долга осталось).
// Состояние (день, вид, поиск, выбранный агент, свёрнутые группы) живёт в LX.payUI, поэтому автообновление страницы его не сбрасывает.
LX.payUI = { day: '', view: 'ag', q: '', ag: '', shut: {} };
LX.payDay = (body, P, M, days) => {
  const box = $('#dpBox', body); if (!box) return;
  const U = LX.payUI, f = UI.fmt0, $$ = v => LX.money(v, M.payCur), t0 = UI.localDate(Date.now()), y0 = UI.localDate(Date.now() - 864e5);
  const tm = p => (p.time ? esc(p.time) : p.bal ? 'по балансу' : '—');
  // остаток долга по последнему загруженному балансу — одна выборка на весь список
  const debt = (() => { try { const S = CRMLocal.engine.getState(), u = S.ag.uploads.slice().sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : b.id - a.id))[0], m = new Map(); for (const r of u?.rows || []) if (r.b1 < 0) m.set(r.client, -r.b1); return m; } catch { return new Map(); } })();
  const debtTd = n => { const d = debt.get(n); return `<td class="n">${d ? f(d) : '<span class="pos">0</span>'}</td>`; };
  const ways = pays => [...new Set(pays.map(p => LX.pt(p.ptype)))].map(w => `<span class="chip">${esc(w)}</span>`).join(' ');
  const bind = () => {
    box.querySelectorAll('[data-dday]').forEach(b => b.onclick = () => { U.day = b.dataset.dday === t0 ? '' : b.dataset.dday; draw(); });
    const sd = $('#dpDay', box); if (sd) sd.onchange = () => { if (sd.value) { U.day = sd.value; draw(); } };
    box.querySelectorAll('[data-dview]').forEach(b => b.onclick = () => { U.view = b.dataset.dview; draw(); });
    box.querySelectorAll('[data-dag]').forEach(b => b.onclick = () => { U.ag = U.ag === b.dataset.dag ? '' : b.dataset.dag; draw(); });
    box.querySelectorAll('details[data-dg]').forEach(d => d.ontoggle = () => { U.shut[d.dataset.dg] = !d.open; });
    const qi = $('#dpQ', box); if (qi) { let t; qi.oninput = () => { clearTimeout(t); t = setTimeout(() => { U.q = qi.value; const pos = qi.selectionStart; draw(); const n = $('#dpQ', box); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} } }, 200); }; }
  };
  const draw = () => {
    const day = U.day && days.includes(U.day) ? U.day : t0;
    const D = P.filter(p => p.date === day), total = D.reduce((a, p) => a + p.amount, 0);
    const byAg = LX.sumBy(D, 'agent', p => p.amount);
    if (U.ag && !byAg.some(([a]) => a === U.ag)) U.ag = '';
    const q = U.q.trim().toLowerCase();
    const rows = D.filter(p => (!U.ag || p.agent === U.ag) && (!q || String(p.client).toLowerCase().includes(q)));
    // клиент внутри агента: все его оплаты за день вместе
    const cm = new Map();
    for (const p of rows) { const k = p.agent + '\u0001' + p.client, c = cm.get(k) || cm.set(k, { client: p.client, agent: p.agent, sum: 0, pays: [] }).get(k); c.sum += p.amount; c.pays.push(p); }
    const C = [...cm.values()].sort((a, b) => b.sum - a.sum);
    for (const c of C) c.pays.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const shown = rows.reduce((a, p) => a + p.amount, 0), nCl = new Set(C.map(c => c.client)).size;
    const label = day === t0 ? 'Сегодня' : day === y0 ? 'Вчера' : UI.dateRu(day);
    const other = days.filter(d => d !== t0 && d !== y0).reverse();
    const dayTot = d => P.filter(p => p.date === d).reduce((a, p) => a + p.amount, 0);
    const payList = c => `<small class="mut">${c.pays.length > 1 ? c.pays.map(p => `${tm(p)} · ${f(p.amount)}`).join('<br>') : tm(c.pays[0])}</small>`;
    const head = `<div class="dp-bar">
        <div class="dp-seg" role="group" aria-label="День">
          <button type="button" data-dday="${t0}" class="${day === t0 ? 'on' : ''}">Сегодня</button>${days.includes(y0) ? `<button type="button" data-dday="${y0}" class="${day === y0 ? 'on' : ''}">Вчера</button>` : ''}${other.length ? `<select id="dpDay" aria-label="Другой день" class="${other.includes(day) ? 'on' : ''}"><option value="">Другой день…</option>${other.map(d => `<option value="${d}" ${d === day ? 'selected' : ''}>${UI.dateRu(d)} — ${f(dayTot(d))}</option>`).join('')}</select>` : ''}
        </div>
        <div class="dp-seg" role="group" aria-label="Вид">${[['ag', 'По агентам'], ['cl', 'Все клиенты'], ['tm', 'По времени']].map(([v, n]) => `<button type="button" data-dview="${v}" class="${U.view === v ? 'on' : ''}">${n}</button>`).join('')}</div>
        <input id="dpQ" type="search" placeholder="🔍 Найти клиента" value="${esc(U.q)}" aria-label="Найти клиента">
      </div>`;
    if (!D.length) { box.innerHTML = head + `<p class="mut" style="margin:14px 0">${label}: оплат ещё нет.</p>`; bind(); return; }
    const cards = `<div class="dp-ags">
        <button type="button" class="dp-ag${U.ag ? '' : ' on'}" data-dag=""><span class="dp-n">Все агенты</span><b>${$$(total)}</b><small>${new Set(D.map(p => p.client)).size} клиентов · ${D.length} оплат</small></button>
        ${byAg.map(([a, s]) => { const R = D.filter(p => p.agent === a); return `<button type="button" class="dp-ag${U.ag === a ? ' on' : ''}" data-dag="${esc(a)}"><span class="dp-n">${esc(a)}</span><b>${$$(s)}</b><small>${new Set(R.map(p => p.client)).size} клиентов · ${R.length} оплат · ${total > 0 ? Math.round(s / total * 100) : 0}%</small><i style="width:${total > 0 ? Math.max(3, Math.round(s / total * 100)) : 0}%"></i></button>`; }).join('')}
      </div>`;
    const sumLine = `<p class="dp-tot"><b>${label}${U.ag ? ' · ' + esc(U.ag) : ''}${q ? ' · поиск «' + esc(U.q) + '»' : ''}:</b> собрано <b class="pos">${$$(shown)}</b> · ${nCl} клиентов · ${rows.length} оплат</p>`;
    let list;
    if (!rows.length) list = '<p class="mut">Ничего не найдено.</p>';
    else if (U.view === 'cl') list = LX.table(['Клиент', '#Собрано', 'Агент', 'Когда платил', 'Способ', '#Долг остался'], C.map(c => `<tr><td>${LX.cl(c.client)}</td><td class="n"><b class="pos">${f(c.sum)}</b></td><td>${esc(c.agent)}</td><td>${payList(c)}</td><td>${ways(c.pays)}</td>${debtTd(c.client)}</tr>`), { max: '620px' });
    else if (U.view === 'tm') list = LX.table(['Время', 'Клиент', 'Агент', 'Способ', 'Тип', '#Сумма', 'Принял'], rows.slice().sort((a, b) => (b.time || '').localeCompare(a.time || '')).map(p => `<tr><td>${tm(p)}</td><td>${LX.cl(p.client)}</td><td>${esc(p.agent)}</td><td>${esc(LX.pt(p.ptype))}</td><td class="mut">${esc(p.type ?? '')}${p.cur && p.cur !== M.payCur ? ' · ' + esc(p.cur) : ''}</td><td class="n"><b class="pos">${f(p.amount)}</b></td><td>${esc(p.courier || p.by)}</td></tr>`), { max: '620px' });
    else list = LX.sumBy(rows, 'agent', p => p.amount).map(([a, s]) => { const G = C.filter(c => c.agent === a); return `<details class="dp-g" data-dg="${esc(a)}" ${U.shut[a] ? '' : 'open'}><summary><span class="dp-n">${esc(a)}</span><span class="mut">${G.length} клиентов · ${G.reduce((x, c) => x + c.pays.length, 0)} оплат</span><b class="pos">${$$(s)}</b></summary>${LX.table(['Клиент', '#Собрано', 'Когда платил', 'Способ', '#Долг остался'], G.map(c => `<tr><td>${LX.cl(c.client)}${c.pays.length > 1 ? ` <span class="pill info">${c.pays.length} раза</span>` : ''}</td><td class="n"><b class="pos">${f(c.sum)}</b></td><td>${payList(c)}</td><td>${ways(c.pays)}</td>${debtTd(c.client)}</tr>`)).replace('<table>', '<table class="noxg">')}</details>`; }).join('');
    box.innerHTML = head + cards + sumLine + list + (D.some(p => p.bal) ? '<p class="mut" style="margin-top:8px"><small>«По балансу» — оплаты картой или перечислением: в «Сборе денег» LINKO их нет, CRM видит их по росту оплат в балансе клиента. Если это окажется наличная оплата, через полчаса она придёт из LINKO обычной строкой и заменит эту.</small></p>' : '');
    bind();
    const csv = $('#dpCsv', body); if (csv) csv.onclick = () => UI.csv('собрано-' + day + (U.ag ? '-' + U.ag : ''), [['Дата', 'Агент', 'Клиент', 'Оплат', 'Время', 'Способ', 'Собрано', 'Долг остался'], ...C.map(c => [day, c.agent, c.client, c.pays.length, c.pays.map(p => p.time || '').join(' '), [...new Set(c.pays.map(p => LX.pt(p.ptype)))].join(', '), UI.c2(c.sum), UI.c2(debt.get(c.client) || 0)])]);
  };
  draw();
};

// ---------- Заказы по дням: who ordered what today ----------
LX.qnorm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
LX.ORD_MAX = 3000; // rows drawn in the orders table at once; the Excel file has them all
EXT_PAGES.lxday = async el => {
  const body = await LX.shell(el, 'lxday', '<button class="btn gray" id="lxCsv">⬇ Excel</button>'); if (!body) return;
  const M = LX.model(), f = UI.fmt0, $$ = v => LX.money(v, M.cur), t0 = UI.localDate(Date.now()), y0 = UI.localDate(Date.now() - 864e5), wk = UI.localDate(Date.now() - 6 * 864e5);
  const mine = o => !LX.agent || o.agent === LX.agent, O = M.ords.filter(mine), dead = (M.dead || []).filter(mine);
  const sum = a => a.reduce((x, o) => x + o.sum, 0), onDay = d => O.filter(o => o.date === d);
  // returns are counted on the day they were made (as LINKO does): real sales = ordered − returned
  const R = M.returns.filter(mine), retIn = (a, z) => R.filter(r => r.date >= a && r.date <= z).reduce((x, r) => x + r.sum, 0);
  const fact = (a, z) => { const o = sum(O.filter(x => x.date >= a && x.date <= z)), r = retIn(a, z); return { o, r, f: o - r }; };
  // a return is usually of an order of an earlier day, so it is NOT taken off the day's orders: it is shown aside
  // and subtracted only in the total of the whole period (month): «фактически за период» = заказано − возвраты
  const factTile = (title, a, z, n, hero, net) => { const F = fact(a, z); return UI.tile(title, $$(net ? F.f : F.o), { sub: `${n}${F.r > 0.005 ? (net ? ` · заказано ${$$(F.o)} − возвраты ${$$(F.r)}` : ` · возвраты ${$$(F.r)} отдельно`) : ''}`, hero }); };
  const days = [...new Set(O.map(o => o.date))].sort(), agents = LX.agentsOf(O);
  const today = onDay(t0).sort((a, b) => b.time.localeCompare(a.time));
  const IL = typeof INVO !== 'undefined' ? new Map(INVO.list().map(x => [x.id, x])) : null;
  // period for the orders table: today (default), yesterday, all orders, or a from–to range
  // «today» / «yesterday» are kept as words, not dates, so the page left open over midnight moves to the new day
  // search by invoice number or client name: always over ALL orders (the whole LINKO history), whatever period is chosen
  const Q = String(LX.ordQ || '').trim(), qn = LX.qnorm(Q), qNum = qn.replace(/^№\s*/, '');
  const hit = o => !qn || (/^\d+$/.test(qNum) && String(o.id).includes(qNum)) || LX.qnorm(o.client).includes(qn) || LX.qnorm(o.agent).includes(qn);
  const P0 = LX.ordPer || { mode: 't' }, P = Q ? {} : P0.mode === 't' ? { from: t0, to: t0 } : P0.mode === 'y' ? { from: y0, to: y0 } : P0, pFrom = P.from || '', pTo = P.to || '';
  const inPer = o => (!pFrom || o.date >= pFrom) && (!pTo || o.date <= pTo);
  const isAll = !pFrom && !pTo, isT = pFrom === t0 && pTo === t0, isY = pFrom === y0 && pTo === y0;
  // the CRM keeps orders only from the start of the plan period; anything earlier is taken from LINKO when asked for
  const base = LX.st()?.from || t0, needX = !pFrom || pFrom < base, xFrom = pFrom || '2015-01-01', xTo = pTo && pTo < base ? pTo : UI.localDate(Date.parse(base + 'T12:00:00') - 864e5), xKey = xFrom + '|' + xTo;
  let X = needX && LX.ordX && LX.ordX.key === xKey ? LX.ordX : null;
  if (needX && !X) {
    X = LX.ordX = { key: xKey, busy: true };
    if (typeof LIVE === 'undefined' || !LIVE.key()) Object.assign(X, { busy: false, err: 'На этом устройстве нет ключа LINKO — нажмите закладку «⚡ В MITAL CRM» в LINKO (на телефоне — ссылка / QR-код из «Синхронизация и настройки»).' });
    else LX.fetchOrds(xFrom, xTo).then(r => Object.assign(X, r), e => { X.err = 'Не удалось загрузить заказы из LINKO: ' + (e.message || e); }).finally(() => { X.busy = false; if (LX.ordX === X && el.isConnected && /lxday/.test(location.hash)) EXT_PAGES.lxday(el); });
  }
  const xOrds = X?.ords ? X.ords.filter(o => o.date < base) : [], xLines = X?.lines ? X.lines.filter(l => l.date < base) : [];
  const allP = xOrds.concat(M.ords).filter(o => (!LX.agent || o.agent === LX.agent) && !LX.dead(o.status)), linesP = xLines.concat(M.lines);
  const S0 = CRMLocal.engine.getState(), agentsAll = [...new Set([...LX.agentsOf(M.ords), ...LX.agentsOf(xOrds), ...Object.values(S0.ag.clients || {}).map(c => c.agent).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
  const perLbl = isAll ? 'все' : isT ? 'сегодня' : isY ? 'вчера' : pFrom === pTo ? UI.dateRu(pFrom) : `${pFrom ? 'с ' + UI.dateRu(pFrom) : ''}${pTo ? ' по ' + UI.dateRu(pTo) : ''}`.trim();
  const perCap = Q ? `Найдено по «${esc(Q)}»` : perLbl.charAt(0).toUpperCase() + perLbl.slice(1);
  const shown = allP.filter(o => inPer(o) && hit(o)).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const multiDay = new Set(shown.map(o => o.date)).size > 1;
  const items = new Map(); for (const l of linesP) { if (!items.has(l.order)) items.set(l.order, []); items.get(l.order).push(l); }
  const xNote = !needX ? '' : X?.busy ? '<p class="mut" style="margin:6px 0">⏳ Загружаю заказы из LINKO за ' + (isAll ? 'всё время' : 'этот период') + '… Это может занять до минуты.</p>' : X?.err ? `<p class="neg" style="margin:6px 0">⚠ ${esc(X.err)} Показаны только заказы с ${UI.dateRu(base)}.</p>` : '';
  const what = o => { const L = items.get(o.id) || []; return L.length ? L.map(l => `${esc(l.product)} <span class="mut">×${f(l.qty - l.ret)}${l.bonus ? ' бонус' : ''}</span>`).join('<br>') : '<span class="mut">—</span>'; };
  const shownIds = new Set(shown.map(o => o.id));
  const deadShown = dead.filter(o => (Q ? hit(o) : inPer(o))), retShown = Q ? [] : R.filter(r => inPer(r)).sort((a, b) => b.date.localeCompare(a.date)), retSum = retShown.reduce((x, r) => x + r.sum, 0);
  const brandsPer = LX.sumBy(linesP.filter(l => (!LX.agent || l.agent === LX.agent) && shownIds.has(l.order)), 'brand');
  const clientsToday = new Set(today.map(o => o.client)).size;
  const perBar = `<div class="dp-seg" role="group" aria-label="Период">
      <button type="button" data-per="t" class="${isT && !Q ? 'on' : ''}">Сегодня</button><button type="button" data-per="y" class="${isY && !Q ? 'on' : ''}">Вчера</button><button type="button" data-per="all" class="${isAll && !Q ? 'on' : ''}">Все заказы</button>
    </div>
    <input id="lxQ" type="search" placeholder="🔍 Накладная № или клиент — по всем заказам" value="${esc(Q)}" aria-label="Найти заказ по номеру накладной или клиенту" style="min-width:240px;flex:1 1 240px;max-width:420px">
    <span class="lx-per${!Q && !isAll && !isT && !isY ? ' on' : ''}" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
      <small class="mut">Период:</small><input type="date" id="lxFrom" value="${pFrom}" max="${t0}" aria-label="С даты"><small class="mut">—</small><input type="date" id="lxTo" value="${pTo}" max="${t0}" aria-label="По дату">
    </span>`;
  body.innerHTML = `<div class="bar">${LX.agentSel(agentsAll)}${perBar}</div>${xNote}
    <div class="kpis">${factTile('Сегодня', t0, t0, `${today.length} заказов · ${clientsToday} клиентов · данные на ${LX.ordAt() ? new Date(LX.ordAt()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '—'}`, true)}${factTile('Вчера', y0, y0, `${onDay(y0).length} заказов`)}${factTile('За 7 дней', wk, t0, `${O.filter(o => o.date >= wk).length} заказов`)}${factTile('За период — фактически', '', '9999', `${O.length} заказов`, false, true)}</div>
    ${[[deadShown.filter(o => !LX.wait(o.status)), '🚫 Отменено'], [deadShown.filter(o => LX.wait(o.status)), '⏳ Ждут подтверждения в LINKO']].map(([l, t]) => l.length ? `<p class="mut" style="margin:8px 0">${t} ${Q ? 'по поиску' : perLbl}: ${l.map(o => `№${esc(o.id)} ${LX.cl(o.client)} <b>${$$(o.sum)}</b>`).join(' · ')} — в суммы не входят.</p>` : '').join('')}
    <div class="grid">
    ${UI.panel('Заказано по дням', days.length > 1 ? CH.columns(days.slice(-31).map(d => ({ label: UI.dm(d), values: [sum(onDay(d))] })), [{ name: 'Заказы', color: 'var(--c1)' }], { fmt: f, height: 230 }) : '<p class="mut">Мало дней для графика.</p>', { cls: 'w12' })}
    ${UI.panel(`${perCap} по агентам`, shown.length ? CH.hbars(LX.sumBy(shown, 'agent').map(([label, value]) => ({ label: `${label} (${shown.filter(o => o.agent === label).length})`, value })), { unit: LX.u(M.cur), fmt: f }) : '<p class="mut">За этот период заказов нет.</p>', { cls: 'w6' })}
    ${UI.panel(`${perCap} по брендам`, brandsPer.length ? CH.hbars(brandsPer.map(([label, value]) => ({ label, value })), { unit: LX.u(M.cur), fmt: f, share: true }) : '<p class="mut">Нет товаров в заказах за этот период.</p>', { cls: 'w6' })}
    ${UI.panel(`${Q ? perCap + ' — по всем заказам' : isAll ? 'Все заказы' : 'Заказы ' + perLbl} (${shown.length}) · ${$$(sum(shown))}${retSum > 0.005 ? ` · возвраты отдельно ${$$(retSum)}` : ''}`, shown.length ? LX.table(['Накладная', 'Клиент / агент', '#Сумма', 'Что входит', 'Когда оплатить', 'Напоминание', ''], shown.slice(0, LX.ORD_MAX).map(o => { const r = IL ? INVO.rowOf(o, IL) : null, c = r ? r.x : {}, on = typeof INST !== 'undefined' && INST.cfg().on, pl = r ? INVO.planOf(r) : [], agreed = !!(c.plan || c.days); return `<tr data-oid="${esc(o.id)}" style="cursor:pointer"><td><b>№${esc(o.id)}</b><br><small class="mut">${multiDay ? esc(UI.dm(o.date)) + ' · ' : ''}${esc(o.time || '—')}</small></td><td>${LX.cl(o.client)}<br><small class="mut">${esc(o.agent)}</small></td><td class="n"><b>${f(o.sum)}</b>${r && r.disc > 0.05 ? `<br><small class="mut">скидка ${Math.round(r.disc * 10) / 10}%</small>` : ''}</td><td><small>${what(o)}</small></td><td style="white-space:nowrap">${pl.length ? pl.map(p => `${UI.dm(p.d)} · $${f(p.s)}`).join('<br>') : '—'}<br><small class="${agreed ? 'pos' : 'mut'}">${agreed ? '🤝 как договорились' : 'стандартный график'}</small></td><td><small>${on ? (pl.length ? '🔔 ' + pl.slice(0, 4).map(p => p.d > t0 ? `${UI.dm(INVO.addDays(p.d, -1))} и ${UI.dm(p.d)}` : '—').join('<br>🔔 ') + (pl.length > 4 ? '<br>…' : '') : '—') : '<span class="neg">выключены</span>'}</small></td><td><button class="btn gray sm" data-ocard="${esc(o.id)}" type="button">Открыть</button></td></tr>`; }), { max: '560px' }) : X?.busy ? '<p class="mut">⏳ Загружаю из LINKO…</p>' : Q ? `<p class="mut">По «${esc(Q)}» ничего не найдено. Номер накладной — цифрами (например 20145), клиента — частью имени.</p>` : '<p class="mut">Заказов за этот период нет.</p>', { cls: 'w12', sub: 'Нажмите на заказ: состав, срок оплаты, напоминания, «Договор» (печать и картинка)' + (shown.length > LX.ORD_MAX ? ` · показаны последние ${f(LX.ORD_MAX)} из ${f(shown.length)} — все есть в «⬇ Excel», или выберите период короче` : '') })}
    ${retShown.length ? UI.panel(`Возвраты ${perLbl} (${retShown.length}) · ${$$(retSum)}`, LX.table(['Дата', 'Клиент', 'Агент', '#Сумма', 'Причина'], retShown.map(r => `<tr><td>${UI.dateRu(r.date)}</td><td>${LX.cl(r.client)}</td><td>${esc(r.agent)}</td><td class="n"><b class="neg">−${f(r.sum)}</b></td><td><small class="mut">${esc(r.reason || '')}</small></td></tr>`), { max: '360px' }), { cls: 'w12', sub: 'Возвраты не вычитаются из заказов дня (обычно это товар из заказов прошлых дней) — они вычитаются только в итоге «За период — фактически»' }) : ''}
    ${UI.panel('Таблица: дни × агенты', LX.table(['День', ...agents.map(a => '#' + a), '#Заказано', '#Заказов', '#Возвраты'], [...new Set(days.concat(R.map(r => r.date)))].sort().reverse().map(d => { const D = onDay(d), m = new Map(LX.sumBy(D, 'agent')), rt = retIn(d, d); return `<tr><td>${UI.dateRu(d)}</td>${agents.map(a => `<td class="n">${m.get(a) ? f(m.get(a)) : '<span class="mut">—</span>'}</td>`).join('')}<td class="n"><b>${f(sum(D))}</b></td><td class="n">${D.length}</td><td class="n">${rt > 0.005 ? `<span class="neg">${f(rt)}</span>` : '<span class="mut">—</span>'}</td></tr>`; }), { max: '420px' }), { cls: 'w12', sub: (() => { const F = fact('', '9999'); return `За период: заказано ${$$(F.o)} − возвраты ${$$(F.r)} = фактически ${$$(F.f)}`; })() })}
    </div>`;
  LX.bindAgent(body);
  const setPer = (from, to, mode) => { LX.ordPer = mode ? { mode } : { from, to }; LX.ordQ = ''; if (LX.ordX?.err) LX.ordX = null; EXT_PAGES.lxday(el); }; // a failed LINKO load is tried again on the next click
  body.querySelectorAll('[data-per]').forEach(b => b.onclick = () => { const v = b.dataset.per; v === 'all' ? setPer('', '') : setPer('', '', v === 'y' ? 'y' : 't'); });
  const fIn = $('#lxFrom', body), tIn = $('#lxTo', body);
  const onRange = () => { let a = fIn.value, z = tIn.value; if (a && z && a > z) [a, z] = [z, a]; setPer(a, z); };
  if (fIn) fIn.onchange = onRange; if (tIn) tIn.onchange = onRange;
  const openOrd = id => { if (typeof INVO === 'undefined') return toast('Раздел «Накладные» не загружен — откройте его один раз'); const o = shown.find(x => String(x.id) === String(id)); if (o) INVO.orderCard(INVO.rowOf(o, IL), () => EXT_PAGES.lxday(el)); };
  body.querySelectorAll('[data-oid]').forEach(tr => tr.onclick = e => { if (e.target.closest('a,button,input,select')) return; openOrd(tr.dataset.oid); });
  body.querySelectorAll('[data-ocard]').forEach(b => b.onclick = () => openOrd(b.dataset.ocard));
  const qIn = $('#lxQ', body);
  if (qIn) {
    if (LX._qFocus) { LX._qFocus = false; qIn.focus(); qIn.setSelectionRange(qIn.value.length, qIn.value.length); }
    qIn.oninput = () => { clearTimeout(LX._qT); LX._qT = setTimeout(() => { LX.ordQ = qIn.value; LX._qFocus = true; if (LX.ordX?.err) LX.ordX = null; EXT_PAGES.lxday(el); }, 400); };
  }
  $('#lxCsv', el).onclick = () => UI.csv('заказы-' + (Q ? 'поиск-' + Q : isAll ? 'все' : (pFrom || '') + '_' + (pTo || t0)), [['Дата', 'Время', 'Клиент', 'Агент', 'Сумма', 'Статус', 'Товары', 'Доставка', 'Адрес'], ...shown.map(o => [o.date, o.time, o.client, o.agent, o.sum, LX.st2(o.status), (items.get(o.id) || []).map(l => `${l.product} x${l.qty - l.ret}`).join('; '), o.deliver, o.address])]);
};


// ---------- Просрочка долга (LINKO debtors by age) ----------
LX.aging = () => {
  const cfg = (LX.d('debtcfg')[0] || {}).config || {}, p1 = LX.n(cfg.first_debt_period) || 0, p2 = LX.n(cfg.second_debt_period) || 0, p3 = LX.n(cfg.third_debt_period) || 0;
  const labels = p1 && p2 && p3 ? [`до ${p1} дн.`, `${p1}–${p2} дн.`, `${p2}–${p3} дн.`, `больше ${p3} дн.`] : ['1-й срок', '2-й срок', '3-й срок', 'самый старый'];
  // the real debt of each client = «Баланс на конец» of the newest LINKO balance (the same number as LINKO's «Баланс клиентов» page)
  const S = CRMLocal.engine.getState(), lastBal = (S.ag.uploads || []).slice().sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : b.id - a.id))[0];
  const balOf = new Map((lastBal?.rows || []).map(r => [LX.norm(r.client), r.b1 || 0]));
  const rows = LX.d('debtors').map(r => {
    const cs = Array.isArray(r.currencies) ? r.currencies : [], c = cs.find(x => /usd|\$|долл/i.test(x.name || '')) || cs[0] || {};
    const raw = [LX.n(c.debt_first), LX.n(c.debt_second), LX.n(c.debt_third), LX.n(c.debt_fourth)].map(Math.abs);
    const name = r['client.name'] || '', usd = LX.sym(c.name) === '$', k = LX.norm(name);
    // LINKO's age buckets can keep an old order that was in fact closed (by a payment not tied to it, or a correction):
    // e.g. «больше 120 дн.» $100 while the client's balance is 0. Never show more than the client really owes.
    // Payments close the oldest orders first, so what is still owed sits in the newest buckets.
    const debt = usd && balOf.has(k) ? Math.max(0, -balOf.get(k)) : Math.abs(LX.n(c.debt_total)) || raw.reduce((x, y) => x + y, 0);
    let left = debt; const b = raw.map(v => { const t = Math.min(v, left); left -= t; return t; });
    if (left > 1e-9) b[0] += left; // owed but not in any bucket in LINKO: count it as the newest
    return { name, agent: LX.clientAgent(name, LX.person(r, 'client.responsible_agent')), phone: r['client.phone'] || r['market.phone'] || '', address: r['client.address'] || r['market.address'] || '', guide: r['client.guide'] || '', b, raw, total: debt, cur: c.name || '' };
  }).filter(r => r.total > 1e-6);
  // a client who owes according to the newest balance but is missing from LINKO's debtors list must not vanish from this page
  const have = new Set(rows.map(r => LX.norm(r.name)));
  for (const r of lastBal?.rows || []) {
    const d = r.b1 < 0 ? -r.b1 : 0; if (d < 1e-6 || have.has(LX.norm(r.client))) continue;
    rows.push({ name: r.client, agent: LX.clientAgent(r.client, ''), phone: S.ag.clients?.[r.client]?.phone || '', address: '', guide: '', b: [d, 0, 0, 0], raw: [d, 0, 0, 0], total: d, cur: '', fromBal: true });
  }
  // one page = one currency: debts in another currency (e.g. so'm) would be summed with dollars; they are counted aside
  const cur = LX.curOf(rows.map(r => ({ 'currency.name': r.cur }))), same = r => !r.cur || !cur || r.cur === cur || (LX.sym(r.cur) === '$' && LX.sym(cur) === '$');
  return { labels, rows: rows.filter(same), other: rows.filter(r => !same(r)) };
};
// Правило: клиентов со сроком долга больше последнего периода LINKO (по умолчанию 120 дн.) быть не должно.
// Если такой клиент всё же есть, его нужно либо собрать, либо осознанно записать в «исключения» с причиной (ext.agedEx).
LX.ageUi = LX.ageUi || { q: '', f: 'crit' };
LX.agedEx = () => (CRMLocal.ext().agedEx ||= {});
LX.AGE_COL = ['var(--c3)', 'var(--c4)', 'var(--st-serious, #e08a1e)', 'var(--st-crit, #cc3a2f)'];

EXT_PAGES.lxage = async el => {
  const body = await LX.shell(el, 'lxage', '<button class="btn gray" id="lxCsv">⬇ Excel</button>'); if (!body) return;
  const { labels, rows, other } = LX.aging(), f = UI.fmt0, M = LX.model(), t0 = UI.localDate(Date.now());
  let rep = null; try { rep = await REP.load(); if (rep.empty) rep = null; } catch { rep = null; }
  const dayDiff = d => Math.round((Date.parse(t0) - Date.parse(d)) / 864e5);

  // last payment: the newest of LINKO transactions and balance snapshots; promises to pay from client notes
  const lastPayBy = new Map(); for (const p of M.payments) if (p.client && p.date && (!lastPayBy.has(p.client) || p.date > lastPayBy.get(p.client))) lastPayBy.set(p.client, p.date);
  const repBy = new Map((rep?.clients || []).map(c => [c.name, c]));
  const promBy = new Map(); if (rep && typeof NOTES !== 'undefined') for (const p of NOTES.promises(rep)) if (p.status !== 'kept') promBy.set(p.client, p);
  const openBy = new Map(); for (const o of M.ords) if (o.client && !o.paid && !LX.dead(o.status) && !/return|возвр/i.test(String(o.status))) { if (!openBy.has(o.client)) openBy.set(o.client, []); openBy.get(o.client).push(o); }
  for (const l of openBy.values()) l.sort((a, b) => a.date.localeCompare(b.date));
  const ex = LX.agedEx(), tgc = CRMLocal.ext().tg || {};
  const all = rows.map(r => {
    const a = lastPayBy.get(r.name), b = repBy.get(r.name)?.lastPay, last = a && b ? (a > b ? a : b) : a || b || null;
    return { ...r, last, days: last ? dayDiff(last) : null, prom: promBy.get(r.name) || null, ex: ex[r.name] || null, crit: r.b[3], ords: openBy.get(r.name) || [] };
  });
  const R = all.filter(r => !LX.agent || r.agent === LX.agent);
  const live = R.filter(r => !r.ex), exc = R.filter(r => r.ex), cur = R[0]?.cur || '', $$ = v => LX.money(v, cur);
  const crit = live.filter(r => r.crit >= 0.005).sort((a, b) => b.crit - a.crit);
  const tot = [0, 1, 2, 3].map(i => live.reduce((a, r) => a + r.b[i], 0)), grand = tot.reduce((a, b) => a + b, 0);
  const critSum = tot[3], noProm = crit.filter(r => !r.prom || r.prom.status === 'overdue'), noPay = crit.filter(r => r.days === null || r.days > 30);
  const top10 = live.slice().sort((a, b) => b.total - a.total).slice(0, 10).reduce((a, r) => a + r.total, 0);
  const agents = LX.agentsOf(R), pc = (a, b) => (b > 0 ? Math.round(a / b * 100) : 0);
  const old = r => r.b[3] * 1e6 + r.b[2] * 1e3 + r.b[1];
  const payTxt = r => r.last ? `${UI.dateRu(r.last)}<br><small class="${r.days > 30 ? 'neg' : 'mut'}">${r.days} дн. назад</small>` : `<span class="pill crit">нет оплат с ${UI.dm(LX.st().from)}</span>`;
  const promTxt = r => !r.prom ? '<span class="mut">нет</span>' : UI.pill(r.prom.status === 'overdue' ? 'crit' : r.prom.status === 'today' ? 'warn' : 'info', `${r.prom.status === 'overdue' ? 'сорвал ' : ''}${UI.dm(r.prom.date)}${r.prom.sum ? ' · $' + f(r.prom.sum) : ''}`);
  const bar = r => `<div class="s100" style="width:110px;height:9px">${r.b.map((v, i) => v > 0.005 ? `<div style="flex:${v};background:${LX.AGE_COL[i]}" title="${esc(labels[i])}: ${f(v)}"></div>` : '').join('')}</div>`;
  const ordTxt = r => r.ords.length ? r.ords.slice(0, 3).map(o => `<div title="${esc(UI.dateRu(o.date) + ' · ' + LX.st2(o.status))}">№${esc(o.id)} <small class="mut">${UI.dm(o.date)} · $${f(o.sum)}</small></div>`).join('') + (r.ords.length > 3 ? `<small class="mut">и ещё ${r.ords.length - 3}</small>` : '') : r.b[2] + r.b[3] > 0.005 ? `<small class="mut" title="Заказ старше периода, который загружается из LINKO (с ${UI.dateRu(LX.st().from)}), его номера в данных нет">заказ до ${UI.dm(LX.st().from)}</small>` : '<span class="mut">—</span>';
  const phone = r => (r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : '<span class="mut">—</span>');

  // ----- headline: the rule «nobody older than the last period» -----
  const banner = !crit.length
    ? `<section class="panel w12" style="border-left:5px solid var(--st-good,#1e8e4e)"><h4>✓ Клиентов со сроком «${esc(labels[3])}» нет</h4><div class="sub">Правило выполнено${exc.length ? `, исключений в контроле: ${exc.length}` : ''}.</div></section>`
    : `<section class="panel w12" style="border-left:5px solid var(--st-crit,#cc3a2f)"><h4>⚠ Цель — 0 клиентов «${esc(labels[3])}». Сейчас: ${crit.length} на ${$$(critSum)}</h4>
        <div class="sub">${noProm.length ? `<b>${noProm.length}</b> из них без обещания оплатить или со сорванным · ` : 'у всех есть обещание оплатить · '}${noPay.length ? `<b>${noPay.length}</b> не платили больше 30 дней или ни разу за период · ` : ''}на ${crit.slice(0, 5).length} крупнейших приходится ${$$(crit.slice(0, 5).reduce((a, r) => a + r.crit, 0))} (${pc(crit.slice(0, 5).reduce((a, r) => a + r.crit, 0), critSum)}%)</div></section>`;

  const kpi = `<div class="kpis">
    ${UI.tile(`Критично: ${labels[3]}`, $$(critSum), { tone: critSum ? 'bad' : 'good', sub: `${crit.length} клиентов · ${pc(critSum, grand)}% всего долга` })}
    ${UI.tile('Весь долг', $$(grand), { sub: `${live.length} должников · топ-10 = ${pc(top10, grand)}%` })}
    ${UI.tile(labels[2], $$(tot[2]), { tone: tot[2] ? 'warn' : '', sub: `${live.filter(r => r.b[2] > 0.005).length} клиентов · скоро станут критичными` })}
    ${UI.tile(labels[1], $$(tot[1]), { sub: `${live.filter(r => r.b[1] > 0.005).length} клиентов` })}
    ${UI.tile(labels[0], $$(tot[0]), { sub: `${live.filter(r => r.b[0] > 0.005).length} клиентов · нормальный долг` })}
    ${exc.length ? UI.tile('Исключения', $$(exc.reduce((a, r) => a + r.total, 0)), { sub: `${exc.length} клиентов с причиной, в итоги не входят` }) : ''}</div>`;

  // ----- critical clients -----
  const critTable = crit.length ? LX.table(['Клиент', 'Агент', 'Телефон', `#${labels[3]}`, '#Весь долг', 'Последняя оплата', 'Обещание', 'Неоплаченные заказы', ''],
    crit.map(r => `<tr><td>${LX.cl(r.name)}</td><td>${LX.ag(r.agent)}</td><td>${phone(r)}</td><td class="n neg"><b>${f(r.crit)}</b></td><td class="n">${f(r.total)}</td><td>${payTxt(r)}</td><td>${promTxt(r)}</td><td>${ordTxt(r)}</td><td><button class="btn gray sm" data-ex="${esc(r.name)}" title="Оставить клиента в долгу осознанно, с причиной">Исключение</button></td></tr>`), { max: '460px' })
    : '<p class="mut">Нет клиентов со сроком долга старше последнего периода 👍</p>';

  // ----- agents -----
  const ag = agents.map(a => { const x = live.filter(r => r.agent === a), s = i => x.reduce((y, r) => y + r.b[i], 0), c = x.filter(r => r.crit >= 0.005); return { a, x, c, tot: s(0) + s(1) + s(2) + s(3), crit: s(3), mid: s(2), segs: [0, 1, 2, 3].map(i => ({ name: labels[i], value: Math.round(s(i)), color: LX.AGE_COL[i] })) }; }).filter(r => r.x.length).sort((a, b) => b.crit - a.crit || b.mid - a.mid);
  const agTable = LX.table(['Агент', '#Весь долг', `#${labels[3]}`, '#Клиентов', '#Доля старого', 'Структура', ''], ag.map(r => `<tr><td>${LX.ag(r.a)}</td><td class="n">${f(r.tot)}</td><td class="n ${r.crit ? 'neg' : ''}"><b>${r.crit ? f(r.crit) : '—'}</b></td><td class="n">${r.c.length ? `<span class="pill crit">${r.c.length}</span>` : '<span class="pill good">0 ✓</span>'}</td><td class="n ${pc(r.crit + r.mid, r.tot) > 50 ? 'neg' : ''}">${pc(r.crit + r.mid, r.tot)}%</td><td>${bar({ b: r.segs.map(s => s.value) })}</td><td>${r.c.length ? `<button class="btn gray sm" data-copy="${esc(r.a)}">📋 Список</button>${tgc.token && tgc.chats?.[r.a] ? ` <button class="btn gray sm" data-tg="${esc(r.a)}">✈ Агенту</button>` : ''}` : ''}</td></tr>`));

  body.innerHTML = `<div class="bar">${LX.agentSel(LX.agentsOf(all))}</div>
    ${other.length ? `<p class="mut">Не показаны ${other.length} клиентов с долгом в другой валюте (${esc([...new Set(other.map(r => r.cur))].join(', '))}): их нельзя складывать с ${esc(cur || 'основной валютой')}.</p>` : ''}
    ${kpi}
    <div class="grid">
    ${banner}
    ${UI.panel(`Клиенты «${esc(labels[3])}» — собрать или объяснить (${crit.length})`, critTable, { cls: 'w12', sub: 'Крупнейшие сверху. «Исключение» убирает клиента из критичных, но с записанной причиной: он остаётся в списке исключений ниже' })}
    ${UI.panel('Агенты: кто держит старый долг', agTable, { cls: 'w7', sub: 'Сначала агенты с самым большим критичным долгом. «Доля старого» = старше 30 дней от всего долга агента' })}
    ${UI.panel('Структура долга агента', CH.stack100(ag.map(r => ({ label: r.a, segs: r.segs }))), { cls: 'w5', sub: 'Чем больше красного и оранжевого — тем старше долг' })}
    ${UI.panel('Все должники', `<div class="bar" id="ageBar"></div><div id="ageList"></div>`, { cls: 'w12' })}
    ${exc.length ? UI.panel(`Исключения (${exc.length})`, LX.table(['Клиент', 'Агент', '#Долг', `#${labels[3]}`, 'Причина', 'С даты', ''], exc.map(r => `<tr><td>${LX.cl(r.name)}</td><td>${esc(r.agent)}</td><td class="n">${f(r.total)}</td><td class="n">${r.crit ? f(r.crit) : '—'}</td><td>${esc(r.ex.reason || '—')}</td><td>${r.ex.at ? UI.dateRu(r.ex.at.slice(0, 10)) : '—'}</td><td><button class="btn gray sm" data-unex="${esc(r.name)}">Вернуть в контроль</button></td></tr>`)), { cls: 'w12', sub: 'Осознанные исключения. Раз в месяц просматривайте: причина ещё актуальна?' }) : ''}
    </div>`;

  // ----- all debtors with filters (only this block redraws, so typing in search keeps focus) -----
  const FIL = [['crit', `${labels[3]}`], ['mid', labels[2]], ['w', labels[1]], ['all', 'Все']];
  const bar0 = $('#ageBar', body);
  bar0.innerHTML = `${FIL.map(([k, n]) => `<button class="btn ${LX.ageUi.f === k ? '' : 'gray'} sm" data-f="${k}">${esc(n)}</button>`).join(' ')}<input type="search" id="ageQ" placeholder="Клиент, агент, телефон…" value="${esc(LX.ageUi.q)}" style="flex:1 1 180px">`;
  const drawList = () => {
    const q = LX.ageUi.q.trim().toLowerCase(), k = LX.ageUi.f;
    const L = live.filter(r => (k === 'all' || (k === 'crit' ? r.b[3] > 0.005 : k === 'mid' ? r.b[2] > 0.005 : r.b[1] > 0.005)) && (!q || [r.name, r.agent, r.phone, r.address].join(' ').toLowerCase().includes(q))).sort((a, b) => old(b) - old(a));
    $('#ageList', body).innerHTML = L.length ? LX.table(['Клиент', 'Агент', 'Телефон', 'Структура', ...labels.map(l => '#' + l), '#Всего', 'Последняя оплата', 'Обещание', 'Неоплаченные заказы', 'Адрес'],
      L.map(r => `<tr><td>${LX.cl(r.name)}</td><td>${esc(r.agent)}</td><td>${phone(r)}</td><td>${bar(r)}</td>${r.b.map((v, i) => `<td class="n ${i >= 2 && v ? 'neg' : ''}">${v ? f(v) : '—'}</td>`).join('')}<td class="n"><b>${f(r.total)}</b></td><td>${payTxt(r)}</td><td>${promTxt(r)}</td><td>${ordTxt(r)}</td><td><small>${esc([r.address, r.guide].filter(Boolean).join(' · '))}</small></td></tr>`), { max: '560px' }) + `<p class="mut" style="margin-top:8px">Показано ${L.length} из ${live.length} · на сумму ${$$(L.reduce((a, r) => a + r.total, 0))}</p>` : '<p class="mut">По фильтру никого нет.</p>';
  };
  drawList();
  bar0.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { LX.ageUi.f = b.dataset.f; bar0.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('gray', x !== b)); drawList(); });
  $('#ageQ', body).oninput = e => { LX.ageUi.q = e.target.value; drawList(); };

  // ----- actions -----
  const redraw = () => { CRMLocal.touch(); EXT_PAGES.lxage(el); };
  const msgFor = a => { const c = crit.filter(r => r.agent === a); return `<b>Просрочка больше ${esc(labels[3].replace(/\D/g, '') || '120')} дней — ${esc(a)}</b>\nНужно собрать или дать обещание оплатить:\n` + c.map((r, i) => `${i + 1}. ${esc(r.name)} — ${f(r.crit)} из ${f(r.total)}${r.phone ? ' · ' + esc(r.phone) : ''}${r.last ? ` · оплата ${r.days} дн. назад` : ' · оплат нет'}`).join('\n') + `\nИтого: ${f(c.reduce((s, r) => s + r.crit, 0))}`; };
  body.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => { const reason = prompt(`Почему «${b.dataset.ex}» остаётся в долгу больше ${labels[3].replace(/\D/g, '') || '120'} дней?\nНапример: суд, акт сверки, реструктуризация`); if (reason === null) return; if (!reason.trim()) return toast('Причина обязательна'); ex[b.dataset.ex] = { reason: reason.trim(), at: new Date().toISOString() }; redraw(); });
  body.querySelectorAll('[data-unex]').forEach(b => b.onclick = () => { delete ex[b.dataset.unex]; redraw(); });
  body.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(msgFor(b.dataset.copy).replace(/<\/?b>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')); toast('Список скопирован'); } catch { toast('Не удалось скопировать'); } });
  body.querySelectorAll('[data-tg]').forEach(b => b.onclick = async () => { const a = b.dataset.tg; if (!confirm(`Отправить агенту ${a} список из ${crit.filter(r => r.agent === a).length} клиентов в Telegram?`)) return; try { await TG.send(tgc.chats[a].id, msgFor(a)); toast('Отправлено агенту'); } catch (e) { toast('Telegram: ' + e.message); } });
  LX.bindAgent(body);
  // Excel in the owner's layout: Клиент, Агент, 4 age buckets, Всего, Последняя оплата, Дней без оплаты; table style + «Итог» row.
  // Same clients and sums as on the screen (exceptions are not in the totals, so they go to their own sheet).
  // Buckets are rounded so that they add up exactly to «Всего» (before: 20.35 + 256.78 = 277.13, but «Всего» said 277.12).
  $('#lxCsv', el).onclick = () => {
    const r2 = UI.c2, from = UI.dm(LX.st().from);
    const split = r => { const t = r2(r.total), b = r.b.map(r2), d = r2(t - b.reduce((a, x) => a + x, 0)); if (Math.abs(d) >= 0.005) { const k = b.reduce((m, x, i) => (x > b[m] ? i : m), 0); b[k] = r2(b[k] + d); } return [b, t]; };
    const line = r => { const [b, t] = split(r); return [r.name, r.agent, ...b, t, r.last || ('нет с ' + from), r.days ?? '']; };
    const cols = [{ h: 'Клиент', w: 32, t: 's', total: 'label' }, { h: 'Агент', w: 26, t: 's' }, ...labels.map((l, i) => ({ h: l, w: i === 3 ? 15 : 12, t: 'm', total: 'sum' })),
      { h: 'Всего', w: 12, t: 'm', total: 'sum' }, { h: 'Последняя оплата', w: 17, t: 'd' }, { h: 'Дней без оплаты', w: 16, t: 'i' }];
    const sheets = [{ name: 'просрочка-' + t0, cols, rows: live.slice().sort((a, b) => old(b) - old(a)).map(line), totals: true }];
    if (exc.length) sheets.push({ name: 'Исключения', cols: [...cols, { h: 'Причина', w: 34, t: 's' }], rows: exc.map(r => [...line(r), r.ex.reason || '']), totals: true });
    XL.download('просрочка-' + t0 + (LX.agent ? '-' + LX.agent.split(' ')[0] : ''), sheets);
  };
};


// ---------- Прибыль по товарам (LINKO net cost) ----------
EXT_PAGES.lxprof = async el => {
  const body = await LX.shell(el, 'lxprof'); if (!body) return;
  const f = UI.fmt0, n = LX.n;
  const R = LX.d('prods').map(r => ({ name: r.name, type: r['type.name'] || '', count: n(r.actual_sales_count) || n(r.sales_count), sum: n(r.actual_sales_sum) || n(r.sales_income), profit: n(r.profit_sum), cost: n(r.sales_net_cost), ret: n(r.return_date_sum), disc: n(r.discount_sum), plan: n(r.product_plan), left: n(r.remain_product_plan), brand: LX.brandOf(r.name) })).filter(r => r.sum || r.count);
  if (!R.length) { body.innerHTML = UI.empty('Нет данных о прибыли', 'LINKO не отдал продажи по товарам за этот период.'); return; }
  const sum = R.reduce((a, r) => a + r.sum, 0), prof = R.reduce((a, r) => a + r.profit, 0), m = v => (v.sum ? Math.round(v.profit / v.sum * 100) + '%' : '—');
  const byBrand = new Map(); for (const r of R) { const b = byBrand.get(r.brand) || byBrand.set(r.brand, { name: r.brand, sum: 0, profit: 0 }).get(r.brand); b.sum += r.sum; b.profit += r.profit; }
  body.innerHTML = `<p class="mut" style="margin-top:0">Суммы в основной валюте LINKO, прибыль — по себестоимости из LINKO.</p>
    <div class="kpis">${UI.tile('Продажи', f(sum), { hero: true })}${UI.tile('Прибыль', f(prof), { tone: prof > 0 ? 'good' : 'bad' })}${UI.tile('Наценка в продажах', sum ? Math.round(prof / sum * 100) + '%' : '—')}${UI.tile('Возвраты', f(R.reduce((a, r) => a + r.ret, 0)))}</div>
    <div class="grid">
    ${UI.panel('Прибыль по брендам', LX.table(['Бренд', '#Продажи', '#Прибыль', '#Маржа'], [...byBrand.values()].sort((a, b) => b.profit - a.profit).map(b => `<tr><td>${esc(b.name)}</td><td class="n">${f(b.sum)}</td><td class="n"><b>${f(b.profit)}</b></td><td class="n">${m(b)}</td></tr>`)), { cls: 'w6' })}
    ${UI.panel('Топ-10 по прибыли', CH.hbars(R.slice().sort((a, b) => b.profit - a.profit).slice(0, 10).map(r => ({ label: r.name, value: r.profit })), { unit: '', fmt: f }), { cls: 'w6' })}
    ${UI.panel(`Все товары (${R.length})`, LX.table(['Товар', 'Бренд', 'Категория', '#Продано шт.', '#Продажи', '#Прибыль', '#Маржа', '#Скидки', '#План шт.', '#Осталось по плану'], R.sort((a, b) => b.sum - a.sum).map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.brand)}</td><td><small>${esc(r.type)}</small></td><td class="n">${f(r.count)}</td><td class="n">${f(r.sum)}</td><td class="n ${r.profit < 0 ? 'neg' : ''}"><b>${f(r.profit)}</b></td><td class="n">${m(r)}</td><td class="n">${r.disc ? f(r.disc) : '—'}</td><td class="n">${r.plan ? f(r.plan) : '—'}</td><td class="n">${r.plan ? f(r.left) : '—'}</td></tr>`), { max: '560px' }), { cls: 'w12' })}
    </div>`;
};


// ---------- block for the client card ----------
LX.card = name => {
  if (!LX.has()) return '';
  const M = LX.model(), f = UI.fmt0, $$ = v => LX.money(v, M.cur), k = LX.norm(name), same = x => LX.norm(x) === k;
  const lines = M.lines.filter(l => same(l.client)), ords = M.ords.filter(o => same(o.client)).sort((a, b) => b.date.localeCompare(a.date)), pays = M.payments.filter(p => same(p.client)).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const fr = LX.d('freq').find(r => same(r.name)), ag = LX.aging(), debt = ag.rows.find(r => same(r.name));
  const brands = LX.sumBy(M.lines, 'brand').map(b => b[0]).slice(0, 8), took = new Set(lines.filter(l => !l.bonus).map(l => l.brand));
  const prods = LX.sumBy(lines.filter(l => !l.bonus), 'product').slice(0, 8);
  const rets = M.returns.filter(r => same(r.client));
  const parts = [];
  if (debt || fr) parts.push(`<div class="kpis kpis-sm">${fr ? UI.tile('Обычно берёт', fr.frequency ? `раз в ${f(LX.n(fr.frequency))} дн.` : '—', { sub: fr.last_trade_date ? `последний раз ${UI.dateRu(LX.day(fr.last_trade_date))}${LX.n(fr.not_trade_from_day) ? ` · ${f(LX.n(fr.not_trade_from_day))} дн. назад` : ''}` : '', tone: LX.n(fr.frequency) && LX.n(fr.not_trade_from_day) > LX.n(fr.frequency) ? 'warn' : '' }) : ''}
    ${debt ? ag.labels.map((l, i) => UI.tile('Долг ' + l, debt.b[i] ? LX.money(debt.b[i], debt.cur) : '—', { tone: i >= 2 && debt.b[i] ? 'bad' : '' })).join('') : ''}</div>`);
  if (debt && (debt.phone || debt.address)) parts.push(`<p>${debt.phone ? `📞 <a href="tel:${esc(debt.phone)}">${esc(debt.phone)}</a> ` : ''}${debt.address ? `📍 ${esc([debt.address, debt.guide].filter(Boolean).join(' · '))}` : ''}</p>`);
  if (lines.length || brands.length) parts.push(`<p><b>Бренды за период:</b> ${brands.map(b => UI.pill(took.has(b) ? 'good' : 'warn', (took.has(b) ? '✓ ' : '+ ') + b)).join(' ')}<br><small class="mut">✓ берёт · + не берёт — можно предложить</small></p>`);
  if (prods.length) parts.push(`<p><b>Что покупал:</b> ${prods.map(([p, v]) => `${esc(p)} <small class="mut">${$$(v)}</small>`).join(' · ')}</p>`);
  if (ords.length) parts.push(LX.table(['Заказ', 'Статус', '#Сумма', '#Возврат'], ords.slice(0, 8).map(o => `<tr><td>${UI.dateRu(o.date)}</td><td>${esc(LX.st2(o.status))}</td><td class="n">${f(o.sum)}</td><td class="n">${o.ret ? f(o.ret) : '—'}</td></tr>`), { max: '220px' }));
  if (pays.length) parts.push(`<p><b>Оплаты за период:</b> ${pays.slice(0, 10).map(p => `${UI.dm(p.date)} <b class="pos">${LX.money(p.amount, M.payCur)}</b>`).join(' · ')}</p>`);
  if (rets.length) parts.push(`<p><b>Возвраты:</b> ${rets.map(r => `${UI.dm(r.date)} <span class="neg">${$$(r.sum)}</span>${r.reason ? ` <small>(${esc(r.reason)})</small>` : ''}`).join(' · ')}</p>`);
  return parts.length ? `<h4 class="ch">Из LINKO</h4>${parts.join('')}` : '';
};
LX.phone = name => { if (!LX.has()) return ''; const k = LX.norm(name), r = LX.aging().rows.find(x => LX.norm(x.name) === k); return r?.phone || ''; };

// short LINKO summary for the AI assistant
LX.aiText = () => {
  const M = LX.model(), r = Math.round, L = [`ДАННЫЕ LINKO (обновлено ${new Date(LX.st().at).toLocaleString('ru-RU')}):`];
  const br = LX.sumBy(M.lines, 'brand'); if (br.length) L.push('Продажи по брендам за период: ' + br.map(([b, v]) => `${b} ${r(v)}`).join('; '));
  const ab = LX.agentsOf(M.lines).map(a => `${a}: ` + LX.sumBy(M.lines.filter(l => l.agent === a), 'brand').map(([b, v]) => `${b} ${r(v)}`).join(', ')); if (ab.length) L.push('Агенты по брендам: ' + ab.join(' | '));
  const top = LX.sumBy(M.lines, 'product').slice(0, 15); if (top.length) L.push('Топ товаров: ' + top.map(([p, v]) => `${p} ${r(v)}`).join('; '));
  const t0 = UI.localDate(Date.now()), pay = LX.sumBy(M.payments.filter(p => p.date === t0), 'agent', p => p.amount); L.push('Оплаты сегодня по агентам: ' + (pay.length ? pay.map(([a, v]) => `${a} ${r(v)}`).join('; ') : 'нет'));
  const ag = LX.aging(); if (ag.rows.length) { L.push(`Долг по срокам (${ag.labels.join(' / ')}), клиент; агент; суммы:`); for (const x of ag.rows.sort((a, b) => b.total - a.total).slice(0, 60)) L.push([x.name, x.agent, ...x.b.map(r)].join('; ')); }
  const late = LX.d('freq').filter(x => LX.n(x.frequency) && LX.n(x.not_trade_from_day) > LX.n(x.frequency)).slice(0, 60); if (late.length) L.push('Пропустили свой обычный срок заказа (клиент; берёт раз в дн.; не брал дн.): ' + late.map(x => `${x.name} ${x.frequency}/${x.not_trade_from_day}`).join('; '));
  const w = LX.d('workday'); if (w.length) L.push('Работа агентов сегодня (агент; продажи факт/план; визитов сделано/по плану; отказов): ' + w.map(x => `${LX.agentName([x.first_name, x.second_name].filter(Boolean).join(' '))} ${r(LX.n(x.sales_fact))}/${r(LX.n(x.sales_plan))} ${LX.n(x.total_tasks_done_by_market)}/${LX.n(x.total_tasks_by_market)} ${LX.n(x.total_rejects)}`).join('; '));
  const rj = LX.sumBy(LX.d('rejects'), r2 => r2.comment || 'без причины', () => 1).slice(0, 8); if (rj.length) L.push('Причины отказов: ' + rj.map(([c, n]) => `${c} ${n}`).join('; '));
  const open = M.ords.filter(o => !LX.closed(o.status)); L.push(`Незакрытых заказов: ${open.length} на ${r(open.reduce((a, o) => a + o.sum, 0))}; возвратов за период: ${M.returns.length} на ${r(M.returns.reduce((a, x) => a + x.sum, 0))}.`);
  return L.join('\n');
};

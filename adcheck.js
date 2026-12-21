// «Отчёты агентов» (agentday.js), 21.12: что в отчёте подозрительно — видно до подтверждения. Чистая функция, tests/adcheck.test.mjs.
//   ADC.check(отчёт, все цены) → [{ k, text, brand? }]; пусто — замечаний нет. Ничего не меняет и не запрещает: решает руководитель.
//   client — агент сам сказал, что отчёт не про этого клиента; lost — конкурент назван, а в таблице его нет; brand — незнакомая марка;
//   diesel — дизельное масло с бензиновым классом; price — цена далеко от прошлой, наценка минусовая или слишком большая.
// Списки марок — те же, что у ассистента (jumavoy, team-bot/vocab.ts). Марки машин (Toyota, GM, Komatsu…) в «назван в голосовом» не ищем.
const ADC = {
  OWN: ['Mital', 'Mitanol', 'DELPIN', 'MATTEX', 'Golden Booster', 'Liman', 'Leman', 'ECO FILTER'],
  RIVALS: ['Mannol', 'Fanfaro', 'Total', 'Forsaj', 'Castrol', 'ZIC', 'Pemco', 'Valvoline', 'Graumann', 'ZOON', 'Synheon', 'Aveno', 'Hyundai XTeer', 'Lukoil', 'Zitron', 'Liqui Moly', 'Fosser', 'SRS', 'Fuchs', 'LUXE', 'Rowe',
    'Shell', 'Micking', 'Winiron', 'Korion', 'Lotos', 'Wolf', 'Champion', 'Petrovoll', 'Germangold', 'Auster', 'Speedex', 'Wezer', 'MN', 'S-Oil Seven', 'Sintec', 'Rolf', 'Valesco', 'Kortex', 'Kixx', 'GT Oil', 'Dragon', 'SSU', 'Eneos',
    'Totachi', 'Mobis', 'Mobil', 'Ravenol', 'Addinol', 'Aral', 'Meguin', 'Bizol', 'Divinol', 'Chempioil', 'Motul', 'Elf', 'Kroon-Oil', 'Eurol', 'MPM', 'Eni', 'Agip', 'Repsol', 'Cepsa', 'Neste', 'Teboil', 'MOL', 'Prista', 'Orlen', 'Gulf',
    'Comma', 'Xado', 'ENOC', 'ADNOC', 'Emarat', 'Dana', 'Oscar', 'Vortex', 'Atlantic', 'Falcon', 'Maxol', 'Royal Prince', 'Superlube', 'Power Horse', 'Petro Dub', 'Petrol Ofisi', 'Opet', 'Lubex', 'Alpet', 'Speedol', 'Moil', 'Rosneft',
    'Gazpromneft', 'G-Energy', 'G-Profi', 'Takayama', 'Devon', 'C.N.R.G.', 'Volume', 'Sintoil', 'Taneco', 'Oilright', 'Azmol', 'Yugoil', 'Idemitsu', 'Moly Green', 'TCL', 'Autobacs', 'Petronas', 'Sinopec', 'Lopal', 'KunLun',
    'Petro-Canada', 'Chevron', 'Texaco', 'Pennzoil', 'Amsoil', 'Caterpillar', 'Komatsu', 'Cummins', 'John Deere', 'Toyota', 'Honda', 'Nissan', 'GM', 'SEG Motol', 'Uz-Prista', '1Lubricants', 'Hoffen', 'Chilon', 'Formula Motor Oil',
    'Arena', 'Avto Best-Oil', 'Epoch', 'Deluxe Gold', 'ASG', 'Winner', 'Atlant', 'Tomoil', 'Petroline'],
  // cars and trucks, and names that are also ordinary words: a mention of them says nothing about oil in the shop
  QUIET: ['Caterpillar', 'Komatsu', 'Cummins', 'John Deere', 'Toyota', 'Honda', 'Nissan', 'GM', 'Mobis', 'MN', 'MOL', 'Dana', 'Oscar', 'Volume', 'Arena', 'Champion', 'Winner', 'Comma', 'Total', 'Atlant'],
  JUMP: 25, FAR: 35, MARK: 100, // %: against the last price of this shop / against the other shops / the largest usual mark-up
  RE: new Map(), // the patterns are built once: the page draws many cards
  low: s => String(s || '').toLowerCase().replace(/[^\p{L}\d]/gu, ''),
  dist(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(n[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = n; }
    return row[b.length];
  },
  money: (v, c) => (c === 'UZS' ? Math.round(v).toLocaleString('ru-RU').replace(/\s/g, ' ') + ' сум' : '$' + +(+v).toFixed(2)),
  name: p => [p.brand, p.product, p.pack].filter(Boolean).join(' '),
  // «масло» and an empty product are the same «no details»
  same: (a, b) => ['brand', 'product', 'pack'].every(k => ADC.low(a[k]).replace(/^масло$/, '') === ADC.low(b[k]).replace(/^масло$/, '')) && (a.per || 'pack') === (b.per || 'pack') && !!a.ours === !!b.ours,
  lines: r => String(r.transcript || '').split('\n'),
  check(r, prices = []) {
    const d = r.data || {}, rows = (d.prices || []).filter(p => p && p.brand), out = [], low = ADC.low, add = (k, text, x = {}) => out.push({ k, text, ...x });
    if (r.owner_state === 'ok' && d.owner_edit) return out; // he has already corrected and approved it
    const client = r.crm_client || r.client || '', lines = ADC.lines(r), said = lines.filter(l => /🎤|✍️/.test(l) || !/^\[/.test(l)).join('\n').replace(/[ʻʼ’`‘]/g, "'");

    // «Marg'ilon Boburjon Yangi Bog emas…» in a correction: the report belongs to another client
    const cl = client.replace(/[ʻʼ’`‘]/g, "'").toLowerCase(), wrong = lines.find(l => { const s = l.replace(/[ʻʼ’`‘]/g, "'").toLowerCase(), i = s.indexOf(cl); return cl && /tuzatish/.test(s) && i >= 0 && /^\s*(?:ga|ni|da|dan)?\s*(?:emas|не\s)/.test(s.slice(i + cl.length)); });
    if (wrong && !d.owner_edit?.client) add('client', `Агент сказал, что это отчёт не про «${client}»: «${ADC.cut(wrong.replace(/^\[[^\]]*\]\s*/, ''), 150)}»`);

    // a rival named by the agent but absent from the table (and from the promotions)
    const have = new Set([...rows.map(p => p.brand), ...(d.others || []).map(c => c && c.competitor)].map(low)), none = /Raqobatchi moyi ko'rinmadi/.test(lines.join('\n').replace(/[ʻʼ’`‘]/g, "'"));
    for (const b of ADC.RIVALS) {
      if (ADC.QUIET.includes(b) || have.has(low(b)) || [...have].some(h => h && (h.startsWith(low(b)) || low(b).startsWith(h)))) continue;
      if (!ADC.RE.has(b)) ADC.RE.set(b, new RegExp(`(?<![\\p{L}\\d])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?='?(?:ning|ni|dan|da|ga|lar\\p{L}*)?(?![\\p{L}\\d]))`, 'gu'));
      const at = [...said.matchAll(ADC.RE.get(b))].filter(m => !/^'?\p{L}*\s+(?:yo'q|emas|нет)(?!\p{L})/u.test(said.slice(m.index + m[0].length)));
      if (!at.length) continue;
      const part = m => { const a = Math.max(...['.', '\n', '!', '?'].map(c => said.lastIndexOf(c, m.index))) + 1, e = said.slice(m.index).search(/[.!?\n]/); return said.slice(a, e < 0 ? undefined : m.index + e).replace(/^\s*\[[^\]]*\]\s*/, '').trim(); };
      const l = at.map(part), q = l.find(x => /\d/.test(x.replace(/\d+w-?\d+/gi, ''))) || l[0];
      add('lost', `Назвал ${b}, но в таблице цен его нет${none ? ' (при этом нажал «конкурентов нет»)' : ''}: «${ADC.cut(q, 150)}»`, { brand: b });
    }

    const own = new Set(ADC.OWN.map(low)), list = new Map(ADC.RIVALS.map(b => [low(b), b])), okd = new Set(prices.filter(p => p.status === 'ok' && !p.ours && p.report_id !== r.id).map(p => low(p.brand)));
    for (const b of [...new Set(rows.map(p => p.brand))]) {
      const x = low(b), mine = own.has(x) || [...own].some(o => o.length > 5 && x.startsWith(o)), ours = rows.some(p => p.brand === b && p.ours);
      if (mine) { if (!ours) add('brand', `${b} — наша марка, а записана как конкурент`); continue; }
      if (ours) { add('brand', `${b} записана как наша марка, но у нас такой нет`); continue; }
      if (list.has(x) || [...list.keys()].some(k => k.length > 3 && x.startsWith(k))) continue;
      const near = [...list].filter(([k]) => k.length > 3 && ADC.dist(k, x) <= Math.max(1, Math.floor(k.length * 0.25))).sort((a, c) => ADC.dist(a[0], x) - ADC.dist(c[0], x))[0];
      if (near) add('brand', `Марка «${b}» похожа на ${near[1]} — проверьте, как правильно`); else if (!okd.has(x)) add('brand', `Незнакомая марка «${b}» — проверьте, как правильно`);
    }

    const dz = said.split(/[.!?\n]/).filter(s => /di[sz][\s-]?el|дизел/i.test(s)).map(low);
    for (const p of rows) {
      const t = String(p.product || ''), gas = /(?<![A-Za-z\d-])S[A-QJ](?![A-Za-z])/.exec(t), dies = /(?<![A-Za-z\d-])C[A-K](?:-?\d)?(?![A-Za-z])/.test(t);
      if (gas && !dies && (/di[sz][\s-]?el|дизел/i.test(t) || dz.some(s => s.includes(low(p.brand))))) add('diesel', `${ADC.name(p)}: агент говорил про дизельное, а класс ${gas[0]} бензиновый. У дизельного Mitanol 10W-40 класс CI-4`);
    }

    // prices: only the same oil, the same unit and currency are compared, nothing is converted
    for (const p of rows) {
      const before = prices.filter(x => x.report_id !== r.id && x.status === 'ok' && ADC.same(x, p) && (!r.day || x.day <= r.day)).sort((a, b) => (a.day < b.day ? 1 : -1));
      for (const [f, c, t] of [['buy', 'currency', 'закупка'], ['sell', 'sell_currency', 'продажа']]) {
        const v = +p[f]; if (!(v > 0)) continue;
        const l = before.filter(x => +x[f] > 0 && x[c] === p[c]), last = l.find(x => x.client === client), pct = w => Math.round((v / w - 1) * 100), sign = n => `${n > 0 ? 'выше' : 'ниже'} на ${Math.abs(n)}%`;
        if (last) { const n = pct(+last[f]); if (Math.abs(n) >= ADC.JUMP) add('price', `${ADC.name(p)}: ${t} ${ADC.money(v, p[c])}, это ${sign(n)}, чем в прошлый раз (${ADC.money(+last[f], p[c])})`); continue; }
        const shops = [...new Map([...l].reverse().map(x => [x.client, +x[f]])).values()].sort((a, b) => a - b); if (shops.length < 2) continue;
        const mid = (shops[Math.floor((shops.length - 1) / 2)] + shops[Math.ceil((shops.length - 1) / 2)]) / 2, n = pct(mid);
        if (Math.abs(n) >= ADC.FAR) add('price', `${ADC.name(p)}: ${t} ${ADC.money(v, p[c])}, это ${sign(n)}, чем обычно в других магазинах (${ADC.money(mid, p[c])})`);
      }
      if (+p.buy > 0 && +p.sell > 0 && p.currency === p.sell_currency) {
        const m = Math.round((p.sell / p.buy - 1) * 100);
        if (m < 0) add('price', `${ADC.name(p)}: продаёт дешевле, чем покупает (${ADC.money(+p.buy, p.currency)} → ${ADC.money(+p.sell, p.currency)})`); else if (m > ADC.MARK) add('price', `${ADC.name(p)}: наценка ${m}% — возможно, цены за разную фасовку`);
      }
    }
    return out;
  },
  cut: (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s),
};
if (typeof window !== 'undefined') window.ADC = ADC;

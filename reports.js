// «Отчёты агентов» (#/reports, Пульс → Отчёты агентов): what the agents told the JUMAVOY team bot by voice, read here instead of
// Telegram. Data (written by the team-bot function, kept 31 days, filtered by the database itself — RLS: a supervisor sees only his
// agents, admin / РОП everybody):
//   team_reports       — the morning report (8:30–9:00) about yesterday: clients, what was said, payment promises, competitors, plan;
//   team_visit_reports — the report about one visit: asked when the agent has been at a client 5 min, or right after he leaves (GPS).
//
// Redesign 02.12 («непонятно, что, где, как»). The page answers three questions in this order, nothing else on screen:
//   1. How is the day going?   — four plain tiles: morning reports, answers after visits, orders, what needs a look;
//   2. Who?                    — the agents on the left (on a phone: a row of chips), each with one status line; «Все агенты» = overview;
//   3. What exactly happened?  — one chronological feed: the morning report, then every visit as ONE line «time · client · result»,
//                                the details (what was said, offered, the client's answer, competitor, next step, the agent's own words)
//                                open on a tap. The overview shows what needs a look, then all visits of all agents in one feed.
// Colours and surfaces come from the CRM theme tokens (--card, --card-2, --line, --brand, --st-*), light and dark.
// (The 01.12 version used --fill / --accent, which the theme does not define — chips and bars were transparent.)
window.EXT_PAGES = window.EXT_PAGES || {};

const RPT = {
  st: { day: '', agent: '', q: '', open: {} },
  KEEP: 31,
  sb: () => window.AUTH?.sb || null,
  dayOf: ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms),
  today: () => RPT.dayOf(Date.now()),
  add: (d, n) => RPT.dayOf(Date.parse(d + 'T12:00:00+05:00') + n * 86400000),
  dl: (d, long) => (d ? new Date(d + 'T12:00:00+05:00').toLocaleDateString('ru-RU', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' }).replace('.', '') : ''),
  hm: t => (t ? new Date(t).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }) : '—'),
  usd: v => '$' + UI.fmt0(Math.round(Number(v) || 0)),
  money: (v, c) => (c === 'UZS' ? UI.fmt0(Math.round(Number(v) || 0)) + ' сум' : RPT.usd(v)),
  ls(k, v) { try { if (v === undefined) return localStorage.getItem('rp_' + k); localStorage.setItem('rp_' + k, v); } catch { return null; } return null; },
  first: s => String(s || '').split(/\s+/)[0],
  vname: v => v.crm_client || v.client || 'клиент',
  answered: v => v.status === 'done' || v.status === 'absent', // «клиента не было» is an answer too
  live: v => !v.ended_at,                                      // asked while the agent is still at the client
  // 03.12: the seven points of a visit report (team-bot asks each silent one again; data.score 0–7, data.covered {1..7})
  PTS: ['с кем и о чём', 'что предложил', 'ответ клиента', 'заказ', 'долг и оплата', 'конкурент', 'следующий шаг'],
  score: v => (v && v.status === 'done' && v.data && Number.isFinite(+v.data.score) && v.data.score !== null ? +v.data.score : null),
  silent: v => (v?.data?.covered ? RPT.PTS.filter((_, i) => !v.data.covered[i + 1]) : []),
  // completeness of a set of visit reports, %: done ones by their score, an unanswered visit = 0/7; «клиента не было» / «не клиент»
  // and reports from before 03.12 (no score) do not count. null — nothing to count
  full(rows) {
    let got = 0, of = 0;
    for (const v of rows || []) { if (v.status === 'missed') { if (v.day >= '2026-12-04') of += 7; continue; } const s = RPT.score(v); if (s != null) { got += s; of += 7; } }
    return of ? Math.round(got / of * 100) : null;
  },
  fullTone: p => (p == null ? 'mut' : p >= 90 ? 'good' : p >= 80 ? 'warn' : 'crit'),
  scoreBadge(v) { const s = RPT.score(v); return s == null ? '' : RPT.badge(s === 7 ? 'good' : s >= 5 ? 'warn' : 'crit', `${s}/7`); },
  scoreLine(v) { const s = RPT.score(v); if (s == null) return ''; const no = RPT.silent(v); return `${s}/7${no.length ? ' — нет: ' + no.join(', ') : ' — ответил на все вопросы'}`; },

  // one stroke icon set (24 grid) instead of emoji, so the page reads like the rest of the CRM
  ICO: {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    store: '<path d="M3 10 5 4h14l2 6"/><path d="M4 10v10h16V10"/><path d="M3 10h18"/><path d="M10 20v-5h4v5"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    play: '<path d="M8 5.5v13l10-6.5z"/>',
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
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
    pin: '<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    chev: '<path d="m6 9 6 6 6-6"/>',
    calm: '<path d="M20 6 9 17l-5-5"/>',
    cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L21 8H6"/>',
  },
  i: (n, cls = '') => `<svg class="rp-i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${RPT.ICO[n] || ''}</svg>`,
  badge: (tone, text, icon) => `<span class="rp-b ${tone}">${icon ? RPT.i(icon) : ''}${esc(text)}</span>`,

  // ---------- data ----------
  async load(day) {
    const sb = RPT.sb(); if (!sb) throw new Error('Войдите в CRM, чтобы видеть отчёты агентов');
    const [m, v] = await Promise.all([
      sb.from('team_reports').select('id,agent,user_id,day,about,status,transcript,data,facts,flags,checks,asked_at,done_at').eq('day', day).order('agent'),
      sb.from('team_visit_reports').select('id,agent,user_id,day,client,crm_client,planned,started_at,ended_at,minutes,facts,status,transcript,data,flags,asked_at,done_at').eq('day', day).order('started_at'),
    ]);
    const err = m.error || v.error;
    if (err) throw new Error(/team_|relation|permission/i.test(err.message || '') ? 'Отчёты ещё не подключены к этой базе (миграция 20261201000002_team_visit_reports.sql)' : err.message || String(err));
    const [mo, vi] = await Promise.all([RPT.withVoices(sb, 'team_reports', m.data || []), RPT.withVoices(sb, 'team_visit_reports', v.data || [])]);
    return { morning: mo, visits: vi };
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
  // the result of a visit in plain words: [tone, short label, longer note]
  result(v) {
    const d = v.data || {}, o = d.order || {};
    if (v.status === 'done' || ((v.status === 'open' || v.status === 'review') && d.order)) {
      if (o.made === true) return ['good', 'Заказ' + (o.sum ? ' · ' + RPT.money(o.sum, o.currency) : ''), o.what || ''];
      if (o.made === false) return ['warn', 'Без заказа', o.why_not || 'причину не назвал'];
      return ['good', 'Отчитался', ''];
    }
    if (v.status === 'absent') return ['mut', 'Клиента не было', ''];
    if (v.status === 'skipped') return ['mut', 'Не клиент', ''];
    if (v.status === 'missed') return ['crit', 'Не ответил', ''];
    if (v.status === 'review') return ['wait', 'Агент проверяет отчёт', ''];
    if (v.status === 'open') return ['wait', 'Отвечает…', ''];
    return ['wait', RPT.live(v) ? 'У клиента сейчас' : 'Ждём ответ', ''];
  },
  morningState(m) {
    if (!m) return ['mut', 'не спрашивали'];
    return { done: ['good', 'сдал' + (m.done_at ? ' в ' + RPT.hm(m.done_at) : '')], missed: ['crit', 'не сдал'], off: ['mut', 'выходной'], open: ['wait', 'отвечает'], asked: ['wait', 'ждём'] }[m.status] || ['mut', m.status];
  },
  // what the owner has to act on, most serious first; every line opens that agent and that entry
  attention(D) {
    const out = [];
    for (const m of D.morning) {
      if (m.status === 'missed') out.push({ tone: 'crit', who: m.agent, uid: m.user_id, to: 'rpm-' + m.id, text: 'не сдал утренний отчёт' });
      for (const f of Array.isArray(m.flags) ? m.flags : []) out.push({ tone: 'crit', who: m.agent, uid: m.user_id, to: 'rpm-' + m.id, text: f });
    }
    for (const v of D.visits) {
      const at = `${RPT.vname(v)}, ${RPT.hm(v.started_at)}`;
      if (v.status === 'missed') out.push({ tone: 'crit', who: v.agent, uid: v.user_id, to: 'rpv-' + v.id, text: `не ответил про визит: ${at}` });
      for (const f of Array.isArray(v.flags) ? v.flags : []) out.push({ tone: 'crit', who: v.agent, uid: v.user_id, to: 'rpv-' + v.id, text: `${f}: ${at}` });
      if (v.status === 'done' && v.data?.order?.made === false && !(v.flags || []).length) out.push({ tone: 'warn', who: v.agent, uid: v.user_id, to: 'rpv-' + v.id, text: `без заказа: ${at}${v.data.order.why_not ? ' — ' + v.data.order.why_not : ''}` });
    }
    const rank = { crit: 0, warn: 1 };
    return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
  },

  // ---------- 1. the day in four tiles ----------
  tiles(D, att) {
    const work = D.morning.filter(r => r.status !== 'off'), done = work.filter(r => r.status === 'done');
    const vAll = D.visits.filter(r => r.status !== 'skipped'), vAns = vAll.filter(RPT.answered), vWait = vAll.filter(r => r.status === 'asked' || r.status === 'open' || r.status === 'review');
    const orders = D.visits.filter(r => r.status === 'done' && r.data?.order?.made === true);
    const sum = orders.reduce((s, r) => s + (r.data.order.currency === 'UZS' ? 0 : Number(r.data.order.sum) || 0), 0);
    const crit = att.length, red = att.some(x => x.tone === 'crit');
    const t = (tone, icon, label, big, of, note) => `<div class="rp-tile ${tone}"><div class="rp-tl">${RPT.i(icon)}${label}</div><div class="rp-tv"><b>${big}</b>${of != null ? `<span>из ${of}</span>` : ''}</div><div class="rp-tn">${note}</div></div>`;
    return `<section class="rp-tiles" aria-label="Итог дня">
      ${t(work.length && done.length < work.length ? 'warn' : 'ok', 'sun', 'Утренние отчёты', done.length, work.length, work.length ? (done.length === work.length ? 'все сдали' : `не сдали: ${work.length - done.length}`) : 'утром не спрашивали')}
      ${t(vWait.length || vAns.length < vAll.length ? 'warn' : 'ok', 'store', 'Ответы после визитов', vAns.length, vAll.length, vAll.length ? (vWait.length ? `ждём ответ: ${vWait.length}` : vAns.length === vAll.length ? 'на все визиты' : `без ответа: ${vAll.length - vAns.length}`) : 'визитов ещё не было')}
      ${t('', 'cart', 'Визиты с заказом', orders.length, null, orders.length ? (sum ? `на ${RPT.usd(sum)}` : 'суммы не названы') : 'заказов по словам агентов нет')}
      ${t(red ? 'crit' : crit ? 'warn' : 'ok', crit ? 'alert' : 'calm', 'Требует внимания', crit, null, crit ? 'список — в «Все агенты»' : 'замечаний нет')}
    </section>`;
  },

  // ---------- 2. the agents ----------
  side(agents, D, att) {
    const S = RPT.st;
    const item = a => {
      const m = D.morning.find(r => r.user_id === a.id), vs = D.visits.filter(r => r.user_id === a.id && r.status !== 'skipped');
      const ms = RPT.morningState(m), bad = att.filter(x => x.uid === a.id && x.tone === 'crit').length;
      const live = vs.find(v => RPT.live(v) && (v.status === 'asked' || v.status === 'open'));
      const line = `Утро: ${ms[1]} · визиты: ${vs.length ? `${vs.filter(RPT.answered).length} из ${vs.length}` : 'нет'}`;
      return `<li><button type="button" class="rp-ag${S.agent === a.id ? ' on' : ''}" data-rpa="${esc(a.id)}" aria-pressed="${S.agent === a.id}">
        <span class="rp-av" aria-hidden="true">${esc(a.name.slice(0, 1))}</span>
        <span class="rp-agt"><b>${esc(a.name)}</b><small>${esc(line)}</small>${live ? `<small class="rp-now">${RPT.i('pin')}сейчас у клиента: ${esc(RPT.vname(live))}</small>` : ''}</span>
        ${bad ? `<span class="rp-cnt" title="замечаний: ${bad}">${bad}</span>` : ms[0] === 'good' ? `<span class="rp-okd" title="всё в порядке">${RPT.i('calm')}</span>` : ''}
      </button></li>`;
    };
    return `<nav class="rp-side" aria-label="Агенты"><ul>
      <li><button type="button" class="rp-ag all${!S.agent ? ' on' : ''}" data-rpa="" aria-pressed="${!S.agent}"><span class="rp-av" aria-hidden="true">${RPT.i('users')}</span><span class="rp-agt"><b>Все агенты</b><small>сводка и все визиты дня</small></span></button></li>
      ${agents.map(item).join('')}</ul></nav>`;
  },

  // ---------- 3. the feed ----------
  attnList(att, agentsById) {
    if (!att.length) return `<div class="rp-calm">${RPT.i('calm')}Всё спокойно — пропущенных отчётов и замечаний нет.</div>`;
    return `<section class="rp-card rp-attn" aria-labelledby="rpAttnH"><h3 id="rpAttnH">${RPT.i('alert')}Требует внимания <span class="rp-num">${att.length}</span></h3><ul>
      ${att.map(x => `<li><button type="button" class="rp-al ${x.tone}" data-rpjump="${esc(x.uid)}|${esc(x.to)}"><b>${esc(RPT.first(agentsById.get(x.uid)?.name || x.who))}</b><span>${esc(x.text)}</span>${RPT.i('right', 'rp-go')}</button></li>`).join('')}
    </ul></section>`;
  },
  field: (l, x) => (x ? `<div><dt>${l}</dt><dd>${x}</dd></div>` : ''),
  // 04.12: the agent's own voices next to the text (the audio stays in Telegram; team-bot?act=voice streams it with this login)
  words: (t, kind, row) => {
    const vs = Array.isArray(row?.voices) ? row.voices : [];
    if (!t && !vs.length) return '';
    const sec = x => { const k = Math.max(0, Math.round(+x || 0)); return Math.floor(k / 60) + ':' + String(k % 60).padStart(2, '0'); };
    const play = vs.length ? `<div class="rp-voices">${vs.map((x, i) => `<button type="button" class="rp-play" data-rpv="${kind}:${row.id}:${i}" aria-label="Прослушать голосовое ${esc(x.t || '')}">${RPT.i('play')}<span>${esc(x.t || '🎤')}</span><small>${sec(x.sec)}</small></button>`).join('')}</div>` : '';
    return `<div class="rp-words"><div class="rp-wh">${RPT.i('mic')}Что сказал агент (распознанный голос)</div>${play}${t ? `<pre>${esc(t)}</pre>` : ''}</div>`;
  },
  // voices are read apart from the reports: before the SQL 20261204000002_team_voices.sql there is no column — the page works without it
  async withVoices(sb, table, rows) {
    const ids = (rows || []).map(r => r.id).filter(Boolean);
    if (!sb || !ids.length) return rows;
    try {
      const m = new Map();
      for (let i = 0; i < ids.length; i += 300) {
        const { data, error } = await sb.from(table).select('id,voices').in('id', ids.slice(i, i + 300));
        if (error) return rows;
        for (const r of data || []) m.set(r.id, r.voices || []);
      }
      for (const r of rows) r.voices = m.get(r.id) || [];
    } catch (_) { /* no voices — the text is still there */ }
    return rows;
  },
  async playVoice(btn) {
    const [k, id, i] = String(btn.dataset.rpv || '').split(':');
    const sb = RPT.sb(); if (!sb) return;
    btn.disabled = true; btn.classList.add('busy');
    try {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) throw new Error('Войдите в CRM');
      const base = sb.supabaseUrl || 'https://oxchgcfyzszemqlvdjjr.supabase.co';
      const r = await fetch(`${base}/functions/v1/team-bot?act=voice&k=${encodeURIComponent(k)}&id=${encodeURIComponent(id)}&i=${encodeURIComponent(i)}`, { headers: { Authorization: 'Bearer ' + session.access_token } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Не удалось загрузить голосовое');
      const a = document.createElement('audio');
      a.controls = true; a.className = 'rp-audio'; a.src = URL.createObjectURL(await r.blob());
      btn.replaceWith(a); a.play().catch(() => {});
    } catch (e) {
      btn.disabled = false; btn.classList.remove('busy');
      btn.title = e.message; btn.classList.add('err');
      window.toast ? window.toast(e.message) : alert(e.message);
    }
  },
  flagsBox: fl => (Array.isArray(fl) && fl.length ? `<div class="rp-flags" role="note">${RPT.i('alert')}<ul>${fl.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''),
  comp: c => esc([c.product, c.competitor && '«' + c.competitor + '»'].filter(Boolean).join(' у ')) + (c.price ? ' — ' + RPT.money(c.price, c.currency) + (c.unit ? '/' + esc(c.unit) : '') : ''),

  // the details of one visit report (used inside «Пульс»: a client stop opens this)
  visitDetail(v) {
    const d = v.data || {}, f = v.facts || {}, [, label, note] = RPT.result(v);
    const p = d.payment || {};
    const pay = [p.paid != null && `оплатил ${RPT.money(p.paid, p.currency)}`, (p.promise_amount || p.promise_date) && `обещал ${p.promise_amount ? RPT.money(p.promise_amount, p.currency) : ''}${p.promise_date ? ' до ' + RPT.dl(p.promise_date) : ''}`].filter(Boolean).join(', ');
    const tags = [f.debt > 0.5 && `долг ${RPT.usd(f.debt)}`, f.due > 0.5 && `${f.late ? 'просрочено' : 'к оплате'} ${RPT.usd(f.due)}`, f.linko && 'LINKO: ' + f.linko].filter(Boolean);
    const INT = { hot: 'готов покупать', warm: 'думает', cold: 'не интересно' };
    const wait = v.status === 'asked' || v.status === 'open' ? `<p class="rp-dim">${RPT.live(v) ? 'Агент ещё у клиента — вопросы уже у него в Telegram.' : `Вопросы отправлены в ${RPT.hm(v.asked_at)}, агент ещё не ответил.`}</p>` : v.status === 'review' ? '<p class="rp-dim">Готовый отчёт у агента — ещё не подтверждён.</p>' : v.status === 'missed' ? '<p class="rp-dim">Агент так и не ответил про этот визит.</p>' : '';
    return `${RPT.flagsBox(v.flags)}${d.summary ? `<p class="rp-sum">${esc(d.summary)}</p>` : ''}${wait}<dl class="rp-dl">
        ${RPT.field('Полнота отчёта', RPT.scoreLine(v) ? `${RPT.scoreBadge(v)} ${esc(RPT.scoreLine(v).replace(/^\d\/7 — /, ''))}` : '')}
        ${RPT.field('Итог', esc([label, note].filter(Boolean).join(' — ')))}${RPT.field('Оплата', esc(pay))}${RPT.field('Интерес клиента', esc(INT[d.interest] || ''))}
        ${RPT.field('С кем говорил', esc(d.contact))}${RPT.field('О чём говорил', esc(d.talk))}${RPT.field('Что предложил', esc(d.offered))}${RPT.field('Что ответил клиент', esc(d.answer))}
        ${RPT.field('Конкуренты', (d.competitors || []).map(RPT.comp).join('; '))}
        ${RPT.field('Следующий шаг', d.next ? esc(d.next) + (d.next_date ? ` <small>${RPT.dl(d.next_date)}</small>` : '') : '')}
        ${RPT.field('Проблемы и просьбы', esc((d.problems || []).concat(d.requests || []).join('; ')))}
        ${RPT.field('По CRM на момент визита', esc(tags.join(' · ')))}</dl>${RPT.words(v.transcript, 'vr', v)}`;
  },
  // one visit = one line; the details open on a tap (native <details>: keyboard and screen readers work as is)
  visit(v, showAgent) {
    const d = v.data || {}, f = v.facts || {}, [tone, label, note] = RPT.result(v), key = 'v' + v.id;
    const when = RPT.live(v) ? `с ${RPT.hm(v.started_at)}` : `${RPT.hm(v.started_at)}–${RPT.hm(v.ended_at)}`;
    const line = d.summary || note || (v.status === 'asked' ? (RPT.live(v) ? 'Агент ещё у клиента — вопросы уже у него в Telegram' : `Вопросы отправлены в ${RPT.hm(v.asked_at)}`) : v.status === 'missed' ? 'Агент так и не ответил про этот визит' : '');
    const p = d.payment || {};
    const pay = [p.paid != null && `оплатил ${RPT.money(p.paid, p.currency)}`, (p.promise_amount || p.promise_date) && `обещал ${p.promise_amount ? RPT.money(p.promise_amount, p.currency) : ''}${p.promise_date ? ' до ' + RPT.dl(p.promise_date) : ''}`].filter(Boolean).join(', ');
    const tags = [!v.planned && 'вне маршрута', f.debt > 0.5 && `долг ${RPT.usd(f.debt)}`, f.due > 0.5 && `${f.late ? 'просрочено' : 'к оплате'} ${RPT.usd(f.due)}`, f.linko && 'LINKO: ' + f.linko].filter(Boolean);
    const INT = { hot: 'готов покупать', warm: 'думает', cold: 'не интересно' };
    const det = `<dl class="rp-dl">
        ${RPT.field('Полнота отчёта', RPT.scoreLine(v) ? `${RPT.scoreBadge(v)} ${esc(RPT.scoreLine(v).replace(/^\d\/7 — /, ''))}` : '')}
        ${RPT.field('Итог', esc([label, note].filter(Boolean).join(' — ')))}${RPT.field('Оплата', esc(pay))}${RPT.field('Интерес клиента', esc(INT[d.interest] || ''))}
        ${RPT.field('С кем говорил', esc(d.contact))}${RPT.field('О чём говорил', esc(d.talk))}${RPT.field('Что предложил', esc(d.offered))}${RPT.field('Что ответил клиент', esc(d.answer))}
        ${RPT.field('Конкуренты', (d.competitors || []).map(RPT.comp).join('; '))}
        ${RPT.field('Следующий шаг', d.next ? esc(d.next) + (d.next_date ? ` <small>${RPT.dl(d.next_date)}</small>` : '') : '')}
        ${RPT.field('Проблемы и просьбы', esc((d.problems || []).concat(d.requests || []).join('; ')))}
        ${RPT.field('По CRM на момент визита', esc(tags.join(' · ')))}</dl>`;
    const hasMore = v.transcript || d.talk || d.answer || d.offered || tags.length || (v.flags || []).length;
    const fl = (v.flags || []).length;
    const head = `<span class="rp-vt"><b>${when}</b><small>${v.minutes ? v.minutes + ' мин' : ''}</small></span>
      <span class="rp-vm"><span class="rp-vn">${showAgent ? `<em>${esc(RPT.first(v.agent))}</em>` : ''}<b>${esc(RPT.vname(v))}</b>${RPT.badge(tone, label)}${RPT.scoreBadge(v)}${fl ? RPT.badge('crit', fl === 1 ? 'замечание' : `замечаний: ${fl}`, 'alert') : ''}</span>
      ${line ? `<span class="rp-vs">${esc(line)}</span>` : ''}</span>${hasMore ? RPT.i('chev', 'rp-chev') : ''}`;
    if (!hasMore) return `<li class="rp-v ${tone}" id="rpv-${v.id}"><div class="rp-vh static">${head}</div></li>`;
    return `<li class="rp-v ${tone}" id="rpv-${v.id}"><details data-rpw="${key}"${RPT.st.open[key] ? ' open' : ''}><summary class="rp-vh">${head}</summary>
      <div class="rp-vd">${RPT.flagsBox(v.flags)}${det}${RPT.words(v.transcript, 'vr', v)}</div></details></li>`;
  },
  morning(m) {
    if (!m) return `<section class="rp-card rp-mo" aria-label="Утренний отчёт"><div class="rp-moh">${RPT.i('sun')}<b>Утренний отчёт</b>${RPT.badge('mut', 'не спрашивали')}</div></section>`;
    const st = RPT.morningState(m), d = m.data || {}, f = m.facts || {}, key = 'm' + m.id;
    const head = `<div class="rp-moh">${RPT.i('sun')}<b>Утренний отчёт</b><span class="rp-sub">о дне ${RPT.dl(m.about, true)}</span>${RPT.badge(st[0], st[1])}</div>`;
    if (m.status === 'off') return `<section class="rp-card rp-mo" id="rpm-${m.id}">${head}<p class="rp-dim">Агент нажал «Сегодня не работаю».</p></section>`;
    if (!d.visits && m.status !== 'done') return `<section class="rp-card rp-mo" id="rpm-${m.id}">${head}<p class="rp-dim">${m.status === 'missed' ? 'Агент не ответил на утренние вопросы.' : `Вопросы отправлены в ${RPT.hm(m.asked_at)}, агент ещё не ответил.`}</p>${RPT.words(m.transcript, 'rep', m)}</section>`;
    const lk = new Map((f.visited || []).map(v => [v.client, v]));
    const res = v => [v.answer, v.ordered && `заказ: ${v.ordered}`, v.paid && `оплата ${RPT.money(v.paid, v.currency)}`].filter(Boolean).map(x => esc(String(x))).join(' · ') || '—';
    const rows = (d.visits || []).map(v => `<li><div class="rp-mc"><b>${esc(v.client)}</b>${lk.has(v.client) ? `<small>${esc((lk.get(v.client).acts || []).join(', ') || 'был по LINKO')}</small>` : Array.isArray(f.visited) ? '<small class="rp-red">нет в LINKO</small>' : ''}</div>
      <dl class="rp-dl">${RPT.field('О чём говорил', esc(v.talk))}${RPT.field('Что предложил', esc(v.offered))}${RPT.field('Итог', res(v))}${RPT.field('Дальше', v.next ? esc(v.next) + (v.next_date ? ` <small>${RPT.dl(v.next_date)}</small>` : '') : '')}</dl></li>`);
    const pl = d.plan || {}, plan = [pl.clients != null && `${pl.clients} клиентов`, pl.collect != null && `собрать ${RPT.money(pl.collect, pl.collect_currency)}`, pl.orders != null && `заказов ${pl.orders}`].filter(Boolean).join(', ');
    const block = (icon, label, items) => (items.length ? `<div class="rp-blk"><h5>${RPT.i(icon)}${label}</h5><ul>${items.join('')}</ul></div>` : '');
    const blocks = [
      block('cash', 'Обещания оплат', (d.promises || []).map(p => `<li><b>${esc(p.client)}</b> — ${p.amount ? RPT.money(p.amount, p.currency) : 'сумма не названа'}${p.date ? ` до ${RPT.dl(p.date)}` : ''}${p.note ? ` <small>${esc(p.note)}</small>` : ''}</li>`)),
      block('target', 'Конкуренты', (d.competitors || []).map(c => `<li><b>${esc(c.client || '—')}</b>: ${RPT.comp(c)}</li>`)),
      block('list', 'План на сегодня', [plan || pl.note ? `<li>${esc(plan || '')}${pl.note ? ` <small>${esc(pl.note)}</small>` : ''}</li>` : '', (f.route_today || []).length ? `<li><small>маршрут: ${esc(f.route_today.join(', '))}</small></li>` : ''].filter(Boolean)),
      block('flag', 'Обещал сегодня клиентам', (f.steps || []).map(s => `<li><b>${esc(s.client)}</b> — ${esc(s.what)}</li>`)),
      block('alert', 'Проблемы', (d.problems || []).map(x => `<li>${esc(x)}</li>`)),
      block('msg', 'Просит у руководителя', (d.requests || []).map(x => `<li>${esc(x)}</li>`)),
    ].filter(Boolean);
    const crm = `По CRM за ${RPT.dl(m.about)}: заказов ${(f.orders || []).length} на ${RPT.usd(f.orders_sum)}, оплат ${(f.pays || []).length} на ${RPT.usd(f.pays_sum)}${Array.isArray(f.visited) ? `, визитов по LINKO ${f.visited.length}` : ''}`;
    return `<section class="rp-card rp-mo" id="rpm-${m.id}">${head}
      ${d.summary ? `<p class="rp-sum">${esc(d.summary)}</p>` : ''}${RPT.flagsBox(m.flags)}
      <details data-rpw="${key}"${RPT.st.open[key] ? ' open' : ''} class="rp-more"><summary>${RPT.i('chev', 'rp-chev')}Подробно: клиенты вчера (${(d.visits || []).length}), оплаты, конкуренты, план</summary>
        <p class="rp-facts">${RPT.i('chart')}${esc(crm)}</p>
        ${rows.length ? `<ul class="rp-mlist">${rows.join('')}</ul>` : ''}
        ${blocks.length ? `<div class="rp-grid">${blocks.join('')}</div>` : ''}${RPT.words(m.transcript, 'rep', m)}</details></section>`;
  },
  agentView(a, D, att) {
    const m = D.morning.find(r => r.user_id === a.id), vs = D.visits.filter(r => r.user_id === a.id);
    const vn = vs.filter(r => r.status !== 'skipped'), mine = att.filter(x => x.uid === a.id);
    return `<article class="rp-main" id="rpa-${esc(a.id)}">
      <header class="rp-ah"><span class="rp-av lg" aria-hidden="true">${esc(a.name.slice(0, 1))}</span><div><h3>${esc(a.name)}</h3><small>${RPT.dl(D.day, true)}</small></div></header>
      ${mine.length ? RPT.attnList(mine, new Map([[a.id, a]])) : ''}
      ${RPT.morning(m)}
      <section class="rp-card" aria-labelledby="rpVH"><div class="rp-ch"><h3 id="rpVH">${RPT.i('store')}Визиты</h3><span class="rp-sub">${vn.length ? `ответил по ${vn.filter(RPT.answered).length} из ${vn.length} · нажмите на визит — откроются подробности` : ''}</span></div>
        ${vs.length ? `<ol class="rp-feed">${vs.map(v => RPT.visit(v, false)).join('')}</ol>` : '<p class="rp-dim">Визитов, о которых бот спрашивал, пока нет. Бот спрашивает, когда агент пробыл у клиента 5 минут или вышел от него (7:00–20:30).</p>'}</section>
    </article>`;
  },
  overview(agents, D, att) {
    const byId = new Map(agents.map(a => [a.id, a]));
    const vs = [...D.visits].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
    return `<div class="rp-main">
      ${RPT.attnList(att, byId)}
      <section class="rp-card" aria-labelledby="rpFH"><div class="rp-ch"><h3 id="rpFH">${RPT.i('store')}Все визиты дня</h3><span class="rp-sub">${vs.length ? `${vs.length} · сначала последние · нажмите на визит — подробности` : ''}</span></div>
        ${vs.length ? `<ol class="rp-feed">${vs.map(v => RPT.visit(v, true)).join('')}</ol>` : '<p class="rp-dim">Визитов пока не было.</p>'}</section>
    </div>`;
  },
  found(R, q) {
    const n = R.morning.length + R.visits.length;
    const line = (day, uid, kind, agent, client, text) => `<li><button type="button" class="rp-hit" data-rpgo="${esc(day)}|${esc(uid || '')}"><span class="rp-hd">${RPT.dl(day)} · ${kind}</span><b>${esc(agent)}</b><span>${esc(client)}</span><small>${esc(String(text || '').slice(0, 200))}</small></button></li>`;
    return `<section class="rp-card rp-found"><div class="rp-ch"><h3>${RPT.i('search')}«${esc(q)}» за ${RPT.KEEP} дней</h3><span class="rp-sub">найдено: ${n} · нажмите — откроется этот день</span></div>${n ? `<ul class="rp-hits">
      ${R.visits.map(v => line(v.day, v.user_id, 'визит', v.agent, v.crm_client || v.client, v.data?.summary || v.data?.talk || v.transcript)).join('')}
      ${R.morning.map(m => line(m.day, m.user_id, 'утро', m.agent, (m.data?.visits || []).map(x => x.client).slice(0, 3).join(', '), m.data?.summary || m.transcript)).join('')}
      </ul>` : '<p class="rp-dim">Ничего не нашлось. Попробуйте имя клиента или марку масла.</p>'}</section>`;
  },
  csv(D) {
    const q = s => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const head = ['Дата', 'Агент', 'Клиент', 'Начало', 'Конец', 'Минут', 'Итог', 'С кем', 'О чём говорил', 'Что предложил', 'Ответ клиента', 'Заказ', 'Почему нет заказа', 'Оплатил', 'Обещал', 'Срок', 'Конкурент', 'Интерес', 'Дальше', 'Замечания', 'Дословно'];
    const rows = D.visits.map(v => { const d = v.data || {}, o = d.order || {}, p = d.payment || {};
      return [v.day, v.agent, v.crm_client || v.client, RPT.hm(v.started_at), v.ended_at ? RPT.hm(v.ended_at) : '', v.minutes, RPT.result(v)[1], d.contact, d.talk, d.offered, d.answer, o.made === true ? 'да' : o.made === false ? 'нет' : '', o.why_not, p.paid, p.promise_amount, p.promise_date,
        (d.competitors || []).map(c => [c.product, c.competitor, c.price].filter(Boolean).join(' ')).join('; '), { hot: 'готов', warm: 'думает', cold: 'не интересно' }[d.interest] || '', d.next, (v.flags || []).join('; '), v.transcript]; });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + [head, ...rows].map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `визиты-${D.day}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  },
  css() {
    if (document.getElementById('rpCss')) return;
    const s = document.createElement('style'); s.id = 'rpCss';
    // spacing 4/8/12/16/24; every colour is a CRM theme token, so light and dark both work
    s.textContent = `
.rp{--rp-card:var(--card);--rp-soft:var(--card-2);--rp-line:var(--line);--rp-sub:var(--text-2);--rp-acc:var(--brand);--rp-acc-bg:var(--brand-50);
  --rp-good:var(--st-good-text);--rp-good-bg:var(--st-good-bg);--rp-warn:var(--st-warn-text);--rp-warn-bg:var(--st-warn-bg);--rp-crit:var(--st-crit-text);--rp-crit-bg:var(--st-crit-bg);
  display:flex;flex-direction:column;gap:16px;font-variant-numeric:tabular-nums;color:var(--text)}
.rp-i{width:16px;height:16px;flex:none}
.rp-dim{color:var(--rp-sub);margin:0;font-size:14px;line-height:1.5}.rp-red{color:var(--rp-crit)}.rp-sub{color:var(--rp-sub);font-size:13px;font-weight:400}
.rp-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.rp-day{display:inline-flex;align-items:stretch;border:1px solid var(--rp-line);border-radius:12px;background:var(--rp-card);overflow:hidden}
.rp-day button{all:unset;box-sizing:border-box;cursor:pointer;display:grid;place-items:center;min-width:44px;min-height:44px;color:var(--text)}
.rp-day button:hover:not(:disabled){background:var(--rp-soft)}.rp-day button:disabled{opacity:.35;cursor:default}.rp-day button:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}
.rp-day input{border:0;border-inline:1px solid var(--rp-line);border-radius:0;background:transparent;color:var(--text);padding:0 10px;min-height:44px;font:inherit;font-weight:600}
.rp-today{all:unset;box-sizing:border-box;cursor:pointer;min-height:44px;padding:0 14px;border-radius:12px;border:1px solid var(--rp-line);background:var(--rp-card);font-weight:600;display:inline-flex;align-items:center}
.rp-today[hidden]{display:none}.rp-today:hover{background:var(--rp-soft)}.rp-today:focus-visible{outline:2px solid var(--rp-acc)}
.rp-q{flex:1 1 260px;min-width:0;position:relative}.rp-q .rp-i{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--rp-sub);pointer-events:none}
.rp-q input{width:100%;box-sizing:border-box;min-height:44px;padding:0 12px 0 38px;border:1px solid var(--rp-line);border-radius:12px;background:var(--rp-card);color:var(--text);font:inherit}
.rp-q input:focus-visible,.rp-day input:focus-visible{outline:2px solid var(--rp-acc);outline-offset:1px}
.rp-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.rp-tile{background:var(--rp-card);border:1px solid var(--rp-line);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:4px}
.rp-tile.ok .rp-tl .rp-i{color:var(--rp-good)}.rp-tile.warn .rp-tl .rp-i{color:var(--rp-warn)}.rp-tile.crit .rp-tl .rp-i{color:var(--rp-crit)}
.rp-tl{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--rp-sub);font-weight:600}
.rp-tv b{font-size:28px;line-height:1.15;font-weight:800;letter-spacing:-.02em}.rp-tv span{margin-left:6px;color:var(--rp-sub);font-size:15px}
.rp-tile.crit .rp-tv b{color:var(--rp-crit)}.rp-tile.warn .rp-tv b{color:var(--rp-warn)}
.rp-tn{font-size:13px;color:var(--rp-sub)}
.rp-split{display:grid;grid-template-columns:300px minmax(0,1fr);gap:16px;align-items:start}
.rp-side{position:sticky;top:12px}
.rp-side ul{list-style:none;margin:0;padding:6px;display:flex;flex-direction:column;gap:2px;background:var(--rp-card);border:1px solid var(--rp-line);border-radius:14px}
.rp-ag{all:unset;box-sizing:border-box;cursor:pointer;width:100%;display:grid;grid-template-columns:36px minmax(0,1fr) auto;gap:10px;align-items:center;padding:10px;border-radius:10px;min-height:56px}
.rp-ag:hover{background:var(--rp-soft)}.rp-ag:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}
.rp-ag.on{background:var(--rp-acc-bg)}
.rp-ag.all{margin-bottom:4px}
.rp-agt{display:flex;flex-direction:column;gap:2px;min-width:0}.rp-agt b{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rp-agt small{font-size:12px;color:var(--rp-sub);line-height:1.35}
.rp-agt small.rp-now{display:flex;align-items:center;gap:4px;color:var(--rp-acc);font-weight:600}.rp-now .rp-i{width:13px;height:13px}
.rp-av{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--rp-acc-bg);color:var(--rp-acc);font-weight:700;font-size:15px}
.rp-ag.on .rp-av{background:var(--rp-acc);color:var(--card)}.rp-av.lg{width:44px;height:44px;font-size:18px}
.rp-cnt{min-width:22px;height:22px;padding:0 6px;box-sizing:border-box;border-radius:11px;background:var(--rp-crit);color:#fff;font-size:12px;font-weight:700;display:grid;place-items:center}
.rp-okd{color:var(--rp-good);display:grid;place-items:center}
.rp-main{display:flex;flex-direction:column;gap:16px;min-width:0;scroll-margin-top:80px}
.rp-ah{display:flex;align-items:center;gap:12px}.rp-ah h3{margin:0;font-size:20px;font-weight:800;letter-spacing:-.01em}.rp-ah small{color:var(--rp-sub);font-size:13px}
.rp-card{background:var(--rp-card);border:1px solid var(--rp-line);border-radius:14px;padding:16px;scroll-margin-top:80px}
.rp-card h3{margin:0;font-size:16px;font-weight:700;display:flex;align-items:center;gap:8px}.rp-card h3 .rp-i{color:var(--rp-sub)}
.rp-ch{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin-bottom:8px}
.rp-num{font-size:12px;font-weight:700;padding:1px 8px;border-radius:999px;background:var(--rp-crit-bg);color:var(--rp-crit)}
.rp-calm{display:flex;align-items:center;gap:8px;padding:12px 16px;border-radius:14px;background:var(--rp-good-bg);color:var(--rp-good);font-weight:600;font-size:14px}
.rp-attn h3 .rp-i{color:var(--rp-crit)}
.rp-attn ul{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:2px}
.rp-al{all:unset;box-sizing:border-box;cursor:pointer;width:100%;display:grid;grid-template-columns:minmax(90px,auto) 1fr 16px;gap:12px;align-items:center;padding:10px 12px;border-radius:10px;font-size:14px;line-height:1.4}
.rp-al:hover{background:var(--rp-soft)}.rp-al:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}
.rp-al.crit b{color:var(--rp-crit)}.rp-al.warn b{color:var(--rp-warn)}.rp-go{color:var(--rp-sub)}
.rp-b{display:inline-flex;align-items:center;gap:4px;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700;white-space:nowrap;background:var(--rp-soft);color:var(--rp-sub)}
.rp-b .rp-i{width:13px;height:13px}
.rp-b.good{color:var(--rp-good);background:var(--rp-good-bg)}.rp-b.warn{color:var(--rp-warn);background:var(--rp-warn-bg)}.rp-b.crit{color:var(--rp-crit);background:var(--rp-crit-bg)}
.rp-b.wait{color:var(--rp-acc);background:var(--rp-acc-bg)}
.rp-feed{list-style:none;margin:0;padding:0}
.rp-v{border-top:1px solid var(--rp-line);scroll-margin-top:80px}.rp-v:first-child{border-top:0}
.rp-v details>summary{list-style:none}.rp-v details>summary::-webkit-details-marker{display:none}
.rp-vh{display:grid;grid-template-columns:96px minmax(0,1fr) 20px;gap:12px;align-items:start;padding:12px 8px;border-radius:10px;cursor:pointer}
.rp-vh.static{cursor:default;grid-template-columns:96px minmax(0,1fr)}
.rp-vh:hover{background:var(--rp-soft)}.rp-vh.static:hover{background:none}.rp-vh:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}
.rp-vt{display:flex;flex-direction:column}.rp-vt b{font-size:14px}.rp-vt small{font-size:12px;color:var(--rp-sub)}
.rp-vm{display:flex;flex-direction:column;gap:4px;min-width:0}
.rp-vn{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}.rp-vn b{font-size:15px}.rp-vn em{font-style:normal;font-size:13px;font-weight:600;color:var(--rp-sub)}
.rp-vs{font-size:14px;line-height:1.45;color:var(--text);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.rp-chev{color:var(--rp-sub);margin-top:2px}
details[open]>summary .rp-chev{transform:rotate(180deg)}
details[open]>.rp-vh .rp-vs{-webkit-line-clamp:unset}
.rp-vd{padding:4px 8px 16px 119px;display:flex;flex-direction:column;gap:12px}
.rp-dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px 24px;margin:0}
.rp-dl dt{font-size:12px;color:var(--rp-sub);margin-bottom:2px;font-weight:600}.rp-dl dd{margin:0;font-size:14px;line-height:1.5}.rp-dl small{color:var(--rp-sub)}
.rp-flags{display:flex;gap:10px;padding:10px 14px;border-radius:12px;background:var(--rp-crit-bg);color:var(--rp-crit);font-size:14px}.rp-flags .rp-i{margin-top:2px}
.rp-flags ul{margin:0;padding-left:16px}.rp-flags li{color:var(--text)}
.rp-words{border-radius:12px;background:var(--rp-soft);padding:10px 14px}
.rp-voices{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 2px}
.rp-play{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:6px 12px;border-radius:999px;border:1px solid var(--rp-line,rgba(0,0,0,.12));background:var(--rp-card,#fff);color:var(--text);font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.rp-play small{font-weight:500;color:var(--rp-sub)}.rp-play:hover{border-color:var(--rp-acc)}.rp-play:focus-visible{outline:2px solid var(--rp-acc);outline-offset:2px}
.rp-play.busy{opacity:.6;cursor:progress}.rp-play.err{border-color:var(--rp-crit)}
.rp-audio{height:36px;max-width:100%;vertical-align:middle}
.rp-wh{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--rp-sub)}
.rp-words pre{white-space:pre-wrap;font:inherit;font-size:14px;line-height:1.55;margin:6px 0 0;max-width:80ch}
.rp-moh{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}.rp-moh>b{font-size:16px}.rp-moh>.rp-i{color:var(--rp-sub)}
.rp-mo{display:flex;flex-direction:column;gap:12px}
.rp-sum{margin:0;font-size:15px;line-height:1.55;max-width:80ch}
.rp-more>summary{list-style:none;display:inline-flex;align-items:center;gap:6px;cursor:pointer;color:var(--rp-acc);font-weight:600;font-size:14px;min-height:36px}
.rp-more>summary::-webkit-details-marker{display:none}.rp-more>summary:focus-visible{outline:2px solid var(--rp-acc);border-radius:6px}
.rp-more>summary .rp-chev{color:var(--rp-acc);margin:0}
.rp-more[open]{display:flex;flex-direction:column;gap:14px}
.rp-facts{display:flex;gap:8px;align-items:center;margin:0;font-size:13px;color:var(--rp-sub)}
.rp-mlist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.rp-mlist>li{border:1px solid var(--rp-line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.rp-mc{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px}.rp-mc small{font-size:12px;color:var(--rp-sub)}
.rp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px 24px}
.rp-blk h5{display:flex;align-items:center;gap:6px;margin:0 0 6px;font-size:13px;font-weight:700}.rp-blk h5 .rp-i{color:var(--rp-sub)}
.rp-blk ul{margin:0;padding-left:20px;font-size:14px;line-height:1.5}.rp-blk small{color:var(--rp-sub)}
.rp-hits{list-style:none;margin:0;padding:0}.rp-hits li+li{border-top:1px solid var(--rp-line)}
.rp-hit{all:unset;box-sizing:border-box;cursor:pointer;width:100%;display:grid;grid-template-columns:130px minmax(120px,auto) 1fr;gap:4px 12px;padding:10px 8px;font-size:14px;border-radius:10px}
.rp-hit:hover{background:var(--rp-soft)}.rp-hit:focus-visible{outline:2px solid var(--rp-acc);outline-offset:-2px}.rp-hd{color:var(--rp-sub)}.rp-hit small{grid-column:2/-1;color:var(--rp-sub);font-size:13px}
@media (max-width:980px){.rp-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.rp-split{grid-template-columns:240px minmax(0,1fr)}}
@media (max-width:760px){
  .rp-split{grid-template-columns:minmax(0,1fr)}
  .rp-side{position:static}
  .rp-side ul{flex-direction:row;overflow-x:auto;padding:4px;gap:4px;scrollbar-width:none;-webkit-overflow-scrolling:touch}.rp-side ul::-webkit-scrollbar{display:none}
  .rp-side li{flex:none}.rp-ag{grid-template-columns:28px auto auto;min-height:44px;padding:6px 10px;width:auto}.rp-ag.all{margin:0}
  .rp-av{width:28px;height:28px;font-size:13px}.rp-agt small{display:none}
  .rp-tiles{gap:8px}.rp-tile{padding:12px}.rp-tv b{font-size:24px}
  .rp-card{padding:12px}
  .rp-vh{grid-template-columns:62px minmax(0,1fr) 18px;gap:10px;padding:12px 4px}.rp-vh.static{grid-template-columns:62px minmax(0,1fr)}
  .rp-vd{padding:0 4px 14px 4px}
  .rp-al{grid-template-columns:1fr 16px;gap:2px 8px}.rp-al span{grid-column:1}.rp-al .rp-go{grid-row:1/3;grid-column:2}
  .rp-hit{grid-template-columns:1fr}.rp-hit small{grid-column:1}
}
@media (prefers-reduced-motion:no-preference){.rp-ag,.rp-al,.rp-hit,.rp-vh,.rp-day button{transition:background-color .15s ease-out}.rp-chev{transition:transform .15s ease-out}}`;
    document.head.appendChild(s);
  },
};

// 02.12 (2): the page is merged into «Пульс» — a client stop there opens the visit report, the agent's day has the morning report.
// Old links (the bot's «открыть в CRM», bookmarks) go to «Пульс».
EXT_PAGES.reports = () => { location.hash = '#/field'; };
EXT_PAGES.reportsOld = async el => {
  RPT.css();
  const S = RPT.st, t = RPT.today(), min = RPT.add(t, -RPT.KEEP);
  if (!S.day || S.day < min || S.day > t) S.day = t;
  S.agent = S.agent || RPT.ls('agent') || '';
  el.innerHTML = `<div class="page-head"><div><h2>Отчёты агентов</h2><div class="sub" id="rpSub">Загружаю…</div></div>
    <div class="actions"><button class="btn gray" type="button" id="rpCsv">${RPT.i('down')} Визиты дня в Excel</button></div></div>
    <div class="rp">
      <div class="rp-bar"><div class="rp-day" role="group" aria-label="День"><button type="button" id="rpPrev" aria-label="Предыдущий день">${RPT.i('left')}</button>
        <input type="date" id="rpDay" aria-label="День" min="${min}" max="${t}" value="${S.day}">
        <button type="button" id="rpNext" aria-label="Следующий день">${RPT.i('right')}</button></div>
        <button type="button" class="rp-today" id="rpToday">Сегодня</button>
        <label class="rp-q">${RPT.i('search')}<input type="search" id="rpQ" placeholder="Поиск за месяц: клиент, марка масла, слово" aria-label="Поиск по отчётам за месяц" value="${esc(S.q)}"></label></div>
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
    const agents = RPT.agents(D), att = RPT.attention(D);
    if (S.agent && !agents.some(a => a.id === S.agent)) S.agent = '';
    $('#rpSub', el).textContent = `${RPT.dl(S.day, true)} · агентов: ${agents.length}${S.day === t ? ' · обновляется каждую минуту' : ''}`;
    $('#rpPrev', el).disabled = S.day <= min; $('#rpNext', el).disabled = S.day >= t; $('#rpToday', el).hidden = S.day === t;
    const keep = soft ? window.scrollY : null;
    const a = S.agent && agents.find(x => x.id === S.agent);
    body.innerHTML = !agents.length ? UI.empty('Отчётов за этот день нет', S.day === t ? 'Утренние вопросы приходят агентам в 8:30. Про визит бот спрашивает, когда агент пробыл у клиента 5 минут или вышел от него.' : 'Выберите другой день.')
      : `${RPT.tiles(D, att)}<div class="rp-split">${RPT.side(agents, D, att)}${a ? RPT.agentView(a, D, att) : RPT.overview(agents, D, att)}</div>`;
    if (keep != null) window.scrollTo(0, keep);
    // phone: the agents are a row of chips — keep the chosen one in sight
    const on = body.querySelector('.rp-side .rp-ag.on'), row = on?.closest('ul');
    if (on && row && row.scrollWidth > row.clientWidth) row.scrollLeft = Math.max(0, on.parentElement.offsetLeft - 8);
  };
  const go = id => {
    const n = id && document.getElementById(id); if (!n) return;
    const det = n.matches('details') ? n : n.querySelector(':scope > details'); if (det && !det.open) det.open = true;
    n.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  const setDay = d => { S.day = d < min ? min : d > t ? t : d; $('#rpDay', el).value = S.day; S.q = ''; $('#rpQ', el).value = ''; return draw(); };
  const pick = (uid, to) => { S.agent = uid || ''; RPT.ls('agent', S.agent); return draw().then(() => go(to || (S.agent ? 'rpa-' + S.agent : ''))); };
  $('#rpPrev', el).onclick = () => setDay(RPT.add(S.day, -1));
  $('#rpNext', el).onclick = () => setDay(RPT.add(S.day, 1));
  $('#rpToday', el).onclick = () => setDay(t);
  $('#rpDay', el).onchange = e => e.target.value && setDay(e.target.value);
  let qt = null;
  $('#rpQ', el).oninput = e => { S.q = e.target.value; clearTimeout(qt); qt = setTimeout(draw, 400); };
  $('#rpCsv', el).onclick = () => (D && D.visits.length ? RPT.csv(D) : toast('В этот день отчётов после визитов нет'));
  el.addEventListener('click', e => {
    const c = e.target.closest('[data-rpa]');
    if (c) { pick(c.dataset.rpa); return; }
    const j = e.target.closest('[data-rpjump]');
    if (j) { const [uid, to] = j.dataset.rpjump.split('|'); pick(uid, to); return; }
    const g = e.target.closest('[data-rpgo]');
    if (g) { const [day, uid] = g.dataset.rpgo.split('|'); S.agent = uid || ''; RPT.ls('agent', S.agent); setDay(day).then(() => go(S.agent && 'rpa-' + S.agent)); }
  });
  el.addEventListener('toggle', e => { const w = e.target.closest?.('[data-rpw]'); if (w) S.open[w.dataset.rpw] = w.open; }, true);
  await draw();
  // today: new answers come in all day — redraw quietly every minute (not while searching or typing)
  clearInterval(RPT.timer);
  RPT.timer = setInterval(() => { if (!el.isConnected) { clearInterval(RPT.timer); return; } if (S.day === RPT.today() && !S.q && !document.hidden && !el.contains(document.activeElement) && !RPT.playing(el)) draw(true); }, 60000);
};
// 04.12: a voice being listened to is never cut by a quiet redraw (here and in «Пульс»)
RPT.playing = el => LIVE.listening(el || document); // paused halfway or still downloading counts too
if (!window.__rpVoice) { window.__rpVoice = 1; document.addEventListener('click', e => { const b = e.target.closest?.('[data-rpv]'); if (b) { e.preventDefault(); e.stopPropagation(); RPT.playVoice(b); } }, true); }
window.RPT = RPT;

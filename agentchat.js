// «Переписка агентов» (#/agentchat, Клиенты → Переписка агентов; 23.12.2026, владелец): он в Ташкенте, агенты в долине — и видит,
// что агенту пишет его JUMAVOY и что агент отвечает, так же, как это видно у агента в Telegram.
// Пишет team-bot (jumavoy, chatlog.ts). Кошелёк и личные задачи агента туда не попадают. SQL: 20261223000001_team_chat_log.sql.
window.EXT_PAGES = window.EXT_PAGES || {};

const ACH = {
  SQL: 'supabase/migrations/20261223000001_team_chat_log.sql',
  st: { agent: '', day: '' },
  agents: [], rows: [], noSql: false, err: '', timer: 0, seq: 0,
  sb: () => window.AUTH?.sb || null,
  today: () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date()),
  shift: (day, k) => new Date(Date.parse(day + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10),
  hm: t => new Date(t).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }),
  async pull(day, n) {
    const sb = ACH.sb(); if (!sb) { ACH.err = 'Войдите в CRM своим логином'; return; }
    ACH.err = ''; ACH.noSql = false;
    try {
      const rows = [];
      // the server gives at most 1000 rows at once
      for (let i = 0; i < 20000; i += 1000) {
        const { data, error } = await sb.from('team_chat_log').select('id,user_id,dir,text,buttons,ok,error,voices,created_at,edited_at')
          .gte('created_at', day + 'T00:00:00+05:00').lt('created_at', ACH.shift(day, 1) + 'T00:00:00+05:00').order('created_at').order('id').range(i, i + 999);
        if (error) throw error;
        rows.push(...(data || [])); if ((data || []).length < 1000) break;
      }
      const { data: people, error } = await sb.from('profiles').select('id,full_name,linko_name').eq('role', 'agent').eq('is_active', true);
      if (error) throw error;
      if (n !== ACH.seq) return; // another day was asked for meanwhile
      ACH.rows = rows;
      ACH.agents = (people || []).map(p => ({ id: p.id, name: p.linko_name || p.full_name || 'Без имени' })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    } catch (e) {
      const m = String(e?.message || e) + String(e?.code || '');
      if (/team_chat_log/.test(m) && /PGRST205|42P01|schema cache|does not exist/.test(m)) ACH.noSql = true; else ACH.err = 'Не удалось загрузить: ' + (e?.message || e);
    }
  },
  bubble(r) {
    const mine = r.dir === 'in', voice = r.voices?.length ? `<button type="button" class="rp-play" data-rpv="log:${r.id}:0">▶ Послушать</button>` : '';
    const btns = r.buttons?.length ? `<div class="ach-kb">${r.buttons.map(b => `<span>${esc(b)}</span>`).join('')}</div>` : '';
    const fail = r.ok ? '' : `<div class="ach-fail">Не доставлено: ${esc(/blocked/i.test(r.error || '') ? 'агент заблокировал бота' : r.error || 'Telegram не принял')}</div>`;
    return `<div class="ach-m ${mine ? 'in' : 'out'}${r.ok ? '' : ' bad'}"><div class="ach-who">${mine ? 'Агент' : 'JUMAVOY'} · ${ACH.hm(r.created_at)}${r.edited_at && Date.parse(r.edited_at) - Date.parse(r.created_at) > 12e4 ? ` · изменено ${ACH.hm(r.edited_at)}` : ''}</div><div class="ach-t">${esc(r.text)}</div>${voice}${btns}${fail}</div>`;
  },
  // the line under an agent's name: how much was written to him, how much he answered, what did not arrive
  sum(id) {
    const l = ACH.rows.filter(r => r.user_id === id), inn = l.filter(r => r.dir === 'in').length, bad = l.filter(r => !r.ok).length;
    return { text: l.length ? `${l.length - inn} от бота · ${inn} от агента` : 'сообщений нет', silent: l.length > 0 && !inn, bad };
  },
};

window.EXT_PAGES.agentchat = async el => {
  const S = ACH.st; if (!S.day) S.day = ACH.today();
  clearInterval(ACH.timer);
  el.innerHTML = `<div class="page-head"><div><h2>Переписка агентов</h2><div class="sub">Что помощник пишет агенту и что агент отвечает. Кошелёк, задачи и напоминания агента здесь не показываются.</div></div></div>
    <div class="ach-day"><button type="button" class="btn gray" data-go="-1" aria-label="Предыдущий день">‹</button><input type="date" id="achDay" aria-label="День" max="${ACH.today()}" value="${S.day}"><button type="button" class="btn gray" data-go="1" aria-label="Следующий день">›</button></div>
    <div id="achAg" class="ach-ag"></div><div id="achList" class="ach-list" aria-live="polite"><p class="mut">Загружаю…</p></div>`;
  const list = $('#achList', el);
  const draw = () => {
    if (ACH.noSql) { $('#achAg', el).innerHTML = ''; list.innerHTML = `<div class="panel">Раздел ещё не включён: в базе нужно один раз выполнить <code>${ACH.SQL}</code>.</div>`; return; }
    if (ACH.err) { list.innerHTML = `<p class="neg" role="alert">${esc(ACH.err)}</p>`; return; }
    if (!ACH.agents.some(a => a.id === S.agent)) S.agent = (ACH.agents.find(a => ACH.rows.some(r => r.user_id === a.id)) || ACH.agents[0])?.id || '';
    $('#achAg', el).innerHTML = ACH.agents.map(a => { const s = ACH.sum(a.id); return `<button type="button" class="ach-a" data-ag="${a.id}" aria-pressed="${a.id === S.agent}"><b>${esc(a.name)}</b><small>${s.text}</small>${s.bad ? `<small class="ach-fail">не доставлено: ${s.bad}</small>` : s.silent ? '<small class="ach-warn">не отвечал</small>' : ''}</button>`; }).join('');
    const rows = ACH.rows.filter(r => r.user_id === S.agent);
    list.innerHTML = rows.length ? rows.map(ACH.bubble).join('') : '<p class="mut">За этот день сообщений нет. Переписка сохраняется с того дня, как включили этот раздел.</p>';
  };
  const load = async quiet => {
    const n = ++ACH.seq; if (!quiet) list.innerHTML = '<p class="mut">Загружаю…</p>';
    await ACH.pull(S.day, n); if (n === ACH.seq && el.isConnected) draw();
  };
  const setDay = d => { if (!d || d > ACH.today()) d = ACH.today(); S.day = d; $('#achDay', el).value = d; load(); };
  $('#achDay', el).onchange = e => setDay(e.target.value);
  el.querySelectorAll('[data-go]').forEach(b => { b.onclick = () => setDay(ACH.shift(S.day, +b.dataset.go)); });
  $('#achAg', el).onclick = e => { const b = e.target.closest('[data-ag]'); if (b) { S.agent = b.dataset.ag; draw(); } };
  await load();
  // today's talk goes on: read again every minute, but not under a playing voice
  ACH.timer = setInterval(() => {
    if (!el.isConnected || !list.isConnected) { clearInterval(ACH.timer); return; }
    if (S.day === ACH.today() && !document.hidden && !list.querySelector('audio')) load(true);
  }, 60000);
};

document.head.insertAdjacentHTML('beforeend', `<style>
.ach-day{display:flex;gap:8px;align-items:center;margin:0 0 12px}.ach-day input{min-height:40px}.ach-day .btn{min-width:44px;min-height:40px}
.ach-ag{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 10px}
.ach-a{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;padding:10px 14px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--text);font:inherit;cursor:pointer}
.ach-a small{color:var(--text-2);font-size:12px}.ach-a[aria-pressed="true"]{border-color:var(--brand);background:var(--brand-50)}.ach-a:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.ach-a small.ach-warn{color:var(--st-warn-text)}.ach-a small.ach-fail{color:var(--st-crit-text)}
.ach-list{display:flex;flex-direction:column;gap:10px;max-width:720px;padding-bottom:24px}
.ach-m{align-self:flex-start;max-width:88%;padding:10px 14px;border-radius:14px 14px 14px 4px;background:var(--card);border:1px solid var(--line)}
.ach-m.in{align-self:flex-end;background:var(--brand-50);border-color:var(--brand-100);border-radius:14px 14px 4px 14px}.ach-m.bad{border-color:var(--st-crit-text)}
.ach-who{font-size:12px;color:var(--text-2);margin-bottom:4px}.ach-t{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.45;font-size:14px}
.ach-kb{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.ach-kb span{font-size:12px;padding:4px 10px;border-radius:8px;background:var(--card-2);border:1px solid var(--line-2);color:var(--text-2)}
.ach-fail{color:var(--st-crit-text);font-size:12px;margin-top:6px}
.ach-m .rp-play{margin-top:8px;min-height:40px;padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:var(--card-2);color:var(--text);font:inherit;font-size:13px;cursor:pointer}.ach-m audio{margin-top:8px;max-width:100%;height:40px}
</style>`);

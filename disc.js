// Дисциплина (Агенты → Дисциплина): the period result of every agent — days started late, left early, route completion, refusals
// without a reason, visits outside the plan, and the attendance sheet (табель) of the month. From ext.disc.gpsFrom (19.12.2026) the
// start of the day is when the agent really LEAVES HOME by GPS (DS.leave: agents used to mark a visit in LINKO at 8:40 and drive off at
// 9:00); before that date, and when there is no GPS of the day, it is the agent's first report in LINKO (the first done task of the day).
// Every minute after the start time is fined (ext.disc.fine сум). LINKO gives the first / last visit only for today («работа агентов сегодня»), so the CRM keeps
// a daily log itself: every time LINKO data comes in, today's first and last visit of each agent are saved (the earliest first,
// the latest last). A day when the CRM was not opened at all has no record (archive.js fills it from the auto-loader's archive).
// Stored in the synced state: ext.disc = { start: '09:00', end: '18:00', route: 90, fine: 1000, autoAbs: '12:00', notify: true,
//   gpsFrom: 'YYYY-MM-DD', told: { day: { [agent]: 1 } },
//   days: { 'YYYY-MM-DD': { [agent]: { first, last, plan, done, rej, gps: 'HH:MM' left home | '-' the car did not leave } } }, abs: { 'YYYY-MM-DD': { [agent]: status } },
//   notes: { 'YYYY-MM-DD': { [agent]: reason } }, free: { [agent]: true }, skip: { [agent]: true },
//   mlog: { 'YYYY-MM-DD': { [agent]: { st, note, at: ms } } } when each mark was made — cloud.js joins the marks of several devices by it,
//   req: { [uid]: { agent, type, from, to, time, note, at, adv, st: 'new' | 'ok' | 'no' | 'seen', done } }, askBy: '21:00', publishedAt }.
//   A request with a time («приду позже», 28.12.2026) is always type 'late', one day; was — the type before the manager gave it a time.
//   On such a day the agent must be AT WORK by that time: the day starts at his first client (x.work, DS.work), not when he left home —
//   he may drive off early on the very private business he asked for.
// Requests (23.12.2026, the owner's rule): an agent asks for leave the day BEFORE, until askBy — that is a request (adv). Sent later or
// on the day itself it is only a notice: the fine / невыход stays unless the manager takes it off. No answer is not a permission.
// type «late» (опоздаю, выеду в time) is not a status of the day: an approved one moves the start of that day (DS.startFor), and only
// the minutes after the agreed time are fined. st «seen» — a notice taken into account, the fine stays.
// A status of the day is set by the manager or comes from an agent's request (approved by the manager): «absent» (невыход) and
// «halfbad» (полдня без причины, half of a невыход) are violations; sick / leave / trip / family / vac / off / other excuse the whole
// day; «half» (полдня — отпросился) is half a working day without a fine; «free» — the agent works without the start time.
// free[agent] — a permanent free schedule; skip[agent] — shown, but never fined nor counted (the owner himself, for example).
// Sunday is a day off for everybody (from ext.disc.sunFrom): no lateness, no early leaving, no невыход. An agent who did work that Sunday
// keeps it as a day at work (pay.js pays the fix by these days); a mark set by hand is stronger, «Выходной» by hand — not a day at work.
// Auto-невыход: a day with planned visits and no report by ext.disc.autoAbs (no status, not Sunday) counts as невыход until a report comes.
// The auto-loader (autolinko.gs discNotify_) reads the same rules from disc-rules.json and writes to the agents in Telegram.
window.EXT_PAGES = window.EXT_PAGES || {};
window.INBOX_HANDLERS = window.INBOX_HANDLERS || {};

const DS = {
  agent: '', month: '', tab: 'today', mode: 'code',
  // k: bad — a violation, ok — the day is excused (not worked), half / halfbad — half a working day, free — works without the start time
  ST: {
    absent: { t: 'Невыход', s: 'Н', k: 'bad' }, halfbad: { t: 'Полдня без причины', s: '½Н', k: 'halfbad' }, half: { t: 'Полдня — отпросился', s: '½', k: 'half' },
    sick: { t: 'Больничный', s: 'Б', k: 'ok' }, leave: { t: 'Отпросился на день', s: 'О', k: 'ok' }, trip: { t: 'Командировка', s: 'К', k: 'ok' },
    family: { t: 'Семейные обстоятельства', s: 'С', k: 'ok' }, vac: { t: 'Отпуск', s: 'ОТ', k: 'ok' }, off: { t: 'Выходной', s: 'В', k: 'ok' },
    other: { t: 'Другая причина', s: 'Д', k: 'ok' }, free: { t: 'Свободный график', s: 'СГ', k: 'free' },
  },
  // what an agent may ask for from the cabinet (autolinko.gs doPost «absreq» accepts the same keys)
  REQ: ['leave', 'half', 'late', 'sick', 'family', 'trip', 'other'],
  reqType: k => ({ late: 'Опоздание', leave: 'Отсутствие на день', half: 'Полдня' }[k] || DS.ST[k]?.t || k),
  reqName: q => (q.type === 'late' ? `Придёт позже, выйдет на работу к ${q.time}` : DS.reqType(q.type)),
  // asked in time: the day before (Tashkent), not later than askBy
  inTime(at, from, by = DS.cfg().askBy) {
    const t = new Date(Date.parse(at) + 5 * 3600e3).toISOString(), eve = new Date(Date.parse(from + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
    return t.slice(0, 10) < eve || (t.slice(0, 10) === eve && t.slice(11, 16) <= (by || '23:59'));
  },
  adv: q => q.adv ?? DS.inTime(q.at, q.from),
  reqsOf: (day, agent) => Object.values(DS.cfg().req).filter(q => q.agent === agent && q.from <= day && q.to >= day),
  // the start of the day agreed with the manager (an approved «опоздаю») — minutes, or null
  agreed(day, agent) { const l = DS.reqsOf(day, agent).filter(q => q.type === 'late' && q.st === 'ok').map(q => DS.mins(q.time) ?? 0); return l.length ? Math.max(...l) : null; },
  startFor(day, agent, start = DS.mins(DS.cfg().start || '09:00')) { return Math.max(start, DS.agreed(day, agent) ?? 0); },
  cfg() {
    const x = CRMLocal.ext(); const c = (x.disc ||= { start: '09:00', route: 90, days: {} });
    if (c.fine == null) c.fine = 1000; if (c.end == null) c.end = '18:00'; if (c.autoAbs == null) c.autoAbs = '12:00'; if (c.notify == null) c.notify = true; if (c.gpsFrom == null) c.gpsFrom = '2026-12-19'; if (c.sunFrom == null) c.sunFrom = '2026-12-16'; if (c.askBy == null) c.askBy = '21:00';
    c.abs ||= {}; c.free ||= {}; c.skip ||= {}; c.notes ||= {}; c.req ||= {}; c.mlog ||= {}; return c;
  },
  lateOf(first, start) { const m = DS.mins(first); return m === null ? 0 : Math.max(0, m - start); }, // whole minutes after the start
  sunday: day => !!DS.cfg().sunFrom && day >= DS.cfg().sunFrom && new Date(day + 'T12:00:00').getDay() === 0,
  // the status of an agent's day: a mark of the manager, else Sunday — a day off, else the permanent free schedule, else '' (an ordinary working day)
  status(day, agent) { const c = DS.cfg(); return c.abs[day]?.[agent] || (DS.sunday(day) ? 'off' : c.free[agent] ? 'free' : ''); },
  away: st => !!st && (DS.ST[st]?.k === 'bad' || DS.ST[st]?.k === 'ok'), // the agent did not work that day (absent or excused)
  half: st => st === 'half' || st === 'halfbad',
  lateFor(day, agent, first, start) { return DS.cfg().skip[agent] || DS.status(day, agent) ? 0 : DS.lateOf(first, DS.startFor(day, agent, start)); }, // any status — no fine
  // ---------- the start of the day by GPS ----------
  byGps: day => !!DS.cfg().gpsFrom && day >= DS.cfg().gpsFrom,
  // what the day is counted from: t — the time ('' — nothing yet), src — gps | linko, warn — the GPS rule is on, but LINKO had to be used
  begin(day, agent, x = DS.cfg().days[day]?.[agent]) {
    if (!x) return { t: '', src: 'linko', warn: false };
    if (!DS.byGps(day)) return { t: x.first || '', src: 'linko', warn: false };
    if (x.gps && x.gps !== '-') {
      if (DS.agreed(day, agent) === null) return { t: x.gps, src: 'gps', warn: false };
      // agreed to come later: the first client by GPS or the first report, whichever is earlier; a report made before leaving home does not count
      const t = [x.work, x.first].filter(v => v && v >= x.gps).sort()[0];
      return t ? { t, src: 'work', warn: false } : { t: day === UI.localDate(Date.now()) ? '' : x.gps, src: 'work', warn: false };
    }
    if (x.gps === '-' && day === UI.localDate(Date.now())) return { t: '', src: 'gps', warn: false }; // the car is still at home: a LINKO mark does not count
    return { t: x.first || '', src: 'linko', warn: !!x.first };
  },
  late(day, agent, x, start = DS.mins(DS.cfg().start || '09:00')) { const t = DS.begin(day, agent, x).t; return t ? DS.lateFor(day, agent, t, start) : 0; },
  hmT: ms => new Date(ms + 5 * 3600e3).toISOString().slice(11, 16), // Tashkent time, whatever the device's clock zone is
  dist(a, b) { const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(x)); },
  HOME_M: 300, BACK_MS: 45 * 60000,
  // the place of the night: the stop that lasted longest between 00:00 and 07:00
  homeStop(row, stops) {
    const at = h => Date.parse(`${row.day}T${h}:00+05:00`), night = s => Math.min(s.B, at('07:00')) - Math.max(s.A, at('00:00'));
    return stops.filter(s => night(s) > 0).sort((p, q) => night(q) - night(p))[0];
  },
  stopsOf: row => (row.stops || []).map(s => ({ ...s, A: Date.parse(s.a), B: Date.parse(s.b) })).filter(s => s.B >= s.A).sort((p, q) => p.A - q.A),
  // the arrival at the first client after leaving home: a stop of the route, with a LINKO result, or at a known place (LINKO client m…, GPS geofence p…). → ms | null
  work(row) {
    const out = DS.leave(row); if (!out) return null;
    const stops = DS.stopsOf(row), home = DS.homeStop(row, stops);
    return stops.find(s => s.A >= out && (s.planned || s.out?.length || s.key) && !(home && DS.dist(s, home) <= DS.HOME_M))?.A ?? null;
  },
  // when the agent really left home: the end of his last morning stop at home (the place of the night). Warming up or moving the car near
  // the house (within 300 m) is not leaving; a short trip (up to 45 min, no client) with a return home before noon is not leaving either.
  // row — a field_days row (stops of the GPS track). → ms | null (the car has not left)
  leave(row) {
    const at = h => Date.parse(`${row.day}T${h}:00+05:00`), ms = v => (v ? Date.parse(v) : NaN), last = ms(row.last_at);
    const stops = DS.stopsOf(row), home = DS.homeStop(row, stops);
    if (!home) { const f = ms(row.first_at); return f >= at('05:00') ? f : null; } // the tracker was silent at night
    let out = home.B, client = false;
    for (const s of stops) {
      if (s.A < home.B) continue;
      if (DS.dist(s, home) > DS.HOME_M) { if (s.planned || s.out?.length) client = true; continue; }
      if (client || s.A - out > DS.BACK_MS || s.A >= at('12:00')) break;
      out = s.B;
    }
    return last > out + 30000 ? out : null; // no drive after the stop — still standing at home
  },
  // the GPS days → the log: only for days LINKO knows the agent on (a drive on a day off is not a working day)
  applyGps(rows) {
    const c = DS.cfg(); let changed = false;
    for (const r of rows) {
      const agent = r.agent_name && LX.agentName(r.agent_name), x = agent && c.days[r.day]?.[agent]; if (!x) continue;
      const t = DS.leave(r), v = t ? DS.hmT(t) : '-';
      if (x.gps !== v) { x.gps = v; changed = true; }
      const w = DS.work(r), wv = w ? DS.hmT(w) : ''; if ((x.work || '') !== wv) { x.work = wv; changed = true; }
    }
    return changed;
  },
  // once per session — the whole log, then the last days; → true when the log changed
  async loadGps() {
    const sb = window.AUTH?.sb; if (!sb || !CRMLocal.engine) return false;
    const from = DS._gpsFull ? UI.localDate(Date.now() - 3 * 864e5) : UI.localDate(Date.now() - 70 * 864e5);
    const { data, error } = await sb.from('field_days').select('day,agent_name,first_at,last_at,stops').not('agent_name', 'is', null).gte('day', from).order('day', { ascending: false });
    if (error) { DS.gpsErr = error.message; return false; }
    DS._gpsFull = true; DS.gpsErr = '';
    const changed = DS.applyGps(data || []); if (changed) CRMLocal.autoTouch();
    await DS.tellLate(data || []);
    return changed;
  },
  // «опоздание» to the agent, once a day: 45 min after he left, when a return home can no longer move the time
  async tellLate(rows) {
    const c = DS.cfg(), t0 = UI.localDate(Date.now()); if (c.notify === false || !DS.byGps(t0) || new Date().getDay() === 0) return;
    c.told ||= {}; for (const d of Object.keys(c.told)) if (d !== t0) delete c.told[d];
    for (const r of rows.filter(v => v.day === t0)) {
      const a = LX.agentName(r.agent_name), x = c.days[t0]?.[a], t = DS.leave(r); if (!x || !t || Date.now() - t < DS.BACK_MS || c.told[t0]?.[a] || DS.away(DS.eff(t0, a, x).st)) continue;
      const b = DS.begin(t0, a, x), m = DS.late(t0, a, x); if (!m) continue;
      if (b.src === 'work' && Date.now() - Date.parse(`${t0}T${b.t}:00+05:00`) < DS.BACK_MS) continue; // a later GPS update may show an earlier client
      (c.told[t0] ||= {})[a] = 1; CRMLocal.autoTouch();
      const fine = m * (Number(c.fine) || 0), ag = DS.agreed(t0, a);
      await DS.tell(a, `⏰ ${a}, ${b.src === 'work' ? `вы начали работу в ${b.t}, а договорились на ${DS.t(ag)}` : `по GPS вы выехали в ${x.gps}, начало рабочего дня — ${c.start}`}.\nОпоздание ${m} мин${fine ? `, штраф ${UI.fmt0(fine)} сум` : ''}.\nЕсли была причина — напишите её в кабинете: «Отпроситься». Штраф снимает только руководитель.`);
    }
  },
  nowMin: () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); },
  // no report by the auto-невыход time on a day with planned visits (not Sunday, no status) — counts as невыход until a report comes
  autoAbsent(day, agent, x) {
    const c = DS.cfg(); if (!c.autoAbs || c.skip[agent] || c.free[agent] || !x || x.first || !(x.plan > 0) || DS.status(day, agent)) return false;
    const t0 = UI.localDate(Date.now()); if (day > t0 || new Date(day + 'T12:00:00').getDay() === 0) return false;
    const start = DS.mins(c.start || '09:00');
    return day < t0 || DS.nowMin() >= DS.mins(c.autoAbs) + DS.startFor(day, agent, start) - start; // agreed to come later — the check is later too
  },
  // the effective status of the day: { st, auto, sun: a day off only because it is Sunday }
  eff(day, agent, x = DS.cfg().days[day]?.[agent]) { const st = DS.status(day, agent); return st ? { st, auto: false, sun: DS.sunday(day) && !DS.cfg().abs[day]?.[agent] } : DS.autoAbsent(day, agent, x) ? { st: 'absent', auto: true } : { st: '', auto: false }; },
  // minutes the last report was before the end of the working day (0 — not early, no end time, any status but free, the day not over)
  earlyMin(day, agent, x) {
    const c = DS.cfg(), end = DS.mins(c.end); if (end === null || c.skip[agent] || !x?.last || (DS.status(day, agent) && DS.status(day, agent) !== 'free')) return 0;
    if (day === UI.localDate(Date.now()) && DS.nowMin() < end) return 0;
    return Math.max(0, end - DS.mins(x.last));
  },
  // how much of a working day the agent worked: full day 1, half 0.5, away 0
  worked(st, x, sun = false) { if (sun) return x?.first ? 1 : 0; if (DS.away(st)) return 0; if (DS.half(st)) return 0.5; return x?.first ? 1 : 0; },

  setStatus(agent, from, to, st, note = '') {
    const c = DS.cfg(); let n = 0;
    for (let t = Date.parse(from + 'T12:00:00'), end = Date.parse(to + 'T12:00:00'); t <= end && n < 93; t += 864e5, n++) {
      const d = UI.localDate(t);
      (c.mlog[d] ||= {})[agent] = { st, note: st ? note : '', at: Date.now() };
      if (st) { (c.abs[d] ||= {})[agent] = st; if (note) (c.notes[d] ||= {})[agent] = note; else if (c.notes[d]) delete c.notes[d][agent]; }
      else { if (c.abs[d]) { delete c.abs[d][agent]; if (!Object.keys(c.abs[d]).length) delete c.abs[d]; } if (c.notes[d]) { delete c.notes[d][agent]; if (!Object.keys(c.notes[d]).length) delete c.notes[d]; } }
    }
    CRMLocal.autoTouch(); DS.changed(); return n; // not «your edit»: marks are joined with the other devices, no «choose a version» question
  },
  // a message to the agent in Telegram (bot of «Telegram агентам»); quiet when the agent has no chat or messages are off
  async tell(agent, text) {
    const c = DS.cfg(), tg = CRMLocal.ext().tg || {}, ch = tg.chats?.[agent]?.id;
    if (c.notify === false || !tg.token || !ch || typeof TG === 'undefined') return false;
    try { await TG.send(ch, esc(text)); return true; } catch (e) { toast('Telegram: ' + e.message); return false; }
  },
  period: (from, to) => (from === to ? UI.dateRu(from) : `${UI.dateRu(from)} — ${UI.dateRu(to)}`),
  // marks grouped into runs of consecutive days with the same status and reason, for the list of absences
  runs(from) {
    const c = DS.cfg(), out = [];
    for (const d of Object.keys(c.abs).filter(k => !from || k >= from).sort()) for (const [a, st] of Object.entries(c.abs[d])) {
      const note = c.notes[d]?.[a] || '', last = out.findLast(r => r.agent === a);
      if (last && last.st === st && last.note === note && UI.localDate(Date.parse(last.to + 'T12:00:00') + 864e5) === d) last.to = d; else out.push({ agent: a, st, note, from: d, to: d });
    }
    return out.sort((x, y) => y.from.localeCompare(x.from) || x.agent.localeCompare(y.agent));
  },
  hm: v => { const m = String(v || '').match(/(\d{2}):(\d{2})/); return m ? m[1] + ':' + m[2] : ''; },
  mins: t => (t && /^\d{2}:\d{2}/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null),
  noReason: c => !String(c || '').trim() || /^без причины$/i.test(String(c).trim()),

  // today's working day from LINKO → the daily log (called whenever LINKO data is imported); an archived day comes with its rows and date
  capture(rowsIn, dayIn) {
    try {
      if (!CRMLocal.engine || typeof LX === 'undefined' || (!rowsIn && !LX.has())) return false;
      const rows = rowsIn || LX.d('workday'); if (!rows.length) return false;
      const c = DS.cfg(), fallback = dayIn || LX.st()?.to || UI.localDate(Date.now());
      let changed = false;
      for (const r of rows) {
        const agent = LX.agentName([r.first_name, r.second_name].filter(Boolean).join(' ')); if (!agent) continue;
        const fRaw = String(r['first_done_task_time.date'] || ''), lRaw = String(typeof r.last_done_task_time === 'object' && r.last_done_task_time ? r.last_done_task_time.date || '' : r.last_done_task_time || '');
        const day = /^\d{4}-\d{2}-\d{2}/.test(fRaw) ? fRaw.slice(0, 10) : fallback, first = DS.hm(fRaw), last = DS.hm(lRaw);
        const plan = LX.n(r.total_tasks_by_market), done = LX.n(r.total_tasks_done_by_market), rej = LX.n(r.total_rejects);
        if (!first && !plan && !done) continue;
        const d = ((c.days[day] ||= {})[agent] ||= { first: '', last: '', plan: 0, done: 0, rej: 0 });
        const next = { first: d.first && first ? (first < d.first ? first : d.first) : d.first || first, last: d.last && last ? (last > d.last ? last : d.last) : d.last || last, plan: Math.max(d.plan, plan), done: Math.max(d.done, done), rej: Math.max(d.rej, rej) };
        if (JSON.stringify(next) !== JSON.stringify(d)) { Object.assign(d, next); changed = true; }
      }
      // keep about two plan periods (the sheet shows this month and the previous one)
      const keep = UI.localDate(Date.now() - 70 * 864e5); for (const o of [c.days, c.abs, c.notes, c.mlog]) for (const k of Object.keys(o)) if (k < keep) { delete o[k]; changed = true; }
      for (const [id, q] of Object.entries(c.req)) if ((q.to || '') < keep) { delete c.req[id]; changed = true; }
      if (changed) CRMLocal.autoTouch();
      return changed;
    } catch (e) { console.warn('disc capture', e); return false; }
  },

  model() {
    const c = DS.cfg(), s = LX.st() || {}, from = s.from || '', to = s.to || UI.localDate(Date.now()), start = DS.mins(c.start || '09:00'), target = (Number(c.route) || 90) / 100;
    const days = [...new Set([...Object.keys(c.days), ...Object.keys(c.abs)])].filter(d => (!from || d >= from) && d <= to).sort();
    const per = LX.d('workper').map(r => ({ ...r, agent: LX.agentName([r.first_name, r.second_name].filter(Boolean).join(' ')) })).filter(r => r.agent);
    const rej = LX.d('rejects').map(r => ({ date: LX.day(r.created_date), comment: r.comment, agent: LX.agentName(LX.person(r, 'user')), client: r['market.name'] || '' })).filter(r => r.agent);
    const names = [...new Set([...per.map(r => r.agent), ...days.flatMap(d => [...Object.keys(c.days[d] || {}), ...Object.keys(c.abs[d] || {})])])].sort((a, b) => a.localeCompare(b));
    const rows = names.map(a => {
      const skip = !!c.skip[a];
      const all = days.map(d => { const x = c.days[d]?.[a]; const e = DS.eff(d, a, x); return { day: d, ...(x || {}), st: e.st, auto: e.auto, sun: e.sun }; }).filter(x => x.first || x.plan || DS.away(x.st) || DS.half(x.st));
      // a day off / sick / absent is not a working day: no lateness, no «day without visits»; half a day — works, but without the start time
      const log = all.filter(x => !DS.away(x.st)), away = {};
      for (const x of all) if (x.st && !x.sun && x.st !== 'free' && x.st !== 'absent' && x.st !== 'halfbad') away[x.st] = (away[x.st] || 0) + 1;
      const absent = skip ? 0 : all.reduce((n, x) => n + (x.st === 'absent' ? 1 : x.st === 'halfbad' ? 0.5 : 0), 0), auto = skip ? 0 : all.filter(x => x.auto).length;
      const started = log.map(x => ({ ...x, t: DS.begin(x.day, a, x).t })).filter(x => x.t), late = skip ? [] : started.filter(x => DS.late(x.day, a, x, start) > 0), idle = skip ? [] : log.filter(x => x.plan > 0 && !x.first && !x.st);
      const early = skip ? [] : log.filter(x => DS.earlyMin(x.day, a, x) > 0), earlyMin = early.reduce((n, x) => n + DS.earlyMin(x.day, a, x), 0);
      const p = per.find(r => r.agent === a) || {}, plan = LX.n(p.total_tasks_by_market), done = LX.n(p.total_tasks_done_by_market);
      const myRej = rej.filter(r => r.agent === a), noWhy = myRej.filter(r => DS.noReason(r.comment));
      const route = plan ? done / plan : null, avgFirst = started.length ? Math.round(started.reduce((s2, x) => s2 + DS.mins(x.t), 0) / started.length) : null;
      const lateMin = late.reduce((s2, x) => s2 + DS.late(x.day, a, x, start), 0), fine = lateMin * (Number(c.fine) || 0);
      const marks = skip ? 0 : (late.length ? 1 : 0) + (route !== null && route < target ? 1 : 0) + (noWhy.length && noWhy.length / myRej.length > 0.2 ? 1 : 0) + (idle.length ? 1 : 0) + (absent ? 1 : 0) + (early.length ? 1 : 0);
      const worked = all.reduce((n, x) => n + DS.worked(x.st, x, x.sun), 0);
      return { agent: a, skip, logged: log.length, late: late.length, lateMin, fine, avgFirst, idle: idle.length, absent, auto, away, early: early.length, earlyMin, worked, free: !!c.free[a], plan, done, route, rej: myRej.length, noWhy: noWhy.length, outside: LX.n(p.no_plan_count), marks, log };
    }).sort((x, y) => x.skip - y.skip || y.marks - x.marks || y.late - x.late || (x.route ?? 1) - (y.route ?? 1));
    return { from, to, days, rows, start, target, startTxt: c.start || '09:00', rate: Number(c.fine) || 0 };
  },
  t: m => (m === null ? '—' : String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')),

  // ---------- the attendance sheet of a month: a code per agent and day + totals ----------
  // Я — worked, О15 — late 15 min, Я↓ — left early, Н* — auto-невыход, the status letters for the rest; «·» — no record
  cell(day, agent) {
    const c = DS.cfg(), x = c.days[day]?.[agent], e = DS.eff(day, agent, x), t0 = UI.localDate(Date.now()), rq = DS.reqsOf(day, agent), note = c.notes[day]?.[agent] || '';
    const b = DS.begin(day, agent, x), late = DS.late(day, agent, x), early = x ? DS.earlyMin(day, agent, x) : 0;
    let code = '', tone = 'mut'; const tip = [];
    if (e.st && e.st !== 'free') { code = DS.ST[e.st].s + (e.auto ? '*' : ''); tone = e.st === 'absent' || e.st === 'halfbad' ? 'neg' : 'st'; tip.push((e.sun ? 'Воскресенье — выходной' : DS.ST[e.st].t) + (e.auto ? ` (авто: нет отчёта до ${c.autoAbs})` : '')); if (x?.first) tip.push('первый отчёт ' + x.first + (e.sun ? ', день засчитан в явку' : '')); }
    else if (b.t) { code = late ? 'О' + late : early ? 'Я↓' : 'Я'; tone = late ? 'neg' : early ? 'warn' : 'pos'; tip.push((b.src === 'gps' ? 'выехал по GPS в ' : b.src === 'work' ? 'начал работу в ' : 'первый отчёт ') + b.t + (late ? `, опоздание ${late} мин` : '') + (b.warn ? ' (GPS за день нет)' : '')); if (b.src === 'gps') tip.push(x.first ? 'первый отчёт ' + x.first : 'отчёта в LINKO нет'); if (x.last) tip.push('последний ' + x.last + (early ? `, раньше на ${early} мин` : '')); if (e.st === 'free') tip.push('свободный график'); }
    else if (x?.plan && day <= t0) { code = day < t0 ? 'нет' : '…'; tone = day < t0 ? 'neg' : 'mut'; tip.push('визиты в плане, отчёта нет'); }
    else code = day > t0 ? '' : '·';
    if (x?.plan) tip.push(`визитов ${x.done || 0}/${x.plan}`);
    if (note) tip.push('причина: ' + note);
    for (const q of rq) if (q.type === 'late' || q.st !== 'ok') tip.push(`${DS.adv(q) ? 'отпрашивался' : 'предупредил'}: ${DS.reqName(q).toLowerCase()} (${q.note}) — ${DS.reqSt(q).toLowerCase()}`);
    return { code, tone, tip: tip.join(' · '), note: note || rq.map(q => q.note).join('; '), t: b.t, warn: b.warn, late, early, st: e.st, auto: e.auto, sun: !!e.sun, worked: DS.worked(e.st, x, e.sun) };
  },
  // the work period: from the 16th of a month to the 15th of the next one; its key is the month of the 16th ('2026-11' = 16.11–15.12)
  P0: 16,
  periodOf(day) { const y = Number(day.slice(0, 4)), mo = Number(day.slice(5, 7)), d = Number(day.slice(8, 10)); if (d >= DS.P0) return day.slice(0, 7); const p = new Date(Date.UTC(y, mo - 2, 1)); return p.toISOString().slice(0, 7); },
  periodShift(key, n) { const p = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + n, 1)); return p.toISOString().slice(0, 7); },
  periodDays(key) {
    const y = Number(key.slice(0, 4)), mo = Number(key.slice(5, 7)), out = [];
    for (let t = Date.UTC(y, mo - 1, DS.P0), end = Date.UTC(y, mo, DS.P0 - 1); t <= end; t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
    return out;
  },
  periodName(key) { const d = DS.periodDays(key), o = { day: 'numeric', month: 'short', timeZone: 'UTC' }, a = new Date(d[0] + 'T00:00:00Z'), b = new Date(d[d.length - 1] + 'T00:00:00Z'); return `${a.toLocaleDateString('ru-RU', o)} – ${b.toLocaleDateString('ru-RU', { ...o, year: 'numeric' })}`; },
  sheet(month) {
    const c = DS.cfg(), days = DS.periodDays(month);
    const names = [...new Set(days.flatMap(d => [...Object.keys(c.days[d] || {}), ...Object.keys(c.abs[d] || {})]))].sort((a, b) => a.localeCompare(b));
    const rows = names.map(a => {
      const cells = days.map(d => DS.cell(d, a)), skip = !!c.skip[a], cnt = st => cells.filter(x => x.st === st && !x.sun).length; // an ordinary Sunday is not an absence
      return { agent: a, skip, cells, worked: cells.reduce((s, x) => s + x.worked, 0), late: skip ? 0 : cells.filter(x => x.late).length, lateMin: skip ? 0 : cells.reduce((s, x) => s + x.late, 0),
        early: skip ? 0 : cells.filter(x => x.early).length, absent: skip ? 0 : cnt('absent') + cnt('halfbad') / 2, sick: cnt('sick'), trip: cnt('trip'), vac: cnt('vac') + cnt('off'),
        other: cnt('leave') + cnt('family') + cnt('other'), half: cnt('half') };
    });
    return { month, days, rows };
  },

  // ---------- the rules for the auto-loader (late / auto-невыход messages to the agents): disc-rules.json ----------
  rules() {
    const c = DS.cfg(), tg = CRMLocal.ext().tg || {}, t0 = UI.localDate(Date.now());
    const marks = {}; for (const d of Object.keys(c.abs).filter(d => d >= t0)) marks[d] = { ...c.abs[d] };
    // agreed to come later: the auto-loader stays silent about that agent (any mark does it), the lateness is told by DS.tellLate
    for (const q of Object.values(c.req)) if (q.type === 'late' && q.st === 'ok' && q.from >= t0) (marks[q.from] ||= {})[q.agent] ||= 'late';
    const alias = {}; for (const r of LX.d('workday')) { const n = [r.first_name, r.second_name].filter(Boolean).join(' '), a = LX.agentName(n); if (n && a) alias[n] = a; }
    const chats = {}; for (const [a, ch] of Object.entries(tg.chats || {})) if (ch?.id) chats[a] = String(ch.id);
    return { v: 1, start: c.start || '09:00', end: c.end || '', fine: Number(c.fine) || 0, autoAbs: c.autoAbs || '', gpsFrom: c.gpsFrom || '',
      // an old copy of the auto-loader knows only «notify» and would fine by the LINKO time: from the day before the GPS rule it is told to
      // be silent; the new copy reads «tell» (невыходы — its messages, опоздания по GPS — DS.tellLate)
      notify: c.notify !== false && !DS.byGps(UI.localDate(Date.now() + 864e5)), tell: c.notify !== false, skip: c.skip, free: c.free, marks, alias, chats, me: tg.me?.id ? String(tg.me.id) : '' };
  },
  async publish() {
    const cc = typeof CLOUD !== 'undefined' && CLOUD.cfg ? CLOUD.cfg() : null; if (!cc || !cc.token) return { off: true };
    const url = `https://api.github.com/repos/${encodeURIComponent(cc.owner)}/${encodeURIComponent(cc.repo)}/contents/disc-rules.json`, h = { Authorization: 'Bearer ' + cc.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    const text = JSON.stringify({ ...DS.rules(), at: new Date().toISOString() });
    const cur = await fetch(url + '?t=' + Date.now(), { headers: h, cache: 'no-store' }), sha = cur.ok ? (await cur.json()).sha : undefined;
    const bytes = new TextEncoder().encode(text); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
    const r = await fetch(url, { method: 'PUT', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'CRM: правила дисциплины', content: btoa(bin), ...(sha ? { sha } : {}) }) });
    if (!r.ok) throw new Error('GitHub не принял правила дисциплины: ' + r.status);
    DS.cfg().publishedAt = new Date().toISOString(); CRMLocal.autoTouch(); return { ok: true };
  },
  changed() { clearTimeout(DS._pt); DS._pt = setTimeout(() => DS.publish().catch(e => console.warn('disc publish', e)), 2000); },

  // ---------- requests from the agents' cabinets ----------
  // what the manager decided, in words
  reqSt: q => (q.st === 'new' ? 'Ждёт ответа' : q.st === 'ok' ? (DS.adv(q) ? 'Отпустили' : 'Без штрафа') : q.st === 'seen' ? 'Штраф остаётся' : 'Отказано'),
  // why the time cannot be the agreed start ('' — it can)
  badTime(t) { const c = DS.cfg(), m = /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? DS.mins(t) : null, end = DS.mins(c.end); return m === null ? 'Укажите, к какому времени агент выйдет на работу' : m <= DS.mins(c.start || '09:00') ? `Время должно быть позже начала рабочего дня (${c.start})` : end && m >= end ? `Время должно быть раньше конца рабочего дня (${c.end})` : ''; },
  // st: ok — let go / no fine, no — refused, seen — a notice taken into account, the fine stays. A decision can be changed later.
  // time (only with ok, one day): 'HH:MM' — at work by this time, fined after it; '' — the whole day as asked; undefined — as it is.
  async decide(id, st, time) {
    const c = DS.cfg(), q = c.req[id]; if (!q || !['ok', 'no', 'seen'].includes(st)) return;
    const nt = st === 'ok' && time !== undefined ? time : q.time || '', type = nt ? 'late' : q.type === 'late' ? q.was : q.type;
    if (!type || (nt !== (q.time || '') && nt && (DS.badTime(nt) || q.from !== q.to)) || (q.st === st && nt === (q.time || ''))) return;
    q.adv = DS.adv(q); q.st = st; q.done = new Date().toISOString();
    if (type !== q.type) {
      if (type === 'late') { if (c.abs[q.from]?.[q.agent] === q.type) DS.setStatus(q.agent, q.from, q.from, ''); q.was = q.type; } else delete q.was; // the whole day was allowed before
      q.type = type;
    }
    if (nt) q.time = nt; else delete q.time;
    if (q.type !== 'late' && st === 'ok') DS.setStatus(q.agent, q.from, q.to, q.type, q.note ? q.note + ' (заявка)' : 'по заявке');
    else if (q.type !== 'late') { // taken back: only the mark of this request; an empty day is stamped too, so «ok» pressed earlier on another device loses
      for (let t = Date.parse(q.from + 'T12:00:00'), end = Date.parse(q.to + 'T12:00:00'); t <= end; t += 864e5) { const d = UI.localDate(t); if ([undefined, q.type].includes(c.abs[d]?.[q.agent])) DS.setStatus(q.agent, d, d, ''); }
    }
    CRMLocal.autoTouch(); DS.changed();
    const told = await DS.answer(id, q);
    // the agent's cabinet shows the answer: the file (Telegram link) and the database (his own login)
    if (typeof AC !== 'undefined') { AC.publish?.({ force: true }).catch(() => {}); AC.publishDb?.({ force: true }).catch(() => {}); }
    return told;
  },
  // the answer in Telegram: through the team's assistant bot (edge function absence-notify), else through the CRM bot
  async answer(id, q) {
    const c = DS.cfg(); if (c.notify === false) return false;
    try { const { data } = await AUTH.sb.functions.invoke('absence-notify', { body: { act: 'answer', uid: id, st: q.st, adv: q.adv, by: c.askBy, time: q.time || '' } }); if (data?.told) return true; } catch (e) { console.warn('absence-notify', e); }
    const head = q.st === 'ok' ? (q.adv ? '✅ Вас отпустили' : '✅ Причина принята, штрафа не будет') : q.st === 'no' ? '❌ Отказано, нужно выйти на работу вовремя' : '👁 Руководитель предупреждён, но штраф остаётся';
    return DS.tell(q.agent, `${head}: ${DS.reqName(q)}, ${DS.period(q.from, q.to)}\nПричина: ${q.note}${q.st === 'ok' && q.type === 'late' ? `\nБудьте у первого клиента до ${q.time}: позже — штраф за каждую минуту.` : ''}${q.st === 'seen' ? `\nОтпрашиваться нужно накануне${c.askBy ? ' до ' + c.askBy : ''}.` : ''}`);
  },
};
// a request saved by the auto-loader (doPost «absreq»), pulled by atask.js from inbox/
INBOX_HANDLERS.absreq = m => {
  const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v)), one = m.type === 'late' || m.type === 'half';
  if (!m.uid || !m.agent || !DS.REQ.includes(m.type) || !isDay(m.from) || Number.isNaN(Date.parse(m.at))) return false;
  if (m.type === 'late' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(m.time || '')) return false;
  const c = DS.cfg(); if (c.req[m.uid]) return false;
  const to = !one && isDay(m.to) && m.to >= m.from ? m.to : m.from; if (Date.parse(to) - Date.parse(m.from) > 60 * 864e5) return false;
  c.req[m.uid] = { agent: m.agent, type: m.type, from: m.from, to, ...(m.type === 'late' ? { time: m.time } : {}), note: String(m.note || '').slice(0, 300), at: m.at, adv: DS.inTime(m.at, m.from), st: 'new' };
  CRMLocal.autoTouch(); return true;
};

// every import of LINKO data also updates the daily log; the GPS days are read on opening and every 10 minutes
(() => {
  for (const k of ['importSnap', 'importFast', 'put']) {
    const orig = LX[k]; if (typeof orig !== 'function') continue;
    LX[k] = function (...a) { const r = orig.apply(this, a); setTimeout(DS.capture, 0); return r; };
  }
  const gps = () => DS.loadGps().then(ch => { if (ch && location.hash === '#/disc' && DS.el?.isConnected && !document.querySelector('.modal-bg')) DS.draw(); }).catch(e => console.warn('disc gps', e));
  Promise.resolve(CRMLocal.ready).then(() => { setTimeout(DS.capture, 1500); setTimeout(gps, 6000); setInterval(gps, 10 * 60000); });
  // the rules for the auto-loader are sent again when they are older than 6 hours (chats and the LINKO names change)
  Promise.resolve(CRMLocal.ready).then(() => setTimeout(() => { if (Date.now() - Date.parse(DS.cfg().publishedAt || 0) > 6 * 3600e3) DS.publish().catch(() => {}); }, 20000));
})();

(() => {
  const css = document.createElement('style');
  css.textContent = `.ds-time{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-weight:600}.ds-time input{width:auto;min-width:110px}.ds-timeh{margin:4px 0 8px}
.ds-warn{color:var(--c4,#c77d0a)}.ds-sub{display:block;font-size:12px;color:var(--muted);font-weight:400}.ds-sub.ds-warn{color:var(--c4,#c77d0a)}
.ds-big{font-weight:700;font-size:16px}
.ds-sheet{border-collapse:separate;border-spacing:3px;width:max-content;min-width:100%}
.ds-sheet th,.ds-sheet td{border:0;padding:0;text-align:center;background:none}
.ds-sheet thead th{font-size:12px;font-weight:600;color:var(--text-2);padding:2px 0 4px}.ds-sheet thead small{display:block;font-size:10px;font-weight:400;color:var(--muted)}
.ds-sheet .nm{position:sticky;left:0;z-index:2;background:var(--card);text-align:left;white-space:nowrap;padding-right:10px;font-weight:600}
.ds-sheet .sum{padding:0 8px;white-space:nowrap;font-variant-numeric:tabular-nums}
.ds-sheet th.we{opacity:.55}.ds-sheet th.td{color:var(--text);box-shadow:inset 0 -2px 0 var(--oil)}
.ds-c{display:block;width:100%;min-width:34px;height:34px;border:0;border-radius:8px;background:var(--card-2);color:var(--muted);font:600 12px/1 var(--font);cursor:pointer;padding:0 3px;position:relative;font-variant-numeric:tabular-nums}
.ds-c:hover{box-shadow:inset 0 0 0 1.5px currentColor}.ds-c:focus-visible{outline:2px solid var(--oil);outline-offset:1px}
.ds-c.pos{background:color-mix(in srgb,#2fa864 16%,var(--card));color:color-mix(in srgb,#1d8a4c 80%,var(--text))}
.ds-c.neg{background:color-mix(in srgb,#e0564a 18%,var(--card));color:color-mix(in srgb,#cf3d30 80%,var(--text))}
.ds-c.warn{background:color-mix(in srgb,#e9a23b 20%,var(--card));color:color-mix(in srgb,#a86a08 75%,var(--text))}
.ds-c.st{background:color-mix(in srgb,#4a7fd0 18%,var(--card));color:color-mix(in srgb,#2f64b8 70%,var(--text))}
.ds-c.note::after{content:"";position:absolute;top:4px;right:4px;width:5px;height:5px;border-radius:50%;background:currentColor}
.ds-leg{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:12px;font-size:12px;color:var(--text-2);align-items:center}.ds-leg .ds-c{display:inline-grid;place-items:center;width:auto;min-width:28px;height:22px;border-radius:6px;font-size:11px;margin-right:6px;cursor:default;padding:0 5px}
.ds-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}.ds-form label{display:grid;gap:5px;font-weight:600;align-content:start}.ds-form small{font-weight:400;color:var(--muted)}.ds-form label.ck{grid-template-columns:auto 1fr;align-items:center;gap:8px}
.ds-facts{display:grid;grid-template-columns:auto 1fr;gap:6px 18px;margin:0 0 16px}.ds-facts dt{color:var(--muted)}.ds-facts dd{margin:0;font-weight:600}
.ds-cnt{display:inline-block;min-width:18px;padding:1px 5px;margin-left:6px;border-radius:9px;background:#e0564a;color:#fff;font-size:11px;text-align:center}`;
  document.head.append(css);
})();

EXT_PAGES.disc = async el => {
  await CRMLocal.ready; await LX.load(); DS.capture();
  // days the CRM was not opened on: take them from the daily archive of the auto-loader (archive.js), then redraw once
  if (typeof ARC !== 'undefined' && !ARC._filled) ARC.fillDisc().then(async n => { if (!n) return; DS._gpsFull = false; await DS.loadGps().catch(() => {}); if (location.hash === '#/disc') { toast(`Журнал дополнен из архива: ${n} дн.`); DS.draw(); } }).catch(() => {});
  DS.el = el; DS.draw();
  // a request sent a minute ago is here at once, not after the next 3-minute check
  if (typeof BOTIN !== 'undefined') BOTIN.pull().then(n => { if (n && el.isConnected && location.hash === '#/disc' && !document.querySelector('.modal-bg')) DS.draw(); }).catch(() => {});
  DS.loadGps().then(ch => { if ((ch || DS.gpsErr) && el.isConnected && location.hash === '#/disc' && !document.querySelector('.modal-bg')) DS.draw(); }).catch(() => {});
};

// the page: tabs «Сегодня» · «Табель» · «Заявки и отсутствия» · «Правила»
DS.draw = () => {
  const el = DS.el; if (!el) return;
  const c = DS.cfg(), t0 = UI.localDate(Date.now()), f = UI.fmt0, newReq = Object.values(c.req).filter(q => q.st === 'new').length;
  const tabs = [['today', 'Сегодня'], ['sheet', 'Табель'], ['away', 'Заявки и отсутствия'], ['rules', 'Правила']];
  el.innerHTML = `<div class="page-head"><div><h2>Дисциплина</h2><div class="sub">${DS.byGps(t0) ? `Выехать из дома по GPS — до ${esc(c.start)}` : `Первый отчёт в LINKO — до ${esc(c.start)}${c.gpsFrom ? `; с ${UI.dateRu(c.gpsFrom)} — выезд из дома по GPS` : ''}`} · минута опоздания — ${f(c.fine)} сум</div></div></div>
    <div class="tabs" role="tablist">${tabs.map(([k, t]) => `<a href="#/disc" role="tab" aria-selected="${DS.tab === k}" class="${DS.tab === k ? 'on' : ''}" data-dstab="${k}">${t}${k === 'away' && newReq ? `<span class="ds-cnt">${newReq}</span>` : ''}</a>`).join('')}</div><div id="dsBody"></div>`;
  el.querySelectorAll('[data-dstab]').forEach(a => a.onclick = e => { e.preventDefault(); DS.tab = a.dataset.dstab; DS.draw(); });
  const body = $('#dsBody', el);
  if (!LX.has() || (!LX.d('workper').length && !LX.d('workday').length)) { body.innerHTML = UI.empty('Нет данных о работе агентов', 'Нужны разделы LINKO «работа агентов» из автозагрузки (<a href="#/cloud">Данные → Синхронизация и настройки</a>).'); return; }
  DS.VIEW[DS.tab](body, DS.model());
  body.addEventListener('click', async e => {
    const b = e.target.closest('[data-dscell]'), rq = e.target.closest('[data-dsreq]'), ed = e.target.closest('[data-dsedit]');
    if (b) DS.dayBox(b.dataset.dscell, b.dataset.day);
    else if (ed) { DS._edit = ed.dataset.dsedit; DS.draw(); }
    else if (rq) {
      const q = DS.cfg().req[rq.dataset.dsreq], td = rq.closest('td'), time = $('[data-dstime]', td)?.value;
      if (rq.dataset.st === 'ok' && (time || (q.type === 'late' && !q.was))) { const err = DS.badTime(time || ''); if (err) return toast(err); }
      if (rq.dataset.st === q.st && (q.st !== 'ok' || time === undefined || time === (q.time || ''))) { DS._edit = ''; return DS.draw(); } // nothing changed — no second message
      td.querySelectorAll('button').forEach(x => { x.disabled = true; }); DS._edit = '';
      const told = await DS.decide(rq.dataset.dsreq, rq.dataset.st, time);
      toast(`${q.agent}: ${DS.reqSt(q).toLowerCase()}` + (told ? ', агенту отправлено сообщение' : ' — сообщение в Telegram не ушло, ответ виден в кабинете агента')); DS.draw();
    }
  });
};
// the agents' requests: a table with the buttons of the decision
DS.reqPanel = (reqs, title, sub) => {
  const time = q => (q.from !== q.to ? '' : `<label class="ds-time">Выйдет на работу к <input type="time" data-dstime value="${esc(q.time || '')}"></label><span class="ds-sub ds-timeh">${q.type === 'late' && !q.was ? 'После этого времени идёт штраф за каждую минуту.' : `После этого времени идёт штраф. Пусто — ${(q.was || q.type) === 'half' ? 'полдня' : 'весь день'} без штрафа.`}</span>`);
  const at = v => { const t = new Date(Date.parse(v) + 5 * 3600e3).toISOString(); return `${t.slice(8, 10)}.${t.slice(5, 7)} в ${t.slice(11, 16)}`; }, b = (q, st, t, gray) => `<button class="btn ${gray ? 'gray ' : ''}sm" type="button" data-dsreq="${esc(q.id)}" data-st="${st}">${t}</button>`;
  const act = q => (q.st === 'new' || DS._edit === q.id ? time(q) + (DS.adv(q) ? b(q, 'ok', 'Отпустить') + ' ' + b(q, 'no', 'Отказать', 1) : b(q, 'ok', 'Без штрафа') + ' ' + b(q, 'seen', 'Штраф остаётся', 1))
    : `<b class="${q.st === 'ok' ? 'pos' : 'neg'}">${DS.reqSt(q)}</b> <button class="btn gray sm" type="button" data-dsedit="${esc(q.id)}">Изменить</button>`);
  return UI.panel(title, LX.table(['Агент', 'Что', 'Когда', 'Причина', 'Отправлено', 'Решение'], reqs.map(q => `<tr><td>${LX.ag(q.agent)}</td><td><b>${esc(DS.reqName(q))}</b></td><td>${DS.period(q.from, q.to)}</td><td>${esc(q.note || '—')}</td>
    <td>${at(q.at)}<span class="ds-sub ${DS.adv(q) ? '' : 'ds-warn'}">${DS.adv(q) ? 'заранее' : 'не заранее'}</span></td><td>${act(q)}</td></tr>`)), { sub });
};
DS.reqList = () => Object.entries(DS.cfg().req).map(([id, q]) => ({ id, ...q })).sort((a, b) => (b.st === 'new') - (a.st === 'new') || String(b.at).localeCompare(String(a.at)));
DS.stName = st => DS.ST[st]?.t || '';
DS.sum = v => UI.fmt0(v) + ' сум';
DS.half1 = v => (v % 1 ? String(v).replace('.', ',') : UI.fmt0(v));
DS.tellMark = (a, from, to, st, note) => DS.tell(a, st ? `📋 Отметка в табеле: ${DS.period(from, to)} — ${DS.stName(st)}${note ? '\nПричина: ' + note : ''}` : `📋 Отметка в табеле снята: ${DS.period(from, to)}`);
DS.stOptions = (cur, free, sun) => `<option value="">${sun ? 'Воскресенье — выходной' : free ? 'Свободный график' : 'Работает'}</option>${Object.entries(DS.ST).map(([k, v]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${v.t}</option>`).join('')}`;
DS.skipTag = a => (DS.cfg().skip[a] ? ' <small class="pill">без учёта</small>' : '');

// one day of one agent: what happened and the mark (opened from «Сегодня» and from the sheet)
DS.dayBox = (agent, day) => {
  const c = DS.cfg(), x = c.days[day]?.[agent], e = DS.eff(day, agent, x), b = DS.begin(day, agent, x), late = DS.late(day, agent, x), early = DS.earlyMin(day, agent, x), st = c.abs[day]?.[agent] || '';
  const ahead = x?.first && x.gps && x.gps !== '-' ? DS.mins(x.gps) - DS.mins(x.first) : 0;
  const { el: m, close } = modal(`<h3>${esc(agent)} · ${UI.dateRu(day)}</h3><dl class="ds-facts">
    <dt>Выехал из дома по GPS</dt><dd>${!x?.gps ? 'нет данных GPS' : x.gps === '-' ? 'машина не выезжала' : x.gps}</dd>
    <dt>Первый отчёт в LINKO</dt><dd>${esc(x?.first || 'нет')}${ahead > 0 ? `<span class="ds-sub ds-warn">отметился за ${ahead} мин до выезда</span>` : ''}</dd>
    <dt>Последний отчёт</dt><dd>${esc(x?.last || 'нет')}${early ? `<span class="ds-sub ds-warn">раньше конца дня на ${early} мин</span>` : ''}</dd>
    <dt>Визиты</dt><dd>${x?.plan ? `${x.done || 0} из ${x.plan}` : '—'}</dd>
    ${DS.reqsOf(day, agent).map(q => `<dt>${DS.adv(q) ? 'Отпрашивался заранее' : 'Предупредил не заранее'}</dt><dd>${esc(DS.reqName(q))}<span class="ds-sub">${esc(q.note)} · ${DS.reqSt(q).toLowerCase()}</span></dd>`).join('')}
    <dt>Опоздание</dt><dd class="${late ? 'neg' : ''}">${e.st === 'absent' ? 'невыход' + (e.auto ? ` (нет отчёта до ${esc(c.autoAbs)})` : '') : late ? `${late} мин · штраф ${DS.sum(late * c.fine)}` : b.t ? 'нет' : '—'}${b.t ? `<span class="ds-sub">считается по ${b.src === 'gps' ? 'GPS' : b.src === 'work' ? `приезду к первому клиенту (${b.t}), договорились до ${DS.t(DS.agreed(day, agent))}` : 'LINKO'}${b.warn ? ': выезда по GPS за этот день нет' : ''}</span>` : ''}</dd></dl>
    <div class="ds-form"><label>Статус дня<select id="dbSt">${DS.stOptions(st, c.free[agent], DS.sunday(day))}</select></label><label>Причина<input id="dbNote" maxlength="300" value="${esc(c.notes[day]?.[agent] || '')}" placeholder="Необязательно"></label></div>
    <p class="mut">Любой статус снимает штраф за этот день.${DS.sunday(day) ? ' В воскресенье штрафа нет и так; если агент работал, день остаётся в явке. «Выходной» вручную — день в явку не идёт.' : ''} Агенту придёт сообщение в Telegram.</p>
    <div class="actions"><button class="btn" id="dbSave" type="button">Сохранить</button> <button class="btn gray" id="dbNo" type="button">Закрыть</button></div>`);
  $('#dbNo', m).onclick = close;
  $('#dbSave', m).onclick = () => {
    const v = $('#dbSt', m).value, note = $('#dbNote', m).value.trim().slice(0, 300);
    if (!v && note) return toast('Причина сохраняется вместе со статусом — выберите статус дня');
    if (v !== st || note !== (c.notes[day]?.[agent] || '')) { DS.setStatus(agent, day, day, v, note); DS.tellMark(agent, day, day, v, note); toast(v ? `${agent}: ${DS.stName(v).toLowerCase()}` : 'Отметка снята'); }
    close(); DS.draw();
  };
};

DS.VIEW = {
  today(body, m) {
    const c = DS.cfg(), f = UI.fmt0, t0 = UI.localDate(Date.now()), nowM = DS.nowMin(), gps = DS.byGps(t0), counted = m.rows.filter(r => !r.skip);
    const rows = m.rows.map(r => {
      const a = r.agent, x = c.days[t0]?.[a] || {}, e = DS.eff(t0, a, c.days[t0]?.[a]), b = DS.begin(t0, a, x), late = DS.away(e.st) ? 0 : DS.late(t0, a, x, m.start);
      const s0 = DS.startFor(t0, a, m.start), wait = !r.skip && !e.st && !b.t && x.plan > 0 && nowM > s0 ? nowM - s0 : 0;
      return { ag: DS.agreed(t0, a), a, x, e, b, late, wait, skip: r.skip, ahead: x.first && x.gps && x.gps !== '-' ? DS.mins(x.gps) - DS.mins(x.first) : 0 };
    }).sort((p, q) => p.skip - q.skip || (q.late + q.wait) - (p.late + p.wait) || p.a.localeCompare(q.a));
    const late = rows.filter(r => r.late), wait = rows.filter(r => r.wait), away = rows.filter(r => (DS.away(r.e.st) && !r.e.sun) || DS.half(r.e.st)), fine = late.reduce((s, r) => s + r.late * m.rate, 0);
    const fineAll = counted.reduce((s, r) => s + r.fine, 0), nLate = counted.reduce((s, r) => s + r.late, 0), nMin = counted.reduce((s, r) => s + r.lateMin, 0);
    const result = r => r.skip ? '<span class="mut">без учёта</span>' : r.e.st === 'absent' ? `<b class="neg">Невыход</b>${r.e.auto ? `<span class="ds-sub">нет отчёта до ${esc(c.autoAbs)}</span>` : ''}` : r.e.st ? `<b>${esc(DS.stName(r.e.st))}</b>`
      : r.late ? `<b class="neg">Опоздал на ${f(r.late)} мин</b>` : r.wait ? `<b class="neg">${gps && r.b.src === 'gps' ? 'Ещё не выехал' : r.b.src === 'work' ? 'Ещё не у клиента' : 'Ещё нет отчёта'}</b><span class="ds-sub">уже ${f(r.wait)} мин</span>` : r.b.t ? '<b class="pos">Вовремя</b>' : `<span class="mut">${r.x.plan ? 'Ещё рано' : 'Нет плана на сегодня'}</span>`;
    const fresh = DS.reqList().filter(q => q.st === 'new');
    body.innerHTML = `${fresh.length ? DS.reqPanel(fresh, 'Новые заявки агентов', 'Без вашего ответа заявка разрешением не считается: день идёт как обычный рабочий.') : ''}${DS.gpsErr ? `<p class="neg">GPS не загрузился: ${esc(DS.gpsErr)}. Время выезда может быть старым.</p>` : ''}<div class="kpis">
      ${UI.tile('Штраф сегодня', DS.sum(fine), { sub: late.length ? `${f(late.length)} ${UI.plural(late.length, 'опоздал', 'опоздали', 'опоздали')}` : 'опозданий нет', tone: fine ? 'bad' : 'good' })}
      ${UI.tile(gps ? 'Ещё не выехали' : 'Ещё нет отчёта', f(wait.length), { sub: wait.length ? wait.map(r => esc(r.a.split(' ')[0])).join(', ') : `после ${esc(m.startTxt)} — никого`, tone: wait.length ? 'bad' : 'good' })}
      ${UI.tile('Нет на работе', f(away.length), { sub: away.length ? away.map(r => `${esc(r.a.split(' ')[0])} — ${esc(DS.stName(r.e.st).toLowerCase())}`).join(', ') : '' + (DS.sunday(t0) ? 'воскресенье — выходной' : 'все в строю'), tone: away.length ? 'warn' : 'good' })}
      ${UI.tile('Штрафы за период', DS.sum(fineAll), { sub: `${f(nLate)} ${UI.plural(nLate, 'опоздание', 'опоздания', 'опозданий')} · ${f(nMin)} мин`, tone: fineAll ? 'warn' : 'good' })}</div>
      ${UI.panel(`Сегодня, ${UI.dateRu(t0)}`, rows.length ? LX.table(['Агент', 'Выехал по GPS', 'Первый отчёт LINKO', 'Итог', '#Штраф', '#Визиты', 'Статус дня'], rows.map(r => `<tr><td>${LX.ag(r.a)}</td>
        <td>${r.x.gps === '-' ? '<span class="mut">не выезжал</span>' : r.x.gps ? `<span class="${gps ? 'ds-big' : ''} ${gps && r.late && r.b.src === 'gps' ? 'neg' : ''}">${r.x.gps}</span>` : '<span class="mut">нет GPS</span>'}</td>
        <td>${esc(r.x.first || '—')}${r.ahead > 0 ? `<span class="ds-sub ds-warn">за ${r.ahead} мин до выезда</span>` : ''}${r.b.warn ? '<span class="ds-sub ds-warn">считаем по LINKO</span>' : ''}</td>
        <td>${result(r)}${r.ag !== null ? `<span class="ds-sub">отпустили до ${DS.t(r.ag)}${r.b.src === 'work' && r.b.t ? `, начал работу в ${r.b.t}` : ''}</span>` : ''}${c.notes[t0]?.[r.a] ? `<span class="ds-sub">${esc(c.notes[t0][r.a])}</span>` : ''}</td><td class="n ${r.late ? 'neg' : ''}">${r.late ? `<b>${DS.sum(r.late * m.rate)}</b>` : '—'}</td><td class="n">${r.x.plan ? `${f(r.x.done || 0)}/${f(r.x.plan)}` : '—'}</td>
        <td><button class="btn gray sm" type="button" data-dscell="${esc(r.a)}" data-day="${t0}">${c.abs[t0]?.[r.a] ? esc(DS.stName(c.abs[t0][r.a])) : 'Отметить'}</button></td></tr>`)) : '<p class="mut">Нет данных за сегодня.</p>',
        { sub: gps || !c.gpsFrom ? (gps ? 'Выезд — когда машина окончательно уехала от дома дальше 300 м. Прогрев у дома и короткая поездка с возвратом (до 45 мин) не считаются. Если вы отпустили агента до какого-то времени, считаем от приезда к первому клиенту. GPS обновляется каждые 15 минут.' : 'Считаем по первому отчёту LINKO.') : `Пока считаем по первому отчёту LINKO, выезд по GPS показан для сравнения. С ${UI.dateRu(c.gpsFrom)} штраф считается по GPS.` })}`;
  },

  sheet(body, m) {
    const c = DS.cfg(), f = UI.fmt0, t0 = UI.localDate(Date.now()), months = [DS.periodOf(t0), DS.periodShift(DS.periodOf(t0), -1)]; if (!months.includes(DS.month)) DS.month = months[0];
    const sh = DS.sheet(DS.month), h = DS.half1, away = r => r.sick + r.trip + r.vac + r.other + r.half, pc = v => (v === null ? '—' : Math.round(v * 100) + '%');
    const text = x => (DS.mode === 'time' && x.t && !DS.away(x.st) ? x.t : x.code), wd = d => new Date(d + 'T12:00:00').getDay();
    const cells = r => r.cells.map((x, i) => { const tip = UI.dateRu(sh.days[i]) + (x.tip ? ' · ' + x.tip : ''); return `<td><button type="button" class="ds-c ${x.tone}${x.note ? ' note' : ''}" data-dscell="${esc(r.agent)}" data-day="${sh.days[i]}" title="${esc(tip)}" aria-label="${esc(r.agent + ', ' + tip)}">${esc(text(x))}</button></td>`; }).join('');
    const leg = (cls, code, t) => `<span><span class="ds-c ${cls}">${code}</span>${t}</span>`, dash = v => v || '<span class="mut">—</span>';
    body.innerHTML = '<div class="grid">' + UI.panel('Табель явки', `<div class="bar"><select id="dsMonth" aria-label="Период">${months.map(mo => `<option value="${mo}" ${mo === DS.month ? 'selected' : ''}>${esc(DS.periodName(mo))}</option>`).join('')}</select>
        <select id="dsMode" aria-label="Что показать в клетках"><option value="code">В клетках: явка и опоздания</option><option value="time" ${DS.mode === 'time' ? 'selected' : ''}>В клетках: время начала</option></select><button class="btn gray sm" id="dsSheetCsv" type="button">⬇ Excel</button></div>
      ${sh.rows.length ? `<div class="tscroll"><table class="ds-sheet" data-xgx="skip"><thead><tr><th class="nm">Агент</th><th class="sum">Явка</th><th class="sum">Опоздания</th><th class="sum">Штраф</th>${sh.days.map(d => `<th class="${wd(d) === 0 ? 'we' : ''} ${d === t0 ? 'td' : ''}">${Number(d.slice(8))}<small>${'вс,пн,вт,ср,чт,пт,сб'.split(',')[wd(d)]}</small></th>`).join('')}<th class="sum">Невыходов</th><th class="sum">Отсутствий</th></tr></thead>
        <tbody>${sh.rows.map(r => `<tr><td class="nm">${esc(r.agent)}${DS.skipTag(r.agent)}</td><td class="sum"><b>${h(r.worked)}</b></td><td class="sum">${r.late ? `${r.late} <small class="mut">· ${f(r.lateMin)} мин</small>` : dash(0)}</td><td class="sum ${r.lateMin ? 'neg' : ''}">${r.lateMin ? `<b>${DS.sum(r.lateMin * m.rate)}</b>` : dash(0)}</td>${cells(r)}<td class="sum ${r.absent ? 'neg' : ''}">${r.absent ? h(r.absent) : dash(0)}</td><td class="sum">${dash(away(r))}</td></tr>`).join('')}</tbody></table></div>
      <div class="ds-leg">${leg('pos', 'Я', 'вовремя')}${leg('neg', 'О15', 'опоздал на 15 мин')}${leg('warn', 'Я↓', 'ушёл раньше')}${leg('neg', 'Н', 'невыход (Н* — автоматически)')}${leg('neg', '½Н', 'полдня без причины')}${['half', 'sick', 'leave', 'trip', 'family', 'vac', 'off', 'other'].map(k => leg('st', DS.ST[k].s, DS.ST[k].t.toLowerCase())).join('')}</div>` : '<p class="mut">За этот период записей нет.</p>'}`,
      { sub: 'Нажмите на клетку: подробности дня, статус и причина. Точка в углу — есть причина.' })
      + UI.panel('Работа за текущий период', m.rows.length ? LX.table(['Агент', '#Среднее начало дня', '#Ранний уход', '#Дней без визитов', '#Маршрут', '#Отказы без причины', '#Визитов вне плана'], m.rows.map(r => `<tr><td>${LX.ag(r.agent)}${DS.skipTag(r.agent)}</td><td class="n">${DS.t(r.avgFirst)}</td><td class="n ${r.early ? 'neg' : ''}">${r.early ? `${f(r.early)} дн. <small class="mut">${f(r.earlyMin)} мин</small>` : '—'}</td><td class="n ${r.idle ? 'neg' : ''}">${r.idle || '—'}</td>
        <td class="n ${r.route !== null && r.route < m.target ? 'neg' : ''}">${pc(r.route)} <small class="mut">${f(r.done)}/${f(r.plan)}</small></td><td class="n ${r.noWhy && r.noWhy / r.rej > 0.2 ? 'neg' : ''}">${r.rej ? `${f(r.noWhy)} из ${f(r.rej)}` : '—'}</td><td class="n">${r.outside || '—'}</td></tr>`)) : '<p class="mut">Нет данных.</p>', { sub: `Красным — маршрут ниже ${Math.round(m.target * 100)}% или больше 20% отказов без причины.` }) + '</div>';
    $('#dsMonth', body).onchange = e => { DS.month = e.target.value; DS.draw(); };
    $('#dsMode', body).onchange = e => { DS.mode = e.target.value; DS.draw(); };
    $('#dsSheetCsv', body).onclick = () => UI.csv('табель-' + sh.month, [['Агент', ...sh.days.map(d => d.slice(8) + '.' + d.slice(5, 7)), 'Явка', 'Опозданий', 'Минут опоздания', 'Штраф, сум', 'Ранний уход', 'Невыходов', 'Больничный', 'Командировка', 'Отпуск/выходной', 'Прочее'],
      ...sh.rows.map(r => [r.agent + (r.skip ? ' (без учёта)' : ''), ...r.cells.map(x => text(x) + (x.note ? ' (' + x.note + ')' : '')), r.worked, r.late, r.lateMin, r.lateMin * m.rate, r.early, r.absent, r.sick, r.trip, r.vac, r.other + r.half])]);
  },

  away(body, m) {
    const c = DS.cfg(), f = UI.fmt0, t0 = UI.localDate(Date.now()), runs = DS.runs(m.from), freeAg = Object.keys(c.free).filter(a => c.free[a]).sort(), skipAg = Object.keys(c.skip).filter(a => c.skip[a]).sort();
    const reqs = DS.reqList();
    const x = (attr, title) => `<button class="btn gray sm" type="button" ${attr} title="${title}" aria-label="${title}">✕</button>`;
    body.innerHTML = `<div class="grid">${reqs.length ? DS.reqPanel(reqs.slice(0, 40), 'Заявки агентов', `«Заранее» — накануне${c.askBy ? ' до ' + esc(c.askBy) : ''}. Остальное — предупреждение: штраф остаётся, пока вы его не снимете. Ответ уходит агенту в Telegram и сразу попадает в табель.`) : UI.panel('Заявки агентов', '<p class="mut">Заявок пока нет. Агент отправляет их из своего кабинета: «Отпроситься».</p>')}
      ${UI.panel('Отметить отсутствие', `<div class="bar"><select id="dsMAg" aria-label="Агент">${m.rows.map(r => `<option>${esc(r.agent)}</option>`).join('')}</select>
        <select id="dsMSt" aria-label="Статус">${Object.entries(DS.ST).map(([k, v]) => `<option value="${k}">${v.t}${k === 'free' ? ' — на эти дни' : ''}</option>`).join('')}<option value="freeAlways">Свободный график — постоянно</option><option value="skipAlways">Не учитывать в дисциплине — постоянно</option><option value="">Снять отметку</option></select>
        <label class="mut">с <input id="dsMFrom" type="date" value="${t0}"></label><label class="mut">по <input id="dsMTo" type="date" value="${t0}"></label>
        <input id="dsMNote" aria-label="Причина" placeholder="Причина (необязательно)" style="min-width:200px;flex:1"><button class="btn" id="dsMSave" type="button">Отметить</button></div>
        ${runs.length || freeAg.length || skipAg.length ? LX.table(['Агент', 'Статус', 'Дни', '#Дней', 'Причина', ''], [
          ...skipAg.map(a => `<tr><td>${LX.ag(a)}</td><td><b>Без учёта</b></td><td class="mut">постоянно</td><td class="n">—</td><td class="mut">не штрафуется</td><td class="n">${x(`data-dsskip="${esc(a)}"`, 'Снова учитывать')}</td></tr>`),
          ...freeAg.map(a => `<tr><td>${LX.ag(a)}</td><td><b>Свободный график</b></td><td class="mut">постоянно</td><td class="n">—</td><td></td><td class="n">${x(`data-dsfree="${esc(a)}"`, 'Убрать свободный график')}</td></tr>`),
          ...runs.map(r => `<tr><td>${LX.ag(r.agent)}</td><td class="${r.st === 'absent' || r.st === 'halfbad' ? 'neg' : ''}"><b>${esc(DS.stName(r.st))}</b></td><td>${DS.period(r.from, r.to)}</td><td class="n">${f(Math.round((Date.parse(r.to) - Date.parse(r.from)) / 864e5) + 1)}</td><td>${esc(r.note || '')}</td><td class="n">${x(`data-dsdel="${esc(r.agent)}" data-from="${r.from}" data-to="${r.to}"`, 'Снять отметку')}</td></tr>`)]) : '<p class="mut">Отметок за период нет.</p>'}`,
        { sub: 'Можно отметить несколько дней сразу и наперёд. Любой статус снимает штраф за опоздание.' })}</div>`;
    const rule = () => { CRMLocal.touch(); DS.changed(); DS.draw(); };
    $('#dsMSave', body).onclick = () => {
      const a = $('#dsMAg', body).value, from = $('#dsMFrom', body).value, to = $('#dsMTo', body).value || from, st = $('#dsMSt', body).value, note = $('#dsMNote', body).value.trim().slice(0, 300);
      if (!a) return toast('Выберите агента');
      if (st === 'freeAlways') { c.free[a] = true; rule(); return toast(`${a}: свободный график постоянно`); }
      if (st === 'skipAlways') { c.skip[a] = true; rule(); return toast(`${a}: не учитывается в дисциплине`); }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || to < from) return toast('Проверьте даты');
      const n = DS.setStatus(a, from, to, st, note); DS.tellMark(a, from, to, st, note);
      toast(st ? `${a}: ${DS.stName(st).toLowerCase()}, ${n} ${UI.plural(n, 'день', 'дня', 'дней')}` : `Отметки сняты: ${n} ${UI.plural(n, 'день', 'дня', 'дней')}`); DS.draw();
    };
    body.addEventListener('click', async e => {
      const fr = e.target.closest('[data-dsfree]'), sk = e.target.closest('[data-dsskip]'), del = e.target.closest('[data-dsdel]');
      if (fr) { delete c.free[fr.dataset.dsfree]; rule(); }
      else if (sk) { delete c.skip[sk.dataset.dsskip]; rule(); }
      else if (del) { const d = del.dataset; if (!confirm(`Снять отметку «${d.dsdel}» с ${UI.dateRu(d.from)} по ${UI.dateRu(d.to)}?`)) return; DS.setStatus(d.dsdel, d.from, d.to, ''); DS.tellMark(d.dsdel, d.from, d.to, '', ''); DS.draw(); }
    });
  },

  rules(body, m) {
    const c = DS.cfg();
    body.innerHTML = UI.panel('Правила', `<div class="ds-form">
      <label>Начало дня<input id="dsStart" type="time" value="${esc(m.startTxt)}"><small>Позже — опоздание</small></label>
      <label>Штраф за минуту, сум<input id="dsFine" type="number" min="0" step="100" value="${m.rate}"></label>
      <label>Считать по GPS с даты<input id="dsGps" type="date" value="${esc(c.gpsFrom || '')}"><small>Дни раньше считаются по первому отчёту LINKO. Пусто — GPS не использовать</small></label>
      <label>Невыход, если нет отчёта до<input id="dsAuto" type="time" value="${esc(c.autoAbs || '')}"><small>Снимется сам, если отчёт придёт. Пусто — не ставить</small></label>
      <label>Отпрашиваться накануне до<input id="dsAsk" type="time" value="${esc(c.askBy || '')}"><small>Позже — это предупреждение, штраф остаётся. Пусто — до полуночи</small></label>
      <label>Конец дня<input id="dsEnd" type="time" value="${esc(c.end || '')}"><small>Последний отчёт раньше — ранний уход, без штрафа. Пусто — не считать</small></label>
      <label>Норма маршрута, %<input id="dsRoute" type="number" min="10" max="100" step="5" value="${Math.round(m.target * 100)}"></label>
      <label class="ck"><input type="checkbox" id="dsNotify" ${c.notify !== false ? 'checked' : ''}> Сообщать агентам в Telegram</label></div>`, { sub: 'Изменения сохраняются сразу и пересчитывают штрафы.' });
    const set = () => { CRMLocal.touch(); DS.changed(); DS.draw(); toast('Сохранено'); };
    $('#dsStart', body).onchange = e => { const v = DS.hm(e.target.value); if (!v) { e.target.value = m.startTxt; return toast('Время ЧЧ:ММ'); } c.start = v; set(); };
    $('#dsEnd', body).onchange = e => { c.end = DS.hm(e.target.value); set(); };
    $('#dsAuto', body).onchange = e => { c.autoAbs = DS.hm(e.target.value); set(); };
    $('#dsAsk', body).onchange = e => { c.askBy = DS.hm(e.target.value); set(); };
    $('#dsGps', body).onchange = e => { const v = e.target.value; if (v && !/^20\d\d-\d\d-\d\d$/.test(v)) return; c.gpsFrom = v; set(); };
    $('#dsNotify', body).onchange = e => { c.notify = e.target.checked; set(); };
    $('#dsFine', body).onchange = e => { const v = Math.round(Number(e.target.value)); if (!(v >= 0 && v <= 1e6)) { e.target.value = m.rate; return toast('Штраф: сумма от 0'); } c.fine = v; set(); };
    $('#dsRoute', body).onchange = e => { const v = Math.round(Number(e.target.value)); if (!(v >= 10 && v <= 100)) { e.target.value = Number(c.route) || 90; return toast('Норма: от 10 до 100%'); } c.route = v; set(); };
  },
};

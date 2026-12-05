// field-watch: pure logic (no network) — when an agent is «at a client», when he left, which alerts are due, what LINKO shows.
// Tested by tests/field.test.mjs (Node runs this file directly: only erasable TypeScript types are used here).

export type Place = { key: string; name: string; address: string; lat: number; lon: number; planned: boolean };
export type Dev = { id: string; name: string; lat: number; lon: number; speed: number; ts: number; stopS: number; online: string; address: string };
export type Visit = {
  id?: number; device_id: string; place_key: string; place_name: string; address?: string | null; planned: boolean;
  lat: number; lon: number; started_at: string; last_seen_at: string; ended_at: string | null; alerts: number[];
};
export type Cfg = { radius_m: number; min_stop_s: number; alerts: number[] };
export type Step =
  | { kind: 'none' }
  | { kind: 'stay'; last_seen_at: string; due: number[]; stale: boolean }
  | { kind: 'close'; ended_at: string; lost: boolean; then: Step }
  | { kind: 'open'; visit: Visit; due: number[] }
  | { kind: 'reopen'; id: number; last_seen_at: string; due: number[] };

export const MIN = 60000;
export const STALE_MS = 30 * MIN;   // no GPS point for 30 min: the agent is still counted at the client, but «нет связи» is shown
export const LOST_MS = 180 * MIN;   // no GPS point for 3 h: the visit is closed at the last point. A parked car's tracker sleeps
                                    // (no points for 30–90 min while the agent is inside), so an hour closed real visits as 2–3 min ones
export const REOPEN_MS = 10 * MIN;  // came back to the same client within 10 min = the same visit
export const OLD_STOP_MS = 4 * 60 * MIN; // standing still longer than 4 h (parked overnight near a client) is not a visit
export const STILL_KMH = 3;
// not clients: «Adhamjon 007 Namangan» (an agent's own LINKO point, he marks «Ishga chiqdim» there), «Абдулмуттолиб уй» (home)
export const SELF_RE = /(^|[\s(])(007|уй|уйи|uy|uyi|дом|home)([\s).,]|$)/i;

// «25мин 41с», «118ч 24мин 55с», «6с», «1д 2ч» (GPSWOX stop_duration, Russian or English units) → seconds
export function parseStop(s: unknown): number {
  const t = String(s ?? '').toLowerCase();
  let n = 0;
  for (const m of t.matchAll(/(\d+)\s*(д|d|ч|h|мин|min|m|сек|с|sec|s)/g)) {
    const v = +m[1], u = m[2];
    n += u === 'д' || u === 'd' ? v * 86400 : u === 'ч' || u === 'h' ? v * 3600 : u === 'мин' || u === 'min' || u === 'm' ? v * 60 : v;
  }
  return n;
}

export function dist(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180, x = Math.sin((bLat - aLat) * r / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin((bLon - aLon) * r / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x));
}

// names: Cyrillic → Latin as in the CRM (route.js ROUTE.TR), then sounds that are written differently squashed together
const TR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', қ: 'q', ғ: 'g', ў: 'o', ҳ: 'h' };
export const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[ʻʼ'`’‘´"]/g, '').replace(/[а-яёқғўҳ]/g, ch => TR[ch] ?? ch).replace(/[^\p{L}\p{N}\s]+/gu, ' ').trim();
const squash = (w: string) => w.replace(/q/g, 'k').replace(/h/g, 'x').replace(/o/g, 'a').replace(/(.)\1+/g, '$1');

export function lev(a: string, b: string): number {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return m[a.length][b.length];
}

// GPS device «Адхамжон Наманган» → LINKO agent «Adxamjon Umarov»: by the first name, allowing 2 letters of difference
// (Абдулмутоллиб / Abdulmutallib, Кахрамонжон / Qahramonjon). Two agents equally close → no guess.
export function matchAgent(devName: string, agents: { id: string; name: string }[]): string | null {
  const words = norm(devName).split(/\s+/).filter(w => w.length > 3).map(squash);
  if (!words.length) return null;
  let best: { id: string; d: number } | null = null, tie = false;
  for (const a of agents) {
    const first = squash(norm(a.name).split(/\s+/)[0] || '');
    if (first.length < 4) continue;
    const d = Math.min(...words.map(w => lev(w, first)));
    if (d > 2) continue;
    if (!best || d < best.d) { best = { id: a.id, d }; tie = false; } else if (d === best.d && a.id !== best.id) tie = true;
  }
  return best && !tie ? best.id : null;
}

// the nearest client within the radius; a client of the agent's own route wins over another point up to 25 m farther
export function nearest(places: Place[], lat: number, lon: number, radius: number): { place: Place; d: number } | null {
  let best: { place: Place; d: number; s: number } | null = null;
  for (const p of places) {
    const d = dist(lat, lon, p.lat, p.lon);
    if (d > radius) continue;
    const s = d - (p.planned ? 25 : 0);
    if (!best || s < best.s) best = { place: p, d, s };
  }
  return best ? { place: best.place, d: best.d } : null;
}

// alerts that are due now; when several are due at once (the visit was found late) only the biggest is sent, all are marked
export function dueAlerts(startedMs: number, nowMs: number, cfg: Cfg, sent: number[]): number[] {
  const el = (nowMs - startedMs) / MIN;
  return [...cfg.alerts].sort((a, b) => a - b).filter(m => el >= m && !sent.includes(m));
}

const iso = (ms: number) => new Date(ms).toISOString();
// when the agent left: the tracker sleeps while the car stands at the client (02.12: «last point» 10:31, first point away 11:32 —
// the visit was saved as 3 min, the agent's report was never asked). The first point away comes right after the car moves, so he
// left about a minute before it (or when he stopped at the new place, if he is already standing there) — never before the last point.
export function leftAt(dev: Dev, lastSeenMs: number): string {
  let t = dev.ts - MIN;
  if (dev.speed < STILL_KMH && dev.stopS > 0) t = Math.min(t, dev.ts - dev.stopS * 1000);
  return iso(Math.max(lastSeenMs, t));
}

// one GPS reading of one device against its open visit (if any) and the visit to the same device that just ended
export function step(dev: Dev, open: Visit | null, recent: (Visit & { id: number }) | null, places: Place[], cfg: Cfg, now: number): Step {
  const age = now - dev.ts, still = dev.speed < STILL_KMH;
  if (open) {
    const dP = dist(dev.lat, dev.lon, open.lat, open.lon);
    // still there: standing within the radius + 60 m, or even moving slowly inside the radius (GPS jitter shows a few km/h)
    if (dP <= cfg.radius_m + 60 && (still || dP <= cfg.radius_m)) {
      if (age > LOST_MS) return { kind: 'close', ended_at: iso(Math.max(dev.ts, Date.parse(open.last_seen_at))), lost: true, then: { kind: 'none' } };
      const last = iso(Math.max(dev.ts, Date.parse(open.last_seen_at)));
      return { kind: 'stay', last_seen_at: last, due: dueAlerts(Date.parse(open.started_at), now, cfg, open.alerts || []), stale: age > STALE_MS };
    }
    if (dev.ts <= Date.parse(open.last_seen_at)) return { kind: 'stay', last_seen_at: open.last_seen_at, due: [], stale: age > STALE_MS }; // no new point
    const end = leftAt(dev, Date.parse(open.last_seen_at));
    const closed: Visit & { id: number } = { ...(open as Visit & { id: number }), ended_at: end };
    return { kind: 'close', ended_at: end, lost: false, then: step(dev, null, closed, places, cfg, now) };
  }
  if (!still || age > STALE_MS) return { kind: 'none' };
  const n = nearest(places, dev.lat, dev.lon, cfg.radius_m);
  if (!n) return { kind: 'none' };
  if (recent && recent.place_key === n.place.key && recent.ended_at && dev.ts - Date.parse(recent.ended_at) < REOPEN_MS)
    return { kind: 'reopen', id: recent.id, last_seen_at: iso(dev.ts), due: dueAlerts(Date.parse(recent.started_at), now, cfg, recent.alerts || []) };
  const stopMs = dev.stopS * 1000, since = dev.ts - stopMs;
  if (dev.stopS < cfg.min_stop_s || stopMs > OLD_STOP_MS) return { kind: 'none' };
  const visit: Visit = {
    device_id: dev.id, place_key: n.place.key, place_name: n.place.name, address: n.place.address || null, planned: n.place.planned,
    lat: n.place.lat, lon: n.place.lon, started_at: iso(since), last_seen_at: iso(dev.ts), ended_at: null, alerts: [],
  };
  return { kind: 'open', visit, due: dueAlerts(since, now, cfg, []) };
}

// ---------- LINKO: route stops and what was done there ----------
export type Task = { type: string; text: string; status: string; at: number | null };
export type Stop = { id: string; name: string; address: string; lat: number; lon: number; tasks: Task[] };

// LINKO times have no zone: they are Tashkent wall-clock time (UTC+5, no daylight saving)
export const tashMs = (t: unknown): number | null => { const s = String(t || ''); if (!s) return null; const v = Date.parse(s.replace(/Z$|[+-]\d\d:\d\d$/, '') + '+05:00'); return isFinite(v) ? v : null; };

export function stopsOf(plan: unknown): Stop[] {
  const list = Array.isArray(plan) ? plan : (plan as { results?: unknown[] })?.results || [];
  const out: Stop[] = [];
  for (const s of list as any[]) {
    const m = s?.market, loc = m?.location;
    if (!m || !loc || !isFinite(+loc.lat) || !isFinite(+loc.lon) || !(+loc.lat)) continue;
    out.push({
      id: String(m.id), name: String(m.name || ''), address: String(m.address || ''), lat: +loc.lat, lon: +loc.lon,
      tasks: (s.plans || []).map((p: any) => ({ type: String(p.type || ''), text: String(p.text || ''), status: String(p.status || ''), at: tashMs(p.done_time) })),
    });
  }
  return out;
}

const OUT_TYPES = ['order', 'payment', 'order_return', 'rejection', 'service_time'];
// what LINKO shows for the visited client from 15 min before the visit to 90 min after it
export function outcomeOf(v: Visit, stops: Stop[]): Task[] {
  const a = Date.parse(v.started_at) - 15 * MIN, b = Date.parse(v.ended_at || v.last_seen_at) + 90 * MIN;
  const id = v.place_key.startsWith('m') ? v.place_key.slice(1) : '';
  const out: Task[] = [];
  for (const s of stops) {
    if (!(s.id === id || dist(s.lat, s.lon, v.lat, v.lon) <= 150)) continue;
    for (const t of s.tasks) if (OUT_TYPES.includes(t.type) && t.status === 'done' && t.at != null && t.at >= a && t.at <= b) out.push(t);
  }
  return out.sort((x, y) => (x.at || 0) - (y.at || 0));
}

// ---------- a past (or today's) day from the GPS track history ----------
// GPSWOX get_history: {distance_sum: "60.95 Км", move_duration, stop_duration, items: [{status: 1 drive | 2 stop | 3 start | 4 end,
// raw_time: "2026-11-27 13:56:11" (Tashkent), time_seconds, items: [{latitude, longitude}…]}]}
export type DayStop = { a: string; b: string; lat: number; lon: number; key: string; name: string; planned: boolean; out: Task[] };
export type GpsDay = { km: number; move_s: number; stop_s: number; first_at: string | null; last_at: string | null; stops: DayStop[] };
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
export function dayFromHistory(h: any, places: Place[], radius: number, minStopS: number): GpsDay {
  const items: any[] = Array.isArray(h?.items) ? h.items : [];
  const at = (x: any) => tashMs(String(x?.raw_time || '').replace(' ', 'T'));
  let first: number | null = null, last: number | null = null;
  const stops: DayStop[] = [];
  for (const g of items) {
    const a = at(g), dur = +g.time_seconds || 0;
    if (a == null) continue;
    if (g.status === 1 && dur > 0) { if (first == null || a < first) first = a; if (last == null || a + dur * 1000 > last) last = a + dur * 1000; }
    if (g.status !== 2 || dur < minStopS) continue;
    const pts = (g.items || []).map((p: any) => [+(p.latitude ?? p.lat), +(p.longitude ?? p.lng)]).filter((p: number[]) => isFinite(p[0]) && isFinite(p[1]) && p[0] && p[1]);
    if (!pts.length) continue;
    const lat = median(pts.map((p: number[]) => p[0])), lon = median(pts.map((p: number[]) => p[1]));
    const n = nearest(places, lat, lon, radius);
    stops.push({ a: new Date(a).toISOString(), b: new Date(a + dur * 1000).toISOString(), lat, lon, key: n?.place.key || '', name: n?.place.name || '', planned: !!n?.place.planned, out: [] });
  }
  return { km: parseFloat(String(h?.distance_sum ?? '0').replace(',', '.')) || 0, move_s: parseStop(h?.move_duration), stop_s: parseStop(h?.stop_duration), first_at: first == null ? null : new Date(first).toISOString(), last_at: last == null ? null : new Date(last).toISOString(), stops };
}

// working mileage: the drives between 07:00 and 22:00 (a drive across the edge counts by the part inside), and the home —
// where the agent stood before his first drive (the night) — with the time he left it and came back to it before 22:00
export type WorkDay = { work_km: number; home_out: string | null; home_in: string | null };
export function workFromHistory(h: any, day: string, from = 7, to = 22): WorkDay {
  const items: any[] = Array.isArray(h?.items) ? h.items : [];
  const at = (x: any) => tashMs(String(x?.raw_time || '').replace(' ', 'T'));
  const w0 = Date.parse(`${day}T${String(from).padStart(2, '0')}:00:00+05:00`), w1 = Date.parse(`${day}T${String(to).padStart(2, '0')}:00:00+05:00`);
  const center = (g: any) => {
    const pts = (g.items || []).map((p: any) => [+(p.latitude ?? p.lat), +(p.longitude ?? p.lng)]).filter((p: number[]) => isFinite(p[0]) && isFinite(p[1]) && p[0] && p[1]);
    return pts.length ? [median(pts.map((p: number[]) => p[0])), median(pts.map((p: number[]) => p[1]))] : null;
  };
  const drives = items.filter(g => g.status === 1 && +g.time_seconds > 0 && at(g) != null);
  const stops = items.filter(g => g.status === 2 && at(g) != null);
  let km = 0;
  for (const d of drives) {
    const a = at(d) as number, b = a + (+d.time_seconds) * 1000, ov = Math.min(b, w1) - Math.max(a, w0);
    if (ov > 0) km += (parseFloat(String(d.distance ?? '0').replace(',', '.')) || 0) * ov / (b - a);
  }
  const first = drives.find(d => (at(d) as number) + (+d.time_seconds) * 1000 > w0) || null;
  const night = first ? [...stops].reverse().find(s => (at(s) as number) <= (at(first) as number)) : null;
  const home = night ? center(night) : null;
  let back: number | null = null;
  if (home && first) for (const s of stops) {
    const a = at(s) as number, c = center(s);
    if (a > (at(first) as number) && a < w1 && c && dist(c[0], c[1], home[0], home[1]) <= 300) back = a;
  }
  return { work_km: Math.round(km * 100) / 100, home_out: first ? new Date(at(first) as number).toISOString() : null, home_in: back == null ? null : new Date(back).toISOString() };
}

// one LINKO mark belongs to one stop: the one nearest in time (two visits to the same client in a day must not both show it)
export function assignOutcomes(stops: DayStop[]): DayStop[] {
  const gap = (s: DayStop, at: number) => { const a = Date.parse(s.a), b = Date.parse(s.b); return at < a ? a - at : at > b ? at - b : 0; };
  const best = new Map<string, { i: number; g: number }>();
  stops.forEach((s, i) => s.out.forEach(t => {
    const id = `${t.type}|${t.text}|${t.at}`, g = gap(s, t.at || 0), cur = best.get(id);
    if (!cur || g < cur.g) best.set(id, { i, g });
  }));
  return stops.map((s, i) => ({ ...s, out: s.out.filter(t => best.get(`${t.type}|${t.text}|${t.at}`)?.i === i) }));
}

// ---------- texts of the Telegram messages ----------
export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const hm = (ms: number) => new Date(ms).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' });
export const dur = (ms: number) => { const m = Math.max(0, Math.round(ms / MIN)); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
const ICON: Record<string, string> = { order: '🛒', payment: '💵', order_return: '↩️', rejection: '✋', service_time: '⏱' };

export function msgEnter(who: string, v: Visit, now: number, stopIdx?: string): string {
  const s = Date.parse(v.started_at), el = now - s;
  return `🚪 <b>${esc(who)}</b> у клиента <b>${esc(v.place_name)}</b>${v.planned ? ` (по маршруту${stopIdx ? ', ' + stopIdx : ''})` : ' (вне маршрута)'}\nс ${hm(s)}${el >= 3 * MIN ? ` · уже ${dur(el)}` : ''}${v.address ? `\n📍 ${esc(v.address)}` : ''}`;
}
export function msgAlert(who: string, v: Visit, min: number, now: number, stale: boolean): string {
  const s = Date.parse(v.started_at);
  return `${min >= 45 ? '⚠️' : '⏱'} <b>${esc(who)}</b> у <b>${esc(v.place_name)}</b> уже ${dur(now - s)} (с ${hm(s)})${stale ? '\n📴 GPS давно не обновлялся — возможно, телефон без связи' : ''}`;
}
export function msgExit(who: string, v: Visit, outcome: Task[] | null, final: boolean, lost: boolean): string {
  const s = Date.parse(v.started_at), e = Date.parse(v.ended_at || v.last_seen_at);
  const head = `✅ <b>${esc(who)}</b> вышел от <b>${esc(v.place_name)}</b>: ${dur(e - s)} (${hm(s)}–${hm(e)})${lost ? '\n📴 GPS пропал — время выхода по последней точке' : ''}`;
  const res = outcome && outcome.length
    ? '\n' + outcome.map(t => `${ICON[t.type] || '•'} ${esc(t.text)}${t.at ? ` <i>${hm(t.at)}</i>` : ''}`).join('\n')
    : final ? '\n❔ В LINKO по этому клиенту ничего не отмечено' : '\n⏳ Жду, что агент отметит в LINKO…';
  return head + res;
}

// ---------- money of the agent's day, exactly as LINKO's lists (02.12 audit) ----------
// The route stats of market/detail_plan (order_total_price, client_transaction_total_price) are a snapshot: they keep
// orders cancelled later (status 4), orders edited after the day, and payments the team moved to the 15th in LINKO —
// the «Пульс» showed $46 312 of orders for 16.11–02.12 where LINKO has $39 585. The lists of linko-fast.json
// (sales/order, sales/client_transaction; every 5 min, the whole plan period) are what LINKO reports show, so the money
// of every day is counted from them and recounted on each sync — a later change in LINKO reaches past days too.
// Order: created_date (Tashkent) and its creator; a cancelled one (status 4 / «отмен») does not count.
// Payment: client_transaction type 1 (money taken from the client) by its user; type 3 = return credit; type 4 = the
// order's own debit (not money). Only USD rows (the CRM works in dollars; another currency would be a different number).
export type DayMoney = { orders: number; orders_n: number; paid: number; paid_n: number; returns: number };
// kept to 1e-6, not to cents: a period total is the sum of its days, and days rounded to cents drift by a cent (2 420,22 vs LINKO 2 420,21)
const r2 = (v: number) => Math.round(v * 1e6) / 1e6;
const usd = (c: unknown) => !c || /usd|\$|долл/i.test(String(c));
// status 5 = a request nobody accepted yet: LINKO's client balance does not count it as sold (05.12 №5439 $3 652,88)
const dead = (s: unknown) => { const t = String(s ?? '').trim().toLowerCase(); return t === '4' || t === '5' || /cancel|reject|отмен|отклон|request|запрос|unconfirm/.test(t); };
const nn = (s: unknown) => norm(s).replace(/\s+/g, ' ');
const who = (o: any) => nn([o?.['user.first_name'], o?.['user.second_name']].filter(Boolean).join(' '));
export const moneyKey = (day: string, name: string) => day + '|' + nn(name);
export function moneyOf(data: any): Map<string, DayMoney> {
  const out = new Map<string, DayMoney>();
  const at = (day: string, n: string) => { const k = day + '|' + n; let m = out.get(k); if (!m) out.set(k, m = { orders: 0, orders_n: 0, paid: 0, paid_n: 0, returns: 0 }); return m; };
  for (const o of Array.isArray(data?.orders) ? data.orders : []) {
    const day = String(o?.created_date || '').slice(0, 10), n = who(o);
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !n || dead(o.status) || !usd(o['currency.name'])) continue;
    const m = at(day, n); m.orders += o.fact_price != null && o.fact_price !== '' ? (+o.fact_price || 0) + (+o.total_return_price || 0) : +o.total_price || 0; m.orders_n++; // exact: total_price is rounded to cents
  }
  for (const p of Array.isArray(data?.pays) ? data.pays : []) {
    const day = String(p?.created_date || '').slice(0, 10), n = who(p), t = +p.type;
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !n || !usd(p['currency.name'])) continue;
    if (t === 1) { const m = at(day, n); m.paid += +p.amount || 0; m.paid_n++; } else if (t === 3 && !Array.isArray(data?.returns)) at(day, n).returns += +p.amount || 0;
  }
  // returns: the list sales/order_return by its responsible agent (equals LINKO's order_return_fact per agent; the type-3
  // credits are booked under another user for some returns — Qahramonjon 4 527 vs LINKO 6 123 on 02.12)
  for (const x of Array.isArray(data?.returns) ? data.returns : []) {
    const day = String(x?.created_date || '').slice(0, 10), n = nn([x?.['responsible_agent.first_name'], x?.['responsible_agent.second_name']].filter(Boolean).join(' '));
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !n || dead(x.status) || !usd(x['currency.name'])) continue;
    at(day, n).returns += +x.total_price || 0;
  }
  for (const m of out.values()) { m.orders = r2(m.orders); m.paid = r2(m.paid); m.returns = r2(m.returns); }
  return out;
}
// the LINKO block of a field_days row / field_routes stats with the money taken from the lists (plan, done, rejections stay)
export function withMoney(stats: any, m: DayMoney | undefined, src: { from: string; at: string }): any {
  const z = m || { orders: 0, orders_n: 0, paid: 0, paid_n: 0, returns: 0 };
  return { ...(stats || {}), orders: z.orders, orders_n: z.orders_n, paid: z.paid, paid_n: z.paid_n, returns: z.returns, money_src: 'lists', money_at: src.at };
}

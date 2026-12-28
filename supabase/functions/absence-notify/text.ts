// The texts of absence-notify and the rule «asked the day before». The same rule: disc.js DS.inTime, me.js inTime.
export type Req = { agent: string; type: string; from: string; to: string; time?: string; note?: string };
const RU: Record<string, string> = { leave: 'не выйдет на работу', half: 'полдня', late: 'придёт позже', sick: 'болеет', family: 'семейные обстоятельства', trip: 'командировка', other: 'другая причина' };
const UZ: Record<string, string> = { leave: 'ishga chiqmaslik', half: 'yarim kun', late: 'kechikish', sick: 'kasallik', family: 'oilaviy sabab', trip: 'xizmat safari', other: 'boshqa sabab' };
const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
const days = (q: Req) => (q.from === q.to ? dm(q.from) : `${dm(q.from)}–${dm(q.to)}`);
const note = (q: Req) => String(q.note || '').slice(0, 300);

export function inTime(at: string, from: string, by: string): boolean {
  const t = new Date(Date.parse(at) + 5 * 3600e3).toISOString(), eve = new Date(Date.parse(from + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
  return t.slice(0, 10) < eve || (t.slice(0, 10) === eve && t.slice(11, 16) <= (by || '23:59'));
}
// a payload written by the agent's page: only what the CRM will accept too
export const valid = (q: Req): boolean => Object.hasOwn(RU, String(q?.type)) && [q.from, q.to].every(d => /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && !Number.isNaN(Date.parse(d))) && q.to >= q.from && (q.type !== 'late' || /^([01]\d|2[0-3]):[0-5]\d$/.test(String(q.time)));

// the manager may give a time to a request for the whole day, or another time: the answer names what he allowed
export const withTime = (q: Req, time: unknown): Req => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time ?? '')) && q.from === q.to ? { ...q, type: 'late', time: String(time) } : q);

export const toManager = (q: Req, early: boolean) => `${early ? '🙋' : '⚠️'} ${q.agent} ${early ? 'отпрашивается заранее' : 'предупреждает, не заранее'}\n${days(q)}: ${RU[q.type]}${q.type === 'late' ? `, выйдет на работу к ${q.time}` : ''}\nПричина: ${note(q)}\n\n${early ? 'Без вашего ответа это не разрешение.' : 'Штраф остаётся, пока вы его не снимете.'}`;
export function toAgent(q: Req, st: string, early: boolean, by: string): string {
  const head = st === 'ok' ? (early ? '✅ Rahbar ruxsat berdi' : '✅ Sabab qabul qilindi, jarima yoʻq') : st === 'no' ? '❌ Ruxsat berilmadi. Ishga oʻz vaqtida chiqing' : '👁 Rahbar ogohlantirildi, lekin jarima qoladi';
  return `${head}\n${days(q)}: ${UZ[q.type]}\nSabab: ${note(q)}${st === 'ok' && q.type === 'late' ? `\n⏰ Soat ${q.time} gacha birinchi mijozda boʻling: undan keyin har daqiqa uchun jarima.` : ''}${st === 'seen' ? `\nRuxsatni bir kun oldin${by ? `, soat ${by} gacha,` : ''} soʻrash kerak.` : ''}`;
}

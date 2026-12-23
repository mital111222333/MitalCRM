// Lateness by GPS (disc.js): when an agent really left home, and what is fined. Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ext = {};
const ctx = {
  window: {}, console, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, location: { hash: '' },
  document: { createElement: () => ({}), head: { append() {} }, querySelector: () => null },
  CRMLocal: { ext: () => ext, ready: null, touch() {}, autoTouch() {}, engine: {} },
  LX: { agentName: n => n, d: () => [], st: () => null, has: () => true },
  UI: { localDate: ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; } },
  INBOX_HANDLERS: {}, EXT_PAGES: {},
};
vm.createContext(ctx);
const DS = vm.runInContext(readFileSync(new URL('../disc.js', import.meta.url), 'utf8') + '\n;DS', ctx);

const DAY = '2026-11-25', iso = h => new Date(`${DAY}T${h}:00+05:00`).toISOString();
const st = (a, b, m = 0, o = {}) => ({ a: iso(a), b: iso(b), lat: 40.38 + m / 111200, lon: 71.78, planned: false, out: [], ...o }); // m — metres from home
const row = (stops, last = '18:00', o = {}) => ({ day: DAY, agent_name: 'A', first_at: null, last_at: iso(last), stops, ...o });
const left = r => { const t = DS.leave(r); return t ? DS.hmT(t) : null; };

test('left home once', () => assert.equal(left(row([st('00:10', '08:52'), st('09:20', '09:50', 6000)])), '08:52'));
test('a short trip with a return home is not leaving', () => assert.equal(left(row([st('00:28', '08:01'), st('08:10', '08:54', 27), st('08:59', '09:17', 1556)])), '08:54'));
test('a stop away on the short trip changes nothing', () => assert.equal(left(row([st('00:10', '07:37'), st('07:59', '08:04', 462), st('08:09', '08:16', 50), st('08:28', '08:39', 943)])), '08:16'));
test('moving the car near the house is not leaving', () => assert.equal(left(row([st('00:21', '08:40'), st('08:41', '08:58', 195), st('09:16', '10:03', 8800)])), '08:58'));
test('home after a client, or after a long drive, is a return from work', () => {
  assert.equal(left(row([st('00:10', '08:30'), st('08:40', '08:50', 900, { planned: true }), st('09:00', '09:30', 10)])), '08:30');
  assert.equal(left(row([st('00:10', '08:30'), st('10:30', '11:00', 10)])), '08:30');
});
test('the car has not left', () => {
  assert.equal(left(row([st('00:32', '15:29')], '00:30')), null);
  assert.equal(left(row([st('00:32', '15:29')], '00:30', { last_at: null })), null);
});
test('no night stop: the first drive of the day', () => assert.equal(left(row([st('09:20', '09:50', 6000)], '18:00', { first_at: iso('08:49') })), '08:49'));

test('the fine: LINKO before gpsFrom, GPS from it on', () => {
  Object.assign(ext, { disc: { start: '08:45', fine: 1000, gpsFrom: DAY, days: {
    '2026-11-24': { A: { first: '08:40', last: '', plan: 5, done: 1, rej: 0, gps: '09:00' } },
    [DAY]: { A: { first: '08:40', last: '', plan: 5, done: 1, rej: 0 }, B: { first: '', last: '', plan: 0, done: 0, rej: 0 } },
  } } });
  const x = () => ext.disc.days[DAY].A;
  assert.equal(DS.late('2026-11-24', 'A', ext.disc.days['2026-11-24'].A), 0);
  DS.applyGps([row([st('00:10', '09:00'), st('09:20', '09:50', 6000)])]);
  assert.equal(x().gps, '09:00'); assert.equal(DS.late(DAY, 'A', x()), 15); assert.equal(DS.cell(DAY, 'A').code, 'О15');
  DS.applyGps([row([st('00:10', '08:45'), st('09:20', '09:50', 6000)])]);
  assert.equal(DS.late(DAY, 'A', x()), 0); // 08:45 sharp is in time
  ext.disc.abs = { [DAY]: { A: 'sick' } }; x().gps = '09:30';
  assert.equal(DS.late(DAY, 'A', x()), 0); ext.disc.abs = {};
  x().gps = '-'; // the tracker shows no drive on a past day: LINKO, marked
  assert.equal(DS.begin(DAY, 'A', x()).t, '08:40'); assert.equal(DS.begin(DAY, 'A', x()).warn, true);
});

test('Sunday is a day off: no fine, a worked Sunday stays a day at work, a mark by hand is stronger', () => {
  const SU = '2026-12-20', MO = '2026-12-21', x = () => ({ first: '14:13', last: '14:13', plan: 3, done: 1 });
  Object.assign(ext.disc, { start: '08:45', gpsFrom: '2026-12-19', abs: {}, free: {}, days: { '2026-12-13': { A: x() }, [SU]: { A: x(), B: { first: '', last: '', plan: 4, done: 0 } }, [MO]: { A: x() } } });
  const c = DS.cell(SU, 'A'); assert.deepEqual([c.code, c.late, c.early, c.worked], ['В', 0, 0, 1]);
  const b = DS.cell(SU, 'B'); assert.deepEqual([b.code, b.worked, b.auto], ['В', 0, false]);
  assert.equal(DS.cell(MO, 'A').code, 'О328'); assert.equal(DS.late('2026-12-13', 'A', x()), 328); // a weekday; a Sunday of the period before stays as it was
  const r = DS.sheet('2026-12').rows.find(v => v.agent === 'A'); assert.deepEqual([r.lateMin, r.worked, r.vac], [328, 2, 0]);
  ext.disc.abs = { [SU]: { A: 'off' } }; assert.equal(DS.cell(SU, 'A').worked, 0); assert.equal(DS.sheet('2026-12').rows.find(v => v.agent === 'A').vac, 1);
  ext.disc.abs = {};
});

test('today the car still at home: an early LINKO mark does not count', () => {
  const t0 = ctx.UI.localDate(Date.now()), x = { first: '08:40', gps: '-', plan: 5 };
  ext.disc.gpsFrom = '2026-11-25'; ext.disc.days[t0] = { A: x };
  const b = DS.begin(t0, 'A', x); assert.equal(b.t, ''); assert.equal(b.src, 'gps');
});

test('the old auto-loader is silenced from the day before the GPS rule, the new one is not', () => {
  ext.disc.gpsFrom = ctx.UI.localDate(Date.now() + 864e5);
  const r = DS.rules(); assert.equal(r.notify, false); assert.equal(r.tell, true);
  ext.disc.gpsFrom = ''; assert.equal(DS.rules().notify, true);
});

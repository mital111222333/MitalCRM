// «Отпроситься»: asked the day before or only a notice, an agreed later start, a decision taken back. Run: node --test tests/absence.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as T from '../supabase/functions/absence-notify/text.ts';

const ext = {}, sent = [], told = [];
let viaBot = true;
const localDate = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ctx = {
  window: {}, console: { ...console, warn() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, location: { hash: '' }, esc: s => s, toast() {},
  document: { createElement: () => ({}), head: { append() {} }, querySelector: () => null },
  CRMLocal: { ext: () => ext, ready: null, touch() {}, autoTouch() {}, engine: {} },
  LX: { agentName: n => n, d: () => [], st: () => null, has: () => true, n: v => Number(v) || 0 },
  UI: { localDate, fmt0: String, dateRu: d => d.split('-').reverse().join('.') }, INBOX_HANDLERS: {}, EXT_PAGES: {},
  AUTH: { sb: { functions: { invoke: async (n, o) => { sent.push(o.body); return { data: { told: viaBot } }; } } } },
  TG: { send: async (ch, t) => told.push(t) },
};
vm.createContext(ctx);
const DS = vm.runInContext(readFileSync(new URL('../disc.js', import.meta.url), 'utf8') + '\n;DS', ctx);
const take = ctx.INBOX_HANDLERS.absreq;
const WE = '2026-12-23', TH = '2026-12-24'; // Wednesday, Thursday
const x = gps => ({ first: gps, last: '18:00', plan: 5, done: 4, rej: 0, gps });
const ask = (o, uid = 'u1') => take({ uid, agent: 'A', type: 'late', time: '10:30', from: TH, to: TH, note: 'врач', at: '2026-12-23T14:00:00Z', ...o });
beforeEach(() => { for (const k in ext) delete ext[k]; sent.length = told.length = 0; viaBot = true; ext.tg = { token: 't', chats: { A: { id: 1 } } }; ext.disc = { start: '08:45', end: '18:00', fine: 1000, gpsFrom: '2026-12-19', days: { [TH]: { A: x('10:45') } } }; });

test('the day before until 21:00 Tashkent is a request; later or the same day — a notice', () => {
  const at = (t, by) => [DS.inTime(t, TH, by), T.inTime(t, TH, by ?? '21:00')];
  assert.deepEqual(at('2026-12-23T15:59:00Z', '21:00'), [true, true]); // 20:59
  assert.deepEqual(at('2026-12-23T16:01:00Z', '21:00'), [false, false]); // 21:01
  assert.deepEqual(at('2026-12-23T18:50:00Z', ''), [true, true]); // 23:50, «до полуночи»
  assert.deepEqual(at('2026-12-23T19:10:00Z', ''), [false, false]); // 00:10 of the day itself
  assert.deepEqual(at('2026-12-24T03:00:00Z', '21:00'), [false, false]); // 08:00
  assert.deepEqual(at('2026-12-22T18:59:00Z', '21:00'), [true, true]); // two days before, any hour
});
test('an agreed start: only the minutes after it are fined, everywhere the same', async () => {
  assert.equal(ask(), true); assert.equal(DS.late(TH, 'A', ext.disc.days[TH].A), 120); // no answer yet — an ordinary day
  await DS.decide('u1', 'ok');
  assert.equal(DS.late(TH, 'A', ext.disc.days[TH].A), 15); assert.equal(DS.cell(TH, 'A').code, 'О15');
  const m = () => { ctx.LX.st = () => ({ from: '2026-12-16', to: TH }); return DS.model().rows.find(r => r.agent === 'A'); };
  assert.deepEqual([m().late, m().lateMin, m().fine], [1, 15, 15000]); assert.equal(DS.sheet('2026-12').rows[0].lateMin, 15);
  ext.disc.days[TH].A = x('10:20'); assert.equal(DS.cell(TH, 'A').code, 'Я'); assert.deepEqual([m().late, m().fine], [0, 0]);
  assert.match(DS.cell(TH, 'A').tip, /врач/); assert.equal(DS.late(WE, 'A', x('10:45')), 120); // another day is not touched
  assert.equal(DS.late(TH, 'B', x('10:45')), 120); // nor another agent
});
test('refused and «the fine stays» keep the fine', async () => {
  ask({ at: '2026-12-24T03:00:00Z' }); assert.equal(ext.disc.req.u1.adv, false);
  for (const st of ['seen', 'no']) { await DS.decide('u1', st); assert.equal(DS.late(TH, 'A', ext.disc.days[TH].A), 120); }
});
test('a day off: marked when allowed; taking it back removes only its own mark', async () => {
  ask({ type: 'leave', from: WE, to: TH, at: '2026-12-22T10:00:00Z' }); assert.equal(DS.status(TH, 'A'), '');
  await DS.decide('u1', 'ok'); assert.deepEqual([DS.status(WE, 'A'), DS.status(TH, 'A')], ['leave', 'leave']); assert.equal(DS.late(TH, 'A', ext.disc.days[TH].A), 0);
  DS.setStatus('A', WE, WE, 'sick'); await DS.decide('u1', 'no');
  assert.deepEqual([DS.status(WE, 'A'), DS.status(TH, 'A')], ['sick', '']);
});
test('auto-невыход waits as much longer as agreed', async () => {
  const t0 = localDate(Date.now()), day = new Date(t0 + 'T12:00:00').getDay(), real = DS.nowMin; if (day === 0) return;
  ext.disc.days[t0] = { A: { first: '', last: '', plan: 5, done: 0, rej: 0 } }; ext.disc.sunFrom = '';
  ask({ from: t0, to: t0, time: '11:45', at: '2026-12-01T10:00:00Z' }); DS.nowMin = () => 13 * 60;
  assert.equal(DS.eff(t0, 'A').st, 'absent'); await DS.decide('u1', 'ok'); assert.equal(DS.eff(t0, 'A').st, '');
  assert.equal(DS.rules().marks[t0].A, 'late'); assert.equal(ext.disc.abs[t0], undefined); // only the auto-loader's file has it
  DS.nowMin = () => 15 * 60; assert.equal(DS.eff(t0, 'A').st, 'absent'); DS.nowMin = real;
});
test('bad requests are not taken', () => {
  for (const o of [{ time: '' }, { time: '25:00' }, { type: 'off' }, { from: 'x' }, { type: 'leave', to: '2027-12-24' }, { at: 'x' }]) assert.equal(ask(o), false, JSON.stringify(o));
  assert.equal(ask({ to: '2026-12-30' }), true); assert.equal(ext.disc.req.u1.to, TH); // lateness is one day
  assert.equal(ask(), false); // the same request twice
});
test('the answer: the assistant bot, and the CRM bot only when it could not', async () => {
  ask(); await DS.decide('u1', 'ok'); assert.equal(sent[0].uid, 'u1'); assert.equal(sent[0].st, 'ok'); assert.equal(told.length, 0);
  viaBot = false; await DS.decide('u1', 'no'); assert.equal(told.length, 1); assert.match(told[0], /Отказано/);
});
test('Telegram texts', () => {
  const q = { agent: 'A', type: 'late', time: '10:30', from: TH, to: TH, note: 'врач' };
  assert.match(T.toManager(q, true), /заранее[^]*24\.12: опоздает, выедет в 10:30[^]*врач/); assert.match(T.toManager(q, false), /не заранее[^]*Штраф остаётся/);
  assert.match(T.toAgent(q, 'ok', true, '21:00'), /ruxsat berdi[^]*10:30/); assert.match(T.toAgent(q, 'seen', false, '21:00'), /jarima qoladi[^]*21:00/);
  assert.equal(T.valid(q), true); assert.equal(T.valid({ ...q, time: '<b>' }), false); assert.equal(T.valid({ ...q, type: 'constructor' }), false);
});

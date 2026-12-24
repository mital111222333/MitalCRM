// Joining the data of two devices (merge.js). Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const ctx = {}; ctx.window = ctx; vm.runInNewContext(readFileSync(new URL('../merge.js', import.meta.url), 'utf8'), ctx);
const M = ctx.MERGE, js = v => JSON.parse(JSON.stringify(v));
const st = (ext = {}, more = {}) => ({ v: 1, seq: {}, wh: { list: [], uploads: [], min: {}, settings: {}, ...more.wh }, ag: { clients: {}, uploads: [], tasks: [], akb: 'paid', ...more.ag }, ext });
const run = (b, m, t, o) => js(M.states(b, m, t, o));

test('changes of both sides are joined; deleted stays deleted, changed beats deleted', () => {
  const b = st({ notes: { a: 1, b: 1, c: 1 }, p: { x: 1 } }), m = st({ notes: { a: 2, c: 1 }, p: { x: 5 } }), t = st({ notes: { a: 1, b: 1, d: 4 }, p: { x: 1 } });
  const r = run(b, m, t); assert.deepEqual(r.ext.notes, { a: 2, d: 4 }); assert.equal(r.ext.p.x, 5);
  assert.equal(run(b, st({ notes: { a: 1, b: 9, c: 1 } }), st({ notes: { a: 1, c: 1 } })).ext.notes.b, 9);
  assert.deepEqual(b.ext.notes, { a: 1, b: 1, c: 1 });
});
test('without the common version nothing is deleted and the cloud wins a single value', () => {
  const r = run(null, st({ inst: { days: 30, orders: { 1: { ok: '2026-12-23' } } } }), st({ inst: { days: 45, orders: { 2: { ok: '2026-12-23' } } } }));
  assert.deepEqual(Object.keys(r.ext.inst.orders), ['1', '2']); assert.equal(r.ext.inst.days, 45);
});
test('one invoice is one record: fields of two different agreements are never mixed', () => {
  const b = st({ inst: { orders: { 1: { ok: '2026-12-20', disc: 10 } } } }), m = st({ inst: { orders: { 1: { at: '2026-12-24T09:00:00Z', disc: 30, sum: 70 } } } }), t = st({ inst: { orders: { 1: { at: '2026-12-24T10:00:00Z', disc: 20, plan: [{ d: 'x', s: 80 }] } } } });
  assert.deepEqual(run(b, m, t, { mineWins: true }).ext.inst.orders[1], t.ext.inst.orders[1]); assert.deepEqual(run(b, t, m).ext.inst.orders[1], t.ext.inst.orders[1]);
});
test('a long contract: the plan by months is one value, repeated sums stay', () => {
  const k = (plan, title) => st({ inst: { contracts: [{ id: 'k1', plan, title }] } });
  const r = run(k([100, 100, 200], 'A'), k([100, 100, 300], 'A'), k([100, 100, 200], 'B')); assert.deepEqual(r.ext.inst.contracts, [{ id: 'k1', plan: [100, 100, 300], title: 'B' }]);
});
test('two new tasks with the same number both stay; the balance of a day is not doubled', () => {
  const T = (id, client) => ({ id, client, created: 'd', kind: 'k', text: '' }), U = (id, at, sold) => ({ id, taken_at: '2026-12-24', period_from: 'f', period_to: 't', uploaded_at: at, sold });
  const r = run(st(), st({}, { ag: { tasks: [T(1, 'A')], uploads: [U(5, '2026-12-24T10', 1)] } }), st({}, { ag: { tasks: [T(1, 'B')], uploads: [U(5, '2026-12-24T11', 2)] } }));
  assert.deepEqual(r.ag.tasks.map(x => [x.id, x.client]), [[1, 'B'], [2, 'A']]); assert.deepEqual(r.ag.uploads.map(u => u.sold), [2]);
});
test('uploads of different days with one number: both stay under different numbers', () => {
  const W = (id, day) => ({ id, warehouse: 'F', taken_at: day, uploaded_at: day }), r = run(st(), st({}, { wh: { uploads: [W(3, 'd1')] } }), st({}, { wh: { uploads: [W(3, 'd2')] } }));
  assert.equal(new Set(r.wh.uploads.map(u => u.id)).size, 2); assert.equal(r.wh.uploads.length, 2);
});
test('the keys: an old copy does not bring an old bot key back, my new key stays, a missing one is not erased', () => {
  const s = token => st({ tg: { token, on: 1 } });
  assert.equal(run(null, s('old'), s('new'), { mineWins: true }).ext.tg.token, 'new');
  assert.equal(run(st({ tg: { on: 1 } }), s('mine'), s('was'), { mineWins: true, baseSecrets: { tg: { token: 'was' } } }).ext.tg.token, 'mine');
  assert.equal(run(st({ tg: { on: 1 } }), s('mine'), s(undefined)).ext.tg.token, 'mine');
});
test('stock counts: the same count standing twice is not dropped, the later count is last in the list', () => {
  const s = (id, at, st) => ({ id, at, status: st }), W = subs => st({ wcount: { subs } });
  const r = run(null, W([s('a', '1', 'new'), s('a', '1', 'ok'), s('b', '2', 'new')]), W([s('a', '1', 'new'), s('a', '1', 'ok'), s('c', '3', 'new')]));
  assert.deepEqual(r.ext.wcount.subs.map(x => x.id + x.status), ['anew', 'aok', 'bnew', 'cnew']);
});
test('graft keeps the objects an open page holds', () => {
  const old = { o: { 1: { a: 1 }, 2: {} }, l: [{ id: 1, v: 1 }] }, o = old.o, rec = old.l[0];
  M.graft(old, { o: { 1: { a: 2 }, 3: { b: 1 } }, l: [{ id: 2 }, { id: 1, v: 5 }] });
  assert.equal(old.o, o); assert.deepEqual(js(old), { o: { 1: { a: 2 }, 3: { b: 1 } }, l: [{ id: 2 }, { id: 1, v: 5 }] }); assert.equal(old.l[1], rec);
});

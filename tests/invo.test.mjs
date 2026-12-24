// The sums of one-time contracts (invo.js, card.js). Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), js = v => JSON.parse(JSON.stringify(v));
const n = v => Number(v) || 0;
function crm(orders, lines, LO = []) {
  const cfg = { orders, contracts: [], clients: {}, days: 30, parts: 4, form: { std: 10, signers: [] } };
  const ctx = { console, setTimeout, clearTimeout, EXT_PAGES: {}, addEventListener() {}, location: { hash: '' }, MutationObserver: class { observe() {} }, document: { addEventListener() {}, documentElement: {}, getElementById: () => null, querySelectorAll: () => [] }, INST: { cfg: () => cfg, changed() {} }, CRMLocal: { ext: () => ({}), touch() {} }, UI: { localDate: () => '2026-12-24' },
    LX: { model: () => ({ lines }), ordX: null, d: k => (k === 'orders' ? LO : []), n, norm: s => String(s).toLowerCase(), dead: () => false, clientAgent: () => 'A', person: () => 'A', has: () => true } };
  ctx.window = ctx; vm.createContext(ctx);
  ctx.INVO = vm.runInContext(read('invo.js') + '\n;INVO', ctx); ctx.INVO.auto = () => {}; ctx.CARD = vm.runInContext(read('card.js') + '\n;CARD', ctx);
  return ctx;
}
const LO = (id, total, disc) => ({ id, status: 3, total_price: total, discount_price: disc, total_return_price: 0, 'client.name': 'C', 'currency.name': 'USD', created_date: '2026-12-23T10:00' });
const L = (order, product, qty, sum) => ({ order, product, qty, ret: 0, sum, bonus: false });
const total = (I, r) => Math.round(I.rowsOf(r).reduce((a, g) => a + g.sum, 0) * 100) / 100;

test('№5589: the discount is taken once, whether LINKO has it or not', () => {
  const x = { ok: '2026-12-23', d0: 0, disc: 30, sum: 180.09, spec: true, plan: [{ d: '2026-12-24', s: 180.09 }], snap: { c: 'C', a: 'A', d: '2026-12-23', s: 180.09, s0: 257.28 } };
  const before = crm({ 5589: x }, [L(5589, 'ATF', 4, 129.36), L(5589, 'GB', 4, 127.92)], [LO(5589, 257.28, 0)]).INVO, a = before.find('5589');
  assert.equal(a.s, 180.09); assert.equal(total(before, a), 180.09);
  const after = crm({ 5589: x }, [L(5589, 'ATF', 4, 90.552), L(5589, 'GB', 4, 89.544)], [LO(5589, 180.1, 77.184)]).INVO, b = after.find('5589');
  assert.equal(b.s, 180.09); assert.equal(total(after, b), 180.09); assert.equal(Math.round(after.rowsOf(b)[0].list * 100) / 100, 32.34);
  assert.equal(Math.round(after.rowsOf(b, 10)[0].price * 1000) / 1000, 29.106); // another discount is counted from the price list
});
test('№5556: the office typed the agreed prices in LINKO without a discount', () => {
  const x = { ok: '2026-12-22', d0: 15, disc: 20, sum: 228.03, snap: { c: 'C', a: 'A', d: '2026-12-22', s: 228.03, s0: 232.08 } }, I = crm({ 5556: x }, [L(5556, 'Oil', 4, 228.04)], [LO(5556, 228.04, 0)]).INVO;
  assert.equal(total(I, I.find('5556')), 228.04);
});
test('the same after the period is over, from the goods kept with the contract', () => {
  const x = { ok: '2026-12-01', spec: true, d0: 10, disc: 25, sum: 77.16, snap: { c: 'C', a: 'A', d: '2026-12-01', s: 77.16, s0: 92.58, l: [{ product: 'Oil', qty: 2, sum: 77.16 }] } }, I = crm({ 5459: x }, []).INVO;
  assert.equal(total(I, I.find('5459')), 77.16);
});
test('a 40% discount of LINKO is 40%, not 33.3%', () => { assert.equal(Math.round(crm({}, []).INVO.discount(LO(1, 2399.76, 1599.84)).pct * 10) / 10, 40); });
test('the schedule always gives the sum to pay', () => {
  const I = crm({}, []).INVO, sum = p => Math.round(p.reduce((a, x) => a + x.s, 0) * 100) / 100, P = (...s) => s.map((v, i) => ({ d: '2026-12-2' + i, s: v }));
  assert.equal(sum(I.stdPlan('2026-12-23', 100.01)), 100.01); assert.equal(sum(I.stdPlan('2026-12-23', 0.03)), 0.03);
  assert.deepEqual(js(I.fitPlan(P(50, 50), 120)).map(p => p.s), [50, 70]); assert.deepEqual(js(I.fitPlan(P(50, 50, 50), 80)).map(p => p.s), [50, 30]);
});
test('saving keeps every field, and an old agreement is never cleaned away', () => {
  const O = { 1: { ok: '2026-01-10', days: 60, snap: { d: '2026-01-10' } }, 2: { ok: '2026-01-10', disc: 10, spec: false, snap: { d: '2026-01-10' } } }, I = crm(O, [L(5589, 'ATF', 4, 257.28)], [LO(5589, 257.28, 0)]).INVO;
  I.save(I.find('5589'), { disc: 30, sum: 180.09, cond: 'НАХТГА', spec: true, plan: [{ d: '2026-12-24', s: 180.09 }] });
  const r = I.find('5589'); assert.equal(r.s, 180.09); assert.equal(r.x.cond, 'НАХТГА'); assert.equal(r.x.snap.s0, 257.28); assert.ok(r.x.at); assert.ok(O[1]); assert.equal(O[2], undefined);
});
test('the client card counts with the agreed sum, as the reminders do', () => {
  const C = crm({ 1: { sum: 180, snap: { s0: 257 } }, 2: { free: '1' } }, []).CARD, r = C.calc({ name: 'C', k: 'c', debt: 357, orders: [{ id: '1', d: '2026-12-20', s: 257 }, { id: '2', d: '2026-12-21', s: 100 }] });
  assert.equal(r.byId['1'].s, 180); assert.equal(r.byId['1'].left, 180); assert.equal(r.byId['1'].s0, 257); assert.equal(r.byId['2'].left, 0); assert.equal(r.old, 0);
  // an invoice older than the period, whose discount LINKO already has: nothing is taken off twice
  const old = o => C.calc({ name: 'C', k: 'c', debt: 180, orders: [{ id: '1', d: '2026-11-20', s: 180, fromLoader: true }], ...o }).byId['1'];
  assert.equal(old({ cut: 0 }).left, 180); assert.equal(old({ cut: 77, debt: 257 }).left, 180);
});

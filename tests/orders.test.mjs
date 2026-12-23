// «Заказы по дням»: old orders are shown before their goods (lx.js). Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const jobs = JSON.parse(readFileSync(new URL('../linko-jobs.json', import.meta.url), 'utf8'));
const N = 1216, asked = [], broken = new Set();
const order = id => ({ id, created_date: '2026-10-28T11:33:42', status: id === 7 ? 4 : 3, total_price: '10', fact_price: '8', total_return_price: '2', currency: { name: 'USD' }, client: { name: 'К' + id }, user: { first_name: 'A' } });
const item = id => ({ order_id: id, product_id: 1, product_name: 'Масло', amount: '3', return_amount: '1', price: '4', is_bonus: false, currency: { name: 'USD' }, order_created_date: '2026-10-28' });
const LIVE = { key: () => 'k', async api(path) {
  asked.push(path);
  if (broken.has(path)) { broken.delete(path); throw new Error('LINKO не ответил за 20 с'); }
  const one = path.match(/[?&]order=(\d+)/); if (one) return { count: 1, next: null, results: [item(+one[1])] };
  const page = +path.match(/[?&]page=(\d+)/)[1], from = (page - 1) * 500, ids = Array.from({ length: Math.max(0, Math.min(500, N - from)) }, (_, i) => from + i + 1);
  return { count: N, next: from + 500 < N ? 'next' : null, results: ids.map(path.startsWith('sales/order_product/') ? item : order) };
} };
const ctx = { window: {}, console, LIVE, setTimeout, clearTimeout, location: { hash: '' }, document: { getElementById: () => null },
  fetch: async () => ({ json: async () => jobs }), CRMLocal: { ext: () => ({}), engine: { getState: () => ({ ag: { clients: {}, uploads: [] }, wh: { uploads: [] } }) } } };
ctx.window = ctx; vm.createContext(ctx);
const LX = vm.runInContext(readFileSync(new URL('../lx.js', import.meta.url), 'utf8') + '\n;LX', ctx);
LX.model = () => ({ cur: 'USD' });
const load = () => { asked.length = 0; return LX.fetchOrds('2015-01-01', '2026-12-15'); };

test('the orders come whole and without waiting for the goods', async () => {
  const X = await load();
  assert.equal(X.ords.length, N - 1); // №7 is cancelled
  assert.equal(new Set(X.ords.map(o => o.id)).size, N - 1);
  assert.equal(X.ords[0].sum, 10);
  assert.equal(asked.filter(p => p.includes('order_product')).length, 0);
});
test('one found invoice asks LINKO only for its own goods, once', async () => {
  const X = await load(); asked.length = 0;
  await LX.needGoods(X, [500]);
  assert.equal(asked.length, 1);
  assert.equal(X.lines.length, 1); assert.equal(X.lines[0].order, 500); assert.equal(X.lines[0].sum, 8);
  assert.equal(LX.needGoods(X, [500]), null);
});
test('many orders: all the goods, none twice', async () => {
  const X = await load();
  await LX.needGoods(X, [500]); await LX.needGoods(X, X.ords.map(o => o.id));
  assert.equal(X.lines.length, N - 1); assert.equal(X.all, true);
});
test('one order and the whole list at the same time: no goods twice', async () => {
  const X = await load(), rows = [item(500)];
  LX.addGoods(X, X.ords.map(o => item(o.id))); LX.addGoods(X, rows, [500]);
  assert.equal(X.lines.length, N - 1);
});
test('an answer LINKO missed is asked for again; two misses are told, not hidden', async () => {
  const X = await load(), path = 'sales/order_product/?order=500&page=1&page_size=500';
  broken.add(path); await LX.needGoods(X, [500]);
  assert.equal(X.lines.length, 1); assert.equal(X.gerr, undefined);
  const api = LIVE.api; LIVE.api = async () => { throw new Error('нет связи с LINKO'); };
  await LX.needGoods(X, [501]); LIVE.api = api;
  assert.match(X.gerr, /нет связи/); assert.equal(LX.hasGoods(X, 501), false); assert.equal(X.few, false);
});

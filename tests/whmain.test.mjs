// The Tashkent warehouse: a LINKO section (linko-jobs.json "warehouse") becomes a stock upload (LINKO.stock in up.js),
// and what lies there never hides a shortage in the branches (engine low). Run: node --test tests/*.test.mjs   All data is synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const JOBS = JSON.parse(read('linko-jobs.json')), job = JOBS.find(j => j.id === 'whmain');

function app() {
  const ctx = { TextDecoder, TextEncoder, DecompressionStream, Blob, Response, File, URL, URLSearchParams, console, setTimeout, addEventListener() {}, location: { origin: 'http://x', pathname: '/', hash: '' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, fetch: async () => ({ json: async () => JOBS }) };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(read('engine.bundle.js'), ctx);
  const engine = (ctx.CRMEngine || ctx.window.CRMEngine).createEngine(); ctx.engine = engine;
  ctx.CRMLocal = { engine, ready: Promise.resolve(), touch() {}, ext: () => engine.getState().ext };
  ctx.UI = { localDate: ms => new Date(ms + 5 * 36e5).toISOString().slice(0, 10), rawUpload: async (url, f) => (await engine.request('POST', url, { raw: new Uint8Array(await f.arrayBuffer()) })).json };
  vm.runInContext(read('lx.js') + '\n' + read('up.js') + '\n;window.LINKO = LINKO; window.LX = LX;', ctx);
  return { ctx, engine, ups: () => engine.getState().wh.uploads.filter(u => u.warehouse === 'Ташкент') };
}
const row = (art, balance, reserved) => ({ title: 'Масло ' + art, vendor_code: art, 'type.name': 'Моторное масло', 'brand.brand': 'LIMAN OIL', balance, in_way: 0, reserved, available: balance - reserved });
const T = (d, h = 10) => new Date(Date.now() - d * 864e5 - h * 6e4).toISOString();
const put = (e, wh, date, rows) => e.request('POST', `/api/wh/upload?warehouse=${encodeURIComponent(wh)}&date=${date}&file=a.csv`, { raw: new TextEncoder().encode(['Продукт;Aртикул;Всего товаров;Зарезервированный;Доступный', ...rows.map(r => [r.title, r.vendor_code, r.balance, r.reserved, r.available].join(';'))].join('\n')) });

test('the section asks LINKO for the stock (склад), not for a branch', () => { assert.equal(job.warehouse, 'Ташкент'); assert.match(job.path, /[?&]stock=1(&|$)/); assert.ok(!/branch=/.test(job.path)); });
test('rows become one upload with total, reserve and what is available; fractions are kept', async () => {
  const a = app(), at = T(0);
  assert.equal(await a.ctx.LINKO.stock({ whmain: [row('A', 100, 30), row('B', 68.75, 0)] }, at), true);
  const u = a.ups(); assert.equal(u.length, 1); assert.deepEqual([u[0].total, u[0].reserved, u[0].available, u[0].snap_at], [168.75, 30, 138.75, at]);
  assert.equal(await a.ctx.LINKO.stock({ whmain: [row('A', 1, 0)] }, at), false); assert.equal(a.ups()[0].total, 168.75); // the same answer again
  await a.ctx.LINKO.stock({ whmain: [row('A', 90, 30)] }, new Date(Date.parse(at) + 3e5).toISOString()); assert.equal(a.ups().at(-1).available, 60); // a newer one replaces it
});
test('no answer, an empty answer or zeros only never wipe the stock', async () => {
  const a = app(); await a.ctx.LINKO.stock({ whmain: [row('A', 100, 0)] }, T(0));
  const later = new Date(Date.now()).toISOString();
  for (const d of [undefined, {}, { whmain: [] }, { whmain: [row('A', 0, 0)] }]) assert.equal(await a.ctx.LINKO.stock(d, later), false);
  assert.equal(a.ups()[0].available, 100);
});
test('the section is not kept a second time among the LINKO sections', async () => {
  const a = app(); await a.ctx.LX.load(); a.ctx.LX.importFast({ at: T(0), from: '2026-12-16', to: '2026-12-24', data: { whmain: [row('A', 1, 0)], pays: [] } });
  assert.deepEqual(Object.keys(a.engine.getState().ext.lx.d), ['pays']);
});
test('goods in Tashkent do not hide a shortage in the branches', async () => {
  const a = app(), e = a.engine, d1 = T(10).slice(0, 10), d2 = T(1).slice(0, 10);
  await put(e, 'Фергана', d1, [row('A', 10, 0), row('B', 5, 0)]); await put(e, 'Фергана', d2, [row('A', 0, 0), row('B', 4, 4)]);
  const before = (await e.request('GET', '/api/wh/low', {})).json;
  await a.ctx.LINKO.stock({ whmain: [row('A', 5000, 0), row('B', 700, 0), row('C', 9, 0)] }, T(0));
  const low = (await e.request('GET', '/api/wh/low', {})).json, it = x => low.items.find(i => i.art === x);
  assert.equal(it('A').status, 'out'); assert.equal(it('B').status, 'blocked'); assert.equal(it('C'), undefined);
  assert.equal(it('A').move_from.wh, 'Ташкент'); assert.deepEqual({ ...low.counts }, { ...before.counts });
  for (const x of ['A', 'B']) assert.equal(it(x).rate, before.items.find(i => i.art === x).rate);
});

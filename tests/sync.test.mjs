// Several devices on one workspace (cloud.js + static-api.js + disc.js): a mark in the attendance sheet is never lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const SRC = process.env.OLD ? process.env.OLD + '/' : '';
const read = f => (SRC ? readFileSync(SRC + f, 'utf8') : src(f));
const wait = ms => new Promise(r => setTimeout(r, ms));
const clone = v => JSON.parse(JSON.stringify(v));

// the database: one workspaces row (compare-and-set by version) and the version files; hold — a pause inside a request
function server() {
  const S = { row: null, files: {}, holdUp: null, holdDown: null };
  const q = () => {
    const f = {}; let op = 'select', meta = null;
    const run = async () => {
      if (op === 'update') { if (S.row && S.row.version === f.version) { S.row = { ...S.row, ...meta }; return { data: [{ version: S.row.version }] }; } return { data: [] }; }
      if (op === 'insert') { S.row = { ...meta }; return { data: [{ version: meta.version }] }; }
      return { data: S.row ? { ...S.row } : null };
    };
    const o = { select: () => o, eq: (k, v) => { f[k] = v; return o; }, update: m => { op = 'update'; meta = m; return o; }, insert: m => { op = 'insert'; meta = m; return o; }, maybeSingle: run, then: (a, b) => run().then(a, b) };
    return o;
  };
  const st = {
    upload: async (p, blob, { upsert }) => { const b = await blob.arrayBuffer(); if (S.holdUp) await S.holdUp(); if (S.files[p] && !upsert) return { error: { message: 'already exists' } }; S.files[p] = b; return {}; },
    download: async p => { if (S.holdDown) await S.holdDown(); return S.files[p] ? { data: new Blob([S.files[p]]) } : { error: { message: 'none' } }; },
    copy: async () => ({}), list: async () => ({ data: [] }), remove: async () => ({}),
  };
  const gps = { select: () => gps, not: () => gps, gte: () => gps, order: async () => ({ data: [] }) };
  // the keys (workspace_secrets); keysDown — how many requests in a row the connection drops
  const keys = {
    select: () => ({ eq: () => ({ maybeSingle: async () => (S.keysDown > 0 && S.keysDown-- ? { data: null, error: { message: 'Failed to fetch' } } : { data: S.keys ? { data: clone(S.keys) } : null }) }) }),
    upsert: async v => { S.keys = clone(v.data); return {}; },
  };
  S.sb = { from: t => (t === 'workspaces' ? q() : t === 'field_days' ? gps : keys), storage: { from: () => st } };
  return S;
}
// one open page; ls — the browser's localStorage (shared by its tabs)
async function page(S, ls = new Map()) {
  let state = { wh: { uploads: [1] }, ag: { uploads: [], clients: {}, tasks: [] }, ext: { disc: { days: {} } } }, onChange;
  const el = () => ({ style: {}, setAttribute() {}, append() {}, appendChild() {}, querySelector: () => null, remove() {}, set innerHTML(v) {}, classList: { add() {}, remove() {} } });
  const ctx = {
    console, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 3000) / 20).unref?.(), clearTimeout, setInterval: () => 0, Blob, Response, CompressionStream, DecompressionStream, TextEncoder, TextDecoder, URL, CustomEvent: class {}, Event: class {}, MutationObserver: class { observe() {} },
    navigator: { userAgent: 'x', platform: 'x' }, location: { hash: '', origin: 'http://x', href: 'http://x/', pathname: '/' }, addEventListener() {}, dispatchEvent() {},
    localStorage: { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) },
    document: { ...el(), hidden: false, createElement: el, getElementById: () => el(), querySelector: () => null, addEventListener() {}, dispatchEvent() {}, body: el(), head: el(), documentElement: el() },
    indexedDB: { open(name) {
      const r = {}, disk = ls.disk && (ls.disk[name] ||= {}); // ls.disk — the browser's own storage, kept between openings of the page
      setTimeout(() => { r.result = { transaction: () => { const tx = { objectStore: () => ({ get: k => { const g = {}; setTimeout(() => { if (disk && k in disk) g.result = structuredClone(disk[k]); g.onsuccess?.(); }); return g; }, put(v, k) { if (disk) disk[k] = structuredClone(v); setTimeout(() => tx.oncomplete()); } }) }; return tx; } }; r.onsuccess(); });
      return r; } },
    fetch: async () => ({ ok: false }), toast() {}, esc: s => s, INBOX_HANDLERS: {}, EXT_PAGES: {},
    LX: { agentName: n => n, d: () => [], st: () => null, has: () => false },
    UI: { dateRu: d => d, localDate: ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; } },
    CRMEngine: { createEngine: o => { onChange = o.onChange; if (ls.disk && o.state) state = clone(o.state); return { getState: () => state, importState: x => { state = clone(x); onChange(); }, summary: () => ({ wh: 1, ag: 0, tasks: 0 }) }; } },
    AUTH: { sb: S.sb, profile: { id: 'me', role: 'admin' } },
  };
  ctx.window = ctx; ctx.window.fetch = ctx.fetch; ls.set('crm_ws_owner', 'me');
  vm.createContext(ctx);
  if (!SRC) vm.runInContext(read('merge.js'), ctx);
  vm.runInContext(read('static-api.js'), ctx);
  if (ls.disk?.['mital-crm']?.v1) await wait(30);
  else if (S.row) state = JSON.parse(await new Response(new Blob([S.files[`me/v${S.row.version}.json.gz`]]).stream().pipeThrough(new DecompressionStream('gzip'))).text()).state;
  if (S.row && !ls.disk?.['mital-crm']?.v1) ls.set('crm_cloud_sha', 'sb' + S.row.version);
  vm.runInContext(read('cloud.js'), ctx); vm.runInContext(read('disc.js') + '\n;window.DS=DS;', ctx);
  await wait(60);
  return { ctx, DS: ctx.DS, CLOUD: ctx.CLOUD, abs: () => clone(ctx.CRMLocal.ext().disc.abs || {}), auto: () => { ctx.CRMLocal.ext().tick = Math.random(); ctx.CRMLocal.autoTouch(); } };
}
const cloudAbs = async S => JSON.parse(await new Response(new Blob([S.files[`me/v${S.row.version}.json.gz`]]).stream().pipeThrough(new DecompressionStream('gzip'))).text()).state.ext.disc.abs || {};
const D = '2026-12-20', A = 'Agent';

test('a mark made while a save is on its way is sent after it', async () => {
  const S = server(), a = await page(S);
  let go; S.holdUp = () => new Promise(r => { go = r; });
  a.auto(); await wait(250); assert.ok(go, 'the upload has started');
  a.DS.setStatus(A, D, D, 'off'); await wait(60); S.holdUp = null; go(); await wait(600);
  assert.equal((await cloudAbs(S))[D]?.[A], 'off');
});
test('two devices save at once: the mark stays on both and in the cloud, nothing is asked', async () => {
  const S = server(), a = await page(S); a.auto(); await wait(400);
  const b = await page(S);
  a.DS.setStatus(A, D, D, 'off'); b.auto(); b.DS.setStatus(A, '2026-12-21', '2026-12-21', 'sick', 'flu'); await wait(900);
  await a.CLOUD.sync({ quiet: true }); await b.CLOUD.sync({ quiet: true }); await wait(400);
  for (const x of [await cloudAbs(S), a.abs(), b.abs()]) { assert.equal(x[D]?.[A], 'off'); assert.equal(x['2026-12-21']?.[A], 'sick'); }
  assert.notEqual(a.CLOUD.status().status, 'conflict'); assert.notEqual(b.CLOUD.status().status, 'conflict');
});
test('a mark made while the version of another device is loading', async () => {
  const S = server(), a = await page(S); a.auto(); await wait(400);
  const b = await page(S); b.auto(); await wait(400);
  let go; S.holdDown = () => new Promise(r => { go = r; });
  const p = a.CLOUD.sync({ quiet: true }); await wait(40); assert.ok(go, 'the download has started');
  a.DS.setStatus(A, D, D, 'sick'); await wait(60); S.holdDown = null; go(); await p; await wait(900);
  assert.equal(a.abs()[D]?.[A], 'sick'); assert.equal((await cloudAbs(S))[D]?.[A], 'sick');
});
test('an old tab of the same browser does not send its old data over the new', async () => {
  const S = server(), ls = new Map(), a = await page(S, ls); a.auto(); await wait(400);
  const b = await page(S, ls);
  a.DS.setStatus(A, D, D, 'off'); await wait(500); b.auto(); await wait(700);
  assert.equal((await cloudAbs(S))[D]?.[A], 'off'); assert.equal(b.abs()[D]?.[A], 'off');
});
test('the later mark wins, a removed mark stays removed', async () => {
  const S = server(), a = await page(S); a.DS.setStatus(A, D, D, 'off'); await wait(500);
  const b = await page(S); await wait(20);
  b.DS.setStatus(A, D, D, ''); await wait(500); a.auto(); await wait(900);
  assert.equal(a.abs()[D]?.[A], undefined); assert.equal((await cloudAbs(S))[D]?.[A], undefined);
});

// ---------- the keys (Telegram bot token…) ----------
const withBot = async () => {
  const S = server(), A = await page(S);
  A.ctx.CRMLocal.ext().tg = { token: 'T', chats: { A: { id: 1 } } }; A.ctx.CRMLocal.touch(); await wait(400);
  assert.equal(S.keys.tg.token, 'T');
  return { S, A };
};
for (const n of [1, 3]) test(`the connection drops while the keys are read (${n}×): the bot stays connected`, async () => {
  const { S, A } = await withBot();
  const B = await page(S); // the other device is open
  A.auto(); await wait(400); // a new version in the cloud
  S.keysDown = n;
  await B.CLOUD.sync(); await wait(300); await B.CLOUD.sync(); await wait(300);
  B.ctx.CRMLocal.ext().x = 1; B.ctx.CRMLocal.touch(); await wait(500);
  assert.equal(S.keysDown, 0);
  assert.equal(S.keys.tg?.token, 'T');
});
test('a device that has no key does not erase it; switching the bot off still works', async () => {
  const { S, A } = await withBot();
  delete A.ctx.CRMLocal.ext().tg.token; A.ctx.CRMLocal.touch(); await wait(500);
  assert.equal(S.keys.tg.token, 'T');
  A.ctx.CRMLocal.ext().tg.token = ''; A.ctx.CRMLocal.touch(); await wait(500);
  assert.equal(S.keys.tg.token, '');
});

// ---------- agents' requests («Отпроситься») ----------
test('a request taken on one device survives the version of another; the later decision wins', async () => {
  const S = server(), a = await page(S); a.auto(); await wait(400);
  const b = await page(S), day = new Date(Date.now() + 864e5).toISOString().slice(0, 10), req = p => p.ctx.CRMLocal.ext().disc.req?.r1;
  a.ctx.INBOX_HANDLERS.absreq({ uid: 'r1', agent: A, type: 'leave', from: day, to: day, note: 'x', at: new Date().toISOString() }); b.auto(); await wait(900);
  await a.CLOUD.sync({ quiet: true }); await b.CLOUD.sync({ quiet: true }); await wait(400);
  assert.equal(req(a)?.st, 'new'); assert.equal(req(b)?.st, 'new');
  a.DS.decide('r1', 'ok'); await wait(30); b.DS.decide('r1', 'no'); await wait(900);
  await a.CLOUD.sync({ quiet: true }); await b.CLOUD.sync({ quiet: true }); await wait(400);
  assert.equal(req(a).st, 'no'); assert.equal(req(b).st, 'no'); assert.equal(a.abs()[day]?.[A], undefined);
});

// ---------- contracts of invoices («Накладные»): 24.12.2026 an older copy of another browser replaced №5583, №5585 and №5589 ----------
const inst = p => (p.ctx.CRMLocal.ext().inst ||= { orders: {}, contracts: [] });
const deal = (p, id, v) => { inst(p).orders[id] = { ok: '2026-12-23', at: new Date().toISOString(), ...v }; p.ctx.CRMLocal.touch(); };
const cloudInst = async S => JSON.parse(await new Response(new Blob([S.files[`me/v${S.row.version}.json.gz`]]).stream().pipeThrough(new DecompressionStream('gzip'))).text()).state.ext.inst;
test('№5589: a browser with an older copy and its own unsent change does not remove the contract, nothing is asked', async () => {
  const S = server(), edge = await page(S); deal(edge, 5007, { disc: 10 }); await wait(400);
  const ls = new Map(), ya = await page(S, ls);
  deal(edge, 5589, { disc: 30, sum: 180.09, cond: 'НАХТГА' }); await wait(500);
  deal(ya, 5600, { disc: 5 }); await wait(900); await edge.CLOUD.sync({ quiet: true }); await wait(300);
  assert.notEqual(ya.CLOUD.status().status, 'conflict');
  for (const o of [(await cloudInst(S)).orders, inst(edge).orders, inst(ya).orders]) { assert.equal(o[5589]?.sum, 180.09); assert.equal(o[5589].cond, 'НАХТГА'); assert.equal(o[5600]?.disc, 5); assert.equal(o[5007].disc, 10); }
});
test('the first start after the update: an old copy with unsent changes, the common version is not known — nothing newer is lost', async () => {
  const S = server(), edge = await page(S), I = inst(edge); I.days = 30; deal(edge, 5007, { disc: 10, at: undefined, ok: '2026-11-16' }); await wait(500);
  const old = JSON.parse(JSON.stringify(edge.ctx.CRMLocal.engine.getState())), v = S.row.version; old.ext.inst.orders[5600] = { ok: '2026-12-23', disc: 5 };
  inst(edge).days = 45; deal(edge, 5007, { disc: 25 }); deal(edge, 5589, { disc: 30, sum: 180.09 }); await wait(500);
  const ls = new Map([['crm_cloud_sha', 'sb' + v], ['crm_cloud_dirty', '1']]); ls.disk = { 'mital-crm': { v1: old } }; // what the browser holds from the previous version of the CRM
  const ya = await page(S, ls); await wait(900); const c = await cloudInst(S);
  for (const i of [c, inst(ya)]) { assert.equal(i.orders[5589]?.sum, 180.09); assert.equal(i.orders[5007].disc, 25); assert.equal(i.orders[5600]?.disc, 5); assert.equal(i.days, 45); }
});
test('the same invoice on two devices: the later one wins; an edit made while LINKO data loads is kept', async () => {
  const S = server(), a = await page(S); deal(a, 1, { disc: 10 }); await wait(400); const b = await page(S);
  deal(a, 1, { disc: 20, at: '2026-12-24T10:00:00Z' }); await wait(500);
  let go; const job = b.CLOUD.auto(() => new Promise(r => { go = r; })); deal(b, 1, { disc: 30, at: '2026-12-24T11:00:00Z' }); deal(b, 2, { disc: 7 }); await wait(700); go(); await job; await wait(700);
  const o = (await cloudInst(S)).orders; assert.equal(o[1].disc, 30); assert.equal(o[2].disc, 7);
});
test('a click on a page drawn before the data was replaced is not lost', async () => {
  const S = server(), a = await page(S); deal(a, 1, { disc: 10 }); await wait(400); const b = await page(S), c = inst(b);
  deal(a, 2, { disc: 5 }); await wait(400); await b.CLOUD.sync({ quiet: true });
  c.orders[1].stored = '2026-12-24'; b.ctx.CRMLocal.touch(); await wait(600);
  const o = (await cloudInst(S)).orders; assert.equal(o[1].stored, '2026-12-24'); assert.equal(o[2].disc, 5);
});
test('№5589 as it happened: a browser closed with an unsent change is opened the next morning — both contracts stay, an old deletion too', async () => {
  const S = server(), edge = await page(S); deal(edge, 1, { disc: 10 }); deal(edge, 5007, { disc: 10, at: '2026-12-22T10:00:00Z' }); await wait(500);
  const ls = new Map(); ls.disk = {}; const ya = await page(S, ls); deal(ya, 77, { disc: 3 }); await wait(500); // it works, then the net is gone and it is closed
  const push = S.sb; S.sb.from = (f => t => { if (S.off) throw new Error('Failed to fetch'); return f(t); })(push.from);
  await edge.CLOUD.sync({ quiet: true }); await wait(200);
  S.off = true; deal(ya, 5600, { disc: 5 }); await wait(500); ya.ctx.AUTH.sb = null; S.off = false;
  delete inst(edge).orders[77]; deal(edge, 5007, { disc: 25 }); deal(edge, 5589, { disc: 30, sum: 180.09, cond: 'НАХТГА' }); await wait(600);
  const again = await page(S, ls); await wait(900); const o = (await cloudInst(S)).orders;
  assert.notEqual(again.CLOUD.status().status, 'conflict');
  assert.equal(o[5589]?.cond, 'НАХТГА'); assert.equal(o[5600]?.disc, 5); assert.equal(o[5007].disc, 25); assert.equal(o[77], undefined);
  assert.equal(inst(again).orders[5589].sum, 180.09);
});

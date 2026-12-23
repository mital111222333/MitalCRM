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
    indexedDB: { open() { const r = {}; setTimeout(() => { r.result = { transaction: () => { const tx = { objectStore: () => ({ get: () => { const g = {}; setTimeout(() => g.onsuccess()); return g; }, put() { setTimeout(() => tx.oncomplete()); } }) }; return tx; } }; r.onsuccess(); }); return r; } },
    fetch: async () => ({ ok: false }), toast() {}, esc: s => s, INBOX_HANDLERS: {}, EXT_PAGES: {},
    LX: { agentName: n => n, d: () => [], st: () => null, has: () => false },
    UI: { dateRu: d => d, localDate: ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; } },
    CRMEngine: { createEngine: o => { onChange = o.onChange; return { getState: () => state, importState: x => { state = clone(x); onChange(); }, summary: () => ({ wh: 1, ag: 0, tasks: 0 }) }; } },
    AUTH: { sb: S.sb, profile: { id: 'me', role: 'admin' } },
  };
  ctx.window = ctx; ctx.window.fetch = ctx.fetch; ls.set('crm_ws_owner', 'me');
  vm.createContext(ctx);
  vm.runInContext(read('static-api.js'), ctx);
  if (S.row) state = JSON.parse(await new Response(new Blob([S.files[`me/v${S.row.version}.json.gz`]]).stream().pipeThrough(new DecompressionStream('gzip'))).text()).state;
  if (S.row) ls.set('crm_cloud_sha', 'sb' + S.row.version);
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

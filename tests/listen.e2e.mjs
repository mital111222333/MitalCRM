// A voice message is never cut: new data arrives (crm:adopted → live.js redraws the page) while the owner listens, pauses halfway or waits
// for the next voice; new reports do not move the cards. The database is a stub, nothing real is touched.
//   npm i playwright-core && node tests/listen.e2e.mjs        (ROOT=<folder> checks another copy of the CRM)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright-core'); } catch { pw = require(process.env.PLAYWRIGHT || 'playwright'); }
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const ROOT = process.env.ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname).slice(1) || 'index.html');
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(8782);

// a silent recording of the given length
const wav = sec => { const n = 8000 * sec, b = Buffer.alloc(44 + n, 128); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b; };
const today = new Date().toISOString().slice(0, 10), at = new Date().toISOString();
const rep = (id, state) => ({ id, agent: 'Азиз', user_id: 'u-a1', day: today, client: 'Магазин ' + id, crm_client: null, planned: true, started_at: at, ended_at: at, minutes: 20, facts: {}, data: { summary: 'Разговор '.repeat(60) }, transcript: '', agent_ok_at: at, owner_state: state, owner_note: '', voices: [{ t: '05:28', sec: 60 }, { t: '05:30', sec: 60 }] });
const DB = { profiles: [{ id: 'u-admin', login: 'a', full_name: 'Админ', role: 'admin', supervisor_id: null, region_id: null, is_active: true, linko_name: null }],
  team_visit_reports: [rep(1, 'new'), ...[2, 3, 4, 5, 6].map(i => rep(i, 'ok'))], team_shifts: [], client_prices: [] };
const STUB = `(() => { const DB = window.__DB = ${JSON.stringify(DB)};
  const q = t => { const f = []; let one = false, rg = null; const b = {
    eq(k, v) { f.push(r => r[k] === v); return b; }, in(k, v) { f.push(r => v.includes(r[k])); return b; }, range(a, z) { rg = [a, z + 1]; return b; }, maybeSingle() { one = true; return b; }, single() { one = true; return b; },
    then(res, rej) { if (window.__down) return Promise.resolve({ data: null, error: { message: 'offline' } }).then(res, rej); let rows = (DB[t] || []).filter(r => f.every(fn => fn(r))); if (rg) rows = rows.slice(...rg); return Promise.resolve({ data: one ? rows[0] || null : rows, error: null }).then(res, rej); } };
    const p = new Proxy(b, { get: (o, k) => (k in o ? o[k] : () => p) }); for (const k of ['eq', 'in', 'range', 'maybeSingle', 'single']) { const fn = b[k]; b[k] = (...a) => { fn(...a); return p; }; } return p; };
  const session = { user: { id: 'u-admin' }, access_token: 'jwt' };
  window.supabase = { createClient: () => ({ supabaseUrl: 'https://stub.supabase.co', from: q, rpc: async () => ({ data: [], error: null }),
    auth: { getSession: async () => ({ data: { session } }), signOut: async () => ({}), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    storage: { from: () => ({ download: async () => ({ error: { message: 'none' } }), upload: async () => ({ error: null }), list: async () => ({ data: [] }), remove: async () => ({}), copy: async () => ({}) }) },
    functions: { invoke: async () => ({ data: { ok: true }, error: null }) } }) }; })();`;

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok -', m); else { fails++; console.log('NOT OK -', m); } };
const browser = await pw.chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
// a fresh browser profile per scenario: the three run side by side
async function open() {
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })).newPage(), S = { slow: 0 };
page.on('pageerror', e => errors.push(String(e.message)));
await page.route(/fonts\.googleapis|fonts\.gstatic|telegram\.org|cdnjs\.cloudflare|api\.github\.com|linko\.uz/, r => r.fulfill({ status: 404, body: '' }));
await page.route(/supabase\.co/, async r => { if (!/act=voice/.test(r.request().url())) return r.fulfill({ status: 404, body: '' });
  await new Promise(x => setTimeout(x, S.slow)); return r.fulfill({ contentType: 'audio/wav', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: wav(60) }); });
await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase/, r => r.fulfill({ contentType: 'text/javascript', body: STUB }));
await page.addInitScript(() => { try { localStorage.setItem('token', 'sb'); } catch { /* none */ } });
// new data came in: the page is redrawn by the 5-second check once 8 s have passed since the last click
const news = async (ms = 16000) => { await page.evaluate(() => dispatchEvent(new Event('crm:adopted'))); await page.waitForTimeout(ms); };
const voice = () => page.evaluate(() => { const a = window.__a; return { on: a.isConnected, t: a.currentTime, paused: a.paused }; });

const start = async () => {
await page.goto('http://localhost:8782/index.html#/field'); await page.waitForTimeout(2500);
await page.evaluate(() => { AD.EVERY = 2000; location.hash = '#/agentday'; });
await page.click('[data-tab="done"]'); await page.waitForSelector('#adBody [data-rpv]');
};
await start(); return { page, news, voice, S };
}

// 1. listening
async function listen() {
const { page, news, voice } = await open();
await page.click('#adBody [data-rpv]'); await page.waitForSelector('#adBody audio');
await page.evaluate(() => { window.__a = document.querySelector('#adBody audio'); });
await news(); let v = await voice();
ok(v.on && !v.paused && v.t > 14, `the voice plays on when new data comes (${v.t.toFixed(1)} s)`);
// 2. paused halfway
if (v.on) { await page.evaluate(() => __a.pause()); const t = (await voice()).t; await news(); v = await voice(); ok(v.on && v.t === t, 'a paused voice keeps its place'); }
}
// 3. reading: the scroll stays, the cards are not rebuilt; a new report waits behind the button
async function read() {
const { page, news } = await open();
await page.evaluate(() => { window.__card = document.querySelectorAll('#adBody .ad-c')[2]; __card.scrollIntoView(); window.__y = scrollY; __DB.team_visit_reports.unshift({ ...__DB.team_visit_reports[0], id: 77 }); });
await news();
const r = await page.evaluate(() => ({ same: __card.isConnected, y: scrollY - __y, n: document.querySelector('[data-tab="ok"] small').textContent, b: document.querySelector('#adShow')?.textContent || '' }));
ok(r.same, 'the cards are not rebuilt while you read'); ok(r.n === '2' && /\(1\)/.test(r.b), `a new report is announced (${r.n}, «${r.b}»)`);
if (r.b) { await page.evaluate(() => { window.__down = true; }); await page.waitForTimeout(3000); ok(await page.evaluate(() => __card.isConnected && !document.querySelector('.kb-warn')), 'no connection: the page stays'); await page.evaluate(() => { window.__down = false; });
  await page.click('#adShow'); ok(await page.$$eval('#adBody .ad-c', l => l.length) === 2, 'the button shows the new reports'); }
}
// 4. a page that live.js does redraw: held while a voice plays or downloads, redrawn after it
async function other() {
const { page, news, voice, S } = await open();
await page.evaluate(() => { location.hash = '#/rivals'; }); await page.waitForTimeout(1500);
await page.evaluate(() => { const b = document.createElement('button'); b.dataset.rpv = 'vr:1:0'; b.id = 'tv'; b.textContent = 'voice'; document.getElementById('page').prepend(b); });
S.slow = 14000; await page.click('#tv'); await news(13000); ok(await page.$('#tv') || await page.$('#page audio'), 'the page waits while a voice downloads');
await page.waitForTimeout(3000); await page.evaluate(() => { window.__a = document.querySelector('#page audio'); }); await page.waitForTimeout(10000);
if (await page.evaluate(() => !!__a)) { const v = await voice(); ok(v.on && !v.paused, 'and while it plays'); await page.evaluate(() => { __a.currentTime = 59.5; }); await page.waitForTimeout(9000); ok(!(await voice()).on, 'the page is redrawn when the voice has ended'); } else ok(false, 'the voice of the other page was cut');
}
await Promise.all([listen(), read(), other()]);
ok(!errors.length, 'no script errors: ' + errors.join(' | '));
await browser.close(); srv.close();
console.log(fails ? `FAILED: ${fails}` : 'all fine'); process.exit(fails ? 1 : 0);

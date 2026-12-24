// Stock counts (wcount.js): one person with two ids (Telegram + CRM login) is one store keeper; period 16–15; missed days count.
// And the auto-loader's reminders (autolinko.gs storesRemind_). Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
process.env.TZ = 'Asia/Tashkent';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-19T15:00:00+05:00'); // Saturday
class FDate extends Date { constructor(...a) { a.length ? super(...a) : super(NOW); } static now() { return NOW; } }
const ext = {}, sub = (who, name, warehouse, day, o = {}) => ({ id: day + who, who, name, warehouse, day, at: new Date(`${day}T09:30:00+05:00`).toISOString(), partial: false, status: 'ok', items: [{ art: 'a', name: 'A', linko: 5, now: 5, fact: o.bad ? 3 : 5 }], dec: {}, ...o });
const ctx = { window: {}, console, Date: FDate, setTimeout: () => 0, clearTimeout() {}, EXT_PAGES: {}, INBOX_HANDLERS: {}, CRMLocal: { ext: () => ext, touch() {}, engine: { getState: () => ({ wh: { uploads: [] } }) } },
  UI: { localDate: ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, dm: d => `${d.slice(8, 10)}.${d.slice(5, 7)}` } };
vm.createContext(ctx); const WC = vm.runInContext(read('wcount.js') + '\n;WC', ctx);
const J = x => JSON.parse(JSON.stringify(x));

test('the period is 16 → 15', () => {
  assert.deepEqual(J(WC.period('2026-12-19')), { from: '2026-12-16', to: '2027-01-15', name: '16.12 – 15.01' });
  assert.deepEqual(J(WC.period('2026-12-15')), { from: '2026-11-16', to: '2026-12-15', name: '16.11 – 15.12' });
  assert.equal(WC.period('2027-01-03').from, '2026-12-16'); assert.equal(WC.period('2026-12-19', -1).to, '2026-12-15');
});
test('Telegram and login of one man are one store keeper; the steady one is ahead of the one with a single count', () => {
  ext.wcount = { deadline: '10:00', stores: { 11: { name: 'Ислом Ходжа', wh: 'Наманган', on: true }, 22: { name: 'Склад Ф', wh: 'Фергана', on: true } }, logins: { sb_n: { name: 'Islomhoja', wh: 'Наманган' }, sb_f: { name: 'Muhammadjon', wh: 'Фергана' } },
    subs: [sub('11', 'Ислом Ходжа', 'Наманган', '2026-12-16'), sub('sb_n', 'Islomhoja', 'Наманган', '2026-12-17'), sub('sb_n', 'Islomhoja', 'Наманган', '2026-12-18', { bad: true }), sub('sb_f', 'Muhammadjon', 'Фергана', '2026-12-16')] };
  const P = J(WC.people()); assert.equal(P.length, 2); assert.deepEqual(P[0].whos, ['11', 'sb_n']); assert.deepEqual(P[1].whos, ['22', 'sb_f']);
  const n = WC.stats('sb_n'), same = WC.stats('11'), fe = WC.stats('sb_f');
  assert.deepEqual(J(n), J(same)); assert.equal(n.month.cnt, 3); assert.equal(n.month.missed, 1); assert.equal(n.month.need, 4); assert.equal(n.month.clean, 2);
  assert.equal(fe.month.missed, 3); assert.equal(n.rank, 1); assert.equal(fe.rank, 2); assert.equal(n.of, 2);
});
test('two men on one warehouse stay two', () => {
  ext.wcount = { stores: { 11: { name: 'Ахмад', wh: 'Фергана', on: true }, 12: { name: 'Ботир', wh: 'Фергана', on: true } }, logins: { sb_x: { name: 'Botir', wh: 'Фергана' } }, subs: [] };
  assert.deepEqual(J(WC.people()).map(k => k.whos), [['11'], ['12', 'sb_x']]);
});
test('a store keeper who never counts is last, with all days missed', () => {
  ext.wcount = { stores: {}, logins: { sb_f: { name: 'M', wh: 'Фергана' }, sb_n: { name: 'I', wh: 'Наманган' } }, subs: [sub('sb_n', 'I', 'Наманган', '2026-12-19')] };
  const f = WC.stats('sb_f'); assert.equal(f.month.cnt, 0); assert.equal(f.month.missed, 4); assert.equal(f.rank, 2);
});
test('«Сверить ещё раз» is answered from either id', () => {
  ext.wcount = { stores: { 11: { name: 'I', wh: 'Н', on: true } }, logins: { sb_n: { name: 'I', wh: 'Н' } }, subs: [sub('sb_n', 'I', 'Н', '2026-12-18')], again: { 11: '2026-12-18T10:00:00.000Z', sb_n: '2026-12-18T10:00:00.000Z' } };
  assert.ok(WC.asked(WC.person('11'))); ext.wcount.subs.push(sub('sb_n', 'I', 'Н', '2026-12-19')); assert.equal(WC.asked(WC.person('11')), null);
});

test('reminders: a count from the login counts; three calls a day; nobody is written to at an «sb_» id', () => {
  const gs = read('autolinko.gs'), body = gs.slice(gs.indexOf('function storesRemind_()'), gs.indexOf('function json_(o)'));
  const props = {}, sent = [], boss = []; let hm = '09:05';
  const c = { Date: FDate, CFG: { TZ: 'x', TG_BOT: 't' }, notify_: t => boss.push(t), ghRaw_: () => ({ code: 200, text: JSON.stringify({ remind: '09:00', deadline: '10:00', list: [{ who: '11', ids: ['11', 'sb_n'], name: 'И', warehouse: 'Наманган' }, { who: 'sb_f', ids: ['sb_f'], name: 'М', warehouse: 'Фергана' }, { who: '33', name: 'Старый', warehouse: 'Х' }] }) }),
    Utilities: { formatDate: (d, z, f) => (f === 'u' ? '6' : f === 'HH:mm' ? hm : '2026-12-19') }, UrlFetchApp: { fetch: (u, o) => sent.push(JSON.parse(o.payload).chat_id) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => ({ ...props }) }) } };
  vm.createContext(c); const run = t => { hm = t; sent.length = boss.length = 0; vm.runInContext('storesRemind_()', c); return [[...sent], boss.length]; }; vm.runInContext(body, c);
  props['cntdone_2026-12-19_sb_n'] = '{}';
  assert.deepEqual(run('09:05'), [['33'], 0]); assert.deepEqual(run('09:10'), [[], 0]);
  assert.deepEqual(run('10:00'), [['33'], 1]); assert.deepEqual(run('10:05'), [[], 0]);
  assert.deepEqual(run('12:00'), [['33'], 1]); assert.deepEqual(run('12:05'), [[], 0]);
});
test('the same count read from the inbox twice is one count', () => {
  ext.wcount = { deadline: '10:00', stores: {}, subs: [] }; const m = { who: '11', name: 'A', warehouse: 'W', at: '2026-12-19T04:30:00.000Z', items: [] };
  WC.apply(m); WC.apply({ ...m, again: false }); WC.apply({ ...m, at: '2026-12-19T05:30:00.000Z' }); assert.equal(ext.wcount.subs.length, 2);
});

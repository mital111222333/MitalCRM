// An answer given while the cabinets are being written still reaches the agent (agentcab.js publishDb). Run: node --test tests/cabinet-publish.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('two answers in a row: the last state is written', async () => {
  const wrote = [], tick = () => new Promise(r => setTimeout(r, 5)); let state = 'new';
  const q = t => { const o = { select: () => o, eq: () => o, upsert: async v => { await tick(); wrote.push(v.data.st); return {}; }, then: (a, b) => Promise.resolve({ data: t === 'profiles' ? [{ id: 'p', full_name: 'A', linko_name: 'A', is_active: true, supervisor_id: 'me' }] : [] }).then(a, b) }; return o; };
  const ctx = { console, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, document: { addEventListener() {}, createElement: () => ({}), head: { append() {} } }, addEventListener() {}, location: { hash: '' }, EXT_PAGES: {},
    AUTH: { sb: { from: q }, profile: { id: 'me', role: 'supervisor' } }, CRMLocal: { ext: () => ({}), ready: Promise.resolve(), request: async () => null }, REP: { load: async () => ({ agents: [{ agent: 'A' }] }) }, LX: { has: () => false } };
  ctx.window = ctx; vm.createContext(ctx);
  const AC = vm.runInContext(readFileSync(new URL('../agentcab.js', import.meta.url), 'utf8') + '\n;AC', ctx);
  AC.snapshot = async () => ({ st: state });
  const first = AC.publishDb({ force: true }); await tick(); state = 'ok'; await AC.publishDb({ force: true }); await first;
  for (let i = 0; i < 20 && wrote.at(-1) !== 'ok'; i++) await tick();
  assert.equal(wrote.at(-1), 'ok');
});

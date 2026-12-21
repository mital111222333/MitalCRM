// the warnings on the agents' reports (adcheck.js): taken from the real reports of 21.12.2026, clients' names changed
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const ADC = vm.runInNewContext(readFileSync(new URL('../adcheck.js', import.meta.url), 'utf8') + '\n;ADC', {});
const P = (brand, product, x = {}) => ({ brand, product, pack: '', per: 'pack', ours: false, buy: null, currency: 'USD', sell: null, sell_currency: 'USD', ...x });
const R = (transcript, prices = [], x = {}) => ({ id: 1, day: '2026-12-21', client: 'Shop A', crm_client: 'Shop A', owner_state: 'new', transcript, data: { prices }, ...x });
const K = (r, all) => JSON.parse(JSON.stringify(ADC.check(r, all).map(w => [w.k, w.brand || ''])));

test('report 526: Shell and Castrol are named with a price but not in the table; a diesel oil with SL', () => {
  const r = R("[14:14 🎤] U hozir Castrol bilan tushirib qo'yibdi, Shell arzonroq.\n[14:20 🎤] Castrol'ni 130 dan aytishdi.\n[14:21 🎤] Shell, Castrol 130 dollardan olibdi.\n[14:22 🎤] Mitanol diz elniy pozitsiyasini 10W-40 SL turini 150 dollardan sotyapti.\n[14:26 👆] Raqobatchi moyi ko'rinmadi (tugma)", [P('Mitanol', '10W-40 SL', { ours: true, sell: 150 })]);
  assert.deepEqual(K(r), [['lost', 'Castrol'], ['lost', 'Shell'], ['diesel', '']]);
  const t = ADC.check(r).map(w => w.text); assert.ok(t[0].includes('130') && t[0].includes('конкурентов нет'), t[0]);
  r.data.prices = [P('Mitanol', '10W-40 CI-4', { ours: true, sell: 150 }), P('Shell', '', { buy: 130 }), P('Castrol', '', { buy: 130 })]; assert.deepEqual(K(r), [], 'corrected');
});
test('report 524: the agent says it is another client; report 520: Cortex looks like Kortex', () => {
  const t = "[13:19 🎤 TUZATISH] Marg'ilon Shop B emas, Jumavoy. Men bu otchyotni Shop C ga berdim.";
  assert.deepEqual(K(R(t, [], { crm_client: "Marg'ilon Shop B" })), [['client', '']]); assert.deepEqual(K(R(t, [], { crm_client: 'Shop C' })), []);
  const c = R('[10:51 🎤] Cortex moyiga kuch berib sotyapti, $14.', [P('Cortex', '', { buy: 14 })]);
  assert.deepEqual(K(c), [['brand', '']]); assert.ok(ADC.check(c)[0].text.includes('Kortex'));
});
test('quiet: listed brands, a car, «yo\'q», a known unlisted brand, words of the bot, an already corrected report', () => {
  assert.deepEqual(K(R("[15:21 🎤] Hyundai XTeer 700 dan. Kixx sotarkanlar. Toyota keldi. Shell yo'q. 5W-30 bor", [P('Hyundai XTeer', 'масло'), P('Kixx', 'масло')])), []);
  assert.deepEqual(K(R('[10:00 ❓] Shell, Castrol narxi?', [])), []);
  assert.deepEqual(K(R('', [P('Ravshan Oil', '')])), [['brand', '']]); assert.deepEqual(K(R('', [P('Ravshan Oil', '')]), [{ ...P('Ravshan Oil', ''), status: 'ok', report_id: 9, day: '2026-12-01' }]), []);
  assert.deepEqual(K(R('[1 🎤] Shell 130', [], { owner_state: 'ok', data: { prices: [], owner_edit: {} } })), []);
  const moved = o => ADC.check({ client: 'Shop A', owner_state: 'new', transcript: '[1 ✍️] Tuzatish: Shop A emas', data: { owner_edit: o } }, []).length;
  assert.deepEqual([moved({}), moved({ client: { from: 'X', to: 'Shop A' } })], [1, 0]); // the owner has already moved it
  assert.deepEqual(K(R('[1 🎤] Mitanol dizel 10W-40', [P('Mitanol', '10W-40 SL/CF', { ours: true })])), [], 'CF is a diesel class');
  assert.deepEqual(K({ id: 1 }), []);
});
test('own and rival mixed up', () => {
  assert.deepEqual(K(R('', [P('Liman', '5W-30')])), [['brand', '']]); assert.deepEqual(K(R('', [P('Shell', '5W-30', { ours: true })])), [['brand', '']]); assert.deepEqual(K(R('', [P('Mitanol S-Force', '5W-30', { ours: true })])), []);
});
test('prices: against the last visit, against the other shops, the mark-up; other units and currencies are not compared', () => {
  const was = (client, buy, x = {}) => ({ ...P('Shell', '5W-30', { buy }), client, status: 'ok', report_id: 9, day: '2026-12-01', ...x }), now = (buy, x) => R('', [P('Shell', '5W-30', { buy, ...x })]);
  assert.deepEqual(K(now(20), [was('Shop A', 14)]), [['price', '']]); assert.ok(ADC.check(now(20), [was('Shop A', 14)])[0].text.includes('выше на 43%'));
  assert.deepEqual(K(now(16), [was('Shop A', 14)]), []); assert.deepEqual(K(now(20), [was('Shop B', 14)]), [], 'one other shop is not «usual»');
  assert.deepEqual(K(now(20), [was('Shop B', 14), was('Shop C', 13)]), [['price', '']]);
  assert.deepEqual(K(now(20), [was('Shop A', 14, { currency: 'UZS' }), was('Shop A', 5, { per: 'l' }), was('Shop A', 5, { status: 'new' }), was('Shop A', 5, { report_id: 1 }), was('Shop A', 5, { day: '2026-12-30' })]), []);
  assert.deepEqual(K(now(20, { sell: 15 })), [['price', '']]); assert.deepEqual(K(now(20, { sell: 60 })), [['price', '']]); assert.deepEqual(K(now(20, { sell: 30 })), []); assert.deepEqual(K(now(20, { sell: 15, sell_currency: 'UZS' })), []);
});

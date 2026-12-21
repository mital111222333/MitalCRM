// «Маршрут агента» (aroute.js): whose visit it is, what is overdue, the bot's phrases in Russian. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const A = new Function('window', fs.readFileSync(new URL('../aroute.js', import.meta.url), 'utf8') + ';return AROUTE;')({});

test('a GPS name finds its route client, never a wrong one', () => {
  const route = ['Kosonsoy Bobur Irvadon', "Farg'ona Muhammadjon Zakanal", 'Pop Ali Bozor', 'Pop Ali Yoli'];
  assert.equal(A.match('Bobur Irvadon', route), 'Kosonsoy Bobur Irvadon');
  assert.equal(A.match('Farg‘ona Muhammadjon', route, ["Farg'ona Muhammadjon"]), null); // another client of the base
  assert.equal(A.match('Pop Ali', route), null); // fits two
  assert.equal(A.match('Bobur', route), null); // one word is not enough
});
test('one debt is counted once, by the unpaid rest, never above the debt', () => {
  const cab = { clients: [{ name: 'X', debt: 650 }, { name: 'Y', debt: 0 }], cards: { X: { ord: [{ parts: [{ d: '2026-11-01', s: 400, u: 300 }, { d: '2026-12-30', s: 400, u: 400 }] }] } },
    cal: [{ client: 'X', d: '2026-11-01', s: 400, st: 'late', kind: 'spec' }, { client: 'X', d: '2026-12-15', s: 500, st: 'late', kind: 'prom' }, { client: 'Y', d: '2026-11-01', s: 9, st: 'late', kind: 'spec' }] };
  assert.deepEqual(A.dues(cab, 'X', '2026-12-21'), [{ d: '2026-11-01', s: 300, late: true }, { d: '2026-12-15', s: 200, late: true }, { d: '2026-12-30', s: 150, late: false }]);
  assert.deepEqual(A.dues(cab, 'Y', '2026-12-21'), []);
});
test('the phrases and the times of the morning message', () => {
  assert.equal(A.ru("97 kundan beri olmagan — zakaz so'rang"), 'не покупал 97 дн. — попросить заказ');
  assert.equal(A.ru("15.12 ga $1 200 to'lashni va'da qilgan"), 'обещал заплатить $1 200 15.12');
  assert.equal(A.ru('что-то своё'), 'что-то своё');
  const t = A.times("🗺 x\n\n1. 09:15 — Namangan Ali · 20 daq\n5. 12:25 — Kosonsoy Bobur 🆕 · 45 daq · qarz $553\n🍽 18:40 — tushlik");
  assert.equal(t.get('namangan ali'), '09:15'); assert.equal(t.get('kosonsoy bobur'), '12:25'); assert.equal(t.size, 2);
});

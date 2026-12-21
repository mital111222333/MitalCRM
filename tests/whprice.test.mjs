// Склад → Остатки (whprice.js): price-list prices by article, and which goods do not sell. Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const ctx = { UI: { fmt0: n => String(n) } }; vm.createContext(ctx);
const WHP = vm.runInContext(readFileSync(new URL('../whprice.js', import.meta.url), 'utf8') + '\n;WHP', ctx);
let id = 0; const up = (taken_at, rows, warehouse = 'Ф') => ({ id: ++id, warehouse, taken_at, rows: Object.entries(rows).map(([art, total]) => ({ art, total })) });

test('price by article, unknown goods have none', () => { assert.equal(WHP.of('LO001'), 28.73); assert.equal(WHP.of(' lo001 '), 28.73); assert.equal(WHP.of('Стенд'), null); assert.equal(WHP.of(undefined), null); });
test('idle, slow and new goods', () => {
  const f = WHP.flow([up('2026-10-01', { dead: 10, slow: 100, fast: 100, sold: 5 }), up('2026-11-10', { dead: 10, slow: 100, fast: 60, sold: 0 }), up('2026-11-30', { dead: 15, slow: 95, fast: 20, sold: 0 }), up('2026-12-20', { dead: 15, slow: 95, fast: 5, sold: 0, fresh: 80 }), up('2026-12-20', { dead: 1 }, 'Н')], 'Ф');
  assert.equal(f.get('dead').idle, 80); assert.ok(f.get('dead').never); // a delivery on top of old stock does not reset it
  assert.ok(WHP.is(f.get('dead'), 'd60') && WHP.is(f.get('dead'), 'd30') && WHP.is(f.get('dead'), 'slow'));
  assert.equal(f.get('slow').idle, 20); assert.ok(!WHP.is(f.get('slow'), 'd30') && WHP.is(f.get('slow'), 'slow'));
  assert.ok(!WHP.is(f.get('fast'), 'slow')); assert.equal(f.has('sold'), false);
  assert.equal(f.get('fresh').age, 0); for (const k of ['slow', 'd30', 'd60']) assert.ok(!WHP.is(f.get('fresh'), k));
  assert.ok(WHP.is(undefined, '') && !WHP.is(undefined, 'd30')); assert.equal(WHP.flow([], 'Ф').size, 0);
});
test('goods that ran out and came again start anew', () => {
  const f = WHP.flow([up('2026-10-01', { a: 5 }), up('2026-10-05', { a: 0 }), up('2026-12-10', { a: 5 }), up('2026-12-20', { a: 5 })], 'Ф').get('a');
  assert.equal(f.age, 10); assert.equal(f.idle, 10); assert.ok(f.never);
});

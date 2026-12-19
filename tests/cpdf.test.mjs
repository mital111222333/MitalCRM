// The contract PDF (cpdf.js): a valid file with two copies; the goods kept with a contract. Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const CPDF = vm.runInNewContext(read('cpdf.js') + '\n;CPDF', { TextEncoder, Uint8Array });
const img = { data: new Uint8Array([255, 216, 1, 2, 3, 255, 217]), w: 2154, h: 1500 };
const check = (bytes, pages, draws) => {
  const s = Buffer.from(bytes).toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4') && s.endsWith('%%EOF\n'));
  assert.equal(s.match(/\/Type \/Page\b(?!s)/g).length, pages); assert.equal(s.match(/\/Im Do/g).length, draws);
  const at = +s.match(/startxref\n(\d+)/)[1]; assert.ok(s.slice(at).startsWith('xref\n'));
  [...s.slice(at).matchAll(/(\d{10}) 00000 n/g)].forEach((m, i) => assert.ok(s.slice(+m[1]).startsWith(`${i + 1} 0 obj`), 'object ' + (i + 1)));
};
test('a one-time contract: one sheet, two copies; a long one: two sheets', () => { check(CPDF.build(img, CPDF.HALF), 1, 2); check(CPDF.build(img, CPDF.FULL), 2, 2); });

test('the goods stay with the contract when its period is not loaded any more', () => {
  const orders = { 7: { ok: '2026-12-19', snap: { c: 'A', s: 40 } } }; let lines = [{ order: 7, product: 'Oil', qty: 3, ret: 1, sum: 40, bonus: false }];
  const ctx = { window: {}, EXT_PAGES: {}, INST: { cfg: () => ({ orders }) }, LX: { model: () => ({ lines }), ordX: null } };
  const INVO = vm.runInNewContext(read('invo.js') + '\n;INVO', ctx);
  assert.equal(INVO.keep('7'), true); assert.equal(INVO.keep('7'), false);
  lines = []; const l = INVO.lines('7'); assert.equal(l.length, 1); assert.equal(INVO.qty(l[0]), 2); assert.equal(l[0].sum, 40);
  lines = [{ order: 7, product: 'Oil', qty: 3, ret: 3, sum: 0 }]; assert.equal(INVO.lines('7').length, 0); // all returned: not the old goods
});

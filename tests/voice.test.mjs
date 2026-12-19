// Voice count (voice.js): what the store keeper says → boxes and pieces, and the talk–listen session. Run: node --test tests/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../voice.js', import.meta.url), 'utf8');
const load = (win = {}, extra = {}) => { const ctx = { window: win, document: { hidden: false, addEventListener() {}, removeEventListener() {} }, navigator: {}, setTimeout, clearTimeout, Date, console, ...extra }; vm.createContext(ctx); vm.runInContext(src, ctx); return win.VOICE; };
const V = load();
const got = (t, pk = 4) => { const x = V.interpret(t, pk); return x && !x.err ? [x.b, x.p, x.total] : x && x.err ? x.err : null; };

test('boxes and pieces: 50 boxes of 4 and 3 pieces = 203', () => {
  assert.deepEqual(got('50 коробок 3 штуки'), [50, 3, 203]);
  assert.deepEqual(got('пятьдесят коробок и три штуки'), [50, 3, 203]);
  assert.deepEqual(got('52 коробки 3 штуки'), [52, 3, 211]);
  assert.deepEqual(got('3 штуки 52 коробки'), [52, 3, 211]);
  assert.deepEqual(got('50 2 коробки 3 штуки'), [52, 3, 211]);
  assert.deepEqual(got('сто двадцать пять коробок', 12), [125, null, 1500]);
  assert.deepEqual(got('тысяча пять штук', 1), [null, 1005, 1005]);
});
test('Uzbek, Latin and Cyrillic', () => {
  assert.deepEqual(got('ellik ikki quti uch dona'), [52, 3, 211]);
  assert.deepEqual(got("o'n ikki quti to'rt dona", 5), [12, 4, 64]);
  assert.deepEqual(got('эллик қути уч дона'), [50, 3, 203]);
  assert.deepEqual(got('yigirma ta uch dona'), [20, 3, 83]);
  assert.deepEqual(got('5 ta quti 3 ta'), [5, 3, 23]);
  assert.deepEqual(got('beshta quti'), [5, null, 20]);
});
test('one number: boxes for boxed goods, pieces for the rest', () => {
  assert.deepEqual(got('двенадцать'), [12, null, 48]);
  assert.deepEqual(got('12 штук'), [null, 12, 12]);
  assert.deepEqual(got('двенадцать', 1), [null, 12, 12]);
  for (const z of ['ноль', 'нет', 'yoq', '0']) assert.deepEqual(got(z), [null, 0, 0], z);
});
test('the name of the goods repeated aloud is not a count', () => {
  assert.deepEqual(got('митанол 5w30 5 литров 52 коробки 3 штуки'), [52, 3, 211]);
  assert.deepEqual(got('нет 5 коробок'), [5, null, 20]);
});
test('a doubtful phrase is asked again, never guessed', () => {
  assert.equal(got('5 коробок 6 коробок'), 'many');
  assert.equal(got('1 2 3'), 'many');
  assert.equal(got('5 коробок', 1), 'nobox');
  assert.equal(got('здравствуйте'), null);
});
test('commands', () => { for (const t of ['дальше', 'назад', 'повтори', 'keyingi', 'orqaga', 'qaytar']) assert.ok(V.isCmd(t), t); assert.ok(!V.isCmd('5 коробок')); });
test('names are read in full words', () => {
  assert.equal(V.sayable('MITANOL CLASSIC 5W-30 5L'), 'Митанол Классик 5 вэ 30, 5 литров');
  assert.equal(V.sayable('Golden Booster Red 10W-40 4L'), 'Голден Бустер Ред 10 вэ 40, 4 литра');
  assert.equal(V.sayable('ECO FILTER OF-00202E'), 'Эко фильтр о эф 202');
  assert.equal(V.sayable('Mitanol C12 RED 1.5L'), 'Митанол C12 Ред, 1,5 литра');
});

// ---------- the session on a fake phone ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
function phone({ talk = true, endDelay = 10 } = {}) {
  const P = { live: 0, max: 0, recs: [], said: [], heard: [], stopped: [], overlap: false };
  class SR {
    start() { if (this.run) throw new Error('InvalidState'); this.run = true; P.live++; P.max = Math.max(P.max, P.live); if (P.synth.speaking) P.overlap = true; P.recs.push(this); }
    abort() { this.end(); }
    end() { if (!this.run || this.closing) return; this.closing = true; setTimeout(() => { this.run = false; P.live--; this.onend?.(); }, endDelay); }
    hear(text, isFinal = false) { const r = [{ transcript: text }]; r.isFinal = isFinal; this.onresult?.({ results: [r] }); if (isFinal) this.end(); }
  }
  P.synth = { speaking: false, pending: false, getVoices: () => [{ lang: 'ru-RU', localService: true }], cancel() { this.speaking = false; }, speak(u) { P.said.push(u.text); this.speaking = true; setTimeout(() => { this.speaking = false; u.onend?.(); }, 30); } };
  const win = { speechSynthesis: P.synth, SpeechSynthesisUtterance: class { constructor(t) { this.text = t; } } };
  const VO = load(win); let n = 0;
  P.s = VO.session({ SR, uz: () => false, talk: () => talk, pack: () => 4, onHear: t => { P.heard.push(t); P.reply ? P.reply(t) : P.s.say('товар ' + ++n); }, onLive() {}, onSilence() { P.s.say('снова'); }, onStop: w => P.stopped.push(w) });
  P.now = () => P.recs.at(-1);
  return P;
}
test('takes a complete answer at once, without the final result, and never runs two recognisers', async () => {
  const P = phone(); P.s.start(); P.s.say('первый'); await sleep(200);
  assert.equal(P.live, 1);
  const t0 = Date.now(); P.now().hear('52 коробки'); await sleep(200); P.now().hear('52 коробки 3 штуки');
  while (!P.heard.length && Date.now() - t0 < 3000) await sleep(10);
  assert.deepEqual(P.heard, ['52 коробки 3 штуки']); assert.ok(Date.now() - t0 < 1000);
  await sleep(250); assert.equal(P.live, 1); assert.equal(P.max, 1); assert.equal(P.overlap, false); P.s.stop();
});
test('🔇 and «not understood»: still one recogniser (the old double start)', async () => {
  const P = phone({ talk: false, endDelay: 60 }); P.s.start(); P.s.say('x'); await sleep(250);
  for (let i = 0; i < 4; i++) { P.now().hear('абракадабра', true); await sleep(420); }
  assert.equal(P.heard.length, 4); assert.equal(P.max, 1); assert.equal(P.live, 1); P.s.stop(); await sleep(100); assert.equal(P.live, 0);
});
test('after a stop nothing is heard and nothing starts again', async () => {
  const P = phone(); P.s.start(); P.s.say('x'); await sleep(200); const r = P.now(); r.hear('5 коробок'); P.s.stop(); r.hear('6 коробок', true); await sleep(1700);
  assert.deepEqual(P.heard, []); assert.equal(P.live, 0);
});
test('no permission: stops with the reason', async () => {
  const P = phone(); P.s.start(); P.s.say('x'); await sleep(200); P.now().onerror({ error: 'not-allowed' }); assert.deepEqual(P.stopped, ['not-allowed']);
});

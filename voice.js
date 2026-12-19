// Voice count for the store keeper's cabinet (me.js, «Сверка» → 🎤): the phone names the goods, the store keeper answers «52 коробки 3 штуки»,
// the program multiplies. Two parts: (1) what was said → boxes and pieces (pure functions, tests/voice.test.mjs); (2) one talk–listen
// session that never has two recognisers at once and takes the answer as soon as it is complete, without waiting for a long silence.
window.VOICE = (() => {
  // number words, Russian and Uzbek (Latin and Cyrillic, with the spellings the phone writes: «tort», «turt», «etti», «sakiz», «kirk»).
  // Text is normalised first: lower case, ё→е, ў→у, қ→к, ғ→г, ҳ→х, apostrophes dropped («to'rt» → «tort», «o'n» → «on»).
  const NUMW = { ноль: 0, нуль: 0, один: 1, одна: 1, одну: 1, одно: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14, пятнадцать: 15, шестнадцать: 16, семнадцать: 17, восемнадцать: 18, девятнадцать: 19, двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60, семьдесят: 70, восемьдесят: 80, девяносто: 90, двести: 200, триста: 300, четыреста: 400, пятьсот: 500, шестьсот: 600, семьсот: 700, восемьсот: 800, девятьсот: 900,
    nol: 0, nul: 0, bir: 1, ikki: 2, iki: 2, uch: 3, tort: 4, turt: 4, besh: 5, bes: 5, olti: 6, yetti: 7, etti: 7, sakkiz: 8, sakiz: 8, toqqiz: 9, toqiz: 9, tuqqiz: 9, tukkiz: 9, tokkiz: 9, on: 10, un: 10,
    yigirma: 20, igirma: 20, ottiz: 30, otiz: 30, uttiz: 30, qirq: 40, kirk: 40, qirk: 40, kirq: 40, ellik: 50, elik: 50, oltmish: 60, yetmish: 70, etmish: 70, sakson: 80, toqson: 90, tuqson: 90, tokson: 90,
    нол: 0, бир: 1, икки: 2, ики: 2, уч: 3, турт: 4, беш: 5, олти: 6, етти: 7, йетти: 7, саккиз: 8, сакиз: 8, туккиз: 9, токкиз: 9, ун: 10, йигирма: 20, игирма: 20, уттиз: 30, утиз: 30, кирк: 40, эллик: 50, элик: 50, олтмиш: 60, етмиш: 70, йетмиш: 70, саксон: 80, туксон: 90 };
  const HUNDRED = /^(сто|сотня|yuz|юз)$/, THOUSAND = /^(тысяч[а-я]*|ming|минг)$/;
  const BOXW = /^(кор|короб|ящик|quti|kuti|qutt|karob|korob|yashik|кути|каробк)/, PCSW = /^(шт|штук|штуки|штука|штучек|dona|donasi|дона|донаси)$/, NEUTW = /^(ta|та|tasi|таси)$/;
  const SKIPW = /дальше|пропус|следующ|keyingi|кейинги|otkaz|утказ|next|keyin|кейин/;
  const voiceNorm = t => String(t || '').toLowerCase().replace(/ё/g, 'е').replace(/ў/g, 'у').replace(/қ/g, 'к').replace(/ғ/g, 'г').replace(/ҳ/g, 'х').replace(/[ʻʼ'`’‘´]/g, '');
  // a number word with the Uzbek counter glued on: «beshta», «ontasi», «бешта» → «besh» (neutral); digits too: «5ta»
  const numWord = t => { if (t in NUMW) return { v: NUMW[t] }; const m = t.match(/^(.+?)(ta|tasi|tadan|та|таси|тадан)$/); if (m && (m[1] in NUMW || /^\d+$/.test(m[1]))) return { v: /^\d+$/.test(m[1]) ? Number(m[1]) : NUMW[m[1]], ta: true }; return null; };
  const BACKW = /назад|исправ|неправильн|неверно|ошиб|orqaga|хато|xato|notogri|нотугри|оркага/, AGAINW = /повтор|еще раз|qaytar|yana bir|кайтар|яна бир/;
  function hearNums(text) {
    // the store keeper may repeat the name: «5W-30 5 литров 52 коробки» — the grade and the litres are not a count
    const norm = voiceNorm(text).replace(/\d+\s*w\s*-?\s*\d+/g, ' ').replace(/\d+(?:[.,]\d+)?\s*(?:литр[а-я]*|litr[a-z]*|л|l)(?![a-zа-я])/g, ' ');
    const toks = norm.replace(/(\d)\s+(?=\d{3}(?!\d))/g, '$1').replace(/(\d)(?=[a-zа-я])/g, '$1 ').split(/[^a-zа-я0-9]+/).filter(Boolean), out = [];
    let total = null, group = 0, shut = false; // shut: «yigirma ta uch dona» — after «ta» a new number begins, 20 and 3, not 23
    const flush = unit => { shut = false; if (total !== null) { out.push({ n: total + group, unit }); total = null; group = 0; } };
    for (const t of toks) {
      const digits = /^\d+$/.test(t), w = digits ? null : numWord(t);
      if (shut && (w || HUNDRED.test(t))) flush(null);
      if (digits) { flush(null); total = 0; group = Number(t); }
      else if (HUNDRED.test(t)) { if (total === null) { total = 0; group = 0; } group = group > 0 && group < 10 ? group * 100 : group + 100; } // «besh yuz» = 500, «сто» = 100
      else if (THOUSAND.test(t)) { if (total === null) { total = 0; group = 1; } total += (group || 1) * 1000; group = 0; }
      else if (/^(нет|нету|пусто|yoq|yuq|йук|йок)$/.test(t)) { flush(null); out.push({ n: 0, unit: null, no: true }); }
      else if (w) {
        if (total !== null && (group % 10 !== 0 || total + group === 0) && w.v < 10) flush(null); // «ikki uch» → 2 and 3; «yigirma besh» → 25, «on ikki» → 12
        if (total === null) { total = 0; group = 0; }
        group += w.v; if (w.ta) shut = true;
      }
      else if (BOXW.test(t)) flush('b');
      else if (PCSW.test(t)) flush('p');
      else if (NEUTW.test(t)) shut = total !== null;
      else flush(null); // any other word ends the number; «5 ta quti» — «ta» does not
    }
    flush(null);
    return { nums: out, skip: SKIPW.test(norm), back: BACKW.test(norm), again: AGAINW.test(norm) };
  }
  // what was heard → { b, p, total } for goods with pk pieces in a box; null — no number; { err } — cannot be sure, ask again.
  // One number without a unit for goods in boxes = boxes. A doubtful phrase is never guessed: a wrong count costs more than a repeat
  function interpret(text, pk) {
    let N = hearNums(text).nums; if (!N.length) return null;
    if (N.some(x => !x.no)) N = N.filter(x => !x.no); // «нет, пять коробок»
    // «50 2 коробки»: the phone split fifty-two
    const M = []; for (const x of N) { const q = M.at(-1); if (q && q.unit === null && x.unit !== null && q.n >= 20 && q.n < 100 && q.n % 10 === 0 && x.n > 0 && x.n < 10 && (x.unit === 'b' || pk <= 1 || M.length > 1)) M[M.length - 1] = { n: q.n + x.n, unit: x.unit }; else M.push(x); }
    if (pk <= 1) {
      if (M.length !== 1) return { err: 'many' };
      if (M[0].unit === 'b') return { err: 'nobox' };
      return { b: null, p: M[0].n, total: M[0].n, sure: M[0].unit === 'p' };
    }
    if (M.length === 1) { const x = M[0]; return x.unit === 'p' || x.n === 0 ? { b: null, p: x.n, total: x.n, sure: x.unit === 'p' } : { b: x.n, p: null, total: x.n * pk, sure: false }; }
    if (M.length !== 2) return { err: 'many' };
    let [x, y] = M; if (x.unit === 'p' && y.unit === 'b') [x, y] = [y, x];
    if (x.unit === 'p' || y.unit === 'b') return { err: 'many' };
    return { b: x.n, p: y.n, total: x.n * pk + y.n, sure: y.unit === 'p' };
  }
  const isCmd = t => { const H = hearNums(t); return !H.nums.length && (H.skip || H.back || H.again); };
  const good = (t, pk) => { const x = interpret(t, pk); return !!x && !x.err; };
  // the phone gives several guesses: the first one that makes sense
  const pick = (alts, pk) => alts.find(t => good(t, pk)) || alts.find(isCmd) || alts[0] || '';
  // how long to wait for more words after this text, ms; null — wait until the phone itself decides the phrase is over
  function wait(text, pk) { if (isCmd(text)) return 450; const x = interpret(text, pk); if (!x || x.err) return null; return x.sure ? 450 : pk > 1 && x.b !== null && x.p === null ? 1500 : 1100; }

  // ---------- what a speech voice reads well: «MITANOL CLASSIC 5W-30 5L» → «Митанол Классик 5 вэ 30, 5 литров» ----------
  const RUW = { mitanol: 'Митанол', metanol: 'Митанол', golden: 'Голден', booster: 'Бустер', liman: 'Лиман', delpin: 'Делпин', classic: 'Классик', advance: 'Адванс', force: 'форс', turbo: 'Турбо', premium: 'Премиум', red: 'Ред', purple: 'Пёрпл', green: 'Грин', blue: 'Блю', yellow: 'Йеллоу', eco: 'Эко', filter: 'фильтр', multi: 'Мульти', fluid: 'Флюид', syngear: 'Сингир', dexron: 'Дексрон', oil: 'ойл', full: 'фул', synthetic: 'синтетик' };
  const plural = (n, a, b, c) => { const d = n % 10, h = n % 100; return d === 1 && h !== 11 ? a : d >= 2 && d <= 4 && (h < 12 || h > 14) ? b : c; };
  function sayable(name, uz) {
    return String(name || '')
      .replace(/(\d+(?:[.,]\d+)?)\s*(?:LTR|LT|ЛИТРА|ЛИТР|L|Л)(?![A-ZА-ЯЁa-zа-яё])/gi, (m, n) => ', ' + n.replace('.', ',') + (uz ? ' litr' : ' ' + (/[.,]/.test(n) ? 'литра' : plural(Number(n), 'литр', 'литра', 'литров'))))
      .replace(/(\d+)\s*W\s*-?\s*(\d+)/gi, uz ? '$1 ve $2' : '$1 вэ $2')
      .replace(/\b([OA])F-?0*(\d+)[A-Z]?(?![A-Za-z0-9])/g, (m, a, n) => (uz ? a + ' F ' : (a === 'O' ? 'о эф ' : 'а эф ')) + n)
      .replace(/[A-Za-z]{3,}/g, w => (uz ? null : RUW[w.toLowerCase()]) || (w.length > 3 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w))
      .replace(/[-_/+()]+/g, ' ').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();
  }

  // ---------- one talk–listen session ----------
  // o: { SR, uz(), talk(), pack() — pieces in a box of the goods asked now, onHear(text), onLive(text), onStop(reason), onSilence() }
  function session(o) {
    const synth = window.speechSynthesis, T = {}; let on = false, rec = null, speaking = false, quiet = 0, net = 0, say0 = 0, AU = null, lock = null;
    const off = k => { clearTimeout(T[k]); T[k] = null; };
    const kill = () => { off('commit'); const r = rec; if (!r) return; r._dead = true; try { r.abort(); } catch { /* not started */ } setTimeout(() => { if (rec === r) { rec = null; listen(); } }, 700); }; // a phone that never reports the end
    function take(r, text) { if (r._dead || !on) return; quiet = 0; net = 0; kill(); o.onHear(text); }
    // only one recogniser lives at a time: while the old one is closing, its onend opens the next
    function listen() {
      if (!on || speaking || rec || document.hidden) return;
      const r = rec = new o.SR(); r._alts = []; r._dead = false;
      r.lang = o.uz() ? 'uz-UZ' : 'ru-RU'; r.interimResults = true; r.maxAlternatives = 5; r.continuous = false;
      r.onresult = e => {
        if (r._dead || rec !== r) return;
        const L = [...e.results], last = L.at(-1), pk = o.pack();
        // some Androids repeat the earlier part in every next result, others continue it
        const head = L.slice(0, -1).map(x => x[0].transcript.trim()).join(' ');
        r._alts = [...last].map(x => { const t = x.transcript.trim(); return !head || t.startsWith(L[0][0].transcript.trim()) ? t : head + ' ' + t; });
        const t = pick(r._alts, pk); o.onLive(t); off('commit');
        if (last.isFinal) return take(r, t);
        const ms = wait(t, pk); if (ms !== null) T.commit = setTimeout(() => take(r, t), ms);
      };
      r.onerror = e => {
        if (r._dead) return;
        if (/not-allowed|service-not-allowed|audio-capture|language-not-supported/.test(e.error)) { stop(e.error); return; }
        if (e.error === 'network' && ++net >= 3) stop('network');
      };
      r.onend = () => {
        off('dog'); if (rec !== r) return; rec = null; if (!on) return;
        if (!r._dead) { // closed by itself: take what was heard, or listen on
          off('commit'); if (r._alts.length) { r._dead = false; const t = pick(r._alts, o.pack()); quiet = 0; o.onHear(t); return; }
          if (++quiet >= 12) { stop('silence'); return; } if (quiet % 4 === 0) { o.onSilence(); return; }
        }
        off('next'); T.next = setTimeout(listen, net ? 1000 : 120);
      };
      T.dog = setTimeout(() => { if (rec === r) kill(); }, 20000); // stuck without any event
      try { r.start(); } catch { rec = null; off('dog'); off('next'); T.next = setTimeout(listen, 400); }
    }
    const voiceFor = uz => { const V = synth ? synth.getVoices() : [], by = l => V.find(v => v.lang && v.lang.toLowerCase().startsWith(l) && v.localService) || V.find(v => v.lang && v.lang.toLowerCase().startsWith(l)); return (uz && by('uz')) || by('ru') || null; };
    // the microphone is off while the phone speaks (it would hear itself)
    function say(text) {
      if (!on) return; const id = ++say0;
      if (!synth || !o.talk() || !text) { off('next'); T.next = setTimeout(listen, 180); return; } // after the beep
      speaking = true; kill(); off('say'); off('next');
      const done = () => { if (id !== say0 || !speaking) return; off('say'); speaking = false; off('next'); T.next = setTimeout(listen, 80); };
      const u = new window.SpeechSynthesisUtterance(text), v = voiceFor(o.uz()); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = o.uz() ? 'uz-UZ' : 'ru-RU';
      u.rate = 1.15; u.onend = done; u.onerror = done; T.u = u; // kept: Chrome loses onend of a collected phrase
      const t0 = Date.now(), poll = () => { if (id !== say0) return; const ms = Date.now() - t0; if ((ms > 1500 && !synth.speaking && !synth.pending) || ms > 4000 + text.length * 160) { try { synth.cancel(); } catch { /* none */ } done(); } else T.say = setTimeout(poll, 250); };
      try { if (synth.speaking || synth.pending) synth.cancel(); synth.speak(u); T.say = setTimeout(poll, 250); } catch { done(); }
    }
    // short sounds: «ok» — written down, the next one; «no» — not understood; «warn» — written down, but check it
    function beep(kind) {
      try { const t = AU.currentTime; for (const [f, at, len] of { ok: [[880, 0, .08], [1320, .09, .1]], warn: [[700, 0, .12], [700, .18, .12]], no: [[300, 0, .2]] }[kind]) { const os = AU.createOscillator(), g = AU.createGain(); os.frequency.value = f; g.gain.setValueAtTime(.25, t + at); g.gain.exponentialRampToValueAtTime(.001, t + at + len); os.connect(g).connect(AU.destination); os.start(t + at); os.stop(t + at + len); } } catch { /* no sound */ }
    }
    const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); if (!on) lock?.release(); } catch { lock = null; } }; // the screen does not go out while counting
    const vis = () => { if (!on) return; if (document.hidden) { kill(); try { synth?.cancel(); } catch { /* none */ } } else { speaking = false; awake(); o.onSilence(); } };
    function start() { if (on) return; on = true; quiet = net = 0; try { AU ||= new (window.AudioContext || window.webkitAudioContext)(); AU.resume?.(); } catch { AU = null; } awake(); document.addEventListener('visibilitychange', vis); }
    function stop(reason = '') {
      if (!on) return; on = false; speaking = false; say0++; for (const k of ['commit', 'dog', 'next', 'say']) off(k); document.removeEventListener('visibilitychange', vis);
      const r = rec; rec = null; if (r) { r._dead = true; try { r.abort(); } catch { /* stopped */ } } if (reason !== 'done') try { synth?.cancel(); } catch { /* none */ }
      try { lock?.release(); } catch { /* released */ } lock = null; o.onStop(reason);
    }
    // the last words of the session, after the microphone is closed
    const bye = text => { const talk = o.talk(); stop('done'); if (talk && synth) try { synth.cancel(); const u = new window.SpeechSynthesisUtterance(text), v = voiceFor(o.uz()); if (v) { u.voice = v; u.lang = v.lang; } synth.speak(u); } catch { /* none */ } };
    return { start, stop, say, beep, bye, listen, hasUz: () => !!synth && synth.getVoices().some(v => /^uz/i.test(v.lang || '')), relisten() { if (on && !speaking) { if (rec) kill(); else listen(); } }, get on() { return on; } };
  }
  return { hearNums, interpret, isCmd, pick, wait, sayable, plural, session };
})();

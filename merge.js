// Joining the data of two devices (cloud.js). The whole CRM is one file; when it was changed here AND on another device, nobody's edit
// may be dropped. Until 24.12.2026 the CRM asked «which version to keep?», and the other one was thrown away whole: that is how the
// contracts №5583, №5585 and №5589 made in Edge disappeared when Yandex Browser sent its older copy.
//   MERGE.states(base, mine, theirs, { mineWins, baseSecrets }) → a new state; the three given ones are not changed.
//   base — the cloud version both sides started from (null when it is not known: then a record of either side stays, nothing is deleted).
//   A thing changed on one side only is taken from that side. Changed on both: objects are joined field by field; the contract of an
//   invoice is one record and the later one wins; any other single value — mine when it is my own edit, else the cloud's.
//   MERGE.graft(old, now) → `old` with the content of `now`: an open page keeps references to the settings it edits, so the objects stay
//   the same ones and a click made after the data was replaced is not written into a thrown away copy.
window.MERGE = (() => {
  const isO = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;
  const copy = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  function eq(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return a !== a && b !== b;
    if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => eq(v, b[i]));
    for (const k in a) if (!eq(a[k], b[k])) return false;
    for (const k in b) if (b[k] !== undefined && a[k] === undefined) return false;
    return true;
  }
  const RECORD = /^ext\.inst\.(orders|tgSent)\.[^.]+$/, NEWER = /^ext\.(lx|linkoAuto)$/;
  const when = v => String(v?.at || v?.importedAt || v?.ok || ''), whenLinko = v => [v?.fastAt, v?.at, v?.importedAt, v?.seenAt].filter(Boolean).sort().pop() || '';
  const later = (m, t, f, o) => (f(m) > f(t) ? m : f(m) < f(t) ? t : o.mineWins ? m : t);
  const withId = a => a.length > 0 && a.every(x => isO(x) && x.id != null);

  // `rec` — inside a record of a list: a list there (a plan by months, accounts…) is one value, its order and repeats matter
  function join(b, m, t, path, o, rec) {
    if (eq(m, t)) return t;
    if (o.base) { if (eq(m, b)) return t; if (eq(t, b)) return m; }
    if (m === undefined) return t; if (t === undefined) return m; // changed on one side, deleted on the other: the change stays
    if (RECORD.test(path)) return later(m, t, when, o);
    if (NEWER.test(path)) return later(m, t, whenLinko, o);
    if (isO(m) && isO(t)) {
      const out = {}, B = isO(b) ? b : {};
      for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
        const v = join(has(B, k) ? B[k] : undefined, has(m, k) ? m[k] : undefined, has(t, k) ? t[k] : undefined, path + '.' + k, o, rec);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    if (Array.isArray(m) && Array.isArray(t) && !rec) {
      if (withId([...m, ...t])) return byKey(Array.isArray(b) ? b : [], m, t, x => String(x.id), (x, y, z, k) => join(x, y, z, path + '.' + k, o, true), o);
      if (/^(ext|wh)\.[^.]+$/.test(path)) return byKey(Array.isArray(b) ? b : [], m, t, x => JSON.stringify(x), (x, y, z) => z ?? y, o);
    }
    return o.mineWins ? m : t;
  }
  // two lists by the key of their items: in the order of the cloud's list, my own additions at the end
  function byKey(b, m, t, key, one, o) {
    // the same key twice in one list (the same stock count taken in twice): each one is an item of its own, none is dropped
    const map = a => { const r = new Map(); for (const x of a) { let k = key(x); while (r.has(k)) k += '\u0001'; r.set(k, x); } return r; }, B = map(b), M = map(m), T = map(t), out = [];
    for (const k of new Set([...T.keys(), ...M.keys()])) {
      const x = B.get(k), y = M.get(k), z = T.get(k);
      if (o.base && x !== undefined && (y === undefined ? eq(z, x) : z === undefined && eq(y, x))) continue; // deleted on one side, untouched on the other
      const v = y === undefined ? z : z === undefined ? y : eq(y, z) ? z : one(x, y, z, k);
      if (v !== undefined) out.push(v);
    }
    return out;
  }
  // uploads and tasks get running numbers on each device: the same number can be two different things
  const renumber = (list, taken) => { let n = Math.max(0, ...taken, ...list.map(x => Number(x.id) || 0)); const seen = new Set(); return list.map(x => { if (!seen.has(x.id)) { seen.add(x.id); return x; } const y = { ...x, id: ++n }; seen.add(y.id); return y; }); };
  // an upload is one file of a day (the same key as in engine.bundle.js: a new file of that day replaces the old one); the later file wins
  function uploads(b, m, t, key, o) {
    m = m.filter(u => !u.synth); // made by the CRM itself (static-api.js, GRACE), made again after the merge
    return renumber(byKey(b, m, t, key, (x, y, z) => (o.base && eq(y, x) ? z : o.base && eq(z, x) ? y : String(y.uploaded_at || '') > String(z.uploaded_at || '') ? y : z), o), []);
  }
  function tasks(b, m, t, o) {
    const sig = x => [x.created, x.client, x.kind, x.text].join('|'), B = new Map(b.map(x => [x.id, x])), T = new Map(t.map(x => [x.id, x]));
    let n = Math.max(0, ...[...m, ...t, ...b].map(x => Number(x.id) || 0));
    // the same number given to two different new tasks: mine gets the next free one
    const mine = m.map(x => (T.has(x.id) && !B.has(x.id) && sig(T.get(x.id)) !== sig(x) ? { ...x, id: ++n } : x));
    return byKey(b, mine, t, x => String(x.id), (x, y, z, k) => join(x, y, z, 'ag.tasks.' + k, o, true), o);
  }
  const SECRET = ['token', 'key', 'secret'];
  function states(base, mine, theirs, { mineWins = false, baseSecrets = null } = {}) {
    const o = { base: !!base, mineWins }, b = base || {}, L = (s, a, k) => (Array.isArray(s?.[a]?.[k]) ? s[a][k] : []);
    const out = { ...theirs, ...join(b, { ...mine, wh: 0, ag: 0, ext: 0, seq: 0 }, { ...theirs, wh: 0, ag: 0, ext: 0, seq: 0 }, '', o) };
    out.seq = theirs.seq; // counted again by the engine
    out.ext = join(b.ext, mine.ext || {}, theirs.ext || {}, 'ext', o);
    if (Array.isArray(out.ext.wcount?.subs)) out.ext.wcount = { ...out.ext.wcount, subs: [...out.ext.wcount.subs].sort((x, y) => (String(x.at || '') < String(y.at || '') ? -1 : String(x.at || '') > String(y.at || '') ? 1 : 0)) }; // «the last count» is the last one in the list
    const rest = (s, k) => ({ ...(s?.[k] || {}), uploads: 0, tasks: 0 });
    out.wh = { ...join(rest(b, 'wh'), rest(mine, 'wh'), rest(theirs, 'wh'), 'wh', o), uploads: uploads(L(b, 'wh', 'uploads'), L(mine, 'wh', 'uploads'), L(theirs, 'wh', 'uploads'), u => u.warehouse + '|' + u.taken_at, o) };
    out.ag = { ...join(rest(b, 'ag'), rest(mine, 'ag'), rest(theirs, 'ag'), 'ag', o),
      uploads: uploads(L(b, 'ag', 'uploads'), L(mine, 'ag', 'uploads'), L(theirs, 'ag', 'uploads'), u => [u.synth ? 's' : '', u.taken_at, u.period_from, u.period_to].join('|'), o),
      tasks: tasks(L(b, 'ag', 'tasks'), L(mine, 'ag', 'tasks'), L(theirs, 'ag', 'tasks'), o) };
    delete out.wh.tasks;
    const res = copy(out);
    // the keys (Telegram bot, AI…) are not in the base file: the cloud's one stands, unless it is known that only mine was changed
    for (const k of new Set([...Object.keys(mine.ext || {}), ...Object.keys(theirs.ext || {})])) for (const s of SECRET) {
      const x = isO(mine.ext?.[k]) ? mine.ext[k][s] : undefined, y = isO(theirs.ext?.[k]) ? theirs.ext[k][s] : undefined, z = baseSecrets?.[k]?.[s];
      if ((x === undefined && y === undefined) || !isO(res.ext[k])) continue;
      res.ext[k][s] = copy(y === undefined || (z !== undefined && x !== undefined && x !== z && y === z) ? x : y);
    }
    return res;
  }

  function graft(old, now) {
    if (old === now) return old;
    if (isO(old) && isO(now)) {
      for (const k of Object.keys(old)) if (!has(now, k)) delete old[k];
      for (const k of Object.keys(now)) old[k] = graft(old[k], now[k]);
      return old;
    }
    if (Array.isArray(old) && Array.isArray(now)) {
      const ids = withId(old) && withId(now) ? new Map(old.map(x => [String(x.id), x])) : null;
      const next = now.map(x => (ids?.has(String(x.id)) ? graft(ids.get(String(x.id)), x) : x));
      old.length = 0; for (const x of next) old.push(x);
      return old;
    }
    return now;
  }
  return { states, graft, eq };
})();

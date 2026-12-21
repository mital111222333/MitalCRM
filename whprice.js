// Склад → Остатки: what the goods in stock cost by the price list, and which of them do not sell.
// LINKO gives the stock without prices, so the price-list price is looked up by the LINKO article.
// The owner sends new price lists to Claude: change PRICES + DATES here together with jumavoy/…/team-bot/price.ts and the calculator.
const WHP = {
  DATES: { MITANOL: '2026-10-23', 'GOLDEN BOOSTER': '2026-10-30', 'LIMAN OIL': '2026-10-30', DELPIN: '2026-10-30', 'ECO FILTER': '2026-10-30' },
  // USD per piece
  PRICES: {
    M0100: 61.60, M0101: 49.77, M0102: 56.26, M0103: 45.95, M0104: 43.73, M0105: 35.84, M0106: 47.46, M0107: 73.20, M0108: 1639.76, M0109: 2118.81,
    M0110: 65.47, M0111: 286.14, M0112: 194.74, M0113: 208.58, M0114: 184.71, M0115: 12.08, M0116: 11.31, M0117: 209.51, M0118: 52.87, M0119: 59.39,
    M0120: 17.37, M0121: 48.01, M0122: 11.31, M0123: 75.33, M0124: 18.71, M0125: 18.71,
    G0001: 31.81, G0002: 29.32, G0003: 30.61, G0004: 29.32, G0005: 35.53, G0006: 34.68, G0007: 34.17,
    LO001: 28.73, LO002: 28.73, LO003: 26.40, LO004: 26.40, LO005: 32.34,
    DP1007: 41.37, DP1010: 28.17, DP1012: 21.72, DP1013: 37.47, DP1014: 30.08,
    F0001: 1.30, F0002: 1.30, F0003: 1.53, F0004: 2.40, F0005: 6.18, F0006: 2.36, F0007: 2.55, F0010: 6.70, F0011: 3.70,
  },
  of(art) { return WHP.PRICES[String(art ?? '').trim().toUpperCase()] ?? null; },
  usd(v) { return '$' + UI.fmt0(Math.round(v)); },

  // «Продажи» filter. A new delivery (less than 30 days in stock) is never called slow: it had no time to sell.
  MOVES: { slow: 'Мало продаётся (запас больше 90 дней)', d30: 'Не продаётся 30 дней и больше', d60: 'Не продаётся 60 дней и больше' },
  is(f, mv) {
    if (!mv) return true; if (!f) return false;
    if (mv === 'd30') return f.idle >= 30;
    if (mv === 'd60') return f.idle >= 60;
    if (mv === 'slow') return f.age >= 30 && f.total > f.out30 * 3;
    return true;
  },
  // one warehouse, from its daily stock snapshots: Map(article → { total, age, idle, out30, never })
  //   age — days since it came to an empty shelf, idle — days since the stock last went down (or since it came), out30 — left in the last
  //   30 days, never — has not gone down once since it came (or since the first snapshot)
  flow(uploads, wh) {
    const ups = uploads.filter(u => u.warehouse === wh).sort((a, b) => (a.taken_at < b.taken_at ? -1 : a.taken_at > b.taken_at ? 1 : a.id - b.id)), res = new Map();
    if (!ups.length) return res;
    const day = d => Date.parse(d + 'T00:00:00Z') / 864e5, end = day(ups.at(-1).taken_at), cur = new Map();
    for (const u of ups) {
      const d = day(u.taken_at), now = new Map((u.rows || []).map(r => [r.art, Number(r.total) || 0]));
      for (const art of new Set([...cur.keys(), ...now.keys()])) {
        const q = now.get(art) || 0, c = cur.get(art) || { total: 0, since: null, out: null, out30: 0 };
        if (q < c.total) { c.out = d; if (d > end - 30) c.out30 += c.total - q; }
        if (q > 0 && c.total <= 0) { c.since = d; c.out = null; }
        c.total = q; cur.set(art, c);
      }
    }
    for (const [art, c] of cur) if (c.total > 0) res.set(art, { total: c.total, age: end - c.since, idle: end - (c.out ?? c.since), out30: c.out30, never: c.out === null });
    return res;
  },
  // under the quantity in the table, only when the «Продажи» filter is on
  note(f) { return !f ? '' : f.idle >= 30 ? `${f.never ? 'не продавался' : 'без продаж'} ${f.idle} дн.` : `за 30 дн. ушло ${UI.fmt0(f.out30)}`; },
};

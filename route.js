// 11.12.2026: the CRM weekly routes (Пульс → Маршруты) were removed — routes live in LINKO (Пульс, Визиты and the JUMAVOY
// day plan take them from there). Only the name helpers stay, other pages use them.
window.EXT_PAGES = window.EXT_PAGES || {};

const ROUTE = {
  // compare names written in Latin and Cyrillic: everything is turned into Uzbek Latin without punctuation
  TR: { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', қ: 'q', ғ: 'g', ў: 'o', ҳ: 'h' },
  norm: s => String(s || '').toLowerCase().replace(/[ʻʼ'`’‘´"]/g, '').replace(/[а-яёқғўҳ]/g, ch => ROUTE.TR[ch] ?? ch).replace(/[^\p{L}\p{N}]+/gu, ''),
  isNew(c, S = CRMLocal.engine.getState()) { const x = S.ag.clients[c.name || c]; return !!(x && x.added && !x.first && REP.days(x.added, REP.today()) <= 30); },
};

// old links to the removed page go to «Пульс»
EXT_PAGES.amap = () => { location.hash = '#/field'; };

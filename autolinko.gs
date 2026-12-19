/**
 * MITAL CRM — автозагрузка из LINKO (Google Apps Script, бесплатно).
 * Каждые 5 минут (с 7 до 22) берёт из LINKO баланс клиентов (с начала периода плана по сегодня) и остатки всех складов
 * и кладёт их в ваш приватный репозиторий mitalcrm-data (файл linko-latest.json), а копию каждого дня — в папку archive/.
 * Оплаты — тоже каждые 5 минут (файл linko-fast.json; какие разделы быстрые, решает CRM: "every": 5 в linko-jobs.json).
 * Раз в 30 минут — заказы, товары, возвраты, долги по срокам, работу агентов и др. (файл linko-extra.json)
 * и визиты агентов к клиентам — кто, к кому, во сколько вошёл и вышел, что сделал (файл linko-visits.json).
 * CRM на любом устройстве, включая телефон, при открытии сама забирает эти данные.
 * Кнопка «🔄 Обновить» в CRM: если скрипт опубликован как веб-приложение (см. doGet ниже), он по нажатию сразу
 * берёт ВСЁ из LINKO — баланс, остатки, заказы, оплаты, долги — одновременно (параллельно) и отдаёт прямо в CRM.
 *
 * Как поставить: см. CRM → «Данные → Синхронизация и настройки» → «Автозагрузка из LINKO».
 * Заполните 3 строки ниже, сохраните (Ctrl+S), выберите функцию «setup» и нажмите «Выполнить».
 */
const CFG = {
  LINKO_TOKEN: 'ВСТАВЬТЕ_КЛЮЧ_LINKO',      // 40 символов, из консоли LINKO (см. инструкцию в CRM)
  GH_TOKEN: 'ВСТАВЬТЕ_КЛЮЧ_GITHUB',        // тот же ключ github_pat_…, что вы вставляли в CRM для синхронизации
  PLAN_DAY: 16,                            // с какого числа начинается период плана
  GRACE_DAYS: 2,                           // 16-е и 17-е: оплаты этих дней идут в прошлый период, сбор нового периода — с 18-го
  GH_OWNER: 'mital111222333',
  GH_REPO: 'mitalcrm-data',
  LINKO_API: 'https://mital.linko.uz/ru/api/v1/',
  TZ: 'Asia/Tashkent',
  CRM_URL: 'https://mital111222333.github.io/MitalCRM/', // отсюда скрипт берёт список разделов LINKO (linko-jobs.json)
  GPS_URL: 'http://gps.logic.uz',         // GPS-платформа агентов
  GPS_EMAIL: '',                           // логин от GPS (вписывается из CRM)
  GPS_PASSWORD: '',                        // пароль от GPS
  EXTRA_MIN: 30,                           // заказы, товары, оплаты, долги, работа агентов — раз в 30 минут
  TG_BOT: '',                              // токен Telegram-бота (вписывается из CRM): сообщит о сбое и о заказе клиенту на стопе
  TG_CHAT: '',                             // необязательно: ваш chat id
  WEB_KEY: 'ВСТАВЬТЕ_КЛЮЧ_КНОПКИ',          // секрет кнопки «Обновить» (вписывается из CRM) — без него веб-приложение никому не отвечает
};

function setup() {
  // only this loader's own timer is replaced — the reminders' trigger (remind.gs) stays as it is
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'run') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('run').timeBased().everyMinutes(5).create();
  PropertiesService.getScriptProperties().deleteAllProperties();
  run();
  Logger.log('Готово: автозагрузка будет работать каждые 5 минут (с 7 до 22).');
}

function run() {
  const hour = Number(Utilities.formatDate(new Date(), CFG.TZ, 'H'));
  if (hour < 7 || hour > 22) return; // ночью данные не меняются
  const lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) { Logger.log('Сейчас идёт обновление по кнопке — пропускаю'); return; }
  try { run0_(); } finally { lock.releaseLock(); }
}
function run0_() {
  base_();
  try { gps_(); } catch (e) { Logger.log('GPS: ' + mask_(e.message || e)); }
  let jobs = null; try { jobs = jobs_(); } catch (e) { Logger.log('Список разделов: ' + mask_(e.message || e)); }
  if (jobs) try { fast_(jobs); } catch (e) { Logger.log('Оплаты: ' + mask_(e.message || e)); }
  try { storesRemind_(); } catch (e) { Logger.log('Сверка, напоминание: ' + mask_(e.message || e)); }
  try { discNotify_(); } catch (e) { Logger.log('Дисциплина, сообщения: ' + mask_(e.message || e)); }
  try { dayPlan_(); } catch (e) { Logger.log('План на день: ' + mask_(e.message || e)); }
  if (jobs) try { extra_(jobs); } catch (e) { Logger.log('Доп. данные: ' + mask_(e.message || e)); }
  try { visits_(); } catch (e) { Logger.log('Визиты: ' + mask_(e.message || e)); }
}

function base_() {
  let snap;
  try { snap = collect_(); }
  catch (e) {
    snap = { at: new Date().toISOString(), error: mask_(e.message || e), files: [] };
    const P0 = PropertiesService.getScriptProperties();
    const fails = Number(P0.getProperty('failN') || 0) + 1; P0.setProperty('failN', String(fails));
    if (fails < 3) { Logger.log('Сбой связи с LINKO (' + fails + '-й раз подряд), попробую через 5 минут: ' + snap.error); return; }
    // tell about an error once, not every 5 minutes
    if (P0.getProperty('lastErr') !== snap.error) { notify_('⚠ MITAL CRM: автозагрузка из LINKO не сработала — ' + snap.error); P0.setProperty('lastErr', snap.error); }
  }
  if (!snap.error) { PropertiesService.getScriptProperties().deleteProperty('lastErr'); PropertiesService.getScriptProperties().deleteProperty('failN'); }
  // write to GitHub only when something changed in LINKO (or once an hour as a heartbeat) — keeps quotas and history small
  const P = PropertiesService.getScriptProperties();
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify([snap.error || '', snap.files]), Utilities.Charset.UTF_8));
  const last = Number(P.getProperty('savedAt') || 0);
  if (hash === P.getProperty('hash') && Date.now() - last < 3600 * 1000) { Logger.log('Без изменений — пропускаю'); return; }
  const txt = JSON.stringify(snap); saveToGithub_('linko-latest.json', txt); try { archive_('latest', txt); } catch (e) { Logger.log('Архив: ' + mask_(e.message || e)); }
  P.setProperties({ hash: hash, savedAt: String(Date.now()) });
  Logger.log(snap.error ? 'Ошибка: ' + snap.error : 'Сохранено файлов: ' + snap.files.length);
}

function collect_() {
  const today = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd');
  const from = planFrom_(today), files = [];
  // 1) client balance: LINKO's Excel export (it has agents), otherwise the same numbers from the API
  files.push(balanceFile_(from, today, 'balance - ' + today + 'T000000'));
  // 1b) the previous period through its extra day (16.10–16.11), exactly as LINKO shows it — for payroll and final reports
  try { const pv = prevBalance_(today); if (pv) files.push(pv); } catch (e) { if (/ключ/.test(e.message || '')) throw e; Logger.log('Итог прошлого периода: ' + mask_(e.message || e)); }
  try { graceBalances_(today).forEach(f => files.push(f)); } catch (e) { if (/ключ/.test(e.message || '')) throw e; Logger.log('Баланс за 16–17: ' + mask_(e.message || e)); }
  // 2) stock of every warehouse (branch) that has goods; the list of branches is looked up once every 6 hours
  const P = PropertiesService.getScriptProperties();
  let known = null; try { known = JSON.parse(P.getProperty('branches') || 'null'); } catch (e) { known = null; }
  const fresh = known && Date.now() - Number(P.getProperty('branchesAt') || 0) < 6 * 3600 * 1000;
  const probe = fresh ? known : Array.from({ length: 20 }, (_, i) => i + 1), found = [];
  for (const br of probe) {
    let list; try { list = all_('stock/all_balances/?in_way=true&page=1&branch=' + br + '&page_size=500&show_in=amount'); } catch (e) { if (/ключ/.test(e.message)) throw e; continue; }
    const wasKnown = !!(known && known.indexOf(br) >= 0);
    if (!wasKnown && (!list.length || !list.some(p => n_(p.balance) || n_(p.reserved)))) continue;
    found.push(br);
    const rows = [['Продукт', 'Код', 'Aртикул', 'Тип продукта', 'Бренд', 'Ед. изм.', 'Всего товаров', 'В пути', 'Зарезервированный', 'Доступный']];
    list.forEach(p => rows.push([p.title, p.product_code || '', p.vendor_code || '', (p.type || {}).name || '', (p.brand || {}).brand || '', (p.measurement || {}).name || '', n_(p.balance), n_(p.in_way), n_(p.reserved), n_(p.available)]));
    files.push({ name: 'stock LINKO branch ' + br + '.csv', b64: Utilities.base64Encode(csv_(rows), Utilities.Charset.UTF_8) });
  }
  if (!fresh && found.length) P.setProperties({ branches: JSON.stringify(found), branchesAt: String(Date.now()) });
  if (fresh && !found.length) P.deleteProperty('branchesAt'); // nothing found among known branches — look them all up next time
  if (!files.length) throw new Error('LINKO ничего не отдал');
  return { at: new Date().toISOString(), from: from, to: today, files: files };
}

// agents' positions from the GPS platform (GPS Server / GPSWOX API) → gps-latest.json
function gps_() {
  if (!CFG.GPS_EMAIL || !CFG.GPS_PASSWORD) return;
  const P = PropertiesService.getScriptProperties(), url0 = CFG.GPS_URL.replace(/\/+$/, '').replace(/^(?!https?:\/\/)/, 'http://');
  // gps.logic.uz may work only over http (or only https): try both and remember the one that answers
  const both = [url0, url0.indexOf('https:') === 0 ? url0.replace('https:', 'http:') : url0.replace('http:', 'https:')];
  let base = P.getProperty('gpsBase') || url0;
  const login = () => {
    let r = null, err = '';
    for (const b of [base].concat(both.filter(x => x !== base))) {
      try { r = fetch_(b + '/api/login', { method: 'post', payload: { email: CFG.GPS_EMAIL, password: CFG.GPS_PASSWORD }, muteHttpExceptions: true, followRedirects: true }); base = b; P.setProperty('gpsBase', b); break; }
      catch (e) { err = String(e.message || e); r = null; }
    }
    if (!r) throw new Error('GPS-платформа не отвечает Google (' + mask_(err) + ')');
    let j = {}; try { j = JSON.parse(r.getContentText()); } catch (e) { throw new Error('GPS: вход не удался (' + r.getResponseCode() + ')'); }
    if (!j.user_api_hash) throw new Error('GPS: неверный логин или пароль');
    P.setProperty('gpsHash', j.user_api_hash); return j.user_api_hash;
  };
  const call = (path, hash) => fetch_(base + '/api/' + path + (path.indexOf('?') < 0 ? '?' : '&') + 'lang=ru&user_api_hash=' + encodeURIComponent(hash), { muteHttpExceptions: true });
  let snap;
  try {
    let hash = P.getProperty('gpsHash') || login(), r;
    try { r = call('get_devices', hash); } catch (e) { P.deleteProperty('gpsBase'); base = url0; hash = login(); r = call('get_devices', hash); }
    if (r.getResponseCode() === 401 || r.getResponseCode() === 403 || /"status"\s*:\s*0/.test(r.getContentText().slice(0, 200))) { hash = login(); r = call('get_devices', hash); }
    if (r.getResponseCode() !== 200) throw new Error('GPS ответил ' + r.getResponseCode());
    const devices = [];
    JSON.parse(r.getContentText()).forEach(g => (g.items || []).forEach(d => devices.push({ id: d.id, name: d.name, group: g.title, online: d.online, time: d.time, timestamp: d.timestamp, lat: d.lat, lng: d.lng, speed: d.speed, course: d.course, stop_duration: d.stop_duration, address: d.address, tail: (d.tail || []).slice(-15) })));
    snap = { at: new Date().toISOString(), devices: devices.map(d => ({ ...d, id: String(d.id) })), live: { url: base, hash: hash } };
    // clients marked on the GPS map: points (map icons) and zones (geofences) — once an hour
    if (Date.now() - Number(P.getProperty('poiAt') || 0) > 3600 * 1000) {
      P.setProperty('poiAt', String(Date.now()));
      const pois = [], info = [];
      ['get_user_map_icons', 'get_geofences'].forEach(path => {
        try {
          const m = call(path, hash); info.push(path + ' ' + m.getResponseCode());
          if (m.getResponseCode() === 200) pointsOf_(JSON.parse(m.getContentText())).forEach(p => pois.push(p));
        } catch (e) { info.push(path + ' ' + (e.message || e)); }
      });
      snap.pois = pois; snap.poisInfo = info.join(', ');
    }
  } catch (e) { snap = { at: new Date().toISOString(), error: mask_(e.message || e), devices: [] }; }
  if (snap.pois) { saveToGithub_('gps-pois.json', JSON.stringify({ at: snap.at, pois: snap.pois })); snap.poisCount = snap.pois.length; delete snap.pois; }
  saveToGithub_('gps-latest.json', JSON.stringify(snap));
  Logger.log(snap.error ? 'GPS ошибка: ' + snap.error : 'GPS: устройств ' + snap.devices.length + (snap.poisCount != null ? ', клиентов на карте ' + snap.poisCount + ' (' + snap.poisInfo + ')' : ''));
}

// finds named places with coordinates anywhere in a GPS answer: {name, lat, lng} | {coordinates:{lat,lng}|"json"} | {center} | polygon
function pointsOf_(j) {
  const out = [], seen = {};
  const coord = v => { if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return null; } } if (Array.isArray(v) && v.length) { let la = 0, ln = 0, n = 0; v.forEach(p => { const c = coord(p); if (c) { la += c.lat; ln += c.lng; n++; } }); return n ? { lat: la / n, lng: ln / n } : null; } if (v && typeof v === 'object') { const la = Number(v.lat != null ? v.lat : v.latitude), ln = Number(v.lng != null ? v.lng : v.lon != null ? v.lon : v.longitude); if (la && ln) return { lat: la, lng: ln }; } return null; };
  const walk = (o, d) => {
    if (!o || typeof o !== 'object' || d > 6) return;
    if (Array.isArray(o)) { o.forEach(x => walk(x, d + 1)); return; }
    const name = o.name || o.title;
    if (name && typeof name === 'string') { const c = coord(o.center) || coord(o.coordinates) || coord(o.polygon) || coord(o); if (c && !seen[name]) { seen[name] = 1; out.push({ name: name, lat: c.lat, lng: c.lng }); return; } }
    Object.keys(o).forEach(k => walk(o[k], d + 1));
  };
  walk(j, 0); return out;
}

// the list of LINKO sections comes from the CRM site, so new data needs no new script
function jobs_() { return JSON.parse(fetch_(CFG.CRM_URL + 'linko-jobs.json?t=' + Date.now(), { muteHttpExceptions: true }).getContentText()); }
function runJobs_(jobs, from, to, data, errors) {
  jobs.forEach(j => {
    try {
      const path = j.path.replace(/\{from\}/g, from).replace(/\{to\}/g, to);
      let rows = [], next = path, n = 0;
      while (next && n++ < 60) { const r = get_(next); if (Array.isArray(r)) { rows = rows.concat(r); next = null; } else if (r && Array.isArray(r.results)) { rows = rows.concat(r.results); next = r.next; } else { rows.push(r); next = null; } }
      data[j.id] = rows.map(r => pick_(r, j.pick));
    } catch (e) { errors[j.id] = mask_(e.message || e); if (/ключ/.test(errors[j.id])) throw e; }
  });
}
// sections marked "every": 5 in linko-jobs.json (payments) — every run, into their own small file
function fast_(all) {
  const jobs = all.filter(j => j.every && j.every < CFG.EXTRA_MIN); if (!jobs.length) return;
  const P = PropertiesService.getScriptProperties();
  const to = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), from = planFrom_(to), data = {}, errors = {};
  runJobs_(jobs, from, to, data, errors);
  // the real debt of every client — LINKO «Баланс на конец» (the debtors list alone gives a different, wrong total)
  if (data.debtors) try { data.bal = balRows_(all_(BAL_PATH_(from, to))); } catch (e) { errors.bal = mask_(e.message || e); }
  try { stop_(data); } catch (e) { Logger.log('Стоп-отгрузка: ' + mask_(e.message || e)); }
  try { inst_(data); } catch (e) { Logger.log('Рассрочка: ' + mask_(e.message || e)); }
  if (!Object.keys(data).length) return;
  const body = JSON.stringify({ data: data, from: from });
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, body, Utilities.Charset.UTF_8));
  if (hash === P.getProperty('fastHash') && Date.now() - Number(P.getProperty('fastSavedAt') || 0) < 15 * 60000) return;
  const txt = JSON.stringify({ at: new Date().toISOString(), from: from, to: to, data: data, errors: errors }); saveToGithub_('linko-fast.json', txt); try { archive_('fast', txt); } catch (e) { Logger.log('Архив: ' + mask_(e.message || e)); }
  P.setProperties({ fastHash: hash, fastSavedAt: String(Date.now()) });
  Logger.log('Оплаты сохранены: ' + Object.keys(data).map(k => k + ' ' + data[k].length).join(', '));
}
function extra_(all) {
  const P = PropertiesService.getScriptProperties();
  if (Date.now() - Number(P.getProperty('extraAt') || 0) < CFG.EXTRA_MIN * 60000) return;
  P.setProperty('extraAt', String(Date.now()));
  const jobs = all.filter(j => !(j.every && j.every < CFG.EXTRA_MIN));
  const to = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), from = planFrom_(to), data = {}, errors = {};
  runJobs_(jobs, from, to, data, errors);
  if (Object.keys(errors).length > jobs.length / 2) { P.deleteProperty('extraAt'); Logger.log('Доп. данные: LINKO не отвечает, попробую через 5 минут'); return; }
  const body = JSON.stringify({ data: data, errors: errors });
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, body, Utilities.Charset.UTF_8));
  if (hash === P.getProperty('extraHash')) { Logger.log('Доп. данные без изменений'); return; }
  const txt = JSON.stringify({ at: new Date().toISOString(), from: from, to: to, data: data, errors: errors }); saveToGithub_('linko-extra.json', txt); try { archive_('extra', txt); } catch (e) { Logger.log('Архив: ' + mask_(e.message || e)); }
  P.setProperty('extraHash', hash);
  Logger.log('Доп. данные сохранены: ' + Object.keys(data).map(k => k + ' ' + data[k].length).join(', ') + (Object.keys(errors).length ? ' · ошибки: ' + Object.keys(errors).map(k => k + ' (' + String(errors[k]).slice(0, 80) + ')').join(', ') : ''));
}
function get2_(o, k) { if (o == null) return undefined; if (Object.prototype.hasOwnProperty.call(o, k)) return o[k]; return k.split('.').reduce((v, p) => (v == null ? undefined : v[p]), o); }
// LINKO client balance (Статистика → Клиенты) of the plan period: [{ id, name, b }], b — «Баланс на конец» in USD
// (minus — the client owes, plus — he paid in advance). The sum of all b is exactly LINKO's «Долги клиентов» (e.g. 137 258,18).
function BAL_PATH_(from, to) { return 'stats/client_balances_expanded/?only_out_stock=False&is_only_delivered=False&last_status=False&exclude_closed_clients=false&only_payment_with_invoice=false&begin_date=' + from + '&end_date=' + to + '&page=1&page_size=500'; }
function balRows_(list) {
  return (list || []).filter(c => c && typeof c === 'object' && 'currencies' in c).map(c => {
    const u = (c.currencies || []).filter(x => instUsd_(x.name))[0] || {};
    return { id: c.client_id != null ? c.client_id : c.id, name: String(c.name || '').trim(), b: Math.round(n_(u.end_balance) * 1e6) / 1e6 }; // unrounded: 275 per-client cent roundings drifted the total by cents (140 709,97 vs LINKO 140 709,91)
  });
}
// { normalized name → what the client owes (0 if he owes nothing) }, or null when there is no balance yet (then the old debtors numbers are used)
function balDebt_(bal) {
  if (!Array.isArray(bal) || !bal.length) return null;
  const m = {}; bal.forEach(r => { const k = instNorm_(r.name); m[k] = (m[k] || 0) + n_(r.b); });
  Object.keys(m).forEach(k => { m[k] = m[k] < 0 ? Math.round(-m[k] * 100) / 100 : 0; });
  return m;
}
function pick_(row, keys) { if (!keys || !keys.length || row == null || typeof row !== 'object') return row; const o = {}; keys.forEach(k => { const v = get2_(row, k); if (v !== undefined && v !== null && v !== '') o[k] = v; }); return o; }

// never let a key get into a message: LINKO key, GPS key and GitHub key are replaced by ***
function mask_(t) { return String(t).replace(/(token|user_api_hash|hash)=[^&\s]+/gi, '$1=***').replace(/\b[0-9a-f]{40}\b/gi, '***').replace(/github_pat_\w+/g, '***').replace(/Token [^\s"]+/g, 'Token ***'); }
// a network hiccup ("Address unavailable", timeouts) is retried twice before giving up
function fetch_(url, opts) {
  let last;
  for (let i = 0; i < 3; i++) {
    try { return UrlFetchApp.fetch(url, opts); }
    catch (e) { last = e; Utilities.sleep(1500 * (i + 1)); }
  }
  throw new Error(mask_((last && last.message) || last));
}

// ---------- «🔄 Обновить» в CRM: веб-приложение, которое по нажатию сразу берёт всё из LINKO ----------
// Опубликовать: «Начать развёртывание» → «Новое развёртывание» → тип «Веб-приложение», запуск от «Меня»,
// доступ «Все» → «Начать развёртывание» → скопировать URL и вставить в CRM («Данные → Синхронизация и настройки»).
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.agent) return json_(agent_(p.agent)); // кабинет агента: только его файл, без ключа кнопки
  if (p.tg) return json_(tgAgent_(p.tg));     // кабинет агента из Telegram (мини-приложение бота)
  if (!CFG.WEB_KEY || CFG.WEB_KEY.indexOf('ВСТАВЬТЕ') === 0 || p.k !== CFG.WEB_KEY) return json_({ error: 'Нет доступа: ключ кнопки не совпадает. Скопируйте скрипт из CRM заново.' });
  if (p.report) { try { return json_(instReportNow_()); } catch (err) { return json_({ error: mask_(err.message || err) }); } } // «📊 Прислать отчёт сейчас»
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return json_({ error: 'LINKO сейчас уже обновляется — нажмите ещё раз через минуту' });
  try { return json_(now_()); }
  catch (err) { return json_({ error: mask_(err.message || err) }); }
  finally { lock.releaseLock(); }
}
// ---------- кабинет агента: по личному коду отдаётся только его файл agents/<sha256(код)>.json (его готовит CRM руководителя) ----------
function agent_(code) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(code))) return { error: 'Ссылка неверная — попросите руководителя прислать её заново' };
  const hex = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(code), Utilities.Charset.UTF_8).map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
  const cache = CacheService.getScriptCache(), hit = cache.get('ag_' + hex); if (hit) return JSON.parse(hit);
  const r = fetch_('https://api.github.com/repos/' + CFG.GH_OWNER + '/' + CFG.GH_REPO + '/contents/agents/' + hex + '.json', { headers: { Authorization: 'Bearer ' + CFG.GH_TOKEN, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' }, muteHttpExceptions: true });
  if (r.getResponseCode() === 404) return { error: 'Доступ закрыт или ссылка устарела — попросите руководителя прислать новую' };
  if (r.getResponseCode() !== 200) return { error: 'Не удалось получить данные, попробуйте через минуту' };
  const out = JSON.stringify(live_(JSON.parse(r.getContentText()))); // + свежие остатки, долги и сегодняшний отчёт
  if (out.length < 90000) cache.put('ag_' + hex, out, 60); // минута: чтобы частые открытия не нагружали GitHub
  return JSON.parse(out);
}
// Свежие данные в кабинет агента: поверх файла, который подготовила CRM руководителя, подставляются остатки его склада и долги его
// клиентов из linko-latest / linko-fast (обновляются каждые 5 минут) и сегодняшний первый отчёт из linko-extra. Ошибка здесь не мешает:
// агент тогда видит данные из последнего расчёта CRM.
function live_(snap) {
  const read = name => { const r = fetch_('https://api.github.com/repos/' + CFG.GH_OWNER + '/' + CFG.GH_REPO + '/contents/' + name, { headers: { Authorization: 'Bearer ' + CFG.GH_TOKEN, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' }, muteHttpExceptions: true }); return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null; };
  const live = {};
  // 1) остатки склада агента
  if (snap.stock && snap.stock.branch) try {
    const L = read('linko-latest.json'), f = L && (L.files || []).filter(x => x.name === 'stock LINKO branch ' + snap.stock.branch + '.csv')[0];
    if (f) {
      const text = Utilities.newBlob(Utilities.base64Decode(f.b64)).getDataAsString('UTF-8').replace(/^﻿/, '');
      const rows = Utilities.parseCsv(text, ';'), h = rows[0] || [], col = n => h.indexOf(n);
      const iName = col('Продукт'), iArt = col('Aртикул'), iBrand = col('Бренд'), iTotal = col('Всего товаров'), iAv = col('Доступный');
      const items = rows.slice(1).filter(r => r[iName]).map(r => ({ name: r[iName], art: r[iArt] || '', brand: r[iBrand] || '', available: n_(String(r[iAv]).replace(',', '.')), total: n_(String(r[iTotal]).replace(',', '.')) }))
        .filter(i => i.total || i.available).sort((a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name));
      if (items.length) { snap.stock.items = items; snap.stock.at = String(L.at || '').slice(0, 10); live.stock = L.at; }
    }
  } catch (e) { Logger.log('Кабинет, остатки: ' + mask_(e.message || e)); }
  // 2) долги клиентов агента
  try {
    const F = read('linko-fast.json'), norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
    if (F && F.data && F.data.debtors) {
      const debt = {};
      const B = balDebt_(F.data.bal);
      if (B) Object.keys(B).forEach(k => { debt[norm(k)] = B[k]; }); // «Баланс на конец» LINKO — до цента
      else F.data.debtors.forEach(d => { const cs = Array.isArray(d.currencies) ? d.currencies : [], c = cs.filter(x => /usd|\$|долл/i.test(x.name || ''))[0] || cs[0] || {}; debt[norm(d['client.name'])] = Math.round(Math.abs(n_(c.debt_total)) * 100) / 100; });
      let sum = 0, cnt = 0;
      (snap.clients || []).forEach(c => { const k = norm(c.name); c.debt = k in debt ? debt[k] : 0; sum += c.debt; if (c.debt > 0) cnt++; });
      sum = Math.round(sum * 100) / 100;
      // очередь «Сбор» — с теми же свежими долгами, что и «Мои клиенты» (раньше там оставались цифры из расчёта CRM)
      (snap.queue || []).forEach(q => { const k = norm(q.name); if (k in debt) q.debt = debt[k]; });
      (snap.clients || []).sort((a, b) => b.debt - a.debt || a.name.localeCompare(b.name));
      snap.kpi.debt = sum; snap.kpi.debtors = cnt; live.debt = F.at;
    }
  } catch (e) { Logger.log('Кабинет, долги: ' + mask_(e.message || e)); }
  // 3) сегодняшний первый отчёт и штраф
  if (snap.disc && !snap.disc.gps) try { // snap.disc.gps — начало дня по GPS: его считает CRM, время LINKO здесь не подставляется
    const X = read('linko-extra.json'), words = s => String(s || '').toLowerCase().split(/\s+/).filter(String).sort().join(' ');
    const me = words(snap.agent), w = X && X.data && (X.data.workday || []).filter(r => words([r.first_name, r.second_name].join(' ')) === me)[0];
    const t = w && String(w['first_done_task_time.date'] || ''), today = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd');
    if (t && t.slice(0, 10) === today) {
      // a status of the day set by the manager (больничный, отпросился, свободный график…) — no fine
      const st = (snap.disc.marks || {})[today] || (snap.disc.free ? 'free' : '') || (snap.disc.skip ? 'skip' : ''); // skip — not counted in discipline
      const hm = t.slice(11, 16), m = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)), late = st ? 0 : Math.max(0, m(hm) - m(snap.disc.start || '08:45'));
      const before = (snap.disc.days || []).filter(d => d.day === today)[0], was = before ? before.late || 0 : 0;
      snap.disc.minutes = (snap.disc.minutes || 0) - was + late; snap.disc.fine = snap.disc.minutes * (snap.disc.rate || 0);
      snap.disc.late = (snap.disc.late || 0) - (was ? 1 : 0) + (late ? 1 : 0);
      const stTxt = (snap.disc.today && snap.disc.today.st) || (before && before.st) || '';
      snap.disc.today = { first: hm, late: late, st: stTxt };
      snap.disc.days = (snap.disc.days || []).filter(d => d.day !== today).concat([{ day: today, first: hm, late: late, plan: n_(w.total_tasks_by_market), done: n_(w.total_tasks_done_by_market), st: stTxt }]);
      live.disc = X.at;
    }
  } catch (e) { Logger.log('Кабинет, дисциплина: ' + mask_(e.message || e)); }
  snap.live = live;
  return snap;
}
// ---------- вход по логину MITAL CRM: база MITAL (Supabase) проверяет токен входа и называет аккаунт → файл agents/sb/<id>.json ----------
// Ключ ниже — публичный (тот же, что в странице кабинета), он не даёт доступа к данным: только проверка входа.
const SB_AUTH = { URL: 'https://oxchgcfyzszemqlvdjjr.supabase.co', KEY: 'sb_publishable_FlwHIDb04LSfDA18DFo_Yw_YesRxk9g' };
function sbUser_(token) {
  if (!/^[A-Za-z0-9._-]{20,4096}$/.test(String(token))) return { error: 'Войдите в MITAL CRM заново' };
  const key = 'sb_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token))).slice(0, 40);
  const cache = CacheService.getScriptCache(), hit = cache.get(key); if (hit) return { id: hit };
  const r = UrlFetchApp.fetch(SB_AUTH.URL + '/auth/v1/user', { headers: { apikey: SB_AUTH.KEY, Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { error: 'Вход устарел — откройте кабинет заново' };
  const id = String(JSON.parse(r.getContentText()).id || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: 'Вход не подтверждён' };
  cache.put(key, id, 300);
  return { id: id };
}
// ---------- вход из Telegram: проверка подписи initData ключом бота (как требует Telegram), затем файл agents/tg/<id>.json ----------
function tgAgent_(initData) {
  const u = tgUser_(initData); if (u.error) return u;
  const cache = CacheService.getScriptCache(), hit = cache.get('tg_' + u.id); if (hit) return JSON.parse(hit);
  const f = ghRaw_('agents/tg/' + u.id + '.json');
  if (f.code === 404) return { error: 'Доступ к кабинету не открыт — попросите руководителя' };
  if (f.code !== 200) return { error: 'Не удалось получить данные, попробуйте через минуту' };
  const s0 = JSON.parse(f.text), store = s0.role === 'store';
  const out = JSON.stringify(store ? storeLive_(s0) : live_(s0)); // кабинет склада — список товаров без количества
  if (out.length < 90000 && !store) cache.put('tg_' + u.id, out, 60);
  return JSON.parse(out);
}
// ---------- отметки агентов: «Выполнено» из кабинета (комментарий, фото) → inbox/ в приватном репозитории + сообщение руководителю ----------
// Агент определяется так же, как при открытии кабинета: по подписи Telegram или по личному коду. Писать агент может только это.
function tgUser_(initData) {
  if (!CFG.TG_BOT) return { error: 'В скрипте не задан бот — скопируйте скрипт из CRM заново' };
  const pairs = String(initData).split('&').map(s => { const i = s.indexOf('='); return [decodeURIComponent(s.slice(0, i)), decodeURIComponent(s.slice(i + 1).replace(/\+/g, ' '))]; });
  const map = {}; pairs.forEach(p => { map[p[0]] = p[1]; });
  if (!map.hash) return { error: 'Откройте кабинет кнопкой в боте' };
  const check = pairs.filter(p => p[0] !== 'hash').map(p => p[0] + '=' + p[1]).sort().join('\n');
  const hex = b => b.map(x => ((x + 256) % 256).toString(16).padStart(2, '0')).join('');
  const secret = Utilities.computeHmacSha256Signature(Utilities.newBlob(CFG.TG_BOT).getBytes(), Utilities.newBlob('WebAppData').getBytes());
  if (hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(check).getBytes(), secret)) !== map.hash) return { error: 'Не удалось подтвердить вход через Telegram — откройте кабинет кнопкой в боте ещё раз' };
  if (Date.now() / 1000 - Number(map.auth_date || 0) > 86400) return { error: 'Вход устарел — закройте и снова откройте кабинет в боте' };
  let user = {}; try { user = JSON.parse(map.user || '{}'); } catch (e) { user = {}; }
  if (!/^\d+$/.test(String(user.id || ''))) return { error: 'Telegram не передал пользователя' };
  return { id: String(user.id) };
}
function ghRaw_(path) {
  const r = fetch_('https://api.github.com/repos/' + CFG.GH_OWNER + '/' + CFG.GH_REPO + '/contents/' + path, { headers: { Authorization: 'Bearer ' + CFG.GH_TOKEN, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' }, muteHttpExceptions: true });
  return { code: r.getResponseCode(), text: r.getResponseCode() === 200 ? r.getContentText() : '' };
}
function doPost(e) {
  let p = {}; try { p = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ error: 'Неверный запрос' }); }
  try {
    let path;
    if (p.tg) { const u = tgUser_(p.tg); if (u.error) return json_(u); path = 'agents/tg/' + u.id + '.json'; }
    else if (p.sb) { const u = sbUser_(p.sb); if (u.error) return json_(u); path = 'agents/sb/' + u.id + '.json'; } // вход по логину MITAL CRM (завсклад)
    else if (/^[A-Za-z0-9_-]{20,64}$/.test(String(p.k || ''))) path = 'agents/' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(p.k), Utilities.Charset.UTF_8).map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('') + '.json';
    else return json_({ error: 'Откройте кабинет кнопкой в боте' });
    const f = ghRaw_(path); if (f.code !== 200) return json_({ error: 'Доступ к кабинету не открыт' });
    const snap = JSON.parse(f.text);
    if (p.act === 'load') return json_(snap.role === 'store' ? storeLive_(snap) : live_(snap)); // открыть кабинет (вход по логину)
    if (p.act === 'count_start' || p.act === 'count') return json_(countAct_(p, snap)); // сверка склада
    if (p.act === 'move') return json_(moveAct_(p, snap));
    if (p.act === 'lowask') { // «Попросить завезти» from the store keeper's «Заканчивается» — the supervisor gets the list
      if (snap.role !== 'store') return json_({ error: 'Это не кабинет склада' });
      const L = (Array.isArray(p.items) ? p.items : []).map(x => String(x).slice(0, 120)).filter(Boolean).slice(0, 80); if (!L.length) return json_({ error: 'Отметьте товары' });
      notify_('📨 ' + snap.warehouse + ' (' + snap.name + ') просит завезти ' + L.length + ' поз.:\n' + L.map(x => '• ' + x).join('\n'));
      return json_({ ok: true, n: L.length });
    }                             // приход / отгрузка / возврат от завсклада
    if (p.act === 'order') return json_(cntOrder_(p, snap));                            // порядок товаров как на полках
    if (p.act === 'collect') return json_(collectAct_(p, snap));                        // очередь сбора: результат контакта с должником
    if (p.act === 'absreq') return json_(absReq_(p, snap));                             // заявка агента на отсутствие (Дисциплина)
    const task = (snap.tasks || []).filter(t => t.src === p.src && String(t.id) === String(p.id))[0];
    if (p.act !== 'done' || !task) return json_({ error: 'Задание не найдено — обновите кабинет' });
    const stamp = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), uid = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    let photo = '';
    if (p.photo && /^[A-Za-z0-9+/=]+$/.test(p.photo) && p.photo.length < 2800000) { photo = 'inbox/photos/' + uid + '.jpg'; saveB64ToGithub_(photo, p.photo, 'Кабинет: фото к заданию'); }
    const rec = { at: new Date().toISOString(), agent: snap.agent, act: 'done', src: p.src, id: p.id, title: task.title || '', comment: String(p.comment || '').slice(0, 1000), photo: photo };
    saveB64ToGithub_('inbox/' + stamp + '/' + uid + '.json', Utilities.base64Encode(JSON.stringify(rec), Utilities.Charset.UTF_8), 'Кабинет: отметка агента');
    const text = '✅ ' + snap.agent + ' выполнил задание\n' + rec.title + (rec.comment ? '\n💬 ' + rec.comment : '');
    try {
      if (photo && CFG.TG_BOT && CFG.TG_CHAT) UrlFetchApp.fetch('https://api.telegram.org/bot' + CFG.TG_BOT + '/sendPhoto', { method: 'post', payload: { chat_id: String(CFG.TG_CHAT), caption: text.slice(0, 1000), photo: Utilities.newBlob(Utilities.base64Decode(p.photo), 'image/jpeg', 'photo.jpg') }, muteHttpExceptions: true });
      else notify_(text);
    } catch (err) { Logger.log('Отметка: сообщение не ушло ' + mask_(err.message || err)); }
    return json_({ ok: true });
  } catch (err) { return json_({ error: 'Не удалось сохранить: ' + mask_(err.message || err) }); }
}
// ---------- очередь сбора: агент отмечает в кабинете результат контакта с должником (CRM: my.js MY.apply) ----------
function collectAct_(p, snap) {
  const R = { paid: 'оплатил', promise: 'обещал', refuse: 'отказ', noanswer: 'недозвон' }, client = String(p.client || '');
  if (!R[p.r] || !(snap.clients || []).some(c => c.name === client)) return { error: 'Клиент не найден — обновите кабинет' };
  const day = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), uid = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const s = Math.max(0, Number(p.s) || 0), pd = /^\d{4}-\d{2}-\d{2}$/.test(String(p.pd || '')) ? String(p.pd) : '', note = String(p.note || '').slice(0, 500);
  if (p.r === 'promise' && (!pd || pd < day || !s)) return { error: 'Укажите дату и сумму обещания' };
  const rec = { at: new Date().toISOString(), day: day, agent: snap.agent, act: 'collect', client: client, r: p.r, s: s, pd: pd, note: note };
  saveB64ToGithub_('inbox/' + day + '/' + uid + '.json', Utilities.base64Encode(JSON.stringify(rec), Utilities.Charset.UTF_8), 'Кабинет: очередь сбора');
  // how many debtors each agent worked today — for the evening report (dayPlan_)
  const P = PropertiesService.getScriptProperties(); let c = {}; try { c = JSON.parse(P.getProperty('dpc') || '{}'); } catch (e) { c = {}; }
  if (c.day !== day) c = { day: day, n: {}, prom: {} };
  c.n[snap.agent] = (c.n[snap.agent] || 0) + 1; if (p.r === 'promise') c.prom[snap.agent] = (c.prom[snap.agent] || 0) + s;
  P.setProperty('dpc', JSON.stringify(c));
  if (p.r === 'refuse') try { notify_('❌ ' + snap.agent + ': ' + client + ' — отказ платить' + (note ? '\n💬 ' + note : '')); } catch (e) { /* the mark is saved anyway */ }
  return { ok: true };
}
// ---------- план на день: утром агенту — сколько продать и собрать сегодня и первые должники очереди, вечером — итог дня ----------
// Настройки и планы — dayplan.json из CRM (day.js): { on, am, pm, sunday, end, agents: { [агент]: { chat, plan, pool, queue[], qn } }, owner: { [клиент]: агент } }.
// Продажи и оплаты берутся из LINKO прямо сейчас; факт дня = сейчас − утренний замер (dpBase).
function dayPlan_() {
  if (!CFG.TG_BOT) return;
  const f = ghRaw_('dayplan.json'); if (f.code !== 200) return;
  const C = JSON.parse(f.text || '{}'); if (!C.on || !C.agents || !C.owner) return;
  const now = new Date(), today = Utilities.formatDate(now, CFG.TZ, 'yyyy-MM-dd'), hour = Number(Utilities.formatDate(now, CFG.TZ, 'H'));
  if (Utilities.formatDate(now, CFG.TZ, 'u') === '7' && !C.sunday) return;
  const P = PropertiesService.getScriptProperties(), am = Number(C.am) || 8, pm = Number(C.pm) || 19;
  const doAm = hour >= am && hour < pm && P.getProperty('dpAm') !== today, doPm = hour >= pm && P.getProperty('dpPm') !== today;
  if (!doAm && !doPm) return;
  const q = 'only_out_stock=False&is_only_delivered=False&last_status=False&exclude_closed_clients=false&only_payment_with_invoice=false&begin_date=' + planFrom_(today) + '&end_date=' + today;
  const by = {};
  all_('stats/client_balances_expanded/?' + q + '&page=1&page_size=500').forEach(c => {
    const a = C.owner[instNorm_(c.name)]; if (!a) return;
    const u = (c.currencies || []).filter(x => x.name === 'USD')[0] || {}, t = by[a] || (by[a] = { sold: 0, paid: 0 });
    t.sold += n_(u.order); t.paid += n_(u.payment);
  });
  const end = C.end && C.end >= today ? C.end : today, left = Math.max(1, Math.round((Date.parse(end) - Date.parse(today)) / 864e5) + 1);
  const m = v => '$' + String(Math.round(v || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '), dRu = today.slice(8) + '.' + today.slice(5, 7) + '.' + today.slice(0, 4);
  const names = Object.keys(C.agents), team = [];
  if (doAm) {
    names.forEach(a => {
      const A = C.agents[a], t = by[a] || { sold: 0, paid: 0 }, nS = Math.max(0, (A.plan || 0) - t.sold) / left, nC = Math.max(0, (A.pool || 0) - t.paid) / left;
      team.push(a + ': продать ' + m(nS) + ', собрать ' + m(nC) + ', в очереди ' + (A.qn || 0));
      if (!A.chat) return;
      const L = ['☀️ План на сегодня — ' + dRu, a, '', '🛒 Продать: ' + m(nS), '💰 Собрать: ' + m(nC)];
      if ((A.queue || []).length) { L.push('', 'Начните с этих должников:'); A.queue.forEach((x, i) => L.push((i + 1) + '. ' + x)); }
      L.push('', 'Результат по каждому отмечайте в кабинете: 💰 Сбор.');
      try { instTg_(A.chat, L.join('\n')); } catch (e) { Logger.log('План на день, ' + a + ': ' + mask_(e.message || e)); }
    });
    P.setProperties({ dpAm: today, dpBase: JSON.stringify({ day: today, by: by }) });
    notify_('☀️ План на день — ' + dRu + '\n\n' + team.join('\n'));
    return;
  }
  let base = null; try { base = JSON.parse(P.getProperty('dpBase') || 'null'); } catch (e) { base = null; }
  if (base && base.day !== today) base = null;
  let cnt = {}; try { cnt = JSON.parse(P.getProperty('dpc') || '{}'); } catch (e) { cnt = {}; }
  if (cnt.day !== today) cnt = { n: {}, prom: {} };
  const pc = (x, y) => (y > 0 ? Math.round(x / y * 100) + '%' : '—');
  names.forEach(a => {
    const A = C.agents[a], t = by[a] || { sold: 0, paid: 0 }, b = base ? (base.by[a] || { sold: 0, paid: 0 }) : null;
    const nS = Math.max(0, (A.plan || 0) - (b ? b.sold : t.sold)) / left, nC = Math.max(0, (A.pool || 0) - (b ? b.paid : t.paid)) / left;
    const dS = b ? t.sold - b.sold : null, dC = b ? t.paid - b.paid : null, w = (cnt.n || {})[a] || 0, pr = (cnt.prom || {})[a] || 0;
    const ok = (f, p) => (f == null ? '' : f >= p ? ' ✅' : ' ⚠️');
    team.push((dS != null && dS >= nS && dC >= nC ? '✅ ' : '⚠️ ') + a + ': продал ' + (dS == null ? '—' : m(dS)) + ' / ' + m(nS) + ', собрал ' + (dC == null ? '—' : m(dC)) + ' / ' + m(nC) + ', должников ' + w + '/' + (A.qn || 0));
    if (!A.chat) return;
    const L = ['🌙 Итог дня — ' + dRu, a, '', '🛒 Продано: ' + (dS == null ? '—' : m(dS)) + ' из ' + m(nS) + ok(dS, nS), '💰 Собрано: ' + (dC == null ? '—' : m(dC)) + ' из ' + m(nC) + ok(dC, nC),
      '📞 Отработано должников: ' + w + ' из ' + (A.qn || 0) + (pr ? ' · взято обещаний на ' + m(pr) : ''), '', 'С начала периода: продажи ' + pc(t.sold, A.plan) + ' плана, сбор ' + pc(t.paid, A.pool) + '.'];
    try { instTg_(A.chat, L.join('\n')); } catch (e) { Logger.log('Итог дня, ' + a + ': ' + mask_(e.message || e)); }
  });
  P.setProperty('dpPm', today);
  notify_('🌙 Итог дня — ' + dRu + '\n\n' + team.join('\n'));
}
// ---------- сверка склада: завсклад считает в кабинете склада (вслепую), скрипт сравнивает с «Всего» в LINKO ----------
// «Начать сверку» запоминает «Всего» по складу на эту минуту; «Отправить» сохраняет факт в inbox/ и сразу пишет руководителю итог.
// Каждые 5 минут после срока (stores.json от CRM) — напоминание тем, кто не прислал, и руководителю список.
function stockTotals_(branch) {
  const L = JSON.parse(ghRaw_('linko-latest.json').text || '{}'), f = (L.files || []).filter(x => x.name === 'stock LINKO branch ' + branch + '.csv')[0];
  if (!f) return null;
  const rows = Utilities.parseCsv(Utilities.newBlob(Utilities.base64Decode(f.b64)).getDataAsString('UTF-8').replace(/^﻿/, ''), ';'), h = rows[0] || [];
  const iName = h.indexOf('Продукт'), iArt = h.indexOf('Aртикул'), iBrand = h.indexOf('Бренд'), iTotal = h.indexOf('Всего товаров'), out = {};
  rows.slice(1).forEach(r => { if (!r[iName]) return; const k = String(r[iArt] || r[iName]).trim(); out[k] = { name: r[iName], brand: r[iBrand] || '', total: (out[k] ? out[k].total : 0) + n_(String(r[iTotal]).replace(',', '.')) }; });
  return { at: L.at, items: out };
}
// the stock of the store keeper's warehouse without the goods the CRM does not count (snap.skip: brands / words in the name that are no
// longer brought in, e.g. MATTEX) — they are left out of his list and of the comparison
function storeStock_(snap) {
  const s = stockTotals_(snap.branch); if (!s) return s;
  const skip = (snap.skip || []).map(x => String(x).trim().toUpperCase()).filter(Boolean);
  if (skip.length) Object.keys(s.items).forEach(k => { const t = (s.items[k].brand + ' ' + s.items[k].name).toUpperCase(); if (skip.some(b => t.indexOf(b) >= 0)) delete s.items[k]; });
  return s;
}
// «Сверить ещё раз» from the CRM (snap.again = time of the request, ≤ 2 days old): a count that was closed before the request opens
// again for a new full count. cntRoundFor_ returns today's round as the count should see it (null — start from scratch).
function cntAgain_(snap, r) {
  const a = snap.again ? Date.parse(snap.again) : 0;
  return !!(a && Date.now() - a < 2 * 864e5 && (!r || Date.parse(r.at) < a));
}
function cntRoundFor_(day, snap) {
  const r = cntRound_(day, snap.who);
  return cntAgain_(snap, r) ? null : r;
}
// Попытки сверки за день (автоматически, без руководителя):
//  1) полная сверка. Сошлось → завскладу «Сверка прошла успешно, склад в порядке». Есть расхождение → завскладу уходят ТОЛЬКО названия
//     этих товаров (без цифр LINKO и без «больше/меньше») на пересчёт.
//  2) пересчёт только этих товаров. Сошлось → «успешно». Снова расхождение → сверка закрыта, расхождение зафиксировано (недостача/излишек),
//     завскладу — названия, руководителю — цифры. После закрытия в этот день отправить сверку ещё раз нельзя.
// Состояние дня: свойство cntround_<день>_<завсклад> = { status: 'recount' | 'ok' | 'final', round, at, items: [{ art, name }] }.
function cntRound_(day, who, v) {
  const P = PropertiesService.getScriptProperties(), k = 'cntround_' + day + '_' + who;
  if (v === undefined) { try { return JSON.parse(P.getProperty(k) || 'null'); } catch (e) { return null; } }
  P.setProperty(k, JSON.stringify(v)); return v;
}
// сообщение завскладу в Telegram с кнопкой кабинета (адрес кабинета — из stores.json от CRM)
function storeMsg_(who, text) {
  if (!CFG.TG_BOT) return;
  let app = ''; try { const f = ghRaw_('stores.json'); if (f.code === 200) app = (JSON.parse(f.text) || {}).app || ''; } catch (e) { app = ''; }
  const body = { chat_id: who, text: text };
  if (app) body.reply_markup = { inline_keyboard: [[{ text: '📦 Открыть кабинет склада', web_app: { url: app } }]] };
  try { UrlFetchApp.fetch('https://api.telegram.org/bot' + CFG.TG_BOT + '/sendMessage', { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true }); } catch (e) { Logger.log('Сверка: сообщение завскладу не ушло ' + mask_(e.message || e)); }
}
// small JSON values in script properties (one value ≤ 9 KB); too big — skipped, the count still works
function cntProp_(k, v) {
  const P = PropertiesService.getScriptProperties();
  if (v === undefined) { try { return JSON.parse(P.getProperty(k) || 'null'); } catch (e) { return null; } }
  try { const t = JSON.stringify(v); if (t.length < 8800) P.setProperty(k, t); else Logger.log('Сверка: ' + k + ' слишком большой (' + t.length + ')'); } catch (e) { Logger.log('Сверка: ' + mask_(e.message || e)); }
  return v;
}
// Приход / отгрузка / возврат from the store keeper's cabinet: what physically came in or went out, with a photo of the waybill.
// Saved to inbox/ (act 'whmove') for the CRM, the supervisor gets a message with the LINKO stock of these goods at this minute (so he
// sees whether LINKO already has the movement). The store keeper's own last 20 records (no LINKO numbers) — cntmoves_<who>.
const MOVE_T_ = { in: '📥 Приход', out: '📤 Отгрузка', ret: '↩ Возврат', dmg: '🗑 Брак' }; // брак: photo and reason required
function moveAct_(p, snap) {
  if (snap.role !== 'store') return { error: 'Это не кабинет склада' };
  const type = MOVE_T_[p.type] ? p.type : null; if (!type) return { error: 'Выберите: приход, отгрузка или возврат' };
  const now = snap.branch ? storeStock_(snap) : null, I = (now && now.items) || {};
  const items = (Array.isArray(p.items) ? p.items : []).slice(0, 150).map(i => ({ art: String(i.art || '').slice(0, 80), qty: Math.max(0, Math.round(n_(i.qty))) })).filter(i => i.art && i.qty > 0)
    .map(i => ({ art: i.art, name: (I[i.art] || {}).name || String((p.names || {})[i.art] || i.art).slice(0, 120), qty: i.qty, linko: I[i.art] ? I[i.art].total || 0 : null }));
  if (!items.length) return { error: 'Добавьте товары и количество' };
  if (type === 'dmg' && (!p.photo || !String(p.party || '').trim())) return { error: 'Для брака нужны фото и что случилось' };
  const stamp = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), uid = Date.now() + '-' + Math.random().toString(36).slice(2, 8), at = new Date().toISOString();
  let photo = '';
  if (p.photo && /^[A-Za-z0-9+/=]+$/.test(p.photo) && p.photo.length < 2800000) { photo = 'inbox/photos/' + uid + '.jpg'; saveB64ToGithub_(photo, p.photo, 'Склад: накладная'); }
  const rec = { act: 'whmove', id: uid, at: at, who: snap.who, name: snap.name, warehouse: snap.warehouse, type: type, party: String(p.party || '').slice(0, 120), items: items, comment: String(p.comment || '').slice(0, 500), photo: photo, linko_at: now ? now.at : null };
  saveB64ToGithub_('inbox/' + stamp + '/' + uid + '.json', Utilities.base64Encode(JSON.stringify(rec), Utilities.Charset.UTF_8), 'Склад: ' + MOVE_T_[type] + ' ' + snap.warehouse);
  const mine = cntProp_('cntmoves_' + snap.who) || [];
  mine.unshift({ id: uid, at: at, type: type, party: rec.party, items: items.map(i => ({ name: i.name, qty: i.qty })), photo: !!photo });
  let keep = mine.slice(0, 20); while (keep.length > 1 && JSON.stringify(keep).length > 8000) keep = keep.slice(0, keep.length - 1);
  cntProp_('cntmoves_' + snap.who, keep);
  const units = items.reduce((t, i) => t + i.qty, 0);
  notify_(MOVE_T_[type] + ' · ' + snap.warehouse + ' (' + snap.name + ')' + (rec.party ? ' — ' + rec.party : '') + '\n' + items.slice(0, 15).map(i => '• ' + i.name + ': ' + i.qty + ' шт' + (i.linko !== null ? ' (в LINKO сейчас ' + i.linko + ')' : '')).join('\n') + (items.length > 15 ? '\n…и ещё ' + (items.length - 15) : '') + '\nВсего: ' + items.length + ' поз., ' + units + ' шт' + (photo ? '\n📷 есть фото накладной' : '') + (rec.comment ? '\n💬 ' + rec.comment : ''));
  return { ok: true, id: uid, at: at, n: items.length, units: units };
}
// the order of the goods as they stand on the shelves (set by the store keeper once): a list of articles
function cntOrder_(p, snap) {
  if (snap.role !== 'store') return { error: 'Это не кабинет склада' };
  const order = (Array.isArray(p.order) ? p.order : []).map(String).filter(a => a && a.length < 80).slice(0, 600);
  cntProp_('cntorder_' + snap.who, order);
  return { ok: true, n: order.length };
}
// Короткая сверка (настройка в CRM: snap.mode = 'short'): в обычный день — только товары, у которых со вчерашней сверки менялся
// остаток в LINKO (продажа, приход, перемещение), товары с расхождением в прошлый раз и snap.extra (8) случайных из остальных.
// Полная сверка — в день snap.fullDay (1 = понедельник), если прошлой сверки нет или она старше 7 дней, или если «коротких» и так ≥ 70 %.
// План дня один на весь день: cntplan_<день>_<завсклад> = { short, list: [артикулы] | null, total }.
function cntPlan_(snap, day, s) {
  if (cntAgain_(snap, cntRound_(day, snap.who))) return { short: false, list: null, total: Object.keys(s.items).length }; // повторная — всегда полная
  const k = 'cntplan_' + day + '_' + snap.who, have = cntProp_(k); if (have) return have;
  const all = Object.keys(s.items), last = cntProp_('cntsnap_' + snap.who), dow = Number(Utilities.formatDate(new Date(), CFG.TZ, 'u'));
  let plan = { short: false, list: null, total: all.length };
  const old = !last || !last.day || (Date.parse(day) - Date.parse(last.day)) > 7 * 864e5;
  if (snap.mode === 'short' && !old && dow !== Number(snap.fullDay || 1)) {
    const t = last.t || {}, bad = last.bad || [];
    const must = all.filter(a => (s.items[a].total || 0) !== (t[a] || 0) || bad.indexOf(a) >= 0);
    const rest = all.filter(a => must.indexOf(a) < 0);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)), x = rest[i]; rest[i] = rest[j]; rest[j] = x; }
    const list = must.concat(rest.slice(0, Math.max(0, Number(snap.extra) || 8)));
    if (list.length && list.length < all.length * 0.7) plan = { short: true, list: list, total: all.length };
  }
  return cntProp_(k, plan);
}
// the store keeper's file with the product list from LINKO — names only: the count is blind
function storeLive_(snap) {
  let S0 = null;
  try { const s = snap.branch && storeStock_(snap); S0 = s; if (s) { snap.items = Object.keys(s.items).map(k => ({ art: k, name: s.items[k].name, brand: s.items[k].brand })).sort((a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name)); snap.items_at = s.at; } }
  catch (e) { Logger.log('Кабинет склада: ' + mask_(e.message || e)); }
  const P = PropertiesService.getScriptProperties(), day = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), done = P.getProperty('cntdone_' + day + '_' + snap.who);
  // the list to recount and the result of the day come from here, not from the CRM file: they change the moment the store keeper sends
  const r = cntRoundFor_(day, snap);
  snap.today = done && r ? JSON.parse(done) : null;
  snap.again = cntAgain_(snap, cntRound_(day, snap.who)) ? snap.again : null; // the cabinet shows «руководитель просит пересчитать»
  delete snap.known; delete snap.skip; // the count is blind: the store keeper does not see the expected differences
  snap.round = r ? { status: r.status, round: r.round, at: r.at, items: (r.items || []).map(i => ({ art: i.art, name: i.name })) } : null;
  snap.recount = r && r.status === 'recount' ? snap.round.items : [];
  // today's plan (full / short list), the shelf order, and the store keeper's OWN last counts (to catch typos — never the LINKO numbers)
  try { if (snap.items && snap.items.length) { const pl = S0 && cntPlan_(snap, day, S0); if (pl) snap.plan = { short: pl.short, list: pl.list, total: pl.total }; } } catch (e) { Logger.log('Сверка, план: ' + mask_(e.message || e)); }
  snap.order = cntProp_('cntorder_' + snap.who) || [];
  snap.moves = cntProp_('cntmoves_' + snap.who) || []; // his own приход / отгрузка records
  snap.last = (cntProp_('cntlast_' + snap.who) || {}).f || {};
  return snap;
}
function countAct_(p, snap) {
  if (snap.role !== 'store' || !snap.branch) return { error: 'Это не кабинет склада' };
  const cache = CacheService.getScriptCache(), key = 'cnt_' + snap.who;
  const day = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), again = cntAgain_(snap, cntRound_(day, snap.who)), round = cntRoundFor_(day, snap);
  if (round && (round.status === 'ok' || round.status === 'final')) return { error: 'Сверка за сегодня уже закрыта', round: round.status };
  if (round && round.status === 'recount' && !p.partial) return { error: 'Сначала пересчитайте товары из списка — обновите кабинет' };
  if (p.act === 'count_start') {
    const s = storeStock_(snap); if (!s) return { error: 'Нет остатков склада из LINKO — попробуйте через 5 минут' };
    const totals = {}; Object.keys(s.items).forEach(k => { totals[k] = s.items[k].total; });
    const pl = p.partial ? null : cntPlan_(snap, day, s);
    cache.put(key, JSON.stringify({ at: new Date().toISOString(), linko_at: s.at, totals: totals, list: pl && pl.short ? pl.list : null }), 6 * 3600);
    return { ok: true, at: new Date().toISOString(), plan: pl ? { short: pl.short, list: pl.list, total: pl.total } : null };
  }
  // act === 'count'
  if (p.partial && !(round && round.status === 'recount')) return { error: 'Список на пересчёт устарел — обновите кабинет' };
  const want = p.partial ? round.items.map(i => i.art) : null; // in a recount only the items from the list count
  const counts = p.counts || {}, arts = Object.keys(counts).filter(a => !want || want.indexOf(a) >= 0); if (!arts.length) return { error: 'Нет посчитанных товаров' };
  if (want && want.some(a => arts.indexOf(a) < 0)) return { error: 'Пересчитайте все товары из списка' };
  let start = null; try { start = JSON.parse(cache.get(key) || 'null'); } catch (e) { start = null; }
  if (!p.partial && !again) { const pl = cntProp_('cntplan_' + day + '_' + snap.who), need = pl && pl.short ? pl.list : null; if (need && need.some(a => arts.indexOf(a) < 0)) return { error: 'Посчитайте все товары из сегодняшнего списка — обновите кабинет' }; }
  const now = storeStock_(snap); if (!now) return { error: 'Нет остатков склада из LINKO — попробуйте через 5 минут' };
  const base = start ? start.totals : null, items = arts.map(a => ({ art: a, name: (now.items[a] || {}).name || a, linko: base && a in base ? base[a] : ((now.items[a] || {}).total || 0), now: (now.items[a] || {}).total || 0, fact: Math.max(0, Math.round(n_(counts[a]))), k: Math.round(n_((snap.known || {})[a])) || 0 }));
  const stamp = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), uid = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  let photo = '';
  if (p.photo && /^[A-Za-z0-9+/=]+$/.test(p.photo) && p.photo.length < 2800000) { photo = 'inbox/photos/' + uid + '.jpg'; saveB64ToGithub_(photo, p.photo, 'Сверка склада: фото'); }
  // a real discrepancy: the fact matches neither the stock at the start nor the stock now (a shipment during the count is not a shortage).
  // i.k — a known permanent difference marked in the CRM («всегда −2»): fact = LINKO + k counts as matching
  const diff = items.filter(i => i.fact !== i.linko + i.k && i.fact !== i.now + i.k), moved = items.filter(i => i.fact !== i.linko + i.k && i.fact === i.now + i.k);
  const knownOk = items.filter(i => i.k && (i.fact === i.linko + i.k || i.fact === i.now + i.k));
  // attempt 1 with a discrepancy → recount; attempt 2 with a discrepancy → closed for good; no discrepancy → ok
  const nRound = p.partial ? 2 : 1, result = !diff.length ? 'ok' : nRound === 1 ? 'recount' : 'final';
  const atIso = new Date().toISOString(), names = diff.map(i => ({ art: i.art, name: i.name }));
  const rec = { act: 'count', at: atIso, start_at: start ? start.at : null, who: snap.who, name: snap.name, warehouse: snap.warehouse, partial: !!p.partial, short: !p.partial && !!(start && start.list), total_items: Object.keys(now.items).length, round: nRound, result: result, again: again && !p.partial, recount: result === 'recount' ? diff.map(i => i.art) : [], items: items, photo: photo, comment: String(p.comment || '').slice(0, 500) };
  saveB64ToGithub_('inbox/' + stamp + '/' + uid + '.json', Utilities.base64Encode(JSON.stringify(rec), Utilities.Charset.UTF_8), 'Сверка склада: ' + snap.warehouse);
  cache.remove(key);
  cntRound_(stamp, snap.who, { status: result, round: nRound, at: atIso, items: result === 'ok' ? [] : names });
  PropertiesService.getScriptProperties().setProperty('cntdone_' + stamp + '_' + snap.who, JSON.stringify({ at: rec.at, diff: diff.length, partial: rec.partial }));
  // for tomorrow's short count: LINKO stock now + what did not match on the first attempt; the store keeper's own counts (typo check)
  try {
    if (!p.partial) { const t = {}; Object.keys(now.items).forEach(a => { if (now.items[a].total) t[a] = now.items[a].total; }); cntProp_('cntsnap_' + snap.who, { day: stamp, t: t, bad: diff.map(i => i.art) }); }
    const own = cntProp_('cntlast_' + snap.who) || { f: {} }; items.forEach(i => { own.f[i.art] = i.fact; }); own.day = stamp; cntProp_('cntlast_' + snap.who, own);
  } catch (e) { Logger.log('Сверка, снимок: ' + mask_(e.message || e)); }
  const t = Utilities.formatDate(new Date(), CFG.TZ, 'HH:mm');
  // to the store keeper: names only — never the LINKO numbers, nor «more / less»
  const list = names.slice(0, 40).map(i => '• ' + i.name).join('\n') + (names.length > 40 ? '\n…и ещё ' + (names.length - 40) : '');
  const short = diff.filter(i => i.fact < i.linko).length, plus = diff.length - short;
  if (result === 'ok') storeMsg_(snap.who, '✅ Сверка склада ' + snap.warehouse + ' прошла успешно — склад в порядке. Спасибо!');
  else if (result === 'recount') storeMsg_(snap.who, '↻ Сверка склада ' + snap.warehouse + ': есть расхождение. Пересчитайте внимательно ' + names.length + ' поз.:\n' + list + '\n\nОткройте кабинет склада → «Начать пересчёт». Это последняя попытка.');
  else storeMsg_(snap.who, '⚠️ Пересчёт склада ' + snap.warehouse + ' не сошёлся по ' + names.length + ' поз.:\n' + list + '\n\nСверка закрыта, расхождение зафиксировано. Руководитель получил отчёт.');
  // to the supervisor: the numbers
  const lines = diff.slice(0, 15).map(i => '• ' + i.name + ': по LINKO ' + i.linko + ', факт ' + i.fact + ' (' + (i.fact > i.linko ? '+' : '') + (i.fact - i.linko) + ')');
  const verdict = result === 'recount' ? '\n↻ Завскладу автоматически отправлены названия на пересчёт (без цифр).' : result === 'final' ? '\n🔒 Окончательно после пересчёта: ' + (short ? 'недостача ' + short + ' поз.' : '') + (short && plus ? ', ' : '') + (plus ? 'излишек ' + plus + ' поз.' : '') : (nRound === 2 ? '\n✅ После пересчёта всё сошлось — завсклад получил «склад в порядке».' : '\n✅ Завсклад получил «склад в порядке».');
  notify_('📦 ' + snap.warehouse + (rec.partial ? ' — пересчёт ' : rec.again ? ' — повторная сверка ' : rec.short ? ' — короткая сверка ' : ' — сверка ') + t + ' (' + snap.name + ')\n' + (diff.length ? 'Расхождений: ' + diff.length + ' из ' + items.length + '\n' + lines.join('\n') + (diff.length > 15 ? '\n…и ещё ' + (diff.length - 15) : '') : '✓ Всё сходится: ' + items.length + ' позиций') + (knownOk.length ? '\n📌 Учтены постоянные разницы: ' + knownOk.map(i => i.name + ' (' + (i.k > 0 ? '+' : '') + i.k + ')').slice(0, 5).join(', ') + (knownOk.length > 5 ? ' и ещё ' + (knownOk.length - 5) : '') : '') + (moved.length ? '\nℹ Сошлось с LINKO после отгрузки во время сверки: ' + moved.map(i => i.name).slice(0, 5).join(', ') + (moved.length > 5 ? ' и ещё ' + (moved.length - 5) : '') : '') + (rec.comment ? '\n💬 ' + rec.comment : '') + verdict);
  return { ok: true, result: result, round: nRound, total: items.length, items: result === 'ok' ? [] : names };
}
// reminders (stores.json from the CRM): in the morning at «remind» (09:00) to every store keeper who has not sent today's count yet,
// and after the «deadline» (10:00) once more to the late ones + the list to the supervisor. Once a day each; not on Sundays.
function storesRemind_() {
  const P = PropertiesService.getScriptProperties(), now = new Date(), day = Utilities.formatDate(now, CFG.TZ, 'yyyy-MM-dd'), hm = Utilities.formatDate(now, CFG.TZ, 'HH:mm');
  // once a day: drop the count marks older than 7 days (script properties are limited in size)
  if (P.getProperty('cntclean') !== day) {
    const old = Utilities.formatDate(new Date(now.getTime() - 7 * 864e5), CFG.TZ, 'yyyy-MM-dd');
    Object.keys(P.getProperties()).forEach(k => { const m = /^cnt(?:round|done|morn|rem|rem2|plan)_(\d{4}-\d{2}-\d{2})/.exec(k); if (m && m[1] < old) P.deleteProperty(k); });
    P.setProperty('cntclean', day);
  }
  if (Utilities.formatDate(now, CFG.TZ, 'u') === '7') return; // воскресенье
  if (P.getProperty('cntrem2_' + day) === 'all') return;
  if (hm < '07:00') return;
  const f = ghRaw_('stores.json'); if (f.code !== 200) return;
  const S = JSON.parse(f.text); if (!S || !S.list || !S.list.length) return;
  const remind = S.remind || '09:00', deadline = S.deadline || '10:00', // s.ids — all ids of one person (Telegram + CRM login): a count sent from either one is sent
    done = s => (s.ids && s.ids.length ? s.ids : [s.who]).some(w => P.getProperty('cntdone_' + day + '_' + w));
  const send = (who, text) => {
    if (String(who).indexOf('sb_') === 0) return; // only a CRM login, no Telegram
    const body = { chat_id: who, text: text };
    if (S.app) body.reply_markup = { inline_keyboard: [[{ text: '📦 Открыть кабинет склада', web_app: { url: S.app } }]] };
    try { UrlFetchApp.fetch('https://api.telegram.org/bot' + CFG.TG_BOT + '/sendMessage', { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true }); } catch (e) { /* not reachable */ }
  };
  // 1) morning reminder
  if (hm >= remind && hm < deadline) {
    S.list.filter(s => !done(s) && !P.getProperty('cntmorn_' + day + '_' + s.who)).forEach(s => {
      send(s.who, '☀️ Доброе утро, ' + s.name + '! Проведите сверку склада ' + s.warehouse + ' до ' + deadline + ': откройте кабинет склада, нажмите «Начать сверку», пересчитайте товары и отправьте.');
      P.setProperty('cntmorn_' + day + '_' + s.who, '1');
    });
    return;
  }
  if (hm < deadline) return;
  // 2) after the deadline
  const late = S.list.filter(s => !done(s) && !P.getProperty('cntrem_' + day + '_' + s.who));
  late.forEach(s => { send(s.who, '⏰ Сверка склада ' + s.warehouse + ' должна была быть до ' + deadline + '. Откройте кабинет склада и отправьте сверку.'); P.setProperty('cntrem_' + day + '_' + s.who, '1'); });
  if (late.length) notify_('⏰ Нет сверки склада к ' + deadline + ': ' + late.map(s => s.warehouse + ' (' + s.name + ')').join(', '));
  // 3) two hours after the deadline — the last call: to the store keeper and to the supervisor
  const h2 = Math.min(23, Number(deadline.slice(0, 2)) + 2), last = ('0' + h2).slice(-2) + deadline.slice(2, 5);
  if (hm < last) return;
  const still = S.list.filter(s => !done(s));
  still.forEach(s => send(s.who, '❗ ' + s.name + ', сверка склада ' + s.warehouse + ' за сегодня так и не отправлена. Пропущенный день снижает ваше место в рейтинге. Проведите её сейчас.'));
  if (still.length) notify_('❗ До сих пор нет сверки: ' + still.map(s => s.warehouse + ' (' + s.name + ')').join(', ') + '. Позвоните завскладу.');
  P.setProperty('cntrem2_' + day, 'all');
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// everything at once: the balance export, every warehouse and every LINKO section are asked in parallel,
// then only the next pages of long lists — so a press takes about as long as the slowest single LINKO answer
function now_() {
  const t0 = Date.now(), at = new Date().toISOString();
  const today = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), from = planFrom_(today);
  let jobs = []; try { jobs = jobs_(); } catch (e) { Logger.log('Список разделов: ' + mask_(e.message || e)); }
  const P = PropertiesService.getScriptProperties();
  let known = null; try { known = JSON.parse(P.getProperty('branches') || 'null'); } catch (e) { known = null; }
  const branches = known && known.length ? known : Array.from({ length: 20 }, (_, i) => i + 1);
  const q = 'only_out_stock=False&is_only_delivered=False&last_status=False&exclude_closed_clients=false&only_payment_with_invoice=false&begin_date=' + from + '&end_date=' + today;
  const lists = [];
  branches.forEach(br => lists.push({ key: 'st' + br, br: br, url: 'stock/all_balances/?in_way=true&page=1&branch=' + br + '&page_size=500&show_in=amount' }));
  jobs.forEach(j => lists.push({ key: 'job:' + j.id, job: j, url: j.path.replace(/\{from\}/g, from).replace(/\{to\}/g, today) }));
  lists.push({ key: 'bal', url: BAL_PATH_(from, today) }); // the real debts (fast.data.bal), the same as the 5-minute run
  const balUrl = CFG.LINKO_API + 'stats/client_balances_expanded/export/?token=' + CFG.LINKO_TOKEN + '&' + q;
  const got = pages_(lists, [{ url: balUrl, headers: auth_(), muteHttpExceptions: true, followRedirects: true }]);
  const files = [], br = got.raw[0];
  // 1) client balance
  const b = br && br.getContent ? br.getContent() : null;
  if (br && br.getResponseCode && br.getResponseCode() === 200 && b && b.length > 4 && b[0] === 0x50 && b[1] === 0x4b) files.push({ name: 'balance - ' + today + 'T000000.xlsx', b64: Utilities.base64Encode(b) });
  else {
    const list = all_('stats/client_balances_expanded/?' + q + '&page=1&page_size=500');
    const rows = [['№', 'Клиент', 'Агент', 'Баланс на начало периода', 'Продано', 'Возврат', 'Оплачено', 'Прочие приходы', 'Прочие расходы', 'Баланс на конец']];
    list.forEach(c => { const u = (c.currencies || []).filter(x => x.name === 'USD')[0] || {}; rows.push([c.client_id || c.id, c.name, '', n_(u.begin_balance), n_(u.order), n_(u.order_return), n_(u.payment), n_(u.none_type_plus), n_(u.none_type_minus), n_(u.end_balance)]); });
    files.push({ name: 'balance - ' + today + 'T000000.csv', b64: Utilities.base64Encode(csv_(rows), Utilities.Charset.UTF_8) });
  }
  try { const pv = prevBalance_(today); if (pv) files.push(pv); } catch (e) { Logger.log('Итог прошлого периода: ' + mask_(e.message || e)); }
  try { graceBalances_(today).forEach(f => files.push(f)); } catch (e) { Logger.log('Баланс за 16–17: ' + mask_(e.message || e)); }
  // 2) warehouses
  const found = [];
  lists.filter(l => l.br).forEach(l => {
    const r = got.out[l.key]; if (!r || r.error) return;
    const wasKnown = !!(known && known.indexOf(l.br) >= 0);
    if (!wasKnown && (!r.rows.length || !r.rows.some(p => n_(p.balance) || n_(p.reserved)))) return;
    found.push(l.br);
    const rows = [['Продукт', 'Код', 'Aртикул', 'Тип продукта', 'Бренд', 'Ед. изм.', 'Всего товаров', 'В пути', 'Зарезервированный', 'Доступный']];
    r.rows.forEach(p => rows.push([p.title, p.product_code || '', p.vendor_code || '', (p.type || {}).name || '', (p.brand || {}).brand || '', (p.measurement || {}).name || '', n_(p.balance), n_(p.in_way), n_(p.reserved), n_(p.available)]));
    files.push({ name: 'stock LINKO branch ' + l.br + '.csv', b64: Utilities.base64Encode(csv_(rows), Utilities.Charset.UTF_8) });
  });
  if (!(known && known.length) && found.length) P.setProperties({ branches: JSON.stringify(found), branchesAt: String(Date.now()) });
  // 3) sections: the fast ones (payments, orders, debts) and the rest
  const fast = { at: at, from: from, to: today, data: {}, errors: {} }, extra = { at: at, from: from, to: today, data: {}, errors: {} };
  lists.filter(l => l.job).forEach(l => {
    const r = got.out[l.key], box = l.job.every && l.job.every < CFG.EXTRA_MIN ? fast : extra;
    if (!r || r.error) box.errors[l.job.id] = (r && r.error) || 'нет ответа'; else box.data[l.job.id] = r.rows.map(x => pick_(x, l.job.pick));
  });
  if (fast.data.debtors && got.out.bal && !got.out.bal.error && got.out.bal.rows.length) fast.data.bal = balRows_(got.out.bal.rows);
  if (Object.values(got.out).some(r => r && /ключ/.test(r.error || ''))) throw new Error('LINKO не принял ключ (401): возьмите новый ключ LINKO и вставьте в скрипт');
  Logger.log('Обновление по кнопке: ' + (Date.now() - t0) + ' мс, файлов ' + files.length + ', разделов ' + (Object.keys(fast.data).length + Object.keys(extra.data).length));
  return { at: at, ms: Date.now() - t0, latest: { at: at, from: from, to: today, files: files }, fast: fast, extra: extra };
}
// all pages of many LINKO lists at once: round 1 asks every first page (plus `raw` requests) in parallel,
// next rounds ask only the following pages of the lists that have them
function pages_(lists, raw) {
  const out = {}, nexts = {};
  lists.forEach(l => { out[l.key] = { rows: [] }; nexts[l.key] = l.url; });
  let rawRes = [], round = 0;
  while (round < 60) {
    const keys = Object.keys(nexts).filter(k => nexts[k]);
    const reqs = keys.map(k => { const u = nexts[k]; return { url: u.indexOf('http') === 0 ? u : CFG.LINKO_API + u, headers: auth_(), muteHttpExceptions: true }; });
    const extraReqs = round === 0 ? (raw || []) : [];
    if (!reqs.length && !extraReqs.length) break;
    const res = fetchAll_(extraReqs.concat(reqs));
    if (round === 0) rawRes = res.slice(0, extraReqs.length);
    res.slice(extraReqs.length).forEach((r, i) => {
      const k = keys[i]; nexts[k] = null;
      if (r instanceof Error) { out[k].error = mask_(r.message); return; }
      const code = r.getResponseCode();
      if (code === 401) { out[k].error = 'LINKO не принял ключ (401)'; return; }
      if (code !== 200) { out[k].error = 'LINKO ответил ' + code; return; }
      let j; try { j = JSON.parse(r.getContentText()); } catch (e) { out[k].error = 'LINKO прислал не JSON'; return; }
      if (Array.isArray(j)) out[k].rows = out[k].rows.concat(j);
      else if (j && Array.isArray(j.results)) { out[k].rows = out[k].rows.concat(j.results); nexts[k] = j.next || null; }
      else out[k].rows.push(j);
    });
    round++;
  }
  return { out: out, raw: rawRes };
}
// UrlFetchApp.fetchAll, but one network hiccup does not break the whole batch: the failed ones are retried one by one
function fetchAll_(reqs) {
  if (!reqs.length) return [];
  try { return UrlFetchApp.fetchAll(reqs); }
  catch (e) { return reqs.map(r => { try { const o = Object.assign({}, r); delete o.url; return fetch_(r.url, o); } catch (e2) { return e2 instanceof Error ? e2 : new Error(String(e2)); } }); }
}

// the LINKO client balance of one period as a file: the Excel export (it has agents), otherwise the same numbers from the API
function balanceFile_(from, to, name) {
  const q = 'only_out_stock=False&is_only_delivered=False&last_status=False&exclude_closed_clients=false&only_payment_with_invoice=false&begin_date=' + from + '&end_date=' + to;
  for (const u of [CFG.LINKO_API + 'stats/client_balances_expanded/export/?token=' + CFG.LINKO_TOKEN + '&' + q, CFG.LINKO_API + 'stats/client_balances_expanded/export/?' + q]) {
    let r; try { r = fetch_(u, { headers: auth_(), muteHttpExceptions: true, followRedirects: true }); } catch (e) { continue; }
    const b = r.getContent();
    if (r.getResponseCode() === 200 && b.length > 4 && b[0] === 0x50 && b[1] === 0x4b) return { name: name + '.xlsx', b64: Utilities.base64Encode(b) };
  }
  const list = all_('stats/client_balances_expanded/?' + q + '&page=1&page_size=500');
  const rows = [['№', 'Клиент', 'Агент', 'Баланс на начало периода', 'Продано', 'Возврат', 'Оплачено', 'Прочие приходы', 'Прочие расходы', 'Баланс на конец']];
  list.forEach(c => { const u = (c.currencies || []).filter(x => x.name === 'USD')[0] || {}; rows.push([c.client_id || c.id, c.name, '', n_(u.begin_balance), n_(u.order), n_(u.order_return), n_(u.payment), n_(u.none_type_plus), n_(u.none_type_minus), n_(u.end_balance)]); });
  return { name: name + '.csv', b64: Utilities.base64Encode(csv_(rows), Utilities.Charset.UTF_8) };
}
// In the first 10 days of a plan period: the balance of the PREVIOUS period through the 16th (e.g. 16.10–16.11), straight from LINKO.
// Without it the CRM glues the final together from its last snapshot of the 15th + the snapshot of the 16th, and misses payments
// made after the last snapshot of a day (the loader sleeps 23:00–7:00) or accepted in LINKO later with an earlier date.
// The CRM reads the period from the name «balance 2026-10-16_2026-11-16 - 2026-11-17T000000.xlsx» and keeps LINKO's «Оплачено».
function prevBalance_(today) {
  const P = planFrom_(today), age = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(P + 'T12:00:00Z')) / 864e5);
  if (age < 0 || age > 9) return null;
  const O = planFrom_(Utilities.formatDate(new Date(Date.parse(P + 'T12:00:00Z') - 864e5), 'UTC', 'yyyy-MM-dd'));
  return balanceFile_(O, P, 'balance ' + O + '_' + P + ' - ' + today + 'T000000');
}

// In the first 10 days of a plan period: fresh LINKO balances of its extra days — 16.11–16.11 and 16.11–17.11 — in every run.
// The team moves payments of the 16th–17th to the 15th in LINKO; the CRM takes out of the new period only what LINKO STILL shows
// on those days, and only from files of the same run (a snapshot of the 16th taken on the 16th is stale once the money is moved).
function graceBalances_(today) {
  const P = planFrom_(today), age = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(P + 'T12:00:00Z')) / 864e5);
  if (age < 1 || age > 9) return [];
  const out = [], add = n => Utilities.formatDate(new Date(Date.parse(P + 'T12:00:00Z') + n * 864e5), 'UTC', 'yyyy-MM-dd');
  out.push(balanceFile_(P, P, 'balance ' + P + '_' + P + ' - ' + today + 'T000000'));
  const last = add(Math.max(1, CFG.GRACE_DAYS || 1) - 1);
  if (last > P && today > last) out.push(balanceFile_(P, last, 'balance ' + P + '_' + last + ' - ' + today + 'T000000'));
  return out;
}
function planFrom_(d) {
  let y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
  if (Number(d.slice(8, 10)) < CFG.PLAN_DAY) { m--; if (!m) { m = 12; y--; } }
  return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + CFG.PLAN_DAY).slice(-2);
}
function auth_() { return { Authorization: 'Token ' + CFG.LINKO_TOKEN }; }
function get_(u) {
  const r = fetch_(u.indexOf('http') === 0 ? u : CFG.LINKO_API + u, { headers: auth_(), muteHttpExceptions: true });
  const code = r.getResponseCode();
  if (code === 401) throw new Error('LINKO не принял ключ (401): возьмите новый ключ LINKO и вставьте в скрипт');
  if (code === 403) throw new Error('LINKO: нет доступа к разделу (403)');
  if (code !== 200) throw new Error('LINKO ответил ' + code);
  return JSON.parse(r.getContentText());
}
function all_(u) { let out = [], next = u; while (next) { const j = get_(next); out = out.concat(j.results || []); next = j.next; } return out; }
function n_(v) { return Number(v) || 0; }
function csv_(rows) { return '﻿' + rows.map(r => r.map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(';')).join('\n'); }

function saveToGithub_(path, text) { saveB64ToGithub_(path, Utilities.base64Encode(text, Utilities.Charset.UTF_8), 'LINKO: автозагрузка'); }
// ---------- стоп-отгрузка: заказ клиенту на стопе → сообщение в Telegram (правила — credit-rules.json из CRM) ----------
// Клиент на стопе: долг больше его лимита или есть долг старше выбранного срока LINKO. Каждый заказ сообщается один раз.
function stop_(data) {
  if (!CFG.TG_BOT || !CFG.TG_CHAT || !data.orders || !data.debtors) return;
  const url = 'https://api.github.com/repos/' + CFG.GH_OWNER + '/' + CFG.GH_REPO + '/contents/credit-rules.json';
  const r = fetch_(url, { headers: { Authorization: 'Bearer ' + CFG.GH_TOKEN, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return; // правила ещё не заданы в CRM
  const R = JSON.parse(r.getContentText()); if (!R || !R.on) return;
  const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  const own = {}; Object.keys(R.clients || {}).forEach(k => { own[norm(k)] = R.clients[k]; });
  const debt = {}, B = balDebt_(data.bal);
  data.debtors.forEach(d => {
    const cs = Array.isArray(d.currencies) ? d.currencies : [], c = cs.filter(x => /usd|\$|долл/i.test(x.name || ''))[0] || cs[0] || {};
    const raw = [c.debt_first, c.debt_second, c.debt_third, c.debt_fourth].map(v => Math.abs(n_(v)));
    // the real debt is the balance; LINKO's age buckets only say how old it is (never more than he really owes)
    const total = B ? B[norm(d['client.name'])] || 0 : Math.abs(n_(c.debt_total)) || raw.reduce((a, b) => a + b, 0);
    let left = total; const b = raw.map(v => { const t = Math.min(v, left); left -= t; return t; }); // оплаты закрывают самые старые заказы
    if (left > 1e-9) b[0] += left;
    debt[norm(d['client.name'])] = { total: total, old: b.slice(R.age || 2).reduce((a, v) => a + v, 0) };
  });
  if (B) Object.keys(B).forEach(k => { if (B[k] > 0.005 && !debt[k]) debt[k] = { total: B[k], old: 0 }; }); // owes by the balance, not in LINKO's debtors list
  const P = PropertiesService.getScriptProperties(), seen = JSON.parse(P.getProperty('stopSeen') || '[]'), first = !P.getProperty('stopSeen');
  const fresh = [];
  data.orders.forEach(o => {
    if (!o.id || seen.indexOf(o.id) >= 0 || dead_(o.status) || /return|возвр/i.test(String(o.status))) return;
    const k = norm(o['client.name']), x = own[k] || {}, d = debt[k]; if (!d || x.ex) return;
    const limit = x.limit != null ? x.limit : (R.limit || 0), why = [];
    if (d.old >= (R.minOld || 0) && d.old > 0.005) why.push('долг ' + (R.ageLabel || 'старый') + ': $' + Math.round(d.old));
    if (limit > 0 && d.total > limit) why.push('долг $' + Math.round(d.total) + ' больше лимита $' + Math.round(limit));
    if (!why.length) return;
    seen.push(o.id);
    if (first) return; // первый запуск: уже существующие заказы только запоминаем
    fresh.push('🛑 Заказ клиенту на стопе\n' + o['client.name'] + ' — агент ' + [o['user.first_name'], o['user.second_name']].filter(String).join(' ') + '\nЗаказ $' + Math.round(n_(o.total_price)) + ' · ' + String(o.created_date || '').slice(0, 16).replace('T', ' ') + '\nПочему стоп: ' + why.join('; ') + (R.crm ? '\n' + R.crm + '#/credit' : ''));
  });
  P.setProperty('stopSeen', JSON.stringify(seen.slice(-400)));
  if (first) { notify_('🛑 Стоп-отгрузка включена. Заказов клиентам на стопе в этом периоде: ' + (seen.length) + '. Про каждый новый такой заказ напишу сюда' + (R.crm ? '\n' + R.crm + '#/credit' : '')); return; }
  fresh.slice(0, 10).forEach(t => notify_(t));
  if (fresh.length > 10) notify_('…и ещё ' + (fresh.length - 10) + ' заказов клиентам на стопе — смотрите в CRM');
  if (fresh.length) Logger.log('Стоп-отгрузка: сообщений ' + fresh.length);
}

// ---------- архив: всё, что пришло из LINKO, сохраняется по дням и никогда не удаляется ----------
// archive/ГГГГ/ММ/ГГГГ-ММ-ДД/<latest|fast|extra>.json.gz — сжатая копия того же, что лежит в linko-*.json.
// За день файл обновляется не чаще раза в 30 минут (после 21:00 — каждый раз), так что в архиве остаётся состояние на конец дня.
// dayIn: a past day (yesterday's visits) — saved at once, without touching today's 30-minute limit
function archive_(name, text, dayIn) {
  const P = PropertiesService.getScriptProperties(), now = new Date();
  const today = Utilities.formatDate(now, CFG.TZ, 'yyyy-MM-dd'), day = dayIn || today, hour = Number(Utilities.formatDate(now, CFG.TZ, 'H'));
  let last = {}; try { last = JSON.parse(P.getProperty('arch_' + name) || '{}'); } catch (e) { last = {}; }
  if (day === today && last.day === day && Date.now() - (last.at || 0) < 30 * 60000 && hour < 21) return;
  const bytes = Utilities.gzip(Utilities.newBlob(text, 'application/json', name + '.json')).getBytes();
  saveB64ToGithub_('archive/' + day.slice(0, 4) + '/' + day.slice(5, 7) + '/' + day + '/' + name + '.json.gz', Utilities.base64Encode(bytes), 'Архив ' + day + ': ' + name);
  if (day === today) P.setProperty('arch_' + name, JSON.stringify({ day: day, at: Date.now() }));
}
// GitHub refuses a write with 409 / 422 when the file changed after we read its version (sha): another copy of the script
// wrote it at the same moment, or GitHub gave an old version from its cache. Then the current version (GitHub names it in the
// answer, otherwise it is read again without the cache) is taken and the write is repeated — up to 4 times, a little apart.
function saveB64ToGithub_(path, b64, message) {
  const url = 'https://api.github.com/repos/' + CFG.GH_OWNER + '/' + CFG.GH_REPO + '/contents/' + path;
  const h = { Authorization: 'Bearer ' + CFG.GH_TOKEN, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  const shaNow = () => { const cur = fetch_(url + '?t=' + Date.now(), { headers: h, muteHttpExceptions: true }); return cur.getResponseCode() === 200 ? JSON.parse(cur.getContentText()).sha : undefined; };
  // после конфликта (409 «does not match») «contents» GitHub ещё несколько секунд отдаёт старую версию файла из кеша —
  // поэтому версия берётся из дерева git последнего коммита: там кеша нет
  const shaGit = () => {
    try {
      const dir = path.indexOf('/') >= 0 ? path.slice(0, path.lastIndexOf('/')) : '', name = path.slice(path.lastIndexOf('/') + 1);
      const t = fetch_('https://api.github.com/repos/' + CFG.GH_OWNER + '/' + CFG.GH_REPO + '/git/trees/' + encodeURIComponent('HEAD' + (dir ? ':' + dir : '')) + '?t=' + Date.now(), { headers: h, muteHttpExceptions: true });
      if (t.getResponseCode() !== 200) return shaNow();
      const e = (JSON.parse(t.getContentText()).tree || []).filter(x => x.path === name)[0];
      return e ? e.sha : undefined;
    } catch (err) { return shaNow(); }
  };
  let sha = shaNow(), r = null;
  for (let i = 0; i < 6; i++) {
    const body = { message: message, content: b64 }; if (sha) body.sha = sha;
    r = fetch_(url, { method: 'put', headers: h, contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true });
    const code = r.getResponseCode();
    if (code < 300) return;
    if (code !== 409 && code !== 422) break;
    const m = r.getContentText().match(/is at ([0-9a-f]{40})/);
    Utilities.sleep(1000 * (i + 1));
    sha = m ? m[1] : shaGit();
  }
  throw new Error('GitHub не принял файл ' + path + ': ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 200));
}
// ---------- визиты агентов (LINKO «Клиенты → Маршруты»): план дня, кто к кому во сколько вошёл и вышел, что сделал ----------
// Раз в 30 минут: сводка по всем агентам за сегодня (market/agent_plans/), по каждому агенту — его визиты за день
// (market/agent_plans/<id>/) и подробности плана (market/detail_plan/). Ответы LINKO сохраняются целиком, без отбора полей,
// в linko-visits.json и в архив (archive/…/visits.json.gz). В первый запуск дня ещё раз забирается вчерашний день целиком.
function visits_() {
  const P = PropertiesService.getScriptProperties(), now = new Date(), day = Utilities.formatDate(now, CFG.TZ, 'yyyy-MM-dd');
  if (Date.now() - Number(P.getProperty('visitsAt') || 0) < CFG.EXTRA_MIN * 60000) return;
  P.setProperty('visitsAt', String(Date.now()));
  if (P.getProperty('visitsDay') !== day) {
    const y = Utilities.formatDate(new Date(now.getTime() - 86400000), CFG.TZ, 'yyyy-MM-dd');
    try { const v = visitsDay_(y); if (v.n) archive_('visits', JSON.stringify(v.snap), y); } catch (e) { Logger.log('Визиты за вчера: ' + mask_(e.message || e)); }
    P.setProperty('visitsDay', day);
  }
  const v = visitsDay_(day);
  if (!v.n && Object.keys(v.snap.errors).length) { P.deleteProperty('visitsAt'); Logger.log('Визиты: LINKO не ответил — ' + JSON.stringify(v.snap.errors).slice(0, 300)); return; }
  const txt = JSON.stringify(v.snap);
  saveToGithub_('linko-visits.json', txt); try { archive_('visits', txt); } catch (e) { Logger.log('Архив: ' + mask_(e.message || e)); }
  Logger.log('Визиты сохранены: агентов ' + v.n + (Object.keys(v.snap.errors).length ? ' · ошибки: ' + Object.keys(v.snap.errors).join(', ') : ''));
}
function visitsDay_(day) {
  const errors = {}, ask = u => ({ url: CFG.LINKO_API + u, headers: auth_(), muteHttpExceptions: true });
  const read = (r, k) => {
    if (r instanceof Error) { errors[k] = mask_(r.message); return null; }
    const code = r.getResponseCode(); if (code !== 200) { errors[k] = 'LINKO ответил ' + code; return null; }
    try { return visitsTrim_(JSON.parse(r.getContentText())); } catch (e) { errors[k] = 'не JSON'; return null; }
  };
  const res = fetchAll_([ask('market/agent_plans/?date=' + day), ask('staff/working_day/?begin_date=' + day + '&end_date=' + day + '&page=1&page_size=200')]);
  const summary = read(res[0], 'summary'), wd = read(res[1], 'workday');
  // agents: the leaves of the summary tree (branch → supervisor → agent) and the people of the working day
  const ids = {};
  const walk = (x, depth) => {
    if (Array.isArray(x)) { x.forEach(y => walk(y, depth)); return; }
    if (!x || typeof x !== 'object' || depth > 6) return;
    const kids = x.child_data || x.childData;
    if (Array.isArray(kids) && kids.length) { walk(kids, depth + 1); return; }
    if (x.results) { walk(x.results, depth + 1); return; }
    if (Number(x.id) > 0) ids[x.id] = ids[x.id] || String(x.user || x.name || [x.first_name, x.second_name].filter(String).join(' ') || x.id);
  };
  walk(summary, 0);
  ((wd && (wd.results || wd)) || []).forEach(w => { const id = w && (w.id || (w.user && w.user.id)); if (Number(id) > 0 && !ids[id]) ids[id] = [w.first_name, w.second_name].filter(String).join(' ') || String(id); });
  const list = Object.keys(ids).slice(0, 60), agents = {};
  for (let i = 0; i < list.length; i += 10) {
    const part = list.slice(i, i + 10), reqs = [];
    part.forEach(id => { reqs.push(ask('market/agent_plans/' + id + '/?date=' + day + '&with_image=true')); reqs.push(ask('market/detail_plan/?user=' + id + '&date=' + day)); });
    const out = fetchAll_(reqs);
    part.forEach((id, j) => {
      const plan = read(out[2 * j], 'plan_' + id), stats = read(out[2 * j + 1], 'stats_' + id);
      if (plan == null && stats == null) { delete errors['plan_' + id]; delete errors['stats_' + id]; return; } // not an agent with a route
      agents[id] = { name: ids[id], plan: plan, stats: stats };
    });
  }
  return { n: Object.keys(agents).length, snap: { at: new Date().toISOString(), day: day, summary: summary, agents: agents, errors: errors } };
}
// LINKO answers are kept whole; only huge strings (embedded pictures) are cut, so the file stays small
function visitsTrim_(x) {
  if (typeof x === 'string') return x.length > 600 ? x.slice(0, 600) + '…' : x;
  if (Array.isArray(x)) return x.map(visitsTrim_);
  if (x && typeof x === 'object') { const o = {}; Object.keys(x).forEach(k => { o[k] = visitsTrim_(x[k]); }); return o; }
  return x;
}
function notify_(text) {
  if (!CFG.TG_BOT || !CFG.TG_CHAT) return;
  UrlFetchApp.fetch('https://api.telegram.org/bot' + CFG.TG_BOT + '/sendMessage', { method: 'post', contentType: 'application/json', payload: JSON.stringify({ chat_id: CFG.TG_CHAT, text: text }), muteHttpExceptions: true });
}

// ---------- рассрочка по заказам и договоры (правила — inst-rules.json из CRM «Деньги → 📅 Рассрочка и договоры») ----------
// Каждый заказ клиента сам получает график: N частей (обычно 4) — через 7, 14, 21 день и последняя в день срока (обычно 30-й).
// Сколько оплачено по каждому заказу, считается от текущего долга клиента из LINKO («Должники по срокам»): оплаты закрывают
// самые старые заказы, поэтому долг лежит на самых новых. Долг больше, чем сумма известных заказов, — «старый долг», он весь просрочен.
// Файлы в репозитории данных: inst-orders.json — заказы за 180 дней; inst-bal.json — что клиенты взяли и оплатили по месяцам договоров (из баланса LINKO);
// inst-state.json — расчёт для CRM и готовые тексты. Каждое утро (час — из CRM) агенту приходят его клиенты, у которых сегодня
// срок части или есть просрочка (и договоры, где месяц на исходе, а план не выбран), вам — сводка по всем агентам.
const INST_KEEP = 180; // рассрочка бывает на 2–3 месяца: заказы помним полгода
function inst_(data) {
  if (!data.orders || !data.debtors) return;
  const r = ghRaw_('inst-rules.json'); if (r.code !== 200) return; // в CRM ещё не включено
  const R = JSON.parse(r.text); if (!R || !R.on) return;
  const today = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd');
  const L = instLedger_(data.orders, today);
  let M = {}; try { M = instMonths_(L, R, today); } catch (e) { Logger.log('Договоры, закупки по месяцам: ' + mask_(e.message || e)); }
  // the last payment of each client in the plan period (for «когда последний раз платил»)
  const lastPay = {}; (data.pays || []).forEach(x => { const k = instNorm_(get2_(x, 'client.name')), d = String(x.created_date || '').slice(0, 10); if (n_(x.amount) > 0 && d && (!lastPay[k] || d > lastPay[k])) lastPay[k] = d; });
  const S = instCalc_(R, L, data.debtors, M, today, lastPay, data.bal);
  const P = PropertiesService.getScriptProperties();
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify([S.clients, S.contracts, S.texts]), Utilities.Charset.UTF_8));
  if (hash !== P.getProperty('instHash')) { saveToGithub_('inst-state.json', JSON.stringify(S)); P.setProperty('instHash', hash); }
  instSend_(R, S, today, data);
}
function instDay_(d, n) { return Utilities.formatDate(new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5), 'UTC', 'yyyy-MM-dd'); }
function instNorm_(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }
function instR2_(v) { return Math.round(v * 100) / 100; }
function instUsd_(cur) { return !cur || /usd|\$|долл/i.test(cur); }
// LINKO order status: 1 — new, 3 — shipped, 4 — cancelled (a number in the API)
function dead_(s) { const t = String(s == null ? '' : s).trim().toLowerCase(); return t === '4' || /cancel|reject|отмен|отклон/.test(t); }
// a LINKO order (picked or whole) → { id, d, c, cid, a, s, cur }; cancelled / fully returned → null
function instOrder_(o) {
  if (!o || o.id == null || dead_(get2_(o, 'status'))) return null;
  const s = n_(get2_(o, 'total_price')) - n_(get2_(o, 'total_return_price'));
  if (!(s > 0.005)) return null;
  return { id: o.id, d: String(get2_(o, 'created_date') || '').slice(0, 10), c: String(get2_(o, 'client.name') || ''), cid: get2_(o, 'client.id') || null,
    a: [get2_(o, 'user.first_name'), get2_(o, 'user.second_name')].filter(String).join(' '), s: instR2_(s), cur: String(get2_(o, 'currency.name') || '') };
}
function instFetch_(from, to) { return all_('sales/order/?begin_date=' + from + '&end_date=' + to + '&page=1&page_size=500').map(instOrder_).filter(Boolean); }
// orders of the last 75 days: the period file has only orders since the plan start, so older ones are kept here
function instLedger_(orders, today) {
  const f = ghRaw_('inst-orders.json'), cut = instDay_(today, -INST_KEEP), map = {};
  let old = null; if (f.code === 200) try { old = JSON.parse(f.text); } catch (e) { old = null; }
  if (old && Array.isArray(old.orders)) {
    old.orders.forEach(o => { map[o.id] = o; });
    // the window grew (75 → 180 days): the missing older orders are taken from LINKO once
    const P = PropertiesService.getScriptProperties();
    if (P.getProperty('instKeep') !== String(INST_KEEP)) {
      const first = old.orders.reduce((m, o) => (!m || o.d < m ? o.d : m), null);
      if (first && first > cut) instFetch_(cut, instDay_(first, -1)).forEach(o => { if (!map[o.id]) map[o.id] = o; });
      P.setProperty('instKeep', String(INST_KEEP));
    }
  } else instFetch_(cut, today).forEach(o => { map[o.id] = o; }); // first run: the whole window from LINKO at once
  orders.forEach(o => { const x = instOrder_(o); if (x) map[x.id] = x; else if (o && o.id != null) delete map[o.id]; });
  const list = Object.keys(map).map(k => map[k]).filter(o => o.d >= cut).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : n_(a.id) - n_(b.id)));
  const txt = JSON.stringify({ orders: list });
  if (txt !== f.text) saveToGithub_('inst-orders.json', txt);
  return list;
}
// a contract month is the period from the start date: 30.10–29.11, 30.11–29.12… (the day is kept; 31 → the last day of a short month)
function instPeriod_(start, i) {
  const y = Number(start.slice(0, 4)), m0 = Number(start.slice(5, 7)) - 1, d = Number(start.slice(8, 10));
  const at = k => { const last = new Date(Date.UTC(y, m0 + k + 1, 0)).getUTCDate(); return Utilities.formatDate(new Date(Date.UTC(y, m0 + k, Math.min(d, last))), 'UTC', 'yyyy-MM-dd'); };
  return { from: at(i), to: instDay_(at(i + 1), -1) };
}
// the payment date of contract month i: with c.payDay (chosen on the contract in the CRM) — that day of the month, the first one
// after the month starts (30 → the last day of February); without it — the last day of the contract month. Same as INST.dueOf in inst.js
function instDue_(c, i) {
  const s = String(c.start || ''), y = Number(s.slice(0, 4)), m0 = Number(s.slice(5, 7)) - 1, d = Number(s.slice(8, 10));
  const at = (mm, dd) => { const last = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate(); return Utilities.formatDate(new Date(Date.UTC(y, mm, Math.min(dd, last))), 'UTC', 'yyyy-MM-dd'); };
  const from = at(m0 + i, d), pd = Math.round(Number(c.payDay) || 0);
  if (pd >= 1 && pd <= 31) { const a = at(m0 + i, pd); return a > from ? a : at(m0 + i + 1, pd); }
  return instPeriod_(c.start, i).to;
}
// what every client bought (sold − returns) and paid in each contract month — from the LINKO client balance of exactly that period
// («Оплачено» counts cash, card and bank alike): inst-bal.json = { "<from>|<to>": { "<клиент>": { s, p } }, at: { "<from>|<to>": ms } }.
// The running period is asked again every hour, one that ended in the last 5 days every 6 hours, older ones once; up to 4 per run.
function instMonths_(L, R, today) {
  const cs = (R.contracts || []).filter(c => c.start && c.months > 0); if (!cs.length) return {};
  const f = ghRaw_('inst-bal.json'); let B = {}; if (f.code === 200) try { B = JSON.parse(f.text) || {}; } catch (e) { B = {}; }
  // v2 (03.12): «взял» was counted with the wrong sign (LINKO gives sales as a minus) and the months kept the client names
  // from before the 02.12 rename — an older file is thrown away and every month is asked again (8 months per run)
  if (B.v !== 2) B = { v: 2 };
  const at = B.at || {}, need = {};
  cs.forEach(c => { for (let i = 0; i < Number(c.months); i++) { const p = instPeriod_(c.start, i); if (p.from > today) break; need[p.from + '|' + p.to] = p; } });
  const age = k => Date.now() - (at[k] || 0);
  const stale = k => { const p = need[k]; if (!B[k]) return true; if (p.to >= today) return age(k) > 3600000; return p.to >= instDay_(today, -5) && age(k) > 6 * 3600000; };
  const keys = Object.keys(need).filter(stale).sort((a, b) => (need[b].to >= today) - (need[a].to >= today) || (a < b ? 1 : -1)).slice(0, 8); // running ones first, then the newest
  if (!keys.length) return B;
  keys.forEach(k => {
    const p = need[k], to = p.to < today ? p.to : today, out = {};
    const q = 'only_out_stock=False&is_only_delivered=False&last_status=False&exclude_closed_clients=false&only_payment_with_invoice=false&begin_date=' + p.from + '&end_date=' + to;
    all_('stats/client_balances_expanded/?' + q + '&page=1&page_size=500').forEach(c => {
      const u = (c.currencies || []).filter(x => instUsd_(x.name))[0]; if (!u) return;
      // LINKO «Продажи» comes as a minus (Namangan Axmadjon Motorist: order −603.23), returns as a plus: bought = |sales| − |returns|
      const s = instR2_(Math.abs(n_(u.order)) - Math.abs(n_(u.order_return))), pd = instR2_(Math.abs(n_(u.payment)));
      if (s || pd) out[c.name] = { s: s, p: pd };
    });
    B[k] = out; at[k] = Date.now();
  });
  // periods no contract needs any more are dropped, so the file stays small
  Object.keys(B).forEach(k => { if (k !== 'at' && k !== 'v' && !need[k]) { delete B[k]; delete at[k]; } });
  B.at = at;
  saveToGithub_('inst-bal.json', JSON.stringify(B));
  return B;
}
// one order's schedule: parts of s/N due weekly (7, 14, 21…) with the last one on the term day; with a short term — evenly.
// The order's age bucket counts from the end of its term: g — still in the term, o — overdue up to 30 days, r — more than 30 days
// (for an ordinary 30-day order: up to 30 / 31–60 / 61+ days since the goods were taken)
// own: the schedule agreed with the client in the CRM ([{ d: 'YYYY-MM-DD', s }]); its sums are fitted to the order's sum now
// (a return lowers it): the parts keep their dates, the last part takes the difference
function instOwnParts_(o, own) {
  const list = own.filter(p => p && /^\d{4}-\d{2}-\d{2}$/.test(p.d)).map(p => ({ d: p.d, s: n_(p.s) })).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  if (!list.length) return null;
  let acc = 0;
  list.forEach((p, i) => { if (i === list.length - 1) p.s = Math.max(0, o.s - acc); else { p.s = Math.min(p.s, Math.max(0, o.s - acc)); acc += p.s; } });
  return list;
}
function instPlan_(o, left, days, parts, today, own) {
  const paid = o.s - left, list = [], part = o.s / parts, weekly = 7 * (parts - 1) < days;
  const sched = own ? instOwnParts_(o, own) : null;
  if (sched) days = Math.max(0, Math.round((Date.parse(sched[sched.length - 1].d + 'T12:00:00Z') - Date.parse(o.d + 'T12:00:00Z')) / 864e5));
  const raw = sched || Array.from({ length: parts }, (_, i) => ({ d: instDay_(o.d, i + 1 === parts ? days : weekly ? 7 * (i + 1) : Math.round(days * (i + 1) / parts)), s: part }));
  let cum = 0;
  raw.forEach(p => {
    cum += p.s;
    const st = paid >= cum - 0.01 ? 'paid' : p.d < today ? 'late' : p.d === today ? 'today' : 'wait';
    list.push({ d: p.d, s: instR2_(p.s), st: st });
  });
  const want = d => raw.filter(p => p.d <= d).reduce((a, p) => a + p.s, 0);
  const late = Math.max(0, want(instDay_(today, -1)) - paid), now = Math.max(0, want(today) - paid - late);
  const age = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(o.d + 'T12:00:00Z')) / 864e5), over = age - days;
  return { id: o.id, d: o.d, s: o.s, a: o.a, paid: instR2_(paid), left: instR2_(left), late: instR2_(late), today: instR2_(now), parts: list,
    age: age, term: days, over: over, b: over <= 0 ? 'g' : over <= 30 ? 'o' : 'r' };
}
// P — the last payment day of each client in the plan period (from linko-fast), by normalized name
// bal — the LINKO client balance (balRows_): when it is there, each client's debt is his «Баланс на конец», exactly as in LINKO
function instCalc_(R, L, debtors, M, today, P, bal) {
  const own = {}, ctOf = {}, alias = R.alias || {}, agentOf = {}, ordT = R.orders || {};
  Object.keys(R.clients || {}).forEach(k => { own[instNorm_(k)] = R.clients[k]; });
  Object.keys(R.agentOf || {}).forEach(k => { agentOf[instNorm_(k)] = R.agentOf[k]; });
  (R.contracts || []).forEach(c => (c.accounts || []).forEach(a => { ctOf[instNorm_(a)] = c; }));
  const byC = {}; L.forEach(o => { if (instUsd_(o.cur)) (byC[instNorm_(o.c)] = byC[instNorm_(o.c)] || []).push(o); });
  const clients = [], B = balDebt_(bal), seen = {};
  // who owes: with the balance — every client with a minus balance (also one missing from LINKO's debtors list),
  // a client of the debtors list who is not in the balance or is at zero owes nothing (LINKO counts it the same way)
  const list = (debtors || []).map(d => ({ d: d, name: String(d['client.name'] || '') }));
  if (B) {
    list.forEach(e => { seen[instNorm_(e.name)] = 1; });
    (bal || []).forEach(r => { const k = instNorm_(r.name); if (!seen[k] && B[k] > 0.5) { seen[k] = 1; list.push({ d: { 'client.name': r.name }, name: r.name }); } });
  }
  // paid in advance — LINKO subtracts it from «Долги клиентов»; net — that LINKO number itself (all balances together)
  let adv = 0, net = 0; if (B) (bal || []).forEach(r => { net -= n_(r.b); if (n_(r.b) > 0) adv += n_(r.b); });
  list.forEach(e => {
    const d = e.d, name = e.name, k = instNorm_(name), x = own[k] || {}, ct = ctOf[k];
    const cs = Array.isArray(d.currencies) ? d.currencies : [], c = cs.filter(v => /usd|\$|долл/i.test(v.name || ''))[0] || cs[0] || {};
    const D = B ? B[k] || 0 : Math.abs(n_(c.debt_total)) || [c.debt_first, c.debt_second, c.debt_third, c.debt_fourth].reduce((a, v) => a + Math.abs(n_(v)), 0);
    if (!(D > 0.5) || x.ex) return;
    const days = Number(x.days || (ct && ct.days) || R.days || 30), parts = Math.max(1, Number(x.parts || (ct && ct.parts) || R.parts || 4));
    // an order given for its own term (set in the CRM on the order): the parts stay weekly — 60 days of a 30-day / 4-part client → 8 parts
    // an order with its own schedule (dates and sums agreed with the client — «Накладные: сроки» in the CRM) or its own term
    const termOf = o => { const x = ordT[o.id] || {}, t = Number(x.days) || 0; if (Array.isArray(x.plan) && x.plan.length) return { days: days, parts: parts, plan: x.plan }; return t > 0 ? { days: t, parts: Math.max(1, Math.round(parts * t / days)) } : { days: days, parts: parts }; };
    // an invoice whose sum was corrected in the CRM («Накладные: сроки»), or made free as the bonus of another one by a promotion,
    // counts with that sum; while LINKO still has the bigger sum, the difference is not owed and is taken off the debt
    let cut = 0;
    const os = (byC[k] || []).map(o => {
      const x = ordT[o.id] || {}, s = x.free ? 0 : x.sum != null && x.sum !== '' ? Math.max(0, n_(x.sum)) : null;
      if (s == null || Math.abs(s - o.s) < 0.005) return o;
      if (s < o.s) cut += o.s - s;
      return Object.assign({}, o, { s: s });
    }).reverse(), orders = [];
    let left = Math.max(0, D - cut); // newest first: the debt sits on the newest orders
    os.forEach(o => {
      const l = Math.min(o.s, Math.max(0, left)); left -= l; if (l <= 0.005) return;
      const t = termOf(o), x = ordT[o.id] || {}, p = instPlan_(o, l, t.days, t.parts, today, t.plan);
      orders.push(Object.assign(p, { own: !!t.plan || t.days !== days, cond: String(x.cond || '').slice(0, 120), spec: !!x.spec }));
    });
    orders.reverse();
    const old = instR2_(Math.max(0, left)), sum = key => instR2_(orders.reduce((a, o) => a + o[key], 0)), inB = b => instR2_(orders.filter(o => o.b === b).reduce((a, o) => a + o.left, 0));
    const next = orders.map(o => o.parts.filter(p => p.d > today && p.st !== 'paid')[0]).filter(Boolean).sort((a, b) => (a.d < b.d ? -1 : 1))[0] || null;
    const lastA = (byC[k] || []).length ? byC[k][byC[k].length - 1].a : '';
    const resp = [d['client.responsible_agent.first_name'], d['client.responsible_agent.second_name']].filter(String).join(' ');
    clients.push({ name: name, agent: agentOf[k] || alias[lastA] || alias[resp] || lastA || resp || 'Без агента',
      phone: d['client.phone'] || d['market.phone'] || '', debt: instR2_(D), old: old, late: instR2_(old + sum('late')), today: sum('today'), next: next,
      // the three baskets: a debt older than the known orders (more than 75 days) is red
      g: inB('g'), o: inB('o'), r: instR2_(inB('r') + old), since: old > 0.5 ? null : orders.length ? orders[0].d : null, age: old > 0.5 ? INST_KEEP + 1 : orders.length ? orders[0].age : 0,
      lastPay: (P || {})[k] || null,
      type: ct ? 'contract' : /\bspe?t?s\b|спец/i.test(name) ? 'spec' : '', contract: ct ? ct.id : null, days: days, parts: parts, orders: orders });
  });
  clients.sort((a, b) => b.r - a.r || b.o - a.o || b.late - a.late || b.debt - a.debt);
  const contracts = instContracts_(R, M, today);
  return { at: new Date().toISOString(), day: today, days: R.days || 30, parts: R.parts || 4, clients: clients, contracts: contracts, adv: B ? instR2_(adv) : null, net: B ? instR2_(net) : null, texts: instTexts_(R, clients, contracts, today) };
}
// contracts: the purchase plan of each month (c.plan[i]; a contract without it — the same c.monthly every month)
// against what the contract's accounts bought that month
function instPlanOf_(c, i) { return Array.isArray(c.plan) && c.plan[i] != null ? Number(c.plan[i]) || 0 : Number(c.monthly) || 0; }
// fact — what the accounts bought in that contract month, paid — what they paid in it (null: LINKO not asked yet)
function instContracts_(R, M, today) {
  const days = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
  return (R.contracts || []).filter(c => c.start && c.months > 0).map(c => {
    const list = [], acc = (c.accounts || []).map(instNorm_), end = instPeriod_(c.start, Number(c.months) - 1).to;
    for (let i = 0; i < Number(c.months); i++) {
      const p = instPeriod_(c.start, i); if (p.from > today) break;
      const got = M[p.from + '|' + p.to] || null; let fact = null, paid = null;
      if (got) { fact = 0; paid = 0; Object.keys(got).forEach(n => { if (acc.indexOf(instNorm_(n)) >= 0) { fact += got[n].s || 0; paid += got[n].p || 0; } }); fact = instR2_(fact); paid = instR2_(paid); }
      list.push({ m: p.from.slice(0, 7), from: p.from, to: p.to, due: instDue_(c, i), plan: instPlanOf_(c, i), fact: fact, paid: paid });
    }
    let total = 0; for (let i = 0; i < Number(c.months); i++) total += instPlanOf_(c, i);
    const sum = k => instR2_(list.reduce((a, x) => a + (x[k] || 0), 0));
    const cur = list.filter(x => x.from <= today && today <= x.to)[0] || null;
    return { id: c.id, title: c.title || (c.accounts || []).join(' + '), accounts: c.accounts || [], monthly: Number(c.monthly) || 0, total: instR2_(total), months: Number(c.months), start: c.start, end: end,
      active: today >= c.start && today <= end, daysLeft: days(today, end), curLeft: cur ? days(today, cur.due) : null, cur: cur, list: list,
      bought: sum('fact'), paid: sum('paid'), agent: c.agent || '' };
  });
}
function instTexts_(R, clients, contracts, today) {
  const f = v => '$' + Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' '), dm = d => d.slice(8, 10) + '.' + d.slice(5, 7);
  // a contract worth a reminder: its month is ending (10 days or less) and the month's sum is not bought or not paid
  // (the client both buys and pays the contract sum every month), or the contract ends within 30 days
  const ctAlert = c => c.active && ((c.cur && c.cur.fact != null && (c.cur.fact < c.cur.plan || (c.cur.paid || 0) < c.cur.plan) && c.curLeft <= 10) || c.daysLeft <= 30);
  const ctLine = c => '📄 Договор «' + c.title + '»: ' + (c.cur && c.cur.fact != null ? 'с ' + dm(c.cur.from) + ' по ' + dm(c.cur.to) + ' взял ' + f(c.cur.fact) + ' из ' + f(c.cur.plan) + ', оплатил ' + f(c.cur.paid || 0) + ' из ' + f(c.cur.plan) +
    ((c.cur.paid || 0) < c.cur.plan ? ' — осталось оплатить ' + f(c.cur.plan - (c.cur.paid || 0)) + (c.curLeft < 0 ? ', срок был ' + dm(c.cur.due) + ' — просрочено' : c.curLeft === 0 ? ' сегодня (' + dm(c.cur.due) + ')' : ' до ' + dm(c.cur.due) + ' (' + c.curLeft + ' дн.)') : ' ✓') : 'план в этом месяце ' + f(c.cur ? c.cur.plan : c.monthly)) + (c.daysLeft <= 30 ? ' · договор заканчивается ' + dm(c.end) + ' (через ' + c.daysLeft + ' дн.)' : '');
  // the morning list of an agent: 🔴 61+ days first (return the goods or take the money), then 🟠 31–60 days (take the money this week),
  // then 🟢 — clients with a part due today or a weekly part late; for each: when the goods were taken, the last payment, the orders
  const red = c => c.r > 0.5, orange = c => !red(c) && c.o > 0.5, green = c => !red(c) && !orange(c) && (c.today > 0.5 || c.late > 0.5);
  const due = clients.filter(c => red(c) || orange(c) || green(c));
  const tag = c => (c.type === 'contract' ? ' [договор]' : c.type === 'spec' ? ' [спец]' : '');
  const one = (c, i) => {
    const L = [(i + 1) + ') ' + c.name + tag(c) + ' · долг ' + f(c.debt) + (c.phone ? ' · ☎ ' + c.phone : '')];
    L.push('   товар брал ' + (c.since ? dm(c.since) + ' (' + c.age + ' дн. назад)' : 'больше ' + INST_KEEP + ' дн. назад') + ' · ' + (c.lastPay ? 'последняя оплата ' + dm(c.lastPay) : 'в этом периоде не платил'));
    if (red(c) || orange(c)) L.push('   ' + [c.r > 0.5 ? '🔴 61+ дн.: ' + f(c.r) : '', c.o > 0.5 ? '🟠 31–60 дн.: ' + f(c.o) : '', c.g > 0.5 ? '🟢 в сроке: ' + f(c.g) : ''].filter(String).join(' · '));
    else L.push('   ' + [c.late > 0.5 ? '⚠ просрочена часть ' + f(c.late) : '', c.today > 0.5 ? '📅 сегодня ' + f(c.today) : ''].filter(String).join(' · '));
    c.orders.filter(o => red(c) || orange(c) ? o.b !== 'g' : true).slice(0, 6).forEach(o => L.push('   • №' + o.id + ' от ' + dm(o.d) + ' — осталось ' + f(o.left) + ' · ' + o.age + ' дн.' + (o.term !== 30 ? ' (срок ' + o.term + ' дн.)' : '')));
    if (c.old > 0.5) L.push('   • долг старше ' + INST_KEEP + ' дн.: ' + f(c.old));
    const ct = c.contract != null && contracts.filter(x => x.id === c.contract)[0]; if (ct && ctAlert(ct)) L.push('   ' + ctLine(ct));
    return L.join('\n');
  };
  const sumB = (l, k) => l.reduce((a, c) => a + (c[k] || 0), 0);
  const head = (list, who) => {
    const R2 = list.filter(red), O2 = list.filter(c => c.o > 0.5), G2 = list.filter(c => c.g > 0.5);
    return '📋 Дебиторка — ' + dm(today) + (who ? ' · ' + who : '') + '\nДолг ' + (who ? 'ваших клиентов ' : 'клиентов ') + f(sumB(list, 'debt')) +
      '\n🔴 61+ дн.: ' + f(sumB(list, 'r')) + ' (' + R2.length + ' кл.) · 🟠 31–60: ' + f(sumB(list, 'o')) + ' (' + O2.length + ') · 🟢 до 30: ' + f(sumB(list, 'g')) + ' (' + G2.length + ')' +
      '\nСегодня срок частей: ' + f(sumB(list, 'today')) + ' (' + list.filter(c => c.today > 0.5).length + ' кл.)';
  };
  const block = (title, list) => (list.length ? '\n\n' + title + '\n' + list.map(one).join('\n\n') : '');
  // every invoice of a client without a contract: a day before its term, on the day, and every day while it is overdue
  const tmr = instDay_(today, 1), inv = { tmr: [], today: [], late: [] };
  clients.filter(c => c.type !== 'contract').forEach(c => c.orders.forEach(o => {
    const base = { c: c, o: o };
    // what is still unpaid of the parts due on a day (a part can be partly paid already)
    const dueOn = d => { let cum = 0, s = 0; o.parts.forEach(p => { const before = cum; cum += p.s; if (p.d === d) s += Math.max(0, Math.min(p.s, cum - Math.max(o.paid, before))); }); return instR2_(s); };
    const t1 = dueOn(tmr);
    if (o.late > 0.5) inv.late.push(Object.assign({ s: o.late, from: o.parts.filter(p => p.st === 'late')[0] }, base));
    if (o.today > 0.5) inv.today.push(Object.assign({ s: o.today }, base));
    if (t1 > 0.5) inv.tmr.push(Object.assign({ s: t1 }, base));
  }));
  const invLine = (x, withAgent) => '• ' + x.c.name + (withAgent ? ' (' + x.c.agent + ')' : '') + ' · накл. №' + x.o.id + ' от ' + dm(x.o.d) + ' — ' + f(x.s) +
    (x.from ? ', срок был ' + dm(x.from.d) : '') + ' · по накладной осталось ' + f(x.o.left) + (x.o.cond ? '\n   условия: ' + x.o.cond : '') + (x.c.phone ? '\n   ☎ ' + x.c.phone : '');
  const invText = (pick, withAgent) => {
    const L = [], sec = (title, list) => { if (list.length) L.push(title + ' — ' + f(list.reduce((a, x) => a + x.s, 0)) + '\n' + list.map(x => invLine(x, withAgent)).join('\n')); };
    sec('⚠ ПРОСРОЧЕНО по накладным', inv.late.filter(pick));
    sec('📅 Сегодня срок оплаты', inv.today.filter(pick));
    sec('🔔 Завтра срок оплаты', inv.tmr.filter(pick));
    return L.join('\n\n');
  };
  const agents = {}, names = {};
  due.forEach(c => { names[c.agent] = 1; }); contracts.filter(ctAlert).forEach(c => { if (c.agent) names[c.agent] = 1; });
  [].concat(inv.late, inv.today, inv.tmr).forEach(x => { names[x.c.agent] = 1; });
  Object.keys(names).forEach(a => {
    const all = clients.filter(c => c.agent === a), mine = due.filter(c => c.agent === a), cts = contracts.filter(c => ctAlert(c) && c.agent === a && !mine.some(x => x.contract === c.id));
    const it = invText(x => x.c.agent === a, false);
    agents[a] = (it ? '🧾 Накладные — ' + dm(today) + '\n\n' + it + '\n\n' : '') + head(all, a) + block('🔴 СРОЧНО — 61+ дней: вернуть товар или забрать деньги', mine.filter(red)) + block('🟠 31–60 дней — забрать деньги на этой неделе', mine.filter(orange)) +
      block('🟢 До 30 дней — сегодня срок части', mine.filter(green)) + (cts.length ? '\n\n' + cts.map(ctLine).join('\n') : '');
  });
  const invAll = invText(() => true, true);
  // to you (when the Excel report is off): per agent the three baskets, then the red clients in one line each
  const byA = {}; clients.forEach(c => { (byA[c.agent] = byA[c.agent] || []).push(c); });
  const me = [head(clients, ''), ''].concat(Object.keys(byA).sort().map(a => {
    const l = byA[a], r = l.filter(red);
    return '👤 ' + a + ': 🔴 ' + f(sumB(l, 'r')) + ' · 🟠 ' + f(sumB(l, 'o')) + ' · 🟢 ' + f(sumB(l, 'g')) + (r.length ? '\n' + r.map(c => '  • ' + c.name + ' — 🔴 ' + f(c.r) + ', брал ' + (c.since ? dm(c.since) : '> ' + INST_KEEP + ' дн.')).join('\n') : '');
  })).join('\n');
  const cts = contracts.filter(ctAlert);
  return { me: me + (cts.length ? '\n\n' + cts.map(ctLine).join('\n') : '') + (R.crm ? '\n\nПодробно: ' + R.crm + '#/debt' : ''), agents: agents, due: due.length + cts.length,
    // to you, besides the Excel report: the invoices due tomorrow, today and overdue, one line each
    inv: invAll ? '🧾 Накладные — сроки оплаты ' + dm(today) + '\n\n' + invAll + (R.crm ? '\n\nВсе накладные: ' + R.crm + '#/invo' : '') : '',
    invN: { tmr: inv.tmr.length, today: inv.today.length, late: inv.late.length } };
}
// a long text in several Telegram messages (limit 4096)
function instTg_(chat, text) {
  const parts = []; let cur = '';
  String(text).split('\n').forEach(l => { if ((cur + '\n' + l).length > 3800) { parts.push(cur); cur = l; } else cur = cur ? cur + '\n' + l : l; });
  if (cur) parts.push(cur);
  parts.forEach(p => UrlFetchApp.fetch('https://api.telegram.org/bot' + CFG.TG_BOT + '/sendMessage', { method: 'post', contentType: 'application/json', payload: JSON.stringify({ chat_id: String(chat), text: p, disable_web_page_preview: true }), muteHttpExceptions: true }));
}
// once a day after the hour set in the CRM (not on Sunday unless allowed): to every agent with a linked chat his list, to you —
// the Excel report (instReport_; as text if R.meXlsx is off or the file could not be made). F — linko-fast data of this run
function instSend_(R, S, today, F) {
  if (!CFG.TG_BOT || R.send === false) return;
  const t = new Date(), hour = Number(Utilities.formatDate(t, CFG.TZ, 'H')), dow = Number(Utilities.formatDate(t, CFG.TZ, 'u'));
  if (hour < Number(R.hour == null ? 9 : R.hour) || (dow === 7 && !R.sunday)) return;
  const P = PropertiesService.getScriptProperties(); if (P.getProperty('instSent') === today) return;
  P.setProperty('instSent', today); // first: a failure below must not send the same list again every 5 minutes
  let n = 0;
  if (R.agents !== false) Object.keys(S.texts.agents).forEach(a => { const ch = (R.chats || {})[a]; if (ch) { try { instTg_(ch, S.texts.agents[a]); n++; } catch (e) { Logger.log('Рассрочка, агенту ' + a + ': ' + mask_(e.message || e)); } } });
  const me = R.me || CFG.TG_CHAT, text = () => { if (S.texts.due) try { instTg_(me, S.texts.me); n++; } catch (e) { Logger.log('Рассрочка, вам: ' + mask_(e.message || e)); } };
  if (me && S.texts.inv) try { instTg_(me, S.texts.inv); n++; } catch (e) { Logger.log('Накладные, вам: ' + mask_(e.message || e)); }
  if (me && R.meXlsx !== false) {
    try {
      const x = ghRaw_('linko-extra.json'), X = x.code === 200 ? (JSON.parse(x.text).data || {}) : {};
      const rep = instReport_(R, S, F || {}, X, today); instSendFile_(me, rep.blob, rep.caption); n++;
    } catch (e) { Logger.log('Отчёт Excel не получился, отправляю текстом: ' + mask_(e.message || e)); text(); }
  } else if (me) text();
  Logger.log('Рассрочка: напоминаний отправлено ' + n);
}

// ---------- дисциплина: заявки агентов и сообщения в Telegram (правила — disc-rules.json из CRM «Агенты → Дисциплина») ----------
// Заявка: агент в кабинете выбирает «больничный / командировка / отпросился…», дни и причину → inbox/ (CRM показывает её руководителю,
// тот подтверждает или отклоняет — агенту приходит ответ) + сообщение руководителю сразу.
// Опоздание: как только пришёл первый фотоотчёт позже начала дня — агенту «опоздание N мин, штраф …» (один раз в день).
// Авто-невыход: в час из CRM (обычно 12:00) нет первого отчёта, а визиты в плане есть — агенту «отмечен невыход», вам — сводка явки.
// Если отчёт потом всё же пришёл — агенту «невыход снят, считается опоздание». Не пишем: в воскресенье, при отметке дня
// (больничный, командировка…), свободном графике и «без учёта». CRM считает то же самое по тем же правилам (disc.js).
const ABS_TYPES = { leave: 'Отпросился на день', half: 'Полдня — отпросился', sick: 'Больничный', trip: 'Командировка', family: 'Семейные обстоятельства', other: 'Другая причина' };
function absReq_(p, snap) {
  if (!snap.disc || !snap.agent) return { error: 'Дисциплина для этого кабинета не включена' };
  const type = String(p.type || ''), from = String(p.from || ''), to = String(p.to || from), note = String(p.note || '').trim().slice(0, 300);
  if (!ABS_TYPES[type]) return { error: 'Выберите, что за отсутствие' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) return { error: 'Проверьте даты' };
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 60) return { error: 'Не больше 60 дней за раз' };
  if (!note) return { error: 'Напишите причину' };
  const stamp = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'), uid = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const rec = { at: new Date().toISOString(), agent: snap.agent, act: 'absreq', uid: uid, type: type, from: from, to: to, note: note };
  saveB64ToGithub_('inbox/' + stamp + '/' + uid + '.json', Utilities.base64Encode(JSON.stringify(rec), Utilities.Charset.UTF_8), 'Кабинет: заявка на отсутствие');
  const dm = d => d.slice(8, 10) + '.' + d.slice(5, 7);
  try { notify_('📝 Заявка от ' + snap.agent + ': ' + ABS_TYPES[type] + ', ' + (from === to ? dm(from) : dm(from) + '–' + dm(to)) + '\nПричина: ' + note + '\nПодтвердить: CRM → Агенты → Дисциплина'); } catch (e) { Logger.log('Заявка: сообщение не ушло ' + mask_(e.message || e)); }
  return { ok: true };
}
function discNotify_() {
  if (!CFG.TG_BOT) return;
  const t = new Date(), dow = Number(Utilities.formatDate(t, CFG.TZ, 'u')); if (dow === 7) return;
  const mm = s => (s && /^\d{2}:\d{2}/.test(s) ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)) : null);
  const now = Number(Utilities.formatDate(t, CFG.TZ, 'H')) * 60 + Number(Utilities.formatDate(t, CFG.TZ, 'm'));
  const r = ghRaw_('disc-rules.json'); if (r.code !== 200) return;
  const R = JSON.parse(r.text); if (!R || (R.tell === undefined ? R.notify : R.tell) === false) return;
  const start = mm(R.start || '09:00'), auto = mm(R.autoAbs);
  if (start === null || now < start || now > 16 * 60) return; // LINKO is asked from the start of the day until 16:00
  const today = Utilities.formatDate(t, CFG.TZ, 'yyyy-MM-dd'), P = PropertiesService.getScriptProperties(), key = 'discsent_' + today;
  P.deleteProperty('discsent_' + Utilities.formatDate(new Date(t.getTime() - 864e5), CFG.TZ, 'yyyy-MM-dd'));
  let sent = {}; try { sent = JSON.parse(P.getProperty(key) || '{}'); } catch (e) { sent = {}; }
  const words = s => String(s || '').toLowerCase().split(/\s+/).filter(String).sort().join(' '), alias = {};
  Object.keys(R.alias || {}).forEach(k => { alias[words(k)] = R.alias[k]; });
  const marks = (R.marks || {})[today] || {}, f0 = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '), late = [], miss = [];
  const gps = !!R.gpsFrom && today >= R.gpsFrom; // опоздания считаются по выезду из дома (GPS): о них агентам пишет CRM (disc.js tellLate)
  let changed = false;
  const tell = (k, agent, text) => { if (sent[k]) return; sent[k] = 1; changed = true; const ch = (R.chats || {})[agent]; if (ch) try { instTg_(ch, text); } catch (e) { Logger.log('Дисциплина, агенту ' + agent + ': ' + mask_(e.message || e)); } };
  all_('staff/working_day/?begin_date=' + today + '&end_date=' + today + '&page=1&page_size=200').forEach(w => {
    const name = [w.first_name, w.second_name].filter(String).join(' '), agent = alias[words(name)] || name;
    if (!agent || (R.skip || {})[agent] || (R.free || {})[agent] || marks[agent]) return;
    const fr = String(get2_(w, 'first_done_task_time.date') || ''), first = fr.slice(0, 10) === today ? fr.slice(11, 16) : '', plan = n_(w.total_tasks_by_market);
    if (first) {
      const lm = Math.max(0, mm(first) - start);
      if (lm > 0 && !gps) {
        late.push(agent + ' — ' + first + ' (' + lm + ' мин)');
        tell('l_' + agent, agent, '⏰ ' + agent + ', первый фотоотчёт сегодня в ' + first + ', начало рабочего дня — ' + R.start + '.\nОпоздание ' + lm + ' мин' + (R.fine ? ', штраф ' + f0(lm * R.fine) + ' сум' : '') + '.\nЕсли была причина — отправьте заявку в кабинете: «Дисциплина» → «📝 Отсутствие».');
      }
      if (sent['a_' + agent]) tell('b_' + agent, agent, '✅ Первый фотоотчёт получен в ' + first + ' — невыход снят' + (gps ? '.' : ', считается опоздание.'));
    } else if (auto !== null && now >= auto && plan > 0) {
      miss.push(agent);
      tell('a_' + agent, agent, '❗ ' + agent + ', сегодня до ' + R.autoAbs + ' нет первого фотоотчёта — день отмечен как невыход.\nЕсли есть причина — отправьте заявку в кабинете: «Дисциплина» → «📝 Отсутствие».');
    }
  });
  // to you: the attendance at the auto-невыход time, once a day
  if (auto !== null && now >= auto && !sent.sum) {
    sent.sum = 1; changed = true;
    const me = R.me || CFG.TG_CHAT;
    if (me && (late.length || miss.length)) try { instTg_(me, '📋 Явка на ' + R.autoAbs + ', ' + today.slice(8, 10) + '.' + today.slice(5, 7) + '\n' + (miss.length ? '❗ Нет отчёта — невыход: ' + miss.join(', ') : '✓ Невыходов нет') + (late.length ? '\n⏰ Опоздали: ' + late.join('; ') : gps ? '\n⏰ Опоздания — по GPS, смотрите в CRM' : '\n✓ Опозданий нет') + '\nПодробно: CRM → Агенты → Дисциплина'); } catch (e) { Logger.log('Дисциплина, вам: ' + mask_(e.message || e)); }
  }
  if (changed) P.setProperty(key, JSON.stringify(sent));
}

// ---------- утренний Excel-отчёт руководителю (вместо длинного списка в Telegram) ----------
// Один файл: сводка и цифры по агентам, кому платить сегодня, долгая просрочка с подсказкой «что делать», заказы в долг по частям,
// продажи, оплаты, что заканчивается на складе, договоры. Строится прямо здесь (без Google Таблиц и Диска — новых разрешений не нужно)
// из тех же данных, что и рассрочка: заказы, оплаты и должники из LINKO (linko-fast), рекомендация склада (linko-extra), расчёт inst_.
// Приходит каждое утро вместе с напоминаниями (час — из CRM); кнопка в CRM присылает его сразу (doGet ?report=1).

// a small .xlsx writer: sheets = [{ name, cols: [widths], rows: [[cell…]], freeze: rows, filter: [row, cols, lastRow] }], cell = value | { v, s }
// styles: 0 text, 1 header, 2 money, 3 money red bold, 4 text red bold, 5 title, 6 money bold, 7 text bold, 8 percent,
// 9 text on red, 10 money on red, 11 text on yellow, 12 money on yellow, 13 wrapped text, 14 grey note
function xlsx_(sheets, fileName) {
  const x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const col = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const sheetXml = sh => {
    const rows = sh.rows.map((r, i) => '<row r="' + (i + 1) + '">' + (r || []).map((c, j) => {
      if (c == null || c === '') return '';
      const o = typeof c === 'object' ? c : { v: c }; if (o.v == null || o.v === '') return o.s ? '<c r="' + col(j) + (i + 1) + '" s="' + o.s + '"/>' : '';
      const ref = col(j) + (i + 1), st = o.s ? ' s="' + o.s + '"' : '';
      return typeof o.v === 'number' && isFinite(o.v) ? '<c r="' + ref + '"' + st + '><v>' + o.v + '</v></c>' : '<c r="' + ref + '"' + st + ' t="inlineStr"><is><t xml:space="preserve">' + x(o.v) + '</t></is></c>';
    }).join('') + '</row>').join('');
    const freeze = sh.freeze ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="' + sh.freeze + '" topLeftCell="A' + (sh.freeze + 1) + '" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
    const cols = sh.cols ? '<cols>' + sh.cols.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' : '';
    const af = sh.filter && sh.filter[2] > sh.filter[0] ? '<autoFilter ref="A' + sh.filter[0] + ':' + col(sh.filter[1] - 1) + sh.filter[2] + '"/>' : '';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + freeze + cols + '<sheetData>' + rows + '</sheetData>' + af + '</worksheet>';
  };
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="0%"/></numFmts>' +
    '<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFC00000"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF707070"/><name val="Calibri"/></font></fonts>' +
    '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F0"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFDE2E1"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills>' +
    '<borders count="2"><border/><border><bottom style="thin"><color rgb="FF9AA9B8"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="15">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="164" fontId="2" fillId="0" borderId="0" applyNumberFormat="1" applyFont="1"/>' +
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" applyFont="1"/>' +
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyFont="1"/>' +
    '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" applyNumberFormat="1" applyFont="1"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" applyFont="1"/>' +
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="3" borderId="0" applyFill="1"/>' +
    '<xf numFmtId="164" fontId="2" fillId="3" borderId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="4" borderId="0" applyFill="1"/>' +
    '<xf numFmtId="164" fontId="1" fillId="4" borderId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' +
    '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" applyFont="1"/>' +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  const names = {}, safe = (n, i) => { let s = String(n).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31) || 'Лист' + (i + 1); while (names[s]) s = s.slice(0, 28) + ' ' + i; names[s] = 1; return s; };
  const list = sheets.map((sh, i) => ({ sh: sh, name: safe(sh.name, i) }));
  const B = (path, text) => Utilities.newBlob(text, 'application/xml', path);
  const files = [
    B('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + list.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>'),
    B('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    B('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + list.map((s, i) => '<sheet name="' + x(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>'),
    B('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (list.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    B('xl/styles.xml', styles),
  ].concat(list.map((s, i) => B('xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml(s.sh))));
  return Utilities.zip(files, fileName).setContentType('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

// the report itself. R — inst-rules, S — the result of instCalc_, F — linko-fast data (orders, items, pays, debtors), X — linko-extra data
function instReport_(R, S, F, X, today) {
  const dm = d => (d ? d.slice(8, 10) + '.' + d.slice(5, 7) : ''), dRu = d => (d ? dm(d) + '.' + d.slice(0, 4) : '');
  const days = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
  const yday = instDay_(today, -1), from = planFrom_(today), agentOf = {}, alias = R.alias || {};
  Object.keys(R.agentOf || {}).forEach(k => { agentOf[instNorm_(k)] = R.agentOf[k]; });
  const user = o => [get2_(o, 'user.first_name'), get2_(o, 'user.second_name')].filter(String).join(' ');
  const agent = (client, u) => agentOf[instNorm_(client)] || alias[u] || u || 'Без агента';
  const M = v => ({ v: Math.round(v || 0), s: 2 }), MR = v => (v > 0.5 ? { v: Math.round(v), s: 3 } : M(v)), H = t => ({ v: t, s: 1 }), MB = v => ({ v: Math.round(v || 0), s: 6 });
  const MR0 = (v, plan) => (v + 0.5 < plan ? { v: Math.round(v), s: 3 } : { v: Math.round(v), s: 6 });
  // how late each debtor is: the oldest overdue part; a debt older than the known orders counts as more than 75 days
  const cl = S.clients.map(c => {
    const lateParts = []; c.orders.forEach(o => o.parts.forEach(p => { if (p.st === 'late') lateParts.push(p.d); }));
    const oldest = lateParts.sort()[0], lateDays = c.old > 0.5 ? Math.max(INST_KEEP + 1, oldest ? days(oldest, today) : 0) : oldest ? days(oldest, today) : 0;
    return Object.assign({}, c, { lateDays: lateDays });
  });
  // what to do with a debtor by his basket (🔴 61+ / 🟠 31–60 / 🟢 in the term) and how old the goods are
  const todo = c => (c.r > 0.5 ? (c.age > 120 ? 'Стоп-отгрузка. Руководитель лично: погасить сейчас или вернуть товар' : 'Срочно: вернуть товар или забрать деньги; новые заказы — только с оплатой') : c.o > 0.5 ? 'Забрать деньги на этой неделе' : c.late > 0.5 ? 'Напомнить о просроченной части' : 'В сроке');
  // orders and payments of the plan period (linko-fast), in dollars
  const ords = (F.orders || []).map(o => { const x = instOrder_(o); return x && instUsd_(x.cur) ? Object.assign(x, { agent: agent(x.c, x.a) }) : null; }).filter(Boolean);
  const pays = (F.pays || []).filter(p => instUsd_(get2_(p, 'currency.name')) && n_(p.amount) > 0 && !p.order_return && !/return|возврат/i.test(String(p.type)))
    .map(p => ({ d: String(p.created_date || p.accepted_time || '').slice(0, 10), t: String(p.created_date || '').slice(11, 16), c: String(get2_(p, 'client.name') || ''), s: n_(p.amount), u: user(p), type: String(p.payment_type || p.type || '') }))
    .map(p => Object.assign(p, { agent: agent(p.c, p.u) }));
  const agents = {}, A = a => (agents[a] = agents[a] || { debtors: 0, debt: 0, late: 0, today: 0, g: 0, o: 0, long: 0, longN: 0, sold: 0, ords: 0, ydSold: 0, paid: 0, ydPaid: 0, tdPaid: 0 });
  cl.forEach(c => { const a = A(c.agent); a.debtors++; a.debt += c.debt; a.late += c.late; a.today += c.today; a.g += c.g || 0; a.o += c.o || 0; a.long += c.r || 0; if (c.r > 0.5) a.longN++; });
  ords.forEach(o => { const a = A(o.agent); a.sold += o.s; a.ords++; if (o.d === yday) a.ydSold += o.s; });
  pays.forEach(p => { const a = A(p.agent); a.paid += p.s; if (p.d === yday) a.ydPaid += p.s; if (p.d === today) a.tdPaid += p.s; });
  const sum = (l, k) => l.reduce((s, x) => s + (x[k] || 0), 0), names = Object.keys(agents).sort(), all = names.map(n => agents[n]);
  const due = cl.filter(c => c.late > 0.5 || c.today > 0.5).sort((a, b) => a.agent.localeCompare(b.agent) || b.late - a.late || b.today - a.today);
  const long = cl.filter(c => c.r > 0.5).sort((a, b) => b.r - a.r || b.age - a.age);
  const ctNeed = (S.contracts || []).filter(k => k.active && k.cur && k.cur.fact != null && ((k.cur.paid || 0) < k.cur.plan || k.cur.fact < k.cur.plan));
  const sheets = [];

  // 1) Сводка
  // the total exactly as LINKO shows it («Долги клиентов» = all balances: debts minus advances); an old state without it — the debtors' sum
  const net = S.net != null ? S.net : sum(cl, 'debt'), adv = S.adv || 0;
  const kpi = [
    ['Долг клиентов (как в LINKO)', net, adv > 0.5 ? 'должники ' + cl.length + ' кл. — $' + Math.round(sum(cl, 'debt')) + ', минус авансы клиентов $' + Math.round(adv) : cl.length + ' кл.', 6], ['Просрочено по рассрочке', sum(cl, 'late'), cl.filter(c => c.late > 0.5).length + ' кл. — лист «Оплатить сегодня»', 3],
    ['Срок оплаты сегодня', sum(cl, 'today'), cl.filter(c => c.today > 0.5).length + ' кл.', 6], ['🔴 61+ дней — вернуть товар / забрать деньги', sum(cl, 'r'), long.length + ' кл. — лист «Должники по срокам»', 3], ['🟠 31–60 дней — забрать деньги', sum(cl, 'o'), cl.filter(c => c.o > 0.5).length + ' кл.', 3], ['🟢 До 30 дней — в сроке', sum(cl, 'g'), cl.filter(c => c.g > 0.5).length + ' кл.', 6],
    ['Продажи с ' + dm(from), sum(ords, 's'), ords.length + ' заказов', 6], ['Оплаты с ' + dm(from), sum(pays, 's'), pays.length + ' оплат', 6],
    ['Продажи вчера (' + dm(yday) + ')', sum(ords.filter(o => o.d === yday), 's'), ords.filter(o => o.d === yday).length + ' заказов', 6], ['Оплаты вчера (' + dm(yday) + ')', sum(pays.filter(p => p.d === yday), 's'), pays.filter(p => p.d === yday).length + ' оплат', 6],
    ['Договоры: план месяца не выполнен', ctNeed.length, 'лист «Договоры»', 7],
  ];
  const sv = [[{ v: 'MITAL — отчёт на ' + dRu(today), s: 5 }], [{ v: 'Данные LINKO: заказы, оплаты, долги. Суммы в $. Рассрочка: ' + (R.parts || 4) + ' части за ' + (R.days || 30) + ' дней. Лучше смотреть на компьютере.', s: 14 }], []];
  kpi.forEach(k => sv.push([{ v: k[0], s: 7 }, { v: Math.round(k[1]), s: k[3] }, { v: k[2], s: 14 }]));
  sv.push([], [{ v: 'По агентам', s: 5 }]);
  const hRow = sv.length + 1;
  sv.push(['Агент', 'Клиентов с долгом', 'Долг', '🔴 61+ дн.', 'Клиентов 🔴', '🟠 31–60 дн.', '🟢 до 30 дн.', 'Срок сегодня', 'Продажи за период', 'Заказов', 'Продажи вчера', 'Оплаты за период', 'Оплаты вчера', 'Оплаты сегодня'].map(H));
  names.forEach(n => { const a = agents[n]; sv.push([n, a.debtors, M(a.debt), MR(a.long), a.longN, MR(a.o), M(a.g), M(a.today), M(a.sold), a.ords, M(a.ydSold), M(a.paid), M(a.ydPaid), M(a.tdPaid)]); });
  sv.push([{ v: 'Итого', s: 7 }, sum(all, 'debtors'), MB(sum(all, 'debt')), MB(sum(all, 'long')), sum(all, 'longN'), MB(sum(all, 'o')), MB(sum(all, 'g')), MB(sum(all, 'today')), MB(sum(all, 'sold')), sum(all, 'ords'), MB(sum(all, 'ydSold')), MB(sum(all, 'paid')), MB(sum(all, 'ydPaid')), MB(sum(all, 'tdPaid'))]);
  sheets.push({ name: 'Сводка', cols: [34, 14, 13, 13, 11, 13, 13, 13, 15, 10, 13, 15, 13, 13], rows: sv, filter: [hRow, 14, hRow + names.length] });

  // 2) Оплатить сегодня (просрочка и срок сегодня), по агентам
  const r2 = [['Агент', 'Клиент', 'Тип', 'Телефон', 'Долг', 'Просрочено', 'Срок сегодня', 'Дней просрочки', 'Следующая часть', 'Сумма', 'Заказов в долг'].map(H)];
  due.forEach(c => { const red = c.lateDays >= 30; r2.push([c.agent, red ? { v: c.name, s: 4 } : c.name, c.type === 'contract' ? 'договор' : c.type === 'spec' ? 'спец' : '', c.phone || '', M(c.debt), MR(c.late), c.today > 0.5 ? { v: Math.round(c.today), s: 12 } : M(0), c.lateDays ? { v: c.lateDays, s: red ? 4 : 0 } : '', c.next ? dRu(c.next.d) : '', c.next ? M(c.next.s) : '', c.orders.length]); });
  if (r2.length === 1) r2.push([{ v: 'Сегодня никто не должен платить, просрочек нет', s: 14 }]);
  sheets.push({ name: 'Оплатить сегодня', cols: [24, 34, 9, 16, 12, 12, 12, 10, 14, 10, 10], rows: r2, freeze: 1, filter: [1, 11, r2.length] });

  // 3) Должники по срокам: every debtor by agent, 🔴 first — when the goods were taken, the baskets, the last payment, what to do
  const r3 = [['Агент', 'Клиент', 'Телефон', 'Долг', '🔴 61+ дн.', '🟠 31–60 дн.', '🟢 до 30 дн.', 'Товар брал', 'Дней', 'Срок', 'Последняя оплата', 'Что делать'].map(H)];
  cl.slice().sort((a, b) => a.agent.localeCompare(b.agent) || b.r - a.r || b.o - a.o || b.debt - a.debt).forEach(c => {
    const hot = c.r > 0.5, warm = !hot && c.o > 0.5;
    r3.push([hot ? { v: c.agent, s: 9 } : c.agent, hot ? { v: c.name, s: 9 } : warm ? { v: c.name, s: 11 } : c.name, c.phone || '', hot ? { v: Math.round(c.debt), s: 10 } : M(c.debt), MR(c.r), c.o > 0.5 ? { v: Math.round(c.o), s: 12 } : M(0), M(c.g),
      c.since ? dRu(c.since) : 'больше ' + INST_KEEP + ' дн. назад', { v: c.age, s: hot ? 4 : 0 }, (c.days || 30) + ' дн.' + (c.type === 'contract' ? ' · договор' : ''), c.lastPay ? dRu(c.lastPay) : 'не платил в периоде', { v: todo(c), s: hot ? 4 : 13 }]);
  });
  if (r3.length === 1) r3.push([{ v: 'Должников нет', s: 14 }]);
  sheets.push({ name: 'Должники по срокам', cols: [24, 34, 16, 12, 12, 12, 12, 14, 7, 14, 16, 56], rows: r3, freeze: 1, filter: [1, 12, r3.length] });

  // 4) Заказы в долг: каждый заказ с остатком и его части
  const r4 = [['Агент', 'Клиент', '№ заказа', 'Дата', 'Сумма', 'Оплачено', 'Осталось', 'Частей оплачено', 'Просрочено частей', 'Сегодня', 'Ближайший срок', 'Части (дата · сумма · статус)'].map(H)];
  cl.forEach(c => c.orders.forEach(o => {
    const paidN = o.parts.filter(p => p.st === 'paid').length, lateN = o.parts.filter(p => p.st === 'late').length, nx = o.parts.filter(p => p.st !== 'paid' && p.d >= today)[0];
    r4.push([c.agent, c.name, String(o.id), dRu(o.d), M(o.s), M(o.paid), lateN ? { v: Math.round(o.left), s: 3 } : M(o.left), paidN + ' из ' + o.parts.length, lateN ? { v: lateN, s: 4 } : 0, o.today > 0.5 ? { v: Math.round(o.today), s: 12 } : '', nx ? dRu(nx.d) : '',
      o.parts.map(p => dm(p.d) + ' · ' + Math.round(p.s) + ' · ' + ({ paid: 'оплачено', late: 'ПРОСРОЧЕНО', today: 'сегодня', wait: 'ждём' }[p.st] || p.st)).join('   ')]);
  }));
  sheets.push({ name: 'Заказы в долг', cols: [22, 30, 10, 11, 10, 10, 10, 10, 10, 9, 12, 90], rows: r4, freeze: 1, filter: [1, 12, r4.length] });

  // 5) Продажи: по агентам и товары-лидеры периода
  const r5 = [[{ v: 'Продажи с ' + dRu(from) + ' по ' + dRu(today) + ' (без возвратов)', s: 5 }], [], ['Агент', 'Заказов', 'Продажи', 'Вчера', 'Сегодня', 'Средний заказ'].map(H)];
  names.forEach(n => { const l = ords.filter(o => o.agent === n); if (l.length) r5.push([n, l.length, M(sum(l, 's')), M(sum(l.filter(o => o.d === yday), 's')), M(sum(l.filter(o => o.d === today), 's')), M(sum(l, 's') / l.length)]); });
  r5.push([{ v: 'Итого', s: 7 }, ords.length, MB(sum(ords, 's')), MB(sum(ords.filter(o => o.d === yday), 's')), MB(sum(ords.filter(o => o.d === today), 's')), '']);
  const prod = {}; (F.items || []).forEach(i => { if (i.is_bonus || !instUsd_(get2_(i, 'currency.name'))) return; const k = String(i.product_name || '—'), q = n_(i.amount) - n_(i.return_amount); const p = (prod[k] = prod[k] || { q: 0, s: 0 }); p.q += q; p.s += q * n_(i.price); });
  const top = Object.keys(prod).map(k => ({ k: k, q: prod[k].q, s: prod[k].s })).sort((a, b) => b.s - a.s).slice(0, 40);
  if (top.length) { r5.push([], [{ v: 'Товары-лидеры периода', s: 5 }], ['Товар', 'Штук', 'Сумма'].map(H)); top.forEach(p => r5.push([p.k, Math.round(p.q), M(p.s)])); }
  sheets.push({ name: 'Продажи', cols: [44, 10, 14, 12, 12, 13], rows: r5 });

  // 6) Оплаты: вчера и сегодня по одной, затем по агентам за период
  const r6 = [['Дата', 'Время', 'Агент', 'Клиент', 'Сумма', 'Тип'].map(H)];
  pays.filter(p => p.d >= yday).sort((a, b) => (b.d + b.t).localeCompare(a.d + a.t)).forEach(p => r6.push([dRu(p.d), p.t, p.agent, p.c, M(p.s), p.type]));
  if (r6.length === 1) r6.push([{ v: 'Вчера и сегодня оплат нет', s: 14 }]);
  r6.push([], [{ v: 'Оплаты по агентам с ' + dRu(from), s: 5 }], ['Агент', 'Оплат', 'Сумма', 'Вчера', 'Сегодня'].map(H));
  names.forEach(n => { const l = pays.filter(p => p.agent === n); if (l.length) r6.push([n, l.length, M(sum(l, 's')), M(sum(l.filter(p => p.d === yday), 's')), M(sum(l.filter(p => p.d === today), 's'))]); });
  sheets.push({ name: 'Оплаты', cols: [12, 8, 26, 34, 12, 16], rows: r6, freeze: 1 });

  // 7) Склад: что заканчивается (рекомендация LINKO)
  const rec = ((X && X.recom) || []).map(r => ({ name: r.full_name || r.name || '—', brand: get2_(r, 'brand.name') || '', bal: n_(r.total_balance), day: n_(r.by_day), left: r.remain_days == null || r.remain_days === '' ? null : n_(r.remain_days), week: n_(r.week_recommendations), month: n_(r.month_recommendations) }))
    .filter(r => r.day > 0 && r.left !== null && r.left <= 14).sort((a, b) => a.left - b.left);
  const r7 = [['Товар', 'Бренд', 'Остаток, шт', 'Продаётся в день', 'Хватит на дней', 'Заказать на неделю', 'Заказать на месяц'].map(H)];
  rec.forEach(r => r7.push([r.left <= 3 ? { v: r.name, s: 9 } : r.name, r.brand, Math.round(r.bal), Math.round(r.day * 10) / 10, { v: Math.round(r.left), s: r.left <= 3 ? 4 : 0 }, Math.round(r.week), Math.round(r.month)]));
  if (r7.length === 1) r7.push([{ v: X && X.recom ? 'Товаров, которых хватит меньше чем на 2 недели, нет' : 'Нет рекомендации склада из LINKO', s: 14 }]);
  sheets.push({ name: 'Склад — заканчивается', cols: [50, 16, 12, 12, 12, 14, 14], rows: r7, freeze: 1, filter: [1, 7, r7.length] });

  // 8) Договоры
  const r8 = [['Договор', 'Агент', 'Месяц договора', 'План месяца', 'Взял', 'Оплатил', 'Осталось оплатить', 'Дней до конца месяца', 'С начала: взял', 'С начала: оплатил', 'Конец договора'].map(H)];
  (S.contracts || []).forEach(k => { const c = k.cur || {}; r8.push([k.title, k.agent || '', c.from ? dm(c.from) + '–' + dm(c.to) : '', M(c.plan), c.fact == null ? '' : MR0(c.fact, c.plan), c.paid == null ? '' : MR0(c.paid || 0, c.plan), c.plan ? MR(Math.max(0, c.plan - (c.paid || 0))) : '', k.curLeft == null ? '' : k.curLeft, M(k.bought), M(k.paid), { v: dRu(k.end) + (k.daysLeft <= 30 && k.daysLeft >= 0 ? ' (через ' + k.daysLeft + ' дн.)' : ''), s: k.daysLeft <= 30 ? 4 : 0 }]); });
  if (r8.length === 1) r8.push([{ v: 'Договоров нет (их вносят в CRM: Деньги → Рассрочка и договоры → Договоры)', s: 14 }]);
  sheets.push({ name: 'Договоры', cols: [32, 22, 14, 12, 12, 12, 14, 12, 14, 14, 22], rows: r8, freeze: 1 });

  const f = v => '$' + Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const caption = '📊 Отчёт на ' + dRu(today) + '\nДолг клиентов ' + f(net) + ' · просрочено ' + f(sum(cl, 'late')) + ' (' + cl.filter(c => c.late > 0.5).length + ' кл.)\nСрок сегодня ' + f(sum(cl, 'today')) + ' · 🔴 61+ дн.: ' + long.length + ' кл. — ' + f(sum(cl, 'r')) + ' · 🟠 31–60: ' + f(sum(cl, 'o')) +
    '\nВчера: продажи ' + f(sum(ords.filter(o => o.d === yday), 's')) + ', оплаты ' + f(sum(pays.filter(p => p.d === yday), 's')) + '\nПодробно — в файле' + (R.crm ? ' и в CRM: ' + R.crm + '#/debt' : '');
  return { blob: xlsx_(sheets, 'MITAL_отчёт_' + dm(today).replace('.', '-') + '.xlsx'), caption: caption };
}
function instSendFile_(chat, blob, caption) {
  const r = UrlFetchApp.fetch('https://api.telegram.org/bot' + CFG.TG_BOT + '/sendDocument', { method: 'post', payload: { chat_id: String(chat), caption: caption.slice(0, 1000), document: blob }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Telegram не принял файл: ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 150));
}
// «📊 Прислать отчёт сейчас» из CRM: те же данные из файлов репозитория
function instReportNow_() {
  const read = p => { const r = ghRaw_(p); return r.code === 200 ? JSON.parse(r.text) : null; };
  const R = read('inst-rules.json'); if (!R || !R.on) return { error: 'Рассрочка выключена в CRM' };
  const S = read('inst-state.json'); if (!S) return { error: 'Расчёт ещё не готов — подождите 5 минут после включения' };
  const chat = R.me || CFG.TG_CHAT; if (!chat || !CFG.TG_BOT) return { error: 'Не выбран ваш чат в «Telegram агентам»' };
  const F = (read('linko-fast.json') || {}).data || {}, X = (read('linko-extra.json') || {}).data || {};
  const rep = instReport_(R, S, F, X, Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd'));
  instSendFile_(chat, rep.blob, rep.caption);
  return { ok: true };
}

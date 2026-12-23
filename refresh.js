// «🔄 Обновить» in the top bar: the platform refreshes itself every 30 seconds (live.js) and the button shows how fresh
// the LINKO data is; one press does it all right now — sends unsaved changes, pulls the newest cloud data and the newest LINKO data, and redraws the page.
(() => {
  let running = false;
  const btn = () => document.getElementById('refreshBtn');
  const label = (state, text) => {
    const b = btn(); if (!b) return;
    b.classList.toggle('spin', state === 'busy'); b.disabled = state === 'busy';
    b.querySelector('.rt').textContent = text;
  };
  const clock = () => new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  let lastAt = '';

  async function run() {
    if (running) return; running = true;
    label('busy', 'Обновляю…');
    try {
      if (window.CLOUD?.on()) {
        const wasDirty = CLOUD.status().dirty;
        await CLOUD.sync();                       // sends local changes, or pulls a newer cloud version
        if (wasDirty) await CLOUD.sync();         // after sending, check once more for a newer version
        const st = CLOUD.status();
        if (st.status === 'error') throw new Error(st.message || 'ошибка синхронизации');
        if (st.status === 'conflict') { label('idle', 'Выберите версию'); return; }
      }
      let live = null, liveErr = '';
      if (window.LINKO_AUTO?.web()) {
        label('busy', 'Беру из LINKO…');
        try { live = await LINKO_AUTO.now(); } catch (e) { liveErr = String(e.message || e); }
      }
      if (!live && window.LINKO_AUTO) { LINKO_AUTO.lastTry = 0; for (let i = 0; i < 20 && LINKO_AUTO.busy; i++) await new Promise(r => setTimeout(r, 300)); await LINKO_AUTO.check(); }
      if (window.LIVE?.key()) { try { await LIVE.pull(); } catch { /* the files above are shown */ } } // today's sections straight from LINKO
      const ae = document.activeElement, typing = ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable) || document.querySelector('.modal-bg, dialog[open]');
      if (window.LIVE?.listening()) dispatchEvent(new Event('crm:adopted')); // a voice is playing: live.js redraws the page after it
      else if (!typing && typeof route === 'function') route();
      dispatchEvent(new Event('crm:refresh')); // ИИ-помощник пересчитывает подсказки
      lastAt = clock();
      // the clock above is when the button was pressed; what matters is when LINKO last gave the data
      const la = CRMLocal.ext().linkoAuto || {}, lx = CRMLocal.ext().lx || {}, hm = v => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : ''; };
      const stockAt = hm(la.importedAt), liveAt = hm(lx.fastAt || lx.at);
      label('idle', 'Обновлено ' + lastAt + (stockAt ? ' · LINKO ' + stockAt : ''));
      const b = btn(); if (b) b.title = `Остатки и баланс клиентов из LINKO: ${stockAt || 'нет данных'}\nЗаказы, оплаты, долги: ${liveAt || 'нет данных'}\nНажато: ${lastAt}`;
      if (live) { if (typeof toast === 'function') toast(`✓ Всё взято из LINKO прямо сейчас (${lastAt}) за ${Math.max(1, Math.round((live.ms || 0) / 1000))} с: баланс, остатки, заказы, оплаты, долги`); return; }
      if (liveErr && typeof toast === 'function') { toast('⚠ Мгновенное обновление из LINKO не сработало: ' + liveErr.slice(0, 120) + '. Показаны последние данные автозагрузки.'); return; }
      if (typeof toast === 'function') toast(la.error ? '⚠ Автозагрузка из LINKO не сработала: ' + String(la.error).slice(0, 80) + '. Остатки и баланс могут быть устаревшими.' : `Данные обновлены · ${lastAt} · остатки LINKO от ${stockAt || '—'}, оплаты и долги от ${liveAt || '—'}`);
    } catch (e) {
      label('idle', 'Обновить');
      if (typeof toast === 'function') toast('Не удалось обновить: ' + (e && e.message || e));
    } finally { running = false; const b = btn(); if (b) b.disabled = false; window.LIVE?.paint(); }
  }
  window.REFRESH = { run };

  const place = () => {
    const nav = document.querySelector('nav.top'); if (!nav || nav.querySelector('#refreshBtn')) return;
    const b = document.createElement('button'); b.id = 'refreshBtn'; b.type = 'button'; b.title = 'Обновить все данные платформы'; b.setAttribute('aria-label', 'Обновить');
    b.innerHTML = '<span class="ri" aria-hidden="true">🔄</span><span class="rt">' + (lastAt ? 'Обновлено ' + lastAt : 'Обновить') + '</span>';
    b.onclick = run;
    nav.insertBefore(b, nav.querySelector('#cloudBadge') || nav.querySelector('#themeBtn') || nav.querySelector('#me'));
    // Telegram chats: an icon in the top bar instead of a menu item one has to look for
    if (!nav.querySelector('#chatBtn')) { const c = document.createElement('a'); c.id = 'chatBtn'; c.href = '#/chat'; c.title = 'Чаты Telegram'; c.setAttribute('aria-label', 'Чаты Telegram'); c.innerHTML = '<span aria-hidden="true">💬</span>'; nav.insertBefore(c, b); }
  };
  addEventListener('DOMContentLoaded', () => { place(); new MutationObserver(place).observe(document.getElementById('app'), { childList: true }); });
})();

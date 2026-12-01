/*
 * Запуск приложения: вкладки, шапка, баннеры (копия, установка, обновление),
 * Service Worker, обработка ошибок.
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const { esc } = U;

  const TABS = [
    { id: 'appointments', title: 'Записи', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' },
    { id: 'clients', title: 'Клиенты', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8.5" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M2.5 20c.6-3.6 3.3-5.5 6.5-5.5s5.9 1.9 6.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M15.5 5.2a3.4 3.4 0 010 6.6M18 14.8c2 .7 3.2 2.4 3.5 5.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' },
    { id: 'analytics', title: 'Аналитика', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V11M10 20V5M16 20v-6M21 20H3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' },
    { id: 'settings', title: 'Настройки', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' },
  ];

  let current = 'appointments';
  let swReg = null;
  let waitingWorker = null;
  let updateRequested = false;
  let renderedDay = U.todayYMD();
  let installDismissed = false;
  try { installDismissed = sessionStorage.getItem('mk.installDismissed') === '1'; } catch (e) { /* не важно */ }

  const $ = (sel) => document.querySelector(sel);

  function tabFromHash() {
    const h = (location.hash || '').replace('#', '');
    return TABS.some((t) => t.id === h) ? h : 'appointments';
  }

  // ---------- Шапка, вкладки, баннеры ----------
  function renderTabbar() {
    // Бейдж на «Записях»: сколько клиентов ещё не уведомлены (задачи «уведомить клиентов»)
    const tasks = S.settings ? S.notifyTasks().tasks.length : 0;
    $('#tabbar').innerHTML = TABS.map((t) => {
      const badge = t.id === 'appointments' && tasks
        ? `<span class="tab-badge" aria-label="Не уведомлено клиентов: ${tasks}">${tasks > 99 ? '99+' : tasks}</span>`
        : '';
      return `
      <button type="button" class="tab${t.id === current ? ' active' : ''}" data-tab="${t.id}" ${t.id === current ? 'aria-current="page"' : ''}>
        <span class="tab-icon">${t.icon}${badge}</span><span>${t.title}</span>
      </button>`;
    }).join('');
  }

  function daysSinceBackup() {
    const last = S.settings.lastBackupAt;
    if (!last) return null;
    return U.daysBetween(U.toYMD(new Date(last)), U.todayYMD());
  }

  function renderBanners() {
    const box = $('#banners');
    const parts = [];
    if (waitingWorker) {
      parts.push(`<div class="banner banner-update">
        <span class="grow">Доступно обновление</span>
        <button type="button" class="btn btn-sm btn-primary" data-banner="update">Обновить</button>
      </div>`);
    }
    if (current === 'appointments') {
      if (!U.isStandalone() && U.isMobileDevice() && !installDismissed) {
        parts.push(`<div class="banner banner-install">
          <div class="grow">
            <b>Добавьте приложение на экран «Домой»:</b> ${U.isIOS() ? 'Поделиться <span class="share-ico" aria-hidden="true">⬆︎</span> → «На экран „Домой“»' : 'меню браузера → «Добавить на главный экран»'}.
            <div class="small">Данные во вкладке Safari и в приложении на экране «Домой» хранятся раздельно.</div>
          </div>
          <button type="button" class="icon-btn" data-banner="dismiss-install" aria-label="Скрыть">✕</button>
        </div>`);
      }
      const days = daysSinceBackup();
      const limit = Number(S.settings.backupReminderDays) || MK.DEFAULTS.backupReminderDays;
      if (!S.isEmpty() && (days === null || days > limit)) {
        const text = days === null
          ? 'Резервной копии ещё не было.'
          : `Последняя копия была ${days} ${U.plural(days, ['день', 'дня', 'дней'])} назад.`;
        parts.push(`<div class="banner banner-backup">
          <span class="grow">${esc(text)}</span>
          <button type="button" class="btn btn-sm btn-primary" data-banner="backup">Сохранить сейчас</button>
        </div>`);
      }
    }
    box.innerHTML = parts.join('');
    box.hidden = !parts.length;
  }

  function refreshChrome() {
    const tab = TABS.find((t) => t.id === current);
    $('#biz-name').textContent = S.settings.businessName || MK.DEFAULTS.businessName;
    $('#page-title').textContent = tab.title;
    document.title = `${tab.title} — ${S.settings.businessName || MK.DEFAULTS.businessName}`;
    renderTabbar();
    renderBanners();
  }

  function rerender({ resetScroll = false } = {}) {
    const holder = $('#view');
    const y = window.scrollY;
    const fresh = document.createElement('div');
    fresh.className = `view view-${current}`;
    try {
      MK.views[current].render(fresh);
    } catch (e) {
      MK.reportError(e);
      fresh.innerHTML = '<div class="empty"><p>Не удалось показать этот экран. Попробуйте перезапустить приложение.</p></div>';
    }
    holder.replaceChildren(fresh);
    renderedDay = U.todayYMD();
    refreshChrome();
    window.scrollTo(0, resetScroll ? 0 : y);
  }

  function go(tab) {
    if (tab === current) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    location.hash = tab; // дальше сработает hashchange
  }

  // ---------- Service Worker и обновления ----------
  function showUpdate(worker) {
    if (!worker) return;
    waitingWorker = worker;
    renderBanners();
  }

  function applyUpdate() {
    if (!waitingWorker) { location.reload(); return; }
    updateRequested = true;
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    // Запасной вариант, если событие смены версии не придёт
    setTimeout(() => location.reload(), 4000);
  }

  function registerSW() {
    // По file:// (файл открыт с диска) Service Worker недоступен — просто пропускаем
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      swReg = reg;
      if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', () => {
          // Новая версия скачана, а старая ещё работает — предлагаем обновиться
          if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate(w);
        });
      });
    }).catch((e) => console.warn('Service Worker не зарегистрирован:', e));

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!updateRequested) return; // первая установка — перезагрузка не нужна
      updateRequested = false;
      location.reload();
    });
  }

  function checkForUpdate(manual) {
    if (!swReg) {
      if (manual) MK.ui.toast('Проверка обновлений работает, когда приложение открыто с сайта.', 'info');
      return;
    }
    swReg.update().then(() => {
      if (swReg.waiting) {
        showUpdate(swReg.waiting);
        if (manual) MK.ui.toast('Доступно обновление — нажмите «Обновить» вверху.', 'success');
      } else if (swReg.installing) {
        if (manual) MK.ui.toast('Загружается новая версия… Через минуту появится кнопка «Обновить».', 'info');
      } else if (manual) {
        MK.ui.toast('У вас последняя версия.', 'success');
      }
    }).catch(() => {
      if (manual) MK.ui.toast('Не удалось проверить обновления — нет интернета?', 'info');
    });
  }

  // ---------- Защита данных от автоочистки ----------
  async function requestPersist() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
        if (!already) await navigator.storage.persist();
      }
    } catch (e) { /* браузер не поддерживает — не страшно */ }
    if (!S.settings.persistRequested) await S.saveSettings({ persistRequested: true }, { silent: true });
  }

  // ---------- Ошибки ----------
  window.addEventListener('error', (e) => {
    const msg = String(e.message || '');
    if (/ResizeObserver/.test(msg)) return;
    if (e.error || msg) MK.reportError(e.error || msg);
  });
  window.addEventListener('unhandledrejection', (e) => {
    MK.reportError(e.reason);
  });

  function fatal(text) {
    $('#view').innerHTML = `<div class="empty fatal"><p><b>Не удалось открыть данные.</b></p><p>${esc(text)}</p></div>`;
  }

  // ---------- Старт ----------
  async function init() {
    renderTabbar();
    try {
      await MK.db.open();
      await S.load();
      await S.ensureDefaults();
    } catch (e) {
      console.error(e);
      fatal('Возможно, в Safari включён режим «Частный доступ» или на телефоне закончилась память. Выключите частный режим и откройте приложение снова.');
      return;
    }

    current = tabFromHash();
    rerender({ resetScroll: true });

    S.onChange(() => rerender());

    window.addEventListener('hashchange', () => {
      current = tabFromHash();
      // Открытые окна при переходе между вкладками закрываем
      while (MK.ui.topModal()) MK.ui.topModal().close();
      rerender({ resetScroll: true });
    });

    $('#tabbar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tab]');
      if (b) go(b.dataset.tab);
    });

    $('#banners').addEventListener('click', (e) => {
      const b = e.target.closest('[data-banner]');
      if (!b) return;
      const act = b.dataset.banner;
      if (act === 'backup') {
        // Сразу запускаем сохранение копии — прямо в нажатии
        MK.backup.saveBackup().catch(MK.reportError);
      } else if (act === 'dismiss-install') {
        installDismissed = true;
        try { sessionStorage.setItem('mk.installDismissed', '1'); } catch (err) { /* не важно */ }
        renderBanners();
      } else if (act === 'update') {
        applyUpdate();
      }
    });

    // Вернулись в приложение: если наступил новый день — перерисовать; проверить обновления
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (renderedDay !== U.todayYMD()) {
        if (MK.views.appointments.state.date === renderedDay) MK.views.appointments.state.date = U.todayYMD();
        rerender();
      } else if (current === 'appointments' && !MK.ui.topModal()) {
        // Время идёт: прошедшие сегодняшние записи уходят из задач «уведомить»
        rerender();
      } else {
        renderTabbar();
      }
      checkForUpdate(false);
    });

    // Раз в 5 минут: записи, время которых прошло, уходят из задач. На экране «Записи» без открытых окон
    // перерисовываем экран целиком (блок задач и бейдж совпадают), иначе обновляем только бейдж
    setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (current === 'appointments' && !MK.ui.topModal()) rerender();
      else renderTabbar();
    }, 5 * 60 * 1000);

    // Остатки демо-данных из версии 1.0.0 — предлагаем удалить (один раз за сеанс)
    if (MK.demo) MK.demo.promptOnce();

    requestPersist().catch(() => {});
    registerSW();
  }

  MK.app = { rerender, refreshChrome, checkForUpdate, go };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window.MK = window.MK || {});

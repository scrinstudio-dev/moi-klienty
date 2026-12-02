/*
 * Экран «Настройки»: бизнес и рабочее время, услуги, мастера, шаблоны сообщений, напоминания,
 * резервная копия, удаление данных, «О приложении».
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const { esc } = U;

  const sv = { showArchivedServices: false, showArchivedMasters: false };

  function backupStatusText() {
    const last = S.settings.lastBackupAt;
    if (!last) return 'Резервной копии ещё не было.';
    const days = U.daysBetween(U.toYMD(new Date(last)), U.todayYMD());
    const ago = days === 0 ? 'сегодня' : days === 1 ? 'вчера' : `${days} ${U.plural(days, ['день', 'дня', 'дней'])} назад`;
    return `Последняя копия: ${U.fmtDateTime(last)} (${ago}).`;
  }

  // ---------- Услуги ----------
  function serviceRow(s) {
    return `
      <button type="button" class="item-row${s.active === false ? ' is-archived' : ''}" data-act="edit-service" data-id="${esc(s.id)}">
        <span class="grow">${esc(s.name)}${s.active === false ? ' <span class="tag">архив</span>' : ''}</span>
        <span class="muted small">${esc(s.durationMin)} мин</span>
        <b>${esc(U.money(s.price))}</b>
      </button>`;
  }

  function openServiceForm(service) {
    const editing = !!service;
    const s = service || { name: '', price: '', durationMin: 60 };
    const wrap = document.createElement('div');
    wrap.className = 'form';
    wrap.innerHTML = `
      <label class="field"><span class="field-label">Название *</span><input class="input" name="name" autocomplete="off"></label>
      <div class="row-2">
        <label class="field"><span class="field-label">Цена, ${esc(MK.DEFAULTS.currency)}</span><input class="input" type="number" name="price" inputmode="numeric" min="0" step="50"></label>
        <label class="field"><span class="field-label">Длительность, мин</span><input class="input" type="number" name="duration" inputmode="numeric" min="5" step="5"></label>
      </div>
      <p class="hint">Цена подставляется в новую запись, но в каждой записи её можно поправить. Старые записи не меняются.</p>`;
    const inp = (n) => wrap.querySelector(`[name="${n}"]`);
    inp('name').value = s.name;
    inp('price').value = s.price;
    inp('duration').value = s.durationMin;

    const actions = [];
    if (editing) {
      const archived = s.active === false;
      actions.push({
        label: archived ? 'Вернуть из архива' : 'В архив',
        cls: 'secondary',
        onClick: async () => {
          if (!archived && S.activeServices().length <= 1) {
            MK.ui.toast('Должна остаться хотя бы одна активная услуга.', 'error');
            return false;
          }
          await S.saveService({ ...s, active: archived });
          MK.ui.toast(archived ? 'Услуга снова доступна' : 'Услуга в архиве — в старых записях она сохранится', 'success');
          return true;
        },
      });
    }
    actions.push({
      label: 'Сохранить', cls: 'primary',
      onClick: async () => {
        const name = inp('name').value.trim();
        if (!name) { MK.ui.toast('Введите название услуги.', 'error'); return false; }
        const price = Math.max(0, U.toInt(inp('price').value, 0));
        const durationMin = U.toInt(inp('duration').value, 0);
        if (durationMin <= 0) { MK.ui.toast('Укажите длительность в минутах.', 'error'); return false; }
        await S.saveService({ ...(editing ? s : {}), name, price, durationMin });
        MK.ui.toast('Услуга сохранена', 'success', 2000);
        return true;
      },
    });
    MK.ui.openModal({ title: editing ? 'Услуга' : 'Новая услуга', content: wrap, actions, className: 'modal-small' });
  }

  // ---------- Мастера ----------
  function masterRow(m) {
    return `
      <button type="button" class="item-row${m.active === false ? ' is-archived' : ''}" data-act="edit-master" data-id="${esc(m.id)}">
        <span class="grow">${esc(m.name)}${m.active === false ? ' <span class="tag">архив</span>' : ''}</span>
        <span class="chev" aria-hidden="true">›</span>
      </button>`;
  }

  function openMasterForm(master) {
    const editing = !!master;
    const m = master || { name: '' };
    const wrap = document.createElement('div');
    wrap.className = 'form';
    wrap.innerHTML = `<label class="field"><span class="field-label">Имя мастера *</span><input class="input" name="name" autocomplete="off"></label>`;
    const inp = wrap.querySelector('[name="name"]');
    inp.value = m.name;
    const actions = [];
    if (editing) {
      const archived = m.active === false;
      actions.push({
        label: archived ? 'Вернуть из архива' : 'В архив',
        cls: 'secondary',
        onClick: async () => {
          if (!archived && S.activeMasters().length <= 1) {
            MK.ui.toast('Должен остаться хотя бы один активный мастер.', 'error');
            return false;
          }
          await S.saveMaster({ ...m, active: archived });
          MK.ui.toast(archived ? 'Мастер снова доступен' : 'Мастер в архиве', 'success');
          return true;
        },
      });
    }
    actions.push({
      label: 'Сохранить', cls: 'primary',
      onClick: async () => {
        const name = inp.value.trim();
        if (!name) { MK.ui.toast('Введите имя мастера.', 'error'); return false; }
        await S.saveMaster({ ...(editing ? m : {}), name });
        MK.ui.toast('Сохранено', 'success', 2000);
        return true;
      },
    });
    MK.ui.openModal({ title: editing ? 'Мастер' : 'Новый мастер', content: wrap, actions, className: 'modal-small' });
  }

  // ---------- Удаление всех данных (двойное подтверждение) ----------
  function askDeleteAll() {
    MK.ui.openModal({
      title: 'Удалить все данные?',
      className: 'modal-small modal-choice',
      dismissible: true,
      content: '<p class="dialog-text">С этого устройства будут удалены все клиенты, записи, услуги, мастера и настройки. Советуем сначала сохранить резервную копию.</p>',
      actions: [
        // Копия сохраняется прямо в нажатии — меню «Поделиться» на iPhone откроется
        { label: 'Сначала сохранить копию', cls: 'primary', onClick: () => { MK.backup.saveBackup().catch(MK.reportError); } },
        {
          label: 'Удалить', cls: 'danger',
          onClick: async () => {
            const ok = await MK.ui.confirmDialog({
              title: 'Точно удалить всё?',
              message: 'Это последнее предупреждение. Вернуть данные можно будет только из резервной копии.',
              ok: 'Да, удалить всё',
              danger: true,
            });
            if (!ok) return true;
            await S.clearAll();
            MK.ui.toast('Все данные удалены', 'success');
            return true;
          },
        },
        { label: 'Отмена', cls: 'ghost' },
      ],
    });
  }

  // ---------- «О приложении» ----------
  async function fillAbout(root) {
    const box = root.querySelector('[data-part="about"]');
    if (!box) return;
    const rows = [];
    rows.push(['Версия', MK.APP.version]);
    const standalone = U.isStandalone();
    rows.push(['Режим', standalone ? 'Приложение с экрана «Домой» ✓' : 'Вкладка браузера']);
    let persist = 'Неизвестно';
    try {
      if (navigator.storage && navigator.storage.persisted) {
        persist = (await navigator.storage.persisted())
          ? 'Защищены от автоматической очистки ✓'
          : 'Браузер может очистить их при нехватке места — регулярно сохраняйте копию';
      }
    } catch (e) { /* не поддерживается */ }
    rows.push(['Данные', persist]);
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est && est.usage != null) rows.push(['Занято места', `${(est.usage / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`]);
      }
    } catch (e) { /* не поддерживается */ }
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        const k = keys.find((x) => x.startsWith('moi-klienty-'));
        rows.push(['Офлайн-версия', k ? k.replace('moi-klienty-', '') : 'ещё не сохранена']);
      }
    } catch (e) { /* не поддерживается */ }
    rows.push(['Клиентов / записей', `${S.state.clients.length} / ${S.state.appointments.length}`]);
    box.innerHTML = rows.map(([k, v]) => `<div class="about-row"><span class="muted">${esc(k)}</span><span>${esc(v)}</span></div>`).join('');
  }

  // ---------- Отрисовка ----------
  function render(root) {
    const st = S.settings;
    const services = S.allServices();
    const masters = S.allMasters();
    const archivedS = services.filter((s) => s.active === false);
    const archivedM = masters.filter((m) => m.active === false);
    const wh = S.workHours();
    const remind = S.remindDays();
    const ph = MK.messaging.PLACEHOLDERS;

    root.innerHTML = `
      <section class="card">
        <h3 class="card-title">Бизнес</h3>
        <label class="field"><span class="field-label">Название</span>
          <input class="input" name="businessName" autocomplete="off" maxlength="60"></label>
        <div class="row-2">
          <label class="field"><span class="field-label">Начало рабочего дня</span>
            <input class="input" type="time" name="workDayStart" step="1800"></label>
          <label class="field"><span class="field-label">Конец рабочего дня</span>
            <input class="input" type="time" name="workDayEnd" step="1800"></label>
        </div>
        <p class="hint">В этих часах предлагается свободное время в форме записи. Записать клиента вне рабочего времени тоже можно — вручную в поле «Время».</p>
      </section>

      <section class="card">
        <h3 class="card-title">Услуги</h3>
        <div class="item-list">${services.filter((s) => s.active !== false).map(serviceRow).join('') || '<p class="muted small">Нет активных услуг.</p>'}</div>
        ${sv.showArchivedServices && archivedS.length ? `<div class="item-list archived">${archivedS.map(serviceRow).join('')}</div>` : ''}
        <div class="btn-row">
          <button type="button" class="btn btn-secondary" data-act="add-service">+ Услуга</button>
          ${archivedS.length ? `<button type="button" class="btn btn-ghost" data-act="toggle-archived-s">${sv.showArchivedServices ? 'Скрыть архив' : `Архив (${archivedS.length})`}</button>` : ''}
        </div>
      </section>

      <section class="card">
        <h3 class="card-title">Мастера</h3>
        <div class="item-list">${masters.filter((m) => m.active !== false).map(masterRow).join('')}</div>
        ${sv.showArchivedMasters && archivedM.length ? `<div class="item-list archived">${archivedM.map(masterRow).join('')}</div>` : ''}
        <p class="hint">Если активен один мастер, выбор мастера в записи не показывается.</p>
        <div class="btn-row">
          <button type="button" class="btn btn-secondary" data-act="add-master">+ Мастер</button>
          ${archivedM.length ? `<button type="button" class="btn btn-ghost" data-act="toggle-archived-m">${sv.showArchivedMasters ? 'Скрыть архив' : `Архив (${archivedM.length})`}</button>` : ''}
        </div>
      </section>

      <section class="card">
        <h3 class="card-title">Сообщения клиентам</h3>
        <label class="field"><span class="field-label">Напоминание о записи</span>
          <textarea class="input" name="messageTemplate" rows="3"></textarea></label>
        <label class="field"><span class="field-label">Если записи нет («давно не виделись»)</span>
          <textarea class="input" name="returnTemplate" rows="3"></textarea></label>
        <div class="field-label">Нажмите, чтобы вставить в текст:</div>
        <div class="chips chips-small">${ph.map((p) => `<button type="button" class="chip" data-act="placeholder" data-ph="{${p}}">{${p}}</button>`).join('')}</div>
        <p class="hint">{имя} — имя клиента, {дата} и {время} — дата и время записи, {услуга} (несколько — через запятую), {цена}, {мастер}, {салон} — название из поля «Бизнес».</p>
        <div class="preview-box" data-part="preview"></div>
        <button type="button" class="btn btn-ghost" data-act="reset-templates">Вернуть стандартные тексты</button>
      </section>

      <section class="card">
        <h3 class="card-title">Напоминания</h3>
        <div class="row-2">
          <label class="field"><span class="field-label">Напоминать о копии через, дней</span>
            <input class="input" type="number" name="backupReminderDays" inputmode="numeric" min="1" max="60"></label>
          <label class="field"><span class="field-label">«Давно не приходили» — больше, дней</span>
            <input class="input" type="number" name="lostClientDays" inputmode="numeric" min="7" max="730"></label>
        </div>
        <label class="field"><span class="field-label">Напоминать клиентам за … дней</span>
          <select class="input" name="remindDaysAhead">
            <option value="0">0 — только о сегодняшних записях</option>
            <option value="1">1 — сегодня и завтра</option>
            <option value="2">2 — сегодня и ещё 2 дня</option>
            <option value="3">3 — сегодня и ещё 3 дня</option>
          </select></label>
        <p class="hint">Записи этих дней, о которых клиенту ещё не сообщили, показываются вверху экрана «Записи» в блоке «Уведомить клиентов», а их число — на вкладке «Записи».</p>
      </section>

      <section class="card" id="backup">
        <h3 class="card-title">Резервная копия</h3>
        <p class="${st.lastBackupAt ? '' : 'text-warn'}">${esc(backupStatusText())}</p>
        <p class="hint">Все данные хранятся только на этом телефоне. Если телефон потеряется, сломается или вы удалите приложение — без копии данные не вернуть. Сохраняйте копию в «Файлы» (лучше в iCloud Drive) или отправляйте себе.</p>
        <div class="btn-col">
          <button type="button" class="btn btn-primary" data-act="backup">Сохранить копию</button>
          <button type="button" class="btn btn-secondary" data-act="restore">Загрузить из файла</button>
          <button type="button" class="btn btn-secondary" data-act="export-csv">Экспорт в CSV (Excel)</button>
          <button type="button" class="btn btn-secondary" data-act="import-csv">Импорт клиентов из CSV</button>
        </div>
        <p class="hint">Импорт CSV: колонки «имя; телефон; заметки; instagram; telegram» (последние необязательны). Разделитель «;» или «,». Дубликаты по телефону, Instagram и Telegram пропускаются.</p>
        <input type="file" name="restore-file" accept=".json,application/json" hidden>
        <input type="file" name="csv-file" accept=".csv,text/csv,text/plain" hidden>
      </section>

      <section class="card card-danger">
        <h3 class="card-title">Удаление</h3>
        ${S.demoCounts().clients + S.demoCounts().appointments > 0 ? `<button type="button" class="btn btn-danger-outline btn-block" data-act="delete-demo">Удалить демо-данные (${S.demoCounts().clients + S.demoCounts().appointments})</button>` : ''}
        <button type="button" class="btn btn-danger-outline btn-block" data-act="delete-all">Удалить все данные</button>
      </section>

      <section class="card">
        <h3 class="card-title">О приложении</h3>
        <div data-part="about"></div>
        <div class="btn-col mt-s">
          <button type="button" class="btn btn-ghost" data-act="check-update">Проверить обновления</button>
        </div>
        <p class="hint">«Мои клиенты» работает без интернета и никуда не отправляет ваши данные.</p>
      </section>`;

    const inp = (n) => root.querySelector(`[name="${n}"]`);
    inp('businessName').value = st.businessName || '';
    inp('messageTemplate').value = st.messageTemplate || '';
    inp('returnTemplate').value = st.returnTemplate || '';
    inp('backupReminderDays').value = st.backupReminderDays;
    inp('lostClientDays').value = st.lostClientDays;
    inp('workDayStart').value = wh.start;
    inp('workDayEnd').value = wh.end;
    inp('remindDaysAhead').value = String(remind);

    // Предпросмотр сообщения на примере
    const preview = () => {
      const ctx = {
        'имя': 'Анна', 'дата': U.fmtDate(U.addDays(U.todayYMD(), 1)), 'время': '14:00',
        'услуга': (S.activeServices()[0] || { name: 'Стрижка' }).name, 'цена': U.money((S.activeServices()[0] || { price: 1500 }).price),
        'мастер': (S.activeMasters()[0] || { name: 'Мастер' }).name, 'салон': inp('businessName').value || MK.DEFAULTS.businessName,
      };
      root.querySelector('[data-part="preview"]').innerHTML =
        `<div class="muted small">Пример:</div><div>${esc(MK.messaging.fillTemplate(inp('messageTemplate').value, ctx))}</div>`;
    };
    preview();

    // Сохраняем текстовые настройки «тихо» (без перерисовки экрана), чтобы не сбивать ввод
    const saveField = (name, value) => S.saveSettings({ [name]: value }, { silent: true })
      .then(() => MK.app.refreshChrome())
      .catch(MK.reportError);

    inp('businessName').addEventListener('change', () => {
      saveField('businessName', inp('businessName').value.trim() || MK.DEFAULTS.businessName);
    });
    let lastTextarea = inp('messageTemplate');
    ['messageTemplate', 'returnTemplate'].forEach((n) => {
      const el = inp(n);
      el.addEventListener('focus', () => { lastTextarea = el; });
      el.addEventListener('input', U.debounce(() => { saveField(n, el.value); preview(); }, 400));
    });
    inp('businessName').addEventListener('input', U.debounce(preview, 300));
    [['backupReminderDays', 1, 60], ['lostClientDays', 7, 730]].forEach(([n, min, max]) => {
      inp(n).addEventListener('change', () => {
        const v = Math.min(max, Math.max(min, U.toInt(inp(n).value, MK.DEFAULTS[n])));
        inp(n).value = v;
        saveField(n, v);
      });
    });

    // Рабочее время: сохраняем, только если начало раньше конца
    ['workDayStart', 'workDayEnd'].forEach((n) => {
      inp(n).addEventListener('change', () => {
        const start = (inp('workDayStart').value || '').slice(0, 5);
        const end = (inp('workDayEnd').value || '').slice(0, 5);
        const cur = S.workHours();
        if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) {
          MK.ui.toast('Укажите время начала и конца рабочего дня.', 'error');
          inp('workDayStart').value = cur.start;
          inp('workDayEnd').value = cur.end;
          return;
        }
        if (U.timeToMin(end) - U.timeToMin(start) < 60) {
          MK.ui.toast('Конец рабочего дня должен быть хотя бы на час позже начала.', 'error');
          inp('workDayStart').value = cur.start;
          inp('workDayEnd').value = cur.end;
          return;
        }
        S.saveSettings({ workDayStart: start, workDayEnd: end }, { silent: true })
          .then(() => MK.ui.toast(`Рабочее время: ${start}–${end}`, 'success', 2000))
          .catch(MK.reportError);
      });
    });
    inp('remindDaysAhead').addEventListener('change', () => {
      const v = Math.min(3, Math.max(0, U.toInt(inp('remindDaysAhead').value, MK.DEFAULTS.remindDaysAhead)));
      // Не «тихо»: бейдж на вкладке «Записи» должен сразу пересчитаться
      S.saveSettings({ remindDaysAhead: v }).catch(MK.reportError);
    });

    inp('restore-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) MK.backup.restoreFromFile(file).catch(MK.reportError);
    });
    inp('csv-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) MK.backup.importClientsCSV(file).catch(MK.reportError);
    });

    root.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      switch (b.dataset.act) {
        case 'delete-demo': MK.demo.askDelete(); break;
        case 'add-service': openServiceForm(null); break;
        case 'edit-service': openServiceForm(S.getService(b.dataset.id)); break;
        case 'toggle-archived-s': sv.showArchivedServices = !sv.showArchivedServices; MK.app.rerender(); break;
        case 'add-master': openMasterForm(null); break;
        case 'edit-master': openMasterForm(S.getMaster(b.dataset.id)); break;
        case 'toggle-archived-m': sv.showArchivedMasters = !sv.showArchivedMasters; MK.app.rerender(); break;
        case 'placeholder': {
          const ta = lastTextarea;
          const ins = b.dataset.ph;
          const start = ta.selectionStart ?? ta.value.length;
          const end = ta.selectionEnd ?? ta.value.length;
          ta.value = ta.value.slice(0, start) + ins + ta.value.slice(end);
          ta.focus();
          ta.setSelectionRange(start + ins.length, start + ins.length);
          ta.dispatchEvent(new Event('input'));
          break;
        }
        case 'reset-templates': {
          const ok = await MK.ui.confirmDialog({ title: 'Вернуть стандартные тексты?', message: 'Ваши изменения в шаблонах сообщений будут заменены стандартными.', ok: 'Вернуть' });
          if (!ok) return;
          await S.saveSettings({ messageTemplate: MK.DEFAULTS.messageTemplate, returnTemplate: MK.DEFAULTS.returnTemplate });
          MK.ui.toast('Стандартные тексты возвращены', 'success');
          break;
        }
        // ВАЖНО: без await перед saveBackup — иначе iPhone не откроет меню «Поделиться»
        case 'backup': MK.backup.saveBackup().catch(MK.reportError); break;
        case 'restore': inp('restore-file').click(); break;
        case 'export-csv': MK.backup.exportCSV().catch(MK.reportError); break;
        case 'import-csv': inp('csv-file').click(); break;
        case 'delete-all': askDeleteAll(); break;
        case 'check-update': MK.app.checkForUpdate(true); break;
        default: break;
      }
    });

    fillAbout(root).catch((e) => console.error(e));
  }

  MK.views = MK.views || {};
  MK.views.settings = { render };
})(window.MK = window.MK || {});

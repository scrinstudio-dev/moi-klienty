/*
 * Резервные копии (JSON), экспорт в CSV и импорт клиентов из CSV.
 *
 * Формат копии:
 * { app: "moi-klienty", version: 1, exportedAt, data: { clients, services, masters, appointments, settings } }
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const { esc } = U;
  const ui = () => MK.ui;

  // ---------- Создание копии ----------
  function buildBackup() {
    const st = S.state;
    return {
      app: MK.APP.id,
      version: MK.APP.backupVersion,
      exportedAt: U.nowISO(),
      data: {
        clients: st.clients,
        services: st.services,
        masters: st.masters,
        appointments: st.appointments,
        settings: st.settings,
      },
    };
  }

  /*
   * Сохранить копию. ВЫЗЫВАТЬ ПРЯМО ИЗ НАЖАТИЯ КНОПКИ: до navigator.share не должно быть await,
   * иначе iPhone не откроет меню «Поделиться».
   * Возвращает Promise<boolean> — сохранена ли копия.
   */
  function saveBackup() {
    const json = JSON.stringify(buildBackup());
    const name = `backup-${U.fileStamp()}.json`;
    const file = new File([json], name, { type: 'application/json' });
    return U.shareOrDownload([file], 'Резервная копия').then(async (res) => {
      if (res === 'cancelled') {
        ui().toast('Копия не сохранена — вы закрыли меню.', 'info');
        return false;
      }
      await S.saveSettings({ lastBackupAt: U.nowISO() });
      ui().toast(res === 'shared'
        ? 'Готово! Проверьте, что файл сохранился в «Файлы» или отправлен себе.'
        : `Копия сохранена: ${name}`, 'success', 5000);
      return true;
    });
  }

  // ---------- Миграции формата копии ----------
  /*
   * migrate(backup) — приводит копию старой версии к текущей.
   * Сейчас версия одна (1). Когда формат изменится, добавьте шаг в MIGRATIONS:
   *   1: (b) => { ...переделать b.data под версию 2...; return b; }
   */
  const MIGRATIONS = {
    // 1: (b) => b,  // пример: переход с версии 1 на версию 2
  };
  function migrate(backup) {
    let b = JSON.parse(JSON.stringify(backup));
    while (b.version < MK.APP.backupVersion) {
      const step = MIGRATIONS[b.version];
      if (!step) throw new MK.UserError('Не удалось прочитать копию старой версии.');
      b = step(b);
      b.version += 1;
    }
    return b;
  }

  const STATUSES = new Set(['scheduled', 'done', 'cancelled', 'noshow']);

  // Проверка и «очистка» содержимого копии — чтобы испорченный файл не сломал приложение
  function sanitize(data) {
    const arr = (x) => (Array.isArray(x) ? x : []);
    const str = (x) => (x == null ? '' : String(x));
    const now = U.nowISO();
    const clients = arr(data.clients).filter((c) => c && c.id && c.name).map((c) => ({
      ...c,
      id: str(c.id),
      name: str(c.name),
      phone: str(c.phone),
      instagram: U.normalizeInstagram(c.instagram),
      birthday: U.isYMD(c.birthday) ? c.birthday : '',
      notes: str(c.notes),
      createdAt: str(c.createdAt) || now,
      updatedAt: str(c.updatedAt) || now,
    }));
    const services = arr(data.services).filter((s) => s && s.id && s.name).map((s) => ({
      ...s, id: str(s.id), name: str(s.name), price: Number(s.price) || 0,
      durationMin: Number(s.durationMin) || 60, active: s.active !== false,
      updatedAt: str(s.updatedAt) || now,
    }));
    const masters = arr(data.masters).filter((m) => m && m.id && m.name).map((m) => ({
      ...m, id: str(m.id), name: str(m.name), active: m.active !== false,
      updatedAt: str(m.updatedAt) || now,
    }));
    const appointments = arr(data.appointments)
      .filter((a) => a && a.id && a.clientId && U.isYMD(a.date) && /^\d{2}:\d{2}$/.test(a.time))
      .map((a) => ({
        ...a, id: str(a.id), clientId: str(a.clientId), serviceId: str(a.serviceId),
        masterId: a.masterId ? str(a.masterId) : null,
        price: Number(a.price) || 0, durationMin: Number(a.durationMin) || 0,
        status: STATUSES.has(a.status) ? a.status : 'scheduled',
        notes: str(a.notes), updatedAt: str(a.updatedAt) || now,
      }));
    const settings = data.settings && typeof data.settings === 'object'
      ? { ...data.settings, id: 'main', updatedAt: str(data.settings.updatedAt) || now }
      : null;
    return { clients, services, masters, appointments, settings };
  }

  function parseBackup(obj) {
    if (!obj || typeof obj !== 'object' || obj.app !== MK.APP.id || !obj.data || typeof obj.data !== 'object') {
      throw new MK.UserError('Этот файл не похож на резервную копию «Мои клиенты». Выберите файл backup-….json.');
    }
    const v = Number(obj.version);
    if (!Number.isInteger(v) || v < 1) throw new MK.UserError('Файл копии повреждён: неизвестная версия.');
    if (v > MK.APP.backupVersion) {
      throw new MK.UserError('Копия сделана в более новой версии приложения. Обновите приложение и попробуйте снова.');
    }
    const b = migrate({ ...obj, version: v });
    b.data = sanitize(b.data);
    return b;
  }

  async function readFileText(file) {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    // Excel в России часто сохраняет CSV в кодировке Windows-1251
    if (text.includes('�')) {
      try { text = new TextDecoder('windows-1251').decode(buf); } catch (e) { /* оставляем как есть */ }
    }
    return text;
  }

  // ---------- Восстановление из файла ----------
  async function restoreFromFile(file) {
    if (!file) return;
    let obj;
    try {
      obj = JSON.parse(await readFileText(file));
    } catch (e) {
      ui().toast('Не удалось прочитать файл. Выберите файл резервной копии (backup-….json).', 'error');
      return;
    }
    let b;
    try {
      b = parseBackup(obj);
    } catch (e) {
      ui().toast(e.userMessage || 'Файл копии повреждён.', 'error');
      return;
    }
    const d = b.data;
    const when = U.fmtDateTime(b.exportedAt) || 'неизвестно';
    const html = `
      <div class="backup-preview">
        <p><b>Файл:</b> ${esc(file.name)}</p>
        <p>Клиентов: <b>${d.clients.length}</b>, записей: <b>${d.appointments.length}</b>, услуг: ${d.services.length}, мастеров: ${d.masters.length}</p>
        <p>Копия от <b>${esc(when)}</b></p>
      </div>
      <p class="hint"><b>Объединить</b> — добавить из копии то, чего нет на телефоне, и обновить изменённое. Ничего не удаляется.</p>
      <p class="hint"><b>Заменить всё</b> — данные на телефоне станут точно такими, как в копии.</p>`;
    ui().openModal({
      title: 'Загрузка копии',
      content: html,
      dismissible: true,
      actions: [
        {
          label: 'Объединить', cls: 'primary',
          onClick: async () => {
            const r = await S.mergeData(d);
            ui().toast(`Готово: добавлено ${r.added}, обновлено ${r.updated}.`, 'success', 5000);
          },
        },
        { label: 'Заменить всё', cls: 'danger', onClick: () => { askReplace(d); } },
        { label: 'Отмена', cls: 'ghost' },
      ],
    });
  }

  async function doReplace(d) {
    await S.replaceAllData(d);
    ui().toast('Данные заменены данными из копии.', 'success', 5000);
  }

  function askReplace(d) {
    if (S.isEmpty()) {
      doReplace(d).catch(MK.reportError);
      return;
    }
    ui().openModal({
      title: 'Заменить все данные?',
      className: 'modal-small modal-choice',
      dismissible: true,
      content: '<p class="dialog-text">Все клиенты и записи на этом устройстве будут заменены данными из копии. Советуем сначала сохранить текущие данные — на всякий случай.</p>',
      actions: [
        {
          label: 'Сохранить текущие и заменить', cls: 'primary',
          // saveBackup вызывается синхронно в нажатии — меню «Поделиться» откроется
          onClick: () => saveBackup().then(async (ok) => {
            if (!ok) {
              const go = await ui().confirmDialog({
                title: 'Копия не сохранена',
                message: 'Текущие данные не сохранены. Всё равно заменить их данными из файла?',
                ok: 'Заменить', danger: true,
              });
              if (!go) return;
            }
            await doReplace(d);
          }),
        },
        { label: 'Заменить без сохранения', cls: 'danger', onClick: () => doReplace(d) },
        { label: 'Отмена', cls: 'ghost' },
      ],
    });
  }

  // ---------- Экспорт CSV ----------
  function exportCSV() {
    const stamp = U.fileStamp();
    const clientRows = [['Имя', 'Телефон', 'Instagram', 'День рождения', 'Заметки', 'Визитов', 'Потрачено', 'Последний визит', 'Добавлен']];
    [...S.state.clients].sort((a, b) => a.name.localeCompare(b.name, 'ru')).forEach((c) => {
      const st = S.clientStats(c.id);
      clientRows.push([
        c.name, c.phone, c.instagram || '', U.fmtDateNum(c.birthday), c.notes,
        st.visits, Math.round(st.spent), U.fmtDateNum(st.lastVisit), U.fmtDateTime(c.createdAt),
      ]);
    });
    const apptRows = [['Дата', 'Время', 'Клиент', 'Телефон', 'Instagram', 'Услуга', 'Мастер', 'Цена', 'Длительность, мин', 'Статус', 'Заметка']];
    [...S.state.appointments].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).forEach((a) => {
      const c = S.getClient(a.clientId);
      const s = S.getService(a.serviceId);
      const m = a.masterId ? S.getMaster(a.masterId) : null;
      apptRows.push([
        U.fmtDateNum(a.date), a.time, c ? c.name : '', c ? c.phone : '', c ? c.instagram || '' : '',
        s ? s.name : '', m ? m.name : '', a.price, a.durationMin, S.STATUS[a.status] || a.status, a.notes,
      ]);
    });
    const files = [
      new File([U.toCSV(clientRows)], `klienty-${stamp}.csv`, { type: 'text/csv' }),
      new File([U.toCSV(apptRows)], `zapisi-${stamp}.csv`, { type: 'text/csv' }),
    ];
    return U.shareOrDownload(files, 'Экспорт в CSV').then((res) => {
      if (res === 'cancelled') ui().toast('Экспорт отменён.', 'info');
      else ui().toast('Файлы CSV готовы: клиенты и записи.', 'success');
    });
  }

  // ---------- Импорт клиентов из CSV ----------
  // Колонки: имя; телефон; заметки; [instagram]. Разделитель «;» или «,». Заголовок необязателен.
  async function importClientsCSV(file) {
    if (!file) return;
    const text = await readFileText(file);
    const rows = U.parseCSV(text);
    if (!rows.length) {
      ui().toast('Файл пустой или не похож на таблицу CSV.', 'error');
      return;
    }
    const head = U.lc(rows[0][0] || '');
    if (/имя|фио|клиент|name/.test(head)) rows.shift();

    const existingPhones = new Set(S.state.clients.map((c) => c.phone).filter(Boolean));
    const existingIg = new Set(S.state.clients.map((c) => c.instagram).filter(Boolean));
    const toAdd = [];
    let dups = 0;
    let noName = 0;
    rows.forEach((r) => {
      const name = String(r[0] || '').trim();
      if (!name) { noName++; return; }
      const phone = U.normalizePhone(r[1] || '');
      const notes = String(r[2] || '').trim();
      let instagram = U.normalizeInstagram(r[3] || '');
      if (instagram && !U.isInstagramValid(instagram)) instagram = '';
      if ((phone && existingPhones.has(phone)) || (instagram && existingIg.has(instagram))) { dups++; return; }
      if (phone) existingPhones.add(phone);
      if (instagram) existingIg.add(instagram);
      toAdd.push({ name, phone, notes, instagram });
    });

    const preview = toAdd.slice(0, 10).map((c) => `
      <tr><td>${esc(c.name)}</td><td>${esc(U.formatPhone(c.phone))}</td><td>${c.instagram ? '@' + esc(c.instagram) : ''}</td></tr>`).join('');
    const html = `
      <p>Будет добавлено: <b>${toAdd.length}</b></p>
      ${dups ? `<p>Пропущено дубликатов (такой телефон или Instagram уже есть): <b>${dups}</b></p>` : ''}
      ${noName ? `<p>Пропущено строк без имени: <b>${noName}</b></p>` : ''}
      ${toAdd.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Имя</th><th>Телефон</th><th>Instagram</th></tr></thead><tbody>${preview}</tbody></table></div>
      ${toAdd.length > 10 ? `<p class="hint">…и ещё ${toAdd.length - 10}</p>` : ''}` : ''}`;
    ui().openModal({
      title: 'Импорт клиентов',
      content: html,
      dismissible: true,
      actions: toAdd.length ? [
        { label: 'Отмена', cls: 'ghost' },
        {
          label: `Добавить ${toAdd.length}`, cls: 'primary',
          onClick: async () => {
            const now = U.nowISO();
            const clients = toAdd.map((c) => ({
              id: U.uid(), name: c.name, phone: c.phone, instagram: c.instagram, birthday: '',
              notes: c.notes, createdAt: now, updatedAt: now,
            }));
            await S.addBulk({ clients });
            ui().toast(`Добавлено клиентов: ${clients.length}`, 'success');
          },
        },
      ] : [{ label: 'Понятно', cls: 'primary' }],
    });
  }

  MK.backup = { buildBackup, saveBackup, migrate, parseBackup, restoreFromFile, exportCSV, importClientsCSV };
})(window.MK = window.MK || {});

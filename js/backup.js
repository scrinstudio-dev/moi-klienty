/*
 * Резервные копии (JSON), экспорт в CSV и импорт клиентов из CSV.
 *
 * Формат копии:
 * { app: "moi-klienty", version: 2, exportedAt, data: { clients, services, masters, appointments, settings } }
 * Версия 2: у записи есть services: [{ serviceId, name, price, durationMin }] (serviceId записи = первая услуга).
 * Копии версии 1 (одна услуга в записи) загружаются через миграцию 1→2.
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
   * MIGRATIONS[n] переделывает b.data версии n под версию n+1. Новый шаг: N: (b) => { ...; return b; }
   */
  const MIGRATIONS = {
    // 1 → 2: одна услуга в записи → список услуг. Строка строится из serviceId, итоговых цены и длительности;
    // название — из услуг этой же копии (если услуги там нет — пустое, приложение покажет «Услуга удалена»)
    1: (b) => {
      const d = b.data;
      const svc = new Map((Array.isArray(d.services) ? d.services : [])
        .filter((s) => s && s.id != null).map((s) => [String(s.id), s]));
      if (Array.isArray(d.appointments)) {
        d.appointments = d.appointments.map((a) => (a && typeof a === 'object' && !Array.isArray(a.services)
          ? { ...a, services: S.legacyServiceLines(a, (id) => svc.get(id) || null) }
          : a));
      }
      return b;
    },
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

  // Флаг demo (демо-данные из версии 1.0.0) СОХРАНЯЕМ как есть, чтобы такие данные оставались
  // распознаваемыми и их можно было удалить; любое значение, кроме true, отбрасываем
  function keepDemo(x) {
    const { demo, ...rest } = x;
    return demo === true ? { ...rest, demo: true } : rest;
  }
  // Отметка «уведомлён»: корректная дата → ISO-строка, иначе null
  function isoOrNull(v) {
    if (!v) return null;
    const d = new Date(v);
    return isNaN(d) ? null : d.toISOString();
  }

  // Проверка и «очистка» содержимого копии — чтобы испорченный файл не сломал приложение.
  // Копии прежних версий (без telegram и notifiedAt) загружаются: недостающие поля становятся пустыми.
  function sanitize(data) {
    const arr = (x) => (Array.isArray(x) ? x : []);
    const str = (x) => (x == null ? '' : String(x));
    const now = U.nowISO();
    const clients = arr(data.clients).filter((c) => c && c.id && c.name).map((c) => ({
      ...keepDemo(c),
      id: str(c.id),
      name: str(c.name),
      phone: str(c.phone),
      instagram: U.normalizeInstagram(c.instagram),
      telegram: U.normalizeTelegram(c.telegram),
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
    // Услуги записи: очищенный список; если его нет или он пуст — строится из serviceId (как при миграции 1→2)
    const svcById = new Map(services.map((s) => [s.id, s]));
    const appointments = arr(data.appointments)
      .filter((a) => a && a.id && a.clientId && U.isYMD(a.date) && /^\d{2}:\d{2}$/.test(a.time))
      .map((a) => S.normalizeAppointment({
        ...keepDemo(a), id: str(a.id), clientId: str(a.clientId), serviceId: str(a.serviceId),
        services: S.cleanServiceLines(a.services),
        masterId: a.masterId ? str(a.masterId) : null,
        price: Number(a.price) || 0, durationMin: Number(a.durationMin) || 0,
        status: STATUSES.has(a.status) ? a.status : 'scheduled',
        notes: str(a.notes), notifiedAt: isoOrNull(a.notifiedAt), updatedAt: str(a.updatedAt) || now,
      }, (id) => svcById.get(id) || null));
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
    const clientRows = [['Имя', 'Телефон', 'Instagram', 'Telegram', 'День рождения', 'Заметки', 'Визитов', 'Потрачено', 'Последний визит', 'Добавлен']];
    [...S.state.clients].sort((a, b) => a.name.localeCompare(b.name, 'ru')).forEach((c) => {
      const st = S.clientStats(c.id);
      clientRows.push([
        c.name, c.phone, c.instagram || '', c.telegram || '', U.fmtDateNum(c.birthday), c.notes,
        st.visits, Math.round(st.spent), U.fmtDateNum(st.lastVisit), U.fmtDateTime(c.createdAt),
      ]);
    });
    // «Услуги» — все услуги записи через « + », «Итоговая цена» и длительность — итог записи
    const apptRows = [['Дата', 'Время', 'Клиент', 'Телефон', 'Instagram', 'Telegram', 'Услуги', 'Мастер', 'Итоговая цена', 'Длительность, мин', 'Статус', 'Уведомлён', 'Заметка']];
    [...S.state.appointments].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).forEach((a) => {
      const c = S.getClient(a.clientId);
      const m = a.masterId ? S.getMaster(a.masterId) : null;
      apptRows.push([
        U.fmtDateNum(a.date), a.time, c ? c.name : '', c ? c.phone : '', c ? c.instagram || '' : '', c ? c.telegram || '' : '',
        S.serviceNames(a, ' + ', ''), m ? m.name : '', a.price, a.durationMin, S.STATUS[a.status] || a.status,
        a.notifiedAt ? `да, ${U.fmtDateTime(a.notifiedAt)}` : 'нет', a.notes,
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
  // Колонки распознаются по заголовку (по-русски и по-английски, регистр не важен): имя, телефон, заметки,
  // instagram, telegram, день рождения. Свой экспорт («klienty-….csv») восстанавливается полностью.
  // Если первая строка не похожа на заголовок — порядок по позиции: имя; телефон; заметки; instagram; telegram.
  // Разделитель «;», «,» или табуляция.
  const CSV_ALIASES = {
    name: ['имя', 'фио', 'клиент', 'имя клиента', 'name', 'full name', 'client'],
    phone: ['телефон', 'тел', 'номер', 'мобильный', 'phone', 'tel', 'mobile'],
    notes: ['заметки', 'заметка', 'примечания', 'примечание', 'комментарий', 'комментарии', 'notes', 'note', 'comment'],
    instagram: ['instagram', 'инстаграм', 'инста', 'ig', 'insta'],
    telegram: ['telegram', 'телеграм', 'телеграмм', 'tg', 'тг'],
    birthday: ['др', 'день рождения', 'дата рождения', 'birthday', 'birth date', 'birthdate', 'dob'],
  };
  const CSV_POSITIONAL = ['name', 'phone', 'notes', 'instagram', 'telegram'];

  // Название колонки → поле клиента или null
  function csvFieldOf(cell) {
    const t = U.lc(cell).replace(/[^a-zа-я0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return null;
    for (const f of Object.keys(CSV_ALIASES)) if (CSV_ALIASES[f].includes(t)) return f;
    return null;
  }
  // Дата рождения: YYYY-MM-DD или ДД.ММ.ГГГГ → YYYY-MM-DD, иначе ''
  function csvBirthday(v) {
    const s = String(v || '').trim();
    if (U.isYMD(s)) return s;
    const m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
    if (!m) return '';
    const ymd = `${m[3]}-${U.pad(m[2])}-${U.pad(m[1])}`;
    return U.isYMD(ymd) ? ymd : '';
  }
  // Отменяем защиту от формул из csvCell (апостроф перед «=» и «@»)
  const unquoteCell = (v) => String(v || '').replace(/^'(?=[=@])/, '').trim();

  // Чистая функция (без DOM): строки CSV → { clients: [{ name, phone, notes, instagram, telegram, birthday }], noName }
  function parseClientRows(rowsIn) {
    const rows = rowsIn.map((r) => r.slice());
    let cols = CSV_POSITIONAL;
    if (rows.length) {
      const fields = rows[0].map(csvFieldOf);
      const known = fields.filter(Boolean).length;
      // Заголовок: распознана колонка «имя» или хотя бы две колонки
      if (fields.includes('name') || known >= 2) {
        cols = fields;
        rows.shift();
      }
    }
    const clients = [];
    let noName = 0;
    rows.forEach((r) => {
      const v = {};
      cols.forEach((f, i) => { if (f && v[f] === undefined) v[f] = r[i]; });
      const name = unquoteCell(v.name);
      if (!name) { noName++; return; }
      let instagram = U.normalizeInstagram(v.instagram || '');
      if (instagram && !U.isInstagramValid(instagram)) instagram = '';
      let telegram = U.normalizeTelegram(v.telegram || '');
      if (telegram && !U.isTelegramValid(telegram)) telegram = '';
      clients.push({
        name, phone: U.normalizePhone(v.phone || ''), notes: unquoteCell(v.notes),
        instagram, telegram, birthday: csvBirthday(v.birthday),
      });
    });
    return { clients, noName };
  }

  async function importClientsCSV(file) {
    if (!file) return;
    const text = await readFileText(file);
    const rows = U.parseCSV(text);
    if (!rows.length) {
      ui().toast('Файл пустой или не похож на таблицу CSV.', 'error');
      return;
    }
    const parsed = parseClientRows(rows);

    const existingPhones = new Set(S.state.clients.map((c) => c.phone).filter(Boolean));
    const existingIg = new Set(S.state.clients.map((c) => c.instagram).filter(Boolean));
    const existingTg = new Set(S.state.clients.map((c) => c.telegram).filter(Boolean));
    const toAdd = [];
    let dups = 0;
    const noName = parsed.noName;
    parsed.clients.forEach((c) => {
      const { phone, instagram, telegram } = c;
      if ((phone && existingPhones.has(phone)) || (instagram && existingIg.has(instagram)) ||
        (telegram && existingTg.has(telegram))) { dups++; return; }
      if (phone) existingPhones.add(phone);
      if (instagram) existingIg.add(instagram);
      if (telegram) existingTg.add(telegram);
      toAdd.push(c);
    });

    const preview = toAdd.slice(0, 10).map((c) => `
      <tr><td>${esc(c.name)}</td><td>${esc(U.formatPhone(c.phone))}</td><td>${c.instagram ? '@' + esc(c.instagram) : ''}</td><td>${c.telegram ? '@' + esc(c.telegram) : ''}</td></tr>`).join('');
    const html = `
      <p>Будет добавлено: <b>${toAdd.length}</b></p>
      ${dups ? `<p>Пропущено дубликатов (такой телефон, Instagram или Telegram уже есть): <b>${dups}</b></p>` : ''}
      ${noName ? `<p>Пропущено строк без имени: <b>${noName}</b></p>` : ''}
      ${toAdd.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Имя</th><th>Телефон</th><th>Instagram</th><th>Telegram</th></tr></thead><tbody>${preview}</tbody></table></div>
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
              id: U.uid(), name: c.name, phone: c.phone, instagram: c.instagram, telegram: c.telegram, birthday: c.birthday || '',
              notes: c.notes, createdAt: now, updatedAt: now,
            }));
            await S.addBulk({ clients });
            ui().toast(`Добавлено клиентов: ${clients.length}`, 'success');
          },
        },
      ] : [{ label: 'Понятно', cls: 'primary' }],
    });
  }

  // ---------- Демо-данные из версии 1.0.0 (объекты с demo === true) ----------
  let demoPrompted = false;
  function demoText(n) {
    return `клиентов: ${n.clients}, записей: ${n.appointments}`;
  }
  async function doDeleteDemo() {
    const r = await S.deleteDemo();
    ui().toast(`Демо-данные удалены (${demoText(r)}).`, 'success', 4000);
  }
  // Подтверждение из «Настроек»
  function askDemoDelete() {
    const n = S.demoCounts();
    if (!n.clients && !n.appointments) return;
    ui().confirmDialog({
      title: 'Удалить демо-данные?',
      message: `Будут удалены демонстрационные данные (${demoText(n)}). Ваши настоящие клиенты не пострадают.`,
      ok: 'Удалить', danger: true,
    }).then((ok) => (ok ? doDeleteDemo() : null)).catch(MK.reportError);
  }
  // При запуске: один раз за сеанс предлагаем удалить остатки демо-данных
  function promptDemoOnce() {
    if (demoPrompted) return;
    const n = S.demoCounts();
    if (!n.clients && !n.appointments) return;
    demoPrompted = true;
    ui().openModal({
      title: 'Демонстрационные данные',
      className: 'modal-small modal-choice',
      dismissible: true,
      content: `<p class="dialog-text">В приложении остались демонстрационные данные (${esc(demoText(n))}). Удалить их? Ваши настоящие клиенты не пострадают.</p>`,
      actions: [
        { label: 'Удалить', cls: 'danger', onClick: () => doDeleteDemo() },
        { label: 'Позже', cls: 'ghost' },
      ],
    });
  }

  MK.demo = { promptOnce: promptDemoOnce, askDelete: askDemoDelete };
  MK.backup = { buildBackup, saveBackup, migrate, parseBackup, restoreFromFile, exportCSV, importClientsCSV, parseClientRows };
})(window.MK = window.MK || {});

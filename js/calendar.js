/*
 * Добавление записи в календарь телефона: файл .ics (формат iCalendar, RFC 5545).
 *
 * ОГРАНИЧЕНИЯ iOS (почему здесь несколько способов):
 *  - Веб-приложение не может само записать событие в «Календарь» iPhone — только отдать файл .ics,
 *    а Safari покажет системное окно «Добавить в календарь» (или сначала спросит «Загрузить?»).
 *  - Как именно Safari обработает файл, зависит от версии iOS и от режима: вкладка Safari
 *    или приложение с экрана «Домой». Поэтому:
 *      1) основной способ — ссылка <a href="blob:…" download="zapis-….ics"> и нажатие на неё;
 *      2) запасной — открыть data:text/calendar;… в новом окне (window.open). Не через location:
 *         в приложении с экрана «Домой» нет кнопки «Назад», и неудачный переход «застрял» бы;
 *      3) ещё один запасной — меню «Поделиться» с файлом (пункт «Календарь» там есть не всегда).
 *    После основного способа показываем тост «Не открылось? Другой способ».
 *  - Все способы нужно вызывать синхронно прямо в нажатии кнопки (без await до них),
 *    иначе iOS заблокирует открытие окна или меню «Поделиться».
 *  - На компьютере файл просто скачивается — его можно открыть в Календаре / Outlook.
 *
 * Время события «плавающее» (без Z и без часового пояса): 14:00 в приложении = 14:00 в календаре.
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const { pad } = U;

  // ---------- Формирование текста .ics ----------
  // Экранирование текста по RFC 5545: \ ; , и переводы строк
  function escText(v) {
    return String(v ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n');
  }

  // Сворачивание строк длиннее 75 октетов (байт UTF-8): продолжение начинается с пробела.
  // Символы не разрываются посередине (for…of идёт по целым символам).
  const encoder = new TextEncoder();
  function fold(line) {
    let out = '';
    let cur = '';
    let len = 0;
    let limit = 75;
    for (const ch of line) {
      const n = encoder.encode(ch).length;
      if (len + n > limit) {
        out += cur + '\r\n ';
        cur = '';
        len = 0;
        limit = 74; // пробел в начале строки продолжения тоже считается
      }
      cur += ch;
      len += n;
    }
    return out + cur;
  }

  // Локальное «плавающее» время: ГГГГММДДTЧЧММСС (без Z)
  function fmtLocal(d) {
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  }
  // Время UTC: ГГГГММДДTЧЧММССZ
  function fmtUTC(d) {
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  }

  function startEnd(appt) {
    const [y, m, d] = appt.date.split('-').map(Number);
    const [hh, mm] = String(appt.time).split(':').map(Number);
    const start = new Date(y, m - 1, d, hh, mm, 0);
    const dur = Number(appt.durationMin) > 0 ? Number(appt.durationMin) : 60;
    const end = new Date(y, m - 1, d, hh, mm + dur, 0); // Date сам перенесёт через полночь
    return { start, end };
  }

  /*
   * Текст файла .ics для записи (CRLF между строками).
   * appt: { id, clientId, services, serviceId, masterId, date, time, durationMin, price, notes }
   */
  function buildICS(appt) {
    const c = S.getClient(appt.clientId);
    const business = (S.settings && S.settings.businessName) || MK.DEFAULTS.businessName;
    const clientName = c ? c.name : 'Клиент';
    // Все услуги записи: в заголовке «Стрижка + Укладка», в описании — через запятую
    const serviceName = S.serviceNames(appt, ' + ', 'Запись');
    const svcLines = S.apptServices(appt);
    const { start, end } = startEnd(appt);

    // Календарь телефона может синхронизироваться с iCloud/Google, поэтому телефон, ники и заметки клиента
    // в событие НЕ кладём — личные данные клиентов должны оставаться только на этом телефоне.
    const desc = [
      svcLines.length > 1 ? `Услуги: ${S.serviceNames(appt, ', ')}` : `Услуга: ${serviceName}`,
      `Цена: ${U.money(appt.price)}`,
      'Мои клиенты',
    ].join('\n');

    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Moi Klienty//Zapisi//RU',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${appt.id}@moi-klienty`,
      `DTSTAMP:${fmtUTC(new Date())}`,
      `DTSTART:${fmtLocal(start)}`,
      `DTEND:${fmtLocal(end)}`,
      `SUMMARY:${escText(`${serviceName} — ${clientName}`)}`,
      `DESCRIPTION:${escText(desc)}`,
      `LOCATION:${escText(business)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escText(`${serviceName} — ${clientName}`)}`,
      'TRIGGER:-PT1H',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  function fileName(appt) {
    return `zapis-${appt.date}-${String(appt.time).replace(':', '')}.ics`;
  }

  // ---------- Способы открытия ----------
  // 1) Основной: ссылка на Blob с атрибутом download
  function openViaBlob(ics, name) {
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // 2) Запасной: data:-ссылка в новом окне (в приложении с экрана «Домой» откроется поверх, с кнопкой «Готово»)
  function openViaData(ics) {
    const url = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
    let w = null;
    try { w = window.open(url, '_blank'); } catch (e) { w = null; }
    if (!w) {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }

  // 3) Запасной: меню «Поделиться» с файлом .ics
  function openViaShare(ics, name) {
    let file;
    try { file = new File([ics], name, { type: 'text/calendar' }); } catch (e) { file = null; }
    let can = false;
    try { can = !!(file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { can = false; }
    if (!can) {
      MK.ui.toast('На этом устройстве нельзя поделиться файлом. Попробуйте другой способ.', 'error');
      return;
    }
    navigator.share({ files: [file], title: 'Запись в календарь' }).catch((e) => {
      if (e && e.name === 'AbortError') return; // меню закрыли — это не ошибка
      MK.ui.toast('Не удалось открыть меню «Поделиться». Попробуйте другой способ.', 'error');
    });
  }

  // Окно с запасными способами (кнопки вызывают открытие синхронно в нажатии)
  function openAlternatives(appt) {
    const ics = buildICS(appt);
    const name = fileName(appt);
    MK.ui.openModal({
      title: 'Добавить в календарь',
      className: 'modal-small modal-choice',
      dismissible: true,
      content: `<p class="dialog-text">Если окно «Добавить в календарь» не появилось, попробуйте другой способ.
В меню «Поделиться» пункт «Календарь» есть не всегда — тогда сохраните файл в «Файлы» и откройте его оттуда.</p>`,
      actions: [
        { label: 'Способ 2: открыть файл календаря', cls: 'primary', onClick: () => { openViaData(ics); } },
        { label: 'Способ 3: Поделиться…', cls: 'secondary', onClick: () => { openViaShare(ics, name); } },
        { label: 'Ещё раз основным способом', cls: 'secondary', onClick: () => { openViaBlob(ics, name); } },
        { label: 'Закрыть', cls: 'ghost' },
      ],
    });
  }

  /*
   * Добавить запись в календарь. ВЫЗЫВАТЬ ПРЯМО ИЗ НАЖАТИЯ (без await до этой функции).
   * На компьютере — скачивание .ics; на iPhone/Android — основной способ + тост с запасными.
   */
  function addToCalendar(appt) {
    if (!appt || !U.isYMD(appt.date) || !/^\d{2}:\d{2}$/.test(String(appt.time))) {
      MK.ui.toast('У записи не указаны дата или время.', 'error');
      return;
    }
    const ics = buildICS(appt);
    const name = fileName(appt);
    if (!U.isMobileDevice()) {
      U.downloadBlob(new Blob([ics], { type: 'text/calendar;charset=utf-8' }), name);
      MK.ui.toast(`Файл ${name} скачан — откройте его, чтобы добавить запись в календарь.`, 'success', 5000);
      return;
    }
    openViaBlob(ics, name);
    MK.ui.toast('Если окно календаря не открылось — попробуйте другой способ.', 'info', 10000, {
      action: { label: 'Другой способ', onClick: () => openAlternatives(appt) },
    });
  }

  // Подпись кнопки: на iPhone — «Добавить в календарь iPhone»
  function buttonLabel() {
    return U.isIOS() ? 'Добавить в календарь iPhone' : 'Добавить в календарь';
  }

  MK.calendar = { buildICS, fileName, escText, fold, addToCalendar, openAlternatives, buttonLabel };
})(window.MK = window.MK || {});

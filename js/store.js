/*
 * Данные приложения.
 * Все записи держим в памяти (для салона это сотни–тысячи строк — мгновенно),
 * а КАЖДОЕ изменение сразу записываем в IndexedDB и только после успешной записи обновляем экран.
 *
 * Удаление и объединение копий:
 * выбран простой и надёжный путь — «Объединить» только ДОБАВЛЯЕТ новые записи и ОБНОВЛЯЕТ
 * существующие (по id; побеждает более свежий updatedAt). Удалённые id («надгробия») не храним,
 * поэтому удаление, сделанное на одном устройстве, при объединении не переносится:
 * удалённая запись может вернуться из старой копии. Это осознанный выбор — так объединение
 * никогда не теряет данные. Для точной копии «как на другом телефоне» есть «Заменить всё».
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const db = MK.db;

  const state = {
    clients: [],
    services: [],
    masters: [],
    appointments: [],
    settings: null,
  };

  const STATUS = {
    scheduled: 'Запланирована',
    done: 'Пришёл',
    cancelled: 'Отменена',
    noshow: 'Не пришёл',
  };
  // Отменённые и неявки не занимают время мастера
  const BUSY_STATUSES = new Set(['scheduled', 'done']);

  // Статусы для показа (цвета полосок, точек, бейджей). «waiting» и «unmarked» — не статусы в базе, а
  // вычисляемые отображения (оба оранжевые): «waiting» — запись «Запланирована» на сегодня, время начала
  // наступило, а отметки ещё нет; «unmarked» — запись «Запланирована» за прошедший день, так и не отмеченная
  const DISPLAY_STATUS = { ...STATUS, waiting: 'Ожидаем клиента', unmarked: 'Не отмечена' };
  function displayStatus(a, now = new Date()) {
    if (!a) return 'scheduled';
    if (a.status === 'scheduled') {
      const today = U.toYMD(now);
      if (a.date < today) return 'unmarked';
      if (a.date === today && U.timeToMin(a.time) <= now.getHours() * 60 + now.getMinutes()) return 'waiting';
    }
    return a.status || 'scheduled';
  }

  // ---------- Подписка на изменения ----------
  const listeners = new Set();
  let cache = null;
  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }
  function emit() {
    cache = null;
    listeners.forEach((fn) => {
      try { fn(); } catch (e) { MK.reportError(e); }
    });
  }

  function defaultSettings() {
    const D = MK.DEFAULTS;
    return {
      id: 'main',
      businessName: D.businessName,
      lastBackupAt: null,
      backupReminderDays: D.backupReminderDays,
      lostClientDays: D.lostClientDays,
      messageTemplate: D.messageTemplate,
      returnTemplate: D.returnTemplate,
      persistRequested: false,
      createdAt: U.nowISO(),
      updatedAt: U.nowISO(),
    };
  }

  // ---------- Несколько услуг в одной записи ----------
  /*
   * Запись хранит список услуг: services: [{ serviceId, name, price, durationMin }] в порядке выбора.
   * name — снимок названия на момент записи: история не меняется при переименовании или архивации услуги.
   * Итоговые price и durationMin записи хранятся отдельно (обычно это суммы строк, но их можно поправить вручную).
   * serviceId записи = id первой услуги — для совместимости со старым кодом и копиями версии 1.
   *
   * Записи версии 1.1.0 (без services) приводятся к новому виду ПРИ ЧТЕНИИ (normalizeAppointment в load):
   * в базе они не переписываются и updatedAt не меняется — так не бывает массовой записи при запуске
   * и не путается «Объединить» копий. В новом виде запись сохранится, когда её изменят.
   */
  function cleanServiceLines(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((x) => x && typeof x === 'object' && ((x.serviceId != null && String(x.serviceId) !== '') || x.name))
      .map((x) => ({
        serviceId: x.serviceId == null ? '' : String(x.serviceId),
        name: x.name == null ? '' : String(x.name),
        price: Math.max(0, Number(x.price) || 0),
        durationMin: Math.max(0, Number(x.durationMin) || 0),
      }));
  }

  // Строка услуги для старой записи: из serviceId, итоговых цены и длительности. lookup(id) → услуга или null
  function legacyServiceLines(a, lookup) {
    if (!a || a.serviceId == null || String(a.serviceId) === '') return [];
    const s = lookup ? lookup(String(a.serviceId)) : null;
    return [{
      serviceId: String(a.serviceId),
      name: s && s.name ? String(s.name) : '',
      price: Math.max(0, Number(a.price) || 0),
      durationMin: Math.max(0, Number(a.durationMin) || 0),
    }];
  }

  // Запись в новом виде: services (для старой — из serviceId), serviceId = id первой услуги
  function normalizeAppointment(a, lookup) {
    if (!a || typeof a !== 'object') return a;
    const lines = cleanServiceLines(a.services);
    const services = lines.length ? lines : legacyServiceLines(a, lookup);
    return { ...a, services, serviceId: services.length ? services[0].serviceId : String(a.serviceId ?? '') };
  }

  // Услуги записи (для старой, ещё не приведённой записи — строятся на лету)
  function apptServices(a) {
    if (!a) return [];
    if (Array.isArray(a.services) && a.services.length) return a.services;
    return legacyServiceLines(a, getService);
  }

  // Название строки: снимок, иначе текущее название услуги
  function lineName(line) {
    if (line && line.name) return line.name;
    const s = line ? getService(line.serviceId) : null;
    return s ? s.name : 'Услуга удалена';
  }

  // Названия всех услуг записи одной строкой: «Стрижка + Укладка» (sep задаёт разделитель)
  function serviceNames(a, sep = ' + ', empty = 'Услуга удалена') {
    const lines = apptServices(a);
    return lines.length ? lines.map(lineName).join(sep) : empty;
  }

  // Суммы цен и длительностей строк
  function sumServiceLines(lines) {
    return (lines || []).reduce((t, l) => ({
      price: t.price + (Number(l.price) || 0),
      durationMin: t.durationMin + (Number(l.durationMin) || 0),
    }), { price: 0, durationMin: 0 });
  }

  /*
   * Выручка записи по её услугам: [{ serviceId, name, amount }]. Сумма amount ВСЕГДА равна итоговой цене записи:
   *  - итог совпадает с суммой цен строк — доля услуги = цена её строки;
   *  - итог правили вручную (скидка, надбавка) — итог делится пропорционально ценам строк;
   *  - все строки по 0 ₽, а итог больше нуля — итог делится поровну.
   * Доли округляются до копеек методом наибольшего остатка, поэтому сумма сходится до копейки.
   */
  function revenueShares(a) {
    const total = Math.max(0, Number(a && a.price) || 0);
    const lines = apptServices(a);
    if (!lines.length) return [{ serviceId: String((a && a.serviceId) ?? ''), name: '', amount: total }];
    const totalK = Math.round(total * 100);
    const prices = lines.map((l) => Math.max(0, Number(l.price) || 0));
    const sumK = Math.round(prices.reduce((s, p) => s + p, 0) * 100);
    if (sumK === totalK) return lines.map((l, i) => ({ serviceId: l.serviceId, name: l.name, amount: prices[i] }));
    const weights = sumK > 0 ? prices : prices.map(() => 1);
    const wSum = weights.reduce((s, w) => s + w, 0);
    const raw = weights.map((w) => (totalK * w) / wSum);
    const base = raw.map(Math.floor);
    let rest = totalK - base.reduce((s, x) => s + x, 0);
    const order = raw.map((r, i) => [r - base[i], i]).sort((x, y) => y[0] - x[0] || x[1] - y[1]);
    for (let k = 0; rest > 0 && k < order.length; k++, rest--) base[order[k][1]]++;
    return lines.map((l, i) => ({ serviceId: l.serviceId, name: l.name, amount: base[i] / 100 }));
  }

  // ---------- Загрузка и первый запуск ----------
  async function load() {
    const [clients, services, masters, appointments, settings] = await Promise.all(
      ['clients', 'services', 'masters', 'appointments', 'settings'].map((s) => db.getAll(s))
    );
    state.clients = clients;
    state.services = services;
    state.masters = masters;
    // Старые записи (без списка услуг) приводим к новому виду только в памяти — см. normalizeAppointment
    const svcById = new Map(services.map((s) => [s.id, s]));
    state.appointments = appointments.map((a) => normalizeAppointment(a, (id) => svcById.get(id) || null));
    state.settings = settings.find((s) => s.id === 'main') || null;
    cache = null;
  }

  // Первый запуск: создаём настройки, услуги и мастеров из DEFAULTS. Возвращает true, если это первый запуск.
  async function ensureDefaults() {
    let firstRun = false;
    const now = U.nowISO();
    if (!state.settings) {
      state.settings = defaultSettings();
      await db.put('settings', state.settings);
      firstRun = true;
    } else {
      // Новые поля настроек, появившиеся в будущих версиях, получают значения по умолчанию
      const def = defaultSettings();
      let changed = false;
      Object.keys(def).forEach((k) => {
        if (!(k in state.settings)) { state.settings[k] = def[k]; changed = true; }
      });
      if (changed) await db.put('settings', state.settings);
    }
    if (firstRun && !state.services.length) {
      state.services = MK.DEFAULTS.services.map((s, i) => ({
        id: U.uid(), name: s.name, price: s.price, durationMin: s.durationMin,
        active: true, order: i, createdAt: now, updatedAt: now,
      }));
      await db.putMany('services', state.services);
    }
    if (!state.masters.length) {
      state.masters = MK.DEFAULTS.masters.map((m, i) => ({
        id: U.uid(), name: m.name, active: true, order: i, createdAt: now, updatedAt: now,
      }));
      await db.putMany('masters', state.masters);
    }
    cache = null;
    return firstRun;
  }

  // ---------- Индексы для быстрого поиска (пересчитываются после каждого изменения) ----------
  function idx() {
    if (cache) return cache;
    const today = U.todayYMD();
    const clients = new Map(state.clients.map((c) => [c.id, c]));
    const services = new Map(state.services.map((s) => [s.id, s]));
    const masters = new Map(state.masters.map((m) => [m.id, m]));
    const byClient = new Map();
    const byDate = new Map();
    state.appointments.forEach((a) => {
      if (!byClient.has(a.clientId)) byClient.set(a.clientId, []);
      byClient.get(a.clientId).push(a);
      if (!byDate.has(a.date)) byDate.set(a.date, []);
      byDate.get(a.date).push(a);
    });
    const cmpDesc = (x, y) => (y.date + y.time).localeCompare(x.date + x.time);
    byClient.forEach((list) => list.sort(cmpDesc));
    byDate.forEach((list) => list.sort((x, y) => x.time.localeCompare(y.time)));

    // Статистика по каждому клиенту
    const stats = new Map();
    state.clients.forEach((c) => {
      const list = byClient.get(c.id) || [];
      let visits = 0, spent = 0, cancels = 0, noshows = 0;
      let lastVisit = null, firstVisit = null, lastServiceId = null, lastServices = [];
      let upcoming = null;
      list.forEach((a) => {
        if (a.status === 'done') {
          visits++;
          spent += Number(a.price) || 0;
          if (!lastVisit || a.date > lastVisit) { lastVisit = a.date; lastServiceId = a.serviceId; lastServices = apptServices(a); }
          if (!firstVisit || a.date < firstVisit) firstVisit = a.date;
        } else if (a.status === 'cancelled') cancels++;
        else if (a.status === 'noshow') noshows++;
        else if (a.status === 'scheduled' && a.date >= today) {
          if (!upcoming || (a.date + a.time) < (upcoming.date + upcoming.time)) upcoming = a;
        }
      });
      // Визитов «Пришёл» не было — берём услуги самой свежей записи
      if (!lastServiceId && list.length) { lastServiceId = list[0].serviceId; lastServices = apptServices(list[0]); }
      // Время последней активности — для списка «последние клиенты»
      const lastActivity = list.reduce((m, a) => (a.createdAt > m ? a.createdAt : m), c.updatedAt || c.createdAt || '');
      stats.set(c.id, {
        visits, spent, cancels, noshows, lastVisit, firstVisit, lastServiceId, lastServices, upcoming,
        avg: visits ? spent / visits : 0,
        daysSince: lastVisit ? U.daysBetween(lastVisit, today) : null,
        total: list.length,
        lastActivity,
      });
    });
    cache = { clients, services, masters, byClient, byDate, stats };
    return cache;
  }

  const getClient = (id) => idx().clients.get(id) || null;
  const getService = (id) => idx().services.get(id) || null;
  const getMaster = (id) => idx().masters.get(id) || null;
  const appointmentsOn = (date) => idx().byDate.get(date) || [];
  const appointmentsOfClient = (id) => idx().byClient.get(id) || [];
  // Записи за диапазон дат [from, to] (YYYY-MM-DD) одним проходом: Map дата → записи по времени
  function appointmentsInRange(from, to) {
    const res = new Map();
    idx().byDate.forEach((list, date) => {
      if (date >= from && date <= to) res.set(date, list);
    });
    return res;
  }
  const clientStats = (id) => idx().stats.get(id) || {
    visits: 0, spent: 0, cancels: 0, noshows: 0, lastVisit: null, firstVisit: null,
    lastServiceId: null, lastServices: [], upcoming: null, avg: 0, daysSince: null, total: 0, lastActivity: '',
  };
  const getAppointment = (id) => state.appointments.find((a) => a.id === id) || null;

  const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'ru');
  const activeServices = () => state.services.filter((s) => s.active !== false).sort(byOrder);
  const allServices = () => [...state.services].sort(byOrder);
  const activeMasters = () => state.masters.filter((m) => m.active !== false).sort(byOrder);
  const allMasters = () => [...state.masters].sort(byOrder);
  const hasMultipleMasters = () => activeMasters().length > 1;

  function isEmpty() {
    return !state.clients.length && !state.appointments.length;
  }

  // ---------- Поиск клиентов ----------
  function searchClients(query) {
    const q = U.lc(query).trim();
    if (!q) return [...state.clients];
    const qDigits = q.replace(/\D/g, '');
    const qNick = q.replace(/^@/, '');
    return state.clients.filter((c) => {
      if (U.lc(c.name).includes(q)) return true;
      if (qDigits.length >= 3 && U.phoneDigits(c.phone).includes(qDigits)) return true;
      if (c.instagram && qNick && c.instagram.includes(qNick)) return true;
      if (c.telegram && qNick && c.telegram.includes(qNick)) return true;
      return false;
    });
  }

  function recentClients(limit = 8) {
    return [...state.clients]
      .sort((a, b) => clientStats(b.id).lastActivity.localeCompare(clientStats(a.id).lastActivity))
      .slice(0, limit);
  }

  // Поиск дубликатов по телефону и по никам Instagram и Telegram
  function findDuplicates({ phone, instagram, telegram, excludeId }) {
    const p = U.normalizePhone(phone);
    const ig = U.normalizeInstagram(instagram);
    const tg = U.normalizeTelegram(telegram);
    if (!p && !ig && !tg) return [];
    return state.clients.filter((c) => c.id !== excludeId && (
      (p && c.phone && c.phone === p) ||
      (ig && c.instagram && c.instagram === ig) ||
      (tg && c.telegram && c.telegram === tg)
    ));
  }

  // ---------- Рабочее время и напоминания ----------
  // Если пользователь не менял часы в Настройках (в settings их нет) — берём из DEFAULTS
  function workHours() {
    const D = MK.DEFAULTS;
    const st = state.settings || {};
    const ok = (t) => typeof t === 'string' && /^\d{2}:\d{2}$/.test(t);
    const start = ok(st.workDayStart) ? st.workDayStart : D.workDayStart;
    const end = ok(st.workDayEnd) ? st.workDayEnd : D.workDayEnd;
    if (U.timeToMin(end) <= U.timeToMin(start)) return { start: D.workDayStart, end: D.workDayEnd };
    return { start, end };
  }

  // За сколько дней вперёд напоминать клиентам: 0 — только сегодня, 1 — сегодня и завтра, …
  function remindDays() {
    const v = Number(state.settings && state.settings.remindDaysAhead);
    return [0, 1, 2, 3].includes(v) ? v : MK.DEFAULTS.remindDaysAhead;
  }

  /*
   * Задачи «уведомить клиентов»: запланированные записи на сегодня (ещё не начавшиеся)
   * и на следующие remindDays() дней, по которым клиент ещё не уведомлён.
   * Возвращает { tasks, upcoming } — upcoming: все запланированные записи этого окна.
   */
  function notifyTasks() {
    const today = U.todayYMD();
    const now = U.nowMinutes();
    const upcoming = [];
    for (let d = 0; d <= remindDays(); d++) {
      const date = U.addDays(today, d);
      appointmentsOn(date).forEach((a) => {
        if (a.status !== 'scheduled') return;
        if (a.demo === true) return; // демо-записи в задачи «уведомить» не попадают
        if (d === 0 && U.timeToMin(a.time) < now) return;
        upcoming.push(a);
      });
    }
    return { tasks: upcoming.filter((a) => !a.notifiedAt), upcoming };
  }

  // ---------- Пересечения по времени ----------
  function findOverlaps({ date, time, durationMin, masterId, excludeId }) {
    if (!date || !time) return [];
    const start = U.timeToMin(time);
    const end = start + (Number(durationMin) || 0);
    const multi = hasMultipleMasters();
    return appointmentsOn(date).filter((a) => {
      if (a.id === excludeId || !BUSY_STATUSES.has(a.status)) return false;
      // Если мастеров несколько — пересечение только у одного и того же мастера
      if (multi && masterId && a.masterId && a.masterId !== masterId) return false;
      const s = U.timeToMin(a.time);
      const e = s + (Number(a.durationMin) || 0);
      return start < e && s < end;
    });
  }

  // Свободные окошки дня с шагом slotStepMin в пределах рабочего дня
  function freeSlots(date, durationMin, masterId, excludeId) {
    const step = MK.DEFAULTS.slotStepMin || 30;
    const wh = workHours();
    const dayStart = U.timeToMin(wh.start);
    const dayEnd = U.timeToMin(wh.end);
    const dur = Number(durationMin) || step;
    const res = [];
    for (let m = dayStart; m + dur <= dayEnd; m += step) {
      const t = U.minToTime(m);
      if (!findOverlaps({ date, time: t, durationMin: dur, masterId, excludeId }).length) res.push(t);
    }
    return res;
  }

  // Ближайший свободный слот (для сегодняшнего дня — не раньше текущего времени)
  function nextFreeSlot(date, durationMin, masterId) {
    const slots = freeSlots(date, durationMin, masterId);
    if (date === U.todayYMD()) {
      const now = U.nowMinutes();
      const future = slots.find((t) => U.timeToMin(t) >= now);
      if (future) return future;
      // Рабочий день закончился — предлагаем ближайшее целое время
      const step = MK.DEFAULTS.slotStepMin || 30;
      return U.minToTime(Math.min(Math.ceil(now / step) * step, 23 * 60 + 30));
    }
    return slots[0] || workHours().start;
  }

  // ---------- Изменения (каждое — сразу в IndexedDB) ----------
  function upsertLocal(list, item) {
    const i = list.findIndex((x) => x.id === item.id);
    if (i >= 0) list[i] = item; else list.push(item);
  }

  async function saveClient(data) {
    const now = U.nowISO();
    const existing = data.id ? getClient(data.id) : null;
    const c = {
      ...(existing || {}),
      ...data,
      id: data.id || U.uid(),
      name: String(data.name ?? existing?.name ?? '').trim(),
      phone: U.normalizePhone(data.phone ?? existing?.phone ?? ''),
      instagram: U.normalizeInstagram(data.instagram ?? existing?.instagram ?? ''),
      telegram: U.normalizeTelegram(data.telegram ?? existing?.telegram ?? ''),
      birthday: data.birthday ?? existing?.birthday ?? '',
      notes: String(data.notes ?? existing?.notes ?? ''),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    await db.put('clients', c);
    upsertLocal(state.clients, c);
    emit();
    return c;
  }

  async function deleteClient(id) {
    const apptIds = appointmentsOfClient(id).map((a) => a.id);
    await db.removeMany('appointments', apptIds);
    await db.remove('clients', id);
    state.appointments = state.appointments.filter((a) => a.clientId !== id);
    state.clients = state.clients.filter((c) => c.id !== id);
    emit();
  }

  async function saveAppointment(data) {
    const now = U.nowISO();
    const existing = data.id ? getAppointment(data.id) : null;
    // Перенос записи (изменилась дата или время): отметка «Уведомлён» относилась к старому времени,
    // поэтому сбрасываем её, если вызвавший не передал notifiedAt явно (форма передаёт то, что выбрал пользователь).
    // Если передан тот же notifiedAt, что был сохранён, — это не явный выбор, тоже сбрасываем.
    const moved = !!existing && ((data.date !== undefined && data.date !== existing.date) ||
      (data.time !== undefined && data.time !== existing.time));
    const explicitNotified = data.notifiedAt !== undefined && !(moved && data.notifiedAt === (existing.notifiedAt || null));
    // Услуги: переданные явно, иначе прежние; serviceId приводится к id первой услуги (normalizeAppointment ниже)
    const services = cleanServiceLines(data.services !== undefined ? data.services : existing?.services);
    const a = normalizeAppointment({
      ...(existing || {}),
      ...data,
      services,
      id: data.id || U.uid(),
      price: Number(data.price ?? existing?.price) || 0,
      durationMin: Number(data.durationMin ?? existing?.durationMin) || 0,
      status: data.status || existing?.status || 'scheduled',
      masterId: data.masterId ?? existing?.masterId ?? null,
      notes: String(data.notes ?? existing?.notes ?? ''),
      // Когда клиента уведомили о записи (ISO-строка) или null — не зависит от статуса записи
      notifiedAt: (explicitNotified ? data.notifiedAt : (moved ? null : existing?.notifiedAt)) || null,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    }, getService);
    await db.put('appointments', a);
    upsertLocal(state.appointments, a);
    emit();
    return a;
  }

  async function setStatus(id, status) {
    const a = getAppointment(id);
    if (!a) return null;
    return saveAppointment({ ...a, status });
  }

  // Отметить / снять отметку «Клиент уведомлён»
  async function setNotified(id, on) {
    const a = getAppointment(id);
    if (!a) return null;
    if (!!a.notifiedAt === !!on) return a;
    return saveAppointment({ ...a, notifiedAt: on ? U.nowISO() : null });
  }

  async function deleteAppointment(id) {
    await db.remove('appointments', id);
    state.appointments = state.appointments.filter((a) => a.id !== id);
    emit();
  }

  async function saveService(data) {
    const now = U.nowISO();
    const existing = data.id ? getService(data.id) : null;
    const s = {
      ...(existing || {}),
      ...data,
      id: data.id || U.uid(),
      name: String(data.name ?? existing?.name ?? '').trim(),
      price: Number(data.price ?? existing?.price) || 0,
      durationMin: Number(data.durationMin ?? existing?.durationMin) || 60,
      active: data.active ?? existing?.active ?? true,
      order: data.order ?? existing?.order ?? state.services.length,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    await db.put('services', s);
    upsertLocal(state.services, s);
    emit();
    return s;
  }

  async function saveMaster(data) {
    const now = U.nowISO();
    const existing = data.id ? getMaster(data.id) : null;
    const m = {
      ...(existing || {}),
      ...data,
      id: data.id || U.uid(),
      name: String(data.name ?? existing?.name ?? '').trim(),
      active: data.active ?? existing?.active ?? true,
      order: data.order ?? existing?.order ?? state.masters.length,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    await db.put('masters', m);
    upsertLocal(state.masters, m);
    emit();
    return m;
  }

  async function saveSettings(patch, { silent = false } = {}) {
    const s = { ...state.settings, ...patch, id: 'main', updatedAt: U.nowISO() };
    await db.put('settings', s);
    state.settings = s;
    if (!silent) emit();
    return s;
  }

  // ---------- Массовые операции (копии, импорт) ----------
  async function replaceAllData(data) {
    await db.replaceAll(data);
    await load();
    await ensureDefaults();
    emit();
  }

  // Объединение: добавляем новое, обновляем, если в копии запись свежее (по updatedAt)
  async function mergeData(data) {
    const result = { added: 0, updated: 0 };
    for (const name of ['clients', 'services', 'masters', 'appointments']) {
      const incoming = Array.isArray(data[name]) ? data[name] : [];
      const current = new Map(state[name].map((x) => [x.id, x]));
      const toPut = [];
      incoming.forEach((item) => {
        if (!item || !item.id) return;
        const ex = current.get(item.id);
        if (!ex) { toPut.push(item); result.added++; }
        else if (String(item.updatedAt || '') > String(ex.updatedAt || '')) { toPut.push(item); result.updated++; }
      });
      await db.putMany(name, toPut);
    }
    if (data.settings && String(data.settings.updatedAt || '') > String(state.settings.updatedAt || '')) {
      const merged = {
        ...state.settings,
        ...data.settings,
        id: 'main',
        // Дату последней копии берём более позднюю из двух
        lastBackupAt: [state.settings.lastBackupAt, data.settings.lastBackupAt].filter(Boolean).sort().pop() || null,
      };
      await db.put('settings', merged);
    }
    await load();
    await ensureDefaults();
    emit();
    return result;
  }

  async function addBulk({ clients = [], appointments: apptsIn = [] }) {
    const appointments = apptsIn.map((a) => normalizeAppointment(a, getService));
    await db.putMany('clients', clients);
    await db.putMany('appointments', appointments);
    state.clients.push(...clients);
    state.appointments.push(...appointments);
    emit();
  }

  // ---------- Демо-данные из версии 1.0.0 (объекты с demo === true) ----------
  function demoCounts() {
    return {
      clients: state.clients.filter((c) => c.demo === true).length,
      appointments: state.appointments.filter((a) => a.demo === true).length,
    };
  }
  // Удаляются только объекты с demo === true; настоящие клиенты и записи не трогаем
  async function deleteDemo() {
    const cIds = state.clients.filter((c) => c.demo === true).map((c) => c.id);
    const aIds = state.appointments.filter((a) => a.demo === true).map((a) => a.id);
    await db.removeMany('appointments', aIds);
    await db.removeMany('clients', cIds);
    state.appointments = state.appointments.filter((a) => a.demo !== true);
    state.clients = state.clients.filter((c) => c.demo !== true);
    emit();
    return { clients: cIds.length, appointments: aIds.length };
  }

  async function clearAll() {
    await db.clearAll();
    state.clients = [];
    state.services = [];
    state.masters = [];
    state.appointments = [];
    state.settings = null;
    await ensureDefaults();
    emit();
  }

  MK.store = {
    state, STATUS, DISPLAY_STATUS, displayStatus,
    onChange, emit, load, ensureDefaults,
    getClient, getService, getMaster, getAppointment,
    cleanServiceLines, legacyServiceLines, normalizeAppointment, apptServices, lineName, serviceNames,
    sumServiceLines, revenueShares,
    appointmentsOn, appointmentsInRange, appointmentsOfClient, clientStats,
    activeServices, allServices, activeMasters, allMasters, hasMultipleMasters,
    isEmpty, searchClients, recentClients, findDuplicates,
    demoCounts, deleteDemo,
    findOverlaps, freeSlots, nextFreeSlot, workHours, remindDays, notifyTasks,
    saveClient, deleteClient, saveAppointment, setStatus, setNotified, deleteAppointment,
    saveService, saveMaster, saveSettings,
    replaceAllData, mergeData, addBulk, clearAll,
    get settings() { return state.settings; },
  };
})(window.MK = window.MK || {});

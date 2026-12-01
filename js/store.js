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

  // ---------- Загрузка и первый запуск ----------
  async function load() {
    const [clients, services, masters, appointments, settings] = await Promise.all(
      ['clients', 'services', 'masters', 'appointments', 'settings'].map((s) => db.getAll(s))
    );
    state.clients = clients;
    state.services = services;
    state.masters = masters;
    state.appointments = appointments;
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
      let lastVisit = null, firstVisit = null, lastServiceId = null;
      let upcoming = null;
      list.forEach((a) => {
        if (a.status === 'done') {
          visits++;
          spent += Number(a.price) || 0;
          if (!lastVisit || a.date > lastVisit) { lastVisit = a.date; lastServiceId = a.serviceId; }
          if (!firstVisit || a.date < firstVisit) firstVisit = a.date;
        } else if (a.status === 'cancelled') cancels++;
        else if (a.status === 'noshow') noshows++;
        else if (a.status === 'scheduled' && a.date >= today) {
          if (!upcoming || (a.date + a.time) < (upcoming.date + upcoming.time)) upcoming = a;
        }
      });
      if (!lastServiceId && list.length) lastServiceId = list[0].serviceId;
      // Время последней активности — для списка «последние клиенты»
      const lastActivity = list.reduce((m, a) => (a.createdAt > m ? a.createdAt : m), c.updatedAt || c.createdAt || '');
      stats.set(c.id, {
        visits, spent, cancels, noshows, lastVisit, firstVisit, lastServiceId, upcoming,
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
  const clientStats = (id) => idx().stats.get(id) || {
    visits: 0, spent: 0, cancels: 0, noshows: 0, lastVisit: null, firstVisit: null,
    lastServiceId: null, upcoming: null, avg: 0, daysSince: null, total: 0, lastActivity: '',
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
    const qIg = q.replace(/^@/, '');
    return state.clients.filter((c) => {
      if (U.lc(c.name).includes(q)) return true;
      if (qDigits.length >= 3 && U.phoneDigits(c.phone).includes(qDigits)) return true;
      if (c.instagram && qIg && c.instagram.includes(qIg)) return true;
      return false;
    });
  }

  function recentClients(limit = 8) {
    return [...state.clients]
      .sort((a, b) => clientStats(b.id).lastActivity.localeCompare(clientStats(a.id).lastActivity))
      .slice(0, limit);
  }

  // Поиск дубликатов по телефону и по нику Instagram
  function findDuplicates({ phone, instagram, excludeId }) {
    const p = U.normalizePhone(phone);
    const ig = U.normalizeInstagram(instagram);
    if (!p && !ig) return [];
    return state.clients.filter((c) => c.id !== excludeId && (
      (p && c.phone && c.phone === p) || (ig && c.instagram && c.instagram === ig)
    ));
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
    const D = MK.DEFAULTS;
    const step = D.slotStepMin || 30;
    const dayStart = U.timeToMin(D.workDayStart);
    const dayEnd = U.timeToMin(D.workDayEnd);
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
    return slots[0] || MK.DEFAULTS.workDayStart;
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
    const a = {
      ...(existing || {}),
      ...data,
      id: data.id || U.uid(),
      price: Number(data.price ?? existing?.price) || 0,
      durationMin: Number(data.durationMin ?? existing?.durationMin) || 0,
      status: data.status || existing?.status || 'scheduled',
      masterId: data.masterId ?? existing?.masterId ?? null,
      notes: String(data.notes ?? existing?.notes ?? ''),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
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

  // ---------- Массовые операции (копии, демо) ----------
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

  async function addBulk({ clients = [], appointments = [] }) {
    await db.putMany('clients', clients);
    await db.putMany('appointments', appointments);
    state.clients.push(...clients);
    state.appointments.push(...appointments);
    emit();
  }

  async function clearDemo() {
    const demoClientIds = new Set(state.clients.filter((c) => c.demo).map((c) => c.id));
    const apptIds = state.appointments.filter((a) => a.demo || demoClientIds.has(a.clientId)).map((a) => a.id);
    await db.removeMany('appointments', apptIds);
    await db.removeMany('clients', [...demoClientIds]);
    state.appointments = state.appointments.filter((a) => !apptIds.includes(a.id));
    state.clients = state.clients.filter((c) => !demoClientIds.has(c.id));
    emit();
    return { clients: demoClientIds.size, appointments: apptIds.length };
  }

  function demoCount() {
    return {
      clients: state.clients.filter((c) => c.demo).length,
      appointments: state.appointments.filter((a) => a.demo).length,
    };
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
    state, STATUS,
    onChange, emit, load, ensureDefaults,
    getClient, getService, getMaster, getAppointment,
    appointmentsOn, appointmentsOfClient, clientStats,
    activeServices, allServices, activeMasters, allMasters, hasMultipleMasters,
    isEmpty, searchClients, recentClients, findDuplicates,
    findOverlaps, freeSlots, nextFreeSlot,
    saveClient, deleteClient, saveAppointment, setStatus, deleteAppointment,
    saveService, saveMaster, saveSettings,
    replaceAllData, mergeData, addBulk, clearDemo, demoCount, clearAll,
    get settings() { return state.settings; },
  };
})(window.MK = window.MK || {});

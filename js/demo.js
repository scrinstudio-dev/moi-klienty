/*
 * Демо-данные: ~40 клиентов и ~300 записей за последние 12 месяцев + ближайшие 2 недели.
 * Всё помечается demo: true и удаляется кнопкой «Очистить демо», не трогая настоящие данные.
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;

  const FIRST_F = ['Анна', 'Мария', 'Елена', 'Ольга', 'Наталья', 'Ирина', 'Светлана', 'Татьяна', 'Юлия', 'Екатерина',
    'Дарья', 'Алина', 'Ксения', 'Виктория', 'Полина', 'Анастасия', 'Марина', 'Вера', 'Людмила', 'Софья',
    'Алёна', 'Кристина', 'Валерия', 'Евгения', 'Надежда', 'Галина', 'Яна', 'Диана', 'Олеся', 'Варвара'];
  const LAST_F = ['Иванова', 'Смирнова', 'Кузнецова', 'Попова', 'Соколова', 'Лебедева', 'Козлова', 'Новикова',
    'Морозова', 'Петрова', 'Волкова', 'Соловьёва', 'Васильева', 'Зайцева', 'Павлова', 'Семёнова', 'Голубева',
    'Виноградова', 'Богданова', 'Воробьёва'];
  const FIRST_M = ['Александр', 'Дмитрий', 'Максим', 'Сергей', 'Андрей', 'Алексей', 'Иван', 'Михаил'];
  const LAST_M = ['Иванов', 'Смирнов', 'Кузнецов', 'Попов', 'Соколов', 'Орлов', 'Фёдоров', 'Морозов'];
  const NOTES = ['', '', '', '', 'Аллергия на аммиак', 'Любит кофе без сахара', 'Предпочитает утро',
    'Чувствительная кожа головы', 'Приходит с дочкой', 'Всегда опаздывает на 10 минут', 'Короткие ногти, без дизайна'];

  function rnd(n) { return Math.floor(Math.random() * n); }
  function pick(arr) { return arr[rnd(arr.length)]; }
  function translit(s) {
    const map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k',
      л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch',
      ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
    return s.toLowerCase().split('').map((ch) => map[ch] ?? ch).join('');
  }

  function generate() {
    const services = S.activeServices();
    const masters = S.activeMasters();
    if (!services.length) throw new MK.UserError('Сначала добавьте хотя бы одну услугу в Настройках.');
    const now = U.nowISO();
    const today = U.todayYMD();
    const usedPhones = new Set(S.state.clients.map((c) => c.phone));

    // Клиенты
    const clients = [];
    for (let i = 0; i < 40; i++) {
      const male = i % 8 === 7;
      const first = male ? pick(FIRST_M) : pick(FIRST_F);
      const last = male ? pick(LAST_M) : pick(LAST_F);
      let phone;
      do { phone = '+79' + String(100000000 + rnd(899999999)); } while (usedPhones.has(phone));
      usedPhones.add(phone);
      const withIg = i % 3 === 0;
      const noPhone = i % 13 === 5 && withIg; // пара клиентов только с Instagram
      // У нескольких клиентов день рождения в ближайший месяц — чтобы список не был пустым
      let birthday = '';
      if (i % 4 === 0) {
        const year = 1970 + rnd(35);
        const soon = U.parseYMD(U.addDays(today, i < 12 ? 3 + i * 2 : rnd(365)));
        birthday = `${year}-${U.pad(soon.getMonth() + 1)}-${U.pad(Math.min(soon.getDate(), 28))}`;
      }
      const created = U.addDays(today, -(300 + rnd(65)));
      clients.push({
        id: U.uid(),
        name: `${first} ${last}`,
        phone: noPhone ? '' : phone,
        instagram: withIg ? `${translit(first)}.${translit(last)}${rnd(90) + 10}`.replace(/[^a-z0-9._]/g, '') : '',
        birthday,
        notes: pick(NOTES),
        createdAt: U.parseYMD(created).toISOString(),
        updatedAt: now,
        demo: true,
      });
    }

    // Записи. Чтобы не было наложений, занятые интервалы учитываем по каждому дню и мастеру,
    // а также уже существующие записи.
    const busy = new Map();
    const isFree = (date, masterId, start, dur) => {
      const key = date + '|' + (masterId || '');
      const list = busy.get(key) || [];
      const existing = S.findOverlaps({ date, time: U.minToTime(start), durationMin: dur, masterId });
      return !existing.length && !list.some(([s, e]) => start < e && s < start + dur);
    };
    const occupy = (date, masterId, start, dur) => {
      const key = date + '|' + (masterId || '');
      if (!busy.has(key)) busy.set(key, []);
      busy.get(key).push([start, start + dur]);
    };

    // «Постоянные» клиенты ходят чаще: веса выбора
    const weights = clients.map((c, i) => (i < 10 ? 6 : i < 25 ? 3 : 1));
    // Несколько клиентов «пропали» — последние визиты давно (для списка «Давно не приходили»)
    const lostIdx = new Set([30, 31, 32, 33, 34, 35]);
    const totalW = weights.reduce((a, b) => a + b, 0);
    const pickClient = () => {
      let r = Math.random() * totalW;
      for (let i = 0; i < clients.length; i++) { r -= weights[i]; if (r <= 0) return i; }
      return clients.length - 1;
    };

    const dayStart = U.timeToMin(MK.DEFAULTS.workDayStart);
    const dayEnd = U.timeToMin(MK.DEFAULTS.workDayEnd);
    const appointments = [];
    const makeAppt = (date, past) => {
      for (let tries = 0; tries < 12; tries++) {
        let ci = pickClient();
        if (lostIdx.has(ci) && U.daysBetween(date, today) < 90) continue;
        const service = pick(services);
        const master = masters.length ? pick(masters) : null;
        const dur = service.durationMin;
        const start = dayStart + rnd(Math.max(1, Math.floor((dayEnd - dayStart - dur) / 30))) * 30;
        if (!isFree(date, master && master.id, start, dur)) continue;
        occupy(date, master && master.id, start, dur);
        let status = 'scheduled';
        if (past) {
          const r = Math.random();
          status = r < 0.08 ? 'cancelled' : r < 0.13 ? 'noshow' : 'done';
        }
        // Цена иногда отличается от прайса (скидка/доплата)
        const price = Math.random() < 0.15 ? Math.round(service.price * (0.8 + Math.random() * 0.4) / 50) * 50 : service.price;
        const createdAt = U.parseYMD(U.addDays(date, -(1 + rnd(14)))).toISOString();
        appointments.push({
          id: U.uid(), clientId: clients[ci].id, serviceId: service.id, masterId: master ? master.id : null,
          date, time: U.minToTime(start), durationMin: dur, price, status,
          notes: Math.random() < 0.06 ? 'Демо: пожелание клиента' : '',
          createdAt, updatedAt: now, demo: true,
        });
        return;
      }
    };

    // Прошлые 12 месяцев: ~275 записей (в выходные и по понедельникам — меньше)
    for (let d = 365; d >= 1; d--) {
      const date = U.addDays(today, -d);
      const wd = U.weekdayIdx(date);
      const expected = wd === 0 ? 0.3 : wd >= 5 ? 1.1 : 0.75;
      let n = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
      while (n-- > 0) makeAppt(date, true);
    }
    // Сегодня и ближайшие 2 недели: ~25 запланированных
    for (let d = 0; d <= 14; d++) {
      const date = U.addDays(today, d);
      const n = d === 0 ? 3 : 1 + (Math.random() < 0.6 ? 1 : 0);
      for (let k = 0; k < n; k++) makeAppt(date, d === 0 && k === 0 ? true : false);
    }
    return { clients, appointments };
  }

  async function fill() {
    const data = generate();
    await S.addBulk(data);
    return { clients: data.clients.length, appointments: data.appointments.length };
  }

  MK.demo = { generate, fill };
})(window.MK = window.MK || {});

/*
 * Экран «Записи» (главный) и форма записи.
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const M = MK.messaging;
  const { esc } = U;

  const IG_ERROR = 'Ник Instagram может содержать только латинские буквы, цифры, точку и подчёркивание.';

  // Состояние экрана: выбранный день и режим «День / Неделя»
  const view = { date: U.todayYMD(), mode: 'day' };
  try {
    const m = sessionStorage.getItem('mk.apptMode');
    if (m === 'day' || m === 'week') view.mode = m;
  } catch (e) { /* хранилище сеанса недоступно — не страшно */ }

  function contactLine(c) {
    if (!c) return '';
    return [U.formatPhone(c.phone), c.instagram ? '@' + c.instagram : ''].filter(Boolean).join(' · ') || 'нет контактов';
  }

  function statusBadge(st) {
    return `<span class="badge badge-${esc(st)}">${esc(S.STATUS[st] || st)}</span>`;
  }

  // ---------- Карточка записи ----------
  function cardHTML(a, compact) {
    const c = S.getClient(a.clientId);
    const s = S.getService(a.serviceId);
    const m = a.masterId ? S.getMaster(a.masterId) : null;
    const end = U.minToTime(U.timeToMin(a.time) + (Number(a.durationMin) || 0));
    const sub = [s ? s.name : 'Услуга удалена', S.hasMultipleMasters() && m ? m.name : ''].filter(Boolean).join(' · ');
    const id = esc(a.id);

    let actions = '';
    if (!compact) {
      const statusBtns = a.status === 'scheduled'
        ? `<button type="button" class="btn btn-sm btn-done" data-act="status" data-status="done" data-id="${id}">✓ Пришёл</button>
           <button type="button" class="btn btn-sm" data-act="status" data-status="noshow" data-id="${id}">Не пришёл</button>
           <button type="button" class="btn btn-sm" data-act="status" data-status="cancelled" data-id="${id}">Отменить</button>`
        : `<button type="button" class="btn btn-sm" data-act="status" data-status="scheduled" data-id="${id}">↺ Вернуть в «Запланирована»</button>`;
      const contactBtns = c
        ? (c.phone ? `<a class="btn btn-sm btn-icon-text" href="${esc(M.telLink(c.phone))}">${M.ICONS.call}<span>Позвонить</span></a>` : '') +
          (c.phone || c.instagram ? `<button type="button" class="btn btn-sm btn-icon-text" data-act="write" data-id="${id}">${M.ICONS.write}<span>Написать</span></button>` : '')
        : '';
      actions = `<div class="appt-actions">${statusBtns}${contactBtns}</div>`;
    }

    return `
      <article class="appt appt-${esc(a.status)}${compact ? ' appt-compact' : ''}">
        <button type="button" class="appt-main" data-act="edit" data-id="${id}" aria-label="Изменить запись ${esc(a.time)}">
          <div class="appt-time"><b>${esc(a.time)}</b><small>${esc(end)}</small></div>
          <div class="appt-info">
            <div class="appt-client">${esc(c ? c.name : 'Клиент удалён')}</div>
            <div class="appt-sub">${esc(sub)}</div>
            ${a.notes ? `<div class="appt-note">${esc(a.notes)}</div>` : ''}
          </div>
          <div class="appt-side">
            <div class="appt-price">${esc(U.money(a.price))}</div>
            ${statusBadge(a.status)}
          </div>
        </button>
        ${actions}
      </article>`;
  }

  function summaryHTML(list) {
    if (!list.length) return '';
    const active = list.filter((a) => a.status !== 'cancelled' && a.status !== 'noshow');
    const planned = active.reduce((s, a) => s + (Number(a.price) || 0), 0);
    const done = list.filter((a) => a.status === 'done');
    const doneSum = done.reduce((s, a) => s + (Number(a.price) || 0), 0);
    return `<div class="day-summary">
      <span>${active.length} ${U.plural(active.length, ['запись', 'записи', 'записей'])} · ${esc(U.money(planned))}</span>
      ${done.length ? `<span class="muted">пришли ${done.length} · ${esc(U.money(doneSum))}</span>` : ''}
    </div>`;
  }

  // ---------- Отрисовка экрана ----------
  function render(root) {
    const today = U.todayYMD();
    const isWeek = view.mode === 'week';
    let title = '';
    let body = '';

    if (!isWeek) {
      const list = S.appointmentsOn(view.date);
      title = U.fmtDayTitle(view.date);
      body = summaryHTML(list) + (list.length
        ? `<div class="appt-list">${list.map((a) => cardHTML(a)).join('')}</div>`
        : `<div class="empty">
             <p>На этот день записей нет.</p>
             <button type="button" class="btn btn-primary" data-act="new">+ Записать клиента</button>
           </div>`);
    } else {
      const ws = U.weekStart(view.date);
      const we = U.addDays(ws, 6);
      title = `${U.fmtDate(ws, false)} – ${U.fmtDate(we)}`;
      let all = [];
      let days = '';
      for (let i = 0; i < 7; i++) {
        const d = U.addDays(ws, i);
        const list = S.appointmentsOn(d);
        all = all.concat(list);
        const active = list.filter((a) => a.status !== 'cancelled' && a.status !== 'noshow');
        const sum = active.reduce((s, a) => s + (Number(a.price) || 0), 0);
        days += `
          <section class="week-day${d === today ? ' is-today' : ''}">
            <button type="button" class="week-day-head" data-act="day" data-date="${d}">
              <span>${U.WD_SHORT[i]}, ${esc(U.fmtDate(d))}${d === today ? ' · сегодня' : ''}</span>
              <span class="muted">${active.length ? `${active.length} · ${esc(U.money(sum))}` : 'нет записей'}</span>
            </button>
            ${list.map((a) => cardHTML(a, true)).join('')}
          </section>`;
      }
      body = summaryHTML(all) + `<div class="week">${days}</div>`;
    }

    root.innerHTML = `
      <section class="toolbar">
        <div class="date-nav">
          <button type="button" class="icon-btn" data-act="prev" aria-label="${isWeek ? 'Предыдущая неделя' : 'Предыдущий день'}">
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <label class="date-label">
            <span>${esc(title)}</span>
            <input type="date" value="${esc(view.date)}" aria-label="Выбрать дату">
          </label>
          <button type="button" class="icon-btn" data-act="next" aria-label="${isWeek ? 'Следующая неделя' : 'Следующий день'}">
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
        <div class="toolbar-row">
          <button type="button" class="btn btn-sm" data-act="today" ${view.date === today ? 'disabled' : ''}>Сегодня</button>
          <div class="segmented" role="tablist">
            <button type="button" class="${!isWeek ? 'active' : ''}" data-act="mode" data-mode="day" aria-pressed="${!isWeek}">День</button>
            <button type="button" class="${isWeek ? 'active' : ''}" data-act="mode" data-mode="week" aria-pressed="${isWeek}">Неделя</button>
          </div>
        </div>
      </section>
      ${body}
      <button type="button" class="fab" data-act="new" aria-label="Новая запись">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>
        <span>Запись</span>
      </button>`;

    root.querySelector('.date-label input').addEventListener('change', (e) => {
      if (U.isYMD(e.target.value)) { view.date = e.target.value; MK.app.rerender(); }
    });

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !root.contains(b)) return;
      const id = b.dataset.id;
      switch (b.dataset.act) {
        case 'prev': view.date = U.addDays(view.date, isWeek ? -7 : -1); MK.app.rerender(); break;
        case 'next': view.date = U.addDays(view.date, isWeek ? 7 : 1); MK.app.rerender(); break;
        case 'today': view.date = today; MK.app.rerender(); break;
        case 'mode':
          view.mode = b.dataset.mode;
          try { sessionStorage.setItem('mk.apptMode', view.mode); } catch (err) { /* не важно */ }
          MK.app.rerender();
          break;
        case 'day': view.mode = 'day'; view.date = b.dataset.date; MK.app.rerender(); break;
        case 'new': openAppointmentForm({ date: view.date }); break;
        case 'edit': {
          const a = S.getAppointment(id);
          if (a) openAppointmentForm({ appt: a });
          break;
        }
        case 'status': {
          const st = b.dataset.status;
          b.disabled = true;
          S.setStatus(id, st).then(() => {
            const msg = { done: 'Отмечено: пришёл', noshow: 'Отмечено: не пришёл', cancelled: 'Запись отменена', scheduled: 'Запись снова запланирована' }[st];
            MK.ui.toast(msg, 'success', 2000);
          }).catch(MK.reportError);
          break;
        }
        case 'write': {
          const a = S.getAppointment(id);
          if (a) M.openWriteSheet(S.getClient(a.clientId), a);
          break;
        }
        default: break;
      }
    });
  }

  // ======================================================================
  // Форма записи: новая / редактирование / «Записать снова»
  // opts: { appt } | { clientId, serviceId, date }
  // ======================================================================
  function openAppointmentForm(opts = {}) {
    const editing = !!opts.appt;
    const a = opts.appt || {};
    const today = U.todayYMD();
    const masters = S.activeMasters();
    const multi = masters.length > 1;

    // Услуги для выбора: активные + архивная, если она уже стоит в редактируемой записи
    const services = S.activeServices();
    if (editing && a.serviceId && !services.some((s) => s.id === a.serviceId)) {
      const old = S.getService(a.serviceId);
      if (old) services.push(old);
    }
    const masterChoices = [...masters];
    if (editing && a.masterId && multi && !masterChoices.some((m) => m.id === a.masterId)) {
      const old = S.getMaster(a.masterId);
      if (old) masterChoices.push(old);
    }

    const f = {
      id: a.id || null,
      clientId: a.clientId || opts.clientId || null,
      newClient: false,
      newName: '',
      newPhone: '',
      newIg: '',
      serviceId: a.serviceId || null,
      masterId: a.masterId || (masters[0] ? masters[0].id : null),
      date: a.date || opts.date || today,
      time: a.time || '',
      durationMin: a.durationMin ?? null,
      price: a.price ?? null,
      status: a.status || 'scheduled',
      notes: a.notes || '',
    };
    if (f.clientId && !S.getClient(f.clientId)) f.clientId = null;

    function applyService(id) {
      const s = S.getService(id);
      if (!s) return;
      f.serviceId = s.id;
      f.price = s.price;
      f.durationMin = s.durationMin;
    }
    if (!editing) {
      const want = opts.serviceId || null;
      if (want && services.some((s) => s.id === want)) applyService(want);
      else if (services.length === 1) applyService(services[0].id);
    }
    if (f.durationMin == null) f.durationMin = 60;
    if (f.price == null) f.price = 0;
    let timeTouched = editing;
    if (!f.time) f.time = S.nextFreeSlot(f.date, f.durationMin, multi ? f.masterId : null);

    const wrap = document.createElement('div');
    wrap.className = 'form appt-form';
    wrap.innerHTML = `
      <section class="form-section">
        <div class="section-label">Клиент</div>
        <div data-part="client"></div>
      </section>
      <section class="form-section">
        <div class="section-label">Услуга</div>
        <div class="chips" data-part="services"></div>
      </section>
      ${multi ? `<section class="form-section">
        <div class="section-label">Мастер</div>
        <div class="chips" data-part="masters"></div>
      </section>` : ''}
      <section class="form-section">
        <div class="row-2">
          <label class="field"><span class="field-label">Дата</span>
            <input class="input" type="date" name="date" required></label>
          <label class="field"><span class="field-label">Время</span>
            <input class="input" type="time" name="time" step="300" required></label>
        </div>
        <div class="field-label">Свободное время</div>
        <div class="slots" data-part="slots"></div>
      </section>
      <div class="warning" data-part="warning" hidden></div>
      <section class="form-section">
        <div class="row-2">
          <label class="field"><span class="field-label">Цена, ${esc(MK.DEFAULTS.currency)}</span>
            <input class="input" type="number" name="price" inputmode="numeric" min="0" step="50"></label>
          <label class="field"><span class="field-label">Длительность, мин</span>
            <input class="input" type="number" name="duration" inputmode="numeric" min="5" step="5"></label>
        </div>
      </section>
      ${editing ? `<section class="form-section">
        <div class="section-label">Статус</div>
        <div class="segmented segmented-wrap" data-part="status">
          ${Object.keys(S.STATUS).map((k) => `<button type="button" data-act="set-status" data-status="${k}" class="${f.status === k ? 'active' : ''}">${esc(S.STATUS[k])}</button>`).join('')}
        </div>
      </section>` : ''}
      <label class="field"><span class="field-label">Заметка</span>
        <textarea class="input" name="notes" rows="2" placeholder="Например: пожелания клиента"></textarea></label>`;

    const part = (n) => wrap.querySelector(`[data-part="${n}"]`);
    const inp = (n) => wrap.querySelector(`[name="${n}"]`);
    inp('date').value = f.date;
    inp('time').value = f.time;
    inp('price').value = f.price;
    inp('duration').value = f.durationMin;
    inp('notes').value = f.notes;

    // ----- Клиент -----
    function renderClient() {
      const box = part('client');
      if (f.clientId) {
        const c = S.getClient(f.clientId);
        box.innerHTML = `
          <div class="picked-client">
            <div class="avatar">${esc(U.initials(c.name))}</div>
            <div class="grow"><b>${esc(c.name)}</b><div class="muted small">${esc(contactLine(c))}</div></div>
            ${editing ? `<button type="button" class="btn btn-sm" data-act="open-client">Карточка</button>` : ''}
            <button type="button" class="btn btn-sm" data-act="change-client">Изменить</button>
          </div>`;
      } else if (f.newClient) {
        box.innerHTML = `
          <div class="new-client">
            <label class="field"><span class="field-label">Имя *</span>
              <input class="input" name="nc-name" autocomplete="off" enterkeyhint="next"></label>
            <label class="field"><span class="field-label">Телефон</span>
              <input class="input" type="tel" name="nc-phone" inputmode="tel" autocomplete="off" placeholder="+7 900 123-45-67"></label>
            <label class="field"><span class="field-label">Instagram</span>
              <input class="input" name="nc-ig" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="@nick или ссылка"></label>
            <p class="hint">Достаточно имени и телефона или Instagram.</p>
            <button type="button" class="btn btn-link" data-act="pick-existing">← Выбрать из списка клиентов</button>
          </div>`;
        const n = inp('nc-name');
        const p = inp('nc-phone');
        const g = inp('nc-ig');
        n.value = f.newName; p.value = f.newPhone; g.value = f.newIg;
        n.addEventListener('input', () => { f.newName = n.value; });
        p.addEventListener('input', () => { f.newPhone = p.value; });
        g.addEventListener('input', () => { f.newIg = g.value; });
        setTimeout(() => n.focus(), 50);
      } else {
        box.innerHTML = `
          <input class="input" type="search" name="client-q" placeholder="Поиск: имя, телефон или Instagram" autocomplete="off" autocorrect="off" spellcheck="false">
          <div class="client-pick-list" data-part="client-results"></div>
          <button type="button" class="btn btn-secondary btn-block" data-act="new-client">+ Новый клиент</button>`;
        const q = inp('client-q');
        q.addEventListener('input', U.debounce(() => renderClientResults(q.value), 120));
        renderClientResults('');
      }
    }
    function renderClientResults(q) {
      const box = part('client-results');
      if (!box) return;
      const query = q.trim();
      const list = query ? S.searchClients(query).sort((x, y) => x.name.localeCompare(y.name, 'ru')).slice(0, 30) : S.recentClients(8);
      if (!list.length) {
        box.innerHTML = `<p class="muted small pad-s">${query ? 'Никого не нашли — добавьте нового клиента.' : 'Клиентов пока нет — добавьте первого.'}</p>`;
        return;
      }
      box.innerHTML = (query ? '' : '<div class="list-caption">Последние клиенты</div>') + list.map((c) => `
        <button type="button" class="client-pick" data-act="pick-client" data-id="${esc(c.id)}">
          <b>${esc(c.name)}</b><span class="muted small">${esc(contactLine(c))}</span>
        </button>`).join('');
    }

    // ----- Услуги и мастера -----
    function renderServices() {
      const box = part('services');
      if (!services.length) {
        box.innerHTML = '<p class="muted small">Нет активных услуг. Добавьте их во вкладке «Настройки».</p>';
        return;
      }
      box.innerHTML = services.map((s) => `
        <button type="button" class="chip${f.serviceId === s.id ? ' active' : ''}" data-act="service" data-id="${esc(s.id)}">
          <span>${esc(s.name)}${s.active === false ? ' (архив)' : ''}</span>
          <small>${esc(U.money(s.price))} · ${esc(s.durationMin)} мин</small>
        </button>`).join('');
    }
    function renderMasters() {
      const box = part('masters');
      if (!box) return;
      box.innerHTML = masterChoices.map((m) => `
        <button type="button" class="chip${f.masterId === m.id ? ' active' : ''}" data-act="master" data-id="${esc(m.id)}">
          <span>${esc(m.name)}${m.active === false ? ' (архив)' : ''}</span>
        </button>`).join('');
    }

    // ----- Время -----
    function renderSlots() {
      const box = part('slots');
      let slots = S.freeSlots(f.date, f.durationMin, multi ? f.masterId : null, f.id);
      if (f.date === today) {
        const now = U.nowMinutes();
        slots = slots.filter((t) => U.timeToMin(t) >= now || t === f.time);
      }
      box.innerHTML = slots.length
        ? slots.map((t) => `<button type="button" class="slot${t === f.time ? ' active' : ''}" data-act="slot" data-time="${t}">${t}</button>`).join('')
        : '<p class="muted small">Свободных окошек в рабочее время нет — укажите время вручную в поле «Время».</p>';
    }
    function updateWarning() {
      const box = part('warning');
      const ov = S.findOverlaps({
        date: f.date, time: f.time, durationMin: f.durationMin,
        masterId: multi ? f.masterId : null, excludeId: f.id,
      });
      if (!ov.length) { box.hidden = true; box.textContent = ''; return; }
      const items = ov.map((o) => {
        const c = S.getClient(o.clientId);
        const s = S.getService(o.serviceId);
        return `${o.time} — ${c ? c.name : 'клиент'}${s ? ' (' + s.name + ')' : ''}`;
      });
      box.hidden = false;
      box.innerHTML = `<b>Пересечение по времени:</b> ${esc(items.join('; '))}.<br>Сохранить всё равно можно.`;
    }
    function refreshTime(autoPick) {
      if (autoPick && !timeTouched) {
        f.time = S.nextFreeSlot(f.date, f.durationMin, multi ? f.masterId : null);
        inp('time').value = f.time;
      }
      renderSlots();
      updateWarning();
    }

    renderClient();
    renderServices();
    renderMasters();
    refreshTime(false);

    // ----- События -----
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      switch (b.dataset.act) {
        case 'pick-client': {
          f.clientId = b.dataset.id;
          f.newClient = false;
          // Для новой записи без выбранной услуги подставляем последнюю услугу клиента
          if (!editing && !f.serviceId) {
            const last = S.clientStats(f.clientId).lastServiceId;
            if (last && services.some((s) => s.id === last)) {
              applyService(last);
              inp('price').value = f.price;
              inp('duration').value = f.durationMin;
              renderServices();
              refreshTime(true);
            }
          }
          renderClient();
          break;
        }
        case 'change-client':
          f.clientId = null;
          renderClient();
          break;
        case 'open-client':
          if (f.clientId) MK.openClientCard(f.clientId);
          break;
        case 'new-client': {
          const q = (inp('client-q') && inp('client-q').value.trim()) || '';
          if (q && !f.newName && !f.newPhone) {
            if (/^[\d+\s()-]{5,}$/.test(q)) f.newPhone = q;
            else if (q.startsWith('@')) f.newIg = q;
            else f.newName = q;
          }
          f.newClient = true;
          renderClient();
          break;
        }
        case 'pick-existing':
          f.newClient = false;
          renderClient();
          break;
        case 'service':
          applyService(b.dataset.id);
          inp('price').value = f.price;
          inp('duration').value = f.durationMin;
          renderServices();
          refreshTime(true);
          break;
        case 'master':
          f.masterId = b.dataset.id;
          renderMasters();
          refreshTime(true);
          break;
        case 'slot':
          f.time = b.dataset.time;
          timeTouched = true;
          inp('time').value = f.time;
          renderSlots();
          updateWarning();
          break;
        case 'set-status':
          f.status = b.dataset.status;
          part('status').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
          break;
        default: break;
      }
    });
    inp('date').addEventListener('change', () => {
      if (!U.isYMD(inp('date').value)) return;
      f.date = inp('date').value;
      refreshTime(true);
    });
    inp('time').addEventListener('change', () => {
      if (!/^\d{2}:\d{2}/.test(inp('time').value)) return;
      f.time = inp('time').value.slice(0, 5);
      timeTouched = true;
      renderSlots();
      updateWarning();
    });
    inp('duration').addEventListener('input', () => {
      const v = U.toInt(inp('duration').value, 0);
      if (v > 0) { f.durationMin = v; renderSlots(); updateWarning(); }
    });

    // ----- Сохранение -----
    async function save() {
      f.date = inp('date').value;
      f.time = (inp('time').value || '').slice(0, 5);
      f.price = Math.max(0, U.toInt(inp('price').value, 0));
      f.durationMin = U.toInt(inp('duration').value, 0);
      f.notes = inp('notes').value.trim();

      if (!f.clientId && !f.newClient) {
        MK.ui.toast('Выберите клиента из списка или нажмите «Новый клиент».', 'error');
        return false;
      }
      if (!f.serviceId) {
        MK.ui.toast('Выберите услугу.', 'error');
        return false;
      }
      if (!U.isYMD(f.date)) {
        MK.ui.toast('Укажите дату.', 'error');
        return false;
      }
      if (!/^\d{2}:\d{2}$/.test(f.time)) {
        MK.ui.toast('Укажите время.', 'error');
        return false;
      }
      if (f.durationMin <= 0) {
        const s = S.getService(f.serviceId);
        f.durationMin = s ? s.durationMin : 60;
      }

      let clientId = f.clientId;
      if (!clientId) {
        const name = f.newName.trim();
        if (!name) {
          MK.ui.toast('Введите имя нового клиента.', 'error');
          return false;
        }
        const phone = U.normalizePhone(f.newPhone);
        const ig = U.normalizeInstagram(f.newIg);
        if (ig && !U.isInstagramValid(ig)) {
          MK.ui.toast(IG_ERROR, 'error');
          return false;
        }
        const dups = S.findDuplicates({ phone, instagram: ig });
        if (dups.length) {
          const d = dups[0];
          const choice = await MK.ui.choose({
            title: 'Такой клиент уже есть',
            message: `${d.name} (${contactLine(d)}). Записать этого клиента?`,
            options: [
              { label: 'Да, записать его', value: 'use', cls: 'primary' },
              { label: 'Нет, создать нового', value: 'new' },
              { label: 'Отмена', value: null, cls: 'ghost' },
            ],
          });
          if (!choice) return false;
          if (choice === 'use') clientId = d.id;
        }
        if (!clientId) {
          const c = await S.saveClient({ name, phone, instagram: ig, birthday: '', notes: '' });
          clientId = c.id;
          if (!phone && !ig) {
            MK.ui.toast('Клиент сохранён без телефона и Instagram — написать ему из приложения не получится.', 'info', 5000);
          } else if (phone && !U.isPhoneComplete(phone)) {
            MK.ui.toast('Проверьте телефон клиента: номер похож на неполный.', 'info', 5000);
          }
        }
      }

      await S.saveAppointment({
        id: f.id || undefined,
        clientId,
        serviceId: f.serviceId,
        masterId: f.masterId || null,
        date: f.date,
        time: f.time,
        durationMin: f.durationMin,
        price: f.price,
        status: f.status,
        notes: f.notes,
      });
      if (!editing) view.date = f.date;
      MK.ui.toast(editing ? 'Запись обновлена' : 'Запись добавлена', 'success', 2000);
      return true;
    }

    const actions = [];
    if (editing) {
      actions.push({
        label: 'Удалить', cls: 'danger-outline',
        onClick: async () => {
          const ok = await MK.ui.confirmDialog({
            title: 'Удалить запись?',
            message: 'Запись будет удалена насовсем. Если клиент просто не придёт — лучше нажать «Отменить» или «Не пришёл».',
            ok: 'Удалить', danger: true,
          });
          if (!ok) return false;
          await S.deleteAppointment(f.id);
          MK.ui.toast('Запись удалена', 'success', 2000);
          return true;
        },
      });
    }
    actions.push({ label: 'Сохранить', cls: 'primary', onClick: save });

    MK.ui.openModal({
      title: editing ? 'Запись' : 'Новая запись',
      content: wrap,
      actions,
      className: 'modal-form',
    });
  }

  MK.views = MK.views || {};
  MK.views.appointments = { render, state: view };
  MK.openAppointmentForm = openAppointmentForm;
})(window.MK = window.MK || {});

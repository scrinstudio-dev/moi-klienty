/*
 * Экран «Записи» (главный) и форма записи.
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const M = MK.messaging;
  const { esc } = U;

  // Состояние экрана: выбранный день, вид «День / Неделя / Месяц»; свёрнут ли блок задач;
  // anim — направление короткой анимации календаря после листания ('next' | 'prev')
  const MODES = ['day', 'week', 'month'];
  const view = { date: U.todayYMD(), mode: 'day', tasksCollapsed: false, anim: '' };
  try {
    // Вид запоминаем между запусками (localStorage), а свёрнутость задач — только на сеанс
    const m = localStorage.getItem('mk.apptMode');
    if (MODES.includes(m)) view.mode = m;
  } catch (e) { /* хранилище недоступно — не страшно */ }
  try {
    view.tasksCollapsed = sessionStorage.getItem('mk.tasksCollapsed') === '1';
  } catch (e) { /* хранилище сеанса недоступно — не страшно */ }

  // До этого момента касания по календарю не считаются нажатием (сразу после свайпа)
  let swipeGuardUntil = 0;

  const contactLine = M.contactLine;

  // st — статус для показа (S.displayStatus): scheduled | waiting | unmarked | done | noshow | cancelled
  function statusBadge(st) {
    return `<span class="badge badge-${esc(st)}">${esc(S.DISPLAY_STATUS[st] || st)}</span>`;
  }

  // Плашка текущего статуса (вместо кнопок) у отмеченной записи — показывает, что уже выбрано
  const STATE_LABEL = { done: '✓ Пришёл', noshow: '✕ Не пришёл', cancelled: 'Отменена' };

  // Отметку «уведомлён» показываем у запланированных записей (и у остальных — если клиента уже уведомили)
  function showsNotify(a) {
    return a.status === 'scheduled' || !!a.notifiedAt;
  }
  function notifyPill(a) {
    const on = !!a.notifiedAt;
    const title = on ? `Уведомлён ${U.fmtDateTime(a.notifiedAt)}. Нажмите, чтобы снять отметку` : 'Нажмите, когда сообщите клиенту о записи';
    return `<button type="button" class="notify-pill ${on ? 'is-on' : 'is-off'}" data-act="notify" data-id="${esc(a.id)}" aria-pressed="${on}" title="${esc(title)}">${on ? '✓ Уведомлён' : '🔔 Не уведомлён'}</button>`;
  }

  // ---------- Карточка записи ----------
  function cardHTML(a, compact, now = new Date()) {
    const c = S.getClient(a.clientId);
    const m = a.masterId ? S.getMaster(a.masterId) : null;
    const end = U.minToTime(U.timeToMin(a.time) + (Number(a.durationMin) || 0));
    const sub = [S.serviceNames(a), S.hasMultipleMasters() && m ? m.name : ''].filter(Boolean).join(' · ');
    const id = esc(a.id);
    const ds = S.displayStatus(a, now);

    let actions = '';
    if (!compact) {
      // Пока клиент не отмечен — «Пришёл» янтарная (действие, а не состояние);
      // у отмеченной записи — плашка выбранного статуса цветом статуса и кнопка «Вернуть»
      const statusBtns = a.status === 'scheduled'
        ? `<button type="button" class="btn btn-sm btn-arrive" data-act="status" data-status="done" data-id="${id}">✓ Пришёл</button>
           <button type="button" class="btn btn-sm" data-act="status" data-status="noshow" data-id="${id}">Не пришёл</button>
           <button type="button" class="btn btn-sm" data-act="status" data-status="cancelled" data-id="${id}">Отменить</button>`
        : `<span class="btn btn-sm btn-state btn-state-${esc(a.status)}" role="status">${esc(STATE_LABEL[a.status] || S.STATUS[a.status] || a.status)}</span>
           <button type="button" class="btn btn-sm" data-act="status" data-status="scheduled" data-id="${id}" aria-label="Вернуть в «Запланирована»" title="Вернуть в «Запланирована»">↺ Вернуть</button>`;
      const contactBtns = c
        ? (c.phone ? `<a class="btn btn-sm btn-icon-text" href="${esc(M.telLink(c.phone))}">${M.ICONS.call}<span>Позвонить</span></a>` : '') +
          (M.hasContact(c) ? `<button type="button" class="btn btn-sm btn-icon-text" data-act="write" data-id="${id}">${M.ICONS.write}<span>Написать</span></button>` : '')
        : '';
      actions = `
        <div class="appt-notify-row">
          ${showsNotify(a) ? notifyPill(a) : '<span></span>'}
          <button type="button" class="btn btn-sm btn-more" data-act="menu" data-id="${id}" aria-label="Действия с записью">⋯</button>
        </div>
        <div class="appt-actions">${statusBtns}${contactBtns}</div>`;
    }
    const compactNotify = compact && a.status === 'scheduled'
      ? (a.notifiedAt
        ? '<span class="notify-mini is-on" title="Уведомлён">✓🔔</span>'
        : '<span class="notify-mini is-off" title="Не уведомлён">🔔</span>')
      : '';

    return `
      <article class="appt appt-${esc(ds)}${compact ? ' appt-compact' : ''}">
        <button type="button" class="appt-main" data-act="edit" data-id="${id}" aria-label="Изменить запись ${esc(a.time)}">
          <div class="appt-time"><b>${esc(a.time)}</b><small>${esc(end)}</small></div>
          <div class="appt-info">
            <div class="appt-client">${esc(c ? c.name : 'Клиент удалён')}</div>
            <div class="appt-sub">${esc(sub)}</div>
            ${a.notes ? `<div class="appt-note">${esc(a.notes)}</div>` : ''}
          </div>
          <div class="appt-side">
            <div class="appt-price">${esc(U.money(a.price))}</div>
            ${statusBadge(ds)}
            ${compactNotify}
          </div>
        </button>
        ${actions}
      </article>`;
  }

  // ---------- Задачи «уведомить клиентов» ----------
  function whenLabel(a) {
    const diff = U.daysBetween(U.todayYMD(), a.date);
    const day = diff === 0 ? 'Сегодня' : diff === 1 ? 'Завтра' : `${U.WD_SHORT[U.weekdayIdx(a.date)]}, ${U.fmtDate(a.date)}`;
    return `${day}, ${a.time}`;
  }

  function taskHTML(a) {
    const c = S.getClient(a.clientId);
    const m = a.masterId && S.hasMultipleMasters() ? S.getMaster(a.masterId) : null;
    const id = esc(a.id);
    const sub = [S.serviceNames(a), m ? m.name : ''].filter(Boolean).join(' · ');
    return `
      <div class="task">
        <div class="task-head">
          <div class="task-when">${esc(whenLabel(a))}</div>
          <button type="button" class="task-client link-like" data-act="task-client" data-id="${esc(a.clientId)}">
            <b>${esc(c ? c.name : 'Клиент удалён')}</b>
            <span class="muted small">${esc(sub)}</span>
          </button>
        </div>
        ${c ? M.contactButtonsHTML(c, M.messageFor(c, a), { notifyId: a.id }) : ''}
        <div class="task-foot">
          <button type="button" class="btn btn-secondary btn-icon-text" data-act="calendar" data-id="${id}">${M.ICONS.cal}<span>В календарь</span></button>
          <button type="button" class="btn btn-done btn-task-done" data-act="task-done" data-id="${id}">Уведомлён ✓</button>
        </div>
      </div>`;
  }

  function tasksHTML() {
    const { tasks, upcoming } = S.notifyTasks();
    if (!upcoming.length) return ''; // на эти дни записей нет — блок не нужен
    if (!tasks.length) {
      return '<div class="tasks tasks-ok" role="status">Все клиенты уведомлены ✓</div>';
    }
    const days = S.remindDays();
    const range = days === 0 ? 'на сегодня' : days === 1 ? 'на сегодня и завтра' : `на ${days + 1} ${U.plural(days + 1, ['день', 'дня', 'дней'])}`;
    const open = !view.tasksCollapsed;
    return `
      <section class="tasks${open ? '' : ' is-collapsed'}" aria-label="Задачи: уведомить клиентов">
        <button type="button" class="tasks-head" data-act="tasks-toggle" aria-expanded="${open}">
          <span class="tasks-title">🔔 Уведомить клиентов <span class="muted small">${esc(range)}</span></span>
          <span class="tasks-count">${tasks.length}</span>
          <span class="tasks-chev" aria-hidden="true">${open ? '▴' : '▾'}</span>
        </button>
        ${open ? `<div class="tasks-list">${tasks.map(taskHTML).join('')}</div>` : ''}
      </section>`;
  }

  // Меню «⋯» у записи. Действия вызываются синхронно в нажатии — так iPhone откроет календарь.
  function openApptMenu(a) {
    const c = S.getClient(a.clientId);
    const actions = [
      { label: '📅 ' + MK.calendar.buttonLabel(), cls: 'primary', onClick: () => { MK.calendar.addToCalendar(a); } },
      {
        label: a.notifiedAt ? 'Снять отметку «Уведомлён»' : '✓ Отметить: клиент уведомлён',
        cls: 'secondary',
        onClick: () => { S.setNotified(a.id, !a.notifiedAt).catch(MK.reportError); },
      },
    ];
    if (c && M.hasContact(c)) actions.push({ label: 'Написать клиенту', cls: 'secondary', onClick: () => { setTimeout(() => M.openWriteSheet(c, a), 0); } });
    actions.push({ label: 'Изменить запись', cls: 'secondary', onClick: () => { setTimeout(() => openAppointmentForm({ appt: a }), 0); } });
    actions.push({ label: 'Закрыть', cls: 'ghost' });
    MK.ui.openModal({
      title: `${U.fmtDate(a.date)}, ${a.time} — ${c ? c.name : 'клиент'}`,
      className: 'modal-small modal-choice',
      dismissible: true,
      actions,
    });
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

  // ---------- Календарь: виды «Неделя» и «Месяц» ----------
  const DOT_ORDER = ['waiting', 'unmarked', 'scheduled', 'done', 'noshow', 'cancelled'];
  const isActive = (a) => a.status !== 'cancelled' && a.status !== 'noshow';
  const sumOf = (list) => list.filter(isActive).reduce((s, a) => s + (Number(a.price) || 0), 0);

  // До трёх точек под числом — по статусам записей дня (цвет статуса)
  function dotsHTML(list, now) {
    const set = new Set(list.map((a) => S.displayStatus(a, now)));
    return DOT_ORDER.filter((s) => set.has(s)).slice(0, 3).map((s) => `<i class="cal-dot st-${s}"></i>`).join('');
  }

  function dayCellHTML(d, list, today, other, now) {
    const sel = d === view.date;
    const cls = ['cal-day', d === today ? 'is-today' : '', sel ? 'is-selected' : '', other ? 'is-other' : ''].filter(Boolean).join(' ');
    const label = `${U.WD_FULL[U.weekdayIdx(d)]}, ${U.fmtDate(d)}${d === today ? ', сегодня' : ''}: ` +
      (list.length ? `записей ${list.length}` : 'записей нет');
    return `<button type="button" class="${cls}" data-act="pick" data-date="${d}" aria-pressed="${sel}" aria-label="${esc(label)}">
        <span class="cal-num">${U.parseYMD(d).getDate()}</span>
        <span class="cal-dots" aria-hidden="true">${dotsHTML(list, now)}</span>
      </button>`;
  }

  // Первый и последний день месяца выбранной даты
  function monthBounds(ymd) {
    const p = U.parseYMD(ymd);
    return {
      first: U.toYMD(new Date(p.getFullYear(), p.getMonth(), 1)),
      last: U.toYMD(new Date(p.getFullYear(), p.getMonth() + 1, 0)),
    };
  }

  function calendarHTML(isMonth, today, now) {
    let from;
    let to;
    if (isMonth) {
      const mb = monthBounds(view.date);
      from = U.weekStart(mb.first);
      to = U.addDays(U.weekStart(mb.last), 6); // 4–6 недель целиком
    } else {
      from = U.weekStart(view.date);
      to = U.addDays(from, 6);
    }
    const byDate = S.appointmentsInRange(from, to); // один проход по записям вместо запроса на каждый день
    const month = view.date.slice(0, 7);
    let cells = '';
    for (let d = from; d <= to; d = U.addDays(d, 1)) {
      cells += dayCellHTML(d, byDate.get(d) || [], today, isMonth && d.slice(0, 7) !== month, now);
    }
    const anim = view.anim ? ` cal-anim-${view.anim}` : '';
    return `
      <section class="cal cal-${isMonth ? 'month' : 'week'}" aria-label="Календарь. Листайте влево или вправо">
        <div class="cal-wd" aria-hidden="true">${U.WD_SHORT.map((w, i) => `<span${i >= 5 ? ' class="is-weekend"' : ''}>${w}</span>`).join('')}</div>
        <div class="cal-grid${anim}">${cells}</div>
      </section>`;
  }

  // Список записей выбранного дня под календарём
  function dayListHTML(today, now) {
    const d = view.date;
    const list = S.appointmentsOn(d);
    const diff = U.daysBetween(today, d);
    const rel = diff === 0 ? 'Сегодня, ' : diff === 1 ? 'Завтра, ' : diff === -1 ? 'Вчера, ' : '';
    const title = `${rel}${U.WD_SHORT[U.weekdayIdx(d)]}, ${U.fmtDate(d)}`;
    const meta = list.length ? ` · записей: ${list.length} · ${U.money(sumOf(list))}` : '';
    const head = `<h2 class="cal-list-title">${esc(title)}<span class="muted">${esc(meta)}</span></h2>`;
    if (!list.length) {
      return `${head}
        <div class="cal-empty">
          <p>Записей нет</p>
          <button type="button" class="btn btn-primary" data-act="new">+ Запись</button>
        </div>`;
    }
    const multi = S.hasMultipleMasters();
    const rows = list.map((a) => {
      const c = S.getClient(a.clientId);
      const m = multi && a.masterId ? S.getMaster(a.masterId) : null;
      const ds = S.displayStatus(a, now);
      const sub = [S.serviceNames(a), m ? m.name : ''].filter(Boolean).join(' · ');
      const mini = a.status === 'scheduled'
        ? (a.notifiedAt
          ? '<span class="notify-mini is-on" title="Уведомлён">✓🔔</span>'
          : '<span class="notify-mini is-off" title="Не уведомлён">🔔</span>')
        : '';
      return `
        <button type="button" class="cal-row st-${esc(ds)}" data-act="row" data-id="${esc(a.id)}"
          aria-label="${esc(`${a.time}, ${c ? c.name : 'клиент удалён'}, ${S.DISPLAY_STATUS[ds] || ''}`)}">
          <span class="cal-row-time"><b>${esc(a.time)}</b><small>${esc(U.fmtDuration(a.durationMin))}</small></span>
          <span class="cal-row-info">
            <span class="cal-row-client">${esc(c ? c.name : 'Клиент удалён')}</span>
            <span class="cal-row-sub">${esc(sub)}</span>
            <span class="cal-row-price">${esc(U.money(a.price))}</span>
          </span>
          <span class="cal-row-side">${statusBadge(ds)}${mini}</span>
        </button>`;
    }).join('');
    return `${head}<div class="cal-rows">${rows}</div>`;
  }

  // Строка списка: окно с той же карточкой и кнопками, что в виде «День»
  function openApptSheet(a) {
    const box = document.createElement('div');
    box.className = 'appt-sheet';
    box.innerHTML = cardHTML(a);
    const modal = MK.ui.openModal({
      title: `${U.WD_SHORT[U.weekdayIdx(a.date)]}, ${U.fmtDate(a.date)}, ${a.time}`,
      content: box,
      className: 'modal-small',
      dismissible: true,
      actions: [
        { label: '📅 ' + MK.calendar.buttonLabel(), cls: 'secondary', onClick: () => { MK.calendar.addToCalendar(a); } },
        { label: 'Изменить', cls: 'primary', onClick: () => { setTimeout(() => openAppointmentForm({ appt: a }), 0); } },
      ],
    });
    // Любое действие в карточке закрывает окно (экран под ним перерисуется) и выполняется как в виде «День»
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !box.contains(b)) return;
      modal.close();
      // «В календарь» — синхронно в нажатии (iPhone требует нажатия пользователя); остальное — следующим тактом,
      // чтобы новое окно открывалось уже после закрытия этого
      if (b.dataset.act === 'calendar') handleAct(b);
      else setTimeout(() => handleAct(b), 0);
    });
  }

  // Листание: dir = 1 — вперёд, −1 — назад (день / неделя / месяц — по текущему виду)
  function shift(dir) {
    if (view.mode === 'day') {
      view.date = U.addDays(view.date, dir);
    } else if (view.mode === 'week') {
      view.date = U.addDays(view.date, 7 * dir); // тот же день недели
      view.anim = dir > 0 ? 'next' : 'prev';
    } else {
      const p = U.parseYMD(view.date);
      const first = U.toYMD(new Date(p.getFullYear(), p.getMonth() + dir, 1));
      const today = U.todayYMD();
      view.date = first.slice(0, 7) === today.slice(0, 7) ? today : first; // 1-е число или сегодня
      view.anim = dir > 0 ? 'next' : 'prev';
    }
    MK.app.rerender();
  }

  // Свайп влево/вправо по календарю. Вертикальную прокрутку не трогаем (touch-action: pan-y в CSS):
  // листаем, только если сдвиг по горизонтали ≥ 50px и больше вертикального
  function bindSwipe(el) {
    const grid = el.querySelector('.cal-grid');
    const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    let st = null;
    const reset = () => { grid.style.transition = ''; grid.style.transform = ''; };
    el.addEventListener('pointerdown', (e) => {
      if (MK.ui.topModal() || (e.pointerType === 'mouse' && e.button !== 0)) { st = null; return; }
      st = { id: e.pointerId, x: e.clientX, y: e.clientY, lock: false };
    });
    el.addEventListener('pointermove', (e) => {
      if (!st || e.pointerId !== st.id) return;
      const dx = e.clientX - st.x;
      const dy = e.clientY - st.y;
      if (!st.lock) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          st.lock = true;
          try { el.setPointerCapture(e.pointerId); } catch (err) { /* не важно */ }
        } else if (Math.abs(dy) > 10) {
          st = null; // вертикальная прокрутка
          return;
        }
      }
      if (st.lock && !reduce) {
        grid.style.transition = 'none';
        grid.style.transform = `translateX(${Math.round(dx * 0.5)}px)`;
      }
    });
    const end = (e) => {
      if (!st || e.pointerId !== st.id) return;
      const s = st;
      st = null;
      if (!s.lock) return;
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      swipeGuardUntil = Date.now() + 400; // касание после свайпа — не выбор дня
      if (e.type === 'pointerup' && Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) && !MK.ui.topModal()) {
        shift(dx < 0 ? 1 : -1);
      } else {
        reset();
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  // ---------- Нажатия на экране (и в окне записи из списка календаря) ----------
  function handleAct(b) {
    const id = b.dataset.id;
    const today = U.todayYMD();
    switch (b.dataset.act) {
      case 'prev': shift(-1); break;
      case 'next': shift(1); break;
      case 'today': {
        // Анимация — только если сменилась неделя / месяц
        const period = (d) => (view.mode === 'week' ? U.weekStart(d) : d.slice(0, 7));
        if (view.mode !== 'day' && period(view.date) !== period(today)) view.anim = today > view.date ? 'next' : 'prev';
        view.date = today;
        MK.app.rerender();
        break;
      }
      case 'mode':
        if (!MODES.includes(b.dataset.mode)) break;
        view.mode = b.dataset.mode;
        try { localStorage.setItem('mk.apptMode', view.mode); } catch (err) { /* не важно */ }
        MK.app.rerender();
        break;
      case 'pick': {
        if (Date.now() < swipeGuardUntil) break;
        const d = b.dataset.date;
        if (!U.isYMD(d) || d === view.date) break;
        if (view.mode === 'month' && d.slice(0, 7) !== view.date.slice(0, 7)) view.anim = d > view.date ? 'next' : 'prev';
        view.date = d;
        MK.app.rerender();
        break;
      }
      case 'row': {
        const a = S.getAppointment(id);
        if (a) openApptSheet(a);
        break;
      }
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
      case 'notify': {
        const a = S.getAppointment(id);
        if (!a) break;
        b.disabled = true;
        S.setNotified(id, !a.notifiedAt).then(() => {
          MK.ui.toast(a.notifiedAt ? 'Отметка «Уведомлён» снята' : 'Отмечено: клиент уведомлён', 'success', 2000);
        }).catch(MK.reportError);
        break;
      }
      case 'menu': {
        const a = S.getAppointment(id);
        if (a) openApptMenu(a);
        break;
      }
      case 'calendar': {
        // Синхронно в нажатии — иначе iPhone не покажет окно календаря
        const a = S.getAppointment(id);
        if (a) MK.calendar.addToCalendar(a);
        break;
      }
      case 'tasks-toggle':
        view.tasksCollapsed = !view.tasksCollapsed;
        try { sessionStorage.setItem('mk.tasksCollapsed', view.tasksCollapsed ? '1' : '0'); } catch (err) { /* не важно */ }
        MK.app.rerender();
        break;
      case 'task-done':
        b.disabled = true;
        M.markNotified(id);
        break;
      case 'task-client':
        MK.openClientCard(id);
        break;
      default: break;
    }
  }

  // ---------- Отрисовка экрана ----------
  const NAV_LABELS = {
    day: ['Предыдущий день', 'Следующий день'],
    week: ['Предыдущая неделя', 'Следующая неделя'],
    month: ['Предыдущий месяц', 'Следующий месяц'],
  };

  function render(root) {
    const today = U.todayYMD();
    const now = new Date();
    const mode = view.mode;
    let title = '';
    let body = '';

    if (mode === 'day') {
      // Вид «День» — как раньше
      const list = S.appointmentsOn(view.date);
      title = U.fmtDayTitle(view.date);
      body = summaryHTML(list) + (list.length
        ? `<div class="appt-list">${list.map((a) => cardHTML(a, false, now)).join('')}</div>`
        : `<div class="empty">
             <p>На этот день записей нет.</p>
             <button type="button" class="btn btn-primary" data-act="new">+ Записать клиента</button>
           </div>`);
    } else if (mode === 'week') {
      const ws = U.weekStart(view.date);
      title = `${U.fmtDate(ws)} – ${U.fmtDate(U.addDays(ws, 6))}`;
      body = calendarHTML(false, today, now) + dayListHTML(today, now);
    } else {
      const p = U.parseYMD(view.date);
      title = `${U.MONTHS_NOM[p.getMonth()]} ${p.getFullYear()}`;
      body = calendarHTML(true, today, now) + dayListHTML(today, now);
    }
    view.anim = '';
    const nav = NAV_LABELS[mode];
    const seg = (m, label) => `<button type="button" class="${mode === m ? 'active' : ''}" data-act="mode" data-mode="${m}" aria-pressed="${mode === m}">${label}</button>`;

    root.innerHTML = `
      ${tasksHTML()}
      <section class="toolbar">
        <div class="date-nav">
          <button type="button" class="icon-btn" data-act="prev" aria-label="${nav[0]}">
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <label class="date-label">
            <span>${esc(title)}</span>
            <input type="date" value="${esc(view.date)}" aria-label="Выбрать дату">
          </label>
          <button type="button" class="icon-btn" data-act="next" aria-label="${nav[1]}">
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
        <div class="toolbar-row">
          <button type="button" class="btn btn-sm" data-act="today" ${view.date === today ? 'disabled' : ''}>Сегодня</button>
          <div class="segmented segmented-mode" role="group" aria-label="Вид">
            ${seg('day', 'День')}${seg('week', 'Неделя')}${seg('month', 'Месяц')}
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

    const cal = root.querySelector('.cal');
    if (cal) bindSwipe(cal);

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !root.contains(b)) return;
      handleAct(b);
    });
  }

  // ======================================================================
  // Форма записи: новая / редактирование / «Записать снова»
  // opts: { appt } | { clientId, services, serviceId, date }
  //   services — строки услуг (например, последнего визита для «Записать снова»), serviceId — одна услуга
  // ======================================================================
  function openAppointmentForm(opts = {}) {
    const editing = !!opts.appt;
    const a = opts.appt || {};
    const today = U.todayYMD();
    const masters = S.activeMasters();
    const multi = masters.length > 1;

    // Услуги записи в момент открытия формы (у старой записи — построенные из serviceId)
    const origLines = editing ? S.apptServices(a).map((l) => ({ ...l })) : [];
    // Чипы услуг: активные + услуги редактируемой записи, которых среди активных нет (архивные или удалённые) —
    // они показываются с пометкой и не теряются при сохранении
    const services = S.activeServices().map((s) => ({
      id: s.id, name: s.name, price: Number(s.price) || 0, durationMin: Number(s.durationMin) || 0, mark: '',
    }));
    origLines.forEach((l) => {
      if (services.some((s) => s.id === l.serviceId)) return;
      services.push({
        id: l.serviceId, name: S.lineName(l), price: l.price, durationMin: l.durationMin,
        mark: S.getService(l.serviceId) ? ' (архив)' : ' (удалена)',
      });
    });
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
      newTg: '',
      notifiedAt: a.notifiedAt || null,
      // Выбранные услуги в порядке выбора: [{ serviceId, name, price, durationMin }]
      services: origLines.map((l) => ({ ...l })),
      masterId: a.masterId || (masters[0] ? masters[0].id : null),
      date: a.date || opts.date || today,
      time: a.time || '',
      durationMin: a.durationMin ?? null,
      price: a.price ?? null,
      status: a.status || 'scheduled',
      notes: a.notes || '',
    };
    if (f.clientId && !S.getClient(f.clientId)) f.clientId = null;

    // Строка для выбранной услуги: если услуга была в редактируемой записи — прежняя строка (с её ценой),
    // иначе — название, цена и длительность из списка услуг
    function lineFor(id) {
      const orig = origLines.find((l) => l.serviceId === id);
      if (orig) return { ...orig };
      const s = services.find((x) => x.id === id);
      return s ? { serviceId: s.id, name: s.name, price: s.price, durationMin: s.durationMin } : null;
    }
    // Услуги прошлой записи (или одна услуга по id), которые сейчас можно выбрать, — по ценам из списка услуг
    function linesFromPrevious(lines, oneId) {
      const ids = (lines && lines.length ? lines.map((l) => l.serviceId) : [oneId]).filter(Boolean);
      const out = [];
      ids.forEach((id) => {
        if (out.some((l) => l.serviceId === id)) return;
        const l = lineFor(id);
        if (l) out.push(l);
      });
      return out;
    }

    /*
     * Итоговые цена и длительность записи. Правило простое и предсказуемое:
     *  - итог = сумма строк услуг;
     *  - итог можно поправить вручную (поля «Итоговая цена» и «Длительность»), правка держится,
     *    пока не изменится список услуг;
     *  - добавили или убрали услугу — итоговые цена и длительность пересчитываются заново
     *    (ручная правка итога сбрасывается);
     *  - поправили цену строки — пересчитывается итоговая цена (длительность не меняется).
     */
    function recalcTotals({ price = true, duration = true } = {}) {
      const t = S.sumServiceLines(f.services);
      if (price) f.price = t.price;
      // Без услуг длительность оставляем прежней — по ней считаются свободные окошки
      if (duration && t.durationMin > 0) f.durationMin = t.durationMin;
    }

    if (!editing) {
      f.services = linesFromPrevious(opts.services, opts.serviceId);
      if (!f.services.length && services.length === 1) f.services = [lineFor(services[0].id)];
      if (f.services.length) recalcTotals();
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
        <div class="section-label">Услуги</div>
        <div class="chips" data-part="services"></div>
        <div class="svc-lines" data-part="svc-lines"></div>
        <div class="row-2">
          <label class="field"><span class="field-label">Итоговая цена, ${esc(MK.DEFAULTS.currency)}</span>
            <input class="input" type="number" name="price" inputmode="numeric" min="0" step="50"></label>
          <label class="field"><span class="field-label">Длительность, мин</span>
            <input class="input" type="number" name="duration" inputmode="numeric" min="5" step="5"></label>
        </div>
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
      ${editing ? `<section class="form-section">
        <div class="section-label">Статус</div>
        <div class="segmented segmented-wrap" data-part="status">
          ${Object.keys(S.STATUS).map((k) => `<button type="button" data-act="set-status" data-status="${k}" class="${f.status === k ? 'active' : ''}">${esc(S.STATUS[k])}</button>`).join('')}
        </div>
      </section>
      <section class="form-section">
        <div class="section-label">Клиенту сообщили о записи?</div>
        <div class="segmented segmented-wrap" data-part="notified">
          <button type="button" data-act="set-notified" data-on="0" class="${f.notifiedAt ? '' : 'active'}">🔔 Не уведомлён</button>
          <button type="button" data-act="set-notified" data-on="1" class="${f.notifiedAt ? 'active' : ''}">✓ Уведомлён</button>
        </div>
      </section>` : ''}
      <label class="field"><span class="field-label">Заметка</span>
        <textarea class="input" name="notes" rows="2" placeholder="Например: пожелания клиента"></textarea></label>
      ${editing ? `<button type="button" class="btn btn-secondary btn-block btn-icon-text" data-act="form-calendar">${M.ICONS.cal}<span>${esc(MK.calendar.buttonLabel())}</span></button>` : ''}`;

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
            <label class="field"><span class="field-label">Telegram</span>
              <input class="input" name="nc-tg" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="nick или ссылка t.me/…"></label>
            <div class="warning" data-part="nc-tg-warn" hidden></div>
            <label class="field"><span class="field-label">Instagram</span>
              <input class="input" name="nc-ig" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="nick или ссылка на профиль"></label>
            <div class="warning" data-part="nc-ig-warn" hidden></div>
            <p class="hint">Достаточно имени и одного способа связи: телефона, Telegram или Instagram.</p>
            <button type="button" class="btn btn-link" data-act="pick-existing">← Выбрать из списка клиентов</button>
          </div>`;
        const n = inp('nc-name');
        const p = inp('nc-phone');
        const g = inp('nc-ig');
        const t = inp('nc-tg');
        n.value = f.newName; p.value = f.newPhone; g.value = f.newIg; t.value = f.newTg;
        n.addEventListener('input', () => { f.newName = n.value; });
        p.addEventListener('input', () => { f.newPhone = p.value; });
        MK.ui.bindNickInput(g, 'instagram', part('nc-ig-warn'), (v) => { f.newIg = v; });
        MK.ui.bindNickInput(t, 'telegram', part('nc-tg-warn'), (v) => { f.newTg = v; });
        setTimeout(() => n.focus(), 50);
      } else {
        box.innerHTML = `
          <input class="input" type="search" name="client-q" placeholder="Поиск: имя, телефон, Telegram, Instagram" autocomplete="off" autocorrect="off" spellcheck="false">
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
    // Чипы — мультивыбор: касание добавляет услугу в конец списка или убирает её
    function renderServices() {
      const box = part('services');
      if (!services.length) {
        box.innerHTML = '<p class="muted small">Нет активных услуг. Добавьте их во вкладке «Настройки».</p>';
      } else {
        box.innerHTML = services.map((s) => {
          const on = f.services.some((l) => l.serviceId === s.id);
          return `
          <button type="button" class="chip${on ? ' active' : ''}" data-act="service" data-id="${esc(s.id)}" aria-pressed="${on}">
            <span>${on ? '✓ ' : ''}${esc(s.name)}${esc(s.mark)}</span>
            <small>${esc(U.money(s.price))} · ${esc(s.durationMin)} мин</small>
          </button>`;
        }).join('');
      }
      renderLines();
    }
    // Список выбранных услуг: у каждой своя цена (можно поправить) и длительность; ниже — «Итого»
    function renderLines() {
      const box = part('svc-lines');
      if (!f.services.length) {
        box.innerHTML = services.length ? '<p class="muted small">Выберите одну или несколько услуг.</p>' : '';
        renderTotal();
        return;
      }
      box.innerHTML = f.services.map((l, i) => `
        <div class="svc-line">
          <div class="svc-line-name"><b>${esc(S.lineName(l))}</b><small>${esc(l.durationMin)} мин</small></div>
          <label class="svc-line-price">
            <input class="input" type="number" inputmode="numeric" min="0" step="50" data-line="${i}" value="${esc(l.price)}" aria-label="Цена: ${esc(S.lineName(l))}">
            <span>${esc(MK.DEFAULTS.currency)}</span>
          </label>
          <button type="button" class="icon-btn" data-act="svc-remove" data-i="${i}" aria-label="Убрать услугу ${esc(S.lineName(l))}">✕</button>
        </div>`).join('') + '<div class="svc-total" data-part="svc-total"></div>';
      renderTotal();
    }
    // «Итого» показывает итог записи (то, что будет сохранено); если его правили вручную — и сумму по услугам
    function renderTotal() {
      const box = part('svc-total');
      if (!box) return;
      const t = S.sumServiceLines(f.services);
      const manual = t.price !== Number(f.price) || (t.durationMin !== Number(f.durationMin));
      box.innerHTML = `<span>Итого: <b>${esc(U.money(f.price))} · ${esc(f.durationMin)} мин</b></span>` +
        (manual ? `<small>изменено вручную; по услугам ${esc(U.money(t.price))} · ${esc(t.durationMin)} мин</small>` : '');
    }
    // Список услуг изменился: пересчитать итог, перерисовать, подобрать время под новую длительность
    function servicesChanged() {
      recalcTotals();
      inp('price').value = f.price;
      inp('duration').value = f.durationMin;
      renderServices();
      refreshTime(true);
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
      const parts = [];
      if (ov.length) {
        const items = ov.map((o) => {
          const c = S.getClient(o.clientId);
          const names = S.serviceNames(o, ' + ', '');
          return `${o.time} — ${c ? c.name : 'клиент'}${names ? ' (' + names + ')' : ''}`;
        });
        parts.push(`<b>Пересечение по времени:</b> ${esc(items.join('; '))}.`);
      }
      // Время вне рабочего дня — тоже только предупреждение
      const wh = S.workHours();
      if (/^\d{2}:\d{2}$/.test(f.time)) {
        const st = U.timeToMin(f.time);
        if (st < U.timeToMin(wh.start) || st + (Number(f.durationMin) || 0) > U.timeToMin(wh.end)) {
          parts.push(`<b>Вне рабочего времени</b> (${esc(wh.start)}–${esc(wh.end)}).`);
        }
      }
      if (!parts.length) { box.hidden = true; box.textContent = ''; return; }
      box.hidden = false;
      box.innerHTML = `${parts.join('<br>')}<br>Сохранить всё равно можно.`;
    }
    // Перенос записи на другую дату/время: прежнее «Уведомлён» уже неверно —
    // переключаем на «Не уведомлён». Если потом пользователь сам нажмёт «Уведомлён», это уважается
    // (сброс срабатывает только в момент фактического изменения даты/времени).
    const seen = { date: f.date, time: f.time };
    function resetNotifyOnMove() {
      if (f.date === seen.date && f.time === seen.time) return;
      seen.date = f.date;
      seen.time = f.time;
      if (!f.notifiedAt) return;
      f.notifiedAt = null;
      part('notified').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x.dataset.on === '0'));
    }
    function refreshTime(autoPick) {
      if (autoPick && !timeTouched) {
        f.time = S.nextFreeSlot(f.date, f.durationMin, multi ? f.masterId : null);
        inp('time').value = f.time;
      }
      resetNotifyOnMove();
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
          // Для новой записи без выбранных услуг подставляем услуги последнего визита клиента
          if (!editing && !f.services.length) {
            const st = S.clientStats(f.clientId);
            const lines = linesFromPrevious(st.lastServices, st.lastServiceId);
            if (lines.length) {
              f.services = lines;
              servicesChanged();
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
        case 'service': {
          const sid = b.dataset.id;
          const i = f.services.findIndex((l) => l.serviceId === sid);
          if (i >= 0) f.services.splice(i, 1);
          else {
            const l = lineFor(sid);
            if (l) f.services.push(l);
          }
          servicesChanged();
          break;
        }
        case 'svc-remove': {
          const i = Number(b.dataset.i);
          if (i >= 0 && i < f.services.length) f.services.splice(i, 1);
          servicesChanged();
          break;
        }
        case 'master':
          f.masterId = b.dataset.id;
          renderMasters();
          refreshTime(true);
          break;
        case 'slot':
          f.time = b.dataset.time;
          timeTouched = true;
          inp('time').value = f.time;
          resetNotifyOnMove();
          renderSlots();
          updateWarning();
          break;
        case 'set-status':
          f.status = b.dataset.status;
          part('status').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
          break;
        case 'set-notified': {
          const on = b.dataset.on === '1';
          // Сохраняем исходное время отметки, если отметка уже была и запись не переносили
          // (после переноса — новое время, иначе store сочтёт отметку старой и сбросит)
          const moved = !!a.id && (f.date !== a.date || f.time !== a.time);
          f.notifiedAt = on ? ((!moved && a.notifiedAt) || U.nowISO()) : null;
          part('notified').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
          break;
        }
        case 'form-calendar': {
          // Берём значения прямо из формы (даже не сохранённые) — синхронно в нажатии
          const time = (inp('time').value || '').slice(0, 5);
          MK.calendar.addToCalendar({
            ...a,
            clientId: f.clientId || a.clientId,
            services: f.services.map((l) => ({ ...l })),
            serviceId: f.services.length ? f.services[0].serviceId : (a.serviceId || ''),
            masterId: f.masterId || null,
            date: inp('date').value,
            time,
            durationMin: U.toInt(inp('duration').value, 0) || f.durationMin,
            price: Math.max(0, U.toInt(inp('price').value, 0)),
            notes: inp('notes').value.trim(),
          });
          break;
        }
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
      resetNotifyOnMove();
      renderSlots();
      updateWarning();
    });
    inp('duration').addEventListener('input', () => {
      const v = U.toInt(inp('duration').value, 0);
      if (v > 0) { f.durationMin = v; renderSlots(); updateWarning(); renderTotal(); }
    });
    // Ручная правка итоговой цены
    inp('price').addEventListener('input', () => {
      f.price = Math.max(0, U.toInt(inp('price').value, 0));
      renderTotal();
    });
    // Цена строки услуги: пересчитываем итоговую цену (без перерисовки списка — чтобы не сбить ввод)
    part('svc-lines').addEventListener('input', (e) => {
      const el = e.target.closest('input[data-line]');
      if (!el) return;
      const l = f.services[Number(el.dataset.line)];
      if (!l) return;
      l.price = Math.max(0, U.toInt(el.value, 0));
      recalcTotals({ duration: false });
      inp('price').value = f.price;
      renderTotal();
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
      if (!f.services.length) {
        MK.ui.toast('Выберите хотя бы одну услугу.', 'error');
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
      if (f.durationMin <= 0) f.durationMin = S.sumServiceLines(f.services).durationMin || 60;

      let clientId = f.clientId;
      if (!clientId) {
        const name = f.newName.trim();
        if (!name) {
          MK.ui.toast('Введите имя нового клиента.', 'error');
          return false;
        }
        const phone = U.normalizePhone(f.newPhone);
        const igChk = U.checkNick('instagram', f.newIg);
        const tgChk = U.checkNick('telegram', f.newTg);
        if (igChk.error || tgChk.error) {
          MK.ui.toast(igChk.error || tgChk.error, 'error');
          return false;
        }
        const ig = igChk.nick;
        const tg = tgChk.nick;
        // Мягкие предупреждения (ссылка на публикацию, короткий ник Telegram) — сохранению не мешают
        [igChk.notice, tgChk.notice].filter(Boolean).forEach((n) => MK.ui.toast(n, 'info', 6000));
        const dups = S.findDuplicates({ phone, instagram: ig, telegram: tg });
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
          const c = await S.saveClient({ name, phone, instagram: ig, telegram: tg, birthday: '', notes: '' });
          clientId = c.id;
          if (!phone && !ig && !tg) {
            MK.ui.toast('Клиент сохранён без контактов — нет ни одного способа связи, написать ему из приложения не получится.', 'info', 5000);
          } else if (phone && !U.isPhoneComplete(phone)) {
            MK.ui.toast('Проверьте телефон клиента: номер похож на неполный.', 'info', 5000);
          }
        }
      }

      const saved = await S.saveAppointment({
        id: f.id || undefined,
        clientId,
        services: f.services.map((l) => ({ ...l })),
        serviceId: f.services[0].serviceId, // для совместимости: id первой услуги
        masterId: f.masterId || null,
        date: f.date,
        time: f.time,
        durationMin: f.durationMin,
        price: f.price,
        status: f.status,
        notes: f.notes,
        notifiedAt: f.notifiedAt,
      });
      if (!editing) view.date = f.date;
      if (editing) {
        MK.ui.toast('Запись обновлена', 'success', 2000);
      } else {
        // Новая запись: предлагаем сразу добавить её в календарь телефона.
        // Кнопка в тосте — отдельное нажатие, поэтому iPhone откроет окно календаря.
        MK.ui.toast('Запись добавлена', 'success', 10000, {
          action: { label: MK.calendar.buttonLabel(), onClick: () => MK.calendar.addToCalendar(saved) },
        });
      }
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

/*
 * Экран «Клиенты», карточка клиента и форма клиента.
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const M = MK.messaging;
  const { esc } = U;

  const cv = { q: '', sort: 'name' };
  try {
    const s = sessionStorage.getItem('mk.clientSort');
    if (s === 'name' || s === 'visit' || s === 'sum') cv.sort = s;
  } catch (e) { /* не важно */ }

  const contactLine = M.contactLine;

  // ---------- Список ----------
  function sortedClients() {
    const list = S.searchClients(cv.q);
    const byName = (a, b) => a.name.localeCompare(b.name, 'ru');
    if (cv.sort === 'visit') {
      return list.sort((a, b) => {
        const la = S.clientStats(a.id).lastVisit || '';
        const lb = S.clientStats(b.id).lastVisit || '';
        return lb.localeCompare(la) || byName(a, b);
      });
    }
    if (cv.sort === 'sum') {
      return list.sort((a, b) => S.clientStats(b.id).spent - S.clientStats(a.id).spent || byName(a, b));
    }
    return list.sort(byName);
  }

  function rowHTML(c) {
    const st = S.clientStats(c.id);
    const last = st.lastVisit ? `был(а) ${U.fmtDate(st.lastVisit)}` : 'ещё не был(а)';
    return `
      <button type="button" class="client-row" data-act="open" data-id="${esc(c.id)}">
        <div class="avatar">${esc(U.initials(c.name))}</div>
        <div class="grow">
          <div class="client-name">${esc(c.name)}${c.demo === true ? ' <span class="tag">демо</span>' : ''}</div>
          <div class="muted small">${esc(contactLine(c))}</div>
        </div>
        <div class="client-right">
          <div>${esc(U.money(st.spent))}</div>
          <div class="muted small">${esc(last)}</div>
        </div>
      </button>`;
  }

  function render(root) {
    root.innerHTML = `
      <section class="toolbar">
        <div class="search-row">
          <input class="input" type="search" name="q" placeholder="Поиск: имя, телефон, Telegram, Instagram" autocomplete="off" autocorrect="off" spellcheck="false">
          <button type="button" class="btn btn-primary" data-act="new">+ Клиент</button>
        </div>
        <div class="toolbar-row">
          <span class="muted small" data-part="count"></span>
          <div class="segmented">
            <button type="button" data-act="sort" data-sort="name" class="${cv.sort === 'name' ? 'active' : ''}">Имя</button>
            <button type="button" data-act="sort" data-sort="visit" class="${cv.sort === 'visit' ? 'active' : ''}">Визит</button>
            <button type="button" data-act="sort" data-sort="sum" class="${cv.sort === 'sum' ? 'active' : ''}">Сумма</button>
          </div>
        </div>
      </section>
      <div class="client-list" data-part="list"></div>`;

    const q = root.querySelector('input[name="q"]');
    q.value = cv.q;
    const listBox = root.querySelector('[data-part="list"]');
    const countBox = root.querySelector('[data-part="count"]');

    function renderList() {
      const list = sortedClients();
      const total = S.state.clients.length;
      countBox.textContent = cv.q
        ? `Найдено: ${list.length} из ${total}`
        : `${total} ${U.plural(total, ['клиент', 'клиента', 'клиентов'])}`;
      if (!total) {
        listBox.innerHTML = `<div class="empty"><p>Клиентов пока нет.</p>
          <button type="button" class="btn btn-primary" data-act="new">+ Добавить клиента</button>
          <p class="muted small">Или загрузите список из файла в «Настройках» → «Импорт клиентов из CSV».</p></div>`;
        return;
      }
      listBox.innerHTML = list.length ? list.map(rowHTML).join('') : '<div class="empty"><p>Никого не нашли.</p></div>';
    }
    renderList();

    q.addEventListener('input', U.debounce(() => { cv.q = q.value; renderList(); }, 120));

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      switch (b.dataset.act) {
        case 'new': openClientForm({ openCardAfter: true }); break;
        case 'open': openClientCard(b.dataset.id); break;
        case 'sort':
          cv.sort = b.dataset.sort;
          try { sessionStorage.setItem('mk.clientSort', cv.sort); } catch (err) { /* не важно */ }
          root.querySelectorAll('[data-act="sort"]').forEach((x) => x.classList.toggle('active', x === b));
          renderList();
          break;
        default: break;
      }
    });
  }

  // ---------- Карточка клиента ----------
  function openClientCard(id) {
    const c0 = S.getClient(id);
    if (!c0) return;
    const wrap = document.createElement('div');
    wrap.className = 'client-card';
    let unsub = null;
    const modal = MK.ui.openModal({
      title: c0.name,
      content: wrap,
      dismissible: true,
      className: 'modal-form',
      onClose: () => { if (unsub) unsub(); },
    });

    function draw() {
      const c = S.getClient(id);
      if (!c) { modal.close(); return; }
      modal.setTitle(c.name);
      const st = S.clientStats(c.id);
      const history = S.appointmentsOfClient(c.id);
      const text = M.messageFor(c);
      let bday = '';
      if (c.birthday) {
        const age = new Date().getFullYear() - U.parseYMD(c.birthday).getFullYear();
        bday = `🎂 ${U.fmtDate(c.birthday, false)}${age > 0 && age < 120 ? ` (${age} ${U.plural(age, ['год', 'года', 'лет'])} в этом году)` : ''}`;
      }
      const upcoming = history.filter((a) => a.status === 'scheduled' && a.date >= U.todayYMD())
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

      wrap.innerHTML = `
        <div class="client-head">
          <div class="avatar avatar-lg">${esc(U.initials(c.name))}</div>
          <div class="grow">
            ${c.phone ? `<div><a href="${esc(M.telLink(c.phone))}">${esc(U.formatPhone(c.phone))}</a>${U.isPhoneComplete(c.phone) ? '' : ' <span class="tag tag-warn">проверьте номер</span>'}</div>` : ''}
            ${c.telegram ? `<div><a href="https://t.me/${esc(encodeURIComponent(c.telegram))}" target="_blank" rel="noopener">Telegram @${esc(c.telegram)}</a></div>` : ''}
            ${c.instagram ? `<div><a href="https://instagram.com/${esc(encodeURIComponent(c.instagram))}" target="_blank" rel="noopener">Instagram @${esc(c.instagram)}</a></div>` : ''}
            ${bday ? `<div class="muted">${esc(bday)}</div>` : ''}
            ${!M.hasContact(c) ? '<div class="muted">Нет ни одного способа связи</div>' : ''}
          </div>
        </div>
        ${M.contactButtonsHTML(c, text)}
        <div class="btn-row">
          <button type="button" class="btn btn-primary" data-act="again">${st.visits ? 'Записать снова' : 'Записать'}</button>
          <button type="button" class="btn btn-secondary" data-act="edit">Изменить</button>
        </div>
        ${c.notes ? `<div class="notes-box">${esc(c.notes)}</div>` : ''}
        <div class="stats-grid">
          <div class="stat"><div class="stat-value">${st.visits}</div><div class="stat-label">визитов</div></div>
          <div class="stat"><div class="stat-value">${esc(U.money(st.spent))}</div><div class="stat-label">потрачено всего</div></div>
          <div class="stat"><div class="stat-value">${esc(U.money(st.avg))}</div><div class="stat-label">средний чек</div></div>
          <div class="stat"><div class="stat-value">${st.lastVisit ? esc(U.fmtDate(st.lastVisit)) : '—'}</div><div class="stat-label">последний визит</div></div>
          <div class="stat"><div class="stat-value">${st.daysSince != null ? st.daysSince : '—'}</div><div class="stat-label">${st.daysSince != null ? U.plural(st.daysSince, ['день', 'дня', 'дней']) + ' не был(а)' : 'дней не был(а)'}</div></div>
          <div class="stat"><div class="stat-value">${st.cancels} / ${st.noshows}</div><div class="stat-label">отмены / неявки</div></div>
        </div>
        ${upcoming.length ? `<h3 class="sub-title">Предстоящие</h3><div class="history">${upcoming.map(historyRow).join('')}</div>` : ''}
        <h3 class="sub-title">История визитов</h3>
        <div class="history">${history.filter((a) => !upcoming.includes(a)).map(historyRow).join('') || '<p class="muted small">Визитов пока не было.</p>'}</div>
        <div class="danger-zone">
          <button type="button" class="btn btn-danger-outline btn-block" data-act="delete">Удалить клиента</button>
        </div>`;
    }

    function historyRow(a) {
      const m = a.masterId && S.hasMultipleMasters() ? S.getMaster(a.masterId) : null;
      return `
        <button type="button" class="history-row" data-act="appt" data-id="${esc(a.id)}">
          <div><b>${esc(U.fmtDate(a.date))}</b> <span class="muted">${esc(a.time)}</span></div>
          <div class="grow muted">${esc(S.serviceNames(a))}${m ? ' · ' + esc(m.name) : ''}</div>
          <div class="history-right">${esc(U.money(a.price))}<span class="badge badge-${esc(a.status)}">${esc(S.STATUS[a.status])}</span></div>
        </button>`;
    }

    wrap.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const c = S.getClient(id);
      if (!c) return;
      switch (b.dataset.act) {
        case 'edit': openClientForm({ client: c }); break;
        case 'again': {
          const st = S.clientStats(c.id);
          // Все услуги последнего визита (по текущим ценам каталога)
          MK.openAppointmentForm({ clientId: c.id, services: st.lastServices, serviceId: st.lastServiceId, date: U.todayYMD() });
          break;
        }
        case 'appt': {
          const a = S.getAppointment(b.dataset.id);
          if (a) MK.openAppointmentForm({ appt: a });
          break;
        }
        case 'delete': {
          const n = S.appointmentsOfClient(c.id).length;
          const ok = await MK.ui.confirmDialog({
            title: 'Удалить клиента?',
            message: n
              ? `У клиента ${n} ${U.plural(n, ['запись', 'записи', 'записей'])}. Вся история визитов тоже удалится. Отменить это нельзя.`
              : 'Клиент будет удалён. Отменить это нельзя.',
            ok: 'Удалить',
            danger: true,
          });
          if (!ok) return;
          try {
            await S.deleteClient(c.id);
            MK.ui.toast('Клиент удалён', 'success', 2000);
          } catch (err) { MK.reportError(err); }
          break;
        }
        default: break;
      }
    });

    unsub = S.onChange(draw);
    draw();
  }

  // ---------- Форма клиента ----------
  function openClientForm({ client = null, openCardAfter = false } = {}) {
    const editing = !!client;
    const c = client || {};
    const wrap = document.createElement('div');
    wrap.className = 'form';
    wrap.innerHTML = `
      <label class="field"><span class="field-label">Имя *</span>
        <input class="input" name="name" autocomplete="off" enterkeyhint="next" required></label>
      <label class="field"><span class="field-label">Телефон</span>
        <input class="input" type="tel" name="phone" inputmode="tel" autocomplete="off" placeholder="+7 900 123-45-67"></label>
      <label class="field"><span class="field-label">Telegram</span>
        <input class="input" name="telegram" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="nick или ссылка t.me/…"></label>
      <div class="warning" data-part="tg-warn" hidden></div>
      <label class="field"><span class="field-label">Instagram</span>
        <input class="input" name="instagram" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="nick или ссылка на профиль"></label>
      <div class="warning" data-part="ig-warn" hidden></div>
      <div class="warning" data-part="contact-warn" hidden>Нет ни одного способа связи (телефон, Telegram, Instagram) — написать клиенту из приложения не получится. Сохранить всё равно можно.</div>
      <label class="field"><span class="field-label">День рождения</span>
        <input class="input" type="date" name="birthday"></label>
      <label class="field"><span class="field-label">Заметки</span>
        <textarea class="input" name="notes" rows="3" placeholder="Например: аллергия, предпочтения"></textarea></label>`;
    const inp = (n) => wrap.querySelector(`[name="${n}"]`);
    inp('name').value = c.name || '';
    inp('phone').value = c.phone ? U.formatPhone(c.phone) : '';
    inp('instagram').value = c.instagram || '';
    inp('telegram').value = c.telegram || '';
    inp('birthday').value = c.birthday || '';
    inp('notes').value = c.notes || '';

    const warn = wrap.querySelector('[data-part="contact-warn"]');
    let touched = editing;
    const checkContacts = () => {
      warn.hidden = !touched || !!(inp('phone').value.trim() || inp('instagram').value.trim() || inp('telegram').value.trim());
    };
    ['phone', 'instagram', 'telegram'].forEach((n) => inp(n).addEventListener('input', () => { touched = true; checkContacts(); }));
    // При вставке ссылки в поле сразу остаётся только ник
    MK.ui.bindNickInput(inp('instagram'), 'instagram', wrap.querySelector('[data-part="ig-warn"]'), checkContacts);
    MK.ui.bindNickInput(inp('telegram'), 'telegram', wrap.querySelector('[data-part="tg-warn"]'), checkContacts);
    checkContacts();
    if (!editing) setTimeout(() => inp('name').focus(), 80);

    async function save(modal) {
      const name = inp('name').value.trim();
      const phone = U.normalizePhone(inp('phone').value);
      const igChk = U.checkNick('instagram', inp('instagram').value);
      const tgChk = U.checkNick('telegram', inp('telegram').value);
      // В поле ссылка не на профиль (публикация, приглашение) — это поле не меняем
      const instagram = igChk.ignore ? (c.instagram || '') : igChk.nick;
      const telegram = tgChk.ignore ? (c.telegram || '') : tgChk.nick;
      const birthday = U.isYMD(inp('birthday').value) ? inp('birthday').value : '';
      const notes = inp('notes').value.trim();
      if (!name) {
        MK.ui.toast('Введите имя клиента.', 'error');
        inp('name').focus();
        return false;
      }
      if (igChk.error || tgChk.error) {
        MK.ui.toast(igChk.error || tgChk.error, 'error');
        return false;
      }
      const dups = S.findDuplicates({ phone, instagram, telegram, excludeId: c.id });
      if (dups.length) {
        const d = dups[0];
        const by = phone && d.phone === phone ? 'таким телефоном'
          : telegram && d.telegram === telegram ? 'таким Telegram' : 'таким Instagram';
        const choice = await MK.ui.choose({
          title: 'Похожий клиент уже есть',
          message: `Клиент с ${by} уже есть: ${d.name} (${contactLine(d)}).`,
          options: [
            { label: 'Открыть существующего', value: 'open', cls: 'primary' },
            { label: 'Всё равно сохранить', value: 'save' },
            { label: 'Отмена', value: null, cls: 'ghost' },
          ],
        });
        if (!choice) return false;
        if (choice === 'open') {
          modal.close();
          openClientCard(d.id);
          return true;
        }
      }
      const saved = await S.saveClient({ ...c, name, phone, instagram, telegram, birthday, notes });
      // Мягкие предупреждения: ссылка не на профиль, короткий ник Telegram
      [igChk.notice, tgChk.notice].filter(Boolean).forEach((n) => MK.ui.toast(n, 'info', 6000));
      if (!phone && !instagram && !telegram) {
        MK.ui.toast('Сохранено. Нет ни одного способа связи — связаться с клиентом из приложения не получится.', 'info', 5000);
      } else if (phone && !U.isPhoneComplete(phone)) {
        MK.ui.toast('Сохранено. Проверьте телефон: номер похож на неполный.', 'info', 5000);
      } else {
        MK.ui.toast(editing ? 'Изменения сохранены' : 'Клиент добавлен', 'success', 2000);
      }
      if (openCardAfter) setTimeout(() => openClientCard(saved.id), 50);
      return true;
    }

    MK.ui.openModal({
      title: editing ? 'Изменить клиента' : 'Новый клиент',
      content: wrap,
      className: 'modal-form',
      actions: [{ label: 'Сохранить', cls: 'primary', onClick: save }],
    });
  }

  MK.views = MK.views || {};
  MK.views.clients = { render };
  MK.openClientCard = openClientCard;
  MK.openClientForm = openClientForm;
})(window.MK = window.MK || {});

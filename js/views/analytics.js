/*
 * Экран «Аналитика».
 *
 * Определения (они же написаны под показателями):
 *  - Выручка, визиты, средний чек — только записи со статусом «Пришёл» (done) в выбранном периоде.
 *  - Новые клиенты — те, чей ПЕРВЫЙ визит «Пришёл» за всё время попал в период.
 *  - Вернувшиеся клиенты — приходили в периоде, но первый визит у них был раньше начала периода.
 *  - % отмен и % неявок — от всех записей периода (любых статусов).
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const C = MK.charts;
  const M = MK.messaging;
  const { esc } = U;

  const av = { kind: 'month', offset: 0, from: '', to: '' };

  const KINDS = [
    ['week', 'Неделя'],
    ['month', 'Месяц'],
    ['quarter', 'Квартал'],
    ['year', 'Год'],
    ['custom', 'Свой'],
  ];

  // Границы периода (включительно), календарные: текущая неделя/месяц/квартал/год со сдвигом offset
  function range() {
    const today = U.todayYMD();
    const t = U.parseYMD(today);
    const y = t.getFullYear();
    const m = t.getMonth();
    if (av.kind === 'week') {
      const from = U.addDays(U.weekStart(today), av.offset * 7);
      return { from, to: U.addDays(from, 6) };
    }
    if (av.kind === 'month') {
      return { from: U.toYMD(new Date(y, m + av.offset, 1)), to: U.toYMD(new Date(y, m + av.offset + 1, 0)) };
    }
    if (av.kind === 'quarter') {
      const q0 = Math.floor(m / 3) * 3 + av.offset * 3;
      return { from: U.toYMD(new Date(y, q0, 1)), to: U.toYMD(new Date(y, q0 + 3, 0)) };
    }
    if (av.kind === 'year') {
      return { from: `${y + av.offset}-01-01`, to: `${y + av.offset}-12-31` };
    }
    // Свой период: по умолчанию — последние 30 дней
    if (!U.isYMD(av.from)) av.from = U.addDays(today, -29);
    if (!U.isYMD(av.to)) av.to = today;
    if (av.from > av.to) [av.from, av.to] = [av.to, av.from];
    return { from: av.from, to: av.to };
  }

  function rangeLabel({ from, to }) {
    const f = U.parseYMD(from);
    if (av.kind === 'month') return `${U.MONTHS_NOM[f.getMonth()]} ${f.getFullYear()}`;
    if (av.kind === 'quarter') return `${Math.floor(f.getMonth() / 3) + 1}-й квартал ${f.getFullYear()}`;
    if (av.kind === 'year') return `${f.getFullYear()} год`;
    return `${U.fmtDate(from, true)} – ${U.fmtDate(to, true)}`;
  }

  function compute({ from, to }) {
    const all = S.state.appointments;
    const inRange = all.filter((a) => a.date >= from && a.date <= to);
    const done = inRange.filter((a) => a.status === 'done');
    const revenue = done.reduce((s, a) => s + (Number(a.price) || 0), 0);

    // Первый визит каждого клиента за всё время
    const firstVisit = new Map();
    all.forEach((a) => {
      if (a.status !== 'done') return;
      const f = firstVisit.get(a.clientId);
      if (!f || a.date < f) firstVisit.set(a.clientId, a.date);
    });
    const visitors = new Set(done.map((a) => a.clientId));
    let newClients = 0;
    let returning = 0;
    visitors.forEach((id) => {
      const f = firstVisit.get(id);
      if (f >= from) newClients++; else returning++;
    });

    const cancelled = inRange.filter((a) => a.status === 'cancelled').length;
    const noshow = inRange.filter((a) => a.status === 'noshow').length;

    // По дням недели: записи без отмен и неявок
    const byWeekday = [0, 0, 0, 0, 0, 0, 0];
    inRange.forEach((a) => {
      if (a.status === 'done' || a.status === 'scheduled') byWeekday[U.weekdayIdx(a.date)]++;
    });

    // Популярные услуги (по визитам «Пришёл»). Каждая услуга записи считается отдельно:
    // запись «Стрижка + Укладка» добавляет по визиту и стрижке, и укладке.
    // Выручка по услуге — её доля итоговой цены записи (S.revenueShares): цена строки, а если итог
    // правили вручную — итог делится пропорционально ценам строк. Сумма по услугам = выручке записи.
    const bySvc = new Map();
    done.forEach((a) => {
      S.revenueShares(a).forEach((sh) => {
        const key = sh.serviceId || `name:${sh.name}`;
        const r = bySvc.get(key) || { id: sh.serviceId, snap: sh.name, count: 0, sum: 0 };
        r.count++;
        r.sum += sh.amount;
        bySvc.set(key, r);
      });
    });
    const services = [...bySvc.values()]
      .map((r) => ({ name: (S.getService(r.id) || {}).name || r.snap || 'Удалённая услуга', count: r.count, sum: r.sum }))
      .sort((a, b) => b.count - a.count || b.sum - a.sum)
      .slice(0, 8);

    // Топ-10 клиентов по выручке в периоде
    const byClient = new Map();
    done.forEach((a) => {
      const r = byClient.get(a.clientId) || { visits: 0, sum: 0 };
      r.visits++;
      r.sum += Number(a.price) || 0;
      byClient.set(a.clientId, r);
    });
    const top = [...byClient.entries()]
      .map(([id, r]) => ({ client: S.getClient(id), ...r }))
      .filter((x) => x.client)
      .sort((a, b) => b.sum - a.sum)
      .slice(0, 10);

    return { inRange, done, revenue, visits: done.length, newClients, returning, cancelled, noshow, byWeekday, services, top };
  }

  // Выручка по месяцам: 12 месяцев, заканчивая месяцем конца периода (для длинного «своего» периода — до 24 месяцев)
  function monthlyRevenue({ from, to }) {
    const end = U.parseYMD(to);
    const start = U.parseYMD(from);
    let months = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth() + 1;
    months = Math.min(24, Math.max(12, months));
    const labels = [];
    const values = [];
    const keys = [];
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(end.getFullYear(), end.getMonth() - i, 1);
      keys.push(`${d.getFullYear()}-${U.pad(d.getMonth() + 1)}`);
      labels.push(U.MONTHS_SHORT[d.getMonth()]);
      values.push(0);
    }
    S.state.appointments.forEach((a) => {
      if (a.status !== 'done') return;
      const i = keys.indexOf(a.date.slice(0, 7));
      if (i >= 0) values[i] += Number(a.price) || 0;
    });
    const now = U.todayYMD().slice(0, 7);
    return { labels, values, highlight: keys.indexOf(now), first: keys[0], last: keys[keys.length - 1] };
  }

  function lostClients() {
    const days = Number(S.settings.lostClientDays) || MK.DEFAULTS.lostClientDays;
    return S.state.clients
      .map((c) => ({ c, st: S.clientStats(c.id) }))
      .filter(({ st }) => st.lastVisit && st.daysSince > days && !st.upcoming)
      .sort((a, b) => a.st.daysSince - b.st.daysSince);
  }

  function upcomingBirthdays() {
    const today = U.todayYMD();
    const t = U.parseYMD(today);
    const res = [];
    S.state.clients.forEach((c) => {
      if (!U.isYMD(c.birthday)) return;
      const b = U.parseYMD(c.birthday);
      let y = t.getFullYear();
      let next;
      for (let k = 0; k < 2; k++) {
        // 29 февраля в невисокосный год отмечаем 28-го
        const day = b.getMonth() === 1 && b.getDate() === 29 && new Date(y + k, 1, 29).getMonth() !== 1 ? 28 : b.getDate();
        next = U.toYMD(new Date(y + k, b.getMonth(), day));
        if (next >= today) { y += k; break; }
      }
      const inDays = U.daysBetween(today, next);
      if (inDays <= 30) res.push({ c, next, inDays, age: y - b.getFullYear() });
    });
    return res.sort((a, b) => a.inDays - b.inDays);
  }

  function render(root) {
    const r = range();
    const d = compute(r);
    const avg = d.visits ? d.revenue / d.visits : 0;
    const total = d.inRange.length;
    const mr = monthlyRevenue(r);
    const lost = lostClients();
    const bdays = upcomingBirthdays();
    const lostDays = Number(S.settings.lostClientDays) || MK.DEFAULTS.lostClientDays;

    const monthTitle = `${U.MONTHS_SHORT[Number(mr.first.slice(5)) - 1]} ${mr.first.slice(0, 4)} – ${U.MONTHS_SHORT[Number(mr.last.slice(5)) - 1]} ${mr.last.slice(0, 4)}`;

    root.innerHTML = `
      <section class="toolbar">
        <div class="segmented segmented-wrap">
          ${KINDS.map(([k, label]) => `<button type="button" data-act="kind" data-kind="${k}" class="${av.kind === k ? 'active' : ''}">${label}</button>`).join('')}
        </div>
        ${av.kind === 'custom' ? `
          <div class="row-2 mt-s">
            <label class="field"><span class="field-label">С</span><input class="input" type="date" name="from" value="${esc(r.from)}"></label>
            <label class="field"><span class="field-label">По</span><input class="input" type="date" name="to" value="${esc(r.to)}"></label>
          </div>` : `
          <div class="date-nav">
            <button type="button" class="icon-btn" data-act="prev" aria-label="Предыдущий период">
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <div class="date-label"><span>${esc(rangeLabel(r))}</span></div>
            <button type="button" class="icon-btn" data-act="next" aria-label="Следующий период">
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>`}
      </section>

      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-value">${esc(U.money(d.revenue))}</div><div class="kpi-label">Выручка</div><div class="kpi-note">только «Пришёл»</div></div>
        <div class="kpi"><div class="kpi-value">${d.visits}</div><div class="kpi-label">Визиты</div><div class="kpi-note">со статусом «Пришёл»</div></div>
        <div class="kpi"><div class="kpi-value">${esc(U.money(avg))}</div><div class="kpi-label">Средний чек</div><div class="kpi-note">выручка ÷ визиты</div></div>
        <div class="kpi"><div class="kpi-value">${d.newClients} / ${d.returning}</div><div class="kpi-label">Новые / вернувшиеся</div><div class="kpi-note">новые — первый визит в этом периоде</div></div>
        <div class="kpi"><div class="kpi-value">${esc(U.pct(d.cancelled, total))}</div><div class="kpi-label">Отмены</div><div class="kpi-note">${d.cancelled} из ${total} записей</div></div>
        <div class="kpi"><div class="kpi-value">${esc(U.pct(d.noshow, total))}</div><div class="kpi-label">Неявки</div><div class="kpi-note">${d.noshow} из ${total} записей</div></div>
      </div>

      <section class="card">
        <h3 class="card-title">Выручка по месяцам</h3>
        <div class="card-sub">${esc(monthTitle)}</div>
        ${C.barChart({ labels: mr.labels, values: mr.values, fmt: U.compactNum, highlight: mr.highlight, title: 'Выручка по месяцам' })}
      </section>

      <section class="card">
        <h3 class="card-title">Загрузка по дням недели</h3>
        <div class="card-sub">записей за период (без отмен и неявок)</div>
        ${C.barChart({ labels: U.WD_SHORT, values: d.byWeekday, fmt: String, title: 'Загрузка по дням недели' })}
      </section>

      <section class="card">
        <h3 class="card-title">Популярные услуги</h3>
        <div class="card-sub">визитов «Пришёл» за период</div>
        ${C.hBarChart({
          labels: d.services.map((s) => s.name),
          values: d.services.map((s) => s.count),
          fmt: (v, i) => `${v} · ${U.compactNum(d.services[i].sum)}`,
          title: 'Популярные услуги',
        })}
      </section>

      <section class="card">
        <h3 class="card-title">Топ-10 клиентов</h3>
        <div class="card-sub">по выручке за период</div>
        ${d.top.length ? `<ol class="rank-list">${d.top.map((x) => `
          <li><button type="button" class="rank-row" data-act="client" data-id="${esc(x.client.id)}">
            <span class="grow">${esc(x.client.name)}</span>
            <span class="muted small">${x.visits} ${U.plural(x.visits, ['визит', 'визита', 'визитов'])}</span>
            <b>${esc(U.money(x.sum))}</b>
          </button></li>`).join('')}</ol>` : C.empty()}
      </section>

      <section class="card">
        <h3 class="card-title">Давно не приходили</h3>
        <div class="card-sub">больше ${lostDays} ${U.plural(lostDays, ['дня', 'дней', 'дней'])} назад и без новой записи · ${lost.length} ${U.plural(lost.length, ['клиент', 'клиента', 'клиентов'])}</div>
        ${lost.length ? `<div class="lost-list">${lost.slice(0, 50).map(({ c, st }) => `
          <div class="lost-row">
            <button type="button" class="grow link-like" data-act="client" data-id="${esc(c.id)}">
              <b>${esc(c.name)}</b>
              <span class="muted small">не был(а) ${st.daysSince} ${U.plural(st.daysSince, ['день', 'дня', 'дней'])} · ${st.visits} ${U.plural(st.visits, ['визит', 'визита', 'визитов'])}</span>
            </button>
            ${c.phone ? `<a class="btn btn-sm btn-icon-only" href="${esc(M.telLink(c.phone))}" aria-label="Позвонить">${M.ICONS.call}</a>` : ''}
            ${M.hasContact(c) ? `<button type="button" class="btn btn-sm btn-icon-text" data-act="write" data-id="${esc(c.id)}">${M.ICONS.write}<span>Написать</span></button>` : ''}
          </div>`).join('')}</div>
          ${lost.length > 50 ? `<p class="muted small">Показаны первые 50.</p>` : ''}` : C.empty('Таких клиентов нет — отлично!')}
      </section>

      <section class="card">
        <h3 class="card-title">Ближайшие дни рождения</h3>
        <div class="card-sub">в следующие 30 дней</div>
        ${bdays.length ? `<div class="lost-list">${bdays.map(({ c, next, inDays, age }) => `
          <div class="lost-row">
            <button type="button" class="grow link-like" data-act="client" data-id="${esc(c.id)}">
              <b>${esc(c.name)}</b>
              <span class="muted small">${esc(U.fmtDate(next))} · ${inDays === 0 ? 'сегодня!' : inDays === 1 ? 'завтра' : `через ${inDays} ${U.plural(inDays, ['день', 'дня', 'дней'])}`}${age > 0 && age < 120 ? ` · исполнится ${age}` : ''}</span>
            </button>
            ${M.hasContact(c) ? `<button type="button" class="btn btn-sm btn-icon-text" data-act="write" data-id="${esc(c.id)}">${M.ICONS.write}<span>Написать</span></button>` : ''}
          </div>`).join('')}</div>` : C.empty('В ближайший месяц дней рождения нет')}
      </section>`;

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      switch (b.dataset.act) {
        case 'kind': av.kind = b.dataset.kind; av.offset = 0; MK.app.rerender(); break;
        case 'prev': av.offset--; MK.app.rerender(); break;
        case 'next': av.offset++; MK.app.rerender(); break;
        case 'client': MK.openClientCard(b.dataset.id); break;
        case 'write': M.openWriteSheet(S.getClient(b.dataset.id)); break;
        default: break;
      }
    });
    root.querySelectorAll('input[type="date"]').forEach((inp) => {
      inp.addEventListener('change', () => {
        if (!U.isYMD(inp.value)) return;
        av[inp.name] = inp.value;
        MK.app.rerender();
      });
    });
  }

  MK.views = MK.views || {};
  MK.views.analytics = { render };
})(window.MK = window.MK || {});

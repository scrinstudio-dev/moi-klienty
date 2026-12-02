/*
 * Связь с клиентом: звонок, WhatsApp, SMS, Telegram, Instagram.
 * Ничего не отправляется автоматически — открывается нужное приложение с готовым текстом.
 * Telegram принимает текст в ссылке (https://t.me/nick?text=…, см. core.telegram.org/api/links),
 * но старые версии Telegram параметр text не знают — поэтому текст ещё и копируется в буфер.
 * Instagram не умеет принимать текст в ссылке, поэтому текст только копируется в буфер обмена.
 */
(function (MK) {
  'use strict';
  const U = MK.utils;
  const S = MK.store;
  const { esc } = U;

  const PLACEHOLDERS = ['имя', 'дата', 'время', 'услуга', 'цена', 'мастер', 'салон'];

  function fillTemplate(tpl, ctx) {
    return String(tpl || '').replace(/\{(имя|дата|время|услуга|цена|мастер|салон)\}/gi,
      (m, key) => ctx[key.toLowerCase()] ?? '');
  }

  function contextFor(client, appt) {
    const master = appt && appt.masterId ? S.getMaster(appt.masterId) : null;
    return {
      'имя': client ? client.name : '',
      'дата': appt ? U.fmtDate(appt.date) : '',
      'время': appt ? appt.time : '',
      // Все услуги записи через запятую: «Стрижка, Укладка»
      'услуга': appt ? S.serviceNames(appt, ', ', '') : '',
      'цена': appt ? U.money(appt.price) : '',
      'мастер': master ? master.name : '',
      'салон': S.settings.businessName || MK.DEFAULTS.businessName,
    };
  }

  // Текст сообщения: про конкретную запись, про ближайшую запись клиента, либо «давно не виделись»
  function messageFor(client, appt) {
    const st = S.settings;
    let a = appt || null;
    if (!a && client) a = S.clientStats(client.id).upcoming;
    const tpl = a ? (st.messageTemplate || MK.DEFAULTS.messageTemplate) : (st.returnTemplate || MK.DEFAULTS.returnTemplate);
    return fillTemplate(tpl, contextFor(client, a)).trim();
  }

  // ---------- Ссылки ----------
  function telLink(phone) {
    return 'tel:' + String(phone || '').replace(/[^\d+]/g, '');
  }
  function waLink(phone, text) {
    return `https://wa.me/${U.phoneDigits(phone)}?text=${encodeURIComponent(text || '')}`;
  }
  // На iPhone формат sms:номер&body=текст, на остальных — sms:номер?body=текст
  function smsLink(phone, text) {
    const sep = U.isIOS() ? '&' : '?';
    return `sms:${String(phone || '').replace(/[^\d+]/g, '')}${sep}body=${encodeURIComponent(text || '')}`;
  }
  function igLink(nick) {
    return `https://ig.me/m/${encodeURIComponent(nick)}`;
  }
  // Текст, начинающийся с «@», Telegram принял бы за упоминание — добавляем пробел в начало
  function tgText(text) {
    const t = String(text || '');
    return t.startsWith('@') ? ' ' + t : t;
  }
  function tgLink(nick, text) {
    const q = text ? `?text=${encodeURIComponent(tgText(text))}` : '';
    return `https://t.me/${encodeURIComponent(nick)}${q}`;
  }
  // Чат по номеру: откроется, только если клиент разрешил находить себя в Telegram по номеру
  function tgPhoneLink(phone, text) {
    const q = text ? `?text=${encodeURIComponent(tgText(text))}` : '';
    return `https://t.me/+${U.phoneDigits(phone)}${q}`;
  }

  // Есть ли у клиента хоть один способ связи
  function hasContact(c) {
    return !!(c && (c.phone || c.instagram || c.telegram));
  }
  // Строка контактов под именем: телефон · @instagram · TG @telegram
  function contactLine(c) {
    if (!c) return '';
    return [
      U.formatPhone(c.phone),
      c.instagram ? '@' + c.instagram : '',
      c.telegram ? 'TG @' + c.telegram : '',
    ].filter(Boolean).join(' · ') || 'нет контактов';
  }

  // ---------- Буфер обмена ----------
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.fontSize = '16px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
  // Вызывать синхронно из обработчика нажатия (требование iOS).
  // action — необязательная кнопка в тосте (например, «Отметить уведомлённым»).
  function copyText(text, okMessage, action) {
    const done = () => MK.ui.toast(okMessage || 'Текст скопирован', 'success', action ? 10000 : 4000, action ? { action } : undefined);
    const fail = () => {
      MK.ui.toast('Не получилось скопировать текст. Наберите его в чате вручную.', 'error');
      if (action) MK.ui.toast('Сообщили клиенту о записи?', 'info', 10000, { action });
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => (fallbackCopy(text) ? done() : fail()));
    } else if (fallbackCopy(text)) done();
    else fail();
  }

  // ---------- Отметка «Клиент уведомлён» ----------
  // Отмечает запись и показывает тост с кнопкой «Отменить»
  function markNotified(id) {
    return S.setNotified(id, true).then(() => {
      MK.ui.toast('Отмечено: клиент уведомлён', 'success', 6000, {
        action: { label: 'Отменить', onClick: () => { S.setNotified(id, false).catch(MK.reportError); } },
      });
    }).catch(MK.reportError);
  }
  function notifyAction(id) {
    return { label: 'Отметить уведомлённым', onClick: () => { markNotified(id); } };
  }

  /*
   * Нажатия на кнопки связи:
   *  data-copy — перед переходом копируем текст (Telegram, Instagram); data-copy-msg — текст тоста;
   *  data-notify-id — после перехода предлагаем «Отметить уведомлённым» (сами не отмечаем).
   */
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-copy], a[data-notify-id]');
    if (!a) return;
    const id = a.getAttribute('data-notify-id');
    const action = id ? notifyAction(id) : null;
    if (a.hasAttribute('data-copy')) {
      copyText(a.getAttribute('data-copy'), a.getAttribute('data-copy-msg') || 'Текст скопирован — вставьте его в чат', action);
    } else if (action) {
      MK.ui.toast('Сообщили клиенту о записи?', 'info', 10000, { action });
    }
  });

  // ---------- Кнопки связи ----------
  const ICONS = {
    call: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8a15.1 15.1 0 006.6 6.6l2.2-2.2a1 1 0 011-.25 11.4 11.4 0 003.6.57 1 1 0 011 1V20a1 1 0 01-1 1A17 17 0 013 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.57a1 1 0 01-.25 1z" fill="currentColor"/></svg>',
    wa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 00-7.8 13.5L3 21l4.6-1.2A9 9 0 1012 3zm0 1.6a7.4 7.4 0 11-3.8 13.8l-.3-.2-2.7.7.7-2.6-.2-.3A7.4 7.4 0 0112 4.6zm-3 3.6c-.2 0-.5 0-.7.3-.3.3-1 1-1 2.3s1 2.7 1.1 2.9c.2.2 2 3 4.8 4.1 2.3.9 2.8.7 3.3.7s1.6-.7 1.8-1.3c.2-.6.2-1.2.2-1.3l-.5-.3-1.8-.9c-.3-.1-.4-.1-.6.1l-.8 1c-.2.2-.3.2-.6.1a6 6 0 01-3-2.6c-.2-.4.2-.4.6-1.2.1-.2 0-.3 0-.4l-.8-2c-.2-.5-.4-.5-.6-.5z" fill="currentColor"/></svg>',
    sms: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 012 2v10a2 2 0 01-2 2H8l-4 3.5V6a2 2 0 012-2zm3 6.2a1.3 1.3 0 100 2.6 1.3 1.3 0 000-2.6zm5 0a1.3 1.3 0 100 2.6 1.3 1.3 0 000-2.6zm5 0a1.3 1.3 0 100 2.6 1.3 1.3 0 000-2.6z" fill="currentColor"/></svg>',
    tg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.4 4.2L2.9 11.3c-1 .4-1 1.4 0 1.7l4.6 1.4 1.8 5.4c.2.6.9.8 1.4.4l2.6-2.1 4.7 3.4c.6.4 1.4.1 1.6-.6l3.2-15.3c.2-.9-.6-1.6-1.4-1.4zM9.6 14.3l-.4 3.6-1.2-3.9 9.3-6.6-7.7 6.9z" fill="currentColor"/></svg>',
    ig: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.3" cy="6.7" r="1.2" fill="currentColor"/></svg>',
    write: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a1 1 0 011 1v10a1 1 0 01-1 1H9l-5 4V6a1 1 0 011-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  };

  /*
   * HTML кнопок связи: Позвонить, WhatsApp, SMS, Telegram, Instagram (только доступные).
   * opts.notifyId — id записи: после нажатия предложим «Отметить уведомлённым».
   * Все пользовательские данные экранируются.
   */
  function contactButtonsHTML(client, text, opts = {}) {
    if (!client) return '';
    const parts = [];
    const phoneOk = U.isPhoneComplete(client.phone);
    const notify = opts.notifyId ? ` data-notify-id="${esc(opts.notifyId)}"` : '';
    if (client.phone) {
      parts.push(`<a class="btn btn-contact" href="${esc(telLink(client.phone))}"${notify}>${ICONS.call}<span>Позвонить</span></a>`);
    }
    if (phoneOk) {
      parts.push(`<a class="btn btn-contact btn-wa" href="${esc(waLink(client.phone, text))}" target="_blank" rel="noopener"${notify}>${ICONS.wa}<span>WhatsApp</span></a>`);
    }
    if (client.phone) {
      parts.push(`<a class="btn btn-contact" href="${esc(smsLink(client.phone, text))}"${notify}>${ICONS.sms}<span>SMS</span></a>`);
    }
    if (client.telegram) {
      parts.push(`<a class="btn btn-contact btn-tg" href="${esc(tgLink(client.telegram, text))}" target="_blank" rel="noopener" data-copy="${esc(text)}" data-copy-msg="Текст подставлен в Telegram (и скопирован на всякий случай)"${notify}>${ICONS.tg}<span>Telegram</span></a>`);
    } else if (phoneOk) {
      // Ника нет — пробуем открыть чат по номеру телефона (кнопка с ником приоритетнее)
      parts.push(`<a class="btn btn-contact btn-tg" href="${esc(tgPhoneLink(client.phone, text))}" target="_blank" rel="noopener" title="Чат откроется, только если клиент разрешил находить себя в Telegram по номеру" data-copy="${esc(text)}" data-copy-msg="Текст подставлен в Telegram (и скопирован на всякий случай). По номеру чат откроется, только если клиент разрешил находить себя по номеру."${notify}>${ICONS.tg}<span>Telegram <small>по номеру</small></span></a>`);
    }
    if (client.instagram) {
      parts.push(`<a class="btn btn-contact btn-ig" href="${esc(igLink(client.instagram))}" target="_blank" rel="noopener" data-copy="${esc(text)}"${notify}>${ICONS.ig}<span>Instagram</span></a>`);
    }
    if (!parts.length) return '<p class="muted small">Нет контактов — добавьте телефон, Telegram или Instagram в карточке клиента.</p>';
    return `<div class="contact-row">${parts.join('')}</div>`;
  }

  // Окно «Написать»: можно поправить текст, затем выбрать WhatsApp / SMS / Telegram / Instagram
  function openWriteSheet(client, appt) {
    if (!client) return;
    const text = messageFor(client, appt);
    // Запись ещё не отмечена «уведомлён» — после нажатия предложим отметить
    const notifyId = appt && appt.status === 'scheduled' && !appt.notifiedAt ? appt.id : null;
    const hints = [];
    if (client.telegram) {
      hints.push('Telegram: текст подставится в поле сообщения сам (и на всякий случай скопируется).');
    } else if (U.isPhoneComplete(client.phone)) {
      hints.push('Telegram по номеру: чат откроется, только если клиент разрешил находить себя по номеру. Надёжнее добавить клиенту ник Telegram.');
    }
    if (client.instagram) {
      hints.push('Instagram не умеет вставлять текст сам: при нажатии мы скопируем его — просто вставьте в чат (долгое нажатие → «Вставить»).');
    }
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <label class="field">
        <span class="field-label">Текст сообщения</span>
        <textarea class="input" rows="4">${esc(text)}</textarea>
      </label>
      <div class="write-buttons"></div>
      ${hints.map((h) => `<p class="hint">${esc(h)}</p>`).join('')}`;
    const ta = wrap.querySelector('textarea');
    const box = wrap.querySelector('.write-buttons');
    const update = () => { box.innerHTML = contactButtonsHTML(client, ta.value, { notifyId }); };
    update();
    ta.addEventListener('input', U.debounce(update, 150));
    MK.ui.openModal({ title: `Написать: ${client.name}`, content: wrap, dismissible: true });
  }

  MK.messaging = {
    PLACEHOLDERS, ICONS,
    fillTemplate, contextFor, messageFor,
    telLink, waLink, smsLink, igLink, tgLink, tgPhoneLink,
    hasContact, contactLine, markNotified,
    copyText, contactButtonsHTML, openWriteSheet,
  };
})(window.MK = window.MK || {});

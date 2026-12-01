/*
 * Связь с клиентом: звонок, WhatsApp, SMS, Instagram.
 * Ничего не отправляется автоматически — открывается нужное приложение с готовым текстом.
 * Instagram не умеет принимать текст в ссылке, поэтому текст копируется в буфер обмена.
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
    const service = appt ? S.getService(appt.serviceId) : null;
    const master = appt && appt.masterId ? S.getMaster(appt.masterId) : null;
    return {
      'имя': client ? client.name : '',
      'дата': appt ? U.fmtDate(appt.date) : '',
      'время': appt ? appt.time : '',
      'услуга': service ? service.name : '',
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
  // Вызывать синхронно из обработчика нажатия (требование iOS)
  function copyText(text, okMessage) {
    const done = () => MK.ui.toast(okMessage || 'Текст скопирован', 'success', 4000);
    const fail = () => MK.ui.toast('Не получилось скопировать текст. Наберите его в чате вручную.', 'error');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => (fallbackCopy(text) ? done() : fail()));
    } else if (fallbackCopy(text)) done();
    else fail();
  }

  // Любая ссылка с data-copy копирует текст перед переходом (кнопки Instagram)
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-copy]');
    if (!a) return;
    copyText(a.getAttribute('data-copy'), 'Текст скопирован — вставьте его в чат');
  });

  // ---------- Кнопки связи ----------
  const ICONS = {
    call: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8a15.1 15.1 0 006.6 6.6l2.2-2.2a1 1 0 011-.25 11.4 11.4 0 003.6.57 1 1 0 011 1V20a1 1 0 01-1 1A17 17 0 013 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.57a1 1 0 01-.25 1z" fill="currentColor"/></svg>',
    wa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 00-7.8 13.5L3 21l4.6-1.2A9 9 0 1012 3zm0 1.6a7.4 7.4 0 11-3.8 13.8l-.3-.2-2.7.7.7-2.6-.2-.3A7.4 7.4 0 0112 4.6zm-3 3.6c-.2 0-.5 0-.7.3-.3.3-1 1-1 2.3s1 2.7 1.1 2.9c.2.2 2 3 4.8 4.1 2.3.9 2.8.7 3.3.7s1.6-.7 1.8-1.3c.2-.6.2-1.2.2-1.3l-.5-.3-1.8-.9c-.3-.1-.4-.1-.6.1l-.8 1c-.2.2-.3.2-.6.1a6 6 0 01-3-2.6c-.2-.4.2-.4.6-1.2.1-.2 0-.3 0-.4l-.8-2c-.2-.5-.4-.5-.6-.5z" fill="currentColor"/></svg>',
    sms: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 012 2v10a2 2 0 01-2 2H8l-4 3.5V6a2 2 0 012-2zm3 6.2a1.3 1.3 0 100 2.6 1.3 1.3 0 000-2.6zm5 0a1.3 1.3 0 100 2.6 1.3 1.3 0 000-2.6zm5 0a1.3 1.3 0 100 2.6 1.3 1.3 0 000-2.6z" fill="currentColor"/></svg>',
    ig: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.3" cy="6.7" r="1.2" fill="currentColor"/></svg>',
    write: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a1 1 0 011 1v10a1 1 0 01-1 1H9l-5 4V6a1 1 0 011-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  };

  /*
   * HTML кнопок связи: Позвонить, WhatsApp, SMS, Instagram (только доступные).
   * Все пользовательские данные экранируются.
   */
  function contactButtonsHTML(client, text) {
    if (!client) return '';
    const parts = [];
    const phoneOk = U.isPhoneComplete(client.phone);
    if (client.phone) {
      parts.push(`<a class="btn btn-contact" href="${esc(telLink(client.phone))}">${ICONS.call}<span>Позвонить</span></a>`);
    }
    if (phoneOk) {
      parts.push(`<a class="btn btn-contact btn-wa" href="${esc(waLink(client.phone, text))}" target="_blank" rel="noopener">${ICONS.wa}<span>WhatsApp</span></a>`);
    }
    if (client.phone) {
      parts.push(`<a class="btn btn-contact" href="${esc(smsLink(client.phone, text))}">${ICONS.sms}<span>SMS</span></a>`);
    }
    if (client.instagram) {
      parts.push(`<a class="btn btn-contact btn-ig" href="${esc(igLink(client.instagram))}" target="_blank" rel="noopener" data-copy="${esc(text)}">${ICONS.ig}<span>Instagram</span></a>`);
    }
    if (!parts.length) return '<p class="muted small">Нет телефона и Instagram — добавьте контакт в карточке клиента.</p>';
    return `<div class="contact-row">${parts.join('')}</div>`;
  }

  // Окно «Написать»: можно поправить текст, затем выбрать WhatsApp / SMS / Instagram
  function openWriteSheet(client, appt) {
    if (!client) return;
    const text = messageFor(client, appt);
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <label class="field">
        <span class="field-label">Текст сообщения</span>
        <textarea class="input" rows="4">${esc(text)}</textarea>
      </label>
      <div class="write-buttons"></div>
      ${client.instagram ? '<p class="hint">Instagram не умеет вставлять текст сам: при нажатии мы скопируем его — просто вставьте в чат (долгое нажатие → «Вставить»).</p>' : ''}`;
    const ta = wrap.querySelector('textarea');
    const box = wrap.querySelector('.write-buttons');
    const update = () => { box.innerHTML = contactButtonsHTML(client, ta.value); };
    update();
    ta.addEventListener('input', U.debounce(update, 150));
    MK.ui.openModal({ title: `Написать: ${client.name}`, content: wrap, dismissible: true });
  }

  MK.messaging = {
    PLACEHOLDERS, ICONS,
    fillTemplate, contextFor, messageFor,
    telLink, waLink, smsLink, igLink,
    copyText, contactButtonsHTML, openWriteSheet,
  };
})(window.MK = window.MK || {});

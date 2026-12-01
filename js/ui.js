/*
 * Элементы интерфейса: всплывающие сообщения (тосты) и собственные модальные окна.
 * Системные alert/confirm не используем — в приложении с экрана «Домой» они выглядят чужеродно.
 */
(function (MK) {
  'use strict';
  const { esc } = MK.utils;

  // ---------- Тосты ----------
  function toast(message, type = 'info', duration) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.textContent = message;
    root.appendChild(el);
    // Не копим больше трёх сообщений
    while (root.children.length > 3) root.firstElementChild.remove();
    requestAnimationFrame(() => el.classList.add('show'));
    const ms = duration || (type === 'error' ? 5000 : 3000);
    const hide = () => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    };
    const timer = setTimeout(hide, ms);
    el.addEventListener('click', () => { clearTimeout(timer); hide(); });
  }

  // ---------- Модальные окна ----------
  const stack = [];

  function updateBodyLock() {
    document.body.classList.toggle('modal-open', stack.length > 0);
  }

  /*
   * openModal({ title, content, actions, onClose, dismissible, className })
   *  content — строка HTML (уже экранированная!) или DOM-элемент;
   *  actions — [{ label, cls: 'primary'|'danger'|'secondary'|'ghost', onClick(modal) }]
   *            onClick может вернуть false (или Promise<false>), чтобы окно осталось открытым.
   *  dismissible — закрывать ли по тапу на затемнение (для форм — нет, чтобы не потерять ввод).
   */
  function openModal({ title, content = '', actions = [], onClose, dismissible = false, className = '' }) {
    const root = document.getElementById('modal-root');
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal ${esc(className)}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="modal-head">
          <h2 class="modal-title">${esc(title)}</h2>
          <button type="button" class="icon-btn modal-close" aria-label="Закрыть">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
          </button>
        </div>
        <div class="modal-body"></div>
        <div class="modal-foot"></div>
      </div>`;
    const modalEl = overlay.querySelector('.modal');
    const body = overlay.querySelector('.modal-body');
    const foot = overlay.querySelector('.modal-foot');
    if (typeof content === 'string') body.innerHTML = content;
    else if (content) body.appendChild(content);

    let closed = false;
    const modal = {
      el: modalEl,
      body,
      foot,
      overlay,
      close() {
        if (closed) return;
        closed = true;
        const i = stack.indexOf(modal);
        if (i >= 0) stack.splice(i, 1);
        overlay.classList.remove('show');
        setTimeout(() => overlay.remove(), 200);
        updateBodyLock();
        if (onClose) {
          try { onClose(); } catch (e) { console.error(e); }
        }
      },
      setTitle(t) { overlay.querySelector('.modal-title').textContent = t; },
      setActions(list) { renderActions(list); },
      get isClosed() { return closed; },
    };

    function renderActions(list) {
      foot.innerHTML = '';
      foot.hidden = !list.length;
      list.forEach((a) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `btn btn-${a.cls || 'secondary'}`;
        b.textContent = a.label;
        // Обработчик вызывается синхронно прямо в событии нажатия:
        // это важно для navigator.share и буфера обмена на iPhone.
        b.addEventListener('click', () => {
          let res;
          try {
            res = a.onClick ? a.onClick(modal) : undefined;
          } catch (e) {
            MK.reportError(e);
            return;
          }
          if (res && typeof res.then === 'function') {
            b.disabled = true;
            res.then((r) => { if (r !== false) modal.close(); })
              .catch((e) => MK.reportError(e))
              .finally(() => { b.disabled = false; });
          } else if (res !== false) {
            modal.close();
          }
        });
        foot.appendChild(b);
      });
    }
    renderActions(actions);

    overlay.querySelector('.modal-close').addEventListener('click', () => modal.close());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay && dismissible) modal.close();
    });

    root.appendChild(overlay);
    stack.push(modal);
    updateBodyLock();
    requestAnimationFrame(() => overlay.classList.add('show'));
    return modal;
  }

  function topModal() {
    return stack[stack.length - 1] || null;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && stack.length) topModal().close();
  });

  // Подтверждение: возвращает Promise<boolean>
  function confirmDialog({ title = 'Подтвердите действие', message = '', ok = 'Да', cancel = 'Отмена', danger = false }) {
    return new Promise((resolve) => {
      let result = false;
      openModal({
        title,
        className: 'modal-small',
        dismissible: true,
        content: `<p class="dialog-text">${esc(message)}</p>`,
        onClose: () => resolve(result),
        actions: [
          { label: cancel, cls: 'secondary', onClick: () => { result = false; } },
          { label: ok, cls: danger ? 'danger' : 'primary', onClick: () => { result = true; } },
        ],
      });
    });
  }

  // Выбор из нескольких вариантов: Promise<value | null>
  function choose({ title, message = '', html = '', options = [] }) {
    return new Promise((resolve) => {
      let result = null;
      openModal({
        title,
        className: 'modal-small modal-choice',
        dismissible: true,
        content: (message ? `<p class="dialog-text">${esc(message)}</p>` : '') + html,
        onClose: () => resolve(result),
        actions: options.map((o) => ({
          label: o.label,
          cls: o.cls || 'secondary',
          onClick: () => { result = o.value; },
        })),
      });
    });
  }

  // Дружелюбное сообщение об ошибке (без технических терминов)
  function friendlyError(err) {
    const name = err && (err.name || '');
    const msg = String((err && err.message) || err || '');
    if (name === 'QuotaExceededError' || /quota/i.test(msg)) {
      return 'На телефоне закончилось место для данных. Освободите память и сохраните резервную копию.';
    }
    if (name === 'NO_STORAGE' || /indexeddb|database/i.test(msg)) {
      return 'Не удалось сохранить данные. Перезапустите приложение. Если повторится — сохраните копию в Настройках.';
    }
    if (err && err.userMessage) return err.userMessage;
    return 'Что-то пошло не так. Попробуйте ещё раз — если ошибка повторяется, перезапустите приложение.';
  }

  let lastErrorAt = 0;
  // Общая точка сообщения об ошибке: в консоль — подробно, пользователю — понятно и без спама
  MK.reportError = function (err) {
    console.error(err);
    const now = Date.now();
    if (now - lastErrorAt < 1500) return;
    lastErrorAt = now;
    toast(friendlyError(err), 'error');
  };

  // Ошибка, текст которой можно показать пользователю как есть
  MK.UserError = class UserError extends Error {
    constructor(message) {
      super(message);
      this.name = 'UserError';
      this.userMessage = message;
    }
  };

  MK.ui = { toast, openModal, confirmDialog, choose, friendlyError, topModal };
})(window.MK = window.MK || {});

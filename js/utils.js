/*
 * Вспомогательные функции: экранирование HTML, даты (строго в локальном времени),
 * деньги, телефоны, Instagram, CSV, сохранение файлов, определение устройства.
 */
(function (MK) {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');

  // ---------- Безопасность: экранирование пользовательских строк для вставки в HTML ----------
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
  function esc(value) {
    return String(value ?? '').replace(/[&<>"'`]/g, (c) => ESC_MAP[c]);
  }

  // ---------- Идентификаторы ----------
  function uid() {
    try {
      if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    } catch (e) { /* небезопасный контекст — используем запасной вариант */ }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  }

  function nowISO() {
    return new Date().toISOString(); // метка времени изменения (UTC — только для сравнения «что свежее»)
  }

  // ---------- Даты. ВАЖНО: YYYY-MM-DD всегда из локального времени, без toISOString ----------
  const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const WD_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']; // неделя с понедельника
  const WD_FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

  function toYMD(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function parseYMD(s) {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }
  function isYMD(s) {
    return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
  }
  function todayYMD() {
    return toYMD(new Date());
  }
  function addDays(ymd, n) {
    const d = parseYMD(ymd);
    d.setDate(d.getDate() + n);
    return toYMD(d);
  }
  // Разница в днях b − a (округление спасает от перехода на летнее время)
  function daysBetween(a, b) {
    return Math.round((parseYMD(b) - parseYMD(a)) / 86400000);
  }
  // Индекс дня недели: 0 — понедельник … 6 — воскресенье
  function weekdayIdx(ymd) {
    return (parseYMD(ymd).getDay() + 6) % 7;
  }
  function weekStart(ymd) {
    return addDays(ymd, -weekdayIdx(ymd));
  }
  function fmtDate(ymd, withYear) {
    if (!isYMD(ymd)) return '';
    const d = parseYMD(ymd);
    const showYear = withYear === true || (withYear !== false && d.getFullYear() !== new Date().getFullYear());
    return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}${showYear ? ' ' + d.getFullYear() : ''}`;
  }
  function fmtDateNum(ymd) {
    if (!isYMD(ymd)) return '';
    const [y, m, d] = ymd.split('-');
    return `${d}.${m}.${y}`;
  }
  function fmtDayTitle(ymd) {
    const t = todayYMD();
    const diff = daysBetween(t, ymd);
    const base = fmtDate(ymd);
    if (diff === 0) return `Сегодня, ${base}`;
    if (diff === 1) return `Завтра, ${base}`;
    if (diff === -1) return `Вчера, ${base}`;
    return `${WD_SHORT[weekdayIdx(ymd)]}, ${base}`;
  }
  function fmtDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function timeToMin(t) {
    const [h, m] = String(t || '0:0').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }
  function minToTime(min) {
    const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(min)));
    return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  }
  function nowMinutes() {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }
  // Имя файла: ГГГГ-ММ-ДД-ЧЧММ
  function fileStamp(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  }

  // ---------- Числа и деньги ----------
  const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  function num(n) {
    return nf.format(Math.round(Number(n) || 0));
  }
  function money(n) {
    return num(n) + ' ' + MK.DEFAULTS.currency;
  }
  function compactNum(n) {
    const v = Number(n) || 0;
    const a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace('.', ',').replace(/,0$/, '') + 'м';
    if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace('.', ',').replace(/,0$/, '') + 'к';
    return String(Math.round(v));
  }
  function pct(part, total) {
    if (!total) return '0%';
    const p = (part / total) * 100;
    return (p < 10 && p > 0 ? p.toFixed(1).replace('.', ',') : Math.round(p)) + '%';
  }
  // plural(5, ['клиент', 'клиента', 'клиентов'])
  function plural(n, forms) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }
  function toInt(v, def = 0) {
    const n = parseInt(String(v ?? '').replace(/\s/g, ''), 10);
    return Number.isFinite(n) ? n : def;
  }

  // ---------- Телефоны ----------
  // Приводит номер к виду +7XXXXXXXXXX / +375XXXXXXXXX и т. п.
  // 8XXXXXXXXXX → +7XXXXXXXXXX; 7XXXXXXXXXX → +7…; 10 цифр → +{код страны}…; «+» и «00» сохраняют международный код.
  function normalizePhone(input) {
    const s = String(input ?? '').trim();
    if (!s) return '';
    const intl = s.startsWith('+') || s.startsWith('00');
    let digits = s.replace(/\D/g, '');
    if (s.startsWith('00')) digits = digits.slice(2);
    if (!digits) return '';
    if (intl) return '+' + digits;
    if (digits.length === 11 && digits[0] === '8') return '+7' + digits.slice(1);
    if (digits.length === 11 && digits[0] === '7') return '+' + digits;
    if (digits.length === 10) return '+' + MK.DEFAULTS.countryCode + digits;
    if (digits.length > 11) return '+' + digits;
    return digits; // короткий номер — оставляем как ввели (покажем предупреждение)
  }
  function isPhoneComplete(p) {
    return /^\+\d{10,15}$/.test(String(p || ''));
  }
  function phoneDigits(p) {
    return String(p || '').replace(/\D/g, '');
  }
  function formatPhone(p) {
    const s = String(p || '');
    const m = s.match(/^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/);
    if (m) return `+7 ${m[1]} ${m[2]}-${m[3]}-${m[4]}`;
    const b = s.match(/^\+375(\d{2})(\d{3})(\d{2})(\d{2})$/);
    if (b) return `+375 ${b[1]} ${b[2]}-${b[3]}-${b[4]}`;
    return s;
  }

  // ---------- Instagram ----------
  // Принимает «@nick», «nick», «instagram.com/nick», «https://www.instagram.com/nick/?hl=ru» → «nick»
  function normalizeInstagram(input) {
    let s = String(input ?? '').trim();
    if (!s) return '';
    const m = s.match(/(?:instagram\.com|instagr\.am|ig\.me\/m)\/([^/?#\s]+)/i);
    if (m) s = m[1];
    s = s.replace(/^@+/, '').replace(/\/+$/, '').trim().toLowerCase();
    return s;
  }
  function isInstagramValid(nick) {
    return /^[a-z0-9._]{1,30}$/.test(String(nick || ''));
  }

  // ---------- CSV ----------
  function csvCell(v) {
    let s = String(v ?? '');
    // Защита от «формул» при открытии в Excel
    if (/^[=@]/.test(s)) s = "'" + s;
    return /[";,\n\r\t]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  // UTF-8 с BOM, разделитель «;» — так файл правильно открывается в Excel и Numbers
  function toCSV(rows) {
    return '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
  }
  function detectDelimiter(text) {
    const line = String(text).split(/\r?\n/).find((l) => l.trim()) || '';
    let inQ = false;
    const counts = { ';': 0, ',': 0, '\t': 0 };
    for (const ch of line) {
      if (ch === '"') inQ = !inQ;
      else if (!inQ && ch in counts) counts[ch]++;
    }
    if (counts[';'] >= counts[','] && counts[';'] >= counts['\t'] && counts[';'] > 0) return ';';
    if (counts['\t'] > counts[',']) return '\t';
    return counts[','] > 0 ? ',' : ';';
  }
  function parseCSV(text, delim) {
    const src = String(text || '').replace(/^﻿/, '');
    const d = delim || detectDelimiter(src);
    const rows = [];
    let row = [];
    let cell = '';
    let inQ = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQ) {
        if (ch === '"') {
          if (src[i + 1] === '"') { cell += '"'; i++; } else inQ = false;
        } else cell += ch;
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === d) {
        row.push(cell); cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        rows.push(row); row = [];
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows
      .map((r) => r.map((c) => c.trim()))
      .filter((r) => r.some((c) => c !== ''));
  }

  // ---------- Устройство и режим запуска ----------
  function isIOS() {
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isMobileDevice() {
    return isIOS() || /Android|Mobi/i.test(navigator.userAgent || '');
  }
  function isStandalone() {
    return navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  }

  // ---------- Файлы: «Поделиться» (iPhone) или обычное скачивание ----------
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  /*
   * Сохраняет файлы. На телефоне — через меню «Поделиться» (там есть «Сохранить в Файлы»),
   * если браузер это умеет (navigator.canShare({files})). Иначе — обычное скачивание.
   * На компьютере сразу скачиваем: системное меню «Поделиться» на ПК неудобно для сохранения.
   * ВАЖНО: вызывать прямо из обработчика нажатия, без await до этой функции —
   * иначе iOS не откроет меню «Поделиться».
   * Возвращает 'shared' | 'downloaded' | 'cancelled'.
   */
  async function shareOrDownload(files, title) {
    if (isMobileDevice() && navigator.share && navigator.canShare) {
      let can = false;
      try { can = navigator.canShare({ files }); } catch (e) { can = false; }
      if (can) {
        try {
          await navigator.share({ files, title });
          return 'shared';
        } catch (e) {
          if (e && e.name === 'AbortError') return 'cancelled'; // пользователь закрыл меню — это не ошибка
          // Другая ошибка — пробуем обычное скачивание ниже
        }
      }
    }
    for (let i = 0; i < files.length; i++) {
      downloadBlob(files[i], files[i].name);
      if (i < files.length - 1) await sleep(500);
    }
    return 'downloaded';
  }

  // ---------- Разное ----------
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
  function debounce(fn, ms) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  }
  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
  }
  function lc(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е');
  }

  MK.utils = {
    pad, esc, uid, nowISO,
    MONTHS_GEN, MONTHS_NOM, MONTHS_SHORT, WD_SHORT, WD_FULL,
    toYMD, parseYMD, isYMD, todayYMD, addDays, daysBetween, weekdayIdx, weekStart,
    fmtDate, fmtDateNum, fmtDayTitle, fmtDateTime, timeToMin, minToTime, nowMinutes, fileStamp,
    num, money, compactNum, pct, plural, toInt,
    normalizePhone, isPhoneComplete, phoneDigits, formatPhone,
    normalizeInstagram, isInstagramValid,
    csvCell, toCSV, detectDelimiter, parseCSV,
    isIOS, isMobileDevice, isStandalone,
    downloadBlob, shareOrDownload,
    sleep, debounce, initials, lc,
  };
})(window.MK = window.MK || {});

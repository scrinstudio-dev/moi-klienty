/*
 * Service Worker «Мои клиенты»: сохраняет файлы приложения на телефоне, чтобы оно работало без интернета.
 *
 * ВАЖНО ПРИ ОБНОВЛЕНИИ ПРИЛОЖЕНИЯ: после загрузки изменённых файлов на сайт
 * ОБЯЗАТЕЛЬНО увеличьте VERSION (например, '1.0.0' → '1.0.1').
 * Тогда телефон скачает новую версию и покажет баннер «Доступно обновление — Обновить».
 *
 * Данные клиентов здесь не хранятся и никуда не отправляются — только файлы программы.
 */
const VERSION = '1.1.0';
const CACHE_PREFIX = 'moi-klienty-';
const CACHE_NAME = CACHE_PREFIX + VERSION;

// Основные файлы — без них приложение не запустится
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/config.js',
  './js/utils.js',
  './js/ui.js',
  './js/db.js',
  './js/store.js',
  './js/messaging.js',
  './js/calendar.js',
  './js/charts.js',
  './js/backup.js',
  './js/views/appointments.js',
  './js/views/clients.js',
  './js/views/analytics.js',
  './js/views/settings.js',
  './js/main.js',
  './icons/icon.svg',
];

// Иконки PNG — кэшируем по отдельности: если какой-то файл не загружен, приложение всё равно установится
const OPTIONAL_ASSETS = [
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icon-generator.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // cache: 'reload' — берём свежие файлы с сервера, а не из кэша браузера
    await cache.addAll(CORE_ASSETS.map((url) => new Request(url, { cache: 'reload' })));
    await Promise.all(OPTIONAL_ASSETS.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res.ok) await cache.put(url, res);
      } catch (e) { /* файла нет — не страшно */ }
    }));
    // skipWaiting НЕ вызываем сразу: ждём, пока пользователь нажмёт «Обновить»
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Пользователь нажал «Обновить» в баннере
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // внешние ссылки не трогаем

  // Открытие страницы приложения — всегда из кэша (работает в авиарежиме)
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;
      const index = await cache.match('./index.html');
      if (index) return index;
      return fetch(req);
    })());
    return;
  }

  // Остальные файлы: сначала кэш, затем сеть (и сохраняем в кэш)
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch (e) {
      return new Response('', { status: 504, statusText: 'Нет соединения' });
    }
  })());
});

/*
 * Маленькая обёртка над IndexedDB (хранилище браузера на самом телефоне).
 * Хранилища: clients, services, masters, appointments (ключ id) и settings (одна запись id = 'main').
 */
(function (MK) {
  'use strict';

  const STORES = ['clients', 'services', 'masters', 'appointments', 'settings'];
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window) || !window.indexedDB) {
        const e = new Error('Хранилище недоступно');
        e.name = 'NO_STORAGE';
        reject(e);
        return;
      }
      let req;
      try {
        req = indexedDB.open(MK.APP.dbName, MK.APP.dbVersion);
      } catch (e) {
        e.name = 'NO_STORAGE';
        reject(e);
        return;
      }

      // Миграции схемы базы. Каждая версия добавляет свои изменения поверх предыдущих.
      req.onupgradeneeded = (ev) => {
        const db = req.result;
        const oldVersion = ev.oldVersion || 0;
        if (oldVersion < 1) {
          const clients = db.createObjectStore('clients', { keyPath: 'id' });
          clients.createIndex('phone', 'phone', { unique: false });
          clients.createIndex('instagram', 'instagram', { unique: false });
          db.createObjectStore('services', { keyPath: 'id' });
          db.createObjectStore('masters', { keyPath: 'id' });
          const appts = db.createObjectStore('appointments', { keyPath: 'id' });
          appts.createIndex('date', 'date', { unique: false });
          appts.createIndex('clientId', 'clientId', { unique: false });
          db.createObjectStore('settings', { keyPath: 'id' });
        }
        // Пример будущей миграции:
        // if (oldVersion < 2) { req.transaction.objectStore('clients').createIndex('name', 'name'); }
      };

      req.onsuccess = () => {
        const db = req.result;
        // Если открыта другая вкладка с более новой версией — закрываемся, чтобы не мешать обновлению
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
          if (MK.ui) MK.ui.toast('Приложение обновилось в другом окне. Перезапустите его.', 'info', 6000);
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        const e = req.error || new Error('Не удалось открыть базу');
        reject(e);
      };
      req.onblocked = () => {
        if (MK.ui) MK.ui.toast('Закройте другие вкладки с приложением и откройте его снова.', 'info', 6000);
      };
    });
    return dbPromise;
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Запись в базу прервана'));
    });
  }

  async function getAll(store) {
    const db = await open();
    return reqToPromise(db.transaction(store, 'readonly').objectStore(store).getAll());
  }
  async function get(store, key) {
    const db = await open();
    return reqToPromise(db.transaction(store, 'readonly').objectStore(store).get(key));
  }
  async function put(store, value) {
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    await txDone(tx);
    return value;
  }
  async function putMany(store, values) {
    if (!values.length) return;
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    values.forEach((v) => os.put(v));
    await txDone(tx);
  }
  async function remove(store, key) {
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    await txDone(tx);
  }
  async function removeMany(store, keys) {
    if (!keys.length) return;
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    keys.forEach((k) => os.delete(k));
    await txDone(tx);
  }

  // Полная замена всех данных одной транзакцией: либо всё, либо ничего
  async function replaceAll(data) {
    const db = await open();
    const tx = db.transaction(STORES, 'readwrite');
    STORES.forEach((name) => {
      const os = tx.objectStore(name);
      os.clear();
      const items = name === 'settings' ? (data.settings ? [data.settings] : []) : (data[name] || []);
      items.forEach((v) => os.put(v));
    });
    await txDone(tx);
  }

  async function clearAll() {
    const db = await open();
    const tx = db.transaction(STORES, 'readwrite');
    STORES.forEach((name) => tx.objectStore(name).clear());
    await txDone(tx);
  }

  MK.db = { STORES, open, getAll, get, put, putMany, remove, removeMany, replaceAll, clearAll };
})(window.MK = window.MK || {});

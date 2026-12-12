/* IndexedDB 封装：书籍、词典、进度、在线查询缓存 */
const Store = (() => {
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('enlearn', 4);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('dict')) db.createObjectStore('dict', { keyPath: 'word' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('progress')) db.createObjectStore('progress', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache', { keyPath: 'word' });
        if (!db.objectStoreNames.contains('trans')) db.createObjectStore('trans', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('words')) db.createObjectStore('words', { keyPath: 'word' });
        if (!db.objectStoreNames.contains('excache')) db.createObjectStore('excache', { keyPath: 'word' });
        if (!db.objectStoreNames.contains('reviewlog')) db.createObjectStore('reviewlog', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('autobackup')) db.createObjectStore('autobackup', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function request(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function get(store, key) {
    const db = await open();
    return request(db.transaction(store).objectStore(store).get(key));
  }

  async function getAll(store) {
    const db = await open();
    return request(db.transaction(store).objectStore(store).getAll());
  }

  async function put(store, value) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function putBatch(store, items) {
    if (!items.length) return;
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      const os = tx.objectStore(store);
      for (const item of items) os.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function del(store, key) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clear(store) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // 按键范围游标扫描，fn 返回 false 时提前结束；用于词典按词频抽样，避免整表加载
  async function scan(store, range, limit, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      let n = 0;
      const req = db.transaction(store).objectStore(store).openCursor(range);
      req.onsuccess = () => {
        const c = req.result;
        if (!c || n >= limit) { resolve(); return; }
        n++;
        if (fn(c.value) === false) { resolve(); return; }
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function count(store) {
    const db = await open();
    return request(db.transaction(store).objectStore(store).count());
  }


  // Replace selected stores in one transaction so an interrupted restore cannot leave partial data.
  async function replaceStores(payload) {
    const db = await open();
    const names = Object.keys(payload);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, 'readwrite');
      for (const name of names) {
        const os = tx.objectStore(name);
        os.clear();
        for (const item of payload[name]) os.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('数据恢复事务已中止'));
    });
  }

  return { open, get, getAll, put, putBatch, del, clear, count, scan, replaceStores };
})();

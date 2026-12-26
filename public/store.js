// Keeps data on the phone (IndexedDB):
//  - draft:  the Add Bill form in progress, so photos survive Back, language switch or a reload
//  - outbox: bills saved while there was no internet, uploaded later by common.js
// Every method resolves quietly (null / []) if the browser can't store data.
window.SMStore = (() => {
  let dbPromise;
  const open = () => {
    dbPromise ??= new Promise((resolve) => {
      try {
        const req = indexedDB.open('shree-motors', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('draft');
          req.result.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  };

  const run = async (store, mode, fn, fallback) => {
    const db = await open();
    if (!db) return fallback;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = tx.onabort = () => resolve(fallback);
      } catch {
        resolve(fallback);
      }
    });
  };

  return {
    getDraft: () => run('draft', 'readonly', (s) => s.get('current'), null),
    putDraft: (draft) => run('draft', 'readwrite', (s) => s.put(draft, 'current'), false),
    clearDraft: () => run('draft', 'readwrite', (s) => s.delete('current'), false),
    addOutbox: (bill) => run('outbox', 'readwrite', (s) => s.add(bill), null),
    listOutbox: () => run('outbox', 'readonly', (s) => s.getAll(), []),
    putOutbox: (bill) => run('outbox', 'readwrite', (s) => s.put(bill), null),
    deleteOutbox: (id) => run('outbox', 'readwrite', (s) => s.delete(id), false),
  };
})();

// IndexedDB 本地資料庫（儲存每日匯入的分點 CSV、自選股清單、關注分點與設定）

const DB_NAME = 'TwseChipPwaDB';
const DB_VERSION = 1;
const STORE_BROKERS = 'broker_days'; // key: `${stockCode}_${date}`
const STORE_META = 'app_meta';       // key: 'watchlist' | 'custom_brokers' | 'theme'

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BROKERS)) {
        const store = db.createObjectStore(STORE_BROKERS, { keyPath: 'key' });
        store.createIndex('by_stock', 'stockCode', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveBrokerDay(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BROKERS, 'readwrite');
    const store = tx.objectStore(STORE_BROKERS);
    const payload = {
      ...record,
      key: `${record.stockCode}_${record.date}`,
      savedAt: new Date().toISOString()
    };
    store.put(payload);
    tx.oncomplete = () => resolve(payload);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getBrokerDaysByStock(stockCode) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BROKERS, 'readonly');
    const idx = tx.objectStore(STORE_BROKERS).index('by_stock');
    const req = idx.getAll(stockCode);
    req.onsuccess = () => {
      const list = (req.result || []).sort((a, b) => a.date.localeCompare(b.date));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteBrokerDay(stockCode, date) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BROKERS, 'readwrite');
    tx.objectStore(STORE_BROKERS).delete(`${stockCode}_${date}`);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getMeta(key, fallback = null) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
    req.onerror = () => reject(req.error);
  });
}

export async function setMeta(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value, updatedAt: new Date().toISOString() });
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
  });
}

export async function exportFullBackup() {
  const db = await openDB();
  const brokerDays = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BROKERS, 'readonly');
    const req = tx.objectStore(STORE_BROKERS).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
  const metaItems = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });

  return {
    app: 'twse-chip-pwa',
    version: 1,
    exportedAt: new Date().toISOString(),
    brokerDays,
    metaItems
  };
}

export async function importFullBackup(backupObj) {
  if (!backupObj || backupObj.app !== 'twse-chip-pwa') {
    throw new Error('備份檔格式不符');
  }
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_BROKERS, STORE_META], 'readwrite');
    const bStore = tx.objectStore(STORE_BROKERS);
    const mStore = tx.objectStore(STORE_META);

    for (const item of backupObj.brokerDays || []) {
      if (item.stockCode && item.date) {
        bStore.put({ ...item, key: `${item.stockCode}_${item.date}` });
      }
    }
    for (const m of backupObj.metaItems || []) {
      if (m.key) mStore.put(m);
    }

    tx.oncomplete = () =>
      resolve({
        brokerDaysCount: (backupObj.brokerDays || []).length,
        metaCount: (backupObj.metaItems || []).length
      });
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllBrokerDays() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BROKERS, 'readwrite');
    tx.objectStore(STORE_BROKERS).clear();
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

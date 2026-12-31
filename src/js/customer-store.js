const INDEXED_DB_NAME = 'guven-dental-adres-etiket';
const INDEXED_DB_STORE = 'kv';
const CUSTOMER_DB_IDB_KEY = 'customerDb.v1';
const SMALL_LOCAL_COPY_LIMIT = 3500000;

function indexedDbFactory() {
  return typeof window !== 'undefined' ? window.indexedDB : null;
}
function openDatabase() {
  const factory = indexedDbFactory();
  if (!factory) return Promise.reject(new Error('IndexedDB desteklenmiyor'));
  return new Promise((resolve, reject) => {
    const request = factory.open(INDEXED_DB_NAME, 1);
    request.onerror = () => reject(request.error || new Error('IndexedDB açılamadı'));
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(INDEXED_DB_STORE)) request.result.createObjectStore(INDEXED_DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
  });
}
function requestToPromise(request, transaction) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB işlemi başarısız'));
    if (transaction) transaction.onerror = () => reject(transaction.error || new Error('IndexedDB işlemi başarısız'));
  });
}
async function readIndexedDb(key) {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(INDEXED_DB_STORE, 'readonly');
    return await requestToPromise(transaction.objectStore(INDEXED_DB_STORE).get(key));
  } finally {
    database.close();
  }
}
async function writeIndexedDb(key, value) {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(INDEXED_DB_STORE, 'readwrite');
    transaction.objectStore(INDEXED_DB_STORE).put(value, key);
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB yazılamadı'));
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB yazma kesildi'));
    });
  } finally {
    database.close();
  }
}
function readLocalStorage(key) {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}
function writeLocalStorage(key, value) {
  try {
    if (value.length <= SMALL_LOCAL_COPY_LIMIT) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
function plausibleDatabaseText(text) {
  if (!String(text || '').trim()) return false;
  try {
    const parsed = JSON.parse(text);
    return Boolean(parsed && typeof parsed === 'object' && Array.isArray(parsed.customers));
  } catch {
    return false;
  }
}

export async function readCustomerDatabaseText(legacyStorageKey) {
  try {
    const indexedValue = await readIndexedDb(CUSTOMER_DB_IDB_KEY);
    if (typeof indexedValue === 'string' && plausibleDatabaseText(indexedValue)) return { text: indexedValue, source: 'indexeddb', migrated: false };
  } catch {}
  const legacyText = readLocalStorage(legacyStorageKey);
  if (plausibleDatabaseText(legacyText)) return { text: legacyText, source: 'localStorage', migrated: true };
  return { text: '', source: 'empty', migrated: false };
}
export async function writeCustomerDatabaseText(legacyStorageKey, text) {
  const result = { indexedDb: false, localStorage: false, error: '' };
  result.localStorage = writeLocalStorage(legacyStorageKey, text);
  try {
    await writeIndexedDb(CUSTOMER_DB_IDB_KEY, text);
    result.indexedDb = true;
  } catch (error) {
    result.error = error?.message || 'IndexedDB yazılamadı';
  }
  if (!result.indexedDb && !result.localStorage) throw new Error(result.error || 'Müşteri veritabanı kalıcı depolamaya yazılamadı');
  return result;
}
export async function readRawCustomerDatabaseTextForTest() {
  try { return await readIndexedDb(CUSTOMER_DB_IDB_KEY) || ''; } catch { return ''; }
}

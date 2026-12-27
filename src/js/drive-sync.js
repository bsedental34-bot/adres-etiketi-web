import { CUSTOMER_DB_FILE, mergeDatabases, parseDatabase, serializeDatabase } from './db.js';

const HANDLE_STORE_DB = 'adresEtiketDriveHandles';
const HANDLE_STORE_NAME = 'handles';
const HANDLE_KEY = 'driveFolder';
let syncChain = Promise.resolve();

function canUseBrowserStorage() {
  return typeof indexedDB !== 'undefined';
}

function openHandleDatabase() {
  return new Promise((resolve, reject) => {
    if (!canUseBrowserStorage()) {
      reject(new Error('Tarayıcı yerel dosya yetkisi depolamayı desteklemiyor'));
      return;
    }
    const request = indexedDB.open(HANDLE_STORE_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(HANDLE_STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Yerel yetki deposu açılamadı'));
  });
}

async function withStore(mode, operation) {
  const database = await openHandleDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(HANDLE_STORE_NAME, mode);
      const request = operation(transaction.objectStore(HANDLE_STORE_NAME));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Yerel yetki deposu işlemi başarısız'));
      transaction.onerror = () => reject(transaction.error || new Error('Yerel yetki deposu işlemi başarısız'));
    });
  } finally {
    database.close();
  }
}

export function isDriveFileSyncSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function' && canUseBrowserStorage();
}

export async function saveDriveFolderHandle(handle) {
  await withStore('readwrite', (store) => store.put(handle, HANDLE_KEY));
}

export async function loadDriveFolderHandle() {
  try {
    return await withStore('readonly', (store) => store.get(HANDLE_KEY));
  } catch {
    return null;
  }
}

async function permissionState(handle) {
  if (!handle) return 'missing';
  if (typeof handle.queryPermission !== 'function') return 'granted';
  try {
    return await handle.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'denied';
  }
}

async function requestPermission(handle) {
  if (!handle) return 'missing';
  if (typeof handle.requestPermission !== 'function') return 'granted';
  try {
    return await handle.requestPermission({ mode: 'readwrite' });
  } catch {
    return 'denied';
  }
}

export async function connectDriveFolder() {
  if (!isDriveFileSyncSupported()) throw new Error('Bu tarayıcı Drive klasörüne doğrudan dosya erişimini desteklemiyor');
  const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
  const granted = await requestPermission(handle);
  if (granted !== 'granted') throw new Error('Drive klasörü için yazma izni verilmedi');
  await saveDriveFolderHandle(handle);
  return handle;
}

function sameCustomers(first, second) {
  return JSON.stringify(first?.customers || []) === JSON.stringify(second?.customers || []);
}

async function synchronizeNow(localDatabase, options = {}) {
  if (!isDriveFileSyncSupported()) return { status: 'unsupported', database: localDatabase, message: 'Bu tarayıcıda Drive dosya senkronizasyonu desteklenmiyor' };
  const handle = await loadDriveFolderHandle();
  if (!handle) return { status: 'not-authorized', database: localDatabase, message: 'Drive klasörü henüz yetkilendirilmedi' };
  let state = await permissionState(handle);
  if (state !== 'granted' && options.interactive) state = await requestPermission(handle);
  if (state !== 'granted') return { status: 'permission-required', database: localDatabase, message: 'Drive klasörü izni gerekiyor' };

  let fileHandle;
  try {
    fileHandle = await handle.getFileHandle(CUSTOMER_DB_FILE, { create: false });
  } catch {
    return { status: 'missing-file', database: localDatabase, message: 'Merkezi veritabanı dosyası seçilen klasörde bulunamadı' };
  }
  const file = await fileHandle.getFile();
  const remoteText = file.size ? await file.text() : '';
  let remoteDatabase;
  try {
    remoteDatabase = parseDatabase(remoteText);
  } catch {
    return { status: 'conflict', database: localDatabase, message: 'Drive veritabanı dosyası okunamadı; mevcut dosya korunuyor' };
  }
  const merged = mergeDatabases(localDatabase, remoteDatabase);
  const shouldWrite = !sameCustomers(merged, remoteDatabase) || !sameCustomers(merged, localDatabase) || !file.size;
  if (shouldWrite) {
    const writable = await fileHandle.createWritable();
    await writable.write(serializeDatabase(merged));
    await writable.close();
  }
  return { status: 'synced', database: merged, message: 'Drive veritabanı eşitlendi', wrote: shouldWrite, folderName: handle.name || '' };
}

export function synchronizeDatabase(localDatabase, options = {}) {
  const run = syncChain.then(() => synchronizeNow(localDatabase, options));
  syncChain = run.catch(() => {});
  return run;
}

export async function driveAuthorizationState() {
  if (!isDriveFileSyncSupported()) return { status: 'unsupported' };
  const handle = await loadDriveFolderHandle();
  if (!handle) return { status: 'not-authorized' };
  const state = await permissionState(handle);
  return { status: state === 'granted' ? 'authorized' : 'permission-required', folderName: handle.name || '' };
}

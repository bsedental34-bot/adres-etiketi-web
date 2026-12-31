import { CUSTOMER_DB_FILE, mergeDatabases, parseDatabase, serializeDatabase } from './db.js';

export const DRIVE_FOLDER_ID = '1ZL5N9bPrAFxpJ2Mq0V0ysVwsqMNu-I3G';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GOOGLE_OAUTH_CLIENT_ID = '220139268842-uh225gaklumb188ep1310kqau81obn2v.apps.googleusercontent.com';
export const GOOGLE_PICKER_API_KEY = 'AIzaSyCuJa4AN7I4-0xOAQhXO3RtbKcnDkXB7pM';
export const GOOGLE_CLOUD_PROJECT_NUMBER = '220139268842';

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GAPI_SCRIPT_URL = 'https://apis.google.com/js/api.js';
const DRIVE_API_ROOT = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_ROOT = 'https://www.googleapis.com/upload/drive/v3';
const TOKEN_KEY = 'adresEtiket.driveAuthorized.v1';
const FILE_ID_KEY = 'adresEtiket.driveFileId.v1';
let syncChain = Promise.resolve();
let accessToken = '';
let accessTokenExpiresAt = 0;
let gisPromise = null;
let pickerPromise = null;
const androidAuthCallbacks = new Map();
const ANDROID_AUTH_TIMEOUT_MS = 45000;
const TOKEN_REQUEST_TIMEOUT_MS = 45000;
const DRIVE_FETCH_TIMEOUT_MS = 20000;

function testHooks() {
  if (typeof window === 'undefined') return null;
  const protocol = window.location?.protocol || '';
  const hostname = window.location?.hostname || '';
  const androidBridgePresent = Boolean(window.AndroidDriveAuthBridge);
  const localTestEnvironment = !androidBridgePresent && (protocol === 'file:' || ['localhost', '127.0.0.1', '0.0.0.0', '::1'].includes(hostname));
  return localTestEnvironment ? (window.__ADRES_DRIVE_TEST_HOOKS || null) : null;
}
function androidDriveAuthBridge() {
  if (typeof window === 'undefined') return null;
  const bridge = window.AndroidDriveAuthBridge;
  try { return bridge?.isAvailable?.() ? bridge : null; } catch { return null; }
}
function installAndroidAuthCallback() {
  if (typeof window === 'undefined') return false;
  const name = '__adresAndroidDriveAuthCallback';
  const existing = Object.getOwnPropertyDescriptor(window, name);
  if (existing?.value?.__adresSecureCallback) return true;
  if (existing && !existing.configurable) return false;
  const callback = (payload) => {
    const requestId = typeof payload?.requestId === 'string' ? payload.requestId : '';
    const pending = androidAuthCallbacks.get(requestId);
    if (!pending) return;
    androidAuthCallbacks.delete(requestId);
    clearTimeout(pending.timer);
    const errorText = typeof payload?.error === 'string' ? payload.error.slice(0, 500) : '';
    if (errorText) {
      const error = new Error(errorText);
      if (!pending.interactive && errorText.includes('yetkisi gerekli')) error.code = 'permission-required';
      pending.reject(error);
      return;
    }
    const token = typeof payload?.accessToken === 'string' ? payload.accessToken : '';
    const expiresIn = Number(payload?.expiresIn);
    if (token.length >= 10 && token.length <= 4096 && !/\s/.test(token) && Number.isFinite(expiresIn) && expiresIn > 0 && expiresIn <= 86400) {
      pending.resolve({ access_token: token, expires_in: expiresIn });
    } else {
      pending.reject(new Error('Android Google erişim belirteci alınamadı'));
    }
  };
  Object.defineProperty(callback, '__adresSecureCallback', { value: true });
  try {
    Object.defineProperty(window, name, { configurable: false, writable: false, value: callback });
    return true;
  } catch {
    return false;
  }
}
function requestAndroidAccessToken(interactive) {
  const bridge = androidDriveAuthBridge();
  if (!bridge) return Promise.reject(new Error('Android Drive kimlik köprüsü yok'));
  if (!installAndroidAuthCallback()) return Promise.reject(new Error('Android Drive kimlik geri çağrısı güvenli kurulamadı'));
  return new Promise((resolve, reject) => {
    const randomPart = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 24)
      || `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/g, '').slice(0, 24).padEnd(16, '0');
    const requestId = `drive-${Date.now()}-${randomPart}`;
    const timer = setTimeout(() => {
      androidAuthCallbacks.delete(requestId);
      reject(new Error('Android Google kimlik yanıtı zaman aşımına uğradı'));
    }, ANDROID_AUTH_TIMEOUT_MS);
    androidAuthCallbacks.set(requestId, { resolve, reject, timer, interactive: Boolean(interactive) });
    try {
      bridge.requestAccessToken(requestId, Boolean(interactive));
    } catch (error) {
      clearTimeout(timer);
      androidAuthCallbacks.delete(requestId);
      reject(error);
    }
  });
}
function hasClientConfiguration() {
  return Boolean(GOOGLE_OAUTH_CLIENT_ID || testHooks()?.clientId || androidDriveAuthBridge());
}
function configuredClientId() {
  return testHooks()?.clientId || GOOGLE_OAUTH_CLIENT_ID;
}
function now() { return Date.now(); }
function tokenValid() {
  return Boolean(accessToken) && now() < accessTokenExpiresAt - 45000;
}
function rememberToken(response) {
  const token = response?.access_token || response?.accessToken || '';
  if (!token) throw new Error('Google erişim belirteci alınamadı');
  accessToken = token;
  const expiresIn = Number(response?.expires_in || response?.expiresIn || 3600);
  accessTokenExpiresAt = now() + Math.max(5, expiresIn) * 1000;
  try { localStorage.setItem(TOKEN_KEY, '1'); } catch {}
  return accessToken;
}
function clearToken() {
  accessToken = '';
  accessTokenExpiresAt = 0;
}
function loadGis() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Tarayıcı ortamı yok'));
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google.accounts.oauth2);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => {
      script.remove();
      reject(new Error('Google kimlik kitaplığı yükleme zaman aşımı'));
    }, 15000);
    const finish = (callback, value) => {
      clearTimeout(timeout);
      callback(value);
    };
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => window.google?.accounts?.oauth2 ? finish(resolve, window.google.accounts.oauth2) : finish(reject, new Error('Google kimlik kitaplığı yüklenemedi'));
    script.onerror = () => finish(reject, new Error('Google kimlik kitaplığı yüklenemedi'));
    document.head.appendChild(script);
  });
  gisPromise.catch(() => {
    if (!window.google?.accounts?.oauth2) gisPromise = null;
  });
  return gisPromise;
}
function loadPickerApi() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Tarayıcı ortamı yok'));
  if (window.google?.picker) return Promise.resolve(window.google.picker);
  if (pickerPromise) return pickerPromise;
  pickerPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GAPI_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (!window.gapi?.load) {
        reject(new Error('Google Drive seçici kitaplığı yüklenemedi'));
        return;
      }
      try {
        window.gapi.load('picker', {
          callback: () => window.google?.picker ? resolve(window.google.picker) : reject(new Error('Google Drive seçici kitaplığı yüklenemedi')),
          onerror: () => reject(new Error('Google Drive seçici kitaplığı yüklenemedi'))
        });
      } catch (error) {
        reject(error);
      }
    };
    script.onerror = () => reject(new Error('Google Drive seçici kitaplığı yüklenemedi'));
    document.head.appendChild(script);
  });
  pickerPromise.catch(() => { pickerPromise = null; });
  return pickerPromise;
}
function rememberedFileId() {
  try { return localStorage.getItem(FILE_ID_KEY) || ''; } catch { return ''; }
}
function rememberFileId(id) {
  try { localStorage.setItem(FILE_ID_KEY, id); } catch {}
}
function forgetFileId() {
  try { localStorage.removeItem(FILE_ID_KEY); } catch {}
}
async function requestPickerFile(token) {
  const hooks = testHooks();
  if (hooks?.pickFile) return hooks.pickFile({ token });
  if (!GOOGLE_PICKER_API_KEY || !GOOGLE_CLOUD_PROJECT_NUMBER) throw new Error('Google Drive seçici yapılandırması henüz tamamlanmadı');
  const pickerApi = await loadPickerApi();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    try {
      const view = new pickerApi.DocsView(pickerApi.ViewId.DOCS)
        .setMimeTypes('application/json')
        .setQuery(CUSTOMER_DB_FILE)
        .setSelectFolderEnabled(false);
      const picker = new pickerApi.PickerBuilder()
        .setOAuthToken(token)
        .setDeveloperKey(GOOGLE_PICKER_API_KEY)
        .setAppId(GOOGLE_CLOUD_PROJECT_NUMBER)
        .setTitle('Merkezi adres veritabanını seçin')
        .addView(view)
        .setCallback((data) => {
          if (data?.action === pickerApi.Action.PICKED) finish(resolve, data.docs?.[0] || null);
          else if (data?.action === pickerApi.Action.CANCEL) {
            const error = new Error('Drive veritabanı seçimi iptal edildi');
            error.name = 'AbortError';
            finish(reject, error);
          }
        })
        .build();
      picker.setVisible(true);
    } catch (error) {
      finish(reject, error);
    }
  });
}
function confirmDatabaseCreation() {
  const hooks = testHooks();
  if (hooks?.confirmCreateDatabase) return Boolean(hooks.confirmCreateDatabase());
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return false;
  return window.confirm('Drive’da merkezi adres veritabanı bulunamadı. Bu hesapta tek merkezi veritabanı oluşturulsun mu?');
}
async function requestToken(interactive = false) {
  const hooks = testHooks();
  if (hooks?.requestAccessToken) return rememberToken(await hooks.requestAccessToken({ interactive }));
  if (androidDriveAuthBridge()) return rememberToken(await requestAndroidAccessToken(interactive));
  if (!hasClientConfiguration()) throw new Error('ADRES Google OAuth istemcisi henüz yapılandırılmadı');
  const oauth2 = await loadGis();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('Google kimlik yanıtı zaman aşımına uğradı')), TOKEN_REQUEST_TIMEOUT_MS);
    try {
      const client = oauth2.initTokenClient({
        client_id: configuredClientId(),
        scope: DRIVE_SCOPE,
        callback: (response) => {
          if (response?.error) {
            finish(reject, new Error(response.error_description || response.error));
            return;
          }
          try { finish(resolve, rememberToken(response)); }
          catch (error) { finish(reject, error); }
        },
        error_callback: (error) => {
          finish(reject, new Error(error?.message || error?.type || 'Google kimlik penceresi tamamlanmadı'));
        }
      });
      client.requestAccessToken({ prompt: interactive ? 'consent' : '' });
    } catch (error) {
      finish(reject, error);
    }
  });
}
export async function getDriveAccessToken(interactive = false) {
  if (tokenValid()) return accessToken;
  return requestToken(interactive);
}
async function driveFetch(url, options = {}, token = '') {
  const hooks = testHooks();
  const fetchImpl = hooks?.fetch || window.fetch?.bind(window);
  if (!fetchImpl) throw new Error('Drive API için fetch desteklenmiyor');
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Google Drive bağlantısı zaman aşımına uğradı')), DRIVE_FETCH_TIMEOUT_MS);
  let response;
  try {
    response = await fetchImpl(url, { ...options, headers, signal: options.signal || controller.signal });
  } catch (error) {
    if (controller.signal.aborted && !options.signal) {
      const timeoutError = new Error('Google Drive bağlantısı zaman aşımına uğradı');
      timeoutError.code = 'network-timeout';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401) {
    clearToken();
    const error = new Error('Google Drive yetkisi yenilenmeli');
    error.code = 'token-expired';
    throw error;
  }
  if (!response.ok) {
    let detail = '';
    try { detail = await response.text(); } catch {}
    const error = new Error(`Google Drive API hatası (${response.status})${detail ? `: ${detail.slice(0, 180)}` : ''}`);
    error.status = response.status;
    throw error;
  }
  return response;
}
function escapeQueryValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
async function findDatabaseFile(token) {
  const query = `name = '${escapeQueryValue(CUSTOMER_DB_FILE)}' and trashed = false and '${escapeQueryValue(DRIVE_FOLDER_ID)}' in parents`;
  const fields = 'files(id,name,modifiedTime,md5Checksum,size)';
  const url = `${DRIVE_API_ROOT}/files?q=${encodeURIComponent(query)}&fields=${encodeURIComponent(fields)}&spaces=drive&pageSize=10`;
  const response = await driveFetch(url, {}, token);
  const data = await response.json();
  const files = Array.isArray(data.files) ? data.files : [];
  return { file: files[0] || null, duplicateCount: Math.max(0, files.length - 1) };
}
async function getDatabaseFileMetadata(token, fileId) {
  const fields = 'id,name,modifiedTime,md5Checksum,size,trashed';
  const response = await driveFetch(`${DRIVE_API_ROOT}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}`, {}, token);
  return response.json();
}
async function databaseFileFromId(token, fileId) {
  const metadata = await getDatabaseFileMetadata(token, fileId);
  if (metadata.trashed || metadata.name !== CUSTOMER_DB_FILE) throw new Error('Seçilen Drive dosyası merkezi adres veritabanı değil');
  rememberFileId(metadata.id);
  return { file: metadata, duplicateCount: 0, created: false };
}
async function resolveDatabaseFile(token, initialText, interactive = false) {
  const storedId = rememberedFileId();
  if (storedId) {
    try { return await databaseFileFromId(token, storedId); }
    catch (error) {
      if (![401, 403, 404].includes(error?.status) && error?.code !== 'token-expired') throw error;
      if (error?.code === 'token-expired') throw error;
      forgetFileId();
    }
  }
  let queryError = null;
  let querySucceeded = false;
  let found = { file: null, duplicateCount: 0 };
  try {
    found = await findDatabaseFile(token);
    querySucceeded = true;
  } catch (error) {
    queryError = error;
  }
  if (found.file) {
    rememberFileId(found.file.id);
    return { ...found, created: false };
  }
  let createConfirmed = false;
  if (interactive) {
    if (androidDriveAuthBridge()) {
      const error = new Error('Merkezi Drive veritabanı bu Google Cloud projesine henüz yetkilendirilmemiş. Yinelenen veritabanı oluşturulmadı; web uygulamasında bir kez Google Drive seçicisiyle mevcut dosyayı yetkilendirin.');
      error.code = 'file-selection-required';
      throw error;
    }
    try {
      const picked = await requestPickerFile(token);
      if (picked?.id) return await databaseFileFromId(token, picked.id);
      createConfirmed = confirmDatabaseCreation();
    } catch (error) {
      if (error?.name !== 'AbortError') throw error;
      createConfirmed = confirmDatabaseCreation();
      if (!createConfirmed) throw error;
    }
  }
  if (!interactive || !createConfirmed) {
    const error = new Error('Merkezi Drive veritabanı bu cihazda henüz yetkilendirilmedi');
    error.code = 'file-selection-required';
    throw error;
  }
  if (!querySucceeded) throw queryError || new Error('Drive veritabanı sorgusu tamamlanamadı');
  const createdFile = await createDatabaseFile(token, initialText);
  rememberFileId(createdFile.id);
  return { file: createdFile, duplicateCount: found.duplicateCount, created: true };
}
async function createDatabaseFile(token, initialText) {
  const boundary = `adres-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const metadata = { name: CUSTOMER_DB_FILE, mimeType: 'application/json', parents: [DRIVE_FOLDER_ID] };
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    initialText,
    `--${boundary}--`,
    ''
  ].join('\r\n');
  const response = await driveFetch(`${DRIVE_UPLOAD_ROOT}/files?uploadType=multipart&fields=id,name,modifiedTime,md5Checksum,size`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body
  }, token);
  return response.json();
}
async function readDatabaseFile(token, fileId) {
  const response = await driveFetch(`${DRIVE_API_ROOT}/files/${encodeURIComponent(fileId)}?alt=media`, {}, token);
  return response.text();
}
async function writeDatabaseFile(token, fileId, text) {
  const response = await driveFetch(`${DRIVE_UPLOAD_ROOT}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,modifiedTime,md5Checksum,size`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: text
  }, token);
  return response.json();
}
function sameCustomers(first, second) {
  return JSON.stringify(first?.customers || []) === JSON.stringify(second?.customers || []);
}
async function writeDatabaseWithVerification(token, fileId, database) {
  let pending = database;
  let stable = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await writeDatabaseFile(token, fileId, serializeDatabase(pending));
    const verificationText = await readDatabaseFile(token, fileId);
    let verificationDatabase;
    try {
      verificationDatabase = parseDatabase(verificationText);
    } catch {
      return { database: pending, stable: false, verificationCorrupt: true };
    }
    const reconciled = mergeDatabases(pending, verificationDatabase);
    if (sameCustomers(reconciled, verificationDatabase)) {
      pending = reconciled;
      stable = true;
      break;
    }
    pending = reconciled;
  }
  return { database: pending, stable, verificationCorrupt: false };
}
async function synchronizeNow(localDatabase, options = {}) {
  if (!isDriveCloudSyncSupported()) return { status: 'unsupported', database: localDatabase, message: 'Bu tarayıcı doğrudan Drive senkronizasyonunu desteklemiyor' };
  if (!hasClientConfiguration()) return { status: 'not-configured', database: localDatabase, message: 'ADRES Google OAuth istemcisi yapılandırılmadı' };
  let token;
  try {
    token = await getDriveAccessToken(Boolean(options.interactive));
  } catch (error) {
    return { status: options.interactive ? 'authorization-failed' : 'not-authorized', database: localDatabase, message: error.message || 'Google Drive yetkisi alınamadı' };
  }
  try {
    const resolved = await resolveDatabaseFile(token, serializeDatabase(localDatabase), Boolean(options.interactive));
    const file = resolved.file;
    const created = Boolean(resolved.created);
    const remoteText = await readDatabaseFile(token, file.id);
    let remoteDatabase;
    try {
      remoteDatabase = parseDatabase(remoteText);
    } catch {
      return { status: 'conflict', database: localDatabase, message: 'Drive veritabanı okunamadı; mevcut dosya korunuyor', fileId: file.id };
    }
    let merged = mergeDatabases(localDatabase, remoteDatabase);
    const shouldWrite = !created && (!sameCustomers(merged, remoteDatabase) || !remoteText.trim());
    let wrote = created;
    let concurrentWriteStable = true;
    if (shouldWrite) {
      const writeResult = await writeDatabaseWithVerification(token, file.id, merged);
      merged = writeResult.database;
      concurrentWriteStable = writeResult.stable && !writeResult.verificationCorrupt;
      wrote = true;
    }
    return {
      status: 'synced',
      database: merged,
      message: concurrentWriteStable ? 'Drive veritabanı doğrudan bulutta eşitlendi' : 'Drive veritabanı eşitlendi; eşzamanlı değişiklik bir sonraki senkronizasyonda yeniden denetlenecek',
      wrote,
      concurrentWriteStable,
      created,
      fileId: file.id,
      duplicateCount: resolved.duplicateCount || 0,
      cloudDirect: true,
      tokenExpiresAt: new Date(accessTokenExpiresAt).toISOString()
    };
  } catch (error) {
    if (error.code === 'token-expired' && !options.tokenRetried) {
      clearToken();
      try {
        await getDriveAccessToken(Boolean(options.interactive));
        return await synchronizeNow(localDatabase, { ...options, tokenRetried: true });
      } catch (retryError) {
        return { status: 'permission-required', database: localDatabase, message: retryError.message || 'Google Drive yetkisi yenilenemedi' };
      }
    }
    if (error.code === 'token-expired' || error.code === 'file-selection-required') return { status: 'permission-required', database: localDatabase, message: error.message };
    return { status: 'error', database: localDatabase, message: error.message || 'Drive senkronizasyonu başarısız' };
  }
}
export function synchronizeDatabase(localDatabase, options = {}) {
  const run = syncChain.then(() => synchronizeNow(typeof options.getLocalDatabase === 'function' ? options.getLocalDatabase() : localDatabase, options));
  syncChain = run.catch(() => {});
  return run;
}
export async function connectDriveCloud() {
  await getDriveAccessToken(true);
  return { authorized: true };
}
export async function driveAuthorizationState() {
  if (!isDriveCloudSyncSupported()) return { status: 'unsupported' };
  if (!hasClientConfiguration()) return { status: 'not-configured' };
  if (tokenValid()) return { status: 'authorized', expiresAt: new Date(accessTokenExpiresAt).toISOString() };
  let remembered = false;
  try { remembered = localStorage.getItem(TOKEN_KEY) === '1'; } catch {}
  return { status: remembered ? 'permission-required' : 'not-authorized' };
}
export function isDriveCloudSyncSupported() {
  return typeof window !== 'undefined' && typeof window.fetch === 'function';
}
export function isDriveFileSyncSupported() {
  return isDriveCloudSyncSupported();
}

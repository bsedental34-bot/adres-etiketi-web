import { normalizeForMatch, normalizeUppercaseText } from './labels.js';
import { readCustomerDatabaseText, writeCustomerDatabaseText } from './customer-store.js';

export const CUSTOMER_DB_FILE = 'guven-dental-adres-veritabani.json';
export const CUSTOMER_DB_VERSION = 1;

export function normalizePhoneDigits(value) {
  let national = String(value ?? '').replace(/\D/g, '');
  let changed = true;
  while (changed) {
    changed = false;
    if (national.startsWith('0090')) {
      national = national.slice(4);
      changed = true;
    } else if (national.startsWith('90') && national.length > 10) {
      national = national.slice(2);
      changed = true;
    }
    if (national.startsWith('0') && national.length > 7) {
      national = national.slice(1);
      changed = true;
    }
  }
  if (/^444\d{4}$/.test(national)) return national;
  return /^[23458]\d{9}$/.test(national) ? national : '';
}

function primaryPhoneDigits(value) {
  const direct = normalizePhoneDigits(value);
  if (direct) return direct;
  for (const part of String(value ?? '').split(/[/,;]+/)) {
    const normalized = normalizePhoneDigits(part);
    if (normalized) return normalized;
  }
  return '';
}

export function createEmptyDatabase() {
  return { version: CUSTOMER_DB_VERSION, updatedAt: '', customers: [] };
}

function cleanText(value, singleLine = false) {
  return normalizeUppercaseText(value || '', { singleLine });
}

export function districtCityFromParts(district, city, fallback = '') {
  const cleanDistrict = cleanText(district, true);
  const cleanCity = cleanText(city, true);
  if (cleanDistrict && cleanCity) return `${cleanDistrict} / ${cleanCity}`;
  return cleanText(fallback || cleanCity || cleanDistrict, true);
}

export function splitDistrictCity(value) {
  const pieces = cleanText(value, true).split('/').map((piece) => piece.trim()).filter(Boolean);
  if (pieces.length >= 2) return { district: pieces.slice(0, -1).join(' / '), city: pieces.at(-1) };
  return { district: pieces[0] || '', city: '' };
}

export function normalizeCustomer(input, now = new Date().toISOString()) {
  const districtCityInput = cleanText(input.districtCity || '', true);
  const split = splitDistrictCity(districtCityInput);
  const district = cleanText(input.district || split.district || '', true);
  const city = cleanText(input.city || split.city || '', true);
  const phone = cleanText(input.phone || '', true);
  return {
    id: input.id || crypto.randomUUID?.() || `musteri-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    recipient: cleanText(input.recipient || '', true),
    address: cleanText(input.address || ''),
    district,
    city,
    districtCity: districtCityFromParts(district, city, districtCityInput),
    phone,
    phoneNormalized: primaryPhoneDigits(phone),
    clinic: cleanText(input.clinic || ''),
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now,
    revision: Math.max(1, Number(input.revision) || 1),
    deleted: Boolean(input.deleted),
    deletedAt: input.deletedAt || '',
    conflictHistory: Array.isArray(input.conflictHistory) ? input.conflictHistory.map((entry) => ({ ...entry })) : []
  };
}

export function serializeDatabase(database) {
  const clean = normalizeDatabase(database);
  return `${JSON.stringify(clean)}\n`;
}

export function parseDatabase(text) {
  if (!String(text || '').trim()) return createEmptyDatabase();
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.customers)) return createEmptyDatabase();
  return normalizeDatabase(parsed);
}

function timeOf(customer) {
  return Date.parse(customer.updatedAt || customer.deletedAt || customer.createdAt || '') || 0;
}

function mergeCustomerPair(first, second) {
  if (!first) return second;
  if (!second) return first;
  const newer = timeOf(first) >= timeOf(second) ? first : second;
  const older = newer === first ? second : first;
  const merged = { ...older, ...newer };
  const histories = [...(older.conflictHistory || []), ...(newer.conflictHistory || [])];
  if (!newer.deleted) {
    const conflicting = {};
    for (const field of ['recipient', 'address', 'district', 'city', 'districtCity', 'phone', 'clinic']) {
      if (!merged[field] && older[field]) merged[field] = older[field];
      else if (older[field] && newer[field] && normalizeForMatch(older[field]) !== normalizeForMatch(newer[field])) conflicting[field] = older[field];
    }
    if (Object.keys(conflicting).length) {
      histories.push({
        archivedAt: new Date().toISOString(),
        reason: 'sync-merge',
        customerId: older.id || '',
        updatedAt: older.updatedAt || '',
        fields: conflicting
      });
    }
    if (!merged.phoneNormalized) merged.phoneNormalized = normalizePhoneDigits(merged.phone);
  }
  const seenHistories = new Set();
  merged.conflictHistory = histories.filter((entry) => {
    const key = JSON.stringify(entry);
    if (seenHistories.has(key)) return false;
    seenHistories.add(key);
    return true;
  }).slice(-20);
  merged.revision = Math.max(Number(first.revision) || 1, Number(second.revision) || 1);
  merged.createdAt = timeOf({ updatedAt: first.createdAt }) <= timeOf({ updatedAt: second.createdAt }) ? (first.createdAt || second.createdAt) : (second.createdAt || first.createdAt);
  return normalizeCustomer(merged, merged.updatedAt || new Date().toISOString());
}

export function customerDedupeKey(customer) {
  const recipient = normalizeForMatch(customer.recipient || '');
  if (customer.phoneNormalized) return recipient ? `tel-kisi:${customer.phoneNormalized}|${recipient}` : `tel:${customer.phoneNormalized}`;
  const address = normalizeForMatch(customer.address || '');
  return recipient && address ? `kisi-adres:${recipient}|${address}` : `id:${customer.id}`;
}

function visibleCustomer(customer) {
  return !customer.deleted && (customer.recipient || customer.address || customer.phone);
}

export function normalizeDatabase(database) {
  const source = database && typeof database === 'object' ? database : createEmptyDatabase();
  const byId = new Map();
  (source.customers || []).forEach((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const customer = normalizeCustomer(raw, raw.updatedAt || '');
    if (!customer.id) return;
    if (customer.deleted) {
      // Tek kopya da birleştirilmiş kopya da aynı alan sırasını üretmeli.
      byId.set(customer.id, mergeCustomerPair(byId.get(customer.id), normalizeCustomer({
        id: customer.id,
        recipient: '',
        address: '',
        district: '',
        city: '',
        districtCity: '',
        phone: '',
        phoneNormalized: '',
        clinic: '',
        createdAt: customer.createdAt,
        updatedAt: customer.updatedAt,
        revision: customer.revision,
        deleted: true,
        deletedAt: customer.deletedAt || customer.updatedAt
      }, customer.updatedAt || '')));
    } else if (visibleCustomer(customer)) {
      byId.set(customer.id, mergeCustomerPair(byId.get(customer.id), customer));
    }
  });

  const byKey = new Map();
  [...byId.values()].forEach((customer) => {
    const key = customer.deleted ? `deleted:${customer.id}` : customerDedupeKey(customer);
    byKey.set(key, mergeCustomerPair(byKey.get(key), customer));
  });
  const customers = [...byKey.values()].sort((a, b) => normalizeForMatch(a.recipient).localeCompare(normalizeForMatch(b.recipient), 'tr-TR') || String(a.id).localeCompare(String(b.id)));
  return {
    version: CUSTOMER_DB_VERSION,
    updatedAt: source.updatedAt || '',
    customers
  };
}

export function mergeDatabases(localDatabase, remoteDatabase) {
  return normalizeDatabase({
    version: CUSTOMER_DB_VERSION,
    updatedAt: new Date().toISOString(),
    customers: [...(localDatabase?.customers || []), ...(remoteDatabase?.customers || [])]
  });
}

function sameCustomerData(first, second) {
  return ['recipient', 'address', 'district', 'city', 'districtCity', 'phone', 'phoneNormalized', 'clinic'].every((field) => (first[field] || '') === (second[field] || ''));
}

export function upsertCustomer(database, input, options = {}) {
  const now = new Date().toISOString();
  const incoming = normalizeCustomer({ ...input, id: '' }, now);
  const clean = normalizeDatabase(database);
  const key = customerDedupeKey(incoming);
  const existingIndex = clean.customers.findIndex((customer) => !customer.deleted && customerDedupeKey(customer) === key);
  if (existingIndex < 0) {
    clean.customers.push(incoming);
    clean.updatedAt = now;
    return { database: normalizeDatabase(clean), customer: incoming, created: true, updated: false, duplicate: false };
  }
  const existing = clean.customers[existingIndex];
  if (sameCustomerData(existing, incoming)) {
    return { database: clean, customer: existing, created: false, updated: false, duplicate: true };
  }
  if (options.overwrite) {
    const updated = normalizeCustomer({ ...existing, ...input, id: existing.id, createdAt: existing.createdAt, updatedAt: now, revision: existing.revision + 1 }, now);
    clean.customers[existingIndex] = updated;
    clean.updatedAt = now;
    return { database: normalizeDatabase(clean), customer: updated, created: false, updated: true, duplicate: false };
  }
  const filled = { ...existing };
  for (const field of ['recipient', 'address', 'district', 'city', 'districtCity', 'phone', 'clinic']) {
    if (!filled[field] && incoming[field]) filled[field] = incoming[field];
  }
  if (!sameCustomerData(existing, filled)) {
    filled.updatedAt = now;
    filled.revision = existing.revision + 1;
    clean.customers[existingIndex] = normalizeCustomer(filled, now);
    clean.updatedAt = now;
    return { database: normalizeDatabase(clean), customer: clean.customers[existingIndex], created: false, updated: true, duplicate: true };
  }
  return { database: clean, customer: existing, created: false, updated: false, duplicate: true };
}

export function updateCustomerById(database, id, input) {
  const now = new Date().toISOString();
  const clean = normalizeDatabase(database);
  const index = clean.customers.findIndex((customer) => customer.id === id && !customer.deleted);
  if (index < 0) return { database: clean, customer: null, updated: false };
  const current = clean.customers[index];
  const updated = normalizeCustomer({ ...current, ...input, id: current.id, createdAt: current.createdAt, updatedAt: now, revision: current.revision + 1 }, now);
  clean.customers[index] = updated;
  clean.updatedAt = now;
  return { database: normalizeDatabase(clean), customer: updated, updated: true };
}

export function deleteCustomerById(database, id) {
  const now = new Date().toISOString();
  const clean = normalizeDatabase(database);
  const index = clean.customers.findIndex((customer) => customer.id === id && !customer.deleted);
  if (index < 0) return { database: clean, deleted: false };
  const current = clean.customers[index];
  clean.customers[index] = {
    id: current.id,
    recipient: '',
    address: '',
    district: '',
    city: '',
    districtCity: '',
    phone: '',
    phoneNormalized: '',
    clinic: '',
    createdAt: current.createdAt,
    updatedAt: now,
    revision: current.revision + 1,
    deleted: true,
    deletedAt: now
  };
  clean.updatedAt = now;
  return { database: normalizeDatabase(clean), deleted: true };
}

function looseText(text) {
  return normalizeForMatch(text).replace(/[çğıöşüâîû]/g, (char) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' }[char]));
}

const searchTextCache = new WeakMap();

function searchFields(customer) {
  const sourceKey = `${customer.recipient || ''} ${customer.clinic || ''}`;
  const cached = searchTextCache.get(customer);
  if (cached?.sourceKey === sourceKey) return cached;
  const recipient = normalizeForMatch(customer.recipient);
  const clinic = normalizeForMatch(customer.clinic);
  const fields = {
    sourceKey,
    recipient,
    clinic,
    looseRecipient: looseText(customer.recipient),
    looseClinic: looseText(customer.clinic)
  };
  searchTextCache.set(customer, fields);
  return fields;
}

function prepareTextQuery(query) {
  const normalizedQuery = normalizeForMatch(query);
  const looseQuery = looseText(query);
  return {
    normalizedQuery,
    looseQuery,
    terms: normalizedQuery.split(/\s+/).filter(Boolean),
    looseTerms: looseQuery.split(/\s+/).filter(Boolean)
  };
}

function scoreTextMatch(customer, preparedQuery) {
  if (!preparedQuery.normalizedQuery) return 0;
  const fields = searchFields(customer);
  if (!preparedQuery.terms.length) return 0;
  if (fields.recipient === preparedQuery.normalizedQuery || fields.looseRecipient === preparedQuery.looseQuery) return 100;
  if (fields.recipient.includes(preparedQuery.normalizedQuery) || fields.looseRecipient.includes(preparedQuery.looseQuery)) return 80;
  if (preparedQuery.terms.every((term) => fields.recipient.includes(term)) || preparedQuery.looseTerms.every((term) => fields.looseRecipient.includes(term))) return 60;
  if (fields.clinic.includes(preparedQuery.normalizedQuery) || fields.looseClinic.includes(preparedQuery.looseQuery)) return 20;
  return 0;
}

export function searchCustomers(database, query, limit = 8) {
  const customers = (database?.customers || []).filter((customer) => !customer.deleted);
  const text = String(query || '').trim();
  if (!text) return customers.slice(0, limit);
  const preparedQuery = prepareTextQuery(text);
  let digits = normalizePhoneDigits(text) || text.replace(/\D/g, '');
  if (digits.startsWith('90') && digits.length > 10) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return customers.map((customer) => {
    let score = scoreTextMatch(customer, preparedQuery);
    if (digits.length >= 3 && customer.phoneNormalized) {
      if (customer.phoneNormalized === digits) score = Math.max(score, 100);
      else if (customer.phoneNormalized.includes(digits)) score = Math.max(score, 85);
    }
    return { customer, score };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || searchFields(a.customer).recipient.localeCompare(searchFields(b.customer).recipient, 'tr-TR')).slice(0, limit).map((item) => item.customer);
}

export function customerToInputBlock(customer) {
  return [
    customer.recipient,
    customer.address,
    customer.districtCity,
    customer.phone,
    customer.clinic
  ].filter(Boolean).join('\n');
}

export function normalizePhoneForSearch(value) {
  const direct = normalizePhoneDigits(value);
  if (direct) return direct;
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits ? normalizePhoneDigits(digits) : '';
}

export function customerInputFromRecord(record) {
  return {
    recipient: record.recipient || '',
    address: record.address || '',
    district: record.district || '',
    city: record.city || '',
    districtCity: record.districtCity || '',
    phone: record.phone || '',
    clinic: record.clinic || ''
  };
}

export function mergeReconciledCustomers(localDatabase, remoteDatabase) {
  return mergeDatabases(localDatabase, remoteDatabase);
}

let customerDbWriteChain = Promise.resolve();
const SMALL_LOCAL_COPY_LIMIT = 3500000;

function writeSmallLocalCopy(storageKey, serialized) {
  try {
    if (serialized.length <= SMALL_LOCAL_COPY_LIMIT) localStorage.setItem(storageKey, serialized);
    else localStorage.removeItem(storageKey);
  } catch {}
}

function queueCustomerDatabaseWrite(storageKey, serialized) {
  customerDbWriteChain = customerDbWriteChain.catch(() => {}).then(async () => {
    try {
      await writeCustomerDatabaseText(storageKey, serialized);
    } catch (error) {
      console.warn('Müşteri veritabanı kalıcı depolamaya yazılamadı:', error);
    }
  });
  return customerDbWriteChain;
}

export function saveLocalDatabase(storageKey, database) {
  const clean = normalizeDatabase(database);
  const serialized = serializeDatabase(clean);
  writeSmallLocalCopy(storageKey, serialized);
  queueCustomerDatabaseWrite(storageKey, serialized);
  return customerDbWriteChain;
}

export function saveLocalDatabaseImmediate(storageKey, database) {
  const clean = normalizeDatabase(database);
  const serialized = serializeDatabase(clean);
  writeSmallLocalCopy(storageKey, serialized);
  queueCustomerDatabaseWrite(storageKey, serialized);
  return clean;
}

export async function flushLocalDatabaseWrites() {
  await customerDbWriteChain;
}

if (typeof window !== 'undefined') {
  window.__adresFlushCustomerDatabaseWrites = flushLocalDatabaseWrites;
}

export async function loadLocalDatabase(storageKey) {
  try {
    const stored = await readCustomerDatabaseText(storageKey);
    if (stored.text?.trim()) return parseDatabase(stored.text);
  } catch {}
  try {
    const fallback = localStorage.getItem(storageKey) || '';
    if (fallback.trim()) return parseDatabase(fallback);
  } catch {}
  return createEmptyDatabase();
}

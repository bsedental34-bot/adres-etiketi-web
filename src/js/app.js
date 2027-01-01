import { LABEL_LAYOUT, autoFormatAddress, createPagedRows, findPhones, getPrintableHeight } from './labels.js';
import { downloadBlob, createPdfFile, createWordFile } from './exporters.js';
import { connectDriveCloud, driveAuthorizationState, isDriveCloudSyncSupported, synchronizeDatabase } from './drive-sync.js';
import {
  createEmptyDatabase,
  normalizeDatabase,
  upsertCustomer,
  updateCustomerById,
  deleteCustomerById,
  searchCustomers,
  normalizePhoneForSearch,
  customerInputFromRecord,
  mergeReconciledCustomers,
  loadLocalDatabase,
  saveLocalDatabase,
  saveLocalDatabaseImmediate
} from './db.js';

const STORAGE_KEY = 'adresEtiket.records.v2';
const LEGACY_STORAGE_KEY = 'guvenDentalAddressLabels';
const DB_STORAGE_KEY = 'adresEtiket.customerDb.v1';
const DB_IDB_NAME = 'adres-etiket-db';
const DB_IDB_STORE = 'customerDb';
const DB_IDB_KEY = 'snapshot';
const SENDER = 'GÖN: GÜVEN DENTAL';
const MAX_RENDERED_AUTOCOMPLETE = 8;
const MAX_RENDERED_CUSTOMERS = 150;
const DRIVE_SYNC_INTERVAL_MS = 60000;

const entryFields = document.getElementById('entryFields');
const addAddressButton = document.getElementById('addAddressButton');
const previewArea = document.getElementById('previewArea');
const statusMessage = document.getElementById('statusMessage');
const overflowWarning = document.getElementById('overflowWarning');
const addressCount = document.getElementById('addressCount');
const clearTemplateButton = document.getElementById('clearTemplateButton');
const wordButton = document.getElementById('wordButton');
const pdfButton = document.getElementById('pdfButton');
const printButton = document.getElementById('printButton');
const networkStatus = document.getElementById('networkStatus');
const driveSyncStatus = document.getElementById('driveSyncStatus');
const driveSyncButton = document.getElementById('driveSyncButton');
const customerDbCount = document.getElementById('customerDbCount');
const customerDbList = document.getElementById('customerDbList');
const dbSearchInput = document.getElementById('dbSearchInput');

let driveFollowupCount = 0;
let entries = [];
let nextEntryOrder = 1;
let openEntryId = '';
let customerDb = createEmptyDatabase();
let editingCustomerId = null;
let customerDbById = new Map();
let previewTimer = 0;
let driveContinuousSyncEnabled = false;
let driveSyncIntervalId = 0;
let driveSyncTimer = 0;
let driveSyncRunning = false;
let driveSyncQueued = false;
let driveSyncRetryCount = 0;
const autocompleteTimers = new Map();

function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function createEntry(text = '', order = null) {
  return { id: uid(), text, order: order ?? nextEntryOrder++ };
}

function normalizeForMatch(text) {
  return (text || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR');
}

function setStatus(text, persistent = false) {
  statusMessage.textContent = text;
  clearTimeout(setStatus.timer);
  if (!persistent && text) {
    setStatus.timer = setTimeout(() => {
      statusMessage.textContent = '';
    }, 5000);
  }
}

function normalizeUppercaseText(text, singleLine = false) {
  const source = String(text ?? '');
  const newlineNormalized = source.replace(/\r\n?/g, '\n');
  const normalized = newlineNormalized
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(singleLine ? ' ' : '\n');
  return normalized.toLocaleUpperCase('tr-TR');
}

function createLabel(record) {
  const label = document.createElement('div');
  label.className = 'label';
  const sender = document.createElement('div');
  sender.className = 'sender-line';
  sender.textContent = SENDER;
  const blankTop = document.createElement('div');
  blankTop.className = 'blank-line';
  const content = document.createElement('div');
  content.className = 'address-content';
  content.textContent = record.lines.join('\n');
  const blankBottom = document.createElement('div');
  blankBottom.className = 'blank-line';
  label.append(sender, blankTop, content, blankBottom);
  return label;
}

function createEmptyState(text) {
  const box = document.createElement('div');
  box.className = 'empty-state';
  box.textContent = text;
  return box;
}

function entryDraft(entry, index = 0) {
  return autoFormatAddress(entry.text, index);
}

function workspaceDrafts() {
  return entries
    .map((entry, index) => {
      try {
        return entryDraft(entry, index);
      } catch (error) {
        console.warn('Adres ayrıştırma hatası; ham içerik korunuyor', error);
        const raw = normalizeUppercaseText(entry.text, true);
        const fallback = {
          id: `draft-${index + 1}`,
          index,
          originalRaw: entry.text,
          recipient: '',
          address: raw,
          district: '',
          city: '',
          districtCity: '',
          phone: '',
          clinic: '',
          uncertain: true,
          geoWarnings: [],
          lines: raw ? [raw] : []
        };
        fallback.text = fallback.lines.join('\n');
        return fallback;
      }
    })
    .filter((draft) => draft.lines.length);
}

function recipientFallback(text) {
  const firstLine = (text || '').split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
  return normalizeUppercaseText(firstLine, true).slice(0, 48);
}

function serializedEntries() {
  return entries.map((entry) => ({ id: entry.id, text: entry.text, order: entry.order }));
}

function saveRecords() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 3,
      records: [],
      entries: serializedEntries(),
      openEntryId,
      nextEntryOrder
    }));
  } catch (error) {
    console.warn('Taslak kaydedilemedi', error);
  }
}

function textForLegacyRecord(record) {
  if ((record?.originalRaw || '').trim()) return record.originalRaw.trim();
  return [record?.recipient, record?.address, record?.districtCity, record?.phone, record?.clinic]
    .filter(Boolean)
    .join('\n');
}

function migrateLegacy() {
  const hasNew = localStorage.getItem(STORAGE_KEY);
  const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (hasNew || !legacy) return false;
  try {
    const parsed = JSON.parse(legacy);
    const migrated = (parsed.records || [])
      .map((record, index) => createEntry(textForLegacyRecord(record), index + 1))
      .filter((entry) => entry.text.trim());
    nextEntryOrder = migrated.length + 1;
    openEntryId = migrated[0]?.id || '';
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 3,
      records: [],
      entries: serializedEntries(),
      openEntryId,
      nextEntryOrder
    }));
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    return migrated.length > 0;
  } catch (error) {
    console.warn('Eski veri taşınamadı', error);
    return false;
  }
}

function restoreRecords() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    const rowEntries = Array.isArray(stored?.entries) ? stored.entries : [];
    const seenTexts = new Set();
    entries = rowEntries
      .filter((row) => row && typeof row === 'object')
      .map((row, index) => ({
        id: typeof row.id === 'string' && row.id ? row.id : uid(),
        text: typeof row.text === 'string' ? row.text : '',
        order: Number.isFinite(row.order) ? row.order : index + 1
      }))
      .sort((a, b) => a.order - b.order);
    entries.forEach((entry) => {
      const key = normalizeForMatch(entry.text);
      if (key) seenTexts.add(key);
    });
    const legacyRecords = Array.isArray(stored?.records) ? stored.records : [];
    legacyRecords.forEach((record) => {
      const text = textForLegacyRecord(record);
      const key = normalizeForMatch(text);
      if (!text.trim() || seenTexts.has(key)) return;
      entries.push(createEntry(text, Number.isFinite(record.entryOrder) ? record.entryOrder : undefined));
      seenTexts.add(key);
    });
    entries.sort((a, b) => a.order - b.order);
    if (!entries.length) entries.push(createEntry());
    const highestOrder = entries.reduce((highest, entry) => Math.max(highest, entry.order || 0), 0);
    nextEntryOrder = Math.max(Number.isFinite(stored?.nextEntryOrder) ? stored.nextEntryOrder : 1, highestOrder + 1);
    const storedOpenId = typeof stored?.openEntryId === 'string' ? stored.openEntryId : '';
    openEntryId = entries.some((entry) => entry.id === storedOpenId)
      ? storedOpenId
      : (entries.find((entry) => entry.text.trim()) || entries[0]).id;
    saveRecords();
  } catch (error) {
    console.warn('Taslaklar okunamadı', error);
    entries = [createEntry()];
    openEntryId = entries[0].id;
  }
}

function normalizeRecipientKey(name) {
  return normalizeForMatch(name);
}

function findDuplicateCustomer(draft) {
  const recipientKey = normalizeRecipientKey(draft.recipient);
  const incomingPhone = normalizePhoneForSearch(draft.phone);
  return customerDb.customers.find((customer) => {
    if (customer.deleted || normalizeRecipientKey(customer.recipient) !== recipientKey) return false;
    const existingPhone = normalizePhoneForSearch(customer.phone);
    if (incomingPhone && existingPhone) return incomingPhone === existingPhone;
    return normalizeForMatch(customer.address) === normalizeForMatch(draft.address)
      && normalizeForMatch(customer.districtCity) === normalizeForMatch(draft.districtCity);
  });
}

function hasProvinceDistrictMismatch(draft) {
  return (draft.geoWarnings || []).some((warning) => warning.includes('il ve ilçe ilişkisi uyuşmuyor'));
}

function validCustomerDraft(draft) {
  return Boolean(
    draft.recipient
    && draft.address
    && draft.districtCity.includes('/')
    && !hasProvinceDistrictMismatch(draft)
  );
}

function persistCustomerDatabase() {
  customerDb = normalizeDatabase(customerDb);
  saveLocalDatabase(DB_STORAGE_KEY, customerDb, { idbName: DB_IDB_NAME, idbStore: DB_IDB_STORE, idbKey: DB_IDB_KEY });
  renderCustomerDatabase();
  queueDriveSync();
}

function saveValidCustomersToDatabase() {
  const stats = { total: 0, valid: 0, created: 0, updated: 0, duplicate: 0, skipped: 0 };
  workspaceDrafts().forEach((draft) => {
    stats.total += 1;
    if (!validCustomerDraft(draft) || findDuplicateCustomer(draft)?.deleted) {
      stats.skipped += 1;
      return;
    }
    stats.valid += 1;
    const result = upsertCustomer(customerDb, customerInputFromRecord(draft));
    customerDb = result.database;
    if (result.created) stats.created += 1;
    if (result.updated) stats.updated += 1;
    if (result.duplicate) stats.duplicate += 1;
  });
  if (stats.created || stats.updated) {
    persistCustomerDatabase();
  }
  return stats;
}

function updateActionStates() {
  const count = workspaceDrafts().length;
  const hasText = entries.some((entry) => entry.text.trim());
  addressCount.textContent = `${count} adres`;
  clearTemplateButton.disabled = !hasText;
  wordButton.disabled = !count;
  pdfButton.disabled = !count;
  printButton.disabled = !count;
}

function schedulePreviewRender() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 140);
}

function autocompleteQuery(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  const phone = findPhones(value)[0]?.national || '';
  const withoutPhoneLabels = value.replace(/(?:telefon|tel|gsm|cep|mobil)\s*[:.-]*/giu, '').replace(/[\s().+-]/g, '');
  if (phone && /^\d+$/.test(withoutPhoneLabels.replace(/\D/g, '')) && !value.includes('\n')) return phone;
  return value.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
}

function renderEntryAutocomplete(card, entry) {
  const list = card.querySelector('.autocomplete-list');
  if (!list) return;
  const query = autocompleteQuery(entry.text);
  list.innerHTML = '';
  if (!query) return;
  const matches = searchCustomers(customerDb, query).slice(0, MAX_RENDERED_AUTOCOMPLETE);
  matches.forEach((customer) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'autocomplete-item';
    button.dataset.autocompleteCustomer = customer.id;
    const title = document.createElement('strong');
    title.textContent = customer.recipient;
    const subtitle = document.createElement('span');
    subtitle.textContent = [customer.phone, customer.districtCity].filter(Boolean).join(' · ');
    button.append(title, subtitle);
    list.append(button);
  });
}

function updateEntryCardLive(card, entry, index) {
  const draft = entryDraft(entry, index);
  const summary = card.querySelector('.entry-summary');
  if (summary) summary.textContent = draft.recipient || recipientFallback(entry.text) || 'Yeni adres';
  const warning = card.querySelector('.entry-warning');
  if (warning) warning.hidden = !entry.text.trim() || !draft.uncertain;
  renderEntryAutocomplete(card, entry);
  updateActionStates();
}

function createEntryCard(entry, index) {
  const draft = entryDraft(entry, index);
  const isOpen = entry.id === openEntryId;
  const card = document.createElement('section');
  card.className = `entry-card${isOpen ? ' open' : ''}`;
  card.dataset.entryId = entry.id;

  const header = document.createElement('button');
  header.type = 'button';
  header.className = 'entry-header';
  header.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  const title = document.createElement('span');
  title.className = 'entry-title';
  title.textContent = `${index + 1}. ADRES`;
  const summary = document.createElement('span');
  summary.className = 'entry-summary';
  summary.textContent = draft.recipient || recipientFallback(entry.text) || 'Yeni adres';
  const chevron = document.createElement('span');
  chevron.className = 'entry-chevron';
  chevron.setAttribute('aria-hidden', 'true');
  chevron.textContent = '⌄';
  header.append(title, summary, chevron);

  const body = document.createElement('div');
  body.className = 'entry-body';
  const textarea = document.createElement('textarea');
  textarea.className = 'entry-textarea';
  textarea.rows = 4;
  textarea.placeholder = 'Adresi yazın veya yapıştırın';
  textarea.value = entry.text;
  textarea.setAttribute('aria-label', `${index + 1}. adres`);
  const autocomplete = document.createElement('div');
  autocomplete.className = 'autocomplete-list';
  const warning = document.createElement('span');
  warning.className = 'entry-warning';
  warning.textContent = 'Kontrol önerilir';
  warning.hidden = !entry.text.trim() || !draft.uncertain;
  const actions = document.createElement('div');
  actions.className = 'entry-actions';
  const removeButton = document.createElement('button');
  removeButton.type = 'button';
  removeButton.className = 'danger';
  removeButton.dataset.action = 'delete-entry';
  removeButton.textContent = 'Sil';
  actions.append(removeButton);
  body.append(textarea, autocomplete, warning, actions);
  card.append(header, body);
  renderEntryAutocomplete(card, entry);
  return card;
}

function renderEntryFields() {
  entryFields.innerHTML = '';
  entries.forEach((entry, index) => entryFields.append(createEntryCard(entry, index)));
  updateActionStates();
}

function focusEntry(entryId) {
  requestAnimationFrame(() => {
    const card = entryFields.querySelector(`[data-entry-id="${CSS.escape(entryId)}"]`);
    const textarea = card?.querySelector('textarea');
    if (!textarea) return;
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  });
}

function setOpenEntry(entryId, focus = false) {
  if (!entries.some((entry) => entry.id === entryId)) return;
  openEntryId = entryId;
  saveRecords();
  renderEntryFields();
  if (focus) focusEntry(entryId);
}

function deleteEntry(entryId) {
  const index = entries.findIndex((entry) => entry.id === entryId);
  if (index < 0) return;
  entries.splice(index, 1);
  if (!entries.length) entries.push(createEntry());
  if (openEntryId === entryId) {
    openEntryId = entries[Math.min(index, entries.length - 1)].id;
  }
  saveRecords();
  renderEntryFields();
  renderPreview();
}

function customerToInputText(customer) {
  return [customer.recipient, customer.address, customer.districtCity, customer.phone, customer.clinic]
    .filter(Boolean)
    .join('\n');
}

function fillCustomerAddress(entryId, customer) {
  const entry = entries.find((item) => item.id === entryId);
  if (!entry || !customer) return;
  entry.text = customerToInputText(customer);
  openEntryId = entryId;
  saveRecords();
  renderEntryFields();
  renderPreview();
  setStatus('Kayıtlı adres kullanıldı.');
  focusEntry(entryId);
}

function scheduleExactAutocompleteFill(card, entry) {
  const existing = autocompleteTimers.get(entry.id);
  clearTimeout(existing);
  if (entry.text.includes('\n')) return;
  const phoneDigits = findPhones(entry.text)[0]?.national || '';
  if (phoneDigits.length < 10) return;
  autocompleteTimers.set(entry.id, setTimeout(() => {
    if (!entry.text.trim() || entry.id !== openEntryId || entry.text.includes('\n')) return;
    const matches = searchCustomers(customerDb, phoneDigits);
    if (matches.length !== 1) return;
    fillCustomerAddress(entry.id, matches[0]);
  }, 550));
}

function measureAddresses(items) {
  const measureSheet = document.createElement('div');
  measureSheet.className = 'sheet measure-sheet';
  const measureGrid = document.createElement('div');
  measureGrid.className = 'print-grid';
  measureSheet.append(measureGrid);
  document.body.append(measureSheet);
  const nodes = items.map((item) => {
    const label = createLabel(item);
    measureGrid.append(label);
    return label;
  });
  const pxPerMm = measureSheet.getBoundingClientRect().width / LABEL_LAYOUT.pageWidth || (96 / 25.4);
  const measured = nodes.map((node, index) => ({
    address: items[index],
    height: node.getBoundingClientRect().height / pxPerMm
  }));
  measureSheet.remove();
  return measured;
}

function layoutAddresses(items) {
  const measured = measureAddresses(items);
  const pages = createPagedRows(measured);
  const printableHeight = getPrintableHeight();
  const overflow = measured.filter((item) => item.height > printableHeight + 0.2);
  return { measured, pages, overflow, printableHeight };
}

function createSheet(page, pageIndex, printableHeight) {
  const sheet = document.createElement('section');
  sheet.className = 'sheet';
  sheet.setAttribute('aria-label', `A4 sayfa ${pageIndex + 1}`);
  const grid = document.createElement('div');
  grid.className = 'print-grid';
  page.rows.forEach((row) => {
    const rowElement = document.createElement('div');
    rowElement.className = 'print-row';
    row.cells.forEach((cell) => {
      const label = createLabel(cell.address);
      if (cell.height > printableHeight + 0.2) label.classList.add('has-overflow');
      rowElement.append(label);
    });
    grid.append(rowElement);
  });
  sheet.append(grid);
  return sheet;
}

function fitPreviewSheets() {
  const frames = [...previewArea.querySelectorAll('.sheet-frame')];
  if (!frames.length) return;
  const styles = getComputedStyle(previewArea);
  const horizontalPadding = parseFloat(styles.paddingLeft || 0) + parseFloat(styles.paddingRight || 0);
  const availableWidth = Math.max(120, previewArea.clientWidth - horizontalPadding - 2);
  frames.forEach((frame) => {
    const sheet = frame.querySelector('.sheet');
    if (!sheet) return;
    const baseWidth = sheet.offsetWidth || (LABEL_LAYOUT.pageWidth * 96 / 25.4);
    const baseHeight = sheet.offsetHeight || (LABEL_LAYOUT.pageHeight * 96 / 25.4);
    const scale = Math.min(1, availableWidth / baseWidth);
    sheet.style.transform = `scale(${scale})`;
    frame.style.width = `${Math.floor(baseWidth * scale)}px`;
    frame.style.height = `${Math.floor(baseHeight * scale)}px`;
  });
}

function renderPreview() {
  updateActionStates();
  previewArea.innerHTML = '';
  overflowWarning.classList.add('hidden');
  overflowWarning.textContent = '';
  const items = workspaceDrafts();
  if (!items.length) {
    previewArea.append(createEmptyState('Adres girildiğinde A4 önizleme burada görünecek.'));
    return;
  }
  const layout = layoutAddresses(items);
  layout.pages.forEach((page, index) => {
    const wrap = document.createElement('div');
    wrap.className = 'page-wrap';
    const pageLabel = document.createElement('div');
    pageLabel.className = 'page-label';
    pageLabel.textContent = `Sayfa ${index + 1}`;
    const frame = document.createElement('div');
    frame.className = 'sheet-frame';
    frame.append(createSheet(page, index, layout.printableHeight));
    wrap.append(pageLabel, frame);
    previewArea.append(wrap);
  });
  if (layout.overflow.length) {
    overflowWarning.textContent = `UYARI: ${layout.overflow.length} adres bir A4 sütununa sığmıyor. Yazı tipi küçültülmedi ve içerik kesilmedi; yazdırmadan önce ilgili adresi kısaltın.`;
    overflowWarning.classList.remove('hidden');
  }
  fitPreviewSheets();
}

function outputLayout(items) {
  return layoutAddresses(items);
}

function customerOutputStatsMessage(stats) {
  if (stats.created) return `${stats.created} müşteri kaydedildi.`;
  if (stats.updated) return `${stats.updated} müşteri güncellendi.`;
  if (stats.skipped) return 'Eksik adresler müşteri veritabanına eklenmedi.';
  return '';
}

function prepareOutputItems() {
  try {
    const stats = saveValidCustomersToDatabase();
    const message = customerOutputStatsMessage(stats);
    if (message) setStatus(message);
  } catch (error) {
    console.error('Otomatik müşteri kaydı çıktıyı engellemeden atlandı', error);
    setStatus('Müşteri kaydında hata oluştu; çıktı yine de hazırlanıyor.');
  }
  return workspaceDrafts();
}

async function downloadWord() {
  if (wordButton.disabled) return;
  const items = prepareOutputItems();
  if (!items.length) return;
  wordButton.disabled = true;
  try {
    const file = await createWordFile(items, { pages: outputLayout(items).pages });
    downloadBlob(`adres-etiketleri-${new Date().toISOString().slice(0, 10)}.docx`, file.blob);
    setStatus('Word dosyası hazır.');
  } catch (error) {
    console.error(error);
    setStatus(`Word oluşturulamadı: ${error.message}`);
  } finally {
    updateActionStates();
  }
}

async function downloadPdf() {
  if (pdfButton.disabled) return;
  const items = prepareOutputItems();
  if (!items.length) return;
  pdfButton.disabled = true;
  try {
    const file = await createPdfFile(items, { pages: outputLayout(items).pages });
    downloadBlob(`adres-etiketleri-${new Date().toISOString().slice(0, 10)}.pdf`, file.blob);
    setStatus('PDF hazır.');
  } catch (error) {
    console.error(error);
    setStatus(`PDF oluşturulamadı: ${error.message}`);
  } finally {
    updateActionStates();
  }
}

function printOutput() {
  if (printButton.disabled) return;
  const items = prepareOutputItems();
  if (!items.length) return;
  renderPreview();
  setStatus('Yazdırma açılıyor.');
  setTimeout(() => {
    if (window.AndroidPrintBridge?.print) window.AndroidPrintBridge.print();
    else window.print();
  }, 80);
}

function updateNetworkStatus() {
  const online = navigator.onLine;
  networkStatus.textContent = online ? 'Çevrimiçi' : 'Çevrimdışı';
  networkStatus.classList.toggle('offline', !online);
}

function setDriveStatus(text, state = 'off') {
  driveSyncStatus.textContent = text;
  driveSyncStatus.dataset.state = state;
}

function setDriveButtonVisible(visible, label = "Drive'a bağlan") {
  driveSyncButton.hidden = !visible;
  driveSyncButton.textContent = label;
}

function activateContinuousDriveSync() {
  driveContinuousSyncEnabled = true;
  if (driveSyncIntervalId) return;
  driveSyncIntervalId = setInterval(() => {
    if (!driveContinuousSyncEnabled || !navigator.onLine) return;
    queueDriveSync(false);
  }, DRIVE_SYNC_INTERVAL_MS);
}

function persistSyncedDatabase(database) {
  customerDb = normalizeDatabase(database);
  saveLocalDatabase(DB_STORAGE_KEY, customerDb, { idbName: DB_IDB_NAME, idbStore: DB_IDB_STORE, idbKey: DB_IDB_KEY });
  renderCustomerDatabase();
}

function applySyncResultDatabase(remoteDatabase) {
  const merged = mergeReconciledCustomers(customerDb, remoteDatabase);
  persistSyncedDatabase(merged);
}

function scheduleDriveSyncRetry() {
  if (driveSyncRetryCount >= 5) return;
  const delay = Math.min(30000, 1500 * (2 ** driveSyncRetryCount));
  driveSyncRetryCount += 1;
  clearTimeout(driveSyncTimer);
  driveSyncTimer = setTimeout(runDriveSync, delay);
}

async function runDriveSync() {
  if (!navigator.onLine) {
    setDriveStatus('Drive çevrimdışı bekliyor', 'permission');
    return;
  }
  if (driveSyncRunning) {
    driveSyncQueued = true;
    return;
  }
  driveSyncRunning = true;
  let followupNeeded = false;
  try {
    const result = await synchronizeDatabase(customerDb, { interactive: false, getLocalDatabase: () => customerDb });
    if (result.status === 'synced') {
      driveSyncRetryCount = 0;
      applySyncResultDatabase(result.database);
      activateContinuousDriveSync();
      setDriveButtonVisible(false);
      setDriveStatus(result.wrote ? 'Drive eşitlendi' : 'Drive hazır', 'synced');
      followupNeeded = result.concurrentWriteStable === false && driveFollowupCount < 1;
      driveFollowupCount = followupNeeded ? driveFollowupCount + 1 : 0;
    } else if (result.status === 'permission-required') {
      driveSyncRetryCount = 0;
      driveContinuousSyncEnabled = false;
      setDriveButtonVisible(true, 'Drive yeniden bağlan');
      setDriveStatus('Drive yeniden bağlanmalı', 'permission');
    } else if (result.status === 'not-authorized') {
      driveSyncRetryCount = 0;
      driveContinuousSyncEnabled = false;
      setDriveButtonVisible(true);
      setDriveStatus('Drive kapalı', 'off');
    } else if (result.status === 'not-configured') {
      driveSyncRetryCount = 0;
      driveContinuousSyncEnabled = false;
      setDriveButtonVisible(false);
      setDriveStatus('Drive yapılandırması eksik', 'unsupported');
    } else if (result.status === 'unsupported') {
      driveSyncRetryCount = 0;
      driveContinuousSyncEnabled = false;
      setDriveButtonVisible(false);
      setDriveStatus('Drive desteklenmiyor', 'unsupported');
    } else if (result.status === 'conflict') {
      driveSyncRetryCount = 0;
      setDriveStatus('Drive dosyası korunuyor', 'conflict');
    } else {
      setDriveStatus('Drive bekliyor', 'error');
      scheduleDriveSyncRetry();
    }
  } catch (error) {
    console.warn('Drive senkronizasyonu başarısız:', error);
    setDriveStatus('Drive bekliyor', 'error');
    scheduleDriveSyncRetry();
  } finally {
    driveSyncRunning = false;
    if (driveSyncQueued || followupNeeded) {
      driveSyncQueued = false;
      clearTimeout(driveSyncTimer);
      driveSyncTimer = setTimeout(runDriveSync, 80);
    }
  }
}

function queueDriveSync(immediate = false) {
  if (!navigator.onLine) {
    setDriveStatus('Drive çevrimdışı bekliyor', 'permission');
    return;
  }
  if (driveSyncRunning) {
    driveSyncQueued = true;
    return;
  }
  clearTimeout(driveSyncTimer);
  driveSyncTimer = setTimeout(runDriveSync, immediate ? 50 : 800);
}

async function refreshDriveUi() {
  try {
    if (!isDriveCloudSyncSupported()) {
      driveContinuousSyncEnabled = false;
      setDriveButtonVisible(false);
      setDriveStatus('Drive desteklenmiyor', 'unsupported');
      return;
    }
    const state = await driveAuthorizationState();
    if (state.status === 'authorized') {
      activateContinuousDriveSync();
      setDriveButtonVisible(false);
      setDriveStatus('Drive hazır', 'ready');
      queueDriveSync(true);
      return;
    }
    if (state.status === 'permission-required') {
      activateContinuousDriveSync();
      setDriveButtonVisible(false);
      setDriveStatus('Drive yeniden bağlanıyor', 'permission');
      queueDriveSync(true);
      return;
    }
    if (state.status === 'not-configured') {
      driveContinuousSyncEnabled = false;
      setDriveButtonVisible(false);
      setDriveStatus('Drive yapılandırması eksik', 'unsupported');
      return;
    }
    driveContinuousSyncEnabled = false;
    setDriveButtonVisible(true);
    setDriveStatus('Drive kapalı', 'off');
  } catch {
    setDriveButtonVisible(true, 'Drive yeniden dene');
    setDriveStatus('Drive hatası', 'error');
  }
}

async function connectDrive() {
  driveSyncButton.disabled = true;
  setDriveStatus('Drive bağlanıyor', 'permission');
  try {
    await connectDriveCloud();
    const result = await synchronizeDatabase(customerDb, { interactive: true, getLocalDatabase: () => customerDb });
    if (result.status === 'synced') {
      driveSyncRetryCount = 0;
      applySyncResultDatabase(result.database);
      activateContinuousDriveSync();
      setDriveButtonVisible(false);
      setDriveStatus('Drive eşitlendi', 'synced');
      setStatus('Drive senkronizasyonu etkin.');
    } else if (result.status === 'not-configured') {
      setDriveButtonVisible(false);
      setDriveStatus('Drive yapılandırması eksik', 'unsupported');
    } else {
      setDriveButtonVisible(true, 'Drive yeniden dene');
      setDriveStatus(result.message || 'Drive bağlanamadı', 'error');
    }
  } catch (error) {
    if (error?.name !== 'AbortError') setStatus('Drive bağlantısı tamamlanmadı.');
    setDriveButtonVisible(true, 'Drive yeniden dene');
    setDriveStatus('Drive kapalı', 'off');
  } finally {
    driveSyncButton.disabled = false;
  }
}

function customerDisplayText(customer) {
  return [customer.recipient, customer.address, customer.districtCity, customer.phone, customer.clinic]
    .filter(Boolean)
    .join(' · ');
}

function renderCustomerDatabase() {
  const query = (dbSearchInput?.value || '').trim();
  customerDb = normalizeDatabase(customerDb);
  const activeCustomers = customerDb.customers.filter((customer) => !customer.deleted);
  customerDbById = new Map(activeCustomers.map((customer) => [customer.id, customer]));
  customerDbCount.textContent = `${activeCustomers.length} kayıtlı müşteri`;
  const matches = query ? searchCustomers(customerDb, query) : activeCustomers;
  customerDbList.innerHTML = '';
  if (!matches.length) {
    const empty = document.createElement('div');
    empty.className = 'muted db-empty';
    empty.textContent = query ? 'Aramayla eşleşen müşteri yok.' : 'Henüz kayıtlı müşteri yok.';
    customerDbList.append(empty);
    return;
  }
  const renderedMatches = matches.slice(0, MAX_RENDERED_CUSTOMERS);
  const fragment = document.createDocumentFragment();
  renderedMatches.forEach((customer) => {
    const row = document.createElement('div');
    row.className = 'customer-row';
    row.dataset.customerId = customer.id;
    const main = document.createElement('div');
    main.className = 'customer-main';
    const text = document.createElement('div');
    text.className = 'customer-text';
    text.textContent = customerDisplayText(customer);
    const actions = document.createElement('div');
    actions.className = 'customer-actions';
    const useButton = document.createElement('button');
    useButton.type = 'button';
    useButton.className = 'secondary compact';
    useButton.dataset.customerAction = 'use';
    useButton.textContent = 'Kullan';
    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.className = 'secondary compact';
    editButton.dataset.customerAction = 'edit';
    editButton.textContent = 'Düzenle';
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'danger compact';
    deleteButton.dataset.customerAction = 'delete';
    deleteButton.textContent = 'Sil';
    actions.append(useButton, editButton, deleteButton);
    main.append(text, actions);
    row.append(main);
    if (editingCustomerId === customer.id) row.append(createCustomerEditor(customer));
    fragment.append(row);
  });
  customerDbList.append(fragment);
  if (matches.length > renderedMatches.length) {
    const more = document.createElement('div');
    more.className = 'muted db-empty';
    more.textContent = `İlk ${renderedMatches.length} müşteri gösteriliyor; diğer kayıtlar için arama yapın.`;
    customerDbList.append(more);
  }
}

function createCustomerEditor(customer) {
  const editor = document.createElement('div');
  editor.className = 'editor';
  editor.innerHTML = `
    <label>Ad Soyad<input data-field="recipient" value=""></label>
    <label>Adres<textarea data-field="address" rows="3"></textarea></label>
    <label>İlçe / İl<input data-field="districtCity" value=""></label>
    <label>Telefon<input data-field="phone" value=""></label>
    <label>Klinik<input data-field="clinic" value=""></label>
    <div class="editor-actions">
      <button type="button" class="primary compact" data-editor-action="save">Kaydet</button>
      <button type="button" class="secondary compact" data-editor-action="cancel">Vazgeç</button>
    </div>
  `;
  editor.querySelector('[data-field="recipient"]').value = customer.recipient;
  editor.querySelector('[data-field="address"]').value = customer.address;
  editor.querySelector('[data-field="districtCity"]').value = customer.districtCity;
  editor.querySelector('[data-field="phone"]').value = customer.phone;
  editor.querySelector('[data-field="clinic"]').value = customer.clinic;
  return editor;
}

function saveCustomerEditor(row) {
  const customerId = row?.dataset.customerId;
  if (!customerId) return;
  const input = {
    recipient: normalizeUppercaseText(row.querySelector('[data-field="recipient"]').value, true),
    address: normalizeUppercaseText(row.querySelector('[data-field="address"]').value),
    districtCity: normalizeUppercaseText(row.querySelector('[data-field="districtCity"]').value, true),
    phone: row.querySelector('[data-field="phone"]').value.trim(),
    clinic: normalizeUppercaseText(row.querySelector('[data-field="clinic"]').value, true)
  };
  const result = updateCustomerById(customerDb, customerId, input);
  customerDb = result.database;
  if (!result.updated) {
    setStatus('Müşteri kaydı güncellenemedi.');
    return;
  }
  editingCustomerId = null;
  persistCustomerDatabase();
  setStatus('Müşteri kaydı güncellendi.');
}

async function restoreCustomerDatabase() {
  customerDb = await loadLocalDatabase(DB_STORAGE_KEY, {
    idbName: DB_IDB_NAME,
    idbStore: DB_IDB_STORE,
    idbKey: DB_IDB_KEY
  });
  saveLocalDatabaseImmediate(DB_STORAGE_KEY, customerDb, { idbName: DB_IDB_NAME, idbStore: DB_IDB_STORE, idbKey: DB_IDB_KEY });
  renderCustomerDatabase();
}

function useCustomer(customerId) {
  const customer = customerDbById.get(customerId);
  if (!customer) return;
  fillCustomerAddress(openEntryId || entries[0].id, customer);
}

function handleCustomerAction(event) {
  const actionButton = event.target.closest('[data-customer-action]');
  const editorButton = event.target.closest('[data-editor-action]');
  if (editorButton) {
    const row = editorButton.closest('.customer-row');
    if (editorButton.dataset.editorAction === 'save') saveCustomerEditor(row);
    if (editorButton.dataset.editorAction === 'cancel') {
      editingCustomerId = null;
      renderCustomerDatabase();
    }
    return;
  }
  if (!actionButton) return;
  const row = actionButton.closest('.customer-row');
  const customerId = row?.dataset.customerId;
  if (!customerId) return;
  const action = actionButton.dataset.customerAction;
  if (action === 'use') useCustomer(customerId);
  if (action === 'edit') {
    editingCustomerId = editingCustomerId === customerId ? null : customerId;
    renderCustomerDatabase();
  }
  if (action === 'delete') {
    const customer = customerDbById.get(customerId);
    if (!customer || !confirm(`${customer.recipient || 'Bu müşteri'} silinsin mi?`)) return;
    const result = deleteCustomerById(customerDb, customerId);
    customerDb = result.database;
    if (result.deleted) {
      persistCustomerDatabase();
      setStatus('Müşteri kaydı silindi.');
    }
  }
}

function clearTemplate() {
  if (!entries.some((entry) => entry.text.trim())) return;
  if (!confirm('Çalışma alanı temizlensin mi? Kayıtlı müşteriler silinmez.')) return;
  entries = [createEntry()];
  openEntryId = entries[0].id;
  saveRecords();
  renderEntryFields();
  renderPreview();
  setStatus('Çalışma alanı temizlendi.');
  focusEntry(openEntryId);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('./sw.js').catch((error) => console.warn('Service worker kaydedilemedi', error));
  }
}

entryFields.addEventListener('input', (event) => {
  const textarea = event.target.closest('textarea.entry-textarea');
  if (!textarea) return;
  const card = textarea.closest('.entry-card');
  const entry = entries.find((item) => item.id === card?.dataset.entryId);
  if (!entry) return;
  entry.text = textarea.value;
  saveRecords();
  const index = entries.findIndex((item) => item.id === entry.id);
  updateEntryCardLive(card, entry, index);
  scheduleExactAutocompleteFill(card, entry);
  schedulePreviewRender();
});

entryFields.addEventListener('click', (event) => {
  const autocompleteButton = event.target.closest('[data-autocomplete-customer]');
  if (autocompleteButton) {
    const card = autocompleteButton.closest('.entry-card');
    const customer = customerDbById.get(autocompleteButton.dataset.autocompleteCustomer);
    fillCustomerAddress(card?.dataset.entryId, customer);
    return;
  }
  const deleteButton = event.target.closest('[data-action="delete-entry"]');
  if (deleteButton) {
    deleteEntry(deleteButton.closest('.entry-card')?.dataset.entryId);
    return;
  }
  const header = event.target.closest('.entry-header');
  if (header) {
    const entryId = header.closest('.entry-card')?.dataset.entryId;
    if (entryId && entryId !== openEntryId) setOpenEntry(entryId, true);
  }
});

addAddressButton.addEventListener('click', () => {
  const entry = createEntry();
  entries.push(entry);
  openEntryId = entry.id;
  saveRecords();
  renderEntryFields();
  renderPreview();
  focusEntry(entry.id);
});

clearTemplateButton.addEventListener('click', clearTemplate);
wordButton.addEventListener('click', downloadWord);
pdfButton.addEventListener('click', downloadPdf);
printButton.addEventListener('click', printOutput);
driveSyncButton.addEventListener('click', connectDrive);
customerDbList.addEventListener('click', handleCustomerAction);
dbSearchInput?.addEventListener('input', renderCustomerDatabase);
window.addEventListener('online', () => {
  updateNetworkStatus();
  if (driveContinuousSyncEnabled) queueDriveSync(true);
});
window.addEventListener('offline', updateNetworkStatus);
window.addEventListener('resize', fitPreviewSheets);
async function init() {
  if (document.fonts?.load) {
    try {
      await Promise.race([
        document.fonts.load(`16pt "${LABEL_LAYOUT.fontFamily}"`),
        new Promise((resolve) => setTimeout(resolve, 1600))
      ]);
    } catch (error) {
      console.warn('Archivo Black ölçüm öncesi yüklenemedi', error);
    }
  }
  migrateLegacy();
  restoreRecords();
  renderEntryFields();
  renderPreview();
  updateNetworkStatus();
  registerServiceWorker();
  await restoreCustomerDatabase();
  renderCustomerDatabase();
  refreshDriveUi();
}

init();

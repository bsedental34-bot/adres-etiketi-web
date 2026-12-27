import {
  LABEL_LAYOUT,
  DEFAULT_SENDER_NAME,
  createDynamicPrintPages,
  formatSenderLine,
  getOutputLines,
  normalizeForMatch,
  parseRawAddresses
} from './labels.js';
import { createPdfFile, createWordFile, downloadBlob } from './exporters.js';
import {
  addressToCsvRecord,
  csvRecordKey,
  csvRecordToAddress,
  importCsvAddresses,
  makeTemplateRecords,
  serializeCsv
} from './csv.js';

const $ = (id) => document.getElementById(id);
const elements = {
  rawInput: $('rawAddressInput'),
  addAddressButton: $('addAddressButton'),
  addressCount: $('addressCount'),
  overflowWarning: $('overflowWarning'),
  previewArea: $('previewArea'),
  wordButton: $('wordButton'),
  pdfButton: $('pdfButton'),
  printButton: $('printButton'),
  networkStatus: $('networkStatus'),
  installButton: $('installButton'),
  csvFileInput: $('csvFileInput'),
  csvImportButton: $('csvImportButton'),
  csvExportButton: $('csvExportButton'),
  csvTemplateButton: $('csvTemplateButton'),
  csvReport: $('csvReport'),
  searchInput: $('searchInput'),
  selectVisibleButton: $('selectVisibleButton'),
  clearSelectionButton: $('clearSelectionButton'),
  deleteSelectedButton: $('deleteSelectedButton'),
  undoButton: $('undoButton'),
  addressList: $('addressList'),
  selectionSummary: $('selectionSummary'),
  statusMessage: $('statusMessage')
};

const STORAGE_KEYS = {
  records: 'adresEtiket.records.v1'
};

let manualEntries = [];
let manualAddresses = [];
let csvAddresses = [];
let addresses = [];
let selectedIds = new Set();
let customSelection = false;
let undoStack = [];
let deferredInstallPrompt = null;
let statusTimer = null;

function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : { ...fallback };
  } catch {
    return { ...fallback };
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn('Yerel depolama yazılamadı:', error);
  }
}

function persistRecords() {
  writeStorage(STORAGE_KEYS.records, {
    rawText: elements.rawInput.value,
    manualEntries: [...manualEntries],
    csvAddresses: cloneAddressList(csvAddresses)
  });
}

function restoreStoredRecords() {
  const stored = readStorage(STORAGE_KEYS.records, { rawText: '', manualEntries: [], csvAddresses: [] });
  if (typeof stored.rawText === 'string' && stored.rawText.trim()) {
    elements.rawInput.value = stored.rawText;
  }
  if (Array.isArray(stored.manualEntries)) {
    manualEntries = stored.manualEntries.filter((entry) => typeof entry === 'string' && entry.trim());
  }
  if (Array.isArray(stored.csvAddresses)) {
    csvAddresses = cloneAddressList(stored.csvAddresses)
      .filter((address) => address && (address.text || address.raw || address.sourceRecord))
      .map((address, index) => ({ ...address, index, origin: 'csv' }));
  }
}

function hashText(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function assignAddressIds(list) {
  const occurrences = new Map();
  return list.map((address, index) => {
    const base = hashText(`${address.origin}|${address.text}`);
    const occurrence = occurrences.get(base) || 0;
    occurrences.set(base, occurrence + 1);
    return { ...address, index, id: `${address.origin}-${base}-${occurrence}` };
  });
}

function cloneAddressList(list) {
  return list.map((address) => ({
    ...address,
    lines: [...(address.lines || [])],
    sourceRecord: address.sourceRecord ? { ...address.sourceRecord } : undefined
  }));
}

function createSnapshot() {
  return {
    rawText: elements.rawInput.value,
    manualEntries: [...manualEntries],
    csvAddresses: cloneAddressList(csvAddresses),
    selectedIds: [...selectedIds],
    customSelection
  };
}

function pushUndo() {
  undoStack.push(createSnapshot());
  if (undoStack.length > 10) undoStack.shift();
  elements.undoButton.disabled = false;
}

function setStatus(message, persistent = false) {
  clearTimeout(statusTimer);
  elements.statusMessage.textContent = message;
  if (!persistent && message) {
    statusTimer = setTimeout(() => {
      elements.statusMessage.textContent = '';
    }, 6000);
  }
}

function getSelectedAddresses() {
  return addresses.filter((address) => selectedIds.has(address.id));
}

function getOutputOptions() {
  return {
    senderName: DEFAULT_SENDER_NAME,
    offsetX: 0,
    offsetY: 0,
    cutLines: false
  };
}

function createEmptyState(message = 'Adresleri yapıştırdığınızda A4 etiket önizlemesi burada görünecek.') {
  const empty = document.createElement('div');
  empty.className = 'empty-state preview-empty';
  empty.textContent = message;
  return empty;
}

function createLabel(address) {
  const options = getOutputOptions();
  const label = document.createElement('article');
  label.className = 'label';

  const senderBlock = document.createElement('div');
  senderBlock.className = 'sender-block';
  const sender = document.createElement('div');
  sender.className = 'sender-line';
  sender.textContent = formatSenderLine(options.senderName);
  senderBlock.appendChild(sender);

  const senderBlank = document.createElement('div');
  senderBlank.className = 'blank-line sender-blank';
  senderBlank.setAttribute('aria-hidden', 'true');

  const content = document.createElement('div');
  content.className = 'address-content';
  content.textContent = getOutputLines(address).join('\n');

  const endBlank = document.createElement('div');
  endBlank.className = 'blank-line address-end-blank';
  endBlank.setAttribute('aria-hidden', 'true');

  label.append(senderBlock, senderBlank, content, endBlank);
  return label;
}

function applySheetSettings(sheet) {
  sheet.style.setProperty('--offset-x', '0mm');
  sheet.style.setProperty('--offset-y', '0mm');
}

function measureLabels(printable) {
  const measureSheet = document.createElement('div');
  measureSheet.className = 'sheet measure-sheet';
  measureSheet.setAttribute('aria-hidden', 'true');
  const labels = printable.map((address) => {
    const label = createLabel(address);
    measureSheet.appendChild(label);
    return { address, label };
  });
  document.body.appendChild(measureSheet);
  const mmScale = measureSheet.offsetWidth / LABEL_LAYOUT.pageWidth || 1;
  const measured = labels.map(({ address, label }) => ({
    address,
    height: label.offsetHeight / mmScale
  }));
  measureSheet.remove();
  return measured;
}

function createDynamicSheet(page) {
  const sheet = document.createElement('div');
  sheet.className = 'sheet';
  applySheetSettings(sheet);
  const columnsElement = document.createElement('div');
  columnsElement.className = 'print-columns';
  page.columns.forEach((column) => {
    const columnElement = document.createElement('div');
    columnElement.className = 'print-column';
    column.cells.forEach((cell) => {
      const label = createLabel(cell.address);
      label.dataset.addressIndex = String(cell.address.index + 1);
      label.style.minHeight = `${cell.height}mm`;
      columnElement.appendChild(label);
    });
    columnsElement.appendChild(columnElement);
  });
  sheet.appendChild(columnsElement);
  return sheet;
}

function updateOverflowWarning() {
  elements.previewArea.querySelectorAll('.label.has-overflow').forEach((label) => label.classList.remove('has-overflow'));
  elements.overflowWarning.classList.add('hidden');
  elements.overflowWarning.textContent = '';
  return 0;
}

function renderPreview() {
  elements.previewArea.innerHTML = '';
  const printable = getSelectedAddresses();
  elements.addressCount.textContent = `${addresses.length} adres`;
  elements.selectionSummary.textContent = `${printable.length} seçili`;
  elements.wordButton.disabled = !printable.length;
  elements.pdfButton.disabled = !printable.length;
  elements.printButton.disabled = !printable.length;
  elements.csvExportButton.disabled = !addresses.length;

  if (!printable.length) {
    const message = addresses.length
      ? 'Hiç adres seçilmedi. A4 çıktısı için listeden en az bir adres seçin.'
      : 'Adresleri yapıştırdığınızda veya CSV içe aktardığınızda A4 etiket önizlemesi burada görünecek.';
    elements.previewArea.appendChild(createEmptyState(message));
    elements.overflowWarning.classList.add('hidden');
    return;
  }

  const measured = measureLabels(printable);
  const pages = createDynamicPrintPages(measured, getOutputOptions());
  pages.forEach((page) => elements.previewArea.appendChild(createDynamicSheet(page)));
  requestAnimationFrame(updateOverflowWarning);
}

function getVisibleAddresses() {
  const query = normalizeForMatch(elements.searchInput.value);
  if (!query) return addresses;
  return addresses.filter((address) => normalizeForMatch(address.text).includes(query));
}

function renderAddressList() {
  elements.addressList.innerHTML = '';
  const visible = getVisibleAddresses();
  if (!visible.length) {
    if (addresses.length) {
      const empty = document.createElement('div');
      empty.className = 'list-empty-note';
      empty.textContent = 'Arama ile eşleşen adres yok.';
      elements.addressList.appendChild(empty);
    }
    return;
  }

  visible.forEach((address) => {
    const row = document.createElement('label');
    row.className = 'address-row';
    row.dataset.addressId = address.id;
    row.classList.toggle('selected', selectedIds.has(address.id));

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'address-check';
    checkbox.checked = selectedIds.has(address.id);
    checkbox.setAttribute('aria-label', `${address.index + 1}. adresi seç`);

    const textWrap = document.createElement('div');
    const number = document.createElement('span');
    number.className = 'row-number';
    number.textContent = `#${address.index + 1}`;
    const text = document.createElement('span');
    text.className = 'row-text';
    text.textContent = address.lines.slice(0, 3).join(' · ') + (address.lines.length > 3 ? ' …' : '');
    textWrap.append(number, text);

    row.append(checkbox, textWrap);
    elements.addressList.appendChild(row);
  });
}

function renderAll() {
  renderAddressList();
  renderPreview();
}

function rebuildAddresses(options = {}) {
  const previousIds = new Set(addresses.map((address) => address.id));
  const previousSelection = new Set(selectedIds);
  addresses = assignAddressIds([...manualAddresses, ...csvAddresses]);

  if (!customSelection) {
    selectedIds = new Set(addresses.map((address) => address.id));
  } else {
    selectedIds = new Set(addresses.filter((address) => previousSelection.has(address.id)).map((address) => address.id));
    if (options.selectAdded) {
      addresses.forEach((address) => {
        if (!previousIds.has(address.id)) selectedIds.add(address.id);
      });
    }
  }
  persistRecords();
  renderAll();
}

function parseStoredManualEntries() {
  return manualEntries.flatMap((entry) => parseRawAddresses(entry).map((address) => ({ ...address, origin: 'manual' })));
}

function parseDraftAddresses() {
  return parseRawAddresses(elements.rawInput.value).map((address) => ({ ...address, origin: 'draft' }));
}

function syncManualFromInput() {
  manualAddresses = [...parseStoredManualEntries(), ...parseDraftAddresses()];
  rebuildAddresses({ selectAdded: true });
}

function addCurrentAddress() {
  const parsed = parseRawAddresses(elements.rawInput.value);
  if (!parsed.length) {
    setStatus('Önce eklenecek adresi yazın.');
    elements.rawInput.focus();
    return;
  }
  pushUndo();
  manualEntries.push(...parsed.map((address) => address.raw));
  elements.rawInput.value = '';
  syncManualFromInput();
  setStatus(`${parsed.length} adres listeye eklendi. Yeni adres girebilirsiniz.`);
  elements.rawInput.focus();
}

function restoreUndo() {
  const snapshot = undoStack.pop();
  if (!snapshot) return;
  elements.rawInput.value = snapshot.rawText;
  manualEntries = [...(snapshot.manualEntries || [])];
  csvAddresses = cloneAddressList(snapshot.csvAddresses);
  customSelection = snapshot.customSelection;
  manualAddresses = [...parseStoredManualEntries(), ...parseDraftAddresses()];
  addresses = assignAddressIds([...manualAddresses, ...csvAddresses]);
  selectedIds = new Set(snapshot.selectedIds);
  elements.undoButton.disabled = undoStack.length === 0;
  persistRecords();
  renderAll();
  setStatus('Son işlem geri alındı.');
}

function deleteSelectedAddresses() {
  const selected = getSelectedAddresses();
  if (!selected.length) {
    setStatus('Silmek için önce adres seçin.');
    return;
  }
  if (!window.confirm(`${selected.length} adres silinsin mi? Bu işlem Geri Al ile döndürülebilir.`)) return;

  pushUndo();
  const remaining = addresses.filter((address) => !selectedIds.has(address.id));
  manualEntries = remaining.filter((address) => address.origin === 'manual').map((address) => address.raw);
  csvAddresses = remaining.filter((address) => address.origin === 'csv');
  elements.rawInput.value = remaining.filter((address) => address.origin === 'draft').map((address) => address.raw).join('\n\n');
  manualAddresses = remaining.filter((address) => address.origin === 'manual' || address.origin === 'draft');
  rebuildAddresses();
  setStatus(`${selected.length} adres silindi. Gerekirse Geri Al kullanın.`);
}

function appendReportItems(list, items, formatter) {
  items.slice(0, 12).forEach((item) => {
    const li = document.createElement('li');
    li.textContent = formatter(item);
    list.appendChild(li);
  });
  if (items.length > 12) {
    const li = document.createElement('li');
    li.textContent = `… ve ${items.length - 12} kayıt daha`;
    list.appendChild(li);
  }
}

function renderCsvReport(result, skippedExisting, importedCount) {
  const box = elements.csvReport;
  box.innerHTML = '';
  box.className = 'report-box';
  const hasErrors = result.errors.length > 0;
  const hasWarnings = result.warnings.length > 0 || result.duplicates.length > 0 || skippedExisting > 0;
  box.classList.add(hasErrors ? 'error' : hasWarnings ? 'warning' : 'success');

  const title = document.createElement('strong');
  title.textContent = `${importedCount} kayıt içe aktarıldı · ${result.rowCount} satır okundu`;
  const summary = document.createElement('div');
  summary.textContent = `Ayrıca ${skippedExisting} mükerrer/mevcut kayıt atlandı, ${result.errors.length} bozuk satır, ${result.warnings.length + result.duplicates.length} uyarı.`;
  const list = document.createElement('ul');
  appendReportItems(list, result.errors, (item) => `Satır ${item.lineNumber}: ${item.message}`);
  appendReportItems(list, result.warnings, (item) => `Satır ${item.lineNumber}: ${item.message}`);
  appendReportItems(list, result.duplicates, (item) => `Satır ${item.lineNumber}: ${item.name} mükerrer (ilk kayıt satır ${item.firstLineNumber})`);
  box.append(title, summary);
  if (list.children.length) box.appendChild(list);
  box.classList.remove('hidden');
}

function addressKey(address) {
  if (address.sourceRecord) return csvRecordKey(address.sourceRecord);
  return normalizeForMatch(address.text);
}

async function handleCsvFile() {
  const file = elements.csvFileInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const result = importCsvAddresses(text);
    const existingKeys = new Set(addresses.map(addressKey));
    const fileKeys = new Set();
    const toAdd = [];
    let skippedExisting = 0;

    result.records.forEach((record) => {
      const key = csvRecordKey(record);
      if (existingKeys.has(key) || fileKeys.has(key)) {
        skippedExisting += 1;
        return;
      }
      fileKeys.add(key);
      toAdd.push(csvRecordToAddress(record, csvAddresses.length + toAdd.length));
    });

    if (toAdd.length) {
      pushUndo();
      csvAddresses.push(...toAdd);
      rebuildAddresses({ selectAdded: true });
    } else {
      renderCsvReport(result, skippedExisting, 0);
      renderAll();
    }
    renderCsvReport(result, skippedExisting, toAdd.length);
    setStatus(`${toAdd.length} CSV kaydı listeye eklendi.`);
  } catch (error) {
    elements.csvReport.className = 'report-box error';
    elements.csvReport.textContent = `CSV okunamadı: ${error.message}`;
    elements.csvReport.classList.remove('hidden');
  } finally {
    elements.csvFileInput.value = '';
  }
}

function downloadCsvExport() {
  if (!addresses.length) return;
  const csv = serializeCsv(addresses.map(addressToCsvRecord));
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  downloadBlob(`adresler-${new Date().toISOString().slice(0, 10)}.csv`, blob);
}

async function downloadCsvTemplate() {
  try {
    const response = await fetch('./examples/ornek-adresler.csv');
    if (!response.ok) throw new Error('şablon dosyası bulunamadı');
    const blob = await response.blob();
    downloadBlob('ornek-adresler.csv', new Blob([await blob.text()], { type: 'text/csv;charset=utf-8' }));
  } catch {
    const csv = serializeCsv(makeTemplateRecords());
    downloadBlob('ornek-adresler.csv', new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  }
}

async function downloadWord() {
  const printable = getSelectedAddresses();
  if (!printable.length) return;
  const file = createWordFile(printable, getOutputOptions());
  downloadBlob(`adres-etiketleri-${new Date().toISOString().slice(0, 10)}.docx`, file.blob);
}

async function downloadPdf() {
  const printable = getSelectedAddresses();
  if (!printable.length) return;
  elements.pdfButton.disabled = true;
  elements.pdfButton.textContent = 'PDF hazırlanıyor…';
  try {
    const file = await createPdfFile(printable, getOutputOptions());
    downloadBlob(`adres-etiketleri-${new Date().toISOString().slice(0, 10)}.pdf`, file.blob);
    if (file.truncatedCount) {
      alert(`${file.truncatedCount} etikette uzun adres sınıra sığdırılamadı ve üç nokta ile kısaltıldı.`);
    }
  } catch (error) {
    alert(`PDF oluşturulamadı: ${error.message}`);
  } finally {
    elements.pdfButton.textContent = 'PDF indir';
    elements.pdfButton.disabled = getSelectedAddresses().length === 0;
  }
}


function updateNetworkStatus() {
  const online = navigator.onLine;
  elements.networkStatus.textContent = online ? 'Çevrimiçi' : 'Çevrimdışı';
  elements.networkStatus.classList.toggle('offline', !online);
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('./sw.js');
  } catch (error) {
    console.warn('Service worker kaydedilemedi:', error);
  }
}

function bindEvents() {
  elements.rawInput.addEventListener('input', syncManualFromInput);
  elements.addAddressButton.addEventListener('click', addCurrentAddress);
  elements.rawInput.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      addCurrentAddress();
    }
  });
  elements.wordButton.addEventListener('click', downloadWord);
  elements.pdfButton.addEventListener('click', downloadPdf);
  elements.printButton.addEventListener('click', () => window.print());

  elements.csvImportButton.addEventListener('click', () => elements.csvFileInput.click());
  elements.csvFileInput.addEventListener('change', handleCsvFile);
  elements.csvExportButton.addEventListener('click', downloadCsvExport);
  elements.csvTemplateButton.addEventListener('click', downloadCsvTemplate);

  elements.searchInput.addEventListener('input', renderAddressList);
  elements.selectVisibleButton.addEventListener('click', () => {
    getVisibleAddresses().forEach((address) => selectedIds.add(address.id));
    customSelection = true;
    renderAll();
    setStatus('Görünen adresler seçildi.');
  });
  elements.clearSelectionButton.addEventListener('click', () => {
    selectedIds.clear();
    customSelection = true;
    renderAll();
    setStatus('Seçim temizlendi; çıktı için adres seçin.');
  });
  elements.deleteSelectedButton.addEventListener('click', deleteSelectedAddresses);
  elements.undoButton.addEventListener('click', restoreUndo);
  elements.addressList.addEventListener('change', (event) => {
    if (!event.target.classList.contains('address-check')) return;
    const row = event.target.closest('.address-row');
    const id = row?.dataset.addressId;
    if (!id) return;
    if (event.target.checked) selectedIds.add(id);
    else selectedIds.delete(id);
    customSelection = true;
    row.classList.toggle('selected', event.target.checked);
    renderPreview();
  });

  window.addEventListener('online', updateNetworkStatus);
  window.addEventListener('offline', updateNetworkStatus);
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    elements.installButton.classList.remove('hidden');
  });
  elements.installButton.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    elements.installButton.classList.add('hidden');
  });
}

function init() {
  restoreStoredRecords();
  bindEvents();
  updateNetworkStatus();
  syncManualFromInput();
  registerServiceWorker();
}

init();

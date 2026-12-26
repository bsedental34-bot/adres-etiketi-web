import { normalizeForMatch, normalizeSpaces } from './labels.js';

export const CSV_HEADERS = ['Ad Soyad', 'Adres', 'Telefon', 'Posta Kodu', 'Şehir', 'Not'];
export const CSV_DELIMITER = ';';

const HEADER_ALIASES = {
  name: ['adsoyad', 'ad', 'isim', 'alici', 'musteri'],
  address: ['adres', 'teslimatadresi', 'adresdetayi', 'adresdetay'],
  phone: ['telefon', 'tel', 'gsm', 'telefonnumarasi', 'ceptelefonu'],
  postalCode: ['postakodu', 'posta', 'pk'],
  city: ['sehir', 'il', 'kent'],
  note: ['not', 'aciklama', 'kargonotu']
};

function normalizeHeader(value) {
  return normalizeForMatch(value).replace(/[^a-z0-9]/g, '');
}

function detectDelimiter(text) {
  const firstLine = String(text).split(/\r?\n/, 1)[0] || '';
  const semicolons = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  return semicolons >= commas ? ';' : ',';
}

export function parseCsvRows(input) {
  const text = String(input ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const delimiter = detectDelimiter(text);
  const rows = [];
  const errors = [];
  let row = [];
  let field = '';
  let line = 1;
  let rowLine = 1;
  let quoteLine = 1;
  let inQuotes = false;
  let rowHasContent = false;

  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    if (rowHasContent || row.some((cell) => cell.trim() !== '')) {
      rows.push({ lineNumber: rowLine, cells: row });
    }
    row = [];
    rowHasContent = false;
    rowLine = line + 1;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === '\n') line += 1;
        field += char;
      }
      rowHasContent = true;
      continue;
    }

    if (char === '"' && field.trim() === '') {
      inQuotes = true;
      quoteLine = line;
      field = '';
      rowHasContent = true;
    } else if (char === delimiter) {
      pushField();
    } else if (char === '\n') {
      pushField();
      pushRow();
      line += 1;
      rowLine = line;
    } else {
      field += char;
      if (char.trim()) rowHasContent = true;
    }
  }

  if (inQuotes) {
    errors.push({ lineNumber: quoteLine, message: 'Kapatılmamış tırnak işareti' });
  }
  if (field || row.length || rowHasContent) {
    pushField();
    pushRow();
  }
  return { rows, errors, delimiter };
}

function findHeaderIndex(headerCells, key) {
  const aliases = HEADER_ALIASES[key];
  return headerCells.findIndex((cell) => aliases.includes(normalizeHeader(cell)));
}

export function isValidTurkishPhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return false;
  let national = digits;
  if (national.startsWith('90') && national.length === 12) national = national.slice(2);
  if (national.startsWith('0') && national.length === 11) national = national.slice(1);
  return /^[2-5]\d{9}$/.test(national);
}

export function validateCsvRecord(record, lineNumber = 0) {
  const warnings = [];
  if (record.postalCode && !/^\d{5}$/.test(record.postalCode)) {
    warnings.push({ lineNumber, field: 'Posta Kodu', message: `Posta kodu 5 haneli olmalı: ${record.postalCode}` });
  }
  if (record.phone && !isValidTurkishPhone(record.phone)) {
    warnings.push({ lineNumber, field: 'Telefon', message: `Telefon formatı şüpheli: ${record.phone}` });
  }
  return warnings;
}

export function csvRecordKey(record) {
  return normalizeForMatch([record.name, record.address, record.postalCode, record.city].filter(Boolean).join('|'));
}

export function importCsvAddresses(input) {
  const parsed = parseCsvRows(input);
  const errors = [...parsed.errors];
  const warnings = [];
  const duplicates = [];
  const records = [];
  const rows = [...parsed.rows];

  if (!rows.length) {
    return { records, errors: [{ lineNumber: 1, message: 'CSV dosyası boş' }], warnings, duplicates, delimiter: parsed.delimiter, rowCount: 0 };
  }

  const header = rows.shift().cells.map((cell) => cell.trim());
  const indexes = {
    name: findHeaderIndex(header, 'name'),
    address: findHeaderIndex(header, 'address'),
    phone: findHeaderIndex(header, 'phone'),
    postalCode: findHeaderIndex(header, 'postalCode'),
    city: findHeaderIndex(header, 'city'),
    note: findHeaderIndex(header, 'note')
  };

  if (indexes.address < 0) {
    errors.push({ lineNumber: 1, message: 'Adres sütunu bulunamadı. Beklenen başlık: Adres' });
    return { records, errors, warnings, duplicates, delimiter: parsed.delimiter, rowCount: rows.length };
  }

  const seen = new Map();
  rows.forEach(({ lineNumber, cells }) => {
    let rowCells = cells;
    if (rowCells.length > header.length) {
      const extraCells = rowCells.slice(header.length);
      if (extraCells.every((cell) => cell.trim() === '')) {
        rowCells = rowCells.slice(0, header.length);
      } else {
        errors.push({ lineNumber, message: `Sütun sayısı fazla (${rowCells.length}/${header.length})` });
        return;
      }
    }
    const get = (index) => (index >= 0 ? normalizeSpaces(rowCells[index] || '') : '');
    const record = {
      lineNumber,
      name: get(indexes.name),
      address: get(indexes.address),
      phone: get(indexes.phone),
      postalCode: get(indexes.postalCode).replace(/\s/g, ''),
      city: get(indexes.city),
      note: get(indexes.note)
    };
    if (!record.address) {
      errors.push({ lineNumber, message: 'Adres alanı boş' });
      return;
    }
    if (!record.name) {
      warnings.push({ lineNumber, field: 'Ad Soyad', message: 'Alıcı adı boş' });
    }
    warnings.push(...validateCsvRecord(record, lineNumber));
    const key = csvRecordKey(record);
    if (seen.has(key)) {
      duplicates.push({ lineNumber, firstLineNumber: seen.get(key), name: record.name || '(isimsiz)' });
    } else {
      seen.set(key, lineNumber);
    }
    records.push(record);
  });

  return { records, errors, warnings, duplicates, delimiter: parsed.delimiter, rowCount: rows.length };
}

export function csvRecordToAddress(record, index = 0) {
  const addressLines = normalizeSpaces(record.address)
    .split(/\n|,/)
    .map((line) => line.trim())
    .filter(Boolean);
  const locality = [record.city, record.postalCode].filter(Boolean).join(' ');
  const lines = [record.name, ...addressLines, locality, record.phone, record.note ? `Not: ${record.note}` : '']
    .map((line) => normalizeSpaces(line).replace(/\n/g, ' '))
    .filter(Boolean);
  const text = lines.join('\n');
  return {
    id: `csv-${index + 1}`,
    index,
    origin: 'csv',
    raw: text,
    lines,
    text,
    sourceRecord: { ...record }
  };
}

export function addressToCsvRecord(address) {
  if (address.sourceRecord) {
    const { lineNumber, ...record } = address.sourceRecord;
    return record;
  }
  const fields = address.parts?.fields || {};
  const lines = address.lines || [];
  return {
    name: fields.name || lines[0] || '',
    address: fields.address || lines.slice(1).join('\n'),
    phone: fields.phone || '',
    postalCode: '',
    city: [fields.city, fields.district].filter(Boolean).join(' / '),
    note: ''
  };
}

function escapeCsvCell(value) {
  const text = String(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
}

export function serializeCsv(records) {
  const lines = [CSV_HEADERS.map(escapeCsvCell).join(CSV_DELIMITER)];
  records.forEach((record) => {
    lines.push([
      record.name,
      record.address,
      record.phone,
      record.postalCode,
      record.city,
      record.note
    ].map(escapeCsvCell).join(CSV_DELIMITER));
  });
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function makeTemplateRecords() {
  return Array.from({ length: 12 }, (_, index) => ({
    name: `Örnek Alıcı ${String(index + 1).padStart(2, '0')}`,
    address: `Deneme Mahallesi ${index + 10}. Sokak No:${index + 3} Daire:${index + 2}`,
    phone: `050000001${String(index + 10).slice(-2)}`,
    postalCode: `06${String(100 + index).slice(-3)}`,
    city: index % 2 ? 'İstanbul' : 'Ankara',
    note: index % 3 === 0 ? 'Sentetik test kaydı' : ''
  }));
}

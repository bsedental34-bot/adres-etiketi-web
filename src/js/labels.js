import { allCities, analyzeGeography } from './geo.js';
import { parseFields } from './parser.js';

export const LABEL_LAYOUT = Object.freeze({
  pageWidth: 210,
  pageHeight: 297,
  margin: 5,
  columns: 2,
  columnGap: 5,
  labelWidth: 97.5,
  printableBottomSafety: 1,
  fontFamily: 'Archivo Black',
  fontSizePt: 16,
  lineHeightPt: 22.5
});

export const DEFAULT_SENDER_NAME = 'GÜVEN DENTAL';
export const SENDER_LINE = 'GÖN: GÜVEN DENTAL';
export const RECIPIENT_PREFIX = 'ALICI: ';
export const TURKISH_PROVINCES = Object.freeze(allCities());

const ORGANIZATION_WORDS = new Set('dental ads adsm adsp klinik kliniği clinic hastane hospital medikal medical ltd limited şti sti ticaret tic firma eczane muayenehane poliklinik ortodonti implant diş'.split(' ').map((word) => loose(word)));

export function normalizeSpaces(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\u00a0]+/g, ' ')
    .replace(/ +/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

export function normalizeForMatch(text) {
  return normalizeSpaces(text).toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
}
function loose(text) {
  return normalizeForMatch(text)
    .replace(/[çğıöşüâîû]/g, (char) => ({ç:'c',ğ:'g',ı:'i',ö:'o',ş:'s',ü:'u',â:'a',î:'i',û:'u'}[char]))
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function words(text) { return loose(text).split(' ').filter(Boolean); }
function cleanLine(text) {
  return normalizeSpaces(text).replace(/^[\s,;|/]+|[\s,;|/]+$/g, '').trim();
}

export function uppercaseTr(text) {
  return String(text ?? '').toLocaleUpperCase('tr-TR');
}

export function fixAddressAbbreviations(text) {
  return String(text ?? '')
    .replace(/(\d)(mahalles[iıİI]|mahalle|mah|mh|soka[gğ][iıİI]|sokak|sok|sk|caddes[iıİI]|cadde|cad|bulvar[iıİI]|bulvar|blv)(?=\s|$|,|;|:|\.)/giu, '$1 $2')
    .replace(/\b(apt\.|apt|apartman\.|apartman|apartmanı\.|apartmanı)(?=no\s*:?\s*\d)/giu, '$1 ')
    .replace(/\b(mah|sok|cad|apt)\.\.+(?=\s|$|,|;|:)/giu, '$1.')
    .replace(/(^|[^\p{L}\p{N}])(?:mahalles[iıİI]|mahalle|mah|mh)\.?(?=\s|$|,|;|:)/giu, '$1MAH.')
    .replace(/(^|[^\p{L}\p{N}])(?:soka[gğ][iıİI]|sokak|sok|sk)\.?(?=\s|$|,|;|:)/giu, '$1SOK.')
    .replace(/(^|[^\p{L}\p{N}])(?:caddes[iıİI]|cadde|cad)\.?(?=\s|$|,|;|:)/giu, '$1CAD.')
    .replace(/(^|[^\p{L}\p{N}])(?:apartman[iıİI]|apartman|apt)\.?(?=\s|$|,|;|:)/giu, '$1APT.')
    .replace(/(?<![\p{L}\p{N}])no\s*:?\s*(\d+)(?![\p{L}\p{N}])/giu, 'NO:$1')
    .replace(/(?<![\p{L}\p{N}])kat\s*:?\s*(\d+)(?![\p{L}\p{N}])/giu, 'K:$1')
    .replace(/(?<![\p{L}\p{N}])k\s*:?\s*(\d+)(?![\p{L}\p{N}])/giu, 'K:$1')
    .replace(/(?<![\p{L}\p{N}])da[iıİI]re\s*:?\s*(\d+)(?![\p{L}\p{N}])/giu, 'D:$1')
    .replace(/(?<![\p{L}\p{N}])d\s*:?\s*(\d+)(?![\p{L}\p{N}])/giu, 'D:$1');
}

export function normalizeUppercaseText(text, options = {}) {
  const source = options.abbreviations === false ? String(text ?? '') : fixAddressAbbreviations(String(text ?? ''));
  const lines = source
    .split('\n')
    .map(cleanLine)
    .filter(Boolean);
  const joined = options.singleLine ? lines.join(' ') : lines.join('\n');
  const uppercased = uppercaseTr(joined);
  return (options.singleLine ? uppercased.replace(/\s+/g, ' ') : uppercased.replace(/[ \t]+/g, ' ')).trim();
}

function phoneDigits(value) {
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
function formatPhone(national) {
  if (national.length === 7) return `${national.slice(0,3)} ${national.slice(3,5)} ${national.slice(5)}`;
  return `0${national.slice(0,3)} ${national.slice(3,6)} ${national.slice(6,8)} ${national.slice(8)}`;
}
export function findPhones(text) {
  const source = String(text ?? '');
  const matches = [];
  const re = /(^|[^\p{L}\p{N}])((?:\+90|0090|90)?[\s().-]*0?[\s().-]*(?:[23458]\d{2}[\s().-]*\d{3}[\s().-]*\d{2}[\s().-]*\d{2}|444(?:[\s().-]*\d){4}))/gu;
  let match;
  while ((match = re.exec(source)) !== null) {
    const start = match.index + match[1].length;
    const value = match[2];
    const after = source[start + value.length];
    if (after && /\d/.test(after)) continue;
    const national = phoneDigits(value);
    if (national) matches.push({ start, end: start + value.length, national });
  }
  return matches;
}
export function isOrganizationLine(text) {
  const list = words(text);
  const value = loose(text);
  return list.some((word) => ORGANIZATION_WORDS.has(word)) || value.includes('dis hekimi') || value.includes('dis hekimligi') || value.includes('dental');
}

// Boş satır veya numaralı liste yoksa: ikinci telefondan sonra yeni kayıt başlar.
function splitInputBlocks(text) {
  const normalized = normalizeSpaces(text);
  if (!normalized) return [];
  if (/\n\s*\n/.test(normalized)) return normalized.split(/\n\s*\n+/).map((block) => block.trim()).filter(Boolean);
  const lines = normalized.split('\n');
  const blocks = [];
  let current = [];
  const close = () => {
    if (current.length) blocks.push(current.join('\n'));
    current = [];
  };
  const numbered = lines.some((line) => /^\s*\d{1,3}[.)]\s+/.test(line));
  lines.forEach((line) => {
    if (numbered) {
      if (/^\s*\d{1,3}[.)]\s+/.test(line)) close();
      current.push(line.replace(/^\s*(?:\d{1,3}[.)]|[-*•])\s+/, '').trim());
      return;
    }
    const withPhone = current.findIndex((item) => findPhones(item).length);
    if (withPhone >= 0 && !(isOrganizationLine(line) && withPhone === current.length - 1)) close();
    current.push(line);
  });
  close();
  return blocks.filter(Boolean);
}

function buildOutputLines(fields) {
  // Adres kısaltmaları ayrıştırıcıda alan bazında uygulanır; elle yazılmış kayıtlar normalizeRecord'da düzeltilir.
  const address = normalizeUppercaseText(fields.address, { singleLine: true, abbreviations: false });
  const clinic = normalizeUppercaseText(fields.clinic, { singleLine: true, abbreviations: false });
  return [
    ...(fields.recipient ? [`${RECIPIENT_PREFIX}${normalizeUppercaseText(fields.recipient, { singleLine: true, abbreviations: false })}`] : []),
    ...(address ? [address] : []),
    ...(fields.districtCity ? [normalizeUppercaseText(fields.districtCity, { singleLine: true, abbreviations: false })] : []),
    ...(fields.phone ? [fields.phone] : []),
    ...(clinic ? [clinic] : [])
  ];
}

export function parseAddressParts(block) {
  const normalized = normalizeSpaces(block);
  const empty = { recipient:'', address:'', district:'', city:'', districtCity:'', phone:'', clinic:'', uncertain:false, geoWarnings:[], lines:[] };
  if (!normalized) return empty;
  const parsed = parseFields(normalized, { findPhones, formatPhone });
  const upper = (value) => normalizeUppercaseText(value, { singleLine: true, abbreviations: false });
  const fields = {
    recipient: upper(parsed.recipient),
    address: upper(parsed.address),
    district: upper(parsed.district),
    city: upper(parsed.city),
    districtCity: upper(parsed.district && parsed.city ? `${parsed.district} / ${parsed.city}` : (parsed.city || parsed.district)),
    phone: parsed.phone,
    clinic: upper(parsed.clinic),
    uncertain: false,
    geoWarnings: parsed.warnings,
    lines: []
  };
  fields.uncertain = !fields.recipient || !fields.address || parsed.ambiguous || parsed.mismatch;
  fields.lines = buildOutputLines(fields);
  return fields;
}

export function autoFormatAddress(block, index = 0) {
  const raw = normalizeSpaces(block);
  const parts = parseAddressParts(raw);
  return { id: `draft-${index + 1}`, index, originalRaw: raw, ...parts, text: parts.lines.join('\n') };
}

export function parseRawAddresses(text) {
  return splitInputBlocks(text).map((block, index) => autoFormatAddress(block, index)).filter((address) => address.lines.length > 0);
}

function splitDistrictCity(value) {
  const pieces = cleanLine(value).split('/').map((piece) => cleanLine(piece)).filter(Boolean);
  let city = '';
  const districts = [];
  pieces.forEach((piece) => {
    const geo = analyzeGeography(piece);
    if (geo.city && !geo.district && !city) city = normalizeUppercaseText(geo.city, { singleLine: true, abbreviations: false });
    else if (!city && geo.city && geo.district && normalizeForMatch(piece) === normalizeForMatch(geo.city)) city = normalizeUppercaseText(geo.city, { singleLine: true, abbreviations: false });
    else districts.push(normalizeUppercaseText(piece, { singleLine: true, abbreviations: false }));
  });
  return { district: districts.join(' / '), city };
}

export function normalizeRecord(record, index = 0) {
  const districtCityInput = normalizeUppercaseText(record.districtCity || '', { singleLine: true, abbreviations: false });
  const split = splitDistrictCity(districtCityInput);
  const district = normalizeUppercaseText(record.district || split.district || '', { singleLine: true, abbreviations: false });
  const city = normalizeUppercaseText(record.city || split.city || '', { singleLine: true, abbreviations: false });
  const districtCity = district && city ? `${district} / ${city}` : (districtCityInput || city || district);
  const fields = {
    recipient: normalizeUppercaseText(record.recipient || '', { singleLine: true, abbreviations: false }),
    address: normalizeUppercaseText(record.address || '', { singleLine: true }),
    district,
    city,
    districtCity,
    phone: cleanLine(record.phone || ''),
    clinic: normalizeUppercaseText(record.clinic || '', { singleLine: true, abbreviations: false })
  };
  const lines = buildOutputLines(fields);
  return {
    ...record,
    ...fields,
    index,
    lines,
    text: lines.join('\n'),
    uncertain: Boolean(record.uncertain || !fields.recipient || !fields.address)
  };
}

export function toOutputUppercase(text) { return String(text ?? '').toLocaleUpperCase('tr-TR'); }
export function getOutputLines(address) { return [...(address?.lines || [])]; }
export function formatSenderLine() { return SENDER_LINE; }

export function getPrintableHeight() {
  return LABEL_LAYOUT.pageHeight - LABEL_LAYOUT.margin * 2 - LABEL_LAYOUT.printableBottomSafety;
}

export function createPagedRows(measuredLabels) {
  const printableHeight = getPrintableHeight();
  const pages = [];
  const allRows = [];
  for (let index = 0; index < measuredLabels.length; index += LABEL_LAYOUT.columns) {
    const cells = measuredLabels.slice(index, index + LABEL_LAYOUT.columns).map((item) => ({
      ...item,
      height: Math.max(1, Number(item.height) || 1)
    }));
    allRows.push({ cells, height: Math.max(...cells.map((cell) => cell.height)) });
  }

  let rows = [];
  let usedHeight = 0;
  const finishPage = () => {
    if (!rows.length) return;
    pages.push({ rows, height: usedHeight });
    rows = [];
    usedHeight = 0;
  };
  allRows.forEach((row) => {
    if (rows.length && usedHeight + row.height > printableHeight + 0.2) finishPage();
    rows.push(row);
    usedHeight += row.height;
  });
  finishPage();
  return pages;
}

export function wrapTextByWidth(text, widthOf, maxWidth) {
  const result = [];
  String(text ?? '').split('\n').forEach((sourceLine) => {
    const parts = sourceLine.split(/\s+/).filter(Boolean);
    if (!parts.length) {
      result.push('');
      return;
    }
    let current = '';
    parts.forEach((part) => {
      let word = part;
      while (widthOf(word) > maxWidth && word.length > 1) {
        let cut = word.length - 1;
        while (cut > 1 && widthOf(word.slice(0, cut)) > maxWidth) cut -= 1;
        const piece = word.slice(0, cut);
        if (current) {
          result.push(current);
          current = '';
        }
        result.push(piece);
        word = word.slice(cut);
      }
      const candidate = current ? `${current} ${word}` : word;
      if (!current || widthOf(candidate) <= maxWidth) current = candidate;
      else {
        result.push(current);
        current = word;
      }
    });
    if (current) result.push(current);
  });
  return result;
}

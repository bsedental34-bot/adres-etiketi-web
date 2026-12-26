export const LABEL_LAYOUT = {
  pageWidth: 210,
  pageHeight: 297,
  margin: 5,
  columns: 2,
  labelWidth: 100,
  padding: 5,
  minLabelHeight: 30,
  fontFamily: 'Arial Black',
  fontSizePt: 16
};

export const DEFAULT_SENDER_NAME = 'GÜVEN DENTAL';
export const SENDER_LINE = `GÖN: ${DEFAULT_SENDER_NAME}`;
export const FOOTER_LINE = 'P.Ö / Ü.A';

export const TURKISH_PROVINCES = Object.freeze([
  'Adana', 'Adıyaman', 'Afyonkarahisar', 'Ağrı', 'Amasya', 'Ankara', 'Antalya', 'Artvin', 'Aydın',
  'Balıkesir', 'Bilecik', 'Bingöl', 'Bitlis', 'Bolu', 'Burdur', 'Bursa', 'Çanakkale', 'Çankırı',
  'Çorum', 'Denizli', 'Diyarbakır', 'Edirne', 'Elazığ', 'Erzincan', 'Erzurum', 'Eskişehir', 'Gaziantep',
  'Giresun', 'Gümüşhane', 'Hakkari', 'Hatay', 'Isparta', 'Mersin', 'İstanbul', 'İzmir', 'Kars',
  'Kastamonu', 'Kayseri', 'Kırklareli', 'Kırşehir', 'Kocaeli', 'Konya', 'Kütahya', 'Malatya', 'Manisa',
  'Kahramanmaraş', 'Mardin', 'Muğla', 'Muş', 'Nevşehir', 'Niğde', 'Ordu', 'Rize', 'Sakarya', 'Samsun',
  'Siirt', 'Sinop', 'Sivas', 'Tekirdağ', 'Tokat', 'Trabzon', 'Tunceli', 'Şanlıurfa', 'Uşak', 'Van',
  'Yozgat', 'Zonguldak', 'Aksaray', 'Bayburt', 'Karaman', 'Kırıkkale', 'Batman', 'Şırnak', 'Bartın',
  'Ardahan', 'Iğdır', 'Yalova', 'Karabük', 'Kilis', 'Osmaniye', 'Düzce'
]);
const PROVINCE_CANONICAL = new Map(TURKISH_PROVINCES.map((province) => [normalizeLoose(province), province]));
const TURKISH_CITIES = new Set(PROVINCE_CANONICAL.keys());
const COMMON_DISTRICTS = new Set('merkez cankaya kecioren yenimahalle mamak etimesgut sincan altindag golbasi polatli kadikoy uskudar besiktas sisli beyoglu bakirkoy atasehir maltepe pendik kartal tuzla umraniye cekmekoy sancaktepe sultanbeyli kagithane eyupsultan eyyupsultan fatih zeytinburnu bayrampasa gaziosmanpasa esenler bagcilar bahcelievler gungoren avcilar beylikduzu esenyurt buyukcekmece kucukcekmece basaksehir arnavutkoy sariyer silivri catalca adalar sultangazi konak bornova buca karsiyaka cigli bayrakli alsancak cesme muratpasa kepez lara alanya manavgat nilufer osmangazi yildirim inegol selcuklu meram karatay seyhan yuregir cukurova'.split(' '));
const ADDRESS_TOKENS = new Set('adres mah mahalle mahallesi cad cadde caddesi sok sokak sokagi sk no numara kat daire dairesi blok apt apartman apartmani sitesi site bulvar bulvari bulv yol yolu mevki mevkii plaza bina kapi parsel kume ishan ishani han hani'.split(' '));
const ORGANIZATION_TOKENS = new Set('dental klinik klinigi clinic hastane hospital medikal medical ltd limited sti sirket as ticaret tic firma eczane muayenehane poliklinik ortodonti implant dr'.split(' '));
const NAME_STOP_TOKENS = new Set('adres aciklama bilinmeyen teslimat kargo not telefon telefonu tel gsm cep mobil ilce ilcesi il sehir posta pk'.split(' '));
const PHONE_PATTERN = /(?:\+90|0090|90)?[\s().-]*0?[\s().-]*[2345]\d{2}[\s().-]*\d{3}[\s().-]*\d{2}[\s().-]*\d{2}/g;

export function normalizeSpaces(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\u00a0]+/g, ' ')
    .replace(/ +/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

export function normalizeForMatch(text) {
  return normalizeSpaces(text)
    .toLocaleLowerCase('tr-TR')
    .replace(/[çğıöşü]/g, (char) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' }[char]))
    .replace(/\s+/g, ' ');
}

function normalizeLoose(text) {
  return normalizeForMatch(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looseTokens(text) {
  const loose = normalizeLoose(text);
  return loose ? loose.split(' ') : [];
}

function nationalPhoneDigits(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  let national = digits;
  if (national.startsWith('0090')) national = national.slice(4);
  else if (national.startsWith('90') && national.length >= 12) national = national.slice(2);
  else if (national.startsWith('0')) national = national.slice(1);
  return /^[2345]\d{9}$/.test(national) ? national : '';
}

function formatPhoneNumber(national) {
  return `0${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6, 8)} ${national.slice(8)}`;
}

export function findPhoneMatches(text) {
  const source = String(text ?? '');
  const matches = [];
  PHONE_PATTERN.lastIndex = 0;
  let match;
  while ((match = PHONE_PATTERN.exec(source)) !== null) {
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;
    const before = source[start - 1];
    const after = source[end];
    if ((before && /\d/.test(before)) || (after && /\d/.test(after))) continue;
    const national = nationalPhoneDigits(raw);
    if (!national) continue;
    matches.push({ text: raw.trim(), start, end, national });
  }
  PHONE_PATTERN.lastIndex = 0;
  return matches;
}

function extractPhoneParts(text) {
  const matches = findPhoneMatches(text);
  if (!matches.length) return null;

  const remainderParts = [];
  let cursor = 0;
  matches.forEach((match) => {
    remainderParts.push(text.slice(cursor, match.start));
    cursor = match.end;
  });
  remainderParts.push(text.slice(cursor));

  const cleanedRemainder = normalizeSpaces(remainderParts.join(' '))
    .replace(/(^|[\s(),;/+.-])(?:cep\s*telefonu|telefon\s*numaras[ıi]|telefonu|telefon|tel|gsm|cep|mobil|numaras[ıi])\s*[:.\-]*/giu, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/^[\s(),;/+.:-]+|[\s(),;/+.:-]+$/g, '')
    .trim();
  const meaningful = cleanedRemainder.replace(/[\s.,;:()/+\-]/g, '');

  const phoneText = matches
    .map((match) => formatPhoneNumber(match.national))
    .filter(Boolean)
    .join(' / ');

  if (!meaningful) {
    return { rest: '', phoneText: phoneText || normalizeSpaces(text).replace(/\n/g, ' ') };
  }

  return { rest: cleanedRemainder, phoneText };
}

function hasExplicitAddressSignal(text) {
  const loose = normalizeLoose(text);
  const tokens = looseTokens(text);
  return tokens.some((token) => ADDRESS_TOKENS.has(token))
    || loose.includes('is merkezi')
    || loose.includes('kume evleri')
    || loose.includes('kume evler');
}

function isOrganizationLine(text) {
  const loose = normalizeLoose(text);
  const tokens = looseTokens(text);
  return tokens.some((token) => ORGANIZATION_TOKENS.has(token))
    || loose.includes('dis hekimi')
    || loose.includes('dis hekimligi');
}

function cleanDisplayPiece(text) {
  return normalizeSpaces(text)
    .replace(/^[\s.,;:()/+\-]+|[\s.,;:()/+\-]+$/g, '')
    .trim();
}

function stripLocationLabels(text) {
  const labels = new Set(['il', 'ilce', 'ilcesi', 'sehir']);
  return significantOriginalWords(text)
    .filter((word) => !labels.has(normalizeLoose(word)))
    .map((word) => cleanDisplayPiece(word))
    .filter(Boolean)
    .join(' ');
}

function analyzeLocationText(text) {
  const source = cleanDisplayPiece(text).replace(/\n/g, ' ');
  const loose = normalizeLoose(source);
  if (!loose) return null;

  const locationLabels = new Set(['il', 'ilce', 'ilcesi', 'sehir']);
  const exactProvince = PROVINCE_CANONICAL.get(loose);
  if (exactProvince) return { city: exactProvince, district: '', raw: source };
  if (COMMON_DISTRICTS.has(loose)) return { city: '', district: source, raw: source };

  const segments = source.split(/[,/|]/).map((segment) => cleanDisplayPiece(segment)).filter(Boolean);
  let city = '';
  const districtParts = [];
  segments.forEach((segment) => {
    const segmentLoose = normalizeLoose(segment);
    const province = PROVINCE_CANONICAL.get(segmentLoose);
    if (province) {
      city = city || province;
    } else if (segmentLoose && !locationLabels.has(segmentLoose)) {
      const districtText = stripLocationLabels(segment);
      if (districtText) districtParts.push(districtText);
    }
  });
  if (city) {
    return { city, district: dedupeLines(districtParts).join(' / '), raw: source };
  }

  const words = significantOriginalWords(source)
    .map((word) => ({ original: cleanDisplayPiece(word), loose: normalizeLoose(word) }))
    .filter((word) => word.original && word.loose);
  const cityIndex = words.findIndex((word) => PROVINCE_CANONICAL.has(word.loose));
  if (cityIndex >= 0) {
    const districtWords = words
      .filter((word, index) => index !== cityIndex && !locationLabels.has(word.loose) && !/^\d+$/.test(word.loose))
      .map((word) => word.original);
    return {
      city: PROVINCE_CANONICAL.get(words[cityIndex].loose),
      district: dedupeLines(districtWords).join(' '),
      raw: source
    };
  }

  if (words.some((word) => word.loose === 'ilce' || word.loose === 'ilcesi')) {
    const districtWords = words
      .filter((word) => !locationLabels.has(word.loose) && !/^\d+$/.test(word.loose))
      .map((word) => word.original);
    if (districtWords.length) return { city: '', district: dedupeLines(districtWords).join(' '), raw: source };
  }

  return null;
}

function isLocationLine(text) {
  return Boolean(analyzeLocationText(text));
}

function looksLikeDistrictText(text) {
  const loose = normalizeLoose(text);
  const tokens = looseTokens(text);
  return Boolean(loose)
    && tokens.length <= 3
    && !/\d/.test(text)
    && !hasExplicitAddressSignal(text)
    && !isOrganizationLine(text)
    && !PROVINCE_CANONICAL.has(loose);
}

function significantOriginalWords(original) {
  return String(original ?? '')
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ''))
    .filter(Boolean);
}

function wordCaseScore(word) {
  const letters = word.replace(/[^\p{L}]/gu, '');
  if (!letters) return 0;
  const upper = letters.toLocaleUpperCase('tr-TR');
  const lower = letters.toLocaleLowerCase('tr-TR');
  if (letters === upper) return 2;
  const first = letters.charAt(0);
  const rest = letters.slice(1);
  if (first === first.toLocaleUpperCase('tr-TR') && rest === rest.toLocaleLowerCase('tr-TR')) return 2;
  if (letters === lower) return 1;
  return 0;
}

function getNameScore(text, original) {
  const loose = normalizeLoose(text);
  if (!loose) return 0;
  const tokens = looseTokens(text);
  while (tokens.length && /^\d{1,3}$/.test(tokens[tokens.length - 1])) tokens.pop();
  if (tokens.length < 2 || tokens.length > 5) return 0;
  if (tokens.some((token) => NAME_STOP_TOKENS.has(token) || ADDRESS_TOKENS.has(token) || TURKISH_CITIES.has(token) || COMMON_DISTRICTS.has(token))) return 0;
  if (!tokens.every((token) => /\p{L}/u.test(token))) return 0;

  if (['ad', 'adsoyad', 'isim', 'alici'].includes(tokens[0])) return 90;

  const originalWords = significantOriginalWords(original).filter((word) => /\p{L}/u.test(word));
  const scores = originalWords.map(wordCaseScore);
  if (!scores.length) return 0;
  if (scores.every((score) => score === 2)) return 80;
  if (scores.every((score) => score >= 1)) return 45;
  return 35;
}

function dedupeLines(lines) {
  const seen = new Set();
  return lines.filter((line) => {
    const key = normalizeForMatch(line);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function arrangeAddressParts(entries) {
  const expanded = [];
  entries.forEach((entry) => {
    const split = extractPhoneParts(entry.text);
    if (!split) {
      expanded.push(entry);
      return;
    }
    if (split.rest) expanded.push({ ...entry, text: split.rest });
    if (split.phoneText) expanded.push({ ...entry, text: split.phoneText, forceType: 'phone' });
  });

  const recipientEntries = [];
  const addressEntries = [];
  const locationEntries = [];
  const possibleDistrictEntries = [];
  const phoneEntries = [];

  expanded.forEach((entry) => {
    const text = normalizeSpaces(entry.text).replace(/\n/g, ' ');
    if (!text) return;

    if (entry.forceType === 'phone' || findPhoneMatches(text).length) {
      phoneEntries.push({ text });
      return;
    }

    const organization = isOrganizationLine(text);
    const location = analyzeLocationText(text);
    if (organization) {
      recipientEntries.push({ text, organization: true });
    } else if (hasExplicitAddressSignal(text)) {
      addressEntries.push({ text });
    } else if (location) {
      locationEntries.push({ text, location });
    } else if (getNameScore(text, entry.original) >= 35) {
      recipientEntries.push({ text, organization: false });
    } else if (looksLikeDistrictText(text)) {
      possibleDistrictEntries.push({ text });
    } else {
      addressEntries.push({ text });
    }
  });

  let city = '';
  let district = '';
  const unparsedLocations = [];
  locationEntries.forEach((entry) => {
    if (!entry.location) {
      unparsedLocations.push(entry.text);
      return;
    }
    if (entry.location.city && !city) city = entry.location.city;
    if (entry.location.district && !district) district = entry.location.district;
    if (!entry.location.city && !entry.location.district) unparsedLocations.push(entry.text);
  });

  const remainingPossibleDistricts = [];
  possibleDistrictEntries.forEach((entry) => {
    if (city && !district) district = entry.text;
    else remainingPossibleDistricts.push(entry.text);
  });
  remainingPossibleDistricts.forEach((entry) => addressEntries.push(entry));

  if (city && !district) {
    const districtIndex = addressEntries.findIndex((entry) => looksLikeDistrictText(entry.text));
    if (districtIndex >= 0) {
      district = addressEntries[districtIndex].text;
      addressEntries.splice(districtIndex, 1);
    }
  }

  const localityParts = [];
  if (city) localityParts.push(city);
  if (district) localityParts.push(district);
  const cityLines = localityParts.length
    ? [localityParts.join(' / ')]
    : dedupeLines(unparsedLocations);

  const personLines = recipientEntries.filter((entry) => !entry.organization).map((entry) => entry.text);
  const organizationLines = recipientEntries.filter((entry) => entry.organization).map((entry) => entry.text);
  const phoneValues = dedupeLines(phoneEntries.map((entry) => entry.text).flatMap((line) => line.split(/\s+\/\s+/)));
  const recipientLines = dedupeLines([...personLines, ...organizationLines]);
  const addressLines = dedupeLines(addressEntries.map((entry) => entry.text));

  return {
    recipient: recipientLines,
    address: addressLines,
    city: cityLines,
    phone: phoneValues.length ? [phoneValues.join(' / ')] : [],
    fields: {
      name: recipientLines.join('\n'),
      address: addressLines.join('\n'),
      city,
      district,
      phone: phoneValues.join(' / ')
    }
  };
}

export function formatSenderLine() {
  return SENDER_LINE;
}

export function formatShipmentLine(options = {}) {
  const parts = [];
  const note = normalizeSpaces(options.cargoNote || '').replace(/\n/g, ' ');
  const desi = normalizeSpaces(options.desi || '').replace(/\n/g, ' ');
  if (note) parts.push(`Not: ${note}`);
  if (desi) parts.push(`Desi: ${desi}`);
  return parts.join(' · ');
}

function stripListMarker(line) {
  return line.replace(/^\s*(?:\d{1,3}[.)]|[-*•])\s+/, '').trim();
}

function startsNewNumberedItem(line) {
  return /^\s*\d{1,3}[.)]\s+/.test(line);
}

function splitInputBlocks(text) {
  const normalized = normalizeSpaces(text);
  if (!normalized) return [];

  if (/\n\s*\n/.test(normalized)) {
    return normalized.split(/\n\s*\n+/).map((block) => block.trim()).filter(Boolean);
  }

  const lines = normalized.split('\n').map((line) => line.trim()).filter(Boolean);
  const numberedCount = lines.filter(startsNewNumberedItem).length;
  if (numberedCount > 0) {
    const blocks = [];
    let current = [];
    lines.forEach((line) => {
      if (startsNewNumberedItem(line) && current.length) {
        blocks.push(current.join('\n'));
        current = [];
      }
      current.push(stripListMarker(line));
    });
    if (current.length) blocks.push(current.join('\n'));
    return blocks.filter(Boolean);
  }

  if (lines.length === 1 && lines[0].includes(';')) {
    return lines[0].split(/\s*;\s*/).map((block) => block.trim()).filter(Boolean);
  }

  const blocks = [];
  let current = [];
  const closeCurrent = () => {
    if (current.length) blocks.push(current.join('\n'));
    current = [];
  };
  lines.forEach((line) => {
    const phoneParts = extractPhoneParts(line);
    const hasPhone = Boolean(phoneParts);
    const purePhoneLine = Boolean(phoneParts && !phoneParts.rest);
    if (hasPhone && current.some((currentLine) => {
      const currentPhone = extractPhoneParts(currentLine);
      return currentPhone && !currentPhone.rest;
    })) {
      closeCurrent();
    }
    const startsWithLeadingPhone = purePhoneLine && current.length === 0;
    current.push(line);
    if (hasPhone && !startsWithLeadingPhone) closeCurrent();
  });
  closeCurrent();
  return blocks.filter(Boolean);
}

function formatSegment(segment) {
  const formatted = segment
    .replace(/\s+/g, ' ')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+([,.])/g, '$1')
    .replace(/,\s*/g, ', ')
    .replace(/^[\s,;|]+|[\s,;|]+$/g, '')
    .trim();
  if (!formatted) return '';
  return formatted.charAt(0).toLocaleUpperCase('tr-TR') + formatted.slice(1);
}

function isCompactDistrictCityPair(left, right) {
  const leftLoose = normalizeLoose(left);
  const rightLoose = normalizeLoose(right);
  if (!leftLoose || !rightLoose || !TURKISH_CITIES.has(rightLoose)) return false;
  return COMMON_DISTRICTS.has(leftLoose);
}

function canonicalDelimiter(delimiter) {
  if (delimiter.includes('/')) return '/';
  if (delimiter.includes(';')) return ';';
  if (delimiter.includes('|')) return '|';
  if (delimiter.includes(',')) return ',';
  return '';
}

function splitAddressSegments(line, includeCommas = true) {
  const delimiterPattern = includeCommas
    ? /(\s*;\s*|\s*\|\s*|\s*\/\s*|,)/g
    : /(\s*;\s*|\s*\|\s*|\s*\/\s*)/g;
  const parts = [];
  let lastIndex = 0;
  let match;

  while ((match = delimiterPattern.exec(line)) !== null) {
    parts.push({ text: line.slice(lastIndex, match.index), delimiter: canonicalDelimiter(match[0]) });
    lastIndex = match.index + match[0].length;
  }
  parts.push({ text: line.slice(lastIndex), delimiter: '' });

  const segments = [];
  let delimiterBefore = '';
  for (let index = 0; index < parts.length; index += 1) {
    let text = parts[index].text.trim();
    const currentDelimiterBefore = delimiterBefore;
    while (
      parts[index].delimiter === '/'
      && index + 1 < parts.length
      && isCompactDistrictCityPair(text, parts[index + 1].text.trim())
    ) {
      index += 1;
      text = `${text}/${parts[index].text.trim()}`;
    }
    if (text) segments.push({ text, delimiterBefore: currentDelimiterBefore });
    delimiterBefore = parts[index].delimiter;
  }
  return segments;
}

export function parseAddressParts(block) {
  const normalized = normalizeSpaces(block);
  const empty = { recipient: [], address: [], city: [], phone: [], fields: { name: '', address: '', city: '', district: '', phone: '' } };
  if (!normalized) return empty;

  const inputLines = normalized.split('\n').map((line) => line.trim()).filter(Boolean);
  const entries = [];
  const splitCommas = inputLines.length === 1;

  inputLines.forEach((line) => {
    splitAddressSegments(line, splitCommas).forEach((part) => {
      const formatted = formatSegment(part.text);
      if (formatted) {
        entries.push({
          text: formatted,
          original: part.text,
          delimiterBefore: part.delimiterBefore
        });
      }
    });
  });

  return arrangeAddressParts(entries);
}

export function autoFormatAddress(block) {
  const normalized = normalizeSpaces(block);
  try {
    const parts = parseAddressParts(normalized);
    const arrangedLines = [
      ...parts.recipient,
      ...parts.address,
      ...parts.city,
      ...parts.phone
    ];
    return {
      raw: normalized,
      lines: arrangedLines,
      text: arrangedLines.join('\n'),
      parts
    };
  } catch {
    return {
      raw: normalized,
      lines: normalized ? [normalized] : [],
      text: normalized,
      parts: { recipient: [], address: normalized ? [normalized] : [], city: [], phone: [], fields: { name: '', address: normalized, city: '', district: '', phone: '' } }
    };
  }
}

export function parseRawAddresses(text) {
  return splitInputBlocks(text).map((block, index) => ({
    id: `manual-${index + 1}`,
    index,
    origin: 'manual',
    ...autoFormatAddress(block)
  })).filter((address) => address.lines.length > 0);
}

export function clampOffset(value) {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(3, Math.max(-3, parsed));
}

export function getPrintableHeight(options = {}) {
  return Math.max(40, LABEL_LAYOUT.pageHeight - LABEL_LAYOUT.margin * 2 - Math.abs(clampOffset(options.offsetY)));
}

export function estimateLabelHeight(address, options = {}) {
  const fontMm = (LABEL_LAYOUT.fontSizePt / 72) * 25.4;
  const lineHeight = fontMm * 1.12;
  const smallLineHeight = fontMm * 0.72;
  const wrappedCount = (address.lines || []).flatMap((line) => wrapLineByCharacters(line, options.maxCharacters ?? 29)).length;
  const detailLines = String(options.senderDetail || '').trim() ? 1 : 0;
  const shipmentLines = formatShipmentLine(options) ? 1 : 0;
  const height = LABEL_LAYOUT.padding * 2
    + lineHeight * (1 + wrappedCount + 1)
    + smallLineHeight * (detailLines + shipmentLines)
    + 2;
  return Math.max(LABEL_LAYOUT.minLabelHeight, height);
}

export function createDynamicPrintPages(measuredLabels, options = {}) {
  const printableHeight = getPrintableHeight(options);
  const rows = [];
  for (let index = 0; index < measuredLabels.length; index += LABEL_LAYOUT.columns) {
    const cells = measuredLabels.slice(index, index + LABEL_LAYOUT.columns).map((item) => ({
      ...item,
      height: Math.min(printableHeight, Math.max(LABEL_LAYOUT.minLabelHeight, Number(item.height) || LABEL_LAYOUT.minLabelHeight))
    }));
    rows.push({
      cells,
      height: Math.max(...cells.map((cell) => cell.height))
    });
  }

  const pages = [];
  let currentRows = [];
  let usedHeight = 0;
  rows.forEach((row) => {
    if (currentRows.length && usedHeight + row.height > printableHeight + 0.2) {
      pages.push({ rows: currentRows, height: usedHeight });
      currentRows = [];
      usedHeight = 0;
    }
    currentRows.push(row);
    usedHeight += row.height;
  });
  if (currentRows.length) pages.push({ rows: currentRows, height: usedHeight });
  return pages;
}

export function wrapLineByCharacters(line, maxCharacters) {
  const words = String(line).split(/\s+/).filter(Boolean);
  const result = [];
  let current = '';
  words.forEach((word) => {
    while (word.length > maxCharacters) {
      if (current) {
        result.push(current);
        current = '';
      }
      result.push(word.slice(0, maxCharacters));
      word = word.slice(maxCharacters);
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharacters) {
      current = candidate;
    } else {
      if (current) result.push(current);
      current = word;
    }
  });
  if (current) result.push(current);
  return result.length ? result : [''];
}

export function fitAddressLines(lines, options = {}) {
  const maxCharacters = options.maxCharacters ?? 29;
  const maxLines = options.maxLines ?? 30;
  const wrapped = lines.flatMap((line) => wrapLineByCharacters(line, maxCharacters));
  if (wrapped.length <= maxLines) {
    return { lines: wrapped, truncated: false, omittedCharacters: 0 };
  }
  const visible = wrapped.slice(0, maxLines);
  const omitted = wrapped.slice(maxLines);
  const omittedCharacters = omitted.join(' ').length;
  let last = visible[visible.length - 1] || '';
  while ((last.length + 1) > maxCharacters && last.length > 0) last = last.slice(0, -1);
  visible[visible.length - 1] = `${last}…`;
  return { lines: visible, truncated: true, omittedCharacters };
}

export function makeSampleAddresses(count) {
  return Array.from({ length: count }, (_, index) => autoFormatAddress(
    `Örnek Alıcı ${index + 1}, Deneme Mahallesi ${index + 10}. Sokak No ${index + 3} Daire ${index + 2}, Merkez, Ankara`
  )).map((address, index) => ({ ...address, id: `ornek-${index + 1}`, index, origin: 'sample' }));
}

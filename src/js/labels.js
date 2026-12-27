export const LABEL_LAYOUT = Object.freeze({
  pageWidth: 210,
  pageHeight: 297,
  margin: 5,
  columns: 2,
  columnGap: 5,
  labelWidth: 97.5,
  printableBottomSafety: 1,
  fontFamily: 'Arial Black',
  fontSizePt: 16,
  lineHeightPt: 17.92
});

export const DEFAULT_SENDER_NAME = 'GÜVEN DENTAL';
export const SENDER_LINE = 'GÖN: GÜVEN DENTAL';
export const RECIPIENT_PREFIX = 'ALICI: ';

export const TURKISH_PROVINCES = Object.freeze([
  'Adana','Adıyaman','Afyonkarahisar','Ağrı','Amasya','Ankara','Antalya','Artvin','Aydın','Balıkesir','Bilecik','Bingöl','Bitlis','Bolu','Burdur','Bursa','Çanakkale','Çankırı','Çorum','Denizli','Diyarbakır','Edirne','Elazığ','Erzincan','Erzurum','Eskişehir','Gaziantep','Giresun','Gümüşhane','Hakkari','Hatay','Isparta','Mersin','İstanbul','İzmir','Kars','Kastamonu','Kayseri','Kırklareli','Kırşehir','Kocaeli','Konya','Kütahya','Malatya','Manisa','Kahramanmaraş','Mardin','Muğla','Muş','Nevşehir','Niğde','Ordu','Rize','Sakarya','Samsun','Siirt','Sinop','Sivas','Tekirdağ','Tokat','Trabzon','Tunceli','Şanlıurfa','Uşak','Van','Yozgat','Zonguldak','Aksaray','Bayburt','Karaman','Kırıkkale','Batman','Şırnak','Bartın','Ardahan','Iğdır','Yalova','Karabük','Kilis','Osmaniye','Düzce'
]);
const PROVINCE_BY_LOOSE = new Map(TURKISH_PROVINCES.map((province) => [loose(province), province]));
const ADDRESS_WORDS = new Set('mah mah. mahalle mahallesi cad cad. cadde caddesi sok sok. sokak sokağı sk sk. no numara kat daire d blok apt apt. apartman apartmanı sitesi site bulvar bulvarı bulv yol yolu mevki mevkii plaza bina kapı parsel küme işhanı işhanı han hanı'.split(' '));
const ORGANIZATION_WORDS = new Set('dental klinik kliniği clinic hastane hospital medikal medical ltd limited şti sti ticaret tic firma eczane muayenehane poliklinik ortodonti implant'.split(' '));
const NAME_STOP_WORDS = new Set(['adres','telefon','telefonu','tel','gsm','cep','mobil','il','ilçe','ilcesi','şehir','sehir','posta','pk']);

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
  return normalizeSpaces(text).replace(/^[\s,;|]+|[\s,;|]+$/g, '').trim();
}

export function uppercaseTr(text) {
  return String(text ?? '').toLocaleUpperCase('tr-TR');
}

export function fixAddressAbbreviations(text) {
  return String(text ?? '')
    .replace(/\b(mah|sok|cad|apt)\.\.+(?=\s|$|,|;|:)/giu, '$1.')
    .replace(/\b(mah|sok|cad|apt)\.?(?=\s|$|,|;|:)/giu, '$1.');
}

export function normalizeUppercaseText(text, options = {}) {
  const lines = fixAddressAbbreviations(String(text ?? ''))
    .split('\n')
    .map(cleanLine)
    .filter(Boolean);
  const joined = options.singleLine ? lines.join(' ') : lines.join('\n');
  return uppercaseTr(joined).trim();
}

function phoneDigits(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  let national = digits;
  if (national.startsWith('0090')) national = national.slice(4);
  else if (national.startsWith('90') && national.length >= 12) national = national.slice(2);
  else if (national.startsWith('0')) national = national.slice(1);
  return /^[2345]\d{9}$/.test(national) ? national : '';
}
function formatPhone(national) {
  return `0${national.slice(0,3)} ${national.slice(3,6)} ${national.slice(6,8)} ${national.slice(8)}`;
}
export function findPhones(text) {
  const source = String(text ?? '');
  const matches = [];
  const re = /(?:\+90|0090|90)?[\s().-]*0?[\s().-]*[2345]\d{2}[\s().-]*\d{3}[\s().-]*\d{2}[\s().-]*\d{2}/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    const before = source[match.index - 1];
    const after = source[match.index + match[0].length];
    if ((before && /\d/.test(before)) || (after && /\d/.test(after))) continue;
    const national = phoneDigits(match[0]);
    if (national) matches.push({ start: match.index, end: match.index + match[0].length, national });
  }
  return matches;
}
function splitPhone(text) {
  const matches = findPhones(text);
  if (!matches.length) return { rest: cleanLine(text), phones: [] };
  const parts = [];
  let cursor = 0;
  matches.forEach((match) => {
    parts.push(text.slice(cursor, match.start));
    cursor = match.end;
  });
  parts.push(text.slice(cursor));
  const rest = cleanLine(parts.join(' ')
    .replace(/(^|[\s(),;/+.-])(?:cep\s*telefonu|telefon\s*numarası|telefon\s*numarasi|telefonu|telefon|tel|gsm|cep|mobil)\s*[:.\-]*/giu, '$1'));
  return { rest, phones: [...new Set(matches.map((match) => formatPhone(match.national)))] };
}
function hasPhone(text) { return findPhones(text).length > 0; }

function hasAddressSignal(text) {
  const list = words(text);
  return list.some((word) => ADDRESS_WORDS.has(word)) || /\bno\s*:?\s*\d+/iu.test(text) || loose(text).includes('is merkezi');
}
export function isOrganizationLine(text) {
  const list = words(text);
  const value = loose(text);
  return list.some((word) => ORGANIZATION_WORDS.has(word)) || value.includes('dis hekimi') || value.includes('dis hekimligi') || value.includes('dental');
}
function locationInfo(text) {
  const source = cleanLine(text);
  const compact = loose(source);
  if (!compact) return null;
  if (PROVINCE_BY_LOOSE.has(compact)) return { city: PROVINCE_BY_LOOSE.get(compact), district: '' };

  const pieces = source.split(/[,/|]/).map(cleanLine).filter(Boolean);
  let city = '';
  const districts = [];
  pieces.forEach((piece) => {
    const key = loose(piece);
    if (PROVINCE_BY_LOOSE.has(key)) city ||= PROVINCE_BY_LOOSE.get(key);
    else if (!['il','ilce','ilcesi','sehir'].includes(key)) {
      const cleaned = piece.replace(/\b(ilçe|ilcesi|il|şehir|sehir)\b/giu, ' ').replace(/\s+/g,' ').trim();
      if (cleaned) districts.push(cleaned);
    }
  });
  if (city || pieces.length > 1) return { city, district: [...new Set(districts)].join(' / ') };

  const tokens = source.split(/\s+/).map((token) => ({ raw: token.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu,''), key: loose(token) })).filter((token) => token.raw && token.key);
  const cityIndex = tokens.findIndex((token) => PROVINCE_BY_LOOSE.has(token.key));
  if (cityIndex >= 0) {
    const district = tokens.filter((token, index) => index !== cityIndex && !['il','ilce','ilcesi','sehir'].includes(token.key) && !/^\d+$/.test(token.key)).map((token) => token.raw).join(' ');
    return { city: PROVINCE_BY_LOOSE.get(tokens[cityIndex].key), district };
  }
  return null;
}
function isLocation(text) { return Boolean(locationInfo(text)); }
function looksLikePerson(text) {
  const list = words(text).filter((word) => !NAME_STOP_WORDS.has(word));
  if (list.length < 2 || list.length > 5) return false;
  if (!list.every((word) => /^[a-z]+$/.test(word))) return false;
  return !hasAddressSignal(text) && !isOrganizationLine(text) && !isLocation(text);
}
function strongType(text) {
  if (hasPhone(text)) return 'phone';
  if (isOrganizationLine(text)) return 'clinic';
  if (isLocation(text)) return 'location';
  if (hasAddressSignal(text)) return 'address';
  if (looksLikePerson(text)) return 'recipient';
  return 'unknown';
}

function splitInputBlocks(text) {
  const normalized = normalizeSpaces(text);
  if (!normalized) return [];
  if (/\n\s*\n/.test(normalized)) return normalized.split(/\n\s*\n+/).map((block) => block.trim()).filter(Boolean);
  const lines = normalized.split('\n').map((line) => line.trim()).filter(Boolean);
  if (lines.length <= 1) return lines;

  const numbered = lines.filter((line) => /^\s*\d{1,3}[.)]\s+/.test(line)).length;
  if (numbered > 0) {
    const blocks = [];
    let current = [];
    lines.forEach((line) => {
      if (/^\s*\d{1,3}[.)]\s+/.test(line) && current.length) {
        blocks.push(current.join('\n'));
        current = [];
      }
      current.push(line.replace(/^\s*(?:\d{1,3}[.)]|[-*•])\s+/, '').trim());
    });
    if (current.length) blocks.push(current.join('\n'));
    return blocks.filter(Boolean);
  }

  const blocks = [];
  let current = [];
  const close = () => {
    if (current.length) blocks.push(current.join('\n'));
    current = [];
  };
  lines.forEach((line) => {
    if (!current.length) {
      current.push(line);
      return;
    }
    const phoneIndex = current.findIndex(hasPhone);
    if (phoneIndex >= 0) {
      const beforePhone = current.slice(0, phoneIndex).join(' ');
      const afterPhone = current.slice(phoneIndex + 1);
      const type = strongType(line);
      const clinicContinuation = type === 'clinic' && afterPhone.length === 0;
      const currentLooksComplete = hasAddressSignal(beforePhone) || isLocation(beforePhone) || looksLikePerson(beforePhone);
      if (!clinicContinuation && currentLooksComplete) close();
      else if (afterPhone.length && type !== 'clinic') close();
    }
    current.push(line);
  });
  close();
  return blocks.filter(Boolean);
}

function splitLineSegments(line, singleLineInput) {
  const clean = cleanLine(line);
  if (!clean) return [];
  const hardParts = clean.split(/\s*[;|]\s*/).map(cleanLine).filter(Boolean);
  const output = [];
  hardParts.forEach((part) => {
    if (!singleLineInput || !part.includes(',')) {
      output.push(part);
      return;
    }
    const commaParts = part.split(/\s*,\s*/).map(cleanLine).filter(Boolean);
    const strongTypes = new Set(commaParts.map(strongType).filter((type) => type !== 'unknown'));
    if (strongTypes.size >= 2) output.push(...commaParts);
    else output.push(part);
  });
  return output;
}

function orderedUnique(values) {
  const seen = new Set();
  return values.filter((value) => {
    const key = normalizeForMatch(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function appendMultiline(target, value) {
  cleanLine(value).split('\n').map(cleanLine).filter(Boolean).forEach((line) => target.push(line));
}

function buildOutputLines(fields) {
  return [
    ...(fields.recipient ? [`${RECIPIENT_PREFIX}${normalizeUppercaseText(fields.recipient, { singleLine: true })}`] : []),
    ...normalizeUppercaseText(fields.address).split('\n').filter(Boolean),
    ...(fields.districtCity ? [normalizeUppercaseText(fields.districtCity, { singleLine: true })] : []),
    ...(fields.phone ? [fields.phone] : []),
    ...normalizeUppercaseText(fields.clinic).split('\n').filter(Boolean)
  ];
}

export function parseAddressParts(block) {
  const normalized = normalizeSpaces(block);
  const empty = { recipient:'', address:'', district:'', city:'', districtCity:'', phone:'', clinic:'', uncertain:false, lines:[] };
  if (!normalized) return empty;
  const inputLines = normalized.split('\n').map((line) => line.trim()).filter(Boolean);
  const segments = inputLines.flatMap((line) => splitLineSegments(fixAddressAbbreviations(line), inputLines.length === 1));
  const recipient = [];
  const address = [];
  const clinic = [];
  const phones = [];
  const locations = [];
  const unknown = [];

  segments.forEach((originalSegment) => {
    let segment = cleanLine(originalSegment);
    if (!segment) return;
    const phoneSplit = splitPhone(segment);
    phones.push(...phoneSplit.phones);
    segment = cleanLine(phoneSplit.rest);
    if (!segment) return;

    const location = locationInfo(segment);
    if (isOrganizationLine(segment)) appendMultiline(clinic, segment);
    else if (location) locations.push(location);
    else if (hasAddressSignal(segment)) appendMultiline(address, segment);
    else if (looksLikePerson(segment) && !recipient.length) appendMultiline(recipient, segment);
    else unknown.push(segment);
  });

  unknown.forEach((segment) => {
    if (!recipient.length && looksLikePerson(segment)) appendMultiline(recipient, segment);
    else appendMultiline(address, segment);
  });

  let city = '';
  let district = '';
  locations.forEach((location) => {
    if (location.city && !city) city = location.city;
    if (location.district && !district) district = location.district;
  });
  const districtCity = district && city ? `${district} / ${city}` : (city || district);

  const fields = {
    recipient: normalizeUppercaseText(orderedUnique(recipient).join(' '), { singleLine: true }),
    address: normalizeUppercaseText(orderedUnique(address).join('\n')),
    district: normalizeUppercaseText(district, { singleLine: true }),
    city: normalizeUppercaseText(city, { singleLine: true }),
    districtCity: normalizeUppercaseText(districtCity, { singleLine: true }),
    phone: orderedUnique(phones).join(' / '),
    clinic: normalizeUppercaseText(orderedUnique(clinic).join('\n')),
    uncertain: false,
    lines: []
  };
  fields.uncertain = !fields.recipient || !fields.address;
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
    const province = PROVINCE_BY_LOOSE.get(loose(piece));
    if (province && !city) city = normalizeUppercaseText(province, { singleLine: true });
    else districts.push(normalizeUppercaseText(piece, { singleLine: true }));
  });
  return { district: districts.join(' / '), city };
}

export function normalizeRecord(record, index = 0) {
  const districtCityInput = normalizeUppercaseText(record.districtCity || '', { singleLine: true });
  const split = splitDistrictCity(districtCityInput);
  const district = normalizeUppercaseText(record.district || split.district || '', { singleLine: true });
  const city = normalizeUppercaseText(record.city || split.city || '', { singleLine: true });
  const districtCity = districtCityInput || (district && city ? `${district} / ${city}` : (city || district));
  const fields = {
    recipient: normalizeUppercaseText(record.recipient || '', { singleLine: true }),
    address: normalizeUppercaseText(record.address || ''),
    district,
    city,
    districtCity,
    phone: cleanLine(record.phone || ''),
    clinic: normalizeUppercaseText(record.clinic || '')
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

import { allCities, analyzeGeography, geoTokenKey, removeTokenRanges, validateDistrictCity, whitespaceTokens } from './geo.js';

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

const ADDRESS_WORDS = new Set('mah mah. mahalle mahallesi cad cad. cadde caddesi sok sok. sokak sokağı sk sk. no numara kat daire blok apt apt. apartman apartmanı sitesi site bulvar bulvarı bulv yol yolu mevki mevkii plaza bina kapı parsel küme işhanı han hanı'.split(' ').map((word) => loose(word)));
const ORGANIZATION_WORDS = new Set('dental klinik kliniği clinic hastane hospital medikal medical ltd limited şti sti ticaret tic firma eczane muayenehane poliklinik ortodonti implant diş'.split(' ').map((word) => loose(word)));
const CLINIC_MODIFIER_WORDS = new Set(['ozel','ornek','agiz','ve','dis','sagligi','saglik','merkezi','merkez']);
const STRONG_CLINIC_WORDS = new Set(['dental','klinik','klinigi','clinic','poliklinik','hastane','hospital','medikal','medical','muayenehane','ortodonti']);
const NAME_STOP_WORDS = new Set(['adres','telefon','telefonu','tel','gsm','cep','mobil','il','ilçe','ilcesi','şehir','sehir','posta','pk']);
const TITLE_KEYS = new Set(['DR','DT','DTH','AV','PROF','DOC','UZM','HEKIM']);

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
    .replace(/\b(mah|sok|cad|apt)\.\.+(?=\s|$|,|;|:)/giu, '$1.')
    .replace(/(^|[^\p{L}\p{N}])(?:mahalles[iıİI]|mahalle|mah)\.?(?=\s|$|,|;|:)/giu, '$1MAH.')
    .replace(/(^|[^\p{L}\p{N}])(?:soka[gğ][iıİI]|sokak|sok)\.?(?=\s|$|,|;|:)/giu, '$1SOK.')
    .replace(/(^|[^\p{L}\p{N}])(?:caddes[iıİI]|cadde|cad)\.?(?=\s|$|,|;|:)/giu, '$1CAD.')
    .replace(/(^|[^\p{L}\p{N}])(?:apartman[iıİI]|apartman|apt)\.?(?=\s|$|,|;|:)/giu, '$1APT.')
    .replace(/\bno\s*:?\s*(\d+)\b/giu, 'NO:$1')
    .replace(/\bkat\s*:?\s*(\d+)\b/giu, 'K:$1')
    .replace(/\bk\s*:?\s*(\d+)\b/giu, 'K:$1')
    .replace(/\bdaire\s*:?\s*(\d+)\b/giu, 'D:$1')
    .replace(/\bd\s*:?\s*(\d+)\b/giu, 'D:$1');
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
    .replace(/(^|[\s(),;/+.-])(?:cep\s*telefonu|telefon\s*numarası|telefon\s*numarasi|telefonu|telefon|tel|gsm|cep|mobil)\s*[:.-]*/giu, '$1'));
  return { rest, phones: [...new Set(matches.map((match) => formatPhone(match.national)))] };
}
function hasPhone(text) { return findPhones(text).length > 0; }

function tokenIsAlpha(token) {
  return /^[A-ZÇĞİÖŞÜ]+$/.test(uppercaseTr(token.surface || token));
}
function isAddressSignalToken(token) {
  const surface = typeof token === 'string' ? token : token.surface;
  const key = geoTokenKey(surface);
  if (!key) return false;
  if (['MAH','MAHALLE','MAHALLESI','KOY','KOYU','SOK','SOKAK','SK','CAD','CADDE','CADDESI','BULVAR','BULVARI','BLV','APT','APARTMAN','APARTMANI','SITE','SITESI','BLOK','DAIRE','KAT','NO','NUMARA'].includes(key)) return true;
  return /^NO\d+$/.test(key) || /^K\d+$/.test(key) || /^D\d+$/.test(key) || /^KAT\d+$/.test(key);
}
function isStreetAnchorToken(token) {
  const key = geoTokenKey(typeof token === 'string' ? token : token.surface);
  return ['MAH','MAHALLE','MAHALLESI','KOY','KOYU','SOK','SOKAK','SK','CAD','CADDE','CADDESI','BULVAR','BULVARI','BLV'].includes(key);
}
function hasAddressSignal(text) {
  const list = words(text);
  return whitespaceTokens(text).some(isAddressSignalToken) || list.some((word) => ADDRESS_WORDS.has(word)) || /\bno\s*:?\s*\d+/iu.test(text) || loose(text).includes('is merkezi');
}
export function isOrganizationLine(text) {
  const list = words(text);
  const value = loose(text);
  return list.some((word) => ORGANIZATION_WORDS.has(word)) || value.includes('dis hekimi') || value.includes('dis hekimligi') || value.includes('dental');
}
function looksLikePerson(text) {
  const list = words(text).filter((word) => !NAME_STOP_WORDS.has(word));
  if (list.length < 2 || list.length > 6) return false;
  if (!list.every((word) => /^[a-z]+$/.test(word))) return false;
  const geo = analyzeGeography(text);
  return !hasAddressSignal(text) && !isOrganizationLine(text) && !geo.city && !geo.district;
}
function strongType(text) {
  if (hasPhone(text)) return 'phone';
  if (isOrganizationLine(text)) return 'clinic';
  const geo = analyzeGeography(text);
  const remainder = removeTokenRanges(text, geo.removeRanges);
  if ((geo.city || geo.district) && !remainder) return 'location';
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
      const currentLooksComplete = hasAddressSignal(beforePhone) || looksLikePerson(beforePhone) || analyzeGeography(beforePhone).city;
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
function moveTrailingLocalityForward(address) {
  const tokens = whitespaceTokens(address);
  if (tokens.length < 4) return address;
  const localitySuffixes = new Set(['MAH','MAHALLE','MAHALLESI','KOY','KOYU']);
  const streetSuffixes = new Set(['SOK','SOKAK','SK','CAD','CADDE','CADDESI','BULVAR','BULVARI','BLV','YOL','YOLU']);
  const lastIndex = tokens.length - 1;
  if (!localitySuffixes.has(tokens[lastIndex]?.key)) return address;
  const firstStreetIndex = tokens.findIndex((token, index) => index < lastIndex && streetSuffixes.has(token.key));
  if (firstStreetIndex < 0) return address;
  const analysis = analyzeGeography(address);
  const match = [...(analysis.allLocalityMatches || []), ...(analysis.localities || [])]
    .filter((item) => item.end === lastIndex - 1)
    .sort((a, b) => b.length - a.length)[0];
  let start = match ? match.start : lastIndex - 1;
  if (!match) {
    while (start > firstStreetIndex + 1 && isPureAlphaToken(tokens[start - 1]) && !isHardRecipientBoundary(tokens[start - 1])) start -= 1;
  }
  if (start <= firstStreetIndex || start >= lastIndex) return address;
  const locality = tokens.slice(start).map((token) => token.surface).join(' ');
  const rest = tokens.slice(0, start).map((token) => token.surface).join(' ');
  return `${locality} ${rest}`.trim();
}

function appendPart(target, value) {
  const clean = cleanLine(value);
  if (clean) target.push(clean);
}

function recipientTokenCount(tokens) {
  return TITLE_KEYS.has(tokens[0]?.key || '') ? 3 : 2;
}
function compatibleLocalityStart(tokens, firstSignal, geoAnalysis) {
  const match = (geoAnalysis?.localities || [])
    .filter((item) => item.end === firstSignal - 1)
    .sort((a, b) => b.length - a.length)[0];
  return match ? match.start : -1;
}
function isPureAlphaToken(token) {
  return /^[A-Z]+$/.test(token?.key || '');
}
function isHardRecipientBoundary(token) {
  if (!token) return false;
  if (isNumericToken(token) || isAddressSignalToken(token) || isClinicWord(token) || isClinicModifier(token)) return true;
  return ['NO','NUMARA','KAT','DAIRE','BLOK','APT','APARTMAN','D','K'].includes(token.key);
}
function localityProtectedIndexes(tokens, geoAnalysis) {
  const protectedIndexes = new Set();
  const localityMatches = [...(geoAnalysis?.localities || []), ...(geoAnalysis?.allLocalityMatches || [])];
  localityMatches.forEach((match) => {
    for (let index = match.start; index <= match.end; index += 1) protectedIndexes.add(index);
  });
  tokens.forEach((token, index) => {
    if (!isStreetAnchorToken(token)) return;
    const previous = index - 1;
    if (previous >= 0 && isPureAlphaToken(tokens[previous])) protectedIndexes.add(previous);
  });
  return protectedIndexes;
}
function recipientTokenPartition(tokens, start, end) {
  return {
    recipient: tokens.slice(start, end + 1).map((token) => token.surface).join(' '),
    address: [...tokens.slice(0, start), ...tokens.slice(end + 1)].map((token) => token.surface).join(' '),
    clinic: '',
    unknown: ''
  };
}
function extractTitledRecipient(tokens) {
  for (let index = 0; index < tokens.length; index += 1) {
    if (!TITLE_KEYS.has(tokens[index].key)) continue;
    let end = index;
    while (
      end + 1 < tokens.length
      && end - index < 3
      && isPureAlphaToken(tokens[end + 1])
      && !isAddressSignalToken(tokens[end + 1])
      && !isClinicWord(tokens[end + 1])
      && !isClinicModifier(tokens[end + 1])
    ) end += 1;
    if (end > index) return { start: index, end };
  }
  return null;
}
function extractStronglyBoundedRecipient(tokens, protectedIndexes) {
  let best = null;
  let index = 0;
  while (index < tokens.length) {
    if (
      !isPureAlphaToken(tokens[index])
      || protectedIndexes.has(index)
      || TITLE_KEYS.has(tokens[index].key)
      || isClinicWord(tokens[index])
      || isClinicModifier(tokens[index])
    ) {
      index += 1;
      continue;
    }
    let end = index;
    while (
      end + 1 < tokens.length
      && isPureAlphaToken(tokens[end + 1])
      && !protectedIndexes.has(end + 1)
      && !TITLE_KEYS.has(tokens[end + 1].key)
      && !isClinicWord(tokens[end + 1])
      && !isClinicModifier(tokens[end + 1])
    ) end += 1;
    const length = end - index + 1;
    if (length >= 2 && length <= 3) {
      const left = tokens[index - 1];
      const right = tokens[end + 1];
      const hardLeft = Boolean(left && isHardRecipientBoundary(left));
      const hardRight = Boolean(right && isHardRecipientBoundary(right));
      const numericLeft = Boolean(left && isNumericToken(left));
      const numericRight = Boolean(right && isNumericToken(right));
      if (hardLeft && hardRight && (numericLeft || numericRight)) {
        const score = length * 10 + (numericLeft ? 2 : 0) + (numericRight ? 2 : 0);
        if (!best || score > best.score) best = { start: index, end, score };
      }
    }
    index = end + 1;
  }
  return best;
}
function splitRecipientAddress(text, geoAnalysis = null, options = {}) {
  const tokens = whitespaceTokens(text);
  const result = { recipient: '', address: '', clinic: '', unknown: '' };
  if (!tokens.length) return result;

  const signalIndexes = tokens.map((token, index) => isAddressSignalToken(token) ? index : -1).filter((index) => index >= 0);
  if (!signalIndexes.length) {
    if (!options.hasRecipient && looksLikePerson(text)) result.recipient = text;
    else result.unknown = text;
    return result;
  }
  if (options.hasRecipient) {
    result.address = text;
    return result;
  }

  const protectedIndexes = localityProtectedIndexes(tokens, geoAnalysis);
  const titledRecipient = extractTitledRecipient(tokens);
  if (titledRecipient) return recipientTokenPartition(tokens, titledRecipient.start, titledRecipient.end);
  const boundedRecipient = extractStronglyBoundedRecipient(tokens, protectedIndexes);
  if (boundedRecipient) return recipientTokenPartition(tokens, boundedRecipient.start, boundedRecipient.end);

  const lastSignal = signalIndexes.at(-1);
  let trailingStart = tokens.length;
  while (trailingStart > 0 && tokenIsAlpha(tokens[trailingStart - 1]) && !isAddressSignalToken(tokens[trailingStart - 1]) && !TITLE_KEYS.has(tokens[trailingStart - 1].key)) trailingStart -= 1;
  const trailingCount = tokens.length - trailingStart;
  if (trailingCount >= 2 && trailingCount <= 4 && trailingStart > lastSignal && trailingStart > 0) {
    result.recipient = tokens.slice(trailingStart).map((token) => token.surface).join(' ');
    result.address = tokens.slice(0, trailingStart).map((token) => token.surface).join(' ');
    return result;
  }

  const firstAnchor = tokens.findIndex(isStreetAnchorToken);
  const firstSignal = firstAnchor >= 0 ? firstAnchor : signalIndexes[0];
  if (firstSignal <= 0) {
    result.address = text;
    return result;
  }
  const localityStart = compatibleLocalityStart(tokens, firstSignal, geoAnalysis);
  let addressStart;
  if (localityStart >= 0) addressStart = localityStart;
  else {
    const count = recipientTokenCount(tokens);
    addressStart = firstSignal > count ? count : 0;
  }
  if (addressStart >= firstSignal) addressStart = Math.max(0, firstSignal - 1);
  const before = tokens.slice(0, addressStart).map((token) => token.surface).join(' ');
  const after = tokens.slice(addressStart).map((token) => token.surface).join(' ');
  if (before && whitespaceTokens(before).length >= 1) result.recipient = before;
  result.address = after;
  return result;
}

function tokenLoose(token) {
  return loose(typeof token === 'string' ? token : token.surface);
}
function isClinicWord(token) {
  return ORGANIZATION_WORDS.has(tokenLoose(token));
}
function isStrongClinicWord(token) {
  return STRONG_CLINIC_WORDS.has(tokenLoose(token));
}
function isClinicModifier(token) {
  return CLINIC_MODIFIER_WORDS.has(tokenLoose(token));
}
function isNumericToken(token) {
  return /\d/.test(token?.key || '');
}
function hasNearbyAddressSignal(tokens, start, end) {
  if (start > end) return false;
  return tokens.slice(start, end + 1).some((token) => isAddressSignalToken(token) || isNumericToken(token));
}
function extractClinicFromMixed(text) {
  const tokens = whitespaceTokens(text);
  if (!tokens.length) return { rest: text, clinic: '' };
  const orgIndexes = tokens
    .map((token, index) => isClinicWord(token) ? index : -1)
    .filter((index) => index >= 0);
  if (!orgIndexes.length) return { rest: text, clinic: '' };

  let best = null;
  orgIndexes.forEach((orgIndex) => {
    let start = orgIndex;
    let end = orgIndex;
    while (start > 0 && orgIndex - start < 6 && (isClinicWord(tokens[start - 1]) || isClinicModifier(tokens[start - 1]))) start -= 1;
    while (end + 1 < tokens.length && end - orgIndex < 7 && (isClinicWord(tokens[end + 1]) || isClinicModifier(tokens[end + 1]))) end += 1;
    const phraseTokens = tokens.slice(start, end + 1);
    if (!phraseTokens.some(isStrongClinicWord)) return;
    const atEnd = end === tokens.length - 1;
    const atStart = start === 0;
    const followedByAddress = hasNearbyAddressSignal(tokens, end + 1, Math.min(tokens.length - 1, end + 3));
    const precededByAddress = hasNearbyAddressSignal(tokens, Math.max(0, start - 3), start - 1);
    if (!(atEnd || (atStart && followedByAddress) || (precededByAddress && followedByAddress))) return;
    const score = phraseTokens.length * 10 + (atEnd ? 4 : 0) + (atStart ? 3 : 0);
    if (!best || score > best.score) best = { start, end, score };
  });

  if (!best) return { rest: text, clinic: '' };
  const restTokens = [...tokens.slice(0, best.start), ...tokens.slice(best.end + 1)];
  return {
    rest: restTokens.map((token) => token.surface).join(' '),
    clinic: tokens.slice(best.start, best.end + 1).map((token) => token.surface).join(' ')
  };
}

function buildOutputLines(fields) {
  const address = normalizeUppercaseText(fields.address, { singleLine: true });
  const clinic = normalizeUppercaseText(fields.clinic, { singleLine: true, abbreviations: false });
  return [
    ...(fields.recipient ? [`${RECIPIENT_PREFIX}${normalizeUppercaseText(fields.recipient, { singleLine: true, abbreviations: false })}`] : []),
    ...(address ? [address] : []),
    ...(fields.districtCity ? [normalizeUppercaseText(fields.districtCity, { singleLine: true, abbreviations: false })] : []),
    ...(fields.phone ? [fields.phone] : []),
    ...(clinic ? [clinic] : [])
  ];
}

function mergeGeography(results) {
  const usable = results.filter((item) => item.city || item.district);
  const cities = [...new Set(usable.map((item) => item.city).filter(Boolean))];
  const districts = [...new Set(usable.map((item) => item.district).filter(Boolean))];
  let city = cities.length === 1 ? cities[0] : '';
  let district = districts.length === 1 ? districts[0] : '';
  const hasLocationContext = usable.some((item) => item.city || item.district);
  const relevantAmbiguity = results.some((item) => {
    if (!item.ambiguous) return false;
    const sources = item.ambiguitySources || [];
    if (!hasLocationContext) return true;
    return sources.some((source) => source !== 'locality');
  });
  let ambiguous = relevantAmbiguity || cities.length > 1 || districts.length > 1;
  let mismatch = results.some((item) => item.mismatch);
  if (!city && district) {
    const inferred = usable.find((item) => item.district === district)?.city || '';
    city = inferred;
  }
  if (city && district) {
    const validation = validateDistrictCity(city, district);
    if (!validation.valid) mismatch = true;
  }
  return { city, district, ambiguous, mismatch, warnings: [...new Set(usable.flatMap((item) => item.warnings || []))] };
}

export function parseAddressParts(block) {
  const normalized = normalizeSpaces(block);
  const empty = { recipient:'', address:'', district:'', city:'', districtCity:'', phone:'', clinic:'', uncertain:false, geoWarnings:[], lines:[] };
  if (!normalized) return empty;
  const wholeGeo = analyzeGeography(normalized);
  const inputLines = normalized.split('\n').map((line) => line.trim()).filter(Boolean);
  const segments = inputLines.flatMap((line) => splitLineSegments(fixAddressAbbreviations(line), inputLines.length === 1));
  const recipient = [];
  const address = [];
  const clinic = [];
  const phones = [];
  const unknown = [];
  const geoResults = [];

  segments.forEach((originalSegment) => {
    let segment = cleanLine(originalSegment);
    if (!segment) return;
    const phoneSplit = splitPhone(segment);
    phones.push(...phoneSplit.phones);
    segment = cleanLine(phoneSplit.rest);
    if (!segment) return;

    const geo = analyzeGeography(segment);
    const conflictsWithWholeCity = Boolean(wholeGeo.mismatch && wholeGeo.city && geo.city && geo.city !== wholeGeo.city);
    const hasUsableGeo = Boolean((geo.city || geo.district) && !geo.ambiguous && !conflictsWithWholeCity);
    const remainder = hasUsableGeo ? cleanLine(removeTokenRanges(segment, geo.removeRanges)) : segment;
    if (hasUsableGeo || geo.ambiguous || geo.mismatch) geoResults.push(geo);
    if (!remainder || !whitespaceTokens(remainder).some((token) => token.key)) return;

    if (isOrganizationLine(remainder) && !hasAddressSignal(remainder)) {
      appendPart(clinic, remainder);
      return;
    }
    if (!hasAddressSignal(remainder) && looksLikePerson(remainder)) {
      appendPart(recipient, remainder);
      return;
    }

    const clinicSplit = extractClinicFromMixed(remainder);
    const withoutClinic = cleanLine(clinicSplit.rest);
    if (clinicSplit.clinic && withoutClinic && hasAddressSignal(withoutClinic)) appendPart(clinic, clinicSplit.clinic);
    else if (clinicSplit.clinic && !withoutClinic) {
      appendPart(clinic, remainder);
      return;
    }
    const target = cleanLine(clinicSplit.clinic && withoutClinic ? withoutClinic : remainder);
    const split = splitRecipientAddress(target, geo, { hasRecipient: recipient.length > 0 });
    appendPart(recipient, split.recipient);
    appendPart(address, moveTrailingLocalityForward(split.address));
    appendPart(clinic, split.clinic);
    appendPart(unknown, split.unknown);
  });

  unknown.forEach((segment) => {
    if (!recipient.length && looksLikePerson(segment)) appendPart(recipient, segment);
    else appendPart(address, segment);
  });

  const geo = mergeGeography(geoResults);
  if (wholeGeo.city && wholeGeo.district && !wholeGeo.ambiguous && !wholeGeo.mismatch) {
    geo.city = wholeGeo.city;
    geo.district = wholeGeo.district;
    geo.ambiguous = false;
    geo.mismatch = false;
    geo.warnings = [...new Set([...(geo.warnings || []), ...(wholeGeo.warnings || [])])];
  } else if (wholeGeo.mismatch) {
    geo.city = wholeGeo.city;
    geo.district = wholeGeo.district;
    geo.ambiguous = wholeGeo.ambiguous;
    geo.mismatch = true;
    geo.warnings = [...new Set([...(geo.warnings || []), ...(wholeGeo.warnings || [])])];
  }
  const districtCity = geo.district && geo.city ? `${geo.district} / ${geo.city}` : (geo.city || geo.district);
  const fields = {
    recipient: normalizeUppercaseText(orderedUnique(recipient).join(' '), { singleLine: true, abbreviations: false }),
    address: normalizeUppercaseText(orderedUnique(address).join(' '), { singleLine: true }),
    district: normalizeUppercaseText(geo.district, { singleLine: true, abbreviations: false }),
    city: normalizeUppercaseText(geo.city, { singleLine: true, abbreviations: false }),
    districtCity: normalizeUppercaseText(districtCity, { singleLine: true, abbreviations: false }),
    phone: orderedUnique(phones).join(' / '),
    clinic: normalizeUppercaseText(orderedUnique(clinic).join(' '), { singleLine: true, abbreviations: false }),
    uncertain: false,
    geoWarnings: geo.warnings,
    lines: []
  };
  fields.uncertain = !fields.recipient || !fields.address || geo.ambiguous || geo.mismatch;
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

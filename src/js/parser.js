// Alan tabanlı adres ayrıştırıcı.
// Sıra: telefon → parçalara ayırma → adres bileşenleri (mahalle, sokak, bina, numara) →
// klinik → alıcı → ilçe/il. Hiçbir kelime sessizce atılmaz: sahipsiz kalan kelime adrese eklenir.
import { geoTokenKey, scanGeography, cityName, districtRow } from './geo.js';

const set = (text) => new Set(text.split(' '));

const MAH = set('MAH MAHALLE MAHALLESI MH MAHALESI MAHALLASI');
const KOY = set('KOY KOYU');
const CAD = set('CAD CADDE CADDESI CD CADESI CADDSI');
const SOK = set('SOK SOKAK SOKAGI SK SOKAGA SOKK');
const BULVAR = set('BULVAR BULVARI BLV BULV BLVR');
const ROAD = set('YOLU CIKMAZI KUMESI MEVKII MEVKI');
const APT = set('APT APARTMAN APARTMANI');
const BUILDING = set('SITE SITESI PLAZA PLAZASI HAN HANI ISHANI ISMERKEZI REZIDANS RESIDENCE RESIDANCE KONUTLARI EVLERI AVM CARSI CARSISI PASAJ PASAJI KULE KULESI TOWER');
const NO = set('NO NUMARA');
const KAT = set('KAT K');
const DAIRE = set('DAIRE D DAIRESI');
const UNIT = set('BINA PARSEL ADA OFIS BURO');

const TITLES = set('DR DT DTH DOC PROF UZM HEKIM AV OP YRD SAYIN BAY BAYAN');
const HONORIFICS = set('SULTAN PASA GAZI SEHIT HACI HOCA BEY HAN BULVARI CADDESI EFENDI HATUN KEMAL AKIF VELI YIL');

const CLINIC_CORE = set('DENTAL ADS ADSM ADSP KLINIK KLINIGI CLINIC POLIKLINIK POLIKLINIGI MUAYENEHANE MUAYENEHANESI HASTANE HASTANESI HOSPITAL MEDIKAL MEDICAL ORTODONTI');
const CLINIC_EXTRA = set('OZEL ORNEK AGIZ VE DIS SAGLIGI SAGLIK MERKEZI LTD STI SAN TIC SANAYI TICARET AS ECZANE DEPOSU LABORATUVARI LAB IMPLANT ESTETIK DENT FIRMASI SIRKETI');
const CLINIC_SOFT = set('ECZANE LTD STI IMPLANT ESTETIK LAB LABORATUVARI');

const FIRST_NAMES = set((
  'ABDULLAH ABDULKADIR ABDURRAHMAN ADEM ADNAN AHMET AKIF ALI ALPER ALPEREN ALTAN ARDA ARIF ASLI ASLIHAN ASUMAN ATAKAN ATILLA AYCAN AYDIN AYHAN AYKUT AYLA AYLIN AYNUR AYSE AYSEGUL AYSEL AYSUN AYTEN AYTAC AYCA AHU '
  + 'BAHAR BARIS BASAK BATUHAN BAYRAM BEDIRHAN BEGUM BELGIN BELMA BERFIN BERK BERKAN BERNA BERRIN BESTE BETUL BEYZA BILAL BILGE BIRCAN BIROL BURAK BURCU BURCIN BULENT BUKET BUSRA '
  + 'CAGLA CAGLAR CAGRI CAN CANAN CANDAN CANSU CEM CEMAL CEMIL CENGIZ CEREN CEVDET CEYDA CEYHUN CIGDEM CIHAN CUMA CUNEYT COSKUN '
  + 'DAMLA DAVUT DEFNE DEMET DENIZ DERYA DIDEM DILAN DILARA DILEK DOGAN DOGUKAN DUYGU DURSUN '
  + 'EBRU ECE ECEM EDA EDANUR EFE EGE EKREM ELA ELIF EMEL EMIN EMINE EMIR EMRAH EMRE ENDER ENES ENGIN ENIS ENVER ERAY ERCAN ERDAL ERDEM ERDOGAN ERGUN ERHAN ERKAN ERKUT EROL ERSIN ERTAN ERTUGRUL ERTUG ESMA ESRA EVREN EYUP EZGI '
  + 'FADIME FAHRI FARUK FATIH FATMA FATOS FERAH FERDI FERHAT FERIDE FERIT FIDAN FIGEN FIKRET FIKRI FILIZ FIRAT FUAT FULYA FUNDA FURKAN '
  + 'GALIP GAMZE GIZEM GOKAY GOKCE GOKHAN GOKSEL GONCA GONUL GORKEM GUL GULAY GULCAN GULCIN GULDEN GULER GULSEN GULSUM GULSAH GUNAY GUNES GURKAN GURSEL GUVEN GUZIN '
  + 'HACER HAKAN HAKKI HALE HALIL HALIT HALUK HAMDI HAMZA HANDAN HANDE HANIFE HARUN HASAN HASIBE HATICE HAYRI HAYRIYE HAZAL HILAL HULYA HURIYE HUSEYIN HUSNU '
  + 'IBRAHIM IDRIS ILHAN ILKAY ILKER ILKNUR INCI IPEK IREM IRFAN ISA ISIL ISMAIL ISMET IZZET ISIK '
  + 'KAAN KADER KADIR KADRIYE KAMIL KEMAL KENAN KERIM KEREM KEZBAN KORAY KORKUT KUBRA KURSAT '
  + 'LALE LATIFE LEMAN LEVENT LEYLA '
  + 'MAHMUT MEHMET MELAHAT MELEK MELIH MELIKE MELIS MELTEM MERAL MERT MERVE MERYEM MESUT METE METIN MIRAC MINE MUAMMER MUHAMMED MUHAMMET MUHARREM MUHITTIN MUKADDES MURAT MUSA MUSTAFA MUZAFFER MUGE MUNEVVER MURSEL '
  + 'NACI NADIR NAIL NAZAN NAZIFE NAZIM NAZLI NEBAHAT NECATI NECDET NECLA NECMETTIN NEDIM NEDRET NERMIN NESE NESLIHAN NEVIN NEVZAT NIHAL NIHAT NIL NILAY NILGUN NILUFER NIMET NUMAN NUR NURAN NURAY NURCAN NURETTIN NURGUL NURHAN NURI NURSEL NURTEN '
  + 'OGUZ OGUZHAN OKAN OKTAY OLCAY ONUR ORHAN OSMAN OYA OZAN OZGE OZGUR OZKAN OZLEM OMER '
  + 'PELIN PERIHAN PERVIN PINAR '
  + 'RABIA RAMAZAN RAMIZ RASIM RAZIYE RECAI RECEP REFIK REMZI RESUL REYHAN RIDVAN RIFAT RIZA RUKIYE RUSTEM RUYA '
  + 'SABAHATTIN SABRI SABRIYE SADIK SADETTIN SAFIYE SAIT SALIH SALIHA SAMET SAMI SANEM SANIYE SAVAS SEDA SEDAT SEFA SEHER SELAHATTIN SELAMI SELCUK SELDA SELEN SELIM SELIN SELMA SEMA SEMIH SEMRA SENA SENEM SERAP SERCAN SERDAR SEREF SERHAT SERKAN SERPIL SERVET SEVAL SEVDA SEVGI SEVIL SEVIM SEVINC SEYFETTIN SEYMA SEZAI SEZEN SEZGIN SIBEL SIDDIKA SINAN SINEM SONER SONGUL SUAT SUDE SUHEYLA SULEYMAN SUNA SUKRAN SUKRU '
  + 'SABAN SAHIN SENAY SENOL SERIFE SEVKET SEYDA SULE '
  + 'TAHIR TAHSIN TALAT TALHA TAMER TANER TANSEL TARIK TAYFUN TAYLAN TAYYAR TEKIN TEOMAN TOLGA TOLUNAY TUBA TUGBA TUGCE TUGRUL TULAY TULIN TUNA TUNAHAN TUNCAY TURAN TURGAY TURGUT TURKAN '
  + 'UFUK UGUR UMIT UMUT UTKU '
  + 'VAHIT VEDAT VEFA VELI VEYSEL VILDAN VOLKAN '
  + 'YAGIZ YAGMUR YAHYA YAKUP YALCIN YAREN YASAR YASEMIN YASIN YAVUZ YELIZ YESIM YETER YIGIT YILDIRAY YILDIZ YILMAZ YUNUS YUSUF YUKSEL '
  + 'ZAFER ZEKERIYA ZEKI ZELIHA ZERRIN ZEYNEP ZEHRA ZIYA ZUBEYDE ZULFIYE').trim().replace(/\s+/g, ' '));

// Aynı zamanda ad olarak da kullanılan yaygın soyadları: gelince kişi adı biter.
const COMMON_SURNAMES = set('YILMAZ KAYA DEMIR SAHIN CELIK YILDIZ YILDIRIM AYDIN ARSLAN DOGAN ASLAN POLAT KURT KOC');

// Mahalle adının başında gelen, soyad sayılmayacak sözcükler.
const NAME_PREFIXES = set('HOCA HACI GAZI SEHIT');

// Telefon klavyesinde sık karışan ı/i harfleri: yalnızca mesleki sözcüklerde düzeltilir.
const DENTAL_TYPOS = [
  [/(?<![\p{L}])d[ıiİ]ş(?=\s+hek)/giu, 'diş'],
  [/(?<![\p{L}])hek[ıiİ]m[ıiİ](?![\p{L}])/giu, 'hekimi'],
  [/(?<![\p{L}])hek[ıiİ]m(?![\p{L}])/giu, 'hekim'],
  [/(?<![\p{L}])kl[ıiİ]n[ıiİ]ğ[ıiİ](?![\p{L}])/giu, 'kliniği'],
  [/(?<![\p{L}])kl[ıiİ]n[ıiİ]k(?![\p{L}])/giu, 'klinik']
];

const undotted = (word) => word.toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');

const PHONE_LABEL = /(^|[\s(),;/+.:-])(?:cep\s*telefonu|telefon\s*numaras[ıi]|cep\s*tel|irtibat|iletişim|telefonu|telefon|tel|gsm|cep|mobil)\s*(?:no(?![\p{L}])\.?)?\s*[:.-]*/giu;

function preprocess(line) {
  return DENTAL_TYPOS.reduce((text, [pattern, word]) => text.replace(pattern, word), line)
    .replace(/^\s*(?:\d{1,2}[)]|[-•*])\s+/u, '')
    .replace(/([\p{L}]{2,})\.(?=[\p{L}\d]{2,})/gu, '$1. ')
    .replace(/(\d)\s*(mahallesi|mahalle|mah|mh|sokağı|sokak|sok|sk|caddesi|cadde|cad|cd|bulvarı|bulvar|blv)(?![\p{L}])/giu, '$1 $2')
    .replace(/(?<![\p{L}\p{N}])(no|numara|kat|da[iİ]re|b[iİ]na|blok|d|k)\s*[:=]\s*/giu, '$1 ')
    .replace(/(?<![\p{L}\p{N}])(no|numara|kat|da[iİ]re|d|k)\.?(?=\d)/giu, '$1 ')
    .replace(/(?<![\p{L}\p{N}])no\.(?=\s)/giu, 'no')
    .replace(/([\p{L}])\s*\/\s*(?=[\p{L}])/gu, '$1 / ');
}

// Telefon alanları parça sınırı sayılır.
function tokenize(text, findPhones) {
  const phones = [];
  const tokens = [];
  let segment = 0;
  text.split('\n').forEach((rawLine, line) => {
    const matches = findPhones(rawLine);
    const pieces = [];
    let cursor = 0;
    matches.forEach((match) => {
      pieces.push(rawLine.slice(cursor, match.start));
      cursor = match.end;
      phones.push(match.national);
    });
    pieces.push(rawLine.slice(cursor));
    pieces.forEach((piece) => {
      const clean = matches.length ? piece.replace(PHONE_LABEL, '$1') : piece;
      preprocess(clean).split(/[;|]|\s[-–—]\s|(?<=,)|(?<=\s)(?=\()|(?<=\))/u).forEach((chunk) => {
        const words = chunk.trim().split(/\s+/).filter(Boolean);
        if (!words.length) return;
        words.forEach((word) => {
          const surface = word.replace(/^[,;:]+|[,;:]+$/g, '');
          const comma = /,$/.test(word);
          const key = geoTokenKey(surface);
          if (!key) {
            if (comma && tokens.length) tokens[tokens.length - 1].comma = true;
            return;
          }
          tokens.push({ surface, key, comma, segment, line, index: tokens.length, owner: null });
        });
        segment += 1;
      });
      segment += 1;
    });
  });
  return { tokens, phones };
}

const isNumber = (t) => Boolean(t) && (/^\d+(?:[/\-.]\d*[A-Z]?)*[A-Z]?$/.test(t.surface.toLocaleUpperCase('tr-TR')) || /^\d+[/-]?[A-Z]$/.test(t.key));
const isAnchorKey = (k) => MAH.has(k) || KOY.has(k) || CAD.has(k) || SOK.has(k) || BULVAR.has(k) || ROAD.has(k) || APT.has(k) || BUILDING.has(k) || NO.has(k) || KAT.has(k) || DAIRE.has(k) || UNIT.has(k) || k === 'BLOK';
const isWord = (t) => Boolean(t) && !/\d/.test(t.key) && t.surface !== '/';

function claim(tokens, from, to, owner) {
  for (let i = from; i <= to; i += 1) tokens[i].owner = owner;
}

// Aynı parçada, sahipsiz bir önceki kelime.
function prevFree(tokens, i, segment) {
  const t = tokens[i];
  return t && t.segment === segment && !t.owner ? t : null;
}

function findLocalities(tokens, geo, components) {
  tokens.forEach((anchor, i) => {
    const kind = MAH.has(anchor.key) ? 'mah' : KOY.has(anchor.key) ? 'koy' : '';
    if (!kind || anchor.owner) return;
    const known = geo.localities
      .filter((m) => m.end === i - 1 && tokens.slice(m.start, i).every((t) => t.segment === anchor.segment && !t.owner && !TITLES.has(t.key)))
      .sort((a, b) => b.length - a.length)[0];
    let start = known ? known.start : i - 1;
    if (!known) {
      // Listede olmayan mahalle adı: parça başından itibaren kısa ve kişi adı içermeyen kelimeler.
      let head = i - 1;
      while (prevFree(tokens, head - 1, anchor.segment) && isWord(tokens[head - 1]) && !isAnchorKey(tokens[head - 1].key)) head -= 1;
      if (i - head <= 3 && !FIRST_NAMES.has(tokens[head]?.key)) start = head;
    }
    while (start < i && NAME_PREFIXES.has(prevFree(tokens, start - 1, anchor.segment)?.key)) start -= 1;
    if (!prevFree(tokens, start, anchor.segment) || isAnchorKey(tokens[start].key)) start = i;
    claim(tokens, start, i, 'address');
    // Listedeki mahalle adı resmi yazımıyla basılır (ör. "Cumhurıyet" → "Cumhuriyet").
    const official = known && known.start === start ? known.name.split(' ') : [];
    const name = official.length === i - start
      // Yalnızca noktasız ı yüzünden farklıysa; veri dosyasındaki başka yazım farkları alınmaz.
      ? tokens.slice(start, i).map((t, n) => (t.surface.includes('ı') && undotted(t.surface) === undotted(official[n]) ? { ...t, surface: official[n] } : t))
      : tokens.slice(start, i);
    components.push({ rank: 0, start, end: i, suffix: kind === 'mah' ? 'MAH.' : anchor.surface, name });
  });
}

const VALUE_RE = /^(?:\d+(?:[/\-.]\d*)*[A-Z]?|[A-Z]|ZEMIN|GIRIS|BODRUM)$/;

function findUnits(tokens, components) {
  tokens.forEach((t, i) => {
    if (t.owner) return;
    const k = t.key;
    const next = tokens[i + 1];
    const previous = tokens[i - 1];
    const nextValue = next && !next.owner && next.line === t.line && VALUE_RE.test(next.key) ? next : null;
    let kind = '';
    if (NO.has(k)) kind = 'NO';
    else if (KAT.has(k)) kind = 'K';
    else if (DAIRE.has(k)) kind = 'D';
    if (kind) {
      // "3. kat" / "zemin kat"
      const ordinal = kind === 'K' && previous && !previous.owner && previous.segment === t.segment && (/^\d+\.$/.test(previous.surface) || /^(ZEMIN|GIRIS|BODRUM)$/.test(previous.key));
      if (ordinal) {
        claim(tokens, i - 1, i, 'address');
        const word = /^\d/.test(previous.key) ? `K:${previous.key}` : `${previous.surface} KAT`;
        components.push({ rank: 4, start: i - 1, end: i, text: word, unit: true });
        return;
      }
      if (nextValue && !(k.length === 1 && !/^\d|^[A-Z]$/.test(nextValue.key))) {
        claim(tokens, i, i + 1, 'address');
        components.push({ rank: kind === 'NO' ? 3 : kind === 'K' ? 4 : 5, start: i, end: i + 1, text: `${kind}:${nextValue.surface}`, unit: true });
      }
      return;
    }
    if (UNIT.has(k) && nextValue) {
      claim(tokens, i, i + 1, 'address');
      components.push({ rank: 3, start: i, end: i + 1, text: `${t.surface} ${nextValue.surface}`, unit: true });
      return;
    }
    if (k === 'BLOK') {
      const letter = previous && !previous.owner && previous.segment === t.segment && previous.key.length <= 2 ? previous : null;
      if (letter) {
        claim(tokens, i - 1, i, 'address');
        components.push({ rank: 2, start: i - 1, end: i, text: `${letter.surface} ${t.surface}` });
      } else if (nextValue) {
        claim(tokens, i, i + 1, 'address');
        components.push({ rank: 2, start: i, end: i + 1, text: `${t.surface} ${nextValue.surface}` });
      }
    }
  });
}

// Sokak/cadde/bina adı için geriye doğru kelime toplar.
function nameStart(tokens, i, geo, { max }) {
  const anchor = tokens[i];
  let start = i;
  while (start > 0 && i - start < max) {
    const t = prevFree(tokens, start - 1, anchor.segment);
    if (!t || isAnchorKey(t.key) || TITLES.has(t.key) || t.surface === '/') break;
    if (CLINIC_CORE.has(t.key)) break;
    if (isNumber(t)) {
      // "917 sok" → yalnızca numara; "100. Yıl", "15 Temmuz" → adın parçası.
      if (start === i) return start - 1;
      return /^\d{1,3}\.?$/.test(t.surface) ? start - 1 : start;
    }
    // "Keçiören / Ankara Apt." → eğik çizgiyle yazılmış il, bina adı değildir.
    if (start === i && geo.isCity(start - 1) && (tokens[start - 2]?.surface === '/' || (APT.has(anchor.key) && geo.isDistrict(start - 2)))) break;
    // İlk kelimeden sonra gelen il/ilçe adı sokağın parçası değildir.
    if (start < i && (geo.isCity(start - 1) || geo.isDistrict(start - 1)) && !HONORIFICS.has(tokens[start].key)) break;
    start -= 1;
  }
  return start;
}

function findStreets(tokens, geo, components, people) {
  tokens.forEach((anchor, i) => {
    if (anchor.owner) return;
    const k = anchor.key;
    let rank = 0;
    let suffix = '';
    if (CAD.has(k)) { rank = 1; suffix = 'CAD.'; }
    else if (SOK.has(k)) { rank = 1; suffix = 'SOK.'; }
    else if (BULVAR.has(k)) { rank = 1; suffix = /^(BLV|BULV|BLVR)$/.test(k) ? 'BULVARI' : anchor.surface; }
    else if (ROAD.has(k)) { rank = 1; suffix = anchor.surface; }
    else if (APT.has(k)) { rank = 2; suffix = 'APT.'; }
    else if (BUILDING.has(k) || (k === 'MERKEZI' && /^(IS|TICARET|ALISVERIS|PLAZA)$/.test(tokens[i - 1]?.key || ''))) { rank = 2; suffix = anchor.surface; }
    else return;
    const max = rank === 2 ? 3 : 6;
    let start = nameStart(tokens, i, geo, { max });
    // Noktalama yoksa alıcı adı sokak adına yapışmış olabilir.
    if (!people.found && !HONORIFICS.has(tokens[start + 1]?.key)) {
      const head = i - start >= 3 ? personAt(tokens, start, geo) : null;
      if (head && head.end < i - 1 && !HONORIFICS.has(tokens[head.end].key) && !HONORIFICS.has(tokens[head.end + 1].key)) {
        claim(tokens, head.start, head.end, 'recipient');
        people.found = head;
        start = head.end + 1;
      }
    }
    claim(tokens, start, i, 'address');
    components.push({ rank, start, end: i, suffix, name: tokens.slice(start, i) });
  });
}

// start konumunda "Ad [Ad] Soyad" (veya unvanlı) kişi adı.
function personAt(tokens, start, geo) {
  const first = tokens[start];
  if (!first || first.owner || !isWord(first)) return null;
  const free = (i) => {
    const t = tokens[i];
    return t && !t.owner && t.segment === first.segment && isWord(t) && !isAnchorKey(t.key) && !CLINIC_CORE.has(t.key) && !CLINIC_EXTRA.has(t.key) && !t.key.startsWith('DENT');
  };
  let i = start;
  // "Diş Hekimi Ad Soyad": iki sözcüklü unvan.
  if (first.key === 'DIS' && /^(HEKIM|HEKIMI|TABIBI)$/.test(tokens[i + 1]?.key || '') && !tokens[i + 1].owner) i += 2;
  else while (TITLES.has(tokens[i]?.key) && free(i)) i += 1;
  const titled = i > start;
  if (!free(i) || (!titled && !FIRST_NAMES.has(tokens[i].key))) return null;
  if (!titled && (geo.isCity(i) || geo.isDistrict(i)) && !free(i + 1)) return null;
  let end = i;
  while (end - i < 2 && !(end > i && COMMON_SURNAMES.has(tokens[end].key)) && free(end + 1) && FIRST_NAMES.has(tokens[end + 1].key) && !geo.isCity(end + 1)) end += 1;
  // Ad listesinde olmayan soyad. İl/ilçe adı yalnızca tek adın ardından soyad sayılır.
  const last = tokens[end + 1];
  if (!(end > i && COMMON_SURNAMES.has(tokens[end].key)) && free(end + 1) && !TITLES.has(last.key) && !NAME_PREFIXES.has(last.key)
    && (end === i ? !geo.isCity(end + 1) || FIRST_NAMES.has(last.key) : !geo.isCity(end + 1) && (!geo.isDistrict(end + 1) || COMMON_SURNAMES.has(last.key)))) end += 1;
  return end > i || titled ? { start, end, titled } : null;
}

function segmentGroups(tokens) {
  const groups = new Map();
  tokens.forEach((t) => {
    if (!groups.has(t.segment)) groups.set(t.segment, []);
    groups.get(t.segment).push(t);
  });
  return [...groups.values()];
}

function findClinics(tokens, geo) {
  const clinics = [];
  const pending = [];
  segmentGroups(tokens).forEach((group) => {
    group.forEach((t) => {
      if (t.owner === 'clinic') return;
      const isCore = CLINIC_CORE.has(t.key)
        || (t.key === 'MERKEZI' && tokens[t.index - 1]?.key === 'SAGLIGI')
        || (t.key === 'DENT' && group.at(-1) === t);
      const isSoft = CLINIC_SOFT.has(t.key);
      if ((!isCore && !isSoft) || t.owner) return;
      const ok = (i) => {
        const x = tokens[i];
        return x && x.segment === t.segment && (!x.owner || (x.owner === 'address' && APT.has(x.key)));
      };
      let end = t.index;
      while (ok(end + 1) && (CLINIC_CORE.has(tokens[end + 1].key) || CLINIC_EXTRA.has(tokens[end + 1].key))) end += 1;
      let start = t.index;
      while (ok(start - 1) && (CLINIC_CORE.has(tokens[start - 1].key) || CLINIC_EXTRA.has(tokens[start - 1].key))) start -= 1;
      // Marka/kişi kelimeleri: numara, adres eki, il veya ilçeye kadar.
      let head = start;
      while (ok(head - 1) && start - head < 7) {
        const x = tokens[head - 1];
        const personal = FIRST_NAMES.has(x.key) || COMMON_SURNAMES.has(x.key);
        if (!isWord(x) || isAnchorKey(x.key) || (!personal && (geo.isCity(head - 1) || geo.isDistrict(head - 1)))) break;
        head -= 1;
      }
      claim(tokens, start, end, 'clinic');
      const span = { start, end };
      clinics.push(span);
      if (head < start) pending.push({ span, head });
    });
  });
  return { clinics, pending };
}

// Klinik adının önündeki kelimeleri alıcı ile klinik arasında paylaştırır.
function resolveClinicPrefixes(tokens, geo, pending, people) {
  pending.forEach(({ span, head }) => {
    let from = head;
    while (from < span.start && tokens[from].owner) from += 1;
    if (from >= span.start) return;
    const person = personAt(tokens, from, geo);
    const group = tokens.filter((t) => t.segment === tokens[span.start].segment);
    const ownLine = group[0].index === head && group.at(-1).index === span.end
      && tokens.some((t) => t.segment !== group[0].segment);
    if (person && !people.found && !(ownLine && hasOtherPerson(tokens, geo, group[0].segment))) {
      claim(tokens, person.start, person.end, 'recipient');
      people.found = person;
      from = person.end + 1;
      // Unvanlı addan sonra yalnızca "Kliniği" kalıyorsa klinik adı kişinin adını da taşır.
      if (person.titled && from >= span.start && tokens.slice(span.start, span.end + 1).every((t) => /^(KLINIK|KLINIGI|MUAYENEHANE|MUAYENEHANESI)$/.test(t.key))) span.start = person.start;
      if (from >= span.start) return;
    }
    claim(tokens, from, span.start - 1, 'clinic');
    span.start = from;
  });
}

function hasOtherPerson(tokens, geo, segment) {
  return tokens.some((t) => t.segment !== segment && !t.owner && personAt(tokens, t.index, geo));
}

function findRecipient(tokens, geo, people) {
  if (people.found) return;
  const candidates = [];
  tokens.forEach((t, i) => {
    if (t.owner || !isWord(t)) return;
    const person = personAt(tokens, i, geo);
    if (person) {
      const lineStart = i === 0 || tokens[i - 1].segment !== t.segment || Boolean(tokens[i - 1].owner);
      candidates.push({ ...person, score: (person.titled ? 100 : 50) + (lineStart ? 10 : 0) - (geo.isCity(i) || geo.isDistrict(i) ? 15 : 0) });
    }
  });
  if (!candidates.length) {
    // İsim listesinde olmayan ad: yan yana 2-4 sahipsiz, coğrafi olmayan kelime.
    let i = 0;
    while (i < tokens.length) {
      const ok = (j) => {
        const x = tokens[j];
        return x && !x.owner && isWord(x) && x.segment === tokens[i].segment && !isAnchorKey(x.key) && !CLINIC_EXTRA.has(x.key) && !geo.isCity(j) && !geo.isDistrict(j);
      };
      if (!ok(i)) { i += 1; continue; }
      let end = i;
      while (ok(end + 1)) end += 1;
      const length = end - i + 1;
      const whole = tokens.filter((x) => x.segment === tokens[i].segment).length === length;
      if (length >= 2 && length <= 4) candidates.push({ start: i, end, score: (whole ? 20 : 10) - i / 1000 });
      i = end + 1;
    }
  }
  if (!candidates.length) {
    // Tek kelimelik ad: yalnızca kendi satırında duran, coğrafi olmayan kelime.
    const single = tokens.find((x) => !x.owner && isWord(x) && !geo.isCity(x.index) && !geo.isDistrict(x.index)
      && !isAnchorKey(x.key) && tokens.filter((y) => y.segment === x.segment).length === 1 && FIRST_NAMES.has(x.key));
    if (single) candidates.push({ start: single.index, end: single.index, score: 1 });
  }
  const best = candidates.sort((a, b) => b.score - a.score || a.start - b.start)[0];
  if (best) {
    claim(tokens, best.start, best.end, 'recipient');
    people.found = best;
  }
}

function resolveGeography(tokens, geo, components) {
  const free = (m) => tokens.slice(m.start, m.end + 1).every((t) => !t.owner);
  const cities = geo.cities.filter(free);
  const districts = geo.districts.filter(free);
  const warnings = [];
  const cityIds = [...new Set(cities.map((m) => m.city))];
  const localityIn = components.filter((c) => c.suffix === 'MAH.' || KOY.has(tokens[c.end].key))
    .flatMap((c) => geo.localities.filter((m) => m.start === c.start && m.end === c.end - 1));

  let city = -1;
  let district = -1;
  let ambiguous = false;
  const pairs = districts.filter((d) => cityIds.includes(d.city));
  const pairKeys = [...new Set(pairs.map((d) => d.district))];
  if (pairKeys.length >= 1) {
    // Birden fazla uyumlu çift varsa metinde en sonda duran seçilir.
    const chosen = pairs.sort((a, b) => b.start - a.start)[0];
    district = chosen.district;
    city = chosen.city;
    ambiguous = pairKeys.length > 1 && cityIds.length > 1;
  } else if (cityIds.length) {
    city = cityIds.length === 1 ? cityIds[0] : cities.sort((a, b) => b.start - a.start)[0].city;
    ambiguous = cityIds.length > 1;
    if (districts.length) { warnings.push('il-ilçe ilişkisi uyuşmuyor'); }
  } else {
    const ids = [...new Set(districts.map((d) => d.district))];
    if (ids.length === 1) { district = ids[0]; city = districts[0].city; }
    else if (ids.length > 1) {
      // Aynı adlı ilçe birden fazla ilde: mahalle ayırt edebiliyorsa kullanılır.
      const narrowed = [...new Set(districts.filter((d) => localityIn.some((l) => l.district === d.district)).map((d) => d.district))];
      if (narrowed.length === 1) { district = narrowed[0]; city = districts.find((d) => d.district === district).city; }
      else { ambiguous = true; warnings.push('aynı ilçe adı birden fazla ilde'); }
    }
  }

  // İlçe yazılmadıysa: mahalle bu ilde tek bir ilçeye aitse tamamlanır.
  if (district < 0 && !districts.length && localityIn.length && city >= 0) {
    const ids = [...new Set(localityIn.filter((l) => l.city === city).map((l) => l.district))];
    if (ids.length === 1) district = ids[0];
  }
  if (city >= 0 && localityIn.length && !localityIn.some((l) => l.city === city)) warnings.push('mahalle/köy il ilişkisi uyuşmuyor');
  else if (district >= 0 && localityIn.length && !localityIn.some((l) => l.district === district)) warnings.push('mahalle/köy ilçe ilişkisi uyuşmuyor');

  [...cities, ...districts].forEach((m) => {
    if ((m.type === 'city' && m.city === city) || (m.type === 'district' && m.district === district)) claim(tokens, m.start, m.end, 'geo');
  });
  tokens.forEach((t, i) => {
    if (t.surface === '/' || t.surface === '-') t.owner = t.owner || 'geo';
    if (!t.owner && /^(IL|ILCE|ILI|ILCESI|SEHIR)$/.test(t.key) && (tokens[i + 1]?.owner === 'geo' || tokens[i - 1]?.owner === 'geo')) t.owner = 'geo';
  });
  return {
    city: city >= 0 ? cityName(city) : '',
    district: district >= 0 ? districtRow(district)[1] : '',
    ambiguous,
    mismatch: warnings.some((w) => w.includes('uyuşmuyor')),
    warnings
  };
}

// "Alıcı:", "Adres:" gibi alan etiketlerini işaretler.
function claimLabels(tokens, geo, people) {
  tokens.forEach((t, i) => {
    const labelled = /^(ALICI|ADSOYAD|ADRES|ADRESI|ADRESIM|KLINIK|FIRMA|GON|GONDEREN)$/.test(t.key);
    if (!labelled) return;
    const first = i === 0 || tokens[i - 1].line !== t.line;
    const hasColon = Boolean(people.raw[t.line]?.match(new RegExp(`${t.surface}\\s*:`, 'u')));
    if (!first && !hasColon) return;
    if (!hasColon && /^(KLINIK|FIRMA)$/.test(t.key)) return;
    t.owner = 'label';
    if (t.key === 'ALICI') {
      const person = personAt(tokens, i + 1, geo);
      let end = person?.end ?? i;
      if (!person) while (tokens[end + 1]?.line === t.line && isWord(tokens[end + 1]) && !isAnchorKey(tokens[end + 1].key)) end += 1;
      if (end > i) {
        claim(tokens, i + 1, end, 'recipient');
        people.found = { start: i + 1, end };
      }
    }
  });
}

function render(component) {
  if (component.text) return component.text;
  return [...component.name.map((t) => t.surface), component.suffix].join(' ');
}

function buildAddress(tokens, components) {
  const ordered = components.sort((a, b) => a.start - b.start).map((c) => ({ ...c, out: render(c), extra: [] }));
  // Sahipsiz kelimeler yanındaki bileşene bağlanır; hiçbir kelime atılmaz.
  const loose = [];
  tokens.forEach((t, i) => {
    if (t.owner) return;
    t.owner = 'address';
    const before = [...ordered].reverse().find((c) => c.end < i);
    if (before) before.extra.push(t);
    else loose.push(t);
  });
  if (!ordered.length) return loose.map((t) => t.surface + (t.comma ? ',' : '')).join(' ').replace(/,$/, '');
  ordered.sort((a, b) => a.rank - b.rank || a.start - b.start);
  const parts = ordered.map((c, index) => {
    const text = [c.out, ...c.extra.map((t) => t.surface)].join(' ');
    const lastToken = c.extra.at(-1) || tokens[c.end];
    const next = ordered[index + 1];
    const comma = lastToken.comma && next && !/\.$/.test(text) && !(c.unit && next.unit);
    return comma ? `${text},` : text;
  });
  return [...loose.map((t) => t.surface), ...parts].join(' ');
}

export function parseFields(text, { findPhones, formatPhone }) {
  const { tokens, phones } = tokenize(text, findPhones);
  const matches = scanGeography(tokens);
  const cover = (list) => {
    const indexes = new Set();
    list.forEach((m) => { for (let i = m.start; i <= m.end; i += 1) indexes.add(i); });
    return indexes;
  };
  const cityAt = cover(matches.cities);
  const districtAt = cover(matches.districts);
  const geo = { ...matches, isCity: (i) => cityAt.has(i), isDistrict: (i) => districtAt.has(i) };
  const people = { found: null, raw: text.split('\n') };
  const components = [];

  claimLabels(tokens, geo, people);
  findLocalities(tokens, geo, components);
  findUnits(tokens, components);
  // Açıkça ayrılmış alıcı (unvanlı ya da kendi parçasında) sokak aramasından önce alınır.
  segmentGroups(tokens).forEach((group) => {
    if (people.found) return;
    const person = group[0].owner ? null : personAt(tokens, group[0].index, geo);
    const titled = group.map((t) => (TITLES.has(t.key) ? personAt(tokens, t.index, geo) : null)).find(Boolean);
    const whole = person && person.end === group.at(-1).index ? person : null;
    const chosen = titled && !group.some((t) => CLINIC_CORE.has(t.key)) ? titled : whole;
    if (chosen) {
      claim(tokens, chosen.start, chosen.end, 'recipient');
      people.found = chosen;
    }
  });
  const clinic = findClinics(tokens, geo);
  findStreets(tokens, geo, components, people);
  resolveClinicPrefixes(tokens, geo, clinic.pending, people);
  findRecipient(tokens, geo, people);
  const location = resolveGeography(tokens, geo, components);
  const address = buildAddress(tokens, components);

  const join = (list) => list.map((t) => t.surface).join(' ');
  const recipient = tokens.filter((t) => t.owner === 'recipient');
  const clinicText = clinic.clinics
    .sort((a, b) => a.start - b.start)
    .map((span) => join(tokens.slice(span.start, span.end + 1)));
  return {
    recipient: join(recipient),
    address,
    clinic: [...new Set(clinicText)].join(' '),
    phone: [...new Set(phones.map(formatPhone))].join(' / '),
    ...location
  };
}

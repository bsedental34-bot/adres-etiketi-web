import { GEO_DATA } from './geo-data.js';

const FOLD_MAP = Object.freeze({Ç:'C',Ğ:'G',İ:'I',I:'I',Ö:'O',Ş:'S',Ü:'U',Â:'A',Î:'I',Û:'U'});
const LOCALITY_SUFFIXES = new Set(['MAH','MAHALLE','MAHALLESI','MH','KOY','KOYU']);
const STREET_SUFFIXES = new Set(['SOK','SOKAK','SK','CAD','CADDE','CADDESI','BULVAR','BULVARI','BLV','YOL','YOLU']);
const GENERIC_LOCALITY_NAMES = new Set(['YENI','MERKEZ','CAMI','CUMHURIYET','HURRIYET','ISTIKLAL','ZAFER','ESENTEPE','YENIMAHALLE']);
const COMMON_PERSON_GEO_KEYS = new Set(['FATIH','AYDIN','NILUFER','KORKUT','SERIK']);

export function foldGeoText(text) {
  return String(text ?? '')
    .toLocaleUpperCase('tr-TR')
    .replace(/[ÇĞİIÖŞÜÂÎÛ]/g,(char)=>FOLD_MAP[char]||char);
}

export function geoTokenKey(text) {
  return foldGeoText(text).replace(/[^A-Z0-9]/g,'');
}

export function whitespaceTokens(text) {
  const normalized=String(text ?? '')
    .replace(/([\p{L}])\s*\/\s*(?=[\p{L}])/gu,'$1 / ')
    .replace(/(\d)(mahalles[iıİI]|mahalle|mah|mh|soka[gğ][iıİI]|sokak|sok|sk|caddes[iıİI]|cadde|cad|bulvar[iıİI]|bulvar|blv)(?=\s|$|,|;|:|\.)/giu,'$1 $2')
    .replace(/\b(apt\.|apt|apartman\.|apartman|apartmanı\.|apartmanı)(?=no\s*:?\s*\d)/giu,'$1 ')
    .replace(/\r\n?/g,'\n').replace(/[\t\u00a0]+/g,' ').replace(/ +/g,' ').trim();
  if(!normalized)return[];
  const tokens=[];
  normalized.split('\n').forEach((line)=>{
    line.trim().split(' ').filter(Boolean).forEach((surface,index)=>{
      tokens.push({surface,start:tokens.length,end:tokens.length,key:geoTokenKey(surface),lineStart:index===0});
    });
  });
  return tokens;
}

function nameKeys(name) {
  return foldGeoText(name).split(/[^A-Z0-9]+/).filter(Boolean);
}

let indexes=null;
function buildIndexes() {
  if(indexes)return indexes;
  const cityLookup=new Map();
  const districtLookup=new Map();
  const localityLookup=new Map();
  const add=(map,entry)=>{
    if(!entry.keys.length)return;
    const first=entry.keys[0];
    if(!map.has(first))map.set(first,[]);
    map.get(first).push(entry);
  };
  GEO_DATA.cities.forEach((name,city)=>{
    add(cityLookup,{type:'city',city,name,keys:nameKeys(name)});
  });
  GEO_DATA.districts.forEach(([city,name],district)=>{
    add(districtLookup,{type:'district',city,district,name,keys:nameKeys(name)});
  });
  const addLocality=(kind,rows)=>{
    rows.forEach(([city,district,name],id)=>{
      const keys=nameKeys(name);
      if(!keys.length)return;
      add(localityLookup,{type:kind,city,district,id,name,keys});
    });
  };
  addLocality('neighborhood',GEO_DATA.neighborhoods);
  addLocality('village',GEO_DATA.villages);
  for(const list of [cityLookup,districtLookup,localityLookup]) {
    for(const entries of list.values())entries.sort((a,b)=>b.keys.length-a.keys.length||a.name.localeCompare(b.name,'tr-TR'));
  }
  indexes={cityLookup,districtLookup,localityLookup};
  return indexes;
}

function scan(tokens,lookup) {
  const matches=[];
  tokens.forEach((token,index)=>{
    if(!token.key)return;
    const candidates=lookup.get(token.key)||[];
    candidates.forEach((candidate)=>{
      if(index+candidate.keys.length>tokens.length)return;
      for(let part=0;part<candidate.keys.length;part+=1) {
        if(tokens[index+part].key!==candidate.keys[part])return;
      }
      matches.push({...candidate,start:index,end:index+candidate.keys.length-1,length:candidate.keys.length});
    });
  });
  return matches;
}

function unique(values){return [...new Set(values)]}
function explicitLocality(match,tokens) {
  const next=tokens[match.end+1]?.key||'';
  if(!LOCALITY_SUFFIXES.has(next))return false;
  const folded=foldGeoText(match.name);
  if(match.keys.length===1&&GENERIC_LOCALITY_NAMES.has(folded)&&match.length<2)return false;
  const previous=tokens[match.start-1];
  if(previous?.key&&/^[A-Z0-9]+$/.test(previous.key)) {
    const recipientAllowance=['DR','DT','DTH','AV','PROF','DOC','UZM'].includes(tokens[0]?.key)?3:2;
    if(match.start===1||match.start>recipientAllowance)return false;
  }
  return true;
}
function chooseCompatible(matches,selector) {
  const groups=new Map();
  matches.forEach((match)=>{
    const key=selector(match);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(match);
  });
  return groups;
}
function tokenRange(match){return {start:match.start,end:match.end}}
function isStreetProperName(match,tokens) {
  const next = tokens[match.end+1]?.key || '';
  return STREET_SUFFIXES.has(next) || LOCALITY_SUFFIXES.has(next);
}

export function analyzeGeography(text) {
  const tokens=whitespaceTokens(text);
  if(!tokens.length)return {tokens,city:'',district:'',cityIndex:-1,districtIndex:-1,ambiguous:false,mismatch:false,removeRanges:[],localities:[],warnings:[]};
  const {cityLookup,districtLookup,localityLookup}=buildIndexes();
  let cityMatches=scan(tokens,cityLookup).filter((match)=>!isStreetProperName(match,tokens));
  let districtMatches=scan(tokens,districtLookup).filter((match)=>!isStreetProperName(match,tokens));
  const localityMatches=scan(tokens,localityLookup).filter((match)=>explicitLocality(match,tokens));
  districtMatches=districtMatches.filter((match)=>{
    if(!(match.keys.length===1&&COMMON_PERSON_GEO_KEYS.has(match.keys[0])))return true;
    const next=tokens[match.end+1];
    const nextIsGeo=cityMatches.some((city)=>city.start===match.end+1)||districtMatches.some((district)=>district!==match&&district.start===match.end+1);
    const previousIsCompatibleCity=cityMatches.some((city)=>city.end===match.start-1&&city.city===match.city);
    if(next?.key&&!nextIsGeo&&!previousIsCompatibleCity)return false;
    return true;
  });
  cityMatches=cityMatches.filter((match)=>{
    if(!(match.keys.length===1&&COMMON_PERSON_GEO_KEYS.has(match.keys[0])))return true;
    const next=tokens[match.end+1];
    const nextIsCompatibleDistrict=districtMatches.some((district)=>district.start===match.end+1&&district.city===match.city);
    if(next?.key&&!nextIsCompatibleDistrict)return false;
    return true;
  });
  const hasSeparator=tokens.some((token)=>/^[,;|/]$/.test(token.surface)||/[,;|/]$/.test(token.surface));
  const hasAddressContext=tokens.some((token)=>LOCALITY_SUFFIXES.has(token.key)||['SOK','SOKAK','SK','CAD','CADDE','CADDESI','BULVAR','BULVARI','BLV','NO','NUMARA','KAT','DAIRE','APT','APARTMAN','BLOK'].includes(token.key)||/^\d+$/.test(token.key));
  const allAlpha=tokens.every((token)=>!token.key||/^[A-Z]+$/.test(token.key));
  const hasCompatiblePair=cityMatches.some((city)=>districtMatches.some((district)=>district.city===city.city));
  const shortPersonLike=tokens.length>=2&&tokens.length<=5&&allAlpha&&!hasSeparator&&!hasAddressContext;
  if(shortPersonLike&&!hasCompatiblePair) {
    cityMatches=[];
    districtMatches=[];
  }
  const warnings=[];

  const directCityIds=unique(cityMatches.map((match)=>match.city));
  let cityIndex=directCityIds.length===1?directCityIds[0]:-1;
  let ambiguous=directCityIds.length>1;
  const ambiguitySources=[];
  if(ambiguous){warnings.push('birden fazla il adı');ambiguitySources.push('city')}

  let districtCandidates=districtMatches;
  if(cityIndex>=0) {
    const compatible=districtMatches.filter((match)=>match.city===cityIndex);
    if(!compatible.length&&districtMatches.length)warnings.push('il-ilçe ilişkisi uyuşmuyor');
    districtCandidates=compatible;
  }else{
    const byDistrict=chooseCompatible(districtMatches,(match)=>`${match.city}:${match.district}`);
    if(byDistrict.size>1) {
      const names=unique(districtMatches.map((match)=>match.name));
      if(names.length===1&&unique(districtMatches.map((match)=>match.city)).length>1)warnings.push('aynı ilçe adı birden fazla ilde');
    }
  }
  const districtIds=unique(districtCandidates.map((match)=>`${match.city}:${match.district}`));
  let districtIndex=-1;
  if(districtIds.length===1) {
    const chosen=districtCandidates.find((match)=>`${match.city}:${match.district}`===districtIds[0]);
    districtIndex=chosen.district;
    if(cityIndex<0)cityIndex=chosen.city;
  }else if(districtIds.length>1){ambiguous=true;ambiguitySources.push('district')}

  let localityCandidates=localityMatches;
  if(cityIndex>=0) {
    const beforeCityFilter=localityCandidates;
    const cityCompatible=beforeCityFilter.filter((match)=>match.city===cityIndex);
    if(beforeCityFilter.length&&!cityCompatible.length)warnings.push('mahalle/köy il ilişkisi uyuşmuyor');
    localityCandidates=cityCompatible;
  }
  if(districtIndex>=0) {
    const compatible=localityCandidates.filter((match)=>match.district===districtIndex);
    if(localityCandidates.length&&!compatible.length)warnings.push('mahalle/köy ilçe ilişkisi uyuşmuyor');
    localityCandidates=compatible.length?compatible:localityCandidates;
  }
  if(cityIndex<0&&localityCandidates.length) {
    const cities=unique(localityCandidates.map((match)=>match.city));
    if(cities.length===1)cityIndex=cities[0];
    else if(cities.length>1){ambiguous=true;ambiguitySources.push('locality')}
  }
  if(districtIndex<0&&localityCandidates.length) {
    if(cityIndex>=0)localityCandidates=localityCandidates.filter((match)=>match.city===cityIndex);
    const districts=unique(localityCandidates.map((match)=>`${match.city}:${match.district}`));
    if(districts.length===1) {
      const chosen=localityCandidates[0];districtIndex=chosen.district;
      if(cityIndex<0)cityIndex=chosen.city;
    }
  }

  if(cityIndex>=0&&districtIndex>=0) {
    const district=GEO_DATA.districts[districtIndex];
    if(district&&district[0]!==cityIndex)warnings.push('il-ilçe ilişkisi uyuşmuyor');
  }
  const mismatch=warnings.some((warning)=>warning.includes('uyuşmuyor'));
  const usedCityMatches=cityIndex>=0?cityMatches.filter((match)=>match.city===cityIndex):[];
  const usedDistrictMatches=districtIndex>=0?districtMatches.filter((match)=>match.city===cityIndex&&match.district===districtIndex):[];
  const removeRanges=[...usedCityMatches,...usedDistrictMatches].map(tokenRange);
  return {
    tokens,
    city:cityIndex>=0?GEO_DATA.cities[cityIndex]:'',
    district:districtIndex>=0?GEO_DATA.districts[districtIndex][1]:'',
    cityIndex,
    districtIndex,
    ambiguous,
    ambiguitySources,
    mismatch,
    removeRanges,
    localities:localityCandidates,
    allLocalityMatches:localityMatches,
    warnings:unique(warnings)
  };
}

export function scanGeography(tokens) {
  const {cityLookup,districtLookup,localityLookup}=buildIndexes();
  return {cities:scan(tokens,cityLookup),districts:scan(tokens,districtLookup),localities:scan(tokens,localityLookup)};
}
export const cityName=(index)=>GEO_DATA.cities[index];
export const districtRow=(index)=>GEO_DATA.districts[index];

export function removeTokenRanges(text,ranges) {
  const tokens=whitespaceTokens(text);
  if(!tokens.length)return '';
  const remove=new Set();
  (ranges||[]).forEach((range)=>{for(let index=range.start;index<=range.end;index+=1)remove.add(index)});
  tokens.forEach((token,index)=>{
    if(token.surface==='/'&&(remove.has(index-1)||remove.has(index+1)))remove.add(index);
  });
  return tokens.filter((_,index)=>!remove.has(index)).map((token)=>token.surface).join(' ').replace(/\s+/g,' ').trim();
}

export function geographyMetadata() {
  return {...GEO_DATA.meta};
}

export function geographicalCounts() {
  return {...GEO_DATA.meta.counts};
}

export function validateDistrictCity(cityName,districtName) {
  const cityKey=geoTokenKey(cityName);
  const districtKey=geoTokenKey(districtName);
  const cityIndex=GEO_DATA.cities.findIndex((name)=>geoTokenKey(name)===cityKey);
  if(cityIndex<0)return {valid:false,reason:'il bulunamadı'};
  const districts=GEO_DATA.districts.map(([city,name],index)=>({city,name,index})).filter((row)=>row.city===cityIndex);
  const found=districts.find((row)=>geoTokenKey(row.name)===districtKey);
  return found?{valid:true,cityIndex,districtIndex:found.index}:{valid:false,reason:'ilçe bu ilde bulunamadı'};
}


export function allCities() {
  return [...GEO_DATA.cities];
}

import { LABEL_LAYOUT, formatSenderLine, getOutputLines } from './labels.js';

const encoder = new TextEncoder();
const FONT_KEY = '{7A2E5C91-4F7E-4A4D-9A38-5F0B8D31A2C6}';
function xmlEscape(value) {
  const xmlSafe = Array.from(String(value)).filter((char) => {
    const code = char.charCodeAt(0);
    return code >= 32 || code === 9 || code === 10 || code === 13;
  }).join('');
  return xmlSafe.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
}
function makeCrcTable() {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
}
const crcTable = makeCrcTable();
function crc32(bytes) {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) crc = crcTable[(crc ^ bytes[index]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function concatBytes(parts) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  parts.forEach((part) => { output.set(part, offset); offset += part.length; });
  return output;
}
function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const time = 0;
  const date = ((2024 - 1980) << 9) | (1 << 5) | 1;
  entries.forEach((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true); local.setUint16(10, time, true); local.setUint16(12, date, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    localParts.push(new Uint8Array(local.buffer), nameBytes, data);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true); central.setUint16(4, 20, true); central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true); central.setUint16(10, 0, true); central.setUint16(12, time, true); central.setUint16(14, date, true);
    central.setUint32(16, crc, true); central.setUint32(20, data.length, true); central.setUint32(24, data.length, true);
    central.setUint16(28, nameBytes.length, true); central.setUint32(42, offset, true);
    centralParts.push(new Uint8Array(central.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  });
  const centralOffset = offset;
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, centralOffset, true);
  return concatBytes([...localParts, ...centralParts, new Uint8Array(end.buffer)]);
}
const zipEntry = (name, data) => ({ name, data: typeof data === 'string' ? encoder.encode(data) : data });
const mmToTwips = (mm) => Math.round((mm / 25.4) * 1440);
const lineTwips = Math.round(LABEL_LAYOUT.lineHeightPt * 20);

function paragraphXml(text, options = {}) {
  const keepNext = options.keepNext ? '<w:keepNext/>' : '';
  const fontName = xmlEscape(LABEL_LAYOUT.fontFamily);
  return `<w:p><w:pPr>${keepNext}<w:keepLines/><w:spacing w:before="0" w:after="0" w:line="${lineTwips}" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="${fontName}" w:hAnsi="${fontName}" w:eastAsia="${fontName}" w:cs="${fontName}"/><w:kern w:val="0"/><w:sz w:val="${LABEL_LAYOUT.fontSizePt * 2}"/><w:szCs w:val="${LABEL_LAYOUT.fontSizePt * 2}"/></w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
}
function emptyParagraphXml() {
  return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${lineTwips}" w:lineRule="exact"/></w:pPr></w:p>`;
}
function labelXml(address) {
  const lines = [formatSenderLine(), '', ...getOutputLines(address), ''];
  return lines.map((line, index) => paragraphXml(line, { keepNext: index < lines.length - 1 })).join('');
}
function cellXml(address, width) {
  const content = address ? labelXml(address) : emptyParagraphXml();
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vAlign w:val="top"/><w:tcMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tcMar></w:tcPr>${content}</w:tc>`;
}
function rowXml(row, widths) {
  const left = row.cells[0];
  const right = row.cells[1];
  return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellXml(left?.address, widths[0])}${cellXml(null, widths[1])}${cellXml(right?.address, widths[2])}</w:tr>`;
}
function pageTableXml(page, widths) {
  const grid = widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('');
  const rows = page.rows.map((row) => rowXml(row, widths)).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a,b)=>a+b,0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows}</w:tbl>`;
}
function pageBreakXml() {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}
function obfuscateFont(fontBytes, fontKey) {
  const hex = String(fontKey).replace(/[{}-]/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error('DOCX yazı tipi obfuscation anahtarı geçersiz');
  const key = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) key[15 - index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  const output = new Uint8Array(fontBytes);
  for (let index = 0; index < 32 && index < output.length; index += 1) output[index] ^= key[index % 16];
  return output;
}

export function createDocxFile(addresses, options = {}) {
  if (!(options.fontBytes instanceof Uint8Array) || options.fontBytes.length < 1024) throw new Error('DOCX için gömülecek Archivo Black yazı tipi yüklenemedi');
  const pages = options.pages || [];
  const widths = [mmToTwips(LABEL_LAYOUT.labelWidth), mmToTwips(LABEL_LAYOUT.columnGap), mmToTwips(LABEL_LAYOUT.labelWidth)];
  const body = pages.map((page, index) => pageTableXml(page, widths) + (index < pages.length - 1 ? pageBreakXml() : '')).join('');
  const margin = mmToTwips(LABEL_LAYOUT.margin);
  const fontName = xmlEscape(LABEL_LAYOUT.fontFamily);
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:wpi="http://schemas.microsoft.com/office/word/2010/wordprocessingInk" xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" mc:Ignorable="w14 wp14"><w:body>${body}<w:sectPr><w:pgSz w:w="${mmToTwips(210)}" w:h="${mmToTwips(297)}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdFontTable" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/></Relationships>`;
  const fontTable = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:font w:name="${fontName}"><w:family w:val="swiss"/><w:pitch w:val="variable"/><w:charset w:val="00"/><w:embedRegular r:id="rIdArchivoBlackRegular" w:fontKey="${FONT_KEY}"/></w:font></w:fonts>`;
  const fontTableRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdArchivoBlackRegular" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/ArchivoBlack-Regular.odttf"/></Relationships>`;
  const embeddedFont = obfuscateFont(options.fontBytes, FONT_KEY);
  const zipBytes = createZip([
    zipEntry('[Content_Types].xml', contentTypes),
    zipEntry('_rels/.rels', rels),
    zipEntry('word/document.xml', documentXml),
    zipEntry('word/_rels/document.xml.rels', documentRels),
    zipEntry('word/fontTable.xml', fontTable),
    zipEntry('word/_rels/fontTable.xml.rels', fontTableRels),
    zipEntry('word/fonts/ArchivoBlack-Regular.odttf', embeddedFont)
  ]);
  return { documentXml, fontTable, fontKey: FONT_KEY, blob: new Blob([zipBytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }) };
}

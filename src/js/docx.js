import {
  LABEL_LAYOUT,
  clampOffset,
  formatSenderLine
} from './labels.js';

const encoder = new TextEncoder();

function xmlEscape(value) {
  return String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
}

function makeCrcTable() {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
}

const crcTable = makeCrcTable();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = crcTable[(crc ^ bytes[index]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime() {
  return {
    time: 0,
    date: ((2024 - 1980) << 9) | (1 << 5) | 1
  };
}

function concatBytes(parts) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  parts.forEach((part) => {
    output.set(part, offset);
    offset += part.length;
  });
  return output;
}

function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { time, date } = dosDateTime();

  entries.forEach((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    localParts.push(new Uint8Array(local.buffer), nameBytes, data);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, 0, true);
    central.setUint16(12, time, true);
    central.setUint16(14, date, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, data.length, true);
    central.setUint32(24, data.length, true);
    central.setUint16(28, nameBytes.length, true);
    central.setUint16(30, 0, true);
    central.setUint16(32, 0, true);
    central.setUint16(34, 0, true);
    central.setUint16(36, 0, true);
    central.setUint32(42, offset, true);
    centralParts.push(new Uint8Array(central.buffer), nameBytes);

    offset += 30 + nameBytes.length + data.length;
  });

  const centralOffset = offset;
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(4, 0, true);
  end.setUint16(6, 0, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralOffset, true);
  end.setUint16(20, 0, true);

  return concatBytes([...localParts, ...centralParts, new Uint8Array(end.buffer)]);
}

function zipEntry(name, text) {
  return { name, data: encoder.encode(text) };
}

function mmToTwips(mm) {
  return Math.round((mm / 25.4) * 1440);
}

function paragraphXml(text, options = {}) {
  const before = options.before ?? 0;
  const line = options.line ?? 358;
  const fontSize = options.fontSize ?? 32;
  const escaped = xmlEscape(text);
  return `<w:p><w:pPr><w:spacing w:before="${before}" w:after="0" w:line="${line}" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial Black" w:hAnsi="Arial Black" w:eastAsia="Arial Black" w:cs="Arial Black"/><w:b/><w:sz w:val="${fontSize}"/><w:szCs w:val="${fontSize}"/></w:rPr><w:t xml:space="preserve">${escaped}</w:t></w:r></w:p>`;
}

function emptyCellXml() {
  return `<w:tc><w:tcPr><w:tcW w:w="${mmToTwips(LABEL_LAYOUT.labelWidth)}" w:type="dxa"/><w:tcMar><w:top w:w="283" w:type="dxa"/><w:start w:w="283" w:type="dxa"/><w:left w:w="283" w:type="dxa"/><w:bottom w:w="283" w:type="dxa"/><w:end w:w="283" w:type="dxa"/><w:right w:w="283" w:type="dxa"/></w:tcMar></w:tcPr>${paragraphXml('')}</w:tc>`;
}

function footerTextCellXml(text, widthMm) {
  return `<w:tc><w:tcPr><w:tcW w:w="${mmToTwips(widthMm)}" w:type="dxa"/><w:vAlign w:val="center"/><w:tcMar><w:top w:w="0" w:type="dxa"/><w:start w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:end w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tcMar></w:tcPr>${paragraphXml(text, { fontSize: 32, line: 320 })}</w:tc>`;
}

function footerBoxCellXml() {
  const border = '<w:top w:val="single" w:sz="10" w:color="000000"/><w:start w:val="single" w:sz="10" w:color="000000"/><w:left w:val="single" w:sz="10" w:color="000000"/><w:bottom w:val="single" w:sz="10" w:color="000000"/><w:end w:val="single" w:sz="10" w:color="000000"/><w:right w:val="single" w:sz="10" w:color="000000"/>';
  return `<w:tc><w:tcPr><w:tcW w:w="${mmToTwips(6)}" w:type="dxa"/><w:tcBorders>${border}</w:tcBorders><w:vAlign w:val="center"/><w:tcMar><w:top w:w="0" w:type="dxa"/><w:start w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:end w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tcMar></w:tcPr>${paragraphXml('', { fontSize: 2, line: 20 })}</w:tc>`;
}

function footerSpacerCellXml(widthMm) {
  return `<w:tc><w:tcPr><w:tcW w:w="${mmToTwips(widthMm)}" w:type="dxa"/><w:tcMar><w:top w:w="0" w:type="dxa"/><w:start w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:end w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tcMar></w:tcPr>${paragraphXml('', { fontSize: 2, line: 20 })}</w:tc>`;
}

function footerTableXml() {
  const widths = [14, 6, 15, 14, 6];
  const borderNil = '<w:top w:val="nil"/><w:start w:val="nil"/><w:bottom w:val="nil"/><w:end w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>';
  const grid = widths.map((width) => `<w:gridCol w:w="${mmToTwips(width)}"/>`).join('');
  const cells = [
    footerTextCellXml('P.Ö', widths[0]),
    footerBoxCellXml(),
    footerSpacerCellXml(widths[2]),
    footerTextCellXml('Ü.A', widths[3]),
    footerBoxCellXml()
  ].join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${mmToTwips(widths.reduce((total, width) => total + width, 0))}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${borderNil}</w:tblBorders><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:start w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:end w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid><w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${mmToTwips(6)}" w:hRule="atLeast"/></w:trPr>${cells}</w:tr></w:tbl>`;
}

function labelCellXml(address, options = {}) {
  if (!address) return emptyCellXml();

  const paragraphs = [
    paragraphXml(formatSenderLine(options.senderName)),
    paragraphXml(''),
    ...(address.lines || []).map((line) => paragraphXml(line))
  ];
  return `<w:tc><w:tcPr><w:tcW w:w="${mmToTwips(LABEL_LAYOUT.labelWidth)}" w:type="dxa"/><w:vAlign w:val="top"/><w:tcMar><w:top w:w="283" w:type="dxa"/><w:start w:w="283" w:type="dxa"/><w:left w:w="283" w:type="dxa"/><w:bottom w:w="283" w:type="dxa"/><w:end w:w="283" w:type="dxa"/><w:right w:w="283" w:type="dxa"/></w:tcMar></w:tcPr>${paragraphs.join('')}${footerTableXml()}${paragraphXml('', { fontSize: 2, line: 20 })}</w:tc>`;
}

function tableXml(addresses, options = {}) {
  const rows = [];
  for (let index = 0; index < addresses.length; index += LABEL_LAYOUT.columns) {
    const cells = [];
    for (let column = 0; column < LABEL_LAYOUT.columns; column += 1) {
      cells.push(labelCellXml(addresses[index + column], options));
    }
    rows.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join('')}</w:tr>`);
  }
  const borderNil = '<w:top w:val="nil"/><w:start w:val="nil"/><w:bottom w:val="nil"/><w:end w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/>';
  return `<w:tbl><w:tblPr><w:tblW w:w="${mmToTwips(100) * 2}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${borderNil}</w:tblBorders><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:start w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:end w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="${mmToTwips(100)}"/><w:gridCol w:w="${mmToTwips(100)}"/></w:tblGrid>${rows.join('')}</w:tbl>`;
}

export function createDocxFile(addresses, options = {}) {
  const body = tableXml(addresses, options);
  const offsetX = clampOffset(options.offsetX);
  const offsetY = clampOffset(options.offsetY);
  const marginTop = mmToTwips(LABEL_LAYOUT.margin + offsetY);
  const marginRight = mmToTwips(LABEL_LAYOUT.margin - offsetX);
  const marginBottom = mmToTwips(LABEL_LAYOUT.margin - offsetY);
  const marginLeft = mmToTwips(LABEL_LAYOUT.margin + offsetX);
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:wpi="http://schemas.microsoft.com/office/word/2010/wordprocessingInk" xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" mc:Ignorable="w14 wp14"><w:body>${body}<w:sectPr><w:pgSz w:w="${mmToTwips(210)}" w:h="${mmToTwips(297)}"/><w:pgMar w:top="${marginTop}" w:right="${marginRight}" w:bottom="${marginBottom}" w:left="${marginLeft}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

  const zipBytes = createZip([
    zipEntry('[Content_Types].xml', contentTypes),
    zipEntry('_rels/.rels', rels),
    zipEntry('word/document.xml', documentXml)
  ]);

  return {
    documentXml,
    blob: new Blob([zipBytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
  };
}

import {
  LABEL_LAYOUT,
  createDynamicPrintPages,
  getPrintableHeight,
  formatSenderLine,
  formatShipmentLine
} from './labels.js';
import { createDocxFile } from './docx.js';

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export function createWordFile(addresses, options = {}) {
  return createDocxFile(addresses, options);
}

function bytesFromAscii(text) {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index) & 255;
  return bytes;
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

function dataUrlToBytes(dataUrl) {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function splitMeasuredWord(ctx, word, maxWidth) {
  const parts = [];
  let current = '';
  for (const char of word) {
    const candidate = current + char;
    if (current && ctx.measureText(candidate).width > maxWidth) {
      parts.push(current);
      current = char;
    } else {
      current = candidate;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function wrapMeasuredLines(ctx, lines, maxWidth) {
  const output = [];
  lines.forEach((line) => {
    const words = String(line).split(/\s+/).filter(Boolean);
    let current = '';
    words.forEach((originalWord) => {
      const wordsToUse = ctx.measureText(originalWord).width > maxWidth
        ? splitMeasuredWord(ctx, originalWord, maxWidth)
        : [originalWord];
      wordsToUse.forEach((word) => {
        const candidate = current ? `${current} ${word}` : word;
        if (!current || ctx.measureText(candidate).width <= maxWidth) {
          current = candidate;
        } else {
          output.push(current);
          current = word;
        }
      });
    });
    if (current) output.push(current);
    if (!words.length) output.push('');
  });
  return output;
}

function ellipsize(ctx, text, maxWidth) {
  let output = text;
  while (output.length > 0 && ctx.measureText(`${output}…`).width > maxWidth) {
    output = output.slice(0, -1);
  }
  return `${output}…`;
}

function drawCheckLine(ctx, x, baseline, fontPx) {
  ctx.fillStyle = '#000';
  let cursor = x;
  const boxSize = fontPx * 0.82;
  const drawBox = () => {
    ctx.lineWidth = Math.max(1.6, fontPx * 0.055);
    ctx.strokeStyle = '#000';
    ctx.strokeRect(cursor, baseline - boxSize * 0.82, boxSize, boxSize);
    cursor += boxSize + fontPx * 0.28;
  };
  ctx.fillText('P.Ö', cursor, baseline);
  cursor += ctx.measureText('P.Ö').width + fontPx * 0.28;
  drawBox();
  ctx.fillText('/', cursor, baseline);
  cursor += ctx.measureText('/').width + fontPx * 0.45;
  ctx.fillText('Ü.A', cursor, baseline);
  cursor += ctx.measureText('Ü.A').width + fontPx * 0.28;
  drawBox();
}

function drawCutFrame(ctx, x, y, width, height) {
  ctx.save();
  ctx.strokeStyle = '#777';
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(x, y, width, height);
  ctx.restore();
}

function measureLabel(ctx, address, scale, layout, options = {}) {
  const fontPx = (layout.fontSizePt / 72) * 25.4 * scale;
  const lineHeight = fontPx * 1.12;
  const smallFontPx = fontPx * 0.62;
  const smallLineHeight = smallFontPx * 1.15;
  const padding = layout.padding * scale;
  const innerWidth = (layout.labelWidth - layout.padding * 2) * scale;
  const wrapped = wrapMeasuredLines(ctx, address.lines || [], innerWidth);
  const detailLines = String(options.senderDetail || '').trim() ? 1 : 0;
  const shipmentLines = formatShipmentLine(options) ? 1 : 0;
  const contentHeight = padding * 2
    + lineHeight * (1 + wrapped.length + 1)
    + smallLineHeight * (detailLines + shipmentLines)
    + lineHeight * 0.35;
  const printableHeightPx = getPrintableHeight(options) * scale;
  const heightPx = Math.max(layout.minLabelHeight * scale, contentHeight);
  return {
    address,
    wrapped,
    height: Math.min(printableHeightPx, heightPx) / scale,
    overflowHeight: heightPx > printableHeightPx
  };
}

function drawLabel(ctx, item, x, y, height, scale, layout, options = {}) {
  const width = layout.labelWidth * scale;
  const padding = layout.padding * scale;
  const innerX = x + padding;
  const innerWidth = (layout.labelWidth - layout.padding * 2) * scale;
  const fontPx = (layout.fontSizePt / 72) * 25.4 * scale;
  const lineHeight = fontPx * 1.12;
  const smallFontPx = fontPx * 0.62;
  const smallLineHeight = smallFontPx * 1.15;

  if (options.cutLines) drawCutFrame(ctx, x, y, width, height);

  ctx.font = `${fontPx}px "Arial Black", Arial, sans-serif`;
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';

  let cursor = y + padding + fontPx;
  ctx.fillText(formatSenderLine(options.senderName), innerX, cursor, innerWidth);
  cursor += lineHeight * 0.86;

  const senderDetail = String(options.senderDetail || '').trim();
  if (senderDetail) {
    ctx.font = `${smallFontPx}px "Arial Black", Arial, sans-serif`;
    ctx.fillText(senderDetail, innerX, cursor, innerWidth);
    cursor += smallLineHeight;
    ctx.font = `${fontPx}px "Arial Black", Arial, sans-serif`;
  } else {
    cursor += lineHeight * 0.12;
  }

  const shipmentLine = formatShipmentLine(options);
  const reserved = lineHeight + (shipmentLine ? smallLineHeight : 0) + padding * 0.35;
  const available = y + height - reserved - cursor;
  const maxLines = Math.max(1, Math.floor(available / lineHeight) + 1);
  const wrapped = item.wrapped || wrapMeasuredLines(ctx, item.address.lines || [], innerWidth);
  const truncated = wrapped.length > maxLines;
  const visible = wrapped.slice(0, maxLines);
  if (truncated) visible[visible.length - 1] = ellipsize(ctx, visible[visible.length - 1], innerWidth);

  visible.forEach((line) => {
    ctx.fillText(line, innerX, cursor, innerWidth);
    cursor += lineHeight;
  });

  if (shipmentLine) {
    ctx.font = `${smallFontPx}px "Arial Black", Arial, sans-serif`;
    ctx.fillText(shipmentLine, innerX, cursor, innerWidth);
    cursor += smallLineHeight;
    ctx.font = `${fontPx}px "Arial Black", Arial, sans-serif`;
  }

  drawCheckLine(ctx, innerX, cursor, fontPx);
  return truncated;
}

function renderPage(page, dpi = 150, options = {}) {
  const scale = dpi / 25.4;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(LABEL_LAYOUT.pageWidth * scale);
  canvas.height = Math.round(LABEL_LAYOUT.pageHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let truncatedCount = 0;
  let cursorY = (LABEL_LAYOUT.margin + clampOffsetForPdf(options.offsetY)) * scale;
  page.rows.forEach((row) => {
    row.cells.forEach((cell, column) => {
      const x = (LABEL_LAYOUT.margin + clampOffsetForPdf(options.offsetX) + column * LABEL_LAYOUT.labelWidth) * scale;
      const height = cell.height * scale;
      if (drawLabel(ctx, cell, x, cursorY, height, scale, LABEL_LAYOUT, options)) truncatedCount += 1;
    });
    cursorY += row.height * scale;
  });
  return { canvas, truncatedCount };
}

function clampOffsetForPdf(value) {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(3, Math.max(-3, parsed));
}

function streamObject(dictionary, bytes) {
  return concatBytes([
    bytesFromAscii(`${dictionary}stream\n`),
    bytes,
    bytesFromAscii('\nendstream')
  ]);
}

function buildPdf(pageCanvases) {
  const objects = [null, null];
  const addObject = (body) => {
    objects.push(body);
    return objects.length;
  };
  const pageReferences = [];

  pageCanvases.forEach((canvas, pageIndex) => {
    const imageBytes = dataUrlToBytes(canvas.toDataURL('image/jpeg', 0.92));
    const imageDictionary = `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imageBytes.length} >>\n`;
    const imageObject = addObject(streamObject(imageDictionary, imageBytes));

    const content = `q\n595.28 0 0 841.89 0 0 cm\n/Im${pageIndex} Do\nQ\n`;
    const contentBytes = bytesFromAscii(content);
    const contentObject = addObject(streamObject(`<< /Length ${contentBytes.length} >>\n`, contentBytes));

    const pageBody = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im${pageIndex} ${imageObject} 0 R >> >> /Contents ${contentObject} 0 R >>`;
    const pageObject = addObject(bytesFromAscii(pageBody));
    pageReferences.push(`${pageObject} 0 R`);
  });

  objects[0] = bytesFromAscii('<< /Type /Catalog /Pages 2 0 R >>');
  objects[1] = bytesFromAscii(`<< /Type /Pages /Kids [${pageReferences.join(' ')}] /Count ${pageReferences.length} >>`);

  const chunks = [bytesFromAscii('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')];
  const offsets = [];
  let position = chunks[0].length;
  objects.forEach((body, index) => {
    offsets[index] = position;
    const prefix = bytesFromAscii(`${index + 1} 0 obj\n`);
    const suffix = bytesFromAscii('\nendobj\n');
    chunks.push(prefix, body, suffix);
    position += prefix.length + body.length + suffix.length;
  });

  const xrefOffset = position;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((offset) => {
    xref += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const trailer = `${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  chunks.push(bytesFromAscii(trailer));
  return new Blob([concatBytes(chunks)], { type: 'application/pdf' });
}

export async function createPdfFile(addresses, options = {}) {
  const scale = 150 / 25.4;
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  const fontPx = (LABEL_LAYOUT.fontSizePt / 72) * 25.4 * scale;
  measureCtx.font = `${fontPx}px "Arial Black", Arial, sans-serif`;
  const measured = addresses.map((address) => measureLabel(measureCtx, address, scale, LABEL_LAYOUT, options));
  const pages = createDynamicPrintPages(measured, options);
  const pageCanvases = [];
  let truncatedCount = 0;
  pages.forEach((page) => {
    const rendered = renderPage(page, 150, options);
    pageCanvases.push(rendered.canvas);
    truncatedCount += rendered.truncatedCount;
  });
  return {
    blob: buildPdf(pageCanvases),
    truncatedCount,
    pageCount: pages.length
  };
}

export async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(offset, offset + chunkSize));
  }
  return btoa(binary);
}

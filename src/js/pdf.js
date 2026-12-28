import { LABEL_LAYOUT, formatSenderLine, getOutputLines, wrapTextByWidth } from './labels.js';
import { parseTtf, glyphFor, widthAtSize } from './ttf.js';

const ascii=(text)=>new Uint8Array([...String(text)].map((char)=>char.charCodeAt(0)&255));
function concat(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const part of parts){out.set(part,at);at+=part.length}return out}
const mm=(value)=>value*72/25.4;
const pageWidth=mm(LABEL_LAYOUT.pageWidth),pageHeight=mm(LABEL_LAYOUT.pageHeight);
function hexText(text,unicodeToGlyph){
  const bytes=[];
  for(const char of String(text)){
    if(char.codePointAt(0)>65535) throw new Error('PDF fontu yalnızca temel Unicode karakterleri destekliyor; adresi kontrol edin.');
    const glyph=unicodeToGlyph.get(char.codePointAt(0))||0;
    bytes.push(glyph>>8,glyph&255);
  }
  return bytes.map((byte)=>byte.toString(16).padStart(2,'0')).join('').toUpperCase();
}
function streamObject(dictionary,data){return concat([ascii(`${dictionary}stream\n`),data,ascii('\nendstream')])}
function makePdf(objects){
  const chunks=[ascii('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n')],offsets=[0];
  let position=chunks[0].length;
  objects.forEach((body,index)=>{
    offsets[index+1]=position;
    const prefix=ascii(`${index+1} 0 obj\n`),suffix=ascii('\nendobj\n');
    chunks.push(prefix,body,suffix);
    position+=prefix.length+body.length+suffix.length;
  });
  const xrefAt=position;
  let xref=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for(let i=1;i<=objects.length;i+=1) xref+=`${String(offsets[i]).padStart(10,'0')} 00000 n \n`;
  chunks.push(ascii(`${xref}trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`));
  return concat(chunks);
}
function makeToUnicode(pairs){
  const entries=pairs.sort((a,b)=>a[0]-b[0]).map(([glyph,code])=>`<${glyph.toString(16).padStart(4,'0')}> <${code.toString(16).padStart(4,'0')}>`);
  const groups=[];
  for(let i=0;i<entries.length;i+=100) groups.push(`${entries.slice(i,i+100).length} beginbfchar\n${entries.slice(i,i+100).join('\n')}\nendbfchar`);
  return ascii(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${groups.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`);
}
function collectText(pages){
  let text=formatSenderLine();
  pages.forEach((page)=>page.rows.forEach((row)=>row.cells.forEach((cell)=>{if(cell) text+='\n'+getOutputLines(cell.address).join('\n')})));
  return text;
}
export function createVectorPdf(pages,fontBytes){
  const font=parseTtf(fontBytes);
  const objects=[new Uint8Array(),new Uint8Array()];
  const add=(body)=>{objects.push(body);return objects.length};
  const fontFileId=add(streamObject(`<< /Length ${font.data.length} /Length1 ${font.data.length} >>\n`,font.data));
  const scale=1000/font.unitsPerEm;
  const bbox=font.bbox.map((value)=>Math.round(value*scale));
  const ascent=Math.round(font.ascender*scale),descent=Math.round(font.descender*scale);
  const flags=4;
  const descriptorId=add(ascii(`<< /Type /FontDescriptor /FontName /ArchivoBlack /Flags ${flags} /FontBBox [${bbox.join(' ')}] /ItalicAngle ${font.italicAngle} /Ascent ${ascent} /Descent ${descent} /CapHeight ${ascent} /StemV 120 /FontFile2 ${fontFileId} 0 R >>`));
  const unicodeToGlyph=new Map();
  for(const char of collectText(pages)){
    const code=char.codePointAt(0);
    if(code<32) continue;
    if(code>65535) throw new Error('PDF fontu yalnızca temel Unicode karakterleri destekliyor; adresi kontrol edin.');
    const glyph=glyphFor(font,code);
    if(!glyph) throw new Error(`Archivo Black içinde bulunamayan karakter: ${char}`);
    unicodeToGlyph.set(code,glyph);
  }
  const pairs=[...unicodeToGlyph.entries()].map(([code,glyph])=>[glyph,code]);
  const widths=pairs.sort((a,b)=>a[0]-b[0]).map(([glyph])=>{
    const width=Math.round((font.advances[glyph]||font.advances[0]||0)*scale);
    return `${glyph} [${width}]`;
  }).join(' ');
  const cidFontId=add(ascii(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ArchivoBlack /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /CIDToGIDMap /Identity /DW 1000 /W [${widths}] >>`));
  const toUnicodeId=add(streamObject('<< /Length '+0+' >>\n',new Uint8Array()));
  objects[toUnicodeId-1]=streamObject(`<< /Length ${makeToUnicode(pairs).length} >>\n`,makeToUnicode(pairs));
  const type0Id=add(ascii(`<< /Type /Font /Subtype /Type0 /BaseFont /ArchivoBlack /Encoding /Identity-H /DescendantFonts [${cidFontId} 0 R] /ToUnicode ${toUnicodeId} 0 R >>`));
  const fontSize=LABEL_LAYOUT.fontSizePt,lineHeight=LABEL_LAYOUT.lineHeightPt,maxWidth=mm(LABEL_LAYOUT.labelWidth);
  const pageIds=[];
  pages.forEach((page)=>{
    const commands=['1 1 1 rg 0 0 1 1 re f','0 0 0 rg'];
    let yMm=LABEL_LAYOUT.margin;
    page.rows.forEach((row)=>{
      row.cells.forEach((cell,columnIndex)=>{
        if(!cell)return;
        const lines=[formatSenderLine(),'',...wrapTextByWidth(getOutputLines(cell.address).join('\n'),(text)=>widthAtSize(font,text,fontSize),maxWidth),''];
        const x=mm(LABEL_LAYOUT.margin+columnIndex*(LABEL_LAYOUT.labelWidth+LABEL_LAYOUT.columnGap));
        let baseline=pageHeight-mm(yMm)-fontSize*0.86;
        lines.forEach((line)=>{
          if(line) commands.push(`BT /F1 ${fontSize} Tf 1 0 0 1 ${x.toFixed(3)} ${baseline.toFixed(3)} Tm <${hexText(line,unicodeToGlyph)}> Tj ET`);
          baseline-=lineHeight;
        });
      });
      yMm+=row.height;
    });
    const content=ascii(commands.join('\n')+'\n');
    const contentId=add(streamObject(`<< /Length ${content.length} >>\n`,content));
    const pageId=add(ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth.toFixed(2)} ${pageHeight.toFixed(2)}] /Resources << /Font << /F1 ${type0Id} 0 R >> >> /Contents ${contentId} 0 R >>`));
    pageIds.push(pageId);
  });
  objects[1]=ascii(`<< /Type /Pages /Kids [${pageIds.map((id)=>id+' 0 R').join(' ')}] /Count ${pageIds.length} >>`);
  objects[0]=ascii('<< /Type /Catalog /Pages 2 0 R >>');
  return new Blob([makePdf(objects)],{type:'application/pdf'});
}

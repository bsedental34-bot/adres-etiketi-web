function u16(d,o){return d.getUint16(o,false)}
function i16(d,o){return d.getInt16(o,false)}
function u32(d,o){return d.getUint32(o,false)}

export function parseTtf(bytes) {
  const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const count=u16(view,4);
  const tables={};
  for(let i=0;i<count;i+=1){
    const o=12+i*16;
    const tag=String.fromCharCode(data[o],data[o+1],data[o+2],data[o+3]);
    tables[tag]={offset:u32(view,o+8),length:u32(view,o+12)};
  }
  for(const tag of ['head','hhea','maxp','hmtx','cmap','post','OS/2']) if(!tables[tag]) throw new Error(`Archivo Black fontunda ${tag} tablosu eksik`);
  const head=tables.head.offset,hhea=tables.hhea.offset,maxp=tables.maxp.offset,hmtx=tables.hmtx.offset,cmap=tables.cmap.offset,post=tables.post.offset;
  const unitsPerEm=u16(view,head+18);
  const bbox=[i16(view,head+36),i16(view,head+38),i16(view,head+40),i16(view,head+42)];
  const ascender=i16(view,hhea+4),descender=i16(view,hhea+6);
  const numberOfHMetrics=u16(view,hhea+34);
  const numGlyphs=u16(view,maxp+4);
  const advances=[];
  let lastAdvance=0;
  for(let i=0;i<numGlyphs;i+=1){
    if(i<numberOfHMetrics) lastAdvance=u16(view,hmtx+i*4);
    advances.push(lastAdvance);
  }
  const italicAngle=i16(view,post+4)+(u16(view,post+6)/65536);
  const cmapMap=parseCmap(view,data,cmap);
  return {data,unitsPerEm,bbox,ascender,descender,italicAngle,advances,cmap:numGlyphs?cmapMap:cmapMap,numGlyphs};
}
function parseCmap(view,data,base){
  const count=u16(view,base+2);
  const candidates=[];
  for(let i=0;i<count;i+=1){
    const platform=u16(view,base+4+i*8),encoding=u16(view,base+6+i*8),offset=u32(view,base+8+i*8);
    const format=u16(view,base+offset);
    const rank=(platform===3&&encoding===10&&format===12)?0:(platform===3&&[1,10].includes(encoding)&&format===4)?1:(platform===0&&format===12)?2:(platform===0&&format===4)?3:9;
    candidates.push({rank,offset:base+offset,format});
  }
  candidates.sort((a,b)=>a.rank-b.rank);
  const selected=candidates[0];
  if(!selected) throw new Error('Archivo Black Unicode karakter tablosu bulunamadı');
  return selected.format===12?parseFormat12(view,selected.offset):parseFormat4(view,data,selected.offset);
}
function parseFormat12(view,o){
  const groups=u32(view,o+12),map=new Map();
  for(let i=0;i<groups;i+=1){
    const g=o+16+i*12,start=u32(view,g),end=u32(view,g+4),glyph=u32(view,g+8);
    for(let code=start;code<=end;code+=1) map.set(code,glyph+code-start);
  }
  return map;
}
function parseFormat4(view,data,o){
  const segCount=u16(view,o+6)/2;
  const endBase=o+14,startBase=endBase+segCount*2+2,deltaBase=startBase+segCount*2,rangeBase=deltaBase+segCount*2;
  const map=new Map();
  for(let i=0;i<segCount;i+=1){
    const end=u16(view,endBase+i*2),start=u16(view,startBase+i*2),delta=i16(view,deltaBase+i*2),rangeOffset=u16(view,rangeBase+i*2);
    for(let code=start;code<=end&&code!==0xffff;code+=1){
      let glyph;
      if(rangeOffset===0) glyph=(code+delta)&0xffff;
      else{
        const pos=rangeBase+i*2+rangeOffset+(code-start)*2;
        if(pos+2>data.length) continue;
        glyph=u16(view,pos);
        if(glyph) glyph=(glyph+delta)&0xffff;
      }
      if(glyph) map.set(code,glyph);
    }
  }
  return map;
}

export function glyphFor(font,code){
  return font.cmap.get(code)||0;
}
export function textWidthUnits(font,text){
  let total=0;
  for(const char of String(text)) total+=font.advances[glyphFor(font,char.codePointAt(0))]||font.advances[0]||0;
  return total;
}
export function widthAtSize(font,text,points){
  return textWidthUnits(font,text)*points/font.unitsPerEm;
}
export function makeCidToGidMap(font){
  const bytes=new Uint8Array(65536*2);
  for(let code=0;code<65536;code+=1){
    const glyph=glyphFor(font,code);
    bytes[code*2]=glyph>>8;
    bytes[code*2+1]=glyph&255;
  }
  return bytes;
}

import { createDocxFile } from './docx.js';
import { createVectorPdf } from './pdf.js';

let fontPromise=null;
function base64ToBytes(base64){
  const binary=atob(base64);
  const bytes=new Uint8Array(binary.length);
  for(let index=0;index<binary.length;index+=1)bytes[index]=binary.charCodeAt(index);
  return bytes;
}
async function loadArialBlack(){
  fontPromise ||= (async()=>{
    if(window.AndroidDownloadBridge?.readAssetBase64){
      const base64=window.AndroidDownloadBridge.readAssetBase64('assets/fonts/arial-black.ttf');
      if(base64)return base64ToBytes(base64);
    }
    const response=await fetch('./assets/fonts/arial-black.ttf');
    if(!response.ok) throw new Error('Arial Black yazı tipi dosyası yüklenemedi');
    return new Uint8Array(await response.arrayBuffer());
  })();
  return fontPromise;
}
export async function blobToBase64(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer());
  let binary='';
  for(let offset=0;offset<bytes.length;offset+=8192) binary+=String.fromCharCode(...bytes.slice(offset,offset+8192));
  return btoa(binary);
}
export function downloadBlob(filename,blob){
  if(window.AndroidDownloadBridge?.saveBlob){
    blobToBase64(blob).then((base64)=>window.AndroidDownloadBridge.saveBlob(filename,blob.type||'application/octet-stream',base64));
    return;
  }
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download=filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function createWordFile(addresses,options={}){
  return createDocxFile(addresses,options);
}
export async function createPdfFile(addresses,options={}){
  if(!options.pages?.length) throw new Error('PDF sayfa düzeni hazırlanamadı');
  const font=await loadArialBlack();
  const blob=createVectorPdf(options.pages,font);
  return { blob,pageCount:options.pages.length,truncatedCount:0 };
}

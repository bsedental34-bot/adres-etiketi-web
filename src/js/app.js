import { LABEL_LAYOUT, createPagedRows, formatSenderLine, getOutputLines, getPrintableHeight, normalizeRecord, parseRawAddresses } from './labels.js';
import { createPdfFile, createWordFile, downloadBlob } from './exporters.js';

const $=(id)=>document.getElementById(id);
const elements={
  rawInput:$('rawAddressInput'),confirmButton:$('confirmButton'),draftCount:$('draftCount'),draftNotice:$('draftNotice'),overflowWarning:$('overflowWarning'),previewArea:$('previewArea'),wordButton:$('wordButton'),pdfButton:$('pdfButton'),printButton:$('printButton'),networkStatus:$('networkStatus'),installButton:$('installButton'),selectAllButton:$('selectAllButton'),clearSelectionButton:$('clearSelectionButton'),deleteSelectedButton:$('deleteSelectedButton'),addressList:$('addressList'),addressCount:$('addressCount'),selectionSummary:$('selectionSummary'),statusMessage:$('statusMessage')
};
const STORAGE_KEY='adresEtiket.records.v2';
const LEGACY_KEY='adresEtiket.records.v1';
let records=[],selectedIds=new Set(),editingId=null,statusTimer=null,deferredInstallPrompt=null;
let lastPreviewPages=[];

function cloneRecord(record){return JSON.parse(JSON.stringify(record))}
function saveRecords(){
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify({records:records.map(cloneRecord),rawText:elements.rawInput.value}))}catch(error){console.warn('Yerel depolama yazılamadı:',error)}
}
function makeId(){return crypto.randomUUID?crypto.randomUUID():`adres-${Date.now()}-${Math.random().toString(36).slice(2)}`}
function normalizeStored(record,index){return normalizeRecord({...record,id:record.id||makeId(),index},index)}
function migrateLegacy(){
  const raw=localStorage.getItem(LEGACY_KEY);
  if(!raw)return[];
  try{
    const legacy=JSON.parse(raw),out=[];
    (legacy.manualEntries||[]).forEach((entry)=>{
      parseRawAddresses(entry).forEach((parsed)=>out.push(normalizeStored({...parsed,id:makeId(),origin:'legacy-manual'},out.length)));
    });
    (legacy.csvAddresses||[]).forEach((item)=>{
      const originalRaw=item.raw||item.originalRaw||item.text||(item.lines||[]).join('\n');
      const parsed=parseRawAddresses(originalRaw)[0];
      out.push(normalizeStored({...(parsed||{}),...item,id:makeId(),origin:'legacy-csv',originalRaw},out.length));
    });
    return out;
  }catch{return[]}
}
function restoreRecords(){
  try{
    const stored=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');
    if(stored){
      records=(stored.records||[]).map(normalizeStored).filter((record)=>record.lines.length);
      if(typeof stored.rawText==='string')elements.rawInput.value=stored.rawText;
    }else{
      records=migrateLegacy();
      try{
        const legacy=JSON.parse(localStorage.getItem(LEGACY_KEY)||'null');
        if(typeof legacy?.rawText==='string')elements.rawInput.value=legacy.rawText;
      }catch{}
    }
  }catch{records=[]}
  selectedIds=new Set(records.map((record)=>record.id));
}
function setStatus(message,persistent=false){
  clearTimeout(statusTimer);elements.statusMessage.textContent=message;
  if(message&&!persistent)statusTimer=setTimeout(()=>{elements.statusMessage.textContent=''},6000);
}
function draftAddresses(){return parseRawAddresses(elements.rawInput.value)}
function selectedRecords(){return records.filter((record)=>selectedIds.has(record.id))}
function createLabel(address,draft=false,overflow=false){
  const label=document.createElement('article');
  label.className='label';
  if(draft)label.classList.add('draft-label');
  if(overflow)label.classList.add('has-overflow');
  const sender=document.createElement('div');sender.className='sender-line';sender.textContent=formatSenderLine();
  const senderBlank=document.createElement('div');senderBlank.className='blank-line sender-blank';senderBlank.setAttribute('aria-hidden','true');
  const content=document.createElement('div');content.className='address-content';content.textContent=getOutputLines(address).join('\n');
  const endBlank=document.createElement('div');endBlank.className='blank-line address-end-blank';endBlank.setAttribute('aria-hidden','true');
  label.append(sender,senderBlank,content,endBlank);
  return label;
}
function measureAddresses(addresses){
  const sheet=document.createElement('div');sheet.className='sheet measure-sheet';
  const grid=document.createElement('div');grid.className='print-grid';sheet.appendChild(grid);
  const nodes=addresses.map((address)=>{const label=createLabel(address);grid.appendChild(label);return label});
  document.body.appendChild(sheet);
  const pxPerMm=sheet.getBoundingClientRect().width/LABEL_LAYOUT.pageWidth;
  const measured=nodes.map((node,index)=>({address:addresses[index],height:node.getBoundingClientRect().height/pxPerMm}));
  sheet.remove();
  return measured;
}
function layoutAddresses(addresses){
  const measured=measureAddresses(addresses);
  const pages=createPagedRows(measured);
  const printable=getPrintableHeight();
  const overflow=measured.filter((item)=>item.height>printable+0.2);
  return {measured,pages,overflow};
}
function createSheet(page,pageIndex,printableHeight){
  const wrap=document.createElement('div');wrap.className='page-wrap';
  const badge=document.createElement('div');badge.className='page-label';badge.textContent=`Sayfa ${pageIndex+1}`;wrap.appendChild(badge);
  const frame=document.createElement('div');frame.className='sheet-frame';
  const sheet=document.createElement('section');sheet.className='sheet';sheet.setAttribute('aria-label',`A4 sayfa ${pageIndex+1}`);
  const grid=document.createElement('div');grid.className='print-grid';
  page.rows.forEach((row)=>{
    const rowElement=document.createElement('div');rowElement.className='print-row';
    row.cells.forEach((cell)=>{
      const overflow=cell.height>printableHeight+0.2;
      rowElement.appendChild(createLabel(cell.address,false,overflow));
    });
    grid.appendChild(rowElement);
  });
  sheet.appendChild(grid);frame.appendChild(sheet);wrap.appendChild(frame);return wrap;
}
function renderPreview(){
  elements.previewArea.innerHTML='';
  const drafts=draftAddresses();
  const printable=selectedRecords();
  const previewItems=[...printable,...drafts];
  elements.draftCount.textContent=`${drafts.length} taslak`;
  elements.draftNotice.classList.toggle('hidden',!drafts.length);
  elements.confirmButton.disabled=!drafts.length;
  elements.wordButton.disabled=!printable.length;
  elements.pdfButton.disabled=!printable.length;
  elements.printButton.disabled=!printable.length;
  elements.addressCount.textContent=`${records.length} adres`;
  elements.selectionSummary.textContent=`${printable.length} seçili`;
  if(!previewItems.length){
    const empty=document.createElement('div');empty.className='empty-state';empty.textContent='Adres yapıştırıldığında otomatik A4 önizleme burada görünecek.';elements.previewArea.appendChild(empty);elements.overflowWarning.classList.add('hidden');lastPreviewPages=[];return;
  }
  const layout=layoutAddresses(previewItems);
  lastPreviewPages=layout.pages;
  layout.pages.forEach((page,index)=>elements.previewArea.appendChild(createSheet(page,index,getPrintableHeight())));
  if(layout.overflow.length){
    elements.overflowWarning.textContent=`UYARI: ${layout.overflow.length} adres bir A4 sütununa sığmıyor. Adres yazı tipi küçültülmedi ve adres kesilmedi; yazdırmadan önce ilgili adresi el ile düzenleyin.`;
    elements.overflowWarning.classList.remove('hidden');
  }else{
    elements.overflowWarning.classList.add('hidden');elements.overflowWarning.textContent='';
  }
}
function summaryText(record){return record.lines.slice(0,4).join(' · ')+(record.lines.length>4?' …':'')}
function fieldRow(label,key,value,multiline=false){
  const wrapper=document.createElement('label');wrapper.textContent=label;
  const input=document.createElement(multiline?'textarea':'input');input.dataset.field=key;input.value=value||'';if(!multiline)input.type='text';
  wrapper.appendChild(input);return wrapper;
}
function createEditor(record){
  const editor=document.createElement('div');editor.className='editor';
  editor.append(
    fieldRow('Alıcı adı ve soyadı','recipient',record.recipient),
    fieldRow('Açık adres','address',record.address,true),
    fieldRow('İlçe / İl','districtCity',record.districtCity),
    fieldRow('Telefon','phone',record.phone),
    fieldRow('Klinik adı','clinic',record.clinic,true)
  );
  const actions=document.createElement('div');actions.className='editor-actions';
  const save=document.createElement('button');save.type='button';save.className='primary';save.textContent='Kaydet';save.dataset.action='save-edit';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='Vazgeç';cancel.dataset.action='cancel-edit';
  actions.append(save,cancel);editor.appendChild(actions);return editor;
}
function renderAddressList(){
  elements.addressList.innerHTML='';
  records.forEach((record,index)=>{
    record.index=index;
    const row=document.createElement('div');row.className='address-row';row.dataset.addressId=record.id;row.classList.toggle('selected',selectedIds.has(record.id));
    const main=document.createElement('div');main.className='address-main';
    const check=document.createElement('input');check.type='checkbox';check.className='address-check';check.checked=selectedIds.has(record.id);check.setAttribute('aria-label',`${index+1}. adresi seç`);
    const textWrap=document.createElement('div');
    const text=document.createElement('div');text.className='row-text';text.innerHTML=`<span class="row-number">#${index+1}</span> `;
    text.append(document.createTextNode(summaryText(record)));textWrap.appendChild(text);
    if(record.uncertain){const warn=document.createElement('span');warn.className='uncertain';warn.textContent='Kontrol önerilir';textWrap.appendChild(warn)}
    const edit=document.createElement('button');edit.type='button';edit.className='secondary edit-button';edit.textContent='Düzenle';edit.dataset.action='edit';
    main.append(check,textWrap,edit);row.appendChild(main);
    if(editingId===record.id)row.appendChild(createEditor(record));
    elements.addressList.appendChild(row);
  });
}
function renderAll(){renderAddressList();renderPreview()}
function persistAndRender(){records=records.map(normalizeStored);saveRecords();renderAll()}
function confirmDrafts(){
  const drafts=draftAddresses();
  if(!drafts.length){setStatus('Önce adres yapıştırın.');return}
  drafts.forEach((draft)=>{
    records.push(normalizeStored({...draft,id:makeId(),origin:'manual',createdAt:new Date().toISOString()},records.length));
  });
  elements.rawInput.value='';
  selectedIds=new Set(records.map((record)=>record.id));
  persistAndRender();
  setStatus(`${drafts.length} adres onaylandı ve listeye eklendi.`);
}
function outputLayout(){
  const printable=selectedRecords();
  return {printable,...layoutAddresses(printable)};
}
function blockIfDraft(){
  if(!draftAddresses().length)return false;
  alert('Yapıştırılan taslak henüz onaylanmadı. Yazdırma veya indirme öncesinde biçimlendirilmiş adresleri onaylayın ya da taslak metni silin.');
  return true;
}
async function downloadWord(){
  if(blockIfDraft())return;
  const {printable,pages}=outputLayout();
  if(!printable.length)return;
  const file=createWordFile(printable,{pages});
  downloadBlob(`adres-etiketleri-${new Date().toISOString().slice(0,10)}.docx`,file.blob);
}
async function downloadPdf(){
  if(blockIfDraft())return;
  const {printable,pages}=outputLayout();
  if(!printable.length)return;
  elements.pdfButton.disabled=true;elements.pdfButton.textContent='PDF hazırlanıyor…';
  try{
    const file=await createPdfFile(printable,{pages});
    downloadBlob(`adres-etiketleri-${new Date().toISOString().slice(0,10)}.pdf`,file.blob);
  }catch(error){alert(`PDF oluşturulamadı: ${error.message}`)}
  finally{elements.pdfButton.textContent='PDF indir';elements.pdfButton.disabled=selectedRecords().length===0}
}
function printOutput(){
  if(blockIfDraft())return;
  if(window.AndroidPrintBridge?.print)window.AndroidPrintBridge.print();
  else window.print();
}
function saveEdit(row,record){
  const values={};
  row.querySelectorAll('[data-field]').forEach((input)=>{values[input.dataset.field]=input.value.trim()});
  if(!Object.values(values).some(Boolean)){setStatus('Adres boş bırakılamaz; bilgiler korundu.');return}
  const index=records.findIndex((item)=>item.id===record.id);
  if(index<0)return;
  records[index]=normalizeStored({...records[index],...values,edited:true,uncertain:!values.recipient||!values.address},index);
  editingId=null;persistAndRender();setStatus('Adres güncellendi.');
}
function deleteSelected(){
  const selected=selectedRecords();
  if(!selected.length){setStatus('Silmek için önce adres seçin.');return}
  if(!window.confirm(`${selected.length} adres silinsin mi?`))return;
  records=records.filter((record)=>!selectedIds.has(record.id));
  selectedIds=new Set(records.map((record)=>record.id));
  editingId=null;persistAndRender();setStatus(`${selected.length} adres silindi.`);
}
function bindListEvents(){
  elements.addressList.addEventListener('change',(event)=>{
    if(!event.target.classList.contains('address-check'))return;
    const row=event.target.closest('.address-row'),id=row?.dataset.addressId;
    if(!id)return;
    if(event.target.checked)selectedIds.add(id);else selectedIds.delete(id);
    row.classList.toggle('selected',event.target.checked);
    saveRecords();renderPreview();elements.selectionSummary.textContent=`${selectedRecords().length} seçili`;
  });
  elements.addressList.addEventListener('click',(event)=>{
    const button=event.target.closest('button');if(!button)return;
    const row=button.closest('.address-row'),id=row?.dataset.addressId;
    const record=records.find((item)=>item.id===id);if(!record)return;
    const action=button.dataset.action;
    if(action==='edit'){editingId=editingId===id?null:id;renderAddressList()}
    else if(action==='cancel-edit'){editingId=null;renderAddressList()}
    else if(action==='save-edit')saveEdit(row,record);
  });
}
function updateNetworkStatus(){
  const online=navigator.onLine;
  elements.networkStatus.textContent=online?'Çevrimiçi':'Çevrimdışı';
  elements.networkStatus.classList.toggle('offline',!online);
}
async function registerServiceWorker(){
  if(!('serviceWorker'in navigator))return;
  try{
    const registration=await navigator.serviceWorker.register('./sw.js');
    registration.update?.();
    if(registration.waiting)registration.waiting.postMessage({type:'SKIP_WAITING'});
    registration.addEventListener('updatefound',()=>{
      const worker=registration.installing;
      worker?.addEventListener('statechange',()=>{if(worker.state==='installed'&&navigator.serviceWorker.controller)worker.postMessage({type:'SKIP_WAITING'})});
    });
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(sessionStorage.getItem('adresEtiket.swReloaded'))return;
      sessionStorage.setItem('adresEtiket.swReloaded','1');window.location.reload();
    });
  }catch(error){console.warn('Service worker kaydedilemedi:',error)}
}
function bindEvents(){
  elements.rawInput.addEventListener('input',()=>{saveRecords();renderPreview()});
  elements.rawInput.addEventListener('keydown',(event)=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();confirmDrafts()}});
  elements.confirmButton.addEventListener('click',confirmDrafts);
  elements.wordButton.addEventListener('click',downloadWord);
  elements.pdfButton.addEventListener('click',downloadPdf);
  elements.printButton.addEventListener('click',printOutput);
  elements.selectAllButton.addEventListener('click',()=>{selectedIds=new Set(records.map((record)=>record.id));saveRecords();renderAll();setStatus('Tüm adresler seçildi.')});
  elements.clearSelectionButton.addEventListener('click',()=>{selectedIds.clear();saveRecords();renderAll();setStatus('Seçim temizlendi.')});
  elements.deleteSelectedButton.addEventListener('click',deleteSelected);
  bindListEvents();
  window.addEventListener('online',updateNetworkStatus);window.addEventListener('offline',updateNetworkStatus);
  window.addEventListener('beforeinstallprompt',(event)=>{event.preventDefault();deferredInstallPrompt=event;elements.installButton.classList.remove('hidden')});
  elements.installButton.addEventListener('click',async()=>{if(!deferredInstallPrompt)return;deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;elements.installButton.classList.add('hidden')});
}
function init(){
  restoreRecords();bindEvents();updateNetworkStatus();renderAll();registerServiceWorker();
}
init();

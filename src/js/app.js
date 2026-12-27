import { LABEL_LAYOUT, createPagedRows, formatSenderLine, getOutputLines, getPrintableHeight, normalizeRecord, parseRawAddresses } from './labels.js';
import { createPdfFile, createWordFile, downloadBlob } from './exporters.js';
import { createEmptyDatabase, customerToInputBlock, deleteCustomerById, normalizeDatabase, searchCustomers, updateCustomerById, upsertCustomer } from './db.js';
import { connectDriveFolder, driveAuthorizationState, isDriveFileSyncSupported, synchronizeDatabase } from './drive-sync.js';

const $=(id)=>document.getElementById(id);
const elements={
  rawInput:$('rawAddressInput'),confirmButton:$('confirmButton'),draftCount:$('draftCount'),draftNotice:$('draftNotice'),overflowWarning:$('overflowWarning'),previewArea:$('previewArea'),wordButton:$('wordButton'),pdfButton:$('pdfButton'),printButton:$('printButton'),networkStatus:$('networkStatus'),installButton:$('installButton'),selectAllButton:$('selectAllButton'),clearSelectionButton:$('clearSelectionButton'),deleteSelectedButton:$('deleteSelectedButton'),addressList:$('addressList'),addressCount:$('addressCount'),selectionSummary:$('selectionSummary'),statusMessage:$('statusMessage'),autocompleteList:$('autocompleteList'),dbSearchInput:$('dbSearchInput'),customerDbList:$('customerDbList'),customerDbCount:$('customerDbCount'),driveSyncButton:$('driveSyncButton'),driveSyncStatus:$('driveSyncStatus')
};
const STORAGE_KEY='adresEtiket.records.v2';
const LEGACY_KEY='adresEtiket.records.v1';
const CUSTOMER_DB_KEY='adresEtiket.customerDb.v1';
let records=[],customerDb=createEmptyDatabase(),selectedIds=new Set(),editingId=null,editingCustomerId=null,statusTimer=null,deferredInstallPrompt=null,driveSyncTimer=null,driveSyncRunning=false;
let lastPreviewPages=[];

function cloneRecord(record){return JSON.parse(JSON.stringify(record))}
function saveRecords(){
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify({records:records.map(cloneRecord),rawText:elements.rawInput.value}))}catch(error){console.warn('Yerel depolama yazılamadı:',error)}
}
function saveCustomerDatabase(){
  customerDb=normalizeDatabase(customerDb);
  try{localStorage.setItem(CUSTOMER_DB_KEY,JSON.stringify(customerDb))}catch(error){console.warn('Müşteri veritabanı yerel depolamaya yazılamadı:',error)}
}
function persistCustomerDatabase(sync=true){
  saveCustomerDatabase();
  if(sync)queueDriveSync();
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
function restoreCustomerDatabase(){
  try{
    const stored=JSON.parse(localStorage.getItem(CUSTOMER_DB_KEY)||'null');
    if(stored&&Array.isArray(stored.customers)){
      customerDb=normalizeDatabase(stored);
      return;
    }
  }catch{}
  customerDb=createEmptyDatabase();
  records.forEach((record)=>{
    if(!record.recipient&&!record.address&&!record.phone)return;
    const result=upsertCustomer(customerDb,record);
    customerDb=result.database;
    record.customerId=result.customer?.id||record.customerId;
  });
  saveRecords();
  saveCustomerDatabase();
}
function setStatus(message,persistent=false){
  clearTimeout(statusTimer);elements.statusMessage.textContent=message;
  if(message&&!persistent)statusTimer=setTimeout(()=>{elements.statusMessage.textContent=''},6000);
}
function setDriveStatus(message,state=''){
  elements.driveSyncStatus.textContent=message;
  elements.driveSyncStatus.dataset.state=state;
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
function customerLine(customer){
  return [customer.recipient,customer.phone,customer.districtCity].filter(Boolean).join(' · ');
}
function createCustomerEditor(customer){
  const editor=document.createElement('div');editor.className='editor customer-editor';
  editor.append(
    fieldRow('Alıcı adı ve soyadı','recipient',customer.recipient),
    fieldRow('Açık adres','address',customer.address,true),
    fieldRow('İlçe','district',customer.district),
    fieldRow('İl','city',customer.city),
    fieldRow('Telefon','phone',customer.phone),
    fieldRow('Klinik adı','clinic',customer.clinic,true)
  );
  const actions=document.createElement('div');actions.className='editor-actions';
  const save=document.createElement('button');save.type='button';save.className='primary';save.textContent='Kaydet';save.dataset.action='save-customer';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='Vazgeç';cancel.dataset.action='cancel-customer';
  actions.append(save,cancel);editor.appendChild(actions);return editor;
}
function renderCustomerDatabase(){
  const query=elements.dbSearchInput.value.trim();
  const matches=searchCustomers(customerDb,query,query?40:12);
  const total=(customerDb.customers||[]).filter((customer)=>!customer.deleted).length;
  elements.customerDbCount.textContent=`${total} kayıtlı müşteri`;
  elements.customerDbList.innerHTML='';
  if(!total){
    const empty=document.createElement('div');empty.className='muted db-empty';empty.textContent='Onaylanan adresler burada merkezi veritabanına kaydedilir.';elements.customerDbList.appendChild(empty);return;
  }
  matches.forEach((customer)=>{
    const row=document.createElement('div');row.className='customer-row';row.dataset.customerId=customer.id;
    const main=document.createElement('div');main.className='customer-main';
    const text=document.createElement('div');text.className='customer-text';text.textContent=customerLine(customer);
    const actions=document.createElement('div');actions.className='customer-actions';
    const use=document.createElement('button');use.type='button';use.className='secondary edit-button';use.textContent='Kullan';use.dataset.action='use-customer';
    const edit=document.createElement('button');edit.type='button';edit.className='secondary edit-button';edit.textContent='Düzenle';edit.dataset.action='edit-customer';
    const del=document.createElement('button');del.type='button';del.className='danger edit-button';del.textContent='Sil';del.dataset.action='delete-customer';
    actions.append(use,edit,del);main.append(text,actions);row.appendChild(main);
    if(editingCustomerId===customer.id)row.appendChild(createCustomerEditor(customer));
    elements.customerDbList.appendChild(row);
  });
  if(!matches.length){const empty=document.createElement('div');empty.className='muted db-empty';empty.textContent='Eşleşen kayıtlı müşteri yok.';elements.customerDbList.appendChild(empty)}
}
function autocompleteQuery(){
  const value=elements.rawInput.value.trim();
  if(value.length<2||value.includes('\n'))return '';
  return value;
}
function renderAutocomplete(){
  elements.autocompleteList.innerHTML='';
  const query=autocompleteQuery();
  if(!query){elements.autocompleteList.classList.add('hidden');return}
  const matches=searchCustomers(customerDb,query,6);
  if(!matches.length){elements.autocompleteList.classList.add('hidden');return}
  matches.forEach((customer)=>{
    const button=document.createElement('button');button.type='button';button.className='autocomplete-item';button.dataset.customerId=customer.id;
    const name=document.createElement('strong');name.textContent=customer.recipient||customer.phone||'Kayıtlı müşteri';
    const detail=document.createElement('span');detail.textContent=[customer.phone,customer.districtCity].filter(Boolean).join(' · ');
    button.append(name,detail);elements.autocompleteList.appendChild(button);
  });
  elements.autocompleteList.classList.remove('hidden');
}
function hideAutocomplete(){elements.autocompleteList.innerHTML='';elements.autocompleteList.classList.add('hidden')}
function fillCustomerAddress(customer){
  elements.rawInput.value=customerToInputBlock(customer);
  hideAutocomplete();saveRecords();renderPreview();setStatus('Kayıtlı müşteri adresi dolduruldu. Kontrol edip onaylayın.');
}
function renderAll(){renderAddressList();renderCustomerDatabase();renderPreview();renderAutocomplete()}
function persistAndRender(){records=records.map(normalizeStored);saveRecords();renderAll()}
function confirmDrafts(){
  const drafts=draftAddresses();
  if(!drafts.length){setStatus('Önce adres yapıştırın.');return}
  let created=0,updated=0,duplicate=0;
  drafts.forEach((draft)=>{
    let customerId='';
    if(!draft.uncertain){
      const result=upsertCustomer(customerDb,draft);
      customerDb=result.database;
      customerId=result.customer?.id||'';
      if(result.created)created+=1;
      if(result.updated)updated+=1;
      if(result.duplicate)duplicate+=1;
    }
    records.push(normalizeStored({...draft,id:makeId(),customerId,origin:'manual',createdAt:new Date().toISOString()},records.length));
  });
  elements.rawInput.value='';
  selectedIds=new Set(records.map((record)=>record.id));
  hideAutocomplete();persistCustomerDatabase();persistAndRender();
  const dbNote=created||updated?` Veritabanı: ${created} yeni, ${updated} güncellendi.`:(duplicate?' Yinelenen müşteri kaydı oluşturulmadı.':'');
  setStatus(`${drafts.length} adres onaylandı ve listeye eklendi.${dbNote}`);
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
  const updatedRecord=normalizeStored({...records[index],...values,edited:true,uncertain:!values.recipient||!values.address},index);
  let customerId=updatedRecord.customerId||'';
  if(customerId){
    const result=updateCustomerById(customerDb,customerId,{...values,district:'',city:''});
    customerDb=result.database;
  }else if(!updatedRecord.uncertain){
    const result=upsertCustomer(customerDb,updatedRecord);
    customerDb=result.database;customerId=result.customer?.id||'';
  }
  records[index]={...updatedRecord,customerId};
  editingId=null;persistCustomerDatabase();persistAndRender();setStatus('Adres güncellendi.');
}
function deleteSelected(){
  const selected=selectedRecords();
  if(!selected.length){setStatus('Silmek için önce adres seçin.');return}
  if(!window.confirm(`${selected.length} adres silinsin mi? Kayıtlı müşteri veritabanı korunur.`))return;
  records=records.filter((record)=>!selectedIds.has(record.id));
  selectedIds=new Set(records.map((record)=>record.id));
  editingId=null;persistAndRender();setStatus(`${selected.length} adres silindi.`);
}
function saveCustomerEdit(row,customer){
  const values={};
  row.querySelectorAll('[data-field]').forEach((input)=>{values[input.dataset.field]=input.value.trim()});
  if(!values.recipient&&!values.address&&!values.phone){setStatus('Müşteri kaydı boş bırakılamaz; bilgiler korundu.');return}
  const result=updateCustomerById(customerDb,customer.id,values);
  customerDb=result.database;editingCustomerId=null;persistCustomerDatabase();renderAll();setStatus('Müşteri kaydı güncellendi.');
}
function deleteCustomer(customer){
  if(!window.confirm(`${customer.recipient||'Bu müşteri'} merkezi veritabanından silinsin mi? Adres yazdırma listesi korunur.`))return;
  const result=deleteCustomerById(customerDb,customer.id);
  customerDb=result.database;editingCustomerId=null;persistCustomerDatabase();renderAll();setStatus('Müşteri kaydı silindi.');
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
function bindCustomerDatabaseEvents(){
  elements.dbSearchInput.addEventListener('input',renderCustomerDatabase);
  elements.customerDbList.addEventListener('click',(event)=>{
    const button=event.target.closest('button');if(!button)return;
    const row=button.closest('.customer-row'),id=row?.dataset.customerId;
    const customer=(customerDb.customers||[]).find((item)=>item.id===id&&!item.deleted);if(!customer)return;
    const action=button.dataset.action;
    if(action==='use-customer')fillCustomerAddress(customer);
    else if(action==='edit-customer'){editingCustomerId=editingCustomerId===id?null:id;renderCustomerDatabase()}
    else if(action==='cancel-customer'){editingCustomerId=null;renderCustomerDatabase()}
    else if(action==='save-customer')saveCustomerEdit(row,customer);
    else if(action==='delete-customer')deleteCustomer(customer);
  });
  elements.autocompleteList.addEventListener('click',(event)=>{
    const button=event.target.closest('.autocomplete-item');if(!button)return;
    const customer=(customerDb.customers||[]).find((item)=>item.id===button.dataset.customerId&&!item.deleted);
    if(customer)fillCustomerAddress(customer);
  });
}
function updateNetworkStatus(){
  const online=navigator.onLine;
  elements.networkStatus.textContent=online?'Çevrimiçi':'Çevrimdışı';
  elements.networkStatus.classList.toggle('offline',!online);
}
async function refreshDriveAuthorization(){
  if(!isDriveFileSyncSupported()){
    elements.driveSyncButton.disabled=true;
    setDriveStatus('Drive dosya senkronizasyonu desteklenmiyor','unsupported');
    return;
  }
  elements.driveSyncButton.disabled=false;
  const state=await driveAuthorizationState();
  if(state.status==='authorized'){
    setDriveStatus('Drive senkronizasyonu hazır','ready');
    queueDriveSync(true);
  }else if(state.status==='permission-required'){
    setDriveStatus('Drive izni gerekiyor','permission');
  }else{
    setDriveStatus('Drive senkronizasyonu kapalı','off');
  }
}
async function runDriveSync(immediate=false){
  if(driveSyncRunning)return;
  driveSyncRunning=true;
  try{
    const result=await synchronizeDatabase(customerDb,{interactive:false});
    if(result.status==='synced'){
      const before=JSON.stringify(customerDb.customers||[]);
      customerDb=normalizeDatabase(result.database);
      saveCustomerDatabase();
      if(JSON.stringify(customerDb.customers||[])!==before)renderAll();
      setDriveStatus(result.wrote?'Drive veritabanı eşitlendi':'Drive veritabanı güncel','synced');
    }else if(result.status==='permission-required'){
      setDriveStatus('Drive izni gerekiyor','permission');
    }else if(result.status==='not-authorized'){
      setDriveStatus('Drive senkronizasyonu kapalı','off');
    }else if(result.status==='unsupported'){
      setDriveStatus('Drive dosya senkronizasyonu desteklenmiyor','unsupported');
    }else if(result.status==='conflict'){
      setDriveStatus('Drive dosyası korunuyor','conflict');
    }else if(result.status==='missing-file'){
      setDriveStatus('Merkezi Drive dosyası bulunamadı','error');
    }
  }catch(error){
    console.warn('Drive senkronizasyonu başarısız:',error);
    setDriveStatus('Drive senkronizasyonu bekliyor','error');
  }finally{
    driveSyncRunning=false;
  }
  if(!immediate)return;
}
function queueDriveSync(immediate=false){
  clearTimeout(driveSyncTimer);
  if(immediate){driveSyncTimer=setTimeout(()=>runDriveSync(true),50);return}
  driveSyncTimer=setTimeout(()=>runDriveSync(false),800);
}
async function connectDrive(){
  try{
    await connectDriveFolder();
    const result=await synchronizeDatabase(customerDb,{interactive:true});
    if(result.status==='synced'){
      customerDb=normalizeDatabase(result.database);saveCustomerDatabase();renderAll();setDriveStatus('Drive veritabanı eşitlendi','synced');setStatus('Drive senkronizasyonu açıldı.');
    }else{
      setDriveStatus(result.message||'Drive senkronizasyonu açılamadı','error');
    }
  }catch(error){
    if(error?.name!=='AbortError')setStatus(`Drive senkronizasyonu açılamadı: ${error.message}`,true);
    setDriveStatus('Drive senkronizasyonu kapalı','off');
  }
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
  elements.rawInput.addEventListener('input',()=>{saveRecords();renderPreview();renderAutocomplete()});
  elements.rawInput.addEventListener('keydown',(event)=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();confirmDrafts()}});
  elements.confirmButton.addEventListener('click',confirmDrafts);
  elements.wordButton.addEventListener('click',downloadWord);
  elements.pdfButton.addEventListener('click',downloadPdf);
  elements.printButton.addEventListener('click',printOutput);
  elements.selectAllButton.addEventListener('click',()=>{selectedIds=new Set(records.map((record)=>record.id));saveRecords();renderAll();setStatus('Tüm adresler seçildi.')});
  elements.clearSelectionButton.addEventListener('click',()=>{selectedIds.clear();saveRecords();renderAll();setStatus('Seçim temizlendi.')});
  elements.deleteSelectedButton.addEventListener('click',deleteSelected);
  elements.driveSyncButton.addEventListener('click',connectDrive);
  bindListEvents();bindCustomerDatabaseEvents();
  window.addEventListener('online',()=>{updateNetworkStatus();queueDriveSync(true)});window.addEventListener('offline',updateNetworkStatus);
  window.addEventListener('beforeinstallprompt',(event)=>{event.preventDefault();deferredInstallPrompt=event;elements.installButton.classList.remove('hidden')});
  elements.installButton.addEventListener('click',async()=>{if(!deferredInstallPrompt)return;deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;elements.installButton.classList.add('hidden')});
}
function init(){
  restoreRecords();restoreCustomerDatabase();bindEvents();updateNetworkStatus();renderAll();registerServiceWorker();refreshDriveAuthorization();
}
init();

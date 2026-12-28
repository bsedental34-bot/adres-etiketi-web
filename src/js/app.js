import { LABEL_LAYOUT, autoFormatAddress, createPagedRows, formatSenderLine, getOutputLines, getPrintableHeight, normalizeForMatch, normalizeRecord, parseRawAddresses } from './labels.js';
import { createPdfFile, createWordFile, downloadBlob } from './exporters.js';
import { createEmptyDatabase, customerDedupeKey, customerToInputBlock, deleteCustomerById, normalizeCustomer, normalizeDatabase, normalizePhoneDigits, searchCustomers, serializeDatabase, updateCustomerById, upsertCustomer } from './db.js';
import { connectDriveCloud, driveAuthorizationState, isDriveCloudSyncSupported, synchronizeDatabase } from './drive-sync.js';
import { readCustomerDatabaseText, writeCustomerDatabaseText } from './customer-store.js';

const $=(id)=>document.getElementById(id);
const elements={
  entryFields:$('entryFields'),addAddressButton:$('addAddressButton'),confirmButton:$('confirmButton'),draftCount:$('draftCount'),draftNotice:$('draftNotice'),overflowWarning:$('overflowWarning'),previewArea:$('previewArea'),wordButton:$('wordButton'),pdfButton:$('pdfButton'),printButton:$('printButton'),networkStatus:$('networkStatus'),installButton:$('installButton'),selectAllButton:$('selectAllButton'),clearSelectionButton:$('clearSelectionButton'),deleteSelectedButton:$('deleteSelectedButton'),addressList:$('addressList'),addressCount:$('addressCount'),selectionSummary:$('selectionSummary'),statusMessage:$('statusMessage'),dbSearchInput:$('dbSearchInput'),customerDbList:$('customerDbList'),customerDbCount:$('customerDbCount'),driveSyncButton:$('driveSyncButton'),driveSyncStatus:$('driveSyncStatus')
};
const STORAGE_KEY='adresEtiket.records.v2';
const LEGACY_KEY='adresEtiket.records.v1';
const CUSTOMER_DB_KEY='adresEtiket.customerDb.v1';
let records=[],entries=[],customerDb=createEmptyDatabase(),selectedIds=new Set(),editingId=null,editingCustomerId=null,statusTimer=null,deferredInstallPrompt=null,driveSyncTimer=null,driveSyncRunning=false,driveSyncRetryCount=0,nextEntryOrder=1,customerDbWriteChain=Promise.resolve();
let lastPreviewPages=[];

function cloneRecord(record){return JSON.parse(JSON.stringify(record))}
function makeId(){return crypto.randomUUID?crypto.randomUUID():`adres-${Date.now()}-${Math.random().toString(36).slice(2)}`}
function createEntry(text='',order=null){return {id:makeId(),text,order:order??nextEntryOrder++,createdAt:new Date().toISOString()}}
function ensureEntry(){if(!entries.length)entries.push(createEntry())}
function orderedRecords(){
  records=records.map((record,index)=>({...record,entryOrder:Number.isFinite(record.entryOrder)?record.entryOrder:index+1}))
    .sort((a,b)=>(a.entryOrder-b.entryOrder)||((a.createdAt||'').localeCompare(b.createdAt||'')));
  return records;
}
function saveRecords(){
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify({records:orderedRecords().map(cloneRecord),entries:entries.map((entry)=>({id:entry.id,text:entry.text,order:entry.order,createdAt:entry.createdAt})),nextEntryOrder}))}catch(error){console.warn('Yerel depolama yazılamadı:',error)}
}
function saveCustomerDatabase(){
  customerDb=normalizeDatabase(customerDb);
  const serialized=serializeDatabase(customerDb);
  try{
    if(serialized.length<=3500000)localStorage.setItem(CUSTOMER_DB_KEY,serialized);
    else localStorage.removeItem(CUSTOMER_DB_KEY);
  }catch(error){console.warn('Müşteri veritabanı küçük yerel kopyaya yazılamadı:',error)}
  customerDbWriteChain=customerDbWriteChain.catch(()=>{}).then(async()=>{
    try{await writeCustomerDatabaseText(CUSTOMER_DB_KEY,serialized)}
    catch(error){console.warn('Müşteri veritabanı kalıcı depolamaya yazılamadı:',error)}
  });
}
async function flushCustomerDatabaseWrites(){await customerDbWriteChain}
window.__adresFlushCustomerDatabaseWrites=flushCustomerDatabaseWrites;
function persistCustomerDatabase(sync=true){
  saveCustomerDatabase();
  if(sync)queueDriveSync();
}
function normalizeStored(record,index){return normalizeRecord({...record,id:record.id||makeId(),index,entryOrder:Number.isFinite(record.entryOrder)?record.entryOrder:index+1},index)}
function migrateLegacy(){
  const raw=localStorage.getItem(LEGACY_KEY);
  if(!raw)return[];
  try{
    const legacy=JSON.parse(raw),out=[];
    (legacy.manualEntries||[]).forEach((entry)=>{
      parseRawAddresses(entry).forEach((parsed)=>out.push(normalizeStored({...parsed,id:makeId(),origin:'legacy-manual',entryOrder:out.length+1},out.length)));
    });
    (legacy.csvAddresses||[]).forEach((item)=>{
      const originalRaw=item.raw||item.originalRaw||item.text||(item.lines||[]).join('\n');
      const parsed=parseRawAddresses(originalRaw)[0];
      out.push(normalizeStored({...(parsed||{}),...item,id:makeId(),origin:'legacy-csv',originalRaw,entryOrder:out.length+1},out.length));
    });
    return out;
  }catch{return[]}
}
function restoreRecords(){
  entries=[];nextEntryOrder=1;
  try{
    const stored=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');
    if(stored){
      records=(stored.records||[]).map(normalizeStored).filter((record)=>record.lines.length);
      if(Array.isArray(stored.entries)){
        stored.entries.forEach((item)=>{
          const order=Number.isFinite(item?.order)?item.order:nextEntryOrder;
          entries.push({id:item.id||makeId(),text:String(item?.text||''),order,createdAt:item.createdAt||new Date().toISOString()});
          nextEntryOrder=Math.max(nextEntryOrder,order+1);
        });
      }
      if(!entries.length&&typeof stored.rawText==='string'&&stored.rawText.trim())entries.push(createEntry(stored.rawText));
      nextEntryOrder=Math.max(nextEntryOrder,Number(stored.nextEntryOrder)||1);
    }else{
      records=migrateLegacy();
      try{
        const legacy=JSON.parse(localStorage.getItem(LEGACY_KEY)||'null');
        if(typeof legacy?.rawText==='string'&&legacy.rawText.trim())entries.push(createEntry(legacy.rawText));
      }catch{}
    }
  }catch{records=[]}
  ensureEntry();
  selectedIds=new Set(records.map((record)=>record.id));
}
async function restoreCustomerDatabase(){
  customerDb=createEmptyDatabase();
  try{
    const storedResult=await readCustomerDatabaseText(CUSTOMER_DB_KEY);
    const stored=JSON.parse(storedResult.text||'null');
    if(stored&&Array.isArray(stored.customers))customerDb=normalizeDatabase(stored);
  }catch{
    try{
      const fallback=JSON.parse(localStorage.getItem(CUSTOMER_DB_KEY)||'null');
      if(fallback&&Array.isArray(fallback.customers))customerDb=normalizeDatabase(fallback);
    }catch{}
  }
  const deletedIds=new Set((customerDb.customers||[]).filter((customer)=>customer.deleted).map((customer)=>customer.id));
  let changed=false;
  records.forEach((record)=>{
    if(record.uncertain||(!record.recipient&&!record.address&&!record.phone))return;
    if(record.customerId&&deletedIds.has(record.customerId))return;
    const candidate=normalizeCustomer({...record,id:''});
    const key=customerDedupeKey(candidate);
    const existing=(customerDb.customers||[]).find((customer)=>!customer.deleted&&customerDedupeKey(customer)===key);
    if(existing){
      if(record.customerId!==existing.id){record.customerId=existing.id;changed=true}
      return;
    }
    const result=upsertCustomer(customerDb,record);
    customerDb=result.database;
    if(result.customer?.id&&record.customerId!==result.customer.id){record.customerId=result.customer.id;changed=true}
  });
  if(changed)saveRecords();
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
function draftEntries(){return entries.map((entry,index)=>({entry,draft:autoFormatAddress(entry.text,index)})).filter((item)=>item.entry.text.trim()&&item.draft.lines.length)}
function draftAddresses(){return draftEntries().map((item)=>item.draft)}
function selectedRecords(){return orderedRecords().filter((record)=>selectedIds.has(record.id))}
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
  const activeDraftCount=entries.filter((entry)=>entry.text.trim()).length;
  elements.draftCount.textContent=`${activeDraftCount} taslak`;
  elements.draftNotice.classList.toggle('hidden',!activeDraftCount);
  elements.confirmButton.disabled=!activeDraftCount;
  elements.wordButton.disabled=!printable.length;
  elements.pdfButton.disabled=!printable.length;
  elements.printButton.disabled=!printable.length;
  elements.addressCount.textContent=`${records.length} adres`;
  elements.selectionSummary.textContent=`${printable.length} seçili`;
  if(!previewItems.length){
    const empty=document.createElement('div');empty.className='empty-state';empty.textContent='Adres girildiğinde otomatik A4 önizleme burada görünecek.';elements.previewArea.appendChild(empty);elements.overflowWarning.classList.add('hidden');lastPreviewPages=[];return;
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
function autocompleteQuery(text){
  const value=String(text||'').trim();
  if(value.length<2||value.includes('\n'))return '';
  return value;
}
function exactCustomerMatch(customer,query){
  const textKey=normalizeForMatch(query);
  const digits=normalizePhoneDigits(query)||query.replace(/\D/g,'');
  return Boolean((textKey&&normalizeForMatch(customer.recipient)===textKey)||(digits.length>=10&&customer.phoneNormalized&&customer.phoneNormalized===digits));
}
function renderEntryAutocomplete(card,entry){
  const container=card.querySelector('.autocomplete-list');
  container.innerHTML='';
  const query=autocompleteQuery(entry.text);
  if(!query){container.classList.add('hidden');return}
  const matches=searchCustomers(customerDb,query,6);
  if(!matches.length){container.classList.add('hidden');return}
  if(matches.length===1&&exactCustomerMatch(matches[0],query)){
    const customer=matches[0];
    window.setTimeout(()=>{if(entry.text===query)fillCustomerAddress(customer,entry.id)},350);
  }
  matches.forEach((customer)=>{
    const button=document.createElement('button');button.type='button';button.className='autocomplete-item';button.dataset.customerId=customer.id;button.dataset.entryId=entry.id;
    const name=document.createElement('strong');name.textContent=customer.recipient||customer.phone||'Kayıtlı müşteri';
    const detail=document.createElement('span');detail.textContent=[customer.phone,customer.districtCity].filter(Boolean).join(' · ');
    button.append(name,detail);container.appendChild(button);
  });
  container.classList.remove('hidden');
}
function createEntryCard(entry,index){
  const card=document.createElement('div');card.className='entry-card';card.dataset.entryId=entry.id;
  const top=document.createElement('div');top.className='entry-top';
  const title=document.createElement('label');title.className='entry-title';title.htmlFor=`entry-${entry.id}`;title.textContent=`${index+1}. ADRES`;
  const del=document.createElement('button');del.type='button';del.className='danger edit-button';del.dataset.action='delete-entry';del.textContent='Sil';
  top.append(title,del);
  const textarea=document.createElement('textarea');textarea.id=`entry-${entry.id}`;textarea.className='entry-textarea';textarea.rows=6;textarea.spellcheck=false;textarea.value=entry.text;textarea.placeholder='Adresi buraya girin veya yapıştırın. Kayıtlı müşteri için isim ya da telefon yazın.';
  const hint=document.createElement('div');hint.className='entry-hint';hint.textContent='Enter ve boş satırlar bu alanda ayrı müşteri oluşturmaz.';
  const autocomplete=document.createElement('div');autocomplete.className='autocomplete-list entry-autocomplete hidden';autocomplete.setAttribute('aria-label',`${index+1}. adres için kayıtlı müşteri önerileri`);
  const actions=document.createElement('div');actions.className='entry-actions';
  const confirm=document.createElement('button');confirm.type='button';confirm.className='primary';confirm.dataset.action='confirm-entry';confirm.textContent='Bu adresi onayla';confirm.disabled=!entry.text.trim();
  actions.append(confirm);
  card.append(top,textarea,hint,autocomplete,actions);
  renderEntryAutocomplete(card,entry);
  return card;
}
function renderEntryFields(){
  elements.entryFields.innerHTML='';
  entries.forEach((entry,index)=>elements.entryFields.appendChild(createEntryCard(entry,index)));
}
function fillCustomerAddress(customer,entryId=''){
  let entry=entries.find((item)=>item.id===entryId);
  if(!entry)entry=entries.find((item)=>!item.text.trim());
  if(!entry){entry=createEntry();entries.push(entry)}
  entry.text=customerToInputBlock(customer);
  saveRecords();renderEntryFields();renderPreview();setStatus('Kayıtlı müşteri adresi yalnızca seçilen alana dolduruldu. Kontrol edip onaylayın.');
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
  orderedRecords().forEach((record,index)=>{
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
function renderAll(){renderEntryFields();renderAddressList();renderCustomerDatabase();renderPreview()}
function persistAndRender(){records=orderedRecords().map(normalizeStored);saveRecords();renderAll()}
function confirmOneEntry(entry,index){
  const text=entry.text.trim();
  if(!text)return null;
  const draft=autoFormatAddress(text,index);
  if(!draft.lines.length)return null;
  let customerId='',dbResult=null;
  if(!draft.uncertain){
    dbResult=upsertCustomer(customerDb,draft);
    customerDb=dbResult.database;
    customerId=dbResult.customer?.id||'';
  }
  const record=normalizeStored({...draft,id:makeId(),customerId,origin:'manual',entryOrder:entry.order,createdAt:new Date().toISOString()},records.length);
  records.push(record);
  return {record,dbResult,uncertain:draft.uncertain};
}
function confirmEntryById(entryId){
  const index=entries.findIndex((entry)=>entry.id===entryId);
  if(index<0)return;
  const entry=entries[index];
  const result=confirmOneEntry(entry,index);
  if(!result){setStatus('Önce bu alana adres girin.');return}
  entries.splice(index,1);ensureEntry();
  selectedIds=new Set(records.map((record)=>record.id));
  persistCustomerDatabase();persistAndRender();
  setStatus(result.uncertain?'Adres onaylandı; eksik/şüpheli alanlar nedeniyle müşteri veritabanına kaydedilmedi.':'Adres onaylandı ve merkezi müşteri veritabanına kaydedildi.');
}
function confirmAllEntries(){
  const active=entries.filter((entry)=>entry.text.trim());
  if(!active.length){setStatus('Önce adres girin.');return}
  let confirmed=0,uncertain=0,created=0,updated=0,duplicate=0;
  active.forEach((entry)=>{
    const result=confirmOneEntry(entry,confirmed);
    if(!result)return;
    confirmed+=1;
    if(result.uncertain)uncertain+=1;
    if(result.dbResult?.created)created+=1;
    if(result.dbResult?.updated)updated+=1;
    if(result.dbResult?.duplicate)duplicate+=1;
    const position=entries.findIndex((item)=>item.id===entry.id);
    if(position>=0)entries.splice(position,1);
  });
  ensureEntry();
  selectedIds=new Set(records.map((record)=>record.id));
  persistCustomerDatabase();persistAndRender();
  const dbNote=created||updated?` Veritabanı: ${created} yeni, ${updated} güncellendi.`:(duplicate?' Yinelenen müşteri kaydı oluşturulmadı.':'');
  setStatus(`${confirmed} adres onaylandı ve listeye eklendi.${dbNote}${uncertain?` ${uncertain} adres kontrol gerektirdiği için veritabanına kaydedilmedi.`:''}`);
}
function outputLayout(){
  const printable=selectedRecords();
  return {printable,...layoutAddresses(printable)};
}
function blockIfDraft(){
  if(!entries.some((entry)=>entry.text.trim()))return false;
  alert('Onaylanmamış adres alanı var. Yazdırma veya indirme öncesinde adresleri onaylayın ya da ilgili alanı silin.');
  return true;
}
async function downloadWord(){
  if(blockIfDraft())return;
  const {printable,pages}=outputLayout();
  if(!printable.length)return;
  elements.wordButton.disabled=true;elements.wordButton.textContent='Word hazırlanıyor…';
  try{
    const file=await createWordFile(printable,{pages});
    downloadBlob(`adres-etiketleri-${new Date().toISOString().slice(0,10)}.docx`,file.blob);
  }catch(error){alert(`Word oluşturulamadı: ${error.message}`)}
  finally{elements.wordButton.textContent='Word indir';elements.wordButton.disabled=selectedRecords().length===0}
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
function bindEntryEvents(){
  elements.addAddressButton.addEventListener('click',()=>{
    entries.push(createEntry());saveRecords();renderEntryFields();
    const cards=elements.entryFields.querySelectorAll('.entry-textarea');cards[cards.length-1]?.focus();
  });
  elements.entryFields.addEventListener('input',(event)=>{
    const textarea=event.target.closest('.entry-textarea');if(!textarea)return;
    const card=textarea.closest('.entry-card'),entry=entries.find((item)=>item.id===card?.dataset.entryId);if(!entry)return;
    entry.text=textarea.value;saveRecords();renderPreview();renderEntryAutocomplete(card,entry);
    const confirm=card.querySelector('[data-action="confirm-entry"]');if(confirm)confirm.disabled=!entry.text.trim();
  });
  elements.entryFields.addEventListener('keydown',(event)=>{
    if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){
      const card=event.target.closest('.entry-card');if(card){event.preventDefault();confirmEntryById(card.dataset.entryId)}
    }
  });
  elements.entryFields.addEventListener('click',(event)=>{
    const button=event.target.closest('button');if(!button)return;
    const card=button.closest('.entry-card'),entryId=card?.dataset.entryId||button.dataset.entryId;
    if(button.classList.contains('autocomplete-item')){
      const customer=(customerDb.customers||[]).find((item)=>item.id===button.dataset.customerId&&!item.deleted);
      if(customer)fillCustomerAddress(customer,button.dataset.entryId||entryId);
      return;
    }
    const entry=entries.find((item)=>item.id===entryId);if(!entry)return;
    if(button.dataset.action==='confirm-entry')confirmEntryById(entryId);
    else if(button.dataset.action==='delete-entry'){
      if(entry.text.trim()&&!window.confirm(`${entries.findIndex((item)=>item.id===entryId)+1}. ADRES alanındaki onaylanmamış metin silinsin mi?`))return;
      entries=entries.filter((item)=>item.id!==entryId);ensureEntry();saveRecords();renderEntryFields();renderPreview();setStatus('Adres alanı silindi.');
    }
  });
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
}
function updateNetworkStatus(){
  const online=navigator.onLine;
  elements.networkStatus.textContent=online?'Çevrimiçi':'Çevrimdışı';
  elements.networkStatus.classList.toggle('offline',!online);
}
async function refreshDriveAuthorization(){
  if(!isDriveCloudSyncSupported()){
    elements.driveSyncButton.disabled=true;
    setDriveStatus('Doğrudan Drive senkronizasyonu desteklenmiyor','unsupported');
    return;
  }
  elements.driveSyncButton.disabled=false;
  const state=await driveAuthorizationState();
  if(state.status==='authorized'){
    setDriveStatus('Drive bulut senkronizasyonu hazır','ready');
    queueDriveSync(true);
  }else if(state.status==='permission-required'){
    setDriveStatus('Drive yetkisi yenilenmeli','permission');
  }else if(state.status==='not-configured'){
    setDriveStatus('Drive bulut yapılandırması bekleniyor','permission');
  }else{
    setDriveStatus('Drive senkronizasyonu kapalı','off');
  }
}
function scheduleDriveSyncRetry(){
  if(driveSyncRetryCount>=5)return;
  const delay=Math.min(30000,1500*(2**driveSyncRetryCount));
  driveSyncRetryCount+=1;
  clearTimeout(driveSyncTimer);
  driveSyncTimer=setTimeout(runDriveSync,delay);
}
async function runDriveSync(){
  if(driveSyncRunning)return;
  driveSyncRunning=true;
  try{
    const result=await synchronizeDatabase(customerDb,{interactive:false});
    if(result.status==='synced'){
      driveSyncRetryCount=0;
      const before=JSON.stringify(customerDb.customers||[]);
      customerDb=normalizeDatabase(result.database);
      saveCustomerDatabase();
      if(JSON.stringify(customerDb.customers||[])!==before)renderAll();
      setDriveStatus(result.wrote?'Drive bulutta eşitlendi':'Drive bulut veritabanı güncel','synced');
    }else if(result.status==='permission-required'){
      driveSyncRetryCount=0;
      setDriveStatus('Drive yetkisi yenilenmeli','permission');
    }else if(result.status==='not-authorized'){
      driveSyncRetryCount=0;
      setDriveStatus('Drive senkronizasyonu kapalı','off');
    }else if(result.status==='not-configured'){
      driveSyncRetryCount=0;
      setDriveStatus('Drive bulut yapılandırması bekleniyor','permission');
    }else if(result.status==='unsupported'){
      driveSyncRetryCount=0;
      setDriveStatus('Doğrudan Drive senkronizasyonu desteklenmiyor','unsupported');
    }else if(result.status==='conflict'){
      driveSyncRetryCount=0;
      setDriveStatus('Drive dosyası korunuyor','conflict');
    }else{
      setDriveStatus('Drive senkronizasyonu bekliyor','error');
      scheduleDriveSyncRetry();
    }
  }catch(error){
    console.warn('Drive senkronizasyonu başarısız:',error);
    setDriveStatus('Drive senkronizasyonu bekliyor','error');
    scheduleDriveSyncRetry();
  }finally{
    driveSyncRunning=false;
  }
}
function queueDriveSync(immediate=false){
  clearTimeout(driveSyncTimer);
  if(immediate){driveSyncTimer=setTimeout(runDriveSync,50);return}
  driveSyncTimer=setTimeout(runDriveSync,800);
}
async function connectDrive(){
  try{
    await connectDriveCloud();
    const result=await synchronizeDatabase(customerDb,{interactive:true});
    if(result.status==='synced'){
      driveSyncRetryCount=0;
      customerDb=normalizeDatabase(result.database);saveCustomerDatabase();renderAll();setDriveStatus('Drive bulut veritabanı eşitlendi','synced');setStatus('Doğrudan Drive bulut senkronizasyonu açıldı.');
    }else{
      setDriveStatus(result.message||'Drive senkronizasyonu açılamadı','error');
      if(result.status==='error')scheduleDriveSyncRetry();
    }
  }catch(error){
    if(error?.name!=='AbortError')setStatus(`Drive senkronizasyonu açılamadı: ${error.message}`,true);
    setDriveStatus('Drive senkronizasyonu kapalı','off');
  }
}
async function registerServiceWorker(){
  if(!('serviceWorker'in navigator))return;
  try{
    const hadController=Boolean(navigator.serviceWorker.controller);
    const registration=await navigator.serviceWorker.register('./sw.js');
    registration.update?.();
    if(registration.waiting)registration.waiting.postMessage({type:'SKIP_WAITING'});
    registration.addEventListener('updatefound',()=>{
      const worker=registration.installing;
      worker?.addEventListener('statechange',()=>{if(worker.state==='installed'&&navigator.serviceWorker.controller)worker.postMessage({type:'SKIP_WAITING'})});
    });
    let skipInitialClaim=!hadController;
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if(skipInitialClaim){skipInitialClaim=false;return}
      if(sessionStorage.getItem('adresEtiket.swReloaded'))return;
      sessionStorage.setItem('adresEtiket.swReloaded','1');window.location.reload();
    });
  }catch(error){console.warn('Service worker kaydedilemedi:',error)}
}
function bindEvents(){
  bindEntryEvents();
  elements.confirmButton.addEventListener('click',confirmAllEntries);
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
async function init(){
  if(document.fonts?.load){
    try{
      await Promise.race([
        document.fonts.load(`16pt "${LABEL_LAYOUT.fontFamily}"`),
        new Promise((resolve)=>setTimeout(resolve,2500))
      ]);
    }catch(error){console.warn('Archivo Black ölçüm öncesi yüklenemedi:',error)}
  }
  restoreRecords();await restoreCustomerDatabase();bindEvents();updateNetworkStatus();renderAll();registerServiceWorker();refreshDriveAuthorization();
}
init();

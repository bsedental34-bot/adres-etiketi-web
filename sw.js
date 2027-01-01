const CACHE_VERSION = 'public-2027-01-01-390f1e354440cb57';
const CACHE_NAME = `guven-dental-adres-${CACHE_VERSION}`;
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './src/css/app.css',
  './src/js/app.js',
  './src/js/db.js',
  './src/js/customer-store.js',
  './src/js/docx.js',
  './src/js/drive-sync.js',
  './src/js/exporters.js',
  './src/js/geo.js',
  './src/js/geo-data.js',
  './src/js/labels.js',
  './src/js/parser.js',
  './src/js/pdf.js',
  './src/js/ttf.js',
  './assets/fonts/archivo-black/ArchivoBlack-Regular.ttf',
  './assets/fonts/archivo-black/LICENSE.md',
  './assets/fonts/archivo-black/FONTLOG.txt',
  './assets/fonts/archivo-black/AUTHORS.txt',
  './assets/fonts/archivo-black/CONTRIBUTORS.txt',
  './assets/fonts/archivo-black/SOURCE.json',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png'
];
self.addEventListener('install',(event)=>{
  event.waitUntil(caches.open(CACHE_NAME).then((cache)=>cache.addAll(CORE_ASSETS)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',(event)=>{
  event.waitUntil(caches.keys().then((keys)=>Promise.all(keys.filter((key)=>key!==CACHE_NAME).map((key)=>caches.delete(key)))).then(()=>self.clients.claim()));
});
self.addEventListener('message',(event)=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('fetch',(event)=>{
  const {request}=event;
  if(request.method!=='GET')return;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin)return;
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).then((response)=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then((cache)=>cache.put('./index.html',copy))}
      return response;
    }).catch(()=>caches.match('./index.html')));
    return;
  }
  event.respondWith(caches.match(request).then((cached)=>cached||fetch(request).then((response)=>{
    if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then((cache)=>cache.put(request,copy))}
    return response;
  })));
});

/* Service worker — ADS Rilievi (Fasi 1-2)
   Strategia: cache-first sui file dell'applicazione (l'app deve funzionare integralmente senza rete);
   config.js dalla memoria e aggiornato in sottofondo (un cambio dell'indirizzo di sincronizzazione vale dall'avvio successivo);
   nessuna cache per le chiamate al servizio Google e per l'elenco dei punti pianificati.
   Le cache di questa app si chiamano "ads-rilievi-…": all'attivazione si eliminano solo quelle,
   perché sullo stesso sito ci sono altre app (NRL Rilievi) con le loro cache. */
const CACHE = 'ads-rilievi-v1';
const FILE = [
  './', './index.html', './config.js', './dati.js', './schede.js', './app.js',
  './manifest.webmanifest', './icon-192.png', './icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(k => Promise.all(k.filter(x => x.startsWith('ads-rilievi-') && x !== CACHE).map(x => caches.delete(x))))
    .then(() => self.clients.claim()));
});

/* la pagina può chiedere di ricontrollare la cache (se un'altra app dello stesso sito l'avesse svuotata) */
self.addEventListener('message', e => {
  if (e.data === 'ripristina-cache') e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILE)).catch(() => {}));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.hostname.includes('script.google.com') || url.hostname.includes('googleusercontent.com') || e.request.method !== 'GET') return;
  if (url.pathname.endsWith('punti_pianificati.geojson')) return;
  if (url.pathname.endsWith('/config.js')) {
    // subito la copia in memoria (l'avvio non deve mai aspettare la rete, nemmeno con poco segnale); intanto si aggiorna per la volta dopo
    const copia = caches.open(CACHE).then(c => c.match(e.request));
    const rete = fetch(e.request).then(r => {
      if (r.ok) { const k = r.clone(); caches.open(CACHE).then(c => c.put(e.request, k)); }
      return r;
    });
    e.respondWith(copia.then(hit => hit || rete));
    e.waitUntil(rete.catch(() => {}));
    return;
  }
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok && url.origin === location.origin) {
        const copia = r.clone();
        caches.open(CACHE).then(c => c.put(e.request, copia));
      }
      return r;
    }).catch(() => caches.match('./index.html')))
  );
});

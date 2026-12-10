// Service worker: guarda só a "casca" do app (abre rápido e sem internet).
// Preços NUNCA vêm do cache: API, CEP, Leaflet (CDN) e os quadros do mapa vão sempre à rede.
const VERSAO = 'cestou-v5';
const CASCA = [
  './', './index.html', './css/app.css', './manifest.webmanifest',
  './js/app.js', './js/api.js', './js/atalhos.js', './js/config.js', './js/format.js', './js/grafico.js', './js/lista.js',
  './js/local.js', './js/mapa.js', './js/qr.js',
  './icons/cestou.svg', './icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/rest/')) return;
  // Rede primeiro (pega versão nova), cache se estiver sem internet
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        const copia = r.clone();
        caches.open(VERSAO).then((c) => c.put(e.request, copia));
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r ?? caches.match('./index.html'))),
  );
});

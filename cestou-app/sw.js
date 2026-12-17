// Service worker: guarda só a "casca" do app (abre rápido e sem internet).
// Preços NUNCA vêm do cache: API, CEP, Leaflet (CDN) e os quadros do mapa vão sempre à rede.
const VERSAO = 'cestou-v11';
const CASCA = [
  './', './index.html', './css/app.css', './manifest.webmanifest',
  './js/app.js', './js/api.js', './js/atalhos.js', './js/config.js', './js/format.js', './js/grafico.js', './js/leitor.js', './js/lista.js',
  './js/local.js', './js/mapa.js', './js/nfce.js', './js/qr.js', './js/recentes.js',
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
  // "Compartilhar" do Android (share_target do manifest, POST): o conteúdo (pode ter link com token da SEFAZ)
  // volta para o app no fragmento #, que não vai a servidor, log nem cache.
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/compartilhar')) {
    e.respondWith(e.request.formData().then((d) => {
      const q = new URLSearchParams();
      for (const k of ['title', 'text', 'url']) if (typeof d.get(k) === 'string' && d.get(k)) q.set(k, d.get(k));
      return Response.redirect(new URL(`./#/compartilhado?${q}`, self.registration.scope).href, 303);
    }));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/rest/') || url.pathname.includes('/functions/')) return;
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

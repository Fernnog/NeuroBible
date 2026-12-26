const BASE_PATH = '/NeuroBible/';
const CACHE_PREFIX = 'neurobible-';
const CACHE_NAME = `${CACHE_PREFIX}v1.5.6`;

const CORE_ASSETS = [
  `${BASE_PATH}`,
  `${BASE_PATH}index.html`,
  `${BASE_PATH}css/structure.css`,
  `${BASE_PATH}css/components.css`,
  `${BASE_PATH}manifest.json`
];

// Pré-cache inicial + ativação imediata da nova versão do Service Worker
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

// Permite ativação imediata via postMessage do index.html
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Limpa exclusivamente caches antigos do NeuroBible (preserva outros apps em fernnog.github.io)
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;

  // Ignora métodos não-GET, origens externas e outros repositórios do mesmo domínio
  if (request.method !== 'GET') return;
  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) return;
  if (!requestUrl.pathname.startsWith(BASE_PATH)) return;

  const isStaticImage = /\.(?:png|jpg|jpeg|svg|webp|ico)$/i.test(requestUrl.pathname);

  if (isStaticImage) {
    // Cache-First com fallback de rede para imagens estáticas do NeuroBible
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(response => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
        }
        return response;
      }))
    );
    return;
  }

  // Network-First com fallback offline para HTML, CSS, JS e JSON do NeuroBible
  event.respondWith(
    fetch(request)
      .then(response => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

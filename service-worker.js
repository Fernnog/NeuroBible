// service-worker.js - V1.5.1 (PWA Installability Fix)

const CACHE_NAME = 'neurobible-v1.5.1-PWA-FIX';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    // Arquivos de Estilo (Nova Estrutura)
    './css/structure.css',
    './css/components.css',
    // Assets Estáticos do PWA (favicon agora é inline SVG no index.html)
    './manifest.json',
    './images/icon-192.png',
    './images/icon-512.png',
    // Arquivos da Arquitetura Modular
    './js/main.js',
    './js/core.js',
    './js/storage.js',
    './js/ui-dashboard.js',
    './js/flashcard.js',
    './js/srs-engine.js',
    './js/utils.js',
    './js/changelog.js',
    './js/firebase.js'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            console.log('[Service Worker] Caching modular assets (v1.5.1)');
            const results = await Promise.allSettled(
                ASSETS_TO_CACHE.map(async (url) => {
                    const request = new Request(url, { cache: 'reload' });
                    const response = await fetch(request);
                    if (!response.ok) {
                        throw new Error(`HTTP ${response.status} ao carregar ${url}`);
                    }
                    await cache.put(request, response);
                })
            );

            results.forEach((result) => {
                if (result.status === 'rejected') {
                    console.warn('[Service Worker] Asset ignorado no pré-cache:', result.reason);
                }
            });
        })
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keyList) => {
            return Promise.all(keyList.map((key) => {
                if (key !== CACHE_NAME) {
                    console.log('[Service Worker] Removing old cache', key);
                    return caches.delete(key);
                }
            }));
        })
    );
    self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        caches.match(event.request)
            .then((response) => {
                return response || fetch(event.request);
            })
    );
});

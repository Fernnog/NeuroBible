// service-worker.js - V1.5.2 (WebAPK & PWA Installability Fix)

const CACHE_NAME = 'neurobible-v1.5.2-PWA-INSTALL';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './css/structure.css',
    './css/components.css',
    './images/icon-192.png',
    './images/icon-512.png',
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

// Remove a flag `redirected` de respostas cacheadas (evita bloqueio do Chromium em navegações)
async function cleanResponse(response) {
    if (!response || !response.redirected) return response;
    const body = await response.blob();
    return new Response(body, {
        headers: response.headers,
        status: response.status,
        statusText: response.statusText
    });
}

// Valida que ícones PNG realmente retornaram imagem PNG (evita cachear fallback HTML 200 OK)
function isValidAssetResponse(url, response) {
    if (!response || !response.ok) return false;
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (url.endsWith('.png') && !contentType.includes('image/png')) {
        return false;
    }
    return true;
}

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            console.log('[Service Worker] Pré-carregando assets (v1.5.2)');
            const results = await Promise.allSettled(
                ASSETS_TO_CACHE.map(async (url) => {
                    const response = await fetch(new Request(url, { cache: 'reload' }));
                    if (!isValidAssetResponse(url, response)) {
                        const type = response.headers.get('content-type') || 'desconhecido';
                        throw new Error(`Asset inválido (${response.status} · ${type}): ${url}`);
                    }
                    const safeResponse = await cleanResponse(response);
                    await cache.put(url, safeResponse);
                })
            );

            results.forEach((result) => {
                if (result.status === 'rejected') {
                    console.error('[Service Worker] Falha de integridade no pré-cache:', result.reason);
                }
            });
        })
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keyList) =>
                Promise.all(
                    keyList
                        .filter((key) => key !== CACHE_NAME)
                        .map((key) => {
                            console.log('[Service Worker] Removendo cache antigo:', key);
                            return caches.delete(key);
                        })
                )
            )
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) return;

    // 1. Manifest e Service Worker: sempre direto da rede para o WebAPK ler a versão atual
    if (url.pathname.endsWith('manifest.json') || url.pathname.endsWith('service-worker.js')) {
        event.respondWith(
            fetch(new Request(event.request, { cache: 'no-cache' }))
                .catch(() => caches.match(event.request))
        );
        return;
    }

    // 2. Navegação (HTML / start_url): Network-First com fallback offline seguro
    if (event.request.mode === 'navigate') {
        event.respondWith(
            fetch(event.request)
                .then(async (networkResponse) => {
                    if (networkResponse && networkResponse.ok) {
                        const safeCopy = await cleanResponse(networkResponse.clone());
                        const cache = await caches.open(CACHE_NAME);
                        await cache.put('./index.html', safeCopy);
                    }
                    return networkResponse;
                })
                .catch(async () => {
                    return (
                        (await caches.match('./index.html')) ||
                        (await caches.match('./')) ||
                        Response.error()
                    );
                })
        );
        return;
    }

    // 3. Assets estáticos: Cache-First com gravação protegida
    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            if (cachedResponse) return cachedResponse;

            return fetch(event.request).then(async (networkResponse) => {
                if (
                    networkResponse &&
                    networkResponse.type === 'basic' &&
                    isValidAssetResponse(url.pathname, networkResponse)
                ) {
                    const safeCopy = await cleanResponse(networkResponse.clone());
                    const cache = await caches.open(CACHE_NAME);
                    await cache.put(event.request, safeCopy);
                }
                return networkResponse;
            });
        })
    );
});

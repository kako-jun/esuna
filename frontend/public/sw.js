// Build date is stamped into CACHE_NAME at build time (in the output, not this source file)
const CACHE_NAME = 'esuna-__BUILD_DATE__'

const PRECACHE_URLS = ['/', '/manifest.webmanifest']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  )
})

// クライアントからの明示的な更新要求(install で skipWaiting 済みなら通常は不要)
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        // 古い版のアプリのキャッシュだけ消す。ダウンロードした声のキャッシュ(esuna-voice-v<N>)は別物なので残す
        Promise.all(
          names
            .filter((name) => /^esuna-\d{4}-\d{2}-\d{2}$/.test(name) && name !== CACHE_NAME)
            .map((name) => caches.delete(name))
        )
      )
  )
  self.clients.claim()
})

// Network-first strategy: always try network, fall back to cache when offline
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  // Don't intercept blob: or data: URLs
  const url = event.request.url
  if (url.startsWith('blob:') || url.startsWith('data:')) return
  // Don't intercept cross-origin requests (API calls etc.)
  if (!url.startsWith(self.location.origin)) return

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const clone = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone))
        }
        return response
      })
      .catch(() =>
        caches
          .match(event.request)
          .then((cached) => cached || new Response('Offline', { status: 503 }))
      )
  )
})

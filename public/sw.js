const CACHE_NAME = 'bros-pwa-v2';
const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png'
];

function safeNotificationUrl(raw) {
  try {
    const u = new URL(String(raw || '/'), self.location.origin);
    if (u.origin !== self.location.origin) return '/';
    // Only allow same-origin app navigations.
    return u.pathname + u.search + u.hash;
  } catch (_) {
    return '/';
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return; // don't intercept cross-origin requests

  // Navigation: network-first, fallback to cached app shell.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match('/index.html')) || (await caches.match('/')) || new Response('Offline', { status: 503, statusText: 'Offline' }))
    );
    return;
  }

  // Static same-origin assets: cache-first for allowlisted shell files, otherwise network.
  const isShellAsset = APP_SHELL_ASSETS.includes(reqUrl.pathname);
  if (isShellAsset) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
          }
          return res;
        });
      }).catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Default: network, no aggressive runtime caching for dynamic/sensitive responses.
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});

// Background Sync: retry queued actions when connectivity returns
self.addEventListener('sync', (event) => {
  if (event.tag === 'bros-sync-messages') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: 'BROS_SYNC_COMPLETE' }));
      })
    );
  }
});

// Periodic Sync: refresh cached app shell in the background
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'bros-content-refresh') {
    event.waitUntil(
      caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_ASSETS)).catch(() => {})
    );
  }
});

// Push Notifications: display incoming push notifications
self.addEventListener('push', (event) => {
  let data = { title: 'BROS', body: 'Tienes un nuevo mensaje.', url: '/' };
  if (event.data) {
    try {
      data = { ...data, ...event.data.json() };
    } catch (_) {
      data.body = event.data.text();
    }
  }
  const targetUrl = safeNotificationUrl(data.url || '/');
  event.waitUntil(
    self.registration.showNotification(String(data.title || 'BROS').slice(0, 80), {
      body: String(data.body || '').slice(0, 240),
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      vibrate: [100, 50, 100],
      data: { url: targetUrl }
    })
  );
});

// Notification Click: focus existing app window or open a new one
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = safeNotificationUrl((event.notification.data && event.notification.data.url) || '/');
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        try {
          if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
            return client.focus().then((focused) => {
              // Best-effort navigation message; app can ignore if unsupported.
              try { focused.postMessage({ type: 'BROS_NOTIFICATION_NAVIGATE', url: targetUrl }); } catch (_) {}
              return focused;
            }).catch(() => client.focus());
          }
        } catch (_) {}
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});

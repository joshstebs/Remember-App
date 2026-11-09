// App shell cache. Documents are network-first so a deploy reaches installed
// PWAs; hashed build assets can be reused from cache and fall back to the network.
const CACHE = 'remember-v2';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => {})
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('push', (e) => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {
    data = { body: e.data ? e.data.text() : '' };
  }
  const title = data.title || 'Remember';
  const tag = data.tag || title;
  e.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  const target = new URL(url, self.location.origin);
  if (target.origin !== self.location.origin) return;
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) {
        if (!String(w.url || '').startsWith(self.location.origin)) continue;
        w.postMessage({ type: 'remember-navigate', url: target.pathname + target.search });
        if (typeof w.focus === 'function') await w.focus();
        return;
      }
      await self.clients.openWindow(target.href);
    })()
  );
});

function sameOrigin(request) {
  try {
    return new URL(request.url).origin === self.location.origin;
  } catch {
    return false;
  }
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !sameOrigin(e.request)) return;
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/')) return;

  const hashed = url.pathname.startsWith('/_next/static/');
  e.respondWith(
    (async () => {
      if (hashed) {
        const hit = await caches.match(e.request);
        if (hit) return hit;
      }
      try {
        const res = await fetch(e.request);
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      } catch {
        const hit = (await caches.match(e.request)) || (e.request.mode === 'navigate' ? await caches.match('/') : null);
        return hit || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })()
  );
});

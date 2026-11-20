'use strict';
// Model URLs are content-versioned. Let the HTTP cache revalidate assets, so
// an already-installed worker cannot pin obsolete GLBs in a second cache.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('stillroom-v')).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

'use strict';
/* 静间 Stillroom Service Worker：仅缓存大体积不变资产（three.js/图标/og），
   HTML 与 WS 永不经缓存，避免页面更新时的版本错配。升级资产时改 CACHE 名。 */
var CACHE = 'stillroom-v4a'; /* v4a：+vendor/loaders 预缓存，GLB 走按需缓存 */

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) {
        return c.addAll(['/vendor/three.module.js', '/vendor/loaders/GLTFLoader.js', '/vendor/loaders/utils/BufferGeometryUtils.js', '/icon-192.png', '/icon-512.png', '/og.png']);
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (ks) {
        return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  var cacheable = u.pathname === '/vendor/three.module.js' ||
    u.pathname.indexOf('/vendor/loaders/') === 0 ||
    u.pathname.indexOf('/assets/models/') === 0 ||
    u.pathname === '/icon-192.png' || u.pathname === '/icon-512.png' || u.pathname === '/og.png';
  if (!cacheable) return; /* 其余请求走网络，不拦截 */
  e.respondWith(
    caches.match(e.request).then(function (hit) {
      if (hit) return hit;
      return fetch(e.request).then(function (res) {
        if (res.ok) {
          var clone = res.clone();
          caches.open(CACHE).then(function (c) { c.put(e.request, clone); });
        }
        return res;
      });
    })
  );
});

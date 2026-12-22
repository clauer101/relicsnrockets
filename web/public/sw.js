// Kill switch for the retired sprite-cache service worker. Browsers that still hold the old
// worker fetch this file, activate it, and it removes its caches and itself. It has no
// fetch or push handlers. Safe to delete after 2027-03.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('empire-sprites')).map((k) => caches.delete(k)));
    await self.registration.unregister();
  })());
});

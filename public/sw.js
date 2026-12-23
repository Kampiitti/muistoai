// Replaces the service worker left in visitors' browsers by the previous site,
// clears its caches, removes itself and reloads any open muisto.ai tabs.
// Keep this file in public/ for a few months so returning visitors pick it up.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.registration.unregister()
      for (const key of await caches.keys()) await caches.delete(key)
      for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url)
    })(),
  )
})

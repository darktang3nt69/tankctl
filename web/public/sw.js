// TankCtl's service worker: shows alerts the hub pushes, and opens the app when the hub cannot be reached.
// Only the app's own files are kept. Nothing from /api is cached here: signing out must leave no data behind.
const CACHE = 'tankctl-app-v1'
const KEEP = /^\/(assets\/|icon-|favicon|manifest)/

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.add('/'))) })
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

async function page(request) {
  const cache = await caches.open(CACHE)
  const r = await fetch(request).catch(() => null)
  if (r && r.ok) { await cache.put('/', r.clone()); return r }
  if (r && r.status < 500) return r
  return (await cache.match('/')) ?? r ?? Response.error()
}

async function file(request) {
  const cache = await caches.open(CACHE)
  const had = await cache.match(request)
  if (had) return had
  const r = await fetch(request)
  if (r.ok) {
    await cache.put(request, r.clone())
    const keys = await cache.keys()                                  // old builds' files: drop the oldest beyond a cap
    await Promise.all(keys.slice(0, Math.max(0, keys.length - 120)).map((k) => cache.delete(k)))
  }
  return r
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/fw/')) return
  if (e.request.mode === 'navigate') e.respondWith(page(e.request))
  else if (KEEP.test(url.pathname)) e.respondWith(file(e.request))
})

self.addEventListener('push', (e) => {
  const n = e.data.json()
  e.waitUntil(self.registration.showNotification(n.title, {
    body: n.body, icon: '/icon-192.png', tag: `${n.rule_id}/${n.tank_id}/${n.subject}`, renotify: true, data: n,
    actions: n.kind === 'resolved' || !n.rule_id ? [] : [{ action: 'ack', title: 'Acknowledge' }],
  }))
})

async function acknowledge(n) {
  const me = await fetch('/api/v1/auth/me').then((r) => (r.ok ? r.json() : Promise.reject()))
  const url = `/api/v1/alerts/${n.rule_id}/${encodeURIComponent(n.tank_id)}/ack?subject=${encodeURIComponent(n.subject)}`
  const r = await fetch(url, { method: 'POST', headers: me.csrf ? { 'X-TankCtl-CSRF': me.csrf } : {} })
  if (!r.ok && r.status !== 409) throw new Error()                   // 409: it is no longer firing
}

self.addEventListener('notificationclick', (e) => {
  const n = e.notification.data
  e.notification.close()
  if (e.action === 'ack') {
    e.waitUntil(acknowledge(n).catch(() => self.registration.showNotification('Not acknowledged', { body: 'Open TankCtl to acknowledge the alert.', icon: '/icon-192.png', data: n })))
    return
  }
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((all) => (all[0] ? all[0].focus() : self.clients.openWindow('/alerts'))))
})

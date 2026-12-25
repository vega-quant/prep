/* Offline service worker. Build 1798190278. Shell files are precached; the app's files come from the cache filled by shell.js. */
const SHELL = 'tp-shell-1798190278', META = 'tp-meta';
const FILES = ['./', 'install.html', 'shell.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const BASE = new URL('./', self.location).href;
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(SHELL);
  await c.addAll(FILES.map(f => new Request(new URL(f, BASE), { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('tp-shell-') && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); u.search = ''; u.hash = '';
  if (e.request.method !== 'GET' || !u.href.startsWith(BASE)) return;
  const rel = u.href.slice(BASE.length);
  if (rel === 'version.json' || rel.startsWith('pack-') || rel === 'sw.js') return;
  if (rel === 'app' || rel.startsWith('app/')) return e.respondWith(fromApp(rel === 'app' || rel === 'app/' ? BASE + 'app/index.html' : u.href, e.request.mode));
  e.respondWith((async () => (await (await caches.open(SHELL)).match(rel === 'index.html' ? BASE : u.href)) || fetch(e.request))());
});
async function fromApp(href, mode) {
  const a = await (await caches.open(META)).match(BASE + '__active');
  if (a) { const r = await (await caches.open((await a.json()).cache)).match(href); if (r) return r; }
  // nothing stored (first visit, or the system freed the space): back to the installer
  if (mode === 'navigate') return new Response('<!DOCTYPE html><script>location.replace("../")</script>', { headers: { 'Content-Type': 'text/html' } });
  return new Response('', { status: 404 });
}

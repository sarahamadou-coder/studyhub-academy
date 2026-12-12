// Cache uniquement l'interface statique (coquille applicative).
// Ne met JAMAIS en cache les cours, les réponses API Supabase, les jetons ni les données privées.
const CACHE = 'studyhub-shell-v4';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/config.js',
  './js/accounts.js',
  './js/data.js',
  './js/storage.js',
  './js/quiz.js',
  './js/flashcards.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('studyhub-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  if (url.pathname.includes('/__local_dev__/') || url.pathname.endsWith('.json')) return;

  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const fresh = await fetch(r);
      if (fresh.ok && (r.mode === 'navigate' || /\.(?:html|css|js)$/i.test(url.pathname) || url.pathname === scope.pathname)) {
        await c.put(r, fresh.clone());
      }
      return fresh;
    } catch {
      const cached = await c.match(r, {ignoreSearch: true});
      if (cached) return cached;
      if (r.mode === 'navigate') return (await c.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});

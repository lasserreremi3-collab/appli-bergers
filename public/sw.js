// Service worker des Bergers : affiche les notifications envoyées par la synchro (Firebase Cloud Messaging),
// même quand l'appli est fermée, et ouvre le bon écran quand on touche la notification.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }
  const v = d.data || d;
  const titre = v.titre || (d.notification && d.notification.title) || 'Bergers du Seignanx';
  e.waitUntil(self.registration.showNotification(titre, {
    body: v.corps || (d.notification && d.notification.body) || '',
    icon: '/logo-contrat.png', badge: '/logo-contrat.png', tag: v.tag || undefined,
    data: { lien: v.lien || '/' }
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const lien = (e.notification.data && e.notification.data.lien) || '/';
  e.waitUntil((async () => {
    const fen = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Appli déjà ouverte (ou en veille) : on lui dit où aller, puis on la met au premier plan.
    for (const c of fen) {
      if (!c.url.startsWith(self.location.origin)) continue;
      c.postMessage({ type: 'ouvrir', lien });
      try { await c.focus(); } catch {}
      return;
    }
    await self.clients.openWindow(lien);
  })());
});

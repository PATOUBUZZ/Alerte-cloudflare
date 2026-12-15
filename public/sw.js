/* =====================================================================
   sw.js — Service worker : affiche les notifications Web Push.

   Ce fichier est exécuté par le navigateur EN ARRIÈRE-PLAN, sans onglet
   ouvert. Quand le moteur envoie un push, Android (via FCM) réveille
   Chrome le temps d'exécuter l'événement "push" ci-dessous, qui affiche
   la notification système. Puis Chrome se rendort.

   Il doit être servi à la racine du site (portée = tout le site).
   ===================================================================== */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Market Alerts", body: event.data?.text() };
  }

  const title = data.title || "Market Alerts";
  const options = {
    body: data.body || "",
    icon: "icons/icon-192.png",
    badge: "icons/badge-72.png",
    tag: data.tag,                 // regroupe les alertes du même symbole
    renotify: true,                // vibre même si une notif du même tag existe
    requireInteraction: data.direction === "buy" || data.direction === "sell",
    vibrate: [200, 100, 200],
    data: { url: data.url || "/app.html#historique" },
  };

  // waitUntil : empêche le navigateur de s'arrêter avant l'affichage
  event.waitUntil(self.registration.showNotification(title, options));
});

// Clic sur la notification : ouvre (ou ramène au premier plan) l'application
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/app.html", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin)) {
        await client.focus();
        return client.navigate(url);
      }
    }
    return self.clients.openWindow(url);
  })());
});

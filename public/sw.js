/* =====================================================================
   sw.js — Service worker de l'application (PWA).

   Ce fichier est exécuté par le navigateur EN ARRIÈRE-PLAN, sans onglet
   ouvert. Il a trois rôles :
     1. NOTIFICATIONS : quand le moteur envoie un push, Android (via FCM)
        réveille le navigateur le temps d'exécuter l'événement "push"
        ci-dessous, qui affiche la notification système.
     2. APPLICATION INSTALLABLE : sa présence (avec manifest.json) permet
        d'installer le site comme une application (icône, plein écran).
     3. HORS LIGNE : les pages et fichiers du site sont gardés en cache.
        Stratégie « réseau d'abord » : en ligne, on prend TOUJOURS la
        dernière version (aucune vieille version après une mise à jour) ;
        hors ligne, on affiche la copie en cache ou la page offline.html.
        Les appels à /api/ ne sont JAMAIS mis en cache (données privées).

   Il doit être servi à la racine du site (portée = tout le site).
   Changer CACHE_VERSION force le nettoyage des anciens caches.
   ===================================================================== */

const CACHE_VERSION = "ma-v3";
const PRECACHE = [
  "/", "/index.html", "/app.html", "/admin.html", "/offline.html", "/css/style.css", "/manifest.json",
  "/performances.html", "/cgu.html",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/badge-96.png",
];

/**
 * Cloudflare Pages redirige /app.html vers /app : une réponse « redirigée »
 * ne peut pas être resservie telle quelle pour une page, on en fait une copie propre.
 */
async function storable(resp) {
  if (!resp.redirected) return resp;
  return new Response(await resp.blob(), { status: resp.status, statusText: resp.statusText, headers: resp.headers });
}

/** Clés équivalentes : /app.html ⇄ /app, / ⇄ /index.html */
function variants(pathname) {
  if (pathname === "/" || pathname === "/index.html" || pathname === "/index") return ["/", "/index.html", "/index"];
  if (pathname.endsWith(".html")) return [pathname, pathname.slice(0, -5)];
  return [pathname, `${pathname}.html`];
}

async function fromCache(url) {
  for (const p of variants(url.pathname)) {
    const hit = await caches.match(new URL(p, self.location.origin).href, { ignoreSearch: true });
    if (hit) return hit;
  }
  return null;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // Une ressource absente ne doit pas empêcher l'installation
    await Promise.all(PRECACHE.map(async (url) => {
      try {
        const resp = await fetch(url, { cache: "no-cache" });
        if (resp.ok) await cache.put(url, await storable(resp));
      } catch { /* hors ligne pendant l'installation : tant pis */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE_VERSION) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Seulement les GET du site lui-même ; jamais l'API ni Google (connexion)
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  event.respondWith((async () => {
    try {
      const fresh = await fetch(req);
      if (fresh.ok && fresh.type === "basic") {
        const copy = fresh.clone();
        event.waitUntil((async () => {
          const c = await caches.open(CACHE_VERSION);
          await c.put(new URL(url.pathname, url.origin).href, await storable(copy));
        })().catch(() => {}));
      }
      return fresh;
    } catch {
      // Hors ligne : copie en cache (sans tenir compte de ?source=pwa), sinon page hors ligne
      const cached = await fromCache(url);
      if (cached) return cached;
      if (req.mode === "navigate") return (await fromCache(new URL("/offline.html", url.origin))) || Response.error();
      return Response.error();
    }
  })());
});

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
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",   // petite icône blanche de la barre de notification (Android)
    tag: data.tag,                  // regroupe les alertes du même symbole
    renotify: true,                 // vibre même si une notif du même tag existe
    requireInteraction: data.direction === "buy" || data.direction === "sell",
    vibrate: [200, 100, 200],
    data: { url: data.url || "/app.html#historique" },
  };

  // waitUntil : empêche le navigateur de s'arrêter avant l'affichage
  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    // Pastille sur l'icône de l'application installée (si le système le permet)
    if (self.navigator?.setAppBadge) self.navigator.setAppBadge().catch(() => {});
  })());
});

// Clic sur la notification : ouvre (ou ramène au premier plan) l'application
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/app.html", self.location.origin).href;
  event.waitUntil((async () => {
    if (self.navigator?.clearAppBadge) self.navigator.clearAppBadge().catch(() => {});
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

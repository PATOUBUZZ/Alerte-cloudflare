/* =====================================================================
   pwa.js — Application installable (PWA), commun aux 3 pages.

   • Enregistre le service worker (notifications + hors ligne).
   • Bouton « 📲 Installer » :
       - Android / PC (Chrome, Edge) : ouvre la fenêtre d'installation du
         navigateur (événement beforeinstallprompt) ;
       - iPhone / iPad (Safari) : explique « Partager → Sur l'écran
         d'accueil » (Apple ne permet pas d'installer par un bouton).
     Le bouton est caché si l'application est déjà installée.
   • Bandeau « Hors ligne » quand la connexion est perdue.
   ===================================================================== */

import { toast } from "./ui.js";

let deferredPrompt = null;

/** Déjà ouverte comme application installée ? */
export const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);     // iPad récent

export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  return navigator.serviceWorker.register("/sw.js").catch(() => null);
}

function iosHelp() {
  const dlg = document.createElement("dialog");
  dlg.className = "card install-help";
  dlg.innerHTML = `
    <h2>📲 Installer sur iPhone / iPad</h2>
    <ol>
      <li>Ouvre ce site dans <b>Safari</b>.</li>
      <li>Touche le bouton <b>Partager</b> <span aria-hidden="true">(carré avec une flèche ↑)</span>.</li>
      <li>Choisis <b>« Sur l'écran d'accueil »</b>, puis <b>Ajouter</b>.</li>
      <li>Ouvre l'application depuis la nouvelle icône, puis active les notifications
        dans l'onglet <b>Notifications</b> (iOS 16.4 ou plus récent).</li>
    </ol>
    <div class="row"><span class="spacer"></span><button class="btn btn-primary" type="button">Compris</button></div>`;
  document.body.appendChild(dlg);
  dlg.querySelector("button").addEventListener("click", () => { dlg.close(); dlg.remove(); });
  dlg.showModal();
}

/** Branche le(s) bouton(s) [data-install] de la page. */
export function mountInstallButtons() {
  const buttons = [...document.querySelectorAll("[data-install]")];
  const show = (on) => buttons.forEach((b) => { b.hidden = !on; });
  show(false);
  if (isStandalone()) return;

  if (isIos()) show(true);   // Safari iOS : pas d'événement, on affiche l'aide
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();  // on garde l'invitation pour NOTRE bouton
    deferredPrompt = event;
    show(true);
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    show(false);
    toast("Application installée ✅ Retrouve-la sur ton écran d'accueil.", "ok");
  });

  buttons.forEach((b) => b.addEventListener("click", async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (outcome === "accepted") show(false);
    } else if (isIos()) {
      iosHelp();
    } else {
      toast("Menu du navigateur (⋮) → « Installer l'application » ou « Ajouter à l'écran d'accueil ».");
    }
  }));
}

/** Bandeau affiché tant que la connexion est perdue. */
function offlineBanner() {
  const bar = document.createElement("div");
  bar.className = "offline-bar";
  bar.textContent = "Hors ligne — les alertes continuent d'arriver sur Telegram et en notification.";
  bar.hidden = navigator.onLine;
  document.body.appendChild(bar);
  window.addEventListener("online", () => { bar.hidden = true; });
  window.addEventListener("offline", () => { bar.hidden = false; });
}

/** À appeler une fois par page. */
export function initPwa() {
  registerServiceWorker();
  mountInstallButtons();
  offlineBanner();
  // Pastille de l'icône (nouvelles notifications) effacée quand on ouvre l'application
  const clear = () => { if (!document.hidden && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {}); };
  document.addEventListener("visibilitychange", clear);
  clear();
}

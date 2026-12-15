/* =====================================================================
   app.js — Démarrage de l'espace utilisateur (app.html).
   Charge le profil, puis affiche l'onglet choisi.
   ===================================================================== */

import { signOut } from "./auth.js";
import { requireUser } from "./guard.js";
import { renderAlerts } from "./alerts.js";
import { renderStrategies } from "./strategies.js";
import { renderNotifications } from "./notifications.js";
import { renderApiKey } from "./apiKey.js";
import { renderHistory } from "./history.js";
import { renderMessages, refreshBell } from "./messages.js";
import { mountThemeButton, syncFromProfile } from "./theme.js";
import { patch } from "./api.js";
import { esc, setupTabs, toast } from "./ui.js";

const RENDERERS = {
  alertes: renderAlerts,
  strategies: renderStrategies,
  cle: renderApiKey,
  historique: (el) => renderHistory(el),
  notifications: (el) => renderNotifications(el),
  messages: (el) => renderMessages(el),
};

async function main() {
  const profile = await requireUser();
  if (!profile) return;

  document.getElementById("who").textContent = profile.full_name || profile.email;
  document.getElementById("logout").addEventListener("click", signOut);
  if (profile.role === "admin") document.getElementById("admin-link").hidden = false;
  document.getElementById("app").hidden = false;

  // Thème : celui du profil (choisi sur un autre appareil) puis bouton de bascule
  syncFromProfile(profile);
  mountThemeButton(document.getElementById("theme-btn"), (theme) => patch("/settings", { theme }));

  // Cloche : ouvre l'onglet Messages ; compteur rafraîchi toutes les 2 min
  document.getElementById("bell").addEventListener("click", () =>
    document.querySelector('.tabs [data-tab="messages"]').click());
  refreshBell();
  setInterval(() => { if (!document.hidden) refreshBell(); }, 120000);

  // Service worker enregistré dès l'ouverture (affichage des notifications push)
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

  setupTabs(document.querySelector(".tabs"), async (name) => {
    const panel = document.querySelector(`[data-panel="${name}"]`);
    panel.innerHTML = '<div class="empty">Chargement…</div>';
    try {
      await RENDERERS[name](panel, profile);
    } catch (err) {
      console.error(err);
      panel.innerHTML = `<div class="card">Erreur : ${esc(err.message)}</div>`;
      toast(err.message, "err");
    }
  });
}

main();

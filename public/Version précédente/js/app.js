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
import { initPwa } from "./pwa.js";
import { renderAbonnement } from "./abonnement.js";
import { abonnementActif, chargerAbonnement, envoyerParrainEnAttente, fmtJour, ouvrirOnglet } from "./abonnementEtat.js";

const RENDERERS = {
  alertes: renderAlerts,
  strategies: renderStrategies,
  cle: renderApiKey,
  historique: (el, profile) => renderHistory(el, profile),
  notifications: (el) => renderNotifications(el),
  messages: (el) => renderMessages(el),
  abonnement: (el) => renderAbonnement(el),
};

// ---------------------------------------------------------------------
// Mode abonnement : onglet, bandeau et barre du bas
// ---------------------------------------------------------------------
async function preparerAbonnement(profile) {
  let data = null;
  try { data = await chargerAbonnement(); } catch (err) { console.warn("Abonnement :", err.message); }
  const actif = abonnementActif();
  // Mode désactivé : l'onglet n'existe pas (l'application reste comme avant)
  document.querySelectorAll(actif ? "[data-sans-abo]" : "[data-abo]").forEach((n) => n.remove());
  if (!actif) {
    document.querySelector('.tabs [data-tab="abonnement"]')?.remove();
    document.querySelector('[data-panel="abonnement"]')?.remove();
    return;
  }
  await envoyerParrainEnAttente();
  const moi = data?.moi;
  const banner = document.getElementById("sub-banner");
  if (!moi || moi.illimite || profile.role === "admin") return;
  let html = "";
  if (moi.paiement_ouvert) {
    html = `<div class="banner info">💳 Une commande attend ton paiement ou sa vérification.
      <button class="btn btn-sm" type="button" data-banner-go="abonnement">Voir</button></div>`;
  } else if (moi.acces && moi.jusqu_au) {
    const jours = Math.ceil((new Date(moi.jusqu_au) - Date.now()) / 86400000);
    if (jours <= 3) {
      html = `<div class="banner warn">⏳ Ton abonnement se termine le ${fmtJour(moi.jusqu_au)}.
        <button class="btn btn-sm" type="button" data-banner-go="abonnement">Renouveler</button></div>`;
    }
  } else if (moi.essai_disponible) {
    html = `<div class="banner info">🎁 Essai gratuit de ${data.essai_jours} jours disponible : reçois les signaux sans payer.
      <button class="btn btn-sm" type="button" data-banner-go="abonnement">Essayer</button></div>`;
  } else if (!moi.acces) {
    html = `<div class="banner info">⭐ Abonne-toi pour recevoir les signaux en temps réel.
      <button class="btn btn-sm" type="button" data-banner-go="abonnement">Voir les offres</button></div>`;
  }
  banner.innerHTML = html;
  banner.querySelector("[data-banner-go]")?.addEventListener("click", (e) => ouvrirOnglet(e.currentTarget.dataset.bannerGo));
}

/** Barre du bas (téléphone) : relaie vers les onglets du haut, qui restent la référence. */
function initBarreDuBas() {
  const nav = document.querySelector(".bottom-nav");
  const sheet = document.querySelector(".more-sheet");
  const more = nav.querySelector("[data-more]");
  document.body.classList.add("has-bottom-nav");
  const fermer = () => { sheet.hidden = true; more.setAttribute("aria-expanded", "false"); };
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    sheet.hidden = !sheet.hidden;
    more.setAttribute("aria-expanded", String(!sheet.hidden));
  });
  document.addEventListener("click", (e) => { if (!sheet.hidden && !sheet.contains(e.target)) fermer(); });
  for (const b of document.querySelectorAll(".bottom-nav [data-go], .more-sheet [data-go]")) {
    b.addEventListener("click", () => { fermer(); ouvrirOnglet(b.dataset.go); });
  }
}

function syncBarreDuBas(name) {
  // Le bandeau d'abonnement est inutile quand on est déjà sur l'onglet Abonnement
  const banner = document.getElementById("sub-banner");
  if (banner) banner.hidden = name === "abonnement";
  const dansBarre = [...document.querySelectorAll(".bottom-nav [data-go]")].some((b) => b.dataset.go === name);
  document.querySelectorAll(".bottom-nav [data-go]").forEach((b) => b.classList.toggle("active", b.dataset.go === name));
  document.querySelector(".bottom-nav [data-more]")?.classList.toggle("active", !dansBarre);
}

async function main() {
  initPwa();          // service worker, bouton « Installer », bandeau hors ligne
  const profile = await requireUser();
  if (!profile) return;

  document.getElementById("who").textContent = profile.full_name || profile.email;
  document.getElementById("logout").addEventListener("click", signOut);
  if (profile.role === "admin") {
    document.getElementById("admin-link").hidden = false;
    document.querySelector(".more-sheet [data-admin]").hidden = false;
  }
  await preparerAbonnement(profile);
  initBarreDuBas();
  document.getElementById("app").hidden = false;

  // Thème : celui du profil (choisi sur un autre appareil) puis bouton de bascule
  syncFromProfile(profile);
  mountThemeButton(document.getElementById("theme-btn"), (theme) => patch("/settings", { theme }));

  // Cloche : ouvre l'onglet Messages ; compteur rafraîchi toutes les 2 min
  document.getElementById("bell").addEventListener("click", () =>
    document.querySelector('.tabs [data-tab="messages"]').click());
  refreshBell();
  setInterval(() => { if (!document.hidden) refreshBell(); }, 120000);


  setupTabs(document.querySelector(".tabs"), async (name) => {
    syncBarreDuBas(name);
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

// Hors ligne au démarrage : page dédiée plutôt qu'un écran vide
main().catch((err) => {
  if (!navigator.onLine) location.replace("/offline.html");
  else console.error(err);
});

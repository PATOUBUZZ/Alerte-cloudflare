/* =====================================================================
   abonnementEtat.js — État de l'abonnement partagé par les écrans.
   Le mode est actif quand :
     • CONFIG.MODE_ABONNEMENT = true (js/config.js) ET
     • les ventes sont ouvertes dans Admin > Abonnement > Réglages.
   ===================================================================== */

import { CONFIG } from "./config.js";
import { get, post } from "./api.js";

let etat = null;

/** Charge (ou recharge) /api/abonnement. Renvoie null si le mode est désactivé. */
export async function chargerAbonnement(force = false) {
  if (!CONFIG.MODE_ABONNEMENT) return null;
  if (!etat || force) etat = await get("/abonnement");
  return etat;
}

export function etatAbonnement() {
  return etat;
}

export function abonnementActif() {
  return !!(CONFIG.MODE_ABONNEMENT && etat?.ventes_ouvertes);
}

/** Ouvre un onglet de l'espace utilisateur (barre du haut ou du bas). */
export function ouvrirOnglet(nom) {
  document.querySelector(`.tabs [data-tab="${nom}"]`)?.click();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ---------------------------------------------------------------------
// Parrainage : le lien d'invitation (?parrain=CODE) est mémorisé dans le
// navigateur jusqu'à la connexion, puis envoyé une seule fois.
// ---------------------------------------------------------------------
const CLE_PARRAIN = "ma_parrain";

export function memoriserParrainDepuisUrl() {
  try {
    const code = new URLSearchParams(location.search).get("parrain");
    if (code && /^[A-Za-z0-9]{4,12}$/.test(code)) localStorage.setItem(CLE_PARRAIN, code.toUpperCase());
  } catch { /* navigation privée */ }
}

export async function envoyerParrainEnAttente() {
  let code = null;
  try { code = localStorage.getItem(CLE_PARRAIN); } catch { return; }
  if (!code) return;
  try {
    await post("/abonnement/parrain", { code });
  } catch { /* code inconnu, déjà un parrain ou compte déjà abonné : on n'insiste pas */ }
  try { localStorage.removeItem(CLE_PARRAIN); } catch { /* rien */ }
}

// ---------------------------------------------------------------------
// Libellés communs
// ---------------------------------------------------------------------
export const STATUTS = {
  en_attente: ["En attente du paiement", "warn"],
  verification: ["Vérification en cours", "warn"],
  a_verifier: ["Contrôle par l'administrateur", "warn"],
  valide: ["Payé", "ok"],
  rejete: ["Refusé", "err"],
  expire: ["Expirée", ""],
  annule: ["Annulée", ""],
};

export function fmtUsd(v) {
  return `${Number(v).toLocaleString("fr-FR", { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 })} $`;
}

export function fmtJour(d) {
  return d ? new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }) : "—";
}

export function dureeTexte(jours) {
  if (jours % 365 === 0) return jours === 365 ? "1 an" : `${jours / 365} ans`;
  if (jours % 30 === 0) return jours === 30 ? "1 mois" : `${jours / 30} mois`;
  return `${jours} jour${jours > 1 ? "s" : ""}`;
}

/** Copie dans le presse-papiers avec repli pour les vieux navigateurs. */
export async function copier(texte) {
  try {
    await navigator.clipboard.writeText(texte);
    return true;
  } catch {
    const t = document.createElement("textarea");
    t.value = texte;
    document.body.appendChild(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  }
}

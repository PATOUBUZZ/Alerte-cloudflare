/* =====================================================================
   lib/abonnementAdmin.js — Validation des formulaires de l'administration
   (offres, moyens de paiement, codes promo).
   ===================================================================== */

import { HttpError } from "./http.js";
import * as v from "./validate.js";
import { adresseValide } from "./blockchain.js";

export function validerPlan(body, creation) {
  const c = v.pick(body, {
    nom: (x) => v.text(x, "Nom", 40),
    description: (x) => v.text(x, "Description", 200, { optional: true }),
    duree_jours: (x) => v.int(x, "Durée (jours)", 1, 3650),
    prix_usd: (x) => {
      const n = v.positiveNumber(x, "Prix");
      if (n > 100000) throw new HttpError(400, "Prix trop élevé");
      return Math.round(n * 100) / 100;
    },
    badge: (x) => v.text(x, "Badge", 30, { optional: true }),
    avantages: (x) => {
      const lignes = Array.isArray(x) ? x : String(x || "").split("\n");
      const propres = lignes.map((l) => String(l).trim()).filter(Boolean);
      if (propres.length > 8) throw new HttpError(400, "8 avantages maximum");
      if (propres.some((l) => l.length > 80)) throw new HttpError(400, "Un avantage fait 80 caractères maximum");
      return propres;
    },
    ordre: (x) => v.int(x, "Ordre", 0, 1000),
    actif: (x) => v.bool(x, "Actif"),
  });
  if (creation) for (const k of ["nom", "duree_jours", "prix_usd"]) if (c[k] === undefined) throw new HttpError(400, `${k} obligatoire`);
  return c;
}

// ---------------------------------------------------------------------
// Moyens de paiement
// ---------------------------------------------------------------------
const RESEAUX = ["tron", "evm", "bitcoin", "manuel"];

export function validerMoyen(body, actuel = null) {
  const c = v.pick(body, {
    nom: (x) => v.text(x, "Crypto", 20).toUpperCase(),
    reseau: (x) => v.oneOf(x, "Type de réseau", RESEAUX),
    reseau_libelle: (x) => v.text(x, "Nom du réseau", 40),
    adresse: (x) => v.text(x, "Adresse de réception", 120),
    contrat: (x) => v.text(x, "Contrat du jeton", 80, { optional: true }),
    decimales: (x) => v.int(x, "Décimales", 0, 30),
    stable: (x) => v.bool(x, "Stablecoin"),
    symbole_prix: (x) => {
      const s = v.text(x, "Symbole du prix", 10, { optional: true });
      if (s && !/^[A-Z0-9]{2,10}$/.test(s.toUpperCase())) throw new HttpError(400, "Symbole du prix invalide (ex. BTC)");
      return s ? s.toUpperCase() : null;
    },
    taux_secours_usd: (x) => (x === null || x === "" ? null : v.positiveNumber(x, "Taux de secours")),
    noeud_url: (x) => v.httpsUrl(x, "Adresse du nœud"),
    explorateur_tx: (x) => {
      const u = v.text(x, "Lien explorateur", 300, { optional: true });
      if (u && !/^https:\/\/.+\{hash\}/.test(u)) throw new HttpError(400, "Le lien explorateur doit commencer par https:// et contenir {hash}");
      return u;
    },
    confirmations: (x) => v.int(x, "Confirmations", 0, 100),
    consigne: (x) => v.text(x, "Consigne", 200, { optional: true }),
    ordre: (x) => v.int(x, "Ordre", 0, 1000),
    actif: (x) => v.bool(x, "Actif"),
  });
  // Contrôles croisés sur l'état final
  const f = { ...(actuel || {}), ...c };
  if (!actuel) for (const k of ["nom", "reseau", "reseau_libelle", "adresse"]) if (!f[k]) throw new HttpError(400, `${k} obligatoire`);
  if (!adresseValide(f.reseau, f.adresse)) throw new HttpError(400, `Adresse invalide pour le réseau ${f.reseau}`);
  if (f.contrat && f.reseau === "tron" && !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(f.contrat)) throw new HttpError(400, "Contrat TRC20 invalide (commence par T)");
  if (f.contrat && f.reseau === "evm" && !/^0x[0-9a-fA-F]{40}$/.test(f.contrat)) throw new HttpError(400, "Contrat invalide (0x… 40 caractères)");
  if (f.contrat && ["bitcoin", "manuel"].includes(f.reseau)) c.contrat = null;
  if (["evm", "bitcoin"].includes(f.reseau) && !f.noeud_url) throw new HttpError(400, "Adresse du nœud obligatoire pour ce réseau");
  if (f.stable === false && !f.symbole_prix && !f.taux_secours_usd) throw new HttpError(400, "Crypto non stable : indique le symbole du prix (ex. BTC) ou un taux de secours");
  return c;
}

export const COLONNES_MOYEN = ["nom", "reseau", "reseau_libelle", "adresse", "contrat", "decimales", "stable", "symbole_prix",
  "taux_secours_usd", "noeud_url", "explorateur_tx", "confirmations", "consigne", "ordre", "actif"];

// ---------------------------------------------------------------------
// Codes promo
// ---------------------------------------------------------------------
export function validerPromo(body, creation) {
  const c = v.pick(body, {
    code: (x) => {
      const s = v.text(x, "Code", 30).toUpperCase();
      if (!/^[A-Z0-9_-]{3,30}$/.test(s)) throw new HttpError(400, "Code : 3 à 30 lettres, chiffres, - ou _");
      return s;
    },
    type: (x) => v.oneOf(x, "Type", ["pourcentage", "jours"]),
    valeur: (x) => v.int(x, "Valeur", 1, 3650),
    plan_ids: (x) => (x === null || (Array.isArray(x) && !x.length) ? null : (Array.isArray(x) ? x : [x]).map((n) => v.int(n, "Offre", 1, 1e9))),
    utilisations_max: (x) => (x === null || x === "" ? null : v.int(x, "Utilisations maximum", 1, 100000)),
    expire_le: (x) => v.isoDate(x, "Date de fin"),
    actif: (x) => v.bool(x, "Actif"),
  });
  if (creation) for (const k of ["code", "type", "valeur"]) if (c[k] === undefined) throw new HttpError(400, `${k} obligatoire`);
  if (c.type === "pourcentage" && c.valeur > 100) throw new HttpError(400, "Une réduction ne dépasse pas 100 %");
  return c;
}

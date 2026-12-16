/* =====================================================================
   landing.js — Page d'accueil du mode abonnement (index.html).
   Remplit les parties dynamiques : résultats réels, offres, cryptos
   acceptées, essai gratuit. Le bouton Google est géré par index.html.
   ===================================================================== */

import { get } from "./api.js";
import { esc } from "./ui.js";
import { dureeTexte, fmtUsd } from "./abonnementEtat.js";

const stat = (label, valeur) => `<div class="stat"><small>${label}</small><b>${valeur}</b></div>`;

export async function renderLanding() {
  const [abo, perf] = await Promise.all([
    get("/abonnement").catch(() => null),
    get("/performances").catch(() => null),
  ]);

  if (abo) {
    document.querySelectorAll("[data-nom]").forEach((n) => { n.textContent = abo.nom_vendeur; });
    document.title = `${abo.nom_vendeur} — Signaux de trading`;
    if (abo.ventes_ouvertes && abo.essai_jours > 0) {
      document.getElementById("hero-essai").textContent =
        `Essai gratuit de ${abo.essai_jours} jour${abo.essai_jours > 1 ? "s" : ""}, sans paiement. Connexion avec Gmail.`;
    }
    if (abo.ventes_ouvertes && abo.plans.length) {
      document.getElementById("land-offres").hidden = false;
      document.getElementById("land-plans").innerHTML = abo.plans.map((p) => `
        <div class="plan${p.badge ? " featured" : ""}">
          ${p.badge ? `<span class="plan-badge">${esc(p.badge)}</span>` : ""}
          <div class="plan-name">${esc(p.nom)}</div>
          <div class="plan-price">${fmtUsd(p.prix_usd)}</div>
          <div class="plan-duree">${dureeTexte(p.duree_jours)}${p.description ? ` · ${esc(p.description)}` : ""}</div>
          ${p.avantages?.length ? `<ul class="plan-list">${p.avantages.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
          <a class="btn ${p.badge ? "btn-primary" : ""} btn-block" href="#top" data-login>Commencer</a>
        </div>`).join("");
      const cryptos = [...new Set(abo.moyens.map((m) => `${m.nom} (${m.reseau_libelle})`))];
      if (cryptos.length) document.getElementById("land-cryptos").textContent = `Paiement accepté : ${cryptos.join(" · ")}`;
      document.querySelectorAll("[data-login]").forEach((a) => a.addEventListener("click", (e) => {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }));
    }
  }

  const r = perf?.resume;
  if (r && r.trades >= 5) {
    // Affiché seulement à partir de 5 trades clôturés (sinon les chiffres ne veulent rien dire)
    const taux = Math.round((r.gagnants / r.trades) * 100);
    document.getElementById("land-preuve").hidden = false;
    document.getElementById("proof").innerHTML = [
      stat("Signaux clôturés", r.trades),
      stat("Gagnants", `${taux} %`),
      stat("Résultat cumulé", `${r.r_total > 0 ? "+" : ""}${r.r_total} R`),
      stat("Depuis le", new Date(r.depuis).toLocaleDateString("fr-FR")),
    ].join("");
  }
}

/* =====================================================================
   recu.js — Reçu imprimable d'un paiement validé (recu.html?id=…).
   « Imprimer » → le navigateur propose aussi « Enregistrer en PDF ».
   ===================================================================== */

import { get } from "./api.js";
import { esc } from "./ui.js";
import { requireUser } from "./guard.js";
import { dureeTexte, fmtJour, fmtUsd } from "./abonnementEtat.js";

document.getElementById("imprimer").addEventListener("click", () => window.print());
const box = document.getElementById("recu");

try {
  const profil = await requireUser();
  if (profil) {
    const id = new URLSearchParams(location.search).get("id") || "";
    const [{ paiement: p }, vendeur] = await Promise.all([
      get(`/paiements/${encodeURIComponent(id)}`), get("/abonnement/cgu"),
    ]);
    if (p.statut !== "valide") throw new Error("Le reçu est disponible une fois le paiement validé");
    const ligne = (l, v) => `<tr><td>${l}</td><td>${v}</td></tr>`;
    box.innerHTML = `
      <div class="row"><div><b>${esc(vendeur.nom_vendeur)}</b>${vendeur.contact ? `<div class="muted small">${esc(vendeur.contact)}</div>` : ""}</div>
        <span class="spacer"></span><div style="text-align:right"><h2 style="margin:0">Reçu n° ${p.recu_numero}</h2>
        <div class="muted small">${fmtJour(p.valide_le)}</div></div></div>
      <table style="margin-top:1rem">
        ${ligne("Client", esc(profil.full_name ? `${profil.full_name} (${profil.email})` : profil.email))}
        ${ligne("Référence", esc(p.reference))}
        ${ligne("Offre", `${esc(p.plan_nom)} · ${dureeTexte(p.jours)}${p.jours_bonus ? ` + ${p.jours_bonus} jours offerts` : ""}`)}
        ${p.code_promo ? ligne("Code promo", esc(p.code_promo)) : ""}
        ${ligne("Prix", p.prix_initial_usd !== p.prix_usd ? `<s>${fmtUsd(p.prix_initial_usd)}</s> ${fmtUsd(p.prix_usd)}` : fmtUsd(p.prix_usd))}
        ${p.montant ? ligne("Payé", `${esc(p.montant_recu || p.montant)} ${esc(p.moyen_libelle || "")}`) : ligne("Payé", "Offert")}
        ${p.tx_hash ? ligne("Transaction", `<span class="mono small">${esc(p.tx_hash)}</span>${p.lien_tx ? ` <a class="no-print" href="${esc(p.lien_tx)}" target="_blank" rel="noopener">↗</a>` : ""}`) : ""}
        ${ligne("Accès aux signaux", p.acces_jusqu_au ? `jusqu'au ${fmtJour(p.acces_jusqu_au)}` : "sans date de fin")}
      </table>
      <p class="muted small" style="margin-top:1rem">Service d'information : les signaux ne constituent pas un conseil en investissement.</p>`;
  }
} catch (err) {
  box.innerHTML = `<p>${esc(err.message)}</p>`;
}

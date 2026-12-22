/* =====================================================================
   abonnement.js — Onglet « Abonnement » de l'espace utilisateur.

   Parcours :
     1. Offres (et essai gratuit s'il est disponible)
     2. Choix de la crypto + code promo + acceptation des conditions
     3. Commande : adresse, QR code, montant EXACT, délai, hash
     4. Vérification automatique (rafraîchie toutes les 20 s) → accès activé
   Plus : historique des paiements (reçus) et parrainage.
   ===================================================================== */

import { get, post } from "./api.js";
import { esc, toast, withBusy } from "./ui.js";
import qrcode from "./vendor/qrcode.js";
import {
  chargerAbonnement, copier, dureeTexte, fmtJour, fmtUsd, STATUTS,
} from "./abonnementEtat.js";

let minuterie = null;     // compte à rebours de la commande
let sondage = null;       // vérification automatique toutes les 20 s

function arreterMinuteries() {
  clearInterval(minuterie);
  clearTimeout(sondage);
  minuterie = sondage = null;
}

export async function renderAbonnement(el) {
  arreterMinuteries();
  const data = await chargerAbonnement(true);
  if (!data?.moi) {
    el.innerHTML = '<div class="card">Abonnement indisponible pour le moment.</div>';
    return;
  }
  if (data.moi.paiement_ouvert) return renderCommande(el, data.moi.paiement_ouvert, data);
  renderOffres(el, data);
}

// ---------------------------------------------------------------------
// 1. État de l'abonnement + offres
// ---------------------------------------------------------------------
function carteStatut(moi) {
  if (moi.illimite) {
    return `<div class="card sub-status ok"><div class="row"><b>Accès actif</b><span class="spacer"></span>
      <span class="badge ok">${moi.admin ? "Administrateur" : "Sans date de fin"}</span></div></div>`;
  }
  if (moi.acces && moi.jusqu_au) {
    const jours = Math.max(0, Math.ceil((new Date(moi.jusqu_au) - Date.now()) / 86400000));
    return `<div class="card sub-status ${jours <= 3 ? "warn" : "ok"}">
      <div class="row"><b>Abonnement actif</b><span class="spacer"></span>
        <span class="badge ${jours <= 3 ? "warn" : "ok"}">${jours} jour${jours > 1 ? "s" : ""} restant${jours > 1 ? "s" : ""}</span></div>
      <p class="muted">Jusqu'au ${fmtJour(moi.jusqu_au)}. Renouveler maintenant ajoute la nouvelle période à la fin : tu ne perds aucun jour.</p>
    </div>`;
  }
  return `<div class="card sub-status">
    <b>Aucun abonnement actif</b>
    <p class="muted">Choisis une offre pour recevoir les signaux (entrée, stop loss, objectif) sur Telegram et sur ton téléphone.</p>
  </div>`;
}

function carteOffre(plan, boutonVert = true) {
  const vedette = !!plan.badge;
  return `<div class="plan${vedette ? " featured" : ""}" data-plan="${plan.id}">
    ${plan.badge ? `<span class="plan-badge">${esc(plan.badge)}</span>` : ""}
    <div class="plan-name">${esc(plan.nom)}</div>
    <div class="plan-price">${fmtUsd(plan.prix_usd)}</div>
    <div class="plan-duree">${dureeTexte(plan.duree_jours)}${plan.description ? ` · ${esc(plan.description)}` : ""}</div>
    ${plan.avantages?.length ? `<ul class="plan-list">${plan.avantages.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
    <button class="btn ${vedette && boutonVert ? "btn-primary" : ""} btn-block" type="button" data-choisir="${plan.id}">Choisir ${esc(plan.nom.toLowerCase())}</button>
  </div>`;
}

function renderOffres(el, data) {
  const { moi } = data;
  el.innerHTML = `
    ${carteStatut(moi)}
    ${moi.essai_disponible ? `
      <div class="card trial">
        <div class="row"><div><b>🎁 Essai gratuit de ${data.essai_jours} jour${data.essai_jours > 1 ? "s" : ""}</b>
          <div class="muted">Sans paiement, une seule fois par compte.</div></div>
          <span class="spacer"></span>
          <button class="btn btn-primary" type="button" id="essai-btn">Commencer l'essai</button></div>
        ${moi.cgu_ok ? "" : `<label class="check" style="margin-top:.6rem"><input type="checkbox" id="essai-cgu">
          <span>J'accepte les <a href="cgu.html" target="_blank" rel="noopener">conditions et l'avertissement sur les risques</a></span></label>`}
      </div>` : ""}
    <div id="offres-zone">
      <h2 class="section-title">Nos offres</h2>
      <div class="plans">${data.plans.map((p) => carteOffre(p, !moi.essai_disponible)).join("") || '<div class="empty">Aucune offre pour le moment.</div>'}</div>
    </div>
    <div id="historique-paiements"></div>
    ${data.parrainage_jours > 0 ? carteParrainage(data) : ""}
    <p class="muted center small-print">Paiement en cryptomonnaie, vérifié automatiquement sur la blockchain.
      <a href="cgu.html" target="_blank" rel="noopener">Conditions et risques</a>${data.contact ? ` · Contact : ${esc(data.contact)}` : ""}</p>`;

  el.querySelector("#essai-btn")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    if (!moi.cgu_ok) {
      if (!el.querySelector("#essai-cgu").checked) throw new Error("Coche d'abord l'acceptation des conditions");
      await post("/abonnement/cgu", { version: data.cgu_version });
    }
    const r = await post("/abonnement/essai");
    toast(`Essai activé jusqu'au ${fmtJour(r.jusqu_au)}`, "ok");
    setTimeout(() => location.reload(), 900);
  }));

  el.querySelectorAll("[data-choisir]").forEach((b) => b.addEventListener("click", () => {
    const plan = data.plans.find((p) => String(p.id) === b.dataset.choisir);
    renderPaiement(el.querySelector("#offres-zone"), plan, data, el);
  }));

  brancherParrainage(el, data);
  chargerHistorique(el.querySelector("#historique-paiements"));
}

// ---------------------------------------------------------------------
// 2. Choix de la crypto, code promo, conditions
// ---------------------------------------------------------------------
function renderPaiement(zone, plan, data, el) {
  const moyens = data.moyens;
  el.querySelector(".trial")?.setAttribute("hidden", ""); // un seul bouton vert : celui du paiement
  let moyenId = moyens[0]?.id ?? null;
  let promo = null;

  zone.innerHTML = `
    <div class="card checkout">
      <button class="btn btn-sm" type="button" id="retour">← Offres</button>
      <h2 style="margin-top:.75rem">${esc(plan.nom)} · ${dureeTexte(plan.duree_jours)}</h2>
      <label>Payer avec</label>
      <div class="chips" id="cryptos">
        ${moyens.map((m) => `<button type="button" class="chip${m.id === moyenId ? " active" : ""}" data-moyen="${m.id}">
          ${esc(m.nom)} · ${esc(m.reseau_libelle)}</button>`).join("") || '<span class="muted">Aucune crypto configurée.</span>'}
      </div>
      <p class="muted small" id="crypto-info"></p>
      <label for="promo">Code promo (facultatif)</label>
      <div class="row nowrap"><input id="promo" autocomplete="off" placeholder="BIENVENUE" style="text-transform:uppercase">
        <button class="btn" type="button" id="promo-btn">Appliquer</button></div>
      <p class="small" id="promo-info"></p>
      <div class="total-row"><span>Total</span><span class="spacer"></span><b id="total">${fmtUsd(plan.prix_usd)}</b></div>
      ${data.moi.cgu_ok ? "" : `<label class="check"><input type="checkbox" id="cgu">
        <span>J'ai lu et j'accepte les <a href="cgu.html" target="_blank" rel="noopener">conditions et l'avertissement sur les risques</a></span></label>`}
      <button class="btn btn-primary btn-block" type="button" id="payer" style="margin-top:.75rem">Continuer vers le paiement</button>
      <p class="muted small center">Le montant exact à envoyer s'affiche à l'étape suivante.</p>
    </div>`;

  const info = zone.querySelector("#crypto-info");
  const majInfo = () => {
    const m = moyens.find((x) => x.id === moyenId);
    info.textContent = m ? `${m.verification_auto ? "Vérification automatique sur la blockchain." : "Vérification par l'administrateur (quelques heures)."}${m.consigne ? " " + m.consigne : ""}` : "";
  };
  majInfo();

  zone.querySelector("#retour").addEventListener("click", () => renderOffres(el, data));
  zone.querySelector("#cryptos").addEventListener("click", (e) => {
    const b = e.target.closest("[data-moyen]");
    if (!b) return;
    moyenId = Number(b.dataset.moyen);
    zone.querySelectorAll("[data-moyen]").forEach((x) => x.classList.toggle("active", x === b));
    majInfo();
  });

  zone.querySelector("#promo-btn").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    const code = zone.querySelector("#promo").value.trim();
    const out = zone.querySelector("#promo-info");
    if (!code) { promo = null; out.textContent = ""; zone.querySelector("#total").textContent = fmtUsd(plan.prix_usd); return; }
    try {
      promo = await post("/abonnement/promo", { code, plan_id: plan.id });
      out.className = "small ok-text";
      out.textContent = `Code ${promo.code} appliqué : ${promo.message}`;
      zone.querySelector("#total").innerHTML = promo.prix < promo.prix_initial
        ? `<s class="muted">${fmtUsd(promo.prix_initial)}</s> ${fmtUsd(promo.prix)}` : fmtUsd(promo.prix);
    } catch (err) {
      promo = null;
      out.className = "small err-text";
      out.textContent = err.message;
      zone.querySelector("#total").textContent = fmtUsd(plan.prix_usd);
    }
  }));

  zone.querySelector("#payer").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    if (!data.moi.cgu_ok) {
      if (!zone.querySelector("#cgu").checked) throw new Error("Coche l'acceptation des conditions pour continuer");
      await post("/abonnement/cgu", { version: data.cgu_version });
      data.moi.cgu_ok = true;
    }
    const gratuit = promo && promo.prix === 0;
    if (!moyenId && !gratuit) throw new Error("Choisis une crypto");
    const { paiement } = await post("/paiements", {
      plan_id: plan.id, moyen_id: gratuit ? null : moyenId, code_promo: promo?.code || undefined,
    });
    renderCommande(el, paiement, data);
  }));
}

// ---------------------------------------------------------------------
// 3. Commande : adresse, QR, montant exact, hash, vérification
// ---------------------------------------------------------------------
function etapes(statut) {
  const n = { en_attente: 1, expire: 1, verification: 2, a_verifier: 2, valide: 4 }[statut] ?? 1;
  const libelles = ["Commande", "Paiement envoyé", "Vérifié", "Activé"];
  return `<ol class="stepper">${libelles.map((l, i) => `<li class="${i < n ? "done" : ""}${i === n ? " current" : ""}">${l}</li>`).join("")}</ol>`;
}

function svgQr(texte) {
  try {
    const q = qrcode(0, "M");
    q.addData(texte);
    q.make();
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch {
    return "";
  }
}

function renderCommande(el, p, data) {
  arreterMinuteries();
  const [libelle, classe] = STATUTS[p.statut] || [p.statut, ""];
  const peutPayer = p.statut === "en_attente" || p.statut === "expire";

  let corps = "";
  if (p.statut === "valide") {
    corps = `<div class="success-box">
        <div class="big-icon">✅</div>
        <h2>Abonnement activé</h2>
        <p>Ton offre ${esc(p.plan_nom)} est active ${p.acces_jusqu_au ? `jusqu'au <b>${fmtJour(p.acces_jusqu_au)}</b>` : ""}.</p>
        <div class="row center-row">
          <a class="btn" href="recu.html?id=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">🧾 Voir le reçu</a>
          <button class="btn btn-primary" type="button" id="continuer">Voir mes signaux</button>
        </div>
      </div>`;
  } else if (p.statut === "verification") {
    corps = `<div class="verif-box">
        <div class="spinner" aria-hidden="true"></div>
        <p><b>Vérification de ta transaction…</b></p>
        <p class="muted">${esc(p.verif_message || "Recherche de la transaction sur la blockchain.")}
          ${p.confirmations != null ? ` · confirmations : ${p.confirmations}` : ""}</p>
        <p class="muted small">Cette page se met à jour toute seule. Tu peux aussi la fermer : tu seras prévenu sur Telegram.</p>
        ${p.lien_tx ? `<a href="${esc(p.lien_tx)}" target="_blank" rel="noopener">Voir la transaction ↗</a>` : ""}
      </div>`;
  } else if (p.statut === "a_verifier") {
    corps = `<div class="verif-box">
        <div class="big-icon">🕵️</div>
        <p><b>Ton paiement est en cours de contrôle par l'administrateur.</b></p>
        <p class="muted">${esc(p.verif_message || "")}</p>
        <p class="muted small">Tu recevras un message dès que c'est validé.${data.contact ? ` Contact : ${esc(data.contact)}` : ""}</p>
        ${p.lien_tx ? `<a href="${esc(p.lien_tx)}" target="_blank" rel="noopener">Voir la transaction ↗</a>` : ""}
      </div>`;
  } else if (peutPayer) {
    corps = `
      ${p.statut === "expire" ? `<div class="banner warn">Le délai de cette commande est dépassé.
        Si tu as déjà envoyé le paiement, colle quand même le hash ci-dessous (jusqu'à 48 h).
        Sinon, crée une nouvelle commande.</div>` : ""}
      <div class="pay-net"><span class="chip active">${esc(p.moyen_libelle || "")}</span></div>
      <div class="pay-box">
        <div class="qr">${svgQr(p.qr || p.adresse || "")}</div>
        <div class="pay-fields">
          <label>Montant exact à envoyer</label>
          <div class="copy-field"><span class="mono amount">${esc(p.montant)}</span>
            <button class="btn btn-sm" type="button" data-copier="${esc(p.montant)}">Copier</button></div>
          <label>Adresse de réception</label>
          <div class="copy-field"><span class="mono addr">${esc(p.adresse)}</span>
            <button class="btn btn-sm" type="button" data-copier="${esc(p.adresse)}">Copier</button></div>
        </div>
      </div>
      ${p.statut === "en_attente" ? `<p class="countdown">⏱ Montant réservé encore <b id="reste">—</b></p>` : ""}
      <div class="banner warn small">
        Envoie <b>exactement ${esc(p.montant)}</b> sur le réseau <b>${esc((p.moyen_libelle || "").split("·")[1]?.trim() || "")}</b> uniquement.
        Si ton portefeuille ou ta plateforme déduit des frais, ajoute-les pour que l'adresse reçoive bien ce montant.
        ${p.consigne ? `<br>${esc(p.consigne)}` : ""}
      </div>
      <label for="hash">Identifiant de la transaction (hash / TxID)</label>
      <input id="hash" autocomplete="off" spellcheck="false" placeholder="Colle ici le hash de ton envoi">
      ${p.verif_message ? `<p class="small err-text">${esc(p.verif_message)}</p>` : ""}
      <button class="btn btn-primary btn-block" type="button" id="paye" style="margin-top:.6rem">J'ai payé, vérifier</button>
      <p class="muted small">Le hash se trouve dans le détail de l'envoi (Binance : Portefeuille › Historique des transactions › TxID).</p>
      <div class="row" style="margin-top:.5rem">
        ${p.statut === "en_attente" ? '<button class="btn btn-sm btn-danger" type="button" id="annuler">Annuler la commande</button>' : ""}
        ${p.statut === "expire" ? '<button class="btn btn-sm" type="button" id="nouvelle">Nouvelle commande</button>' : ""}
      </div>`;
  } else {
    corps = `<p>Commande ${esc(libelle.toLowerCase())}.</p>
      <button class="btn" type="button" id="nouvelle">Retour aux offres</button>`;
  }

  el.innerHTML = `
    <div class="card order">
      <div class="row"><div><b>${esc(p.plan_nom)}</b> · ${dureeTexte(p.jours)}${p.jours_bonus ? ` + ${p.jours_bonus} j offerts` : ""}
        <div class="muted small">Commande ${esc(p.reference)} · ${fmtUsd(p.prix_usd)}</div></div>
        <span class="spacer"></span><span class="badge ${classe}">${esc(libelle)}</span></div>
      ${etapes(p.statut)}
      ${corps}
    </div>`;

  el.querySelectorAll("[data-copier]").forEach((b) => b.addEventListener("click", async () => {
    if (await copier(b.dataset.copier)) toast("Copié", "ok");
  }));
  el.querySelector("#continuer")?.addEventListener("click", () => { location.hash = "historique"; location.reload(); });
  el.querySelector("#nouvelle")?.addEventListener("click", () => renderOffres(el, { ...data, moi: { ...data.moi, paiement_ouvert: null } }));
  el.querySelector("#annuler")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    await post(`/paiements/${p.id}`, { action: "annuler" });
    toast("Commande annulée");
    renderAbonnement(el);
  }));
  el.querySelector("#paye")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    const tx = el.querySelector("#hash").value.trim();
    if (!tx) throw new Error("Colle d'abord le hash de la transaction");
    const r = await post(`/paiements/${p.id}`, { action: "hash", tx_hash: tx });
    if (r.paiement.statut === "valide") toast("Paiement vérifié, abonnement activé", "ok");
    renderCommande(el, r.paiement, data);
  }));

  // Compte à rebours du montant réservé
  const reste = el.querySelector("#reste");
  if (reste) {
    const tick = () => {
      const s = Math.max(0, Math.floor((new Date(p.expire_le) - Date.now()) / 1000));
      reste.textContent = `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
      if (!s) { arreterMinuteries(); renderAbonnement(el); }
    };
    tick();
    minuterie = setInterval(tick, 1000);
  }

  // Vérification automatique tant que la transaction attend ses confirmations
  if (p.statut === "verification") {
    let essais = 0;
    const verifier = async () => {
      if (!el.isConnected || el.hidden) return arreterMinuteries();
      if (document.hidden) { sondage = setTimeout(verifier, 20000); return; }
      try {
        const r = await post(`/paiements/${p.id}`, { action: "verifier" });
        if (r.paiement.statut !== "verification") return renderCommande(el, r.paiement, data);
      } catch { /* réseau : on réessaie */ }
      if (++essais < 90) sondage = setTimeout(verifier, 20000);
    };
    sondage = setTimeout(verifier, 20000);
  }
}

// ---------------------------------------------------------------------
// Historique des paiements et parrainage
// ---------------------------------------------------------------------
async function chargerHistorique(box) {
  if (!box) return;
  try {
    const { paiements } = await get("/paiements");
    const utiles = paiements.filter((p) => p.statut !== "annule");
    if (!utiles.length) return;
    box.innerHTML = `<div class="card"><h2>Mes paiements</h2>
      ${utiles.map((p) => {
        const [lib, cls] = STATUTS[p.statut] || [p.statut, ""];
        return `<div class="list-item">
          <div class="main"><div class="title">${esc(p.plan_nom)} · ${fmtUsd(p.prix_usd)}</div>
            <div class="sub">${esc(p.reference)} · ${new Date(p.cree_le).toLocaleDateString("fr-FR")}
              ${p.montant ? ` · ${esc(p.montant)} ${esc(p.moyen_libelle || "")}` : ""}</div></div>
          ${p.statut === "valide" ? `<a class="btn btn-sm" href="recu.html?id=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">🧾 Reçu</a>` : ""}
          <span class="badge ${cls}">${esc(lib)}</span></div>`;
      }).join("")}</div>`;
  } catch { /* l'historique est secondaire */ }
}

function carteParrainage(data) {
  const { moi } = data;
  const lien = `${location.origin}/?parrain=${moi.code_parrainage}`;
  return `<div class="card referral">
    <h2>🎁 Invite un ami, gagne ${data.parrainage_jours} jours</h2>
    <p class="muted">Quand un ami s'abonne avec ton lien, tu reçois ${data.parrainage_jours} jours d'accès offerts.
      ${moi.filleuls ? `Amis abonnés grâce à toi : <b>${moi.filleuls}</b>.` : ""}</p>
    <div class="copy-field"><span class="mono addr">${esc(lien)}</span>
      <button class="btn btn-sm" type="button" id="partager">${navigator.share ? "Partager" : "Copier"}</button></div>
    <p class="muted small">Ton code : <b class="mono">${esc(moi.code_parrainage)}</b></p>
    ${moi.peut_saisir_parrain ? `<details><summary class="small">Un ami t'a invité ? Saisis son code</summary>
      <div class="row nowrap" style="margin-top:.5rem"><input id="code-parrain" placeholder="K7M2QX" style="text-transform:uppercase">
      <button class="btn" type="button" id="valider-parrain">Valider</button></div></details>` : ""}
  </div>`;
}

function brancherParrainage(el, data) {
  const moi = data.moi;
  const lien = `${location.origin}/?parrain=${moi.code_parrainage}`;
  el.querySelector("#partager")?.addEventListener("click", async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: data.nom_vendeur, text: "Je reçois des signaux de trading clairs (entrée, stop, objectif). Essaie avec mon lien :", url: lien });
      } catch { /* partage annulé */ }
    } else if (await copier(lien)) toast("Lien copié", "ok");
  });
  el.querySelector("#valider-parrain")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    await post("/abonnement/parrain", { code: el.querySelector("#code-parrain").value.trim() });
    toast("Parrain enregistré", "ok");
    renderAbonnement(el);
  }));
}

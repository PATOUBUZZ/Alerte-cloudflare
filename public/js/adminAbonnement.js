/* =====================================================================
   adminAbonnement.js — Onglet « Abonnement » de l'administration.

   Sous-onglets : Revenus · Paiements · Offres · Cryptos · Codes promo ·
                  Performances · Réglages
   Tout est personnalisable ici : offres et prix, cryptos et TES adresses,
   durée de l'essai, jours de parrainage, texte des conditions…
   ===================================================================== */

import { del, get, patch, post } from "./api.js";
import { esc, fmtDate, toast, withBusy } from "./ui.js";
import { copier, dureeTexte, fmtJour, fmtUsd, STATUTS } from "./abonnementEtat.js";

const SOUS_ONGLETS = [
  ["revenus", "💰 Revenus"], ["paiements", "💳 Paiements"], ["offres", "🏷 Offres"], ["cryptos", "🪙 Cryptos"],
  ["promos", "🎟 Codes promo"], ["performances", "📊 Performances"], ["reglages", "⚙️ Réglages"],
];
let courant = "revenus";

export async function renderAdminAbonnement(el) {
  el.innerHTML = `<nav class="subnav">${SOUS_ONGLETS.map(([k, l]) =>
    `<button type="button" class="chip${k === courant ? " active" : ""}" data-sous="${k}">${l}</button>`).join("")}</nav>
    <div id="abo-zone"><div class="empty">Chargement…</div></div>`;
  el.querySelector(".subnav").addEventListener("click", (e) => {
    const b = e.target.closest("[data-sous]");
    if (!b) return;
    courant = b.dataset.sous;
    el.querySelectorAll("[data-sous]").forEach((x) => x.classList.toggle("active", x === b));
    afficher(el.querySelector("#abo-zone"));
  });
  await afficher(el.querySelector("#abo-zone"));
}

async function afficher(zone) {
  zone.innerHTML = '<div class="empty">Chargement…</div>';
  try {
    await ({ revenus, paiements, offres, cryptos, promos, performances, reglages })[courant](zone);
  } catch (err) {
    zone.innerHTML = `<div class="card">Erreur : ${esc(err.message)}</div>`;
  }
}

const stat = (label, value) => `<div class="stat"><small>${label}</small><b>${value ?? 0}</b></div>`;
const val = (f, nom) => f.elements[nom]?.value?.trim() ?? "";

// ---------------------------------------------------------------------
// Revenus
// ---------------------------------------------------------------------
async function revenus(zone) {
  const { ventes_ouvertes, chiffres: c, mois, fins } = await get("/admin/abonnement/revenus");
  const max = Math.max(1, ...mois.map((m) => m.revenus));
  const conversion = c.essais_total ? Math.round((c.essais_convertis / c.essais_total) * 100) : 0;
  zone.innerHTML = `
    ${ventes_ouvertes ? "" : `<div class="banner warn">Les ventes sont fermées : les visiteurs ne peuvent ni payer ni démarrer d'essai.
      Ouvre-les dans ⚙️ Réglages quand les offres et les cryptos sont prêtes.</div>`}
    ${c.a_verifier ? `<div class="banner warn">💳 ${c.a_verifier} paiement${c.a_verifier > 1 ? "s" : ""} à vérifier.
      <button class="btn btn-sm btn-primary" type="button" id="voir-verif">Voir</button></div>` : ""}
    <div class="stats">
      ${stat("Abonnés payants", c.abonnes_payants)}
      ${stat("Essais en cours", c.essais_actifs)}
      ${stat("Revenus du mois", fmtUsd(c.revenus_mois))}
      ${stat("Ventes du mois", c.ventes_mois)}
      ${stat("Revenus totaux", fmtUsd(c.revenus_total))}
      ${stat("Essais → payants", `${conversion} %`)}
      ${stat("Commandes en cours", c.en_cours)}
      ${stat("Parrainages", c.parrainages)}
    </div>
    <div class="card" style="margin-top:1rem"><h2>Revenus par mois</h2>
      ${mois.length ? mois.map((m) => `<div class="bar-row"><span>${m.mois}</span>
        <div class="bar-track"><div class="bar-fill pos" style="left:0;width:${(m.revenus / max) * 100}%"></div></div>
        <span class="mono" style="text-align:right">${fmtUsd(m.revenus)}</span></div>`).join("") : '<p class="muted">Aucune vente pour le moment.</p>'}
    </div>
    <div class="card"><h2>Fins d'abonnement dans les 7 jours</h2>
      ${fins.length ? fins.map((f) => `<div class="list-item"><div class="main"><div class="title">${esc(f.full_name || f.email)}</div>
        <div class="sub">${esc(f.email)}</div></div><span class="badge warn">${fmtJour(f.fin)}</span></div>`).join("")
        : '<p class="muted">Aucune.</p>'}
      <p class="muted small">Les rappels (3 jours, 1 jour, puis expiration) partent automatiquement sur Telegram et sur le téléphone.</p>
    </div>`;
  zone.querySelector("#voir-verif")?.addEventListener("click", () => document.querySelector('[data-sous="paiements"]').click());
}

// ---------------------------------------------------------------------
// Paiements
// ---------------------------------------------------------------------
let filtrePaiements = "";
async function paiements(zone) {
  const { paiements: liste } = await get(`/admin/abonnement/paiements${filtrePaiements ? `?statut=${filtrePaiements}` : ""}`);
  zone.innerHTML = `<div class="card pay-admin">
    <div class="row"><h2>Paiements</h2><span class="spacer"></span>
      <select id="filtre" style="max-width:220px"><option value="">Tous</option>
        ${Object.entries(STATUTS).map(([k, [l]]) => `<option value="${k}" ${k === filtrePaiements ? "selected" : ""}>${l}</option>`).join("")}
      </select></div>
    ${liste.length ? liste.map((p) => {
      const [lib, cls] = STATUTS[p.statut] || [p.statut, ""];
      const actionnable = ["en_attente", "verification", "a_verifier", "expire"].includes(p.statut);
      return `<div class="list-item" data-id="${p.id}"><div class="main">
        <div class="title">${esc(p.email)} · ${esc(p.plan_nom)} · ${fmtUsd(p.prix_usd)}</div>
        <div class="sub">${esc(p.reference)} · ${fmtDate(p.cree_le)}${p.montant ? ` · attendu <b class="mono">${esc(p.montant)}</b> ${esc(p.moyen_libelle || "")}` : ""}
          ${p.montant_recu ? ` · reçu <b class="mono">${esc(p.montant_recu)}</b>` : ""}${p.code_promo ? ` · code ${esc(p.code_promo)}` : ""}
          ${p.tx_hash ? `<br>Tx : ${p.lien_tx ? `<a href="${esc(p.lien_tx)}" target="_blank" rel="noopener" class="mono">${esc(p.tx_hash.slice(0, 18))}…</a>` : `<span class="mono">${esc(p.tx_hash)}</span>`}` : ""}
          ${p.verif_message ? `<br>${esc(p.verif_message)}` : ""}${p.note_admin ? `<br>Note : ${esc(p.note_admin)}` : ""}
          ${p.statut === "valide" ? `<br>Reçu n° ${p.recu_numero} · ${p.validation === "auto" ? "vérifié automatiquement" : p.validation === "gratuit" ? "offert" : "validé à la main"}` : ""}</div>
        ${actionnable ? `<div class="row" style="margin-top:.4rem">
          <button class="btn btn-sm btn-primary" type="button" data-act="valider">Valider</button>
          <button class="btn btn-sm btn-danger" type="button" data-act="rejeter">Refuser</button>
          ${p.tx_hash ? '<button class="btn btn-sm" type="button" data-act="reverifier">Revérifier</button>' : ""}</div>` : ""}
        </div><span class="badge ${cls}">${esc(lib)}</span></div>`;
    }).join("") : '<div class="empty">Aucun paiement.</div>'}
    <p class="muted small">« Valider » donne l'accès même sans vérification automatique : à utiliser après avoir contrôlé
      la transaction dans l'explorateur (adresse, montant, réseau).</p>
  </div>`;
  zone.querySelector("#filtre").addEventListener("change", (e) => { filtrePaiements = e.target.value; paiements(zone); });
  zone.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => withBusy(b, async () => {
    const id = b.closest("[data-id]").dataset.id;
    const action = b.dataset.act;
    let note;
    if (action === "valider" && !confirm("Valider ce paiement et prolonger l'accès du client ?")) return;
    if (action === "rejeter") {
      note = prompt("Motif du refus (envoyé au client) :", "Paiement non reçu");
      if (note === null) return;
    }
    const r = await post(`/admin/abonnement/paiements/${id}`, { action, note });
    toast(`Paiement : ${STATUTS[r.paiement.statut]?.[0] || r.paiement.statut}`, "ok");
    await paiements(zone);
  })));
}

// ---------------------------------------------------------------------
// Offres
// ---------------------------------------------------------------------
function formOffre(p = {}) {
  return `<form class="card" id="f-offre" data-id="${p.id ?? ""}">
    <h2>${p.id ? `Modifier « ${esc(p.nom)} »` : "Nouvelle offre"}</h2>
    <div class="form-grid">
      <div><label>Nom</label><input name="nom" required maxlength="40" value="${esc(p.nom ?? "")}" placeholder="Mensuel"></div>
      <div><label>Prix (USD)</label><input name="prix_usd" type="number" step="0.01" min="0.01" required value="${p.prix_usd ?? ""}"></div>
      <div><label>Durée (jours)</label><input name="duree_jours" type="number" min="1" max="3650" required value="${p.duree_jours ?? 30}"></div>
      <div><label>Badge (facultatif)</label><input name="badge" maxlength="30" value="${esc(p.badge ?? "")}" placeholder="Le plus choisi"></div>
      <div class="full"><label>Description courte</label><input name="description" maxlength="200" value="${esc(p.description ?? "")}"></div>
      <div class="full"><label>Avantages (un par ligne, 8 maximum)</label><textarea name="avantages" style="min-height:110px;font-family:inherit">${esc((p.avantages || []).join("\n"))}</textarea></div>
      <div><label>Ordre d'affichage</label><input name="ordre" type="number" min="0" max="1000" value="${p.ordre ?? 0}"></div>
      <div><label class="check" style="margin-top:1.6rem"><input type="checkbox" name="actif" ${p.actif !== false ? "checked" : ""}> Visible</label></div>
    </div>
    <div class="row" style="margin-top:.75rem"><button class="btn btn-primary" type="submit">Enregistrer</button>
      <button class="btn" type="button" id="annuler-offre">Annuler</button></div>
    <p class="muted small">Le badge met l'offre en avant (cadre vert). Modifier une offre ne change pas les commandes déjà passées.</p>
  </form>`;
}

async function offres(zone) {
  const { plans } = await get("/admin/abonnement/plans");
  zone.innerHTML = `<div id="offre-form"></div><div class="card">
    <div class="row"><h2>Offres</h2><span class="spacer"></span><button class="btn btn-sm btn-primary" type="button" id="nouvelle-offre">+ Nouvelle offre</button></div>
    ${plans.map((p) => `<div class="list-item wrap-sm" data-id="${p.id}"><div class="main">
      <div class="title">${esc(p.nom)} · ${fmtUsd(p.prix_usd)} · ${dureeTexte(p.duree_jours)} ${p.badge ? `<span class="badge ok">${esc(p.badge)}</span>` : ""}</div>
      <div class="sub">${esc(p.description || "")} · ${p.ventes} vente${p.ventes > 1 ? "s" : ""}</div></div>
      <div class="row actions"><span class="badge ${p.actif ? "ok" : ""}">${p.actif ? "Visible" : "Masquée"}</span>
      <button class="btn btn-sm" type="button" data-edit>Modifier</button>
      <button class="btn btn-sm btn-danger" type="button" data-suppr title="Supprimer">🗑</button></div></div>`).join("") || '<div class="empty">Aucune offre.</div>'}
  </div>`;
  const ouvrir = (p) => {
    const box = zone.querySelector("#offre-form");
    box.innerHTML = formOffre(p);
    box.scrollIntoView({ behavior: "smooth" });
    box.querySelector("#annuler-offre").addEventListener("click", () => { box.innerHTML = ""; });
    box.querySelector("form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      withBusy(f.querySelector("[type=submit]"), async () => {
        const body = {
          nom: val(f, "nom"), prix_usd: Number(val(f, "prix_usd")), duree_jours: Number(val(f, "duree_jours")),
          badge: val(f, "badge") || null, description: val(f, "description") || null,
          avantages: f.elements.avantages.value, ordre: Number(val(f, "ordre") || 0), actif: f.elements.actif.checked,
        };
        if (f.dataset.id) await patch(`/admin/abonnement/plans/${f.dataset.id}`, body);
        else await post("/admin/abonnement/plans", body);
        toast("Offre enregistrée", "ok");
        await offres(zone);
      });
    });
  };
  zone.querySelector("#nouvelle-offre").addEventListener("click", () => ouvrir());
  zone.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () =>
    ouvrir(plans.find((p) => String(p.id) === b.closest("[data-id]").dataset.id))));
  zone.querySelectorAll("[data-suppr]").forEach((b) => b.addEventListener("click", () => withBusy(b, async () => {
    const p = plans.find((x) => String(x.id) === b.closest("[data-id]").dataset.id);
    if (!confirm(`Supprimer l'offre « ${p.nom} » ? (Pour la retirer temporairement, décoche plutôt « Visible ».)`)) return;
    await del(`/admin/abonnement/plans/${p.id}`);
    await offres(zone);
  })));
}

// ---------------------------------------------------------------------
// Cryptos (moyens de paiement) — modèles prêts à l'emploi
// ---------------------------------------------------------------------
const RPC = {
  eth: ["https://ethereum-rpc.publicnode.com", "https://etherscan.io/tx/{hash}"],
  bsc: ["https://bsc-rpc.publicnode.com", "https://bscscan.com/tx/{hash}"],
  polygon: ["https://polygon-bor-rpc.publicnode.com", "https://polygonscan.com/tx/{hash}"],
  base: ["https://base-rpc.publicnode.com", "https://basescan.org/tx/{hash}"],
  arbitrum: ["https://arbitrum-one-rpc.publicnode.com", "https://arbiscan.io/tx/{hash}"],
};
const evm = (nom, libelle, contrat, decimales, chaine, confirmations, stable = true, symbole = null) => ({
  nom, reseau: "evm", reseau_libelle: libelle, contrat, decimales, stable, symbole_prix: symbole,
  noeud_url: RPC[chaine][0], explorateur_tx: RPC[chaine][1], confirmations,
  consigne: `Envoie uniquement sur le réseau ${libelle}.`,
});
const TRON = { noeud_url: "https://api.trongrid.io", explorateur_tx: "https://tronscan.org/#/transaction/{hash}", confirmations: 1 };
const MODELES = {
  "USDT · TRC20 (Tron) — recommandé": { nom: "USDT", reseau: "tron", reseau_libelle: "TRC20", contrat: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", decimales: 6, stable: true, ...TRON, consigne: "Envoie uniquement sur le réseau TRON (TRC20)." },
  "USDT · BEP20 (BNB Chain)": evm("USDT", "BEP20", "0x55d398326f99059fF775485246999027B3197955", 18, "bsc", 5),
  "USDT · ERC20 (Ethereum)": evm("USDT", "ERC20", "0xdAC17F958D2ee523a2206206994597C13D831ec7", 6, "eth", 3),
  "USDT · Polygon": evm("USDT", "Polygon", "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", 6, "polygon", 20),
  "USDT · Arbitrum": evm("USDT", "Arbitrum", "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", 6, "arbitrum", 3),
  "USDC · BEP20 (BNB Chain)": evm("USDC", "BEP20", "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", 18, "bsc", 5),
  "USDC · ERC20 (Ethereum)": evm("USDC", "ERC20", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 6, "eth", 3),
  "USDC · Base": evm("USDC", "Base", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 6, "base", 3),
  "USDC · Polygon": evm("USDC", "Polygon", "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", 6, "polygon", 20),
  "BTC · Bitcoin": { nom: "BTC", reseau: "bitcoin", reseau_libelle: "Bitcoin", contrat: null, decimales: 8, stable: false, symbole_prix: "BTC", noeud_url: "https://mempool.space/api", explorateur_tx: "https://mempool.space/tx/{hash}", confirmations: 1, consigne: "Réseau Bitcoin uniquement. Une confirmation prend 10 à 30 minutes." },
  "LTC · Litecoin": { nom: "LTC", reseau: "bitcoin", reseau_libelle: "Litecoin", contrat: null, decimales: 8, stable: false, symbole_prix: "LTC", noeud_url: "https://litecoinspace.org/api", explorateur_tx: "https://litecoinspace.org/tx/{hash}", confirmations: 2, consigne: "Réseau Litecoin uniquement." },
  "ETH · Ethereum": evm("ETH", "Ethereum", null, 18, "eth", 3, false, "ETH"),
  "BNB · BNB Chain": evm("BNB", "BNB Chain", null, 18, "bsc", 5, false, "BNB"),
  "POL · Polygon": evm("POL", "Polygon", null, 18, "polygon", 20, false, "POL"),
  "TRX · Tron": { nom: "TRX", reseau: "tron", reseau_libelle: "Tron", contrat: null, decimales: 6, stable: false, symbole_prix: "TRX", ...TRON, consigne: "Envoie uniquement sur le réseau TRON." },
  "Autre crypto (validation à la main)": { nom: "", reseau: "manuel", reseau_libelle: "", contrat: null, decimales: 6, stable: true, noeud_url: null, explorateur_tx: null, confirmations: 1, consigne: "" },
};

function formCrypto(m = {}) {
  const coche = (k, d) => ((m[k] ?? d) ? "checked" : "");
  return `<form class="card" id="f-crypto" data-id="${m.id ?? ""}">
    <h2>${m.id ? `Modifier ${esc(m.nom)} · ${esc(m.reseau_libelle)}` : "Ajouter une crypto"}</h2>
    ${m.id ? "" : `<label>Modèle (remplit tout sauf ton adresse)</label>
      <select id="modele"><option value="">Choisir…</option>${Object.keys(MODELES).map((k) => `<option>${esc(k)}</option>`).join("")}</select>`}
    <div class="form-grid" style="margin-top:.75rem">
      <div class="full"><label>Ton adresse de réception ⚠️ vérifie-la deux fois</label>
        <input name="adresse" required class="mono" value="${esc(m.adresse ?? "")}" placeholder="Copie-la depuis ton portefeuille (onglet Recevoir)"></div>
      <div><label>Crypto</label><input name="nom" required maxlength="20" value="${esc(m.nom ?? "")}" placeholder="USDT"></div>
      <div><label>Nom du réseau affiché</label><input name="reseau_libelle" required maxlength="40" value="${esc(m.reseau_libelle ?? "")}" placeholder="TRC20"></div>
      <div><label>Vérification</label><select name="reseau">
        ${[["tron", "Automatique — Tron"], ["evm", "Automatique — Ethereum / BNB / Polygon / Base…"], ["bitcoin", "Automatique — Bitcoin / Litecoin"], ["manuel", "À la main (par toi)"]]
          .map(([v, l]) => `<option value="${v}" ${m.reseau === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div><label>Contrat du jeton (vide = crypto native)</label><input name="contrat" class="mono" value="${esc(m.contrat ?? "")}"></div>
      <div><label>Décimales du jeton</label><input name="decimales" type="number" min="0" max="30" value="${m.decimales ?? 6}"></div>
      <div><label>Confirmations exigées</label><input name="confirmations" type="number" min="0" max="100" value="${m.confirmations ?? 1}"></div>
      <div><label class="check" style="margin-top:1.6rem"><input type="checkbox" name="stable" ${coche("stable", true)}> Stablecoin (1 = 1 $)</label></div>
      <div><label>Symbole du prix (non stable)</label><input name="symbole_prix" maxlength="10" value="${esc(m.symbole_prix ?? "")}" placeholder="BTC"></div>
      <div><label>Prix de secours en $ (facultatif)</label><input name="taux_secours_usd" type="number" step="any" min="0" value="${m.taux_secours_usd ?? ""}"></div>
      <div class="full"><label>Nœud / API de la blockchain</label><input name="noeud_url" class="mono" value="${esc(m.noeud_url ?? "")}"></div>
      <div class="full"><label>Lien explorateur ({hash} = la transaction)</label><input name="explorateur_tx" class="mono" value="${esc(m.explorateur_tx ?? "")}"></div>
      <div class="full"><label>Conseil affiché au client</label><input name="consigne" maxlength="200" value="${esc(m.consigne ?? "")}"></div>
      <div><label>Ordre</label><input name="ordre" type="number" min="0" max="1000" value="${m.ordre ?? 0}"></div>
      <div><label class="check" style="margin-top:1.6rem"><input type="checkbox" name="actif" ${coche("actif", true)}> Proposée aux clients</label></div>
    </div>
    <div class="row" style="margin-top:.75rem"><button class="btn btn-primary" type="submit">Enregistrer</button>
      <button class="btn" type="button" id="annuler-crypto">Annuler</button></div>
  </form>`;
}

function remplir(f, modele) {
  for (const [k, v] of Object.entries(modele)) {
    const champ = f.elements[k];
    if (!champ) continue;
    if (champ.type === "checkbox") champ.checked = !!v;
    else champ.value = v ?? "";
  }
}

async function cryptos(zone) {
  const { moyens } = await get("/admin/abonnement/moyens");
  zone.innerHTML = `<div id="crypto-form"></div><div class="card">
    <div class="row"><h2>Cryptos acceptées</h2><span class="spacer"></span><button class="btn btn-sm btn-primary" type="button" id="nouvelle-crypto">+ Ajouter</button></div>
    <p class="muted">L'argent arrive directement sur TES adresses : aucun intermédiaire, aucune commission.
      Conseil : USDT TRC20 (frais faibles, vérification en 1 à 3 minutes).</p>
    ${moyens.map((m) => `<div class="list-item wrap-sm" data-id="${m.id}"><div class="main">
      <div class="title">${esc(m.nom)} · ${esc(m.reseau_libelle)} ${m.reseau === "manuel" ? '<span class="badge warn">validation à la main</span>' : '<span class="badge ok">vérification auto</span>'}</div>
      <div class="sub mono">${esc(m.adresse)}</div>
      <div class="sub">${m.paiements} paiement${m.paiements > 1 ? "s" : ""} validé${m.paiements > 1 ? "s" : ""}</div></div>
      <div class="row actions"><span class="badge ${m.actif ? "ok" : ""}">${m.actif ? "Active" : "Inactive"}</span>
      <button class="btn btn-sm" type="button" data-copier title="Copier l'adresse">📋</button>
      ${m.reseau !== "manuel" ? '<button class="btn btn-sm" type="button" data-tester title="Tester avec une vraie transaction">🧪</button>' : ""}
      <button class="btn btn-sm" type="button" data-edit>Modifier</button>
      <button class="btn btn-sm btn-danger" type="button" data-suppr title="Supprimer">🗑</button></div></div>`).join("") || '<div class="empty">Aucune crypto : ajoute au moins une adresse avant d\'ouvrir les ventes.</div>'}
    <p class="muted small">🧪 Tester : colle le hash d'un petit envoi que tu as fait vers ton adresse pour vérifier que la configuration est bonne.</p>
  </div>`;

  const ouvrir = (m) => {
    const box = zone.querySelector("#crypto-form");
    box.innerHTML = formCrypto(m);
    box.scrollIntoView({ behavior: "smooth" });
    const f = box.querySelector("form");
    f.querySelector("#modele")?.addEventListener("change", (e) => { if (MODELES[e.target.value]) remplir(f, MODELES[e.target.value]); });
    box.querySelector("#annuler-crypto").addEventListener("click", () => { box.innerHTML = ""; });
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      withBusy(f.querySelector("[type=submit]"), async () => {
        const body = {
          nom: val(f, "nom"), reseau: val(f, "reseau"), reseau_libelle: val(f, "reseau_libelle"), adresse: val(f, "adresse"),
          contrat: val(f, "contrat") || null, decimales: Number(val(f, "decimales")), stable: f.elements.stable.checked,
          symbole_prix: val(f, "symbole_prix") || null, taux_secours_usd: val(f, "taux_secours_usd") || null,
          noeud_url: val(f, "noeud_url") || null, explorateur_tx: val(f, "explorateur_tx") || null,
          confirmations: Number(val(f, "confirmations")), consigne: val(f, "consigne") || null,
          ordre: Number(val(f, "ordre") || 0), actif: f.elements.actif.checked,
        };
        if (f.dataset.id) await patch(`/admin/abonnement/moyens/${f.dataset.id}`, body);
        else await post("/admin/abonnement/moyens", body);
        toast("Crypto enregistrée", "ok");
        await cryptos(zone);
      });
    });
  };
  const trouver = (b) => moyens.find((m) => String(m.id) === b.closest("[data-id]").dataset.id);
  zone.querySelector("#nouvelle-crypto").addEventListener("click", () => ouvrir());
  zone.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => ouvrir(trouver(b))));
  zone.querySelectorAll("[data-copier]").forEach((b) => b.addEventListener("click", async () => {
    if (await copier(trouver(b).adresse)) toast("Adresse copiée", "ok");
  }));
  zone.querySelectorAll("[data-tester]").forEach((b) => b.addEventListener("click", () => withBusy(b, async () => {
    const hash = prompt("Hash (TxID) d'un envoi vers cette adresse :");
    if (!hash) return;
    const r = await post(`/admin/abonnement/moyens/${trouver(b).id}`, { tx_hash: hash.trim() });
    const ok = r.etat === "ok" && r.destinataire_ok;
    toast(ok ? `✅ Transaction trouvée : ${r.montant} reçus (${r.confirmations ?? 0} confirmation(s))`
      : `${r.etat === "attente" ? "⏳" : "⚠️"} ${r.message}${r.destinataire_ok === false ? " — pas vers cette adresse / ce jeton" : ""}`, ok ? "ok" : "err");
  })));
  zone.querySelectorAll("[data-suppr]").forEach((b) => b.addEventListener("click", () => withBusy(b, async () => {
    const m = trouver(b);
    if (!confirm(`Supprimer ${m.nom} · ${m.reseau_libelle} ? (Pour la retirer temporairement, décoche plutôt « Proposée aux clients ».)`)) return;
    await del(`/admin/abonnement/moyens/${m.id}`);
    await cryptos(zone);
  })));
}

// ---------------------------------------------------------------------
// Codes promo
// ---------------------------------------------------------------------
async function promos(zone) {
  const [{ promos: liste }, { plans }] = await Promise.all([get("/admin/abonnement/promos"), get("/admin/abonnement/plans")]);
  const nomPlan = (id) => plans.find((p) => p.id === id)?.nom || `#${id}`;
  zone.innerHTML = `
    <form class="card" id="f-promo"><h2>Nouveau code promo</h2>
      <div class="form-grid">
        <div><label>Code</label><input name="code" required maxlength="30" placeholder="BIENVENUE" style="text-transform:uppercase"></div>
        <div><label>Type</label><select name="type"><option value="pourcentage">Réduction en %</option><option value="jours">Jours offerts en plus</option></select></div>
        <div><label>Valeur</label><input name="valeur" type="number" min="1" max="3650" required value="20"></div>
        <div><label>Utilisations maximum (vide = illimité)</label><input name="utilisations_max" type="number" min="1"></div>
        <div><label>Valable jusqu'au (facultatif)</label><input name="expire_le" type="date"></div>
        <div class="full"><label>Offres concernées (aucune cochée = toutes)</label>
          <div class="row">${plans.map((p) => `<label class="check"><input type="checkbox" name="plan" value="${p.id}"> ${esc(p.nom)}</label>`).join("")}</div></div>
      </div>
      <button class="btn btn-primary" type="submit" style="margin-top:.75rem">Créer le code</button>
      <p class="muted small">100 % = abonnement offert (cadeau, partenaire). Les codes « jours » ajoutent des jours à l'offre payée.</p>
    </form>
    <div class="card"><h2>Codes existants</h2>
      ${liste.map((c) => `<div class="list-item" data-id="${c.id}"><div class="main">
        <div class="title mono">${esc(c.code)}</div>
        <div class="sub">${c.type === "pourcentage" ? `-${c.valeur} %` : `+${c.valeur} jours`}
          · utilisé ${c.utilisations}${c.utilisations_max ? `/${c.utilisations_max}` : ""} fois
          ${c.expire_le ? ` · jusqu'au ${fmtJour(c.expire_le)}` : ""}
          ${c.plan_ids?.length ? ` · ${c.plan_ids.map(nomPlan).map(esc).join(", ")}` : " · toutes les offres"}</div></div>
        <label class="switch" title="Actif"><input type="checkbox" data-actif ${c.actif ? "checked" : ""}><span></span></label>
        <button class="btn btn-sm btn-danger" type="button" data-suppr>🗑</button></div>`).join("") || '<div class="empty">Aucun code.</div>'}
    </div>`;
  zone.querySelector("#f-promo").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    withBusy(f.querySelector("[type=submit]"), async () => {
      const date = val(f, "expire_le");
      await post("/admin/abonnement/promos", {
        code: val(f, "code"), type: val(f, "type"), valeur: Number(val(f, "valeur")),
        utilisations_max: val(f, "utilisations_max") ? Number(val(f, "utilisations_max")) : null,
        expire_le: date ? new Date(`${date}T23:59:59`).toISOString() : null,
        plan_ids: [...f.querySelectorAll("[name=plan]:checked")].map((x) => Number(x.value)),
      });
      toast("Code créé", "ok");
      await promos(zone);
    });
  });
  zone.querySelectorAll("[data-actif]").forEach((x) => x.addEventListener("change", async () => {
    try {
      await patch(`/admin/abonnement/promos/${x.closest("[data-id]").dataset.id}`, { actif: x.checked });
      toast(x.checked ? "Code activé" : "Code désactivé", "ok");
    } catch (err) { toast(err.message, "err"); x.checked = !x.checked; }
  }));
  zone.querySelectorAll("[data-suppr]").forEach((b) => b.addEventListener("click", () => withBusy(b, async () => {
    if (!confirm("Supprimer ce code ?")) return;
    await del(`/admin/abonnement/promos/${b.closest("[data-id]").dataset.id}`);
    await promos(zone);
  })));
}

// ---------------------------------------------------------------------
// Performances
// ---------------------------------------------------------------------
const STATUT_TRADE = { ouvert: ["En cours", "warn"], tp: ["Objectif", "ok"], sl: ["Stop", "err"], sortie: ["Sortie", "warn"], expire: ["30 jours", ""] };
async function performances(zone) {
  const { trades, cle_dediee } = await get("/admin/abonnement/performances");
  zone.innerHTML = `<div class="card">
    <div class="row"><h2>Suivi des signaux</h2><span class="spacer"></span>
      <a class="btn btn-sm" href="performances.html" target="_blank" rel="noopener">Page publique ↗</a>
      <button class="btn btn-sm btn-primary" type="button" id="actualiser">Actualiser</button></div>
    <p class="muted">Chaque signal envoyé est suivi jusqu'à l'objectif, au stop ou à l'alerte « tendance invalidée ».
      Décoche un trade pour le retirer des statistiques publiques (ex. signal de test).</p>
    ${cle_dediee ? "" : `<div class="banner warn small">Conseil : ajoute une de tes clés Twelve Data dans la variable Cloudflare
      <b>PERF_TWELVEDATA_KEY</b>. Sans elle, le suivi utilise ta clé admin, prudemment (1 requête, loin des clôtures de bougies).</div>`}
    <div class="table-wrap"><table>
      <tr><th>Signal</th><th>Sens</th><th>Entrée</th><th>SL / TP</th><th>Résultat</th><th>Compté</th></tr>
      ${trades.map((t) => {
        const [lib, cls] = STATUT_TRADE[t.statut] || [t.statut, ""];
        return `<tr data-id="${t.signal_id}"><td>${fmtDate(t.signal_le)}<br><small>${esc(t.symbol)} ${esc(t.timeframe)}</small></td>
          <td><span class="badge ${t.direction}">${t.direction === "buy" ? "ACHAT" : "VENTE"}</span></td>
          <td class="num">${t.entree}</td><td class="num"><span class="sl">${t.stop}</span><br><span class="tp">${t.objectif}</span></td>
          <td><span class="badge ${cls}">${lib}</span>${t.r != null ? ` <b class="mono">${t.r > 0 ? "+" : ""}${t.r} R</b>` : ""}</td>
          <td><label class="switch"><input type="checkbox" ${t.exclu ? "" : "checked"}><span></span></label></td></tr>`;
      }).join("") || '<tr><td colspan="6" class="muted">Aucun signal suivi pour le moment.</td></tr>'}
    </table></div></div>`;
  zone.querySelector("#actualiser").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    await post("/admin/abonnement/performances", { action: "actualiser" });
    toast("Suivi actualisé", "ok");
    await performances(zone);
  }));
  zone.querySelector("table").addEventListener("change", async (e) => {
    const id = e.target.closest("[data-id]")?.dataset.id;
    if (!id) return;
    try {
      await post("/admin/abonnement/performances", { signal_id: Number(id), exclu: !e.target.checked });
      toast(e.target.checked ? "Compté dans les statistiques" : "Retiré des statistiques", "ok");
    } catch (err) { toast(err.message, "err"); }
  });
}

// ---------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------
async function reglages(zone) {
  const { reglages: r } = await get("/admin/abonnement/reglages");
  zone.innerHTML = `
    <div class="card"><div class="big-switch">
      <label class="switch"><input type="checkbox" id="ventes" ${r.ventes_ouvertes ? "checked" : ""}><span></span></label>
      <div><b>Ventes ouvertes</b><div class="muted small">Autorise les paiements et l'essai gratuit. Désactive-le pour mettre les ventes en pause
        (les abonnés gardent leur accès jusqu'à la fin de leur période).</div></div></div>
      <p class="muted small" style="margin-top:.75rem">Rappel : l'interface d'abonnement n'apparaît que si
        <span class="mono">MODE_ABONNEMENT: true</span> dans <span class="mono">web/public/js/config.js</span>.</p>
    </div>
    <form class="card" id="f-reglages"><h2>Réglages</h2>
      <div class="form-grid">
        <div><label>Essai gratuit (jours, 0 = aucun)</label><input name="essai_jours" type="number" min="0" max="60" value="${r.essai_jours}"></div>
        <div><label>Parrainage : jours offerts (0 = désactivé)</label><input name="parrainage_jours" type="number" min="0" max="365" value="${r.parrainage_jours}"></div>
        <div><label>Délai pour payer une commande (minutes)</label><input name="expiration_paiement_min" type="number" min="15" max="1440" value="${r.expiration_paiement_min}"></div>
        <div><label>Nom affiché (accueil, reçus)</label><input name="nom_vendeur" maxlength="80" value="${esc(r.nom_vendeur)}"></div>
        <div class="full"><label>Contact affiché (Telegram, e-mail…)</label><input name="contact" maxlength="120" value="${esc(r.contact ?? "")}" placeholder="@MonPseudoTelegram"></div>
        <div class="full"><label>Conditions d'utilisation et avertissement sur les risques (version ${r.cgu_version})</label>
          <textarea name="cgu_texte" style="min-height:320px;font-family:inherit">${esc(r.cgu_texte)}</textarea>
          <p class="muted small">« ## Titre » crée un titre. Modifier ce texte crée une nouvelle version : chacun devra l'accepter de nouveau avant de payer.</p></div>
      </div>
      <button class="btn btn-primary" type="submit">Enregistrer</button>
    </form>
    <div class="card"><h2>Réveil automatique (facultatif, recommandé)</h2>
      <p class="muted">Les rappels de fin d'abonnement et le suivi des performances tournent quand quelqu'un ouvre le site.
        Pour qu'ils tournent aussi la nuit, crée un réveil gratuit sur cron-job.org (voir le guide, étape 16) :</p>
      <div class="copy-field"><span class="mono addr">${esc(location.origin)}/api/cron/abonnement</span>
        <button class="btn btn-sm" type="button" id="copier-cron">Copier</button></div>
    </div>`;
  zone.querySelector("#ventes").addEventListener("change", async (e) => {
    try {
      await patch("/admin/abonnement/reglages", { ventes_ouvertes: e.target.checked });
      toast(e.target.checked ? "Ventes ouvertes" : "Ventes en pause", "ok");
    } catch (err) { toast(err.message, "err"); e.target.checked = !e.target.checked; }
  });
  zone.querySelector("#copier-cron").addEventListener("click", async () => {
    if (await copier(`${location.origin}/api/cron/abonnement`)) toast("Adresse copiée", "ok");
  });
  zone.querySelector("#f-reglages").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    withBusy(f.querySelector("[type=submit]"), async () => {
      const res = await patch("/admin/abonnement/reglages", {
        essai_jours: Number(val(f, "essai_jours")), parrainage_jours: Number(val(f, "parrainage_jours")),
        expiration_paiement_min: Number(val(f, "expiration_paiement_min")), nom_vendeur: val(f, "nom_vendeur"),
        contact: val(f, "contact") || null, cgu_texte: f.elements.cgu_texte.value,
      });
      toast(res.reglages.cgu_version !== r.cgu_version ? `Réglages enregistrés · conditions version ${res.reglages.cgu_version}` : "Réglages enregistrés", "ok");
      await reglages(zone);
    });
  });
}

/* =====================================================================
   strategies.js — Stratégies intégrées (confluence, divergence, IPA).

   Règle : les signaux ne sont envoyés qu'aux comptes autorisés par
   l'administrateur. Sans autorisation, l'onglet affiche un message et
   l'API ne renvoie de toute façon aucune stratégie.
   Un abonné autorisé peut couper une stratégie précise (strategy_mutes).
   ===================================================================== */

import { del, get, put } from "./api.js";
import { esc, fmtDate, toast } from "./ui.js";
import { abonnementActif, etatAbonnement, ouvrirOnglet } from "./abonnementEtat.js";

const TYPE_LABEL = {
  confluence: "3 confluences (MA + RSI + ATR)",
  divergence: "Divergence RSI + support/résistance",
  ipa: "IPA : liquidité, structure, FVG / order block",
};

export async function renderStrategies(container, profile) {
  const data = await get("/strategies");
  if (data.locked && abonnementActif()) {
    // Mode abonnement : on propose les offres (et l'essai gratuit s'il est disponible)
    const abo = etatAbonnement();
    container.innerHTML = `
      <div class="card locked">
        <div class="icon">🔒</div>
        <h2>Les signaux sont réservés aux abonnés</h2>
        <p class="muted">Chaque signal donne le sens, le prix d'entrée, le stop loss et l'objectif,
          envoyés sur Telegram et sur ton téléphone dès la clôture de la bougie.</p>
        <div class="row center-row" style="margin-top:1rem">
          ${abo?.moi?.essai_disponible ? `<button class="btn btn-primary" type="button" data-go-abo>🎁 Essai gratuit ${abo.essai_jours} jours</button>` : ""}
          <button class="btn ${abo?.moi?.essai_disponible ? "" : "btn-primary"}" type="button" data-go-abo>Voir les offres</button>
          <a class="btn" href="performances.html">📊 Performances</a>
        </div>
      </div>`;
    container.querySelectorAll("[data-go-abo]").forEach((b) => b.addEventListener("click", () => ouvrirOnglet("abonnement")));
    return;
  }
  if (data.locked) {
    container.innerHTML = `
      <div class="card locked">
        <div class="icon">🔒</div>
        <h2>Signaux des stratégies réservés aux abonnés</h2>
        <p class="muted">Tu peux déjà créer autant d'alertes de prix que ta limite le permet.
          Pour recevoir les signaux automatiques (confluence MA + RSI + ATR et divergences sur
          supports/résistances), demande l'accès à l'administrateur.</p>
      </div>`;
    return;
  }

  const { strategies } = data;
  const until = data.access_until
    ? `jusqu'au ${new Date(data.access_until).toLocaleDateString("fr-FR")}` : "sans date de fin";

  container.innerHTML = `
    <div class="card">
      <div class="row"><h2>Stratégies intégrées</h2><span class="spacer"></span>
        <span class="badge ok">Accès actif ${profile.role === "admin" ? "(admin)" : until}</span></div>
      <p class="muted">Les signaux sont calculés à la clôture de chaque bougie. Ils ne sont pas des conseils
        d'investissement : vérifie toujours le contexte avant d'entrer en position.</p>
      <div id="strat-list">
        ${strategies.length ? strategies.map((s) => `
          <div class="list-item" data-id="${s.id}">
            <div class="main">
              <div class="title">${esc(s.name)}</div>
              <div class="sub">${esc(s.symbol)} · ${esc(s.timeframe)} · ${TYPE_LABEL[s.type] || esc(s.type)}
                ${s.description ? `<br>${esc(s.description)}` : ""}
                <br>Dernier signal : ${fmtDate(s.last_signal_at)}</div>
            </div>
            <label class="switch" title="Recevoir les signaux">
              <input type="checkbox" ${s.muted ? "" : "checked"}><span></span></label>
          </div>`).join("") : '<div class="empty">Aucune stratégie active pour le moment.</div>'}
      </div>
    </div>`;

  container.querySelector("#strat-list").addEventListener("change", async (e) => {
    const id = e.target.closest("[data-id]")?.dataset.id;
    if (!id) return;
    try {
      if (e.target.checked) {
        await del(`/strategies/${id}/mute`);
        toast("Signaux réactivés pour cette stratégie", "ok");
      } else {
        await put(`/strategies/${id}/mute`);
        toast("Stratégie coupée", "ok");
      }
    } catch (err) {
      toast(err.message, "err");
      e.target.checked = !e.target.checked;
    }
  });
}

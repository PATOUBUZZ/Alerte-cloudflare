/* =====================================================================
   apiKey.js — Section "Clé API Twelve Data".

   La clé est envoyée UNE fois à l'API (PUT /api/apikey), qui la teste
   auprès de Twelve Data puis la CHIFFRE (AES-256-GCM) avant de l'écrire
   dans Neon. Le navigateur ne peut plus la relire : il n'affiche que les
   4 derniers caractères.
   ===================================================================== */

import { del, get, put } from "./api.js";
import { esc, fmtDate, toast, withBusy, KEY_STATUS } from "./ui.js";

const PLANS = {
  basic: { label: "Basic (gratuit) — 8/min, 800/jour", minute: 8, daily: 800 },
  custom: { label: "Plan payant (limites personnalisées)", minute: 55, daily: 1000000 },
};

export async function renderApiKey(container, profile) {
  const { key } = await get("/apikey");
  const [statusLabel, statusClass] = key ? KEY_STATUS[key.status] : ["Aucune clé", "err"];
  const used = key?.credits_day === new Date().toISOString().slice(0, 10) ? key.credits_used_today : 0;
  const pct = key ? Math.min(100, Math.round((used / key.daily_limit) * 100)) : 0;

  container.innerHTML = `
    <div class="card">
      <div class="row"><h2>Clé API Twelve Data</h2><span class="spacer"></span>
        <span class="badge ${statusClass}">${esc(statusLabel)}</span></div>
      <p class="muted">Tes alertes de prix utilisent <b>ta propre clé</b> : ton quota n'est partagé avec personne.
        Crée une clé gratuite sur <a href="https://twelvedata.com/register" target="_blank" rel="noopener">twelvedata.com</a>.</p>
      ${key ? `
        <div class="stats">
          <div class="stat"><small>Clé</small><b>${esc(key.key_hint)}</b></div>
          <div class="stat"><small>Crédits utilisés aujourd'hui</small><b>${used} / ${key.daily_limit}</b></div>
          <div class="stat"><small>Limite par minute</small><b>${key.minute_limit}</b></div>
        </div>
        <div style="height:6px;background:var(--border);border-radius:9px;margin:.75rem 0">
          <div style="width:${pct}%;height:100%;background:${pct > 85 ? "var(--sell)" : "var(--buy)"};border-radius:9px"></div>
        </div>
        ${key.status_message ? `<p class="muted">ℹ️ ${esc(key.status_message)}</p>` : ""}
        <small>Dernière vérification : ${fmtDate(key.last_checked_at)}</small>` : ""}
    </div>

    <div class="card">
      <h3>${key ? "Remplacer la clé" : "Ajouter ma clé"}</h3>
      <form id="key-form" class="grid">
        <div><label for="key-input">Clé API</label>
          <input id="key-input" type="password" autocomplete="off" placeholder="32 caractères" required minlength="16"></div>
        <div><label for="plan">Mon plan Twelve Data</label>
          <select id="plan">${Object.entries(PLANS).map(([k, p]) =>
            `<option value="${k}" ${k === "basic" ? "selected" : ""}>${p.label}</option>`).join("")}</select></div>
        <div id="custom-limits" class="grid grid-2" hidden>
          <div><label>Crédits / minute</label><input id="lim-min" type="number" min="1" value="55"></div>
          <div><label>Crédits / jour</label><input id="lim-day" type="number" min="1" value="1000000"></div>
        </div>
        <div class="row">
          <button class="btn btn-primary" type="submit">Tester et enregistrer</button>
          ${key ? '<button class="btn btn-danger" type="button" id="key-delete">Supprimer ma clé</button>' : ""}
        </div>
      </form>
    </div>

    <div class="card">
      <h3>Comment le quota est utilisé</h3>
      <p class="muted">Avec le plan gratuit, chaque symbole surveillé coûte 1 crédit par relevé.
        Le moteur espace automatiquement les relevés pour ne jamais dépasser 800 crédits/jour :
        environ <b>1 relevé toutes les 2 min</b> pour 1 symbole, toutes les 4 min pour 2 symboles, etc.
        Les mèches entre deux relevés sont quand même détectées (bougies 1 min).</p>
    </div>`;

  const plan = container.querySelector("#plan");
  plan.addEventListener("change", () => {
    container.querySelector("#custom-limits").hidden = plan.value !== "custom";
  });

  container.querySelector("#key-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const btn = e.submitter;
    withBusy(btn, async () => {
      const value = container.querySelector("#key-input").value.trim();
      const limits = plan.value === "custom"
        ? { minute: +container.querySelector("#lim-min").value, daily: +container.querySelector("#lim-day").value }
        : PLANS.basic;
      // L'API teste la clé auprès de Twelve Data (1 crédit) puis la chiffre
      const { key: saved } = await put("/apikey", { key: value, minute_limit: limits.minute, daily_limit: limits.daily });
      toast(saved.status === "valid" ? "Clé valide ✔ enregistrée et chiffrée." : "Clé enregistrée, le moteur la vérifiera.", "ok");
      await renderApiKey(container, profile);
    });
  });

  container.querySelector("#key-delete")?.addEventListener("click", (e) => {
    if (!confirm("Supprimer ta clé ? Tes alertes de prix seront suspendues.")) return;
    withBusy(e.currentTarget, async () => {
      await del("/apikey");
      toast("Clé supprimée.", "ok");
      await renderApiKey(container, profile);
    });
  });
}

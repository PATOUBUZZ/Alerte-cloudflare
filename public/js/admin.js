/* =====================================================================
   admin.js — Console d'administration (admin.html).

   Onglets : Tableau de bord · Utilisateurs · Stratégies · Symboles ·
             Backtests · Signaux · Journal des envois · Notifications manuelles
   Toutes les opérations passent par /api/admin/* : l'API vérifie à
   chaque appel que le compte connecté a le rôle 'admin'.
   ===================================================================== */

import { initPwa } from "./pwa.js";
import { signOut } from "./auth.js";
import { requireAdmin } from "./guard.js";
import { del, get, patch, post } from "./api.js";
import { esc, fmtDate, setupTabs, toast, withBusy, KEY_STATUS } from "./ui.js";
import { renderBacktests } from "./backtests.js";
import { renderAnalyse } from "./analyse.js";
import { renderBroadcasts } from "./adminBroadcasts.js";
import { mountThemeButton, syncFromProfile } from "./theme.js";
import { DEFAULT_PARAMS } from "./strategyDefaults.js";
import { CONFIG } from "./config.js";
import { renderAdminAbonnement } from "./adminAbonnement.js";

const TIMEFRAMES = ["1min", "5min", "15min", "30min", "1h", "4h", "1day"];

let ME = null;
let PRESELECT_USER = null; // utilisateur choisi via le bouton ✉️ de l'onglet Utilisateurs

// ---------------------------------------------------------------------
// Tableau de bord
// ---------------------------------------------------------------------
async function renderDashboard(el) {
  const { stats: s, heartbeat: hb, heartbeat_cloud: cloud } = await get("/admin/stats");
  const age = hb?.at ? (Date.now() - new Date(hb.at).getTime()) / 1000 : Infinity;
  const alive = age < 720;
  // Moteur Cloudflare en observation (affiché tant qu'il a donné signe de vie depuis moins d'1 h)
  const cloudAge = cloud?.at ? (Date.now() - new Date(cloud.at).getTime()) / 1000 : Infinity;
  const cloudCard = cloudAge < 3600 ? `
    <div class="card">
      <div class="row"><h2>☁️ Moteur Cloudflare (observation)</h2><span class="spacer"></span>
        <span class="badge ${cloudAge < 1500 ? "ok" : "err"}">${cloudAge < 1500 ? "En ligne" : "Hors ligne ?"}</span></div>
      <p class="muted">Dernier signe de vie : ${fmtDate(cloud.at)} · crédits stratégies aujourd'hui : ${cloud.strategy_credits_today}
        ${cloud.last_tick_ms != null ? ` · dernier passage : ${cloud.last_tick_ms} ms` : ""}</p>
      ${cloud.last_error ? `<p style="color:var(--sell)">⚠️ Dernière erreur (${fmtDate(cloud.last_error.at)}) :
        ${esc(cloud.last_error.message)}</p>` : ""}
      <p class="muted">Il calcule la stratégie en parallèle du PC et n'écrit qu'aux administrateurs (☁️).</p>
    </div>` : "";

  const stat = (label, value) => `<div class="stat"><small>${label}</small><b>${value ?? 0}</b></div>`;
  el.innerHTML = `
    <div class="card">
      <div class="row"><h2>Moteur${hb?.host?.startsWith("Cloudflare") ? " Cloudflare" : ""}</h2><span class="spacer"></span>
        <span class="badge ${alive ? "ok" : "err"}">${alive ? "En ligne" : "Hors ligne ?"}</span></div>
      <p class="muted">Dernier signe de vie : ${hb?.at ? fmtDate(hb.at) : "jamais"}
        ${hb?.dry_run ? " · <b>mode test (DRY_RUN)</b>" : ""}
        ${hb ? ` · crédits stratégies aujourd'hui : ${hb.strategy_credits_today}` : ""}
        ${hb?.host ? ` · machine : ${esc(hb.host)}` : ""}</p>
      ${hb?.last_error ? `<p style="color:var(--sell)">⚠️ Dernière erreur (${fmtDate(hb.last_error.at)}) :
        ${esc(hb.last_error.message)}</p>` : ""}
      <p class="muted">Le moteur envoie un signe de vie toutes les 5 min : « Hors ligne ? » s'affiche
        s'il n'a rien envoyé depuis plus de 12 min (PC éteint, moteur fermé, pas d'Internet).</p>
    </div>${cloudCard}
    <div class="stats">
      ${stat("Utilisateurs", s.users_total)}
      ${stat("Actifs", s.users_active)}
      ${stat("Accès stratégies", s.users_strategy)}
      ${stat("Clés valides", s.keys_valid)}
      ${stat("Clés en erreur", s.keys_invalid)}
      ${stat("Alertes actives", s.alerts_active)}
      ${stat("Stratégies actives", s.strategies_active)}
      ${stat("Signaux 24 h", s.signals_24h)}
      ${stat("Envois échoués 24 h", s.notif_failed_24h)}
    </div>`;
}

// ---------------------------------------------------------------------
// Utilisateurs
// ---------------------------------------------------------------------
async function renderUsers(el) {
  const { users } = await get("/admin/users");

  el.innerHTML = `
    <div class="card">
      <div class="row"><h2>Utilisateurs (${users.length})</h2><span class="spacer"></span>
        <input id="u-search" placeholder="Rechercher un e-mail…" style="max-width:260px"></div>
      <p class="muted">« Stratégies » = l'utilisateur reçoit les signaux des stratégies intégrées.
        Sans cet accès, il ne peut que créer des alertes de prix.</p>
      <div class="table-wrap"><table id="u-table">
        <tr><th>Utilisateur</th><th>Actif</th><th>Stratégies</th><th>Jusqu'au</th><th>Max alertes</th>
            <th>Rôle</th><th>Clé</th><th>Alertes</th><th>Canaux</th><th></th></tr>
        ${users.map((u) => {
          const [kl, kc] = u.key_status ? KEY_STATUS[u.key_status] : ["Aucune", ""];
          const until = u.strategy_access_until ? u.strategy_access_until.slice(0, 10) : "";
          const self = u.id === ME.id;
          return `<tr data-id="${u.id}" data-email="${esc(u.email.toLowerCase())}">
            <td><b>${esc(u.full_name || "—")}</b><br><small>${esc(u.email)}</small></td>
            <td><label class="switch"><input type="checkbox" data-f="is_active" ${u.is_active ? "checked" : ""} ${self ? "disabled" : ""}><span></span></label></td>
            <td><label class="switch"><input type="checkbox" data-f="strategy_access" ${u.strategy_access ? "checked" : ""}><span></span></label></td>
            <td><input type="date" data-f="strategy_access_until" value="${until}" style="width:150px"></td>
            <td><input type="number" data-f="max_price_alerts" min="0" max="500" value="${u.max_price_alerts}" style="width:80px"></td>
            <td><select data-f="role" ${self ? "disabled" : ""}>
              <option value="user" ${u.role === "user" ? "selected" : ""}>user</option>
              <option value="admin" ${u.role === "admin" ? "selected" : ""}>admin</option></select></td>
            <td><span class="badge ${kc}">${kl}</span><br><small>${u.credits_used_today ?? 0}/${u.daily_limit ?? "—"}</small></td>
            <td class="num">${u.alerts_active}/${u.alerts_total}</td>
            <td>${u.telegram_linked ? "📨" : ""}${u.push_devices ? ` 📱${u.push_devices}` : ""}${u.notify_webhook ? " 🔗" : ""}</td>
            <td><button class="btn btn-sm" type="button" data-msg title="Envoyer un message à cet utilisateur">✉️</button></td>
          </tr>`;
        }).join("")}
      </table></div>
    </div>`;

  el.querySelector("#u-search").addEventListener("input", (e) => {
    const term = e.target.value.toLowerCase();
    el.querySelectorAll("tr[data-id]").forEach((tr) => { tr.hidden = !tr.dataset.email.includes(term); });
  });

  // ✉️ : ouvre l'onglet Notifications avec cet utilisateur déjà choisi
  el.querySelectorAll("[data-msg]").forEach((btn) => btn.addEventListener("click", () => {
    PRESELECT_USER = btn.closest("tr").dataset.id;
    document.querySelector('.tabs [data-tab="notifications"]').click();
  }));

  // Chaque modification est enregistrée immédiatement
  el.querySelector("#u-table").addEventListener("change", async (e) => {
    const field = e.target.dataset.f;
    const id = e.target.closest("tr")?.dataset.id;
    if (!field || !id) return;
    let value = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (field === "max_price_alerts") value = Number(value);
    if (field === "strategy_access_until") value = value ? new Date(`${value}T23:59:59`).toISOString() : null;
    try {
      await patch(`/admin/users/${id}`, { [field]: value });
      toast("Utilisateur mis à jour", "ok");
    } catch (err) {
      toast(err.message, "err");
    }
  });
}

// ---------------------------------------------------------------------
// Stratégies
// ---------------------------------------------------------------------
async function renderStrategies(el) {
  const [{ strategies }, { symbols }] = await Promise.all([get("/admin/strategies"), get("/admin/symbols")]);

  el.innerHTML = `
    <div class="card">
      <h2 id="s-form-title">Nouvelle stratégie</h2>
      <form id="s-form" class="grid">
        <input type="hidden" name="id">
        <div class="grid grid-2">
          <div><label>Nom</label><input name="name" required maxlength="80"></div>
          <div><label>Type</label><select name="type">
            <option value="confluence">3 confluences (MA + RSI + ATR)</option>
            <option value="divergence">Divergence RSI + S/R</option>
            <option value="ipa">IPA : liquidité, structure, FVG / order block</option></select></div>
          <div><label>Symbole</label><select name="symbol_id">${symbols.map((s) =>
            `<option value="${s.id}">${esc(s.symbol)}${s.is_active ? "" : " (inactif)"}</option>`).join("")}</select></div>
          <div><label>Unité de temps</label><select name="timeframe">${TIMEFRAMES.map((t) =>
            `<option ${t === "15min" ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        </div>
        <div><label>Description (visible par les abonnés)</label><input name="description" maxlength="200"></div>
        <div><label>Paramètres (JSON)</label><textarea name="params"></textarea></div>
        <label class="check"><input type="checkbox" name="is_active" checked> Active</label>
        <div class="row">
          <button class="btn btn-primary" type="submit">Enregistrer</button>
          <button class="btn" type="button" id="s-reset">Nouveau</button>
        </div>
      </form>
    </div>
    <div class="card">
      <h2>Stratégies (${strategies.length})</h2>
      <p class="muted">Coût : 1 crédit de la clé plateforme par clôture de bougie et par couple
        symbole/unité de temps, quel que soit le nombre d'abonnés. En M15 : 96 crédits/jour.</p>
      <div id="s-list">${strategies.map((s) => `
        <div class="list-item" data-id="${s.id}">
          <div class="main"><div class="title">${esc(s.name)} ${s.is_active ? "" : '<span class="badge">inactive</span>'}</div>
            <div class="sub">${esc(s.symbol)} · ${esc(s.timeframe)} · ${esc(s.type)} ·
              dernier calcul ${fmtDate(s.last_run_at)} · dernier signal ${fmtDate(s.last_signal_at)}</div></div>
          <button class="btn btn-sm" data-action="edit">Modifier</button>
          <button class="btn btn-sm btn-danger" data-action="delete">✕</button>
        </div>`).join("") || '<div class="empty">Aucune stratégie.</div>'}</div>
    </div>`;

  const form = el.querySelector("#s-form");
  // form.elements évite les conflits avec les propriétés natives du formulaire (name, id…)
  const f = (n) => form.elements.namedItem(n);
  const setParams = (type, params) => {
    f("params").value = JSON.stringify({ ...DEFAULT_PARAMS[type], ...(params || {}) }, null, 2);
  };
  const reset = () => {
    form.reset(); f("id").value = "";
    el.querySelector("#s-form-title").textContent = "Nouvelle stratégie";
    setParams(f("type").value);
  };
  reset();
  f("type").addEventListener("change", () => setParams(f("type").value));
  el.querySelector("#s-reset").addEventListener("click", reset);

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      let params;
      try { params = JSON.parse(f("params").value); } catch { throw new Error("JSON des paramètres invalide"); }
      const row = {
        name: f("name").value.trim(),
        type: f("type").value,
        symbol_id: Number(f("symbol_id").value),
        timeframe: f("timeframe").value,
        description: f("description").value.trim() || null,
        params,
        is_active: f("is_active").checked,
      };
      if (f("id").value) {
        await patch(`/admin/strategies/${f("id").value}`, row);
      } else {
        await post("/admin/strategies", row);
      }
      toast("Stratégie enregistrée (prise en compte par le moteur sous 1 min)", "ok");
      await renderStrategies(el);
    });
  });

  el.querySelector("#s-list").addEventListener("click", async (e) => {
    const action = e.target.dataset.action;
    const id = e.target.closest("[data-id]")?.dataset.id;
    const s = strategies.find((x) => x.id === id);
    if (!action || !s) return;
    if (action === "edit") {
      f("id").value = s.id; f("name").value = s.name; f("type").value = s.type;
      f("symbol_id").value = s.symbol_id; f("timeframe").value = s.timeframe;
      f("description").value = s.description || ""; f("is_active").checked = s.is_active;
      setParams(s.type, s.params);
      el.querySelector("#s-form-title").textContent = `Modifier « ${s.name} »`;
      form.scrollIntoView({ behavior: "smooth" });
    } else if (action === "delete" && confirm(`Supprimer « ${s.name} » ?`)) {
      try {
        await del(`/admin/strategies/${id}`);
        await renderStrategies(el);
      } catch (err) { toast(err.message, "err"); }
    }
  });
}

// ---------------------------------------------------------------------
// Symboles
// ---------------------------------------------------------------------
async function renderSymbols(el) {
  const { symbols } = await get("/admin/symbols");
  el.innerHTML = `
    <div class="card">
      <h2>Ajouter un symbole</h2>
      <p class="muted">Format Twelve Data : <code>EUR/USD</code>, <code>BTC/USD</code>, <code>SPX</code>…
        Vérifie qu'il répond avec ta clé avant de l'activer (certains indices demandent un plan payant).</p>
      <form id="sym-form" class="grid grid-2">
        <div><label>Symbole</label><input name="symbol" required></div>
        <div><label>Nom affiché</label><input name="display_name" required></div>
        <div><label>Marché</label><select name="market">
          <option value="forex">Forex</option><option value="crypto">Crypto</option><option value="index">Indice</option></select></div>
        <div><label>Décimales</label><input name="price_decimals" type="number" min="0" max="10" value="5"></div>
        <div><button class="btn btn-primary btn-block" type="submit">Ajouter</button></div>
      </form>
    </div>
    <div class="card"><div class="table-wrap"><table id="sym-table">
      <tr><th>Symbole</th><th>Nom</th><th>Marché</th><th>Décimales</th><th>Actif</th></tr>
      ${symbols.map((s) => `<tr data-id="${s.id}"><td class="num">${esc(s.symbol)}</td><td>${esc(s.display_name)}</td>
        <td>${s.market}</td><td><input class="dec-input" type="number" min="0" max="10" value="${s.price_decimals}"
          style="width:4.5rem" title="Décimales affichées (or : 2, Forex : 5, JPY : 3)"></td>
        <td><label class="switch"><input type="checkbox" ${s.is_active ? "checked" : ""}><span></span></label></td></tr>`).join("")}
    </table></div></div>`;

  el.querySelector("#sym-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    withBusy(e.submitter, async () => {
      await post("/admin/symbols", {
        symbol: f.get("symbol").trim().toUpperCase(),
        display_name: f.get("display_name").trim(),
        market: f.get("market"),
        price_decimals: Number(f.get("price_decimals")),
      });
      toast("Symbole ajouté", "ok");
      await renderSymbols(el);
    });
  });

  el.querySelector("#sym-table").addEventListener("change", async (e) => {
    const id = e.target.closest("tr")?.dataset.id;
    // Case "Actif" ou nombre de décimales (affichage des prix dans les alertes)
    const body = e.target.classList.contains("dec-input")
      ? { price_decimals: Number(e.target.value) }
      : { is_active: e.target.checked };
    try {
      await patch(`/admin/symbols/${id}`, body);
      toast("Symbole mis à jour", "ok");
    } catch (err) { toast(err.message, "err"); }
  });
}

// ---------------------------------------------------------------------
// Signaux et journal
// ---------------------------------------------------------------------
async function renderSignals(el) {
  const { signals: rows } = await get("/admin/signals");
  el.innerHTML = `<div class="card"><h2>100 derniers signaux</h2><div class="table-wrap"><table>
    <tr><th>Date</th><th>Source</th><th>Symbole</th><th>Sens</th><th>Titre</th></tr>
    ${rows.map((s) => `<tr><td>${fmtDate(s.created_at)}</td><td>${s.source}</td><td>${esc(s.symbol)} ${esc(s.timeframe || "")}</td>
      <td><span class="badge ${s.direction}">${s.direction}</span></td><td>${esc(s.title)}</td></tr>`).join("")}
  </table></div></div>`;
}

async function renderLog(el) {
  const { log: rows } = await get("/admin/log");
  el.innerHTML = `<div class="card"><h2>Journal des envois</h2><div class="table-wrap"><table>
    <tr><th>Date</th><th>Utilisateur</th><th>Canal</th><th>Résultat</th></tr>
    ${rows.map((r) => `<tr><td>${fmtDate(r.created_at)}</td><td>${esc(r.email || "—")}</td><td>${r.channel}</td>
      <td>${r.success ? '<span class="badge ok">OK</span>' : `<span class="badge err">Échec</span> <small>${esc((r.error || "").slice(0, 90))}</small>`}</td></tr>`).join("")}
  </table></div></div>`;
}

// ---------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------
const RENDERERS = {
  tableau: renderDashboard, utilisateurs: renderUsers, strategies: renderStrategies,
  symboles: renderSymbols, backtests: renderBacktests, signaux: renderSignals, journal: renderLog,
  analyse: renderAnalyse,
  notifications: (el) => { const id = PRESELECT_USER; PRESELECT_USER = null; return renderBroadcasts(el, id); },
  abonnement: renderAdminAbonnement,
};

async function main() {
  initPwa();          // service worker, bouton « Installer », bandeau hors ligne
  ME = await requireAdmin();
  if (!ME) return;
  document.getElementById("who").textContent = ME.email;
  document.getElementById("logout").addEventListener("click", signOut);
  document.getElementById("app").hidden = false;
  syncFromProfile(ME);
  mountThemeButton(document.getElementById("theme-btn"), (theme) => patch("/settings", { theme }));

  // Onglet « Abonnement » seulement si le mode est activé dans js/config.js
  if (!CONFIG.MODE_ABONNEMENT) {
    document.querySelector('.tabs [data-tab="abonnement"]')?.remove();
    document.querySelector('[data-panel="abonnement"]')?.remove();
  }

  setupTabs(document.querySelector(".tabs"), async (name) => {
    const panel = document.querySelector(`[data-panel="${name}"]`);
    panel.innerHTML = '<div class="empty">Chargement…</div>';
    try {
      await RENDERERS[name](panel);
    } catch (err) {
      panel.innerHTML = `<div class="card">Erreur : ${esc(err.message)}</div>`;
    }
  });
}

// Hors ligne au démarrage : page dédiée plutôt qu'un écran vide
main().catch((err) => {
  if (!navigator.onLine) location.replace("/offline.html");
  else console.error(err);
});

/* =====================================================================
   alerts.js — FONCTION 1 côté interface : alertes de niveaux de prix.
   Ouvert à TOUS les utilisateurs (dans la limite fixée par l'admin).
   L'API et le trigger SQL vérifient aussi la limite.
   ===================================================================== */

import { del, get, patch, post } from "./api.js";
import { CONDITION_LABELS, esc, fmtDate, fmtPrice, toast, withBusy } from "./ui.js";

export async function renderAlerts(container, profile) {
  const [{ symbols }, { alerts, max, key_status: keyStatus }] = await Promise.all([get("/symbols"), get("/alerts")]);

  const noKey = !keyStatus || keyStatus === "invalid";
  const full = alerts.length >= max;
  const groups = { forex: "Forex", crypto: "Crypto", index: "Indices" };

  container.innerHTML = `
    ${noKey ? `<div class="card" style="border-color:var(--warn)">
      ⚠️ Ajoute une clé Twelve Data valide dans l'onglet <b>Clé API</b> : sans elle, tes alertes ne sont pas surveillées.
    </div>` : ""}

    <div class="card">
      <div class="row"><h2>Nouvelle alerte de prix</h2><span class="spacer"></span>
        <span class="badge ${full ? "err" : ""}">${alerts.length} / ${max}</span></div>
      <form id="alert-form" class="grid grid-2">
        <div><label>Instrument</label>
          <select name="symbol_id" required>
            ${Object.entries(groups).map(([m, label]) => {
              const opts = symbols.filter((s) => s.market === m);
              return opts.length ? `<optgroup label="${label}">${opts.map((s) =>
                `<option value="${s.id}">${esc(s.symbol)} — ${esc(s.display_name)}</option>`).join("")}</optgroup>` : "";
            }).join("")}
          </select></div>
        <div><label>Condition</label>
          <select name="condition">${Object.entries(CONDITION_LABELS).map(([k, v]) =>
            `<option value="${k}">${v}</option>`).join("")}</select></div>
        <div><label>Niveau de prix</label>
          <input name="target_price" type="number" step="any" min="0" required placeholder="ex. 1.08500"></div>
        <div><label>Note (optionnel)</label>
          <input name="note" maxlength="200" placeholder="ex. cassure de la résistance H4"></div>
        <label class="check"><input type="checkbox" name="repeat"> Répéter (se réarme quand le prix revient)</label>
        <div><label>Délai minimal entre 2 alertes (min)</label>
          <input name="cooldown_minutes" type="number" min="1" max="10080" value="30"></div>
        <div><button class="btn btn-primary btn-block" type="submit" ${full ? "disabled" : ""}>Créer l'alerte</button></div>
      </form>
    </div>

    <div class="card">
      <h2>Mes alertes</h2>
      <div id="alert-list">
        ${alerts.length ? alerts.map((a) => {
          const d = a.price_decimals ?? 5;
          return `<div class="list-item" data-id="${a.id}">
            <div class="main">
              <div class="title">${esc(a.symbol)} · ${CONDITION_LABELS[a.condition]}
                <span class="mono">${fmtPrice(a.target_price, d)}</span></div>
              <div class="sub">
                ${a.repeat ? "🔁 Répétée" : "1️⃣ Unique"} · déclenchée ${a.triggered_count}× ·
                dernier prix <span class="mono">${fmtPrice(a.last_price, d)}</span> (${fmtDate(a.last_checked_at)})
                ${a.note ? `<br>📝 ${esc(a.note)}` : ""}
              </div>
            </div>
            <label class="switch" title="Activer / désactiver">
              <input type="checkbox" data-action="toggle" ${a.is_active ? "checked" : ""}><span></span></label>
            <button class="btn btn-sm btn-danger" data-action="delete" title="Supprimer">✕</button>
          </div>`;
        }).join("") : '<div class="empty">Aucune alerte pour le moment.</div>'}
      </div>
    </div>`;

  // Création
  container.querySelector("#alert-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    withBusy(e.submitter, async () => {
      await post("/alerts", {
        symbol_id: Number(f.get("symbol_id")),
        condition: f.get("condition"),
        target_price: Number(f.get("target_price")),
        note: f.get("note") || null,
        repeat: f.get("repeat") === "on",
        cooldown_minutes: Number(f.get("cooldown_minutes")),
      });
      toast("Alerte créée. Elle est surveillée dans la minute qui suit.", "ok");
      await renderAlerts(container, profile);
    });
  });

  // Activer / désactiver / supprimer
  container.querySelector("#alert-list").addEventListener("click", async (e) => {
    const action = e.target.dataset.action;
    const id = e.target.closest("[data-id]")?.dataset.id;
    if (!action || !id) return;
    try {
      if (action === "toggle") {
        await patch(`/alerts/${id}`, { is_active: e.target.checked });
        toast(e.target.checked ? "Alerte réactivée" : "Alerte en pause", "ok");
      } else if (action === "delete" && confirm("Supprimer cette alerte ?")) {
        await del(`/alerts/${id}`);
        await renderAlerts(container, profile);
      }
    } catch (err) {
      toast(err.message, "err");
      await renderAlerts(container, profile);
    }
  });
}

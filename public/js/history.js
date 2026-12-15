/* =====================================================================
   history.js — Journal des signaux reçus.
   L'API filtre : alertes de prix de l'utilisateur
   + signaux des stratégies s'il a l'accès.
   ===================================================================== */

import { get } from "./api.js";
import { esc, fmtDate } from "./ui.js";

const num = (v) => (v == null ? "—" : Number(Number(v).toPrecision(6)).toString());

const SOURCE_LABEL = { price_alert: "Alerte prix", confluence: "Confluence", divergence: "Divergence", test: "Test" };

export async function renderHistory(container) {
  const { signals } = await get("/signals");

  container.innerHTML = `
    <div class="card">
      <h2>Historique des signaux</h2>
      ${signals.length ? signals.map((s) => {
        const sl = s.payload?.stop_loss, tp = s.payload?.take_profit;
        const dir = s.direction === "buy" ? "buy" : s.direction === "sell" ? "sell" : "";
        return `<div class="list-item">
          <div class="main">
            <div class="title">${esc(s.title)}</div>
            <div class="sub">${esc(s.message)}${sl != null ? `<br>Entrée ≈ <span class="mono">${num(s.price)}</span> · SL <span class="mono">${num(sl)}</span> · TP <span class="mono">${num(tp)}</span>` : ""}</div>
            <small>${fmtDate(s.created_at)} · ${SOURCE_LABEL[s.source] || s.source}${s.timeframe ? " · " + esc(s.timeframe) : ""}</small>
          </div>
          <span class="badge ${dir}">${s.direction === "buy" ? "ACHAT" : s.direction === "sell" ? "VENTE" : "INFO"}</span>
        </div>`;
      }).join("") : '<div class="empty">Aucun signal pour le moment.</div>'}
    </div>`;
}

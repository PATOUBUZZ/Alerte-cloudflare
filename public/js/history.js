/* =====================================================================
   history.js — Journal des signaux reçus.
   L'API filtre : alertes de prix de l'utilisateur
   + signaux des stratégies s'il a l'accès.
   ===================================================================== */

import { get } from "./api.js";
import { esc, fmtDate } from "./ui.js";
import { abonnementActif, ouvrirOnglet } from "./abonnementEtat.js";

const num = (v) => (v == null ? "—" : Number(Number(v).toPrecision(6)).toString());

const SOURCE_LABEL = { price_alert: "Alerte prix", confluence: "Confluence", divergence: "Divergence", ipa: "IPA", test: "Test" };

// Messages de suivi d'un signal (options de la stratégie)
const KIND_LABEL = { invalidation: "tendance invalidée", fill: "ordre exécuté", expired: "ordre expiré",
  cancel: "ordre à annuler", breakeven: "stop au point d'entrée" };

/**
 * Mode abonnement, compte non abonné : aperçu des derniers signaux envoyés
 * aux abonnés, SANS les niveaux (l'API ne les renvoie pas).
 */
async function apercuAbonnes() {
  try {
    const { signaux, total_30j } = await get("/signaux/apercu");
    if (!signaux.length) return "";
    return `<div class="card teaser">
      <div class="row"><h2>Derniers signaux des abonnés</h2><span class="spacer"></span>
        <span class="badge">${total_30j} en 30 jours</span></div>
      ${signaux.map((s) => `<div class="list-item">
        <div class="main"><div class="title">${esc(s.symbol)} · ${esc(s.timeframe || "")}
          ${KIND_LABEL[s.kind] ? ` · ${KIND_LABEL[s.kind]}` : ""}</div>
          <div class="sub blurred" aria-hidden="true">Entrée 0000.00 · SL 0000.00 · TP 0000.00</div>
          <small>${fmtDate(s.created_at)}</small></div>
        <span class="badge blurred" aria-hidden="true">ACHAT</span></div>`).join("")}
      <button class="btn btn-primary btn-block" type="button" data-go-abo style="margin-top:.75rem">🔓 Débloquer les signaux</button>
    </div>`;
  } catch {
    return "";
  }
}

export async function renderHistory(container, profile) {
  const { signals } = await get("/signals");
  const teaser = abonnementActif() && !profile?.has_strategy_access ? await apercuAbonnes() : "";

  container.innerHTML = teaser + `
    <div class="card">
      <h2>Historique des signaux</h2>
      ${signals.length ? signals.map((s) => {
        const sl = s.payload?.stop_loss, tp = s.payload?.take_profit;
        const dir = s.direction === "buy" ? "buy" : s.direction === "sell" ? "sell" : "";
        return `<div class="list-item">
          <div class="main">
            <div class="title">${esc(s.title)}</div>
            <div class="sub">${esc(s.message)}${sl != null ? `<br>${s.payload?.limit_price != null && (s.payload?.kind ?? "entry") === "entry" ? "Limite" : "Entrée ≈"} <span class="mono">${num(s.price)}</span> · SL <span class="mono">${num(sl)}</span> · TP <span class="mono">${num(tp)}</span>` : ""}</div>
            <small>${fmtDate(s.created_at)} · ${SOURCE_LABEL[s.source] || s.source}${s.timeframe ? " · " + esc(s.timeframe) : ""}</small>
          </div>
          <span class="badge ${dir}">${s.direction === "buy" ? "ACHAT" : s.direction === "sell" ? "VENTE" : "INFO"}</span>
        </div>`;
      }).join("") : '<div class="empty">Aucun signal pour le moment.</div>'}
    </div>`;
  container.querySelector("[data-go-abo]")?.addEventListener("click", () => ouvrirOnglet("abonnement"));
}

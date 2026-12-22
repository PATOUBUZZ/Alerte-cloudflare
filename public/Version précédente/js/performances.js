/* =====================================================================
   performances.js — Résultats RÉELS des signaux envoyés (page publique).
   Calcul : entrée au prix du signal, sortie à l'objectif, au stop
   (les deux dans la même bougie → stop) ou à l'alerte « tendance invalidée ».
   Sans frais ni spread. R = résultat en multiples du risque.
   ===================================================================== */

import { get } from "./api.js";
import { esc } from "./ui.js";
import { mountThemeButton } from "./theme.js";

mountThemeButton(document.getElementById("theme-btn"));
const root = document.getElementById("perf");
const STATUT = { tp: ["Objectif", "ok"], sl: ["Stop", "err"], sortie: ["Sortie anticipée", "warn"], expire: ["Clôturé (30 j)", ""] };
const num = (v) => (v == null ? "—" : Number(Number(v).toPrecision(6)).toString());
const signe = (v) => `${v > 0 ? "+" : ""}${v}`;

try {
  const { resume: r, mois, derniers } = await get("/performances");
  if (!r.trades) {
    root.innerHTML = `<div class="card"><h1>Performances</h1>
      <p class="muted">Les statistiques apparaîtront dès que les premiers signaux seront clôturés
        (objectif, stop ou sortie).${r.ouverts ? ` ${r.ouverts} signal${r.ouverts > 1 ? "s" : ""} en cours.` : ""}</p></div>`;
  } else {
    const taux = Math.round((r.gagnants / r.trades) * 100);
    const maxAbs = Math.max(1, ...mois.map((m) => Math.abs(m.r)));
    root.innerHTML = `
      <div class="card">
        <h1>Performances réelles</h1>
        <p class="muted">Tous les signaux envoyés depuis le ${new Date(r.depuis).toLocaleDateString("fr-FR")}, calculés automatiquement.</p>
        <div class="stats">
          <div class="stat"><small>Signaux clôturés</small><b>${r.trades}</b></div>
          <div class="stat"><small>Gagnants</small><b>${taux} %</b></div>
          <div class="stat"><small>Résultat cumulé</small><b class="${r.r_total >= 0 ? "tp" : "sl"}">${signe(r.r_total)} R</b></div>
          <div class="stat"><small>Moyenne par signal</small><b>${signe(r.r_moyen)} R</b></div>
        </div>
        ${r.ouverts ? `<p class="muted small" style="margin-top:.75rem">${r.ouverts} signal${r.ouverts > 1 ? "s" : ""} encore en cours (non comptés).</p>` : ""}
      </div>
      <div class="card"><h2>Par mois</h2>
        ${mois.map((m) => `<div class="bar-row"><span>${m.mois}</span>
          <div class="bar-track"><div class="bar-fill ${m.r >= 0 ? "pos" : "neg"}" style="width:${(Math.abs(m.r) / maxAbs) * 50}%"></div></div>
          <span class="mono ${m.r >= 0 ? "tp" : "sl"}" style="text-align:right">${signe(m.r)} R</span></div>`).join("")}
        <p class="muted small">1 R = le risque pris sur un signal (distance entre l'entrée et le stop).</p>
      </div>
      <div class="card"><h2>Derniers signaux clôturés</h2>
        ${derniers.map((t) => {
          const [lib, cls] = STATUT[t.statut] || [t.statut, ""];
          return `<div class="list-item"><div class="main">
            <div class="title">${t.direction === "buy" ? "ACHAT" : "VENTE"} ${esc(t.symbol)} · ${esc(t.timeframe)}</div>
            <div class="sub">Entrée <span class="mono">${num(t.entree)}</span> · <span class="sl">SL <span class="mono">${num(t.stop)}</span></span>
              · <span class="tp">TP <span class="mono">${num(t.objectif)}</span></span></div>
            <small>${new Date(t.signal_le).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small></div>
            <span class="badge ${cls}">${lib}</span><b class="mono ${t.r >= 0 ? "tp" : "sl"}">${signe(t.r)} R</b></div>`;
        }).join("")}
      </div>`;
  }
  root.insertAdjacentHTML("beforeend", `<p class="muted small center">Résultats calculés sans frais ni spread, au prix du signal.
    Les performances passées ne garantissent pas les résultats futurs. <a href="cgu.html">Risques</a></p>`);
} catch (err) {
  root.innerHTML = `<div class="card">${esc(err.message)}</div>`;
}

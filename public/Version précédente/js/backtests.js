/* =====================================================================
   backtests.js — Onglet "Backtests" de la console admin.

   1. Choisir une stratégie (ses paramètres sont recopiés et modifiables :
      on peut tester d'autres réglages SANS toucher à la stratégie active).
   2. Lancer : le moteur Python télécharge l'historique, rejoue la
      stratégie bougie par bougie et simule les trades (≈ 20 s à 1 min).
   3. Lire les résultats : statistiques, courbe de capital, liste des trades,
      et comparaison réglage / vérification si le découpage est activé.
   4. Exporter plusieurs backtests d'un coup : cases à cocher dans
      l'historique → résumés copiés, fichier .txt unique ou tableau
      comparatif .csv (Excel).
   ===================================================================== */

import { del, get, post } from "./api.js";
import { esc, fmtDate, toast, withBusy } from "./ui.js";
import { DEFAULT_PARAMS } from "./strategyDefaults.js";

const STATUS = {
  pending: ["En attente du moteur", "warn"],
  running: ["En cours…", "warn"],
  done: ["Terminé", "ok"],
  error: ["Erreur", "err"],
};

let pollTimer = null;

const num = (v, d = 2) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("fr-FR", { maximumFractionDigits: d }));
const signed = (v, d = 2, unit = "") => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : ""}${num(v, d)}${unit}`);
const tone = (v) => (v > 0 ? "var(--buy)" : v < 0 ? "var(--sell)" : "inherit");

// ---------------------------------------------------------------------
// Courbe de capital en SVG (aucune bibliothèque nécessaire)
// ---------------------------------------------------------------------
function equityChart(points, initial, splitTime) {
  if (!points?.length || points.length < 2) return '<div class="empty">Pas assez de trades pour tracer la courbe.</div>';
  const W = 640, H = 220, P = 30;
  const values = points.map((p) => p.v);
  const min = Math.min(...values, initial), max = Math.max(...values, initial);
  const span = max - min || 1;
  const x = (i) => P + (i / (points.length - 1)) * (W - P * 2);
  const y = (v) => H - P - ((v - min) / span) * (H - P * 2);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const last = values[values.length - 1];
  const color = last >= initial ? "var(--buy)" : "var(--sell)";
  let split = "";
  if (splitTime) {
    const k = points.findIndex((p) => p.t >= splitTime);
    if (k > 0) {
      split = `<line x1="${x(k)}" x2="${x(k)}" y1="${P / 2}" y2="${H - P}" stroke="var(--warn)" stroke-dasharray="4 4"/>
        <text x="${x(k) + 4}" y="${P / 2 + 10}" fill="var(--warn)" font-size="11">vérification →</text>`;
    }
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Courbe de capital">
    <line x1="${P}" x2="${W - P}" y1="${y(initial)}" y2="${y(initial)}" stroke="var(--border)" stroke-dasharray="3 3"/>
    <text x="${P}" y="${y(initial) - 4}" fill="var(--muted)" font-size="11">capital de départ ${num(initial, 0)}</text>
    ${split}
    <polyline points="${line}" fill="none" stroke="${color}" stroke-width="2"/>
    <text x="${W - P}" y="${y(last) - 6}" fill="${color}" font-size="12" text-anchor="end">${num(last, 0)}</text>
  </svg>`;
}

function statCards(s) {
  const card = (label, value, color = "inherit") =>
    `<div class="stat"><small>${label}</small><b style="color:${color}">${value}</b></div>`;
  return `<div class="stats">
    ${card("Trades", s.trades ?? 0)}
    ${card("Taux de réussite", `${num(s.win_rate, 1)} %`)}
    ${card("Profit factor", num(s.profit_factor), s.profit_factor >= 1 ? "var(--buy)" : "var(--sell)")}
    ${card("Gain moyen", signed(s.avg_r, 2, " R"), tone(s.avg_r))}
    ${card("Rendement", signed(s.return_pct, 1, " %"), tone(s.return_pct))}
    ${card("Perte max. (drawdown)", `${num(s.max_drawdown_pct, 1)} %`, "var(--sell)")}
    ${card("Pertes consécutives max.", s.max_consecutive_losses ?? 0)}
    ${card("Durée moy. (bougies)", num(s.avg_bars_held, 1))}
    ${s.exits_cross ? card("Sorties sur croisement", s.exits_cross) : ""}
    ${s.breakevens ? card("Sorties au point d'entrée", s.breakevens) : ""}
    ${s.orders_filled !== undefined ? card("Ordres limites exécutés", `${s.orders_filled} / ${(s.orders_filled ?? 0) + (s.orders_expired ?? 0) + (s.orders_cancelled ?? 0)}`) : ""}
    ${s.orders_expired ? card("Ordres expirés", s.orders_expired) : ""}
    ${s.orders_cancelled ? card("Ordres annulés", s.orders_cancelled) : ""}
  </div>`;
}

function splitTable(st) {
  if (!st.in_sample) return "";
  const row = (label, s) => `<tr><td>${label}</td><td class="num">${s.trades ?? 0}</td>
    <td class="num">${num(s.win_rate, 1)} %</td><td class="num">${num(s.profit_factor)}</td>
    <td class="num" style="color:${tone(s.avg_r)}">${signed(s.avg_r, 2, " R")}</td>
    <td class="num">${num(s.max_drawdown_pct, 1)} %</td></tr>`;
  const ins = st.in_sample, oos = st.out_of_sample;
  const warning = ins.trades && oos.trades && ins.avg_r > 0 && oos.avg_r <= 0
    ? '<p style="color:var(--warn)">⚠️ Positif sur la partie réglage mais pas sur la vérification : réglages probablement sur-optimisés.</p>'
    : "";
  return `<h3 style="margin-top:1rem">Réglage / vérification</h3>
    <div class="table-wrap"><table><tr><th>Partie</th><th>Trades</th><th>Réussite</th><th>PF</th><th>Moyenne</th><th>Drawdown</th></tr>
    ${row("Réglage (début)", ins)}${row("Vérification (fin)", oos)}</table></div>${warning}`;
}

function tradesTable(trades) {
  if (!trades?.length) return '<div class="empty">Aucun trade sur la période.</div>';
  const label = { tp: "Objectif", sl: "Stop", be: "Point d'entrée", cross: "Croisement MA", end: "Ouvert (fin)" };
  const rows = trades.slice(-100).reverse().map((t) => `<tr>
    <td>${fmtDate(t.entry_time)}</td>
    <td><span class="badge ${t.direction}">${t.direction === "buy" ? "ACHAT" : "VENTE"}</span></td>
    <td class="num">${t.entry}</td><td class="num">${t.stop}</td><td class="num">${t.target}</td>
    <td>${label[t.result] || t.result}</td>
    <td class="num" style="color:${tone(t.r)}">${signed(t.r, 2, " R")}</td></tr>`).join("");
  const title = trades.length > 100
    ? `Trades (100 derniers affichés sur ${trades.length} — tous dans le fichier .csv)` : `Trades (${trades.length})`;
  return `<h3 style="margin-top:1rem">${title}</h3>
    <div class="table-wrap"><table><tr><th>Entrée</th><th>Sens</th><th>Prix</th><th>Stop</th><th>Objectif</th>
    <th>Sortie</th><th>Résultat</th></tr>${rows}</table></div>`;
}

// ---------------------------------------------------------------------
// Export des résultats (tout se fait dans le navigateur)
// ---------------------------------------------------------------------
function slug(b) {
  return `backtest_${(b.symbol || "").replace(/[^A-Za-z0-9]+/g, "")}_${b.timeframe}_${(b.created_at || "").slice(0, 10)}`;
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Résumé texte : idéal pour copier-coller dans une discussion. */
function summaryText(b) {
  const s = b.stats || {};
  const line = (label, st) => st && st.trades !== undefined
    ? `${label} : ${st.trades} trades | réussite ${st.win_rate ?? "—"} % | PF ${st.profit_factor ?? "—"} | ` +
      `moyenne ${st.avg_r ?? "—"} R | rendement ${st.return_pct ?? "—"} % | drawdown ${st.max_drawdown_pct ?? "—"} % | ` +
      `pertes consécutives max ${st.max_consecutive_losses ?? "—"}`
    : `${label} : aucun trade`;
  return [
    `BACKTEST — ${b.label || b.strategy_name}`,
    `Actif : ${b.symbol} ${b.timeframe} | type : ${b.type}`,
    `Période : ${s.period_start || "?"} → ${s.period_end || "?"} | ${s.bars ?? "?"} bougies obtenues / ${b.bars} demandées`,
    `Réglages : spread ${b.spread} | risque ${b.risk_percent} % | capital ${b.initial_capital} | découpage ${Number(b.split_ratio) ? b.split_ratio : "aucun"}`,
    `Paramètres : ${JSON.stringify(b.params)}`,
    "",
    line("Global", s),
    s.in_sample ? line("Réglage (début)", s.in_sample) : "",
    s.out_of_sample ? line("Vérification (fin)", s.out_of_sample) : "",
    `Achats ${s.buys ?? 0} | ventes ${s.sells ?? 0} | sorties sur croisement ${s.exits_cross ?? 0} | durée moyenne ${s.avg_bars_held ?? "—"} bougies`,
    s.breakevens ? `Sorties au point d'entrée : ${s.breakevens}` : "",
    s.orders_filled !== undefined
      ? `Ordres limites : ${s.orders_filled} exécutés | ${s.orders_expired ?? 0} expirés | ${s.orders_cancelled ?? 0} annulés` : "",
  ].filter((x) => x !== "").join("\n");
}

/** Trades en CSV compatible Excel français (séparateur ; et virgule décimale). */
function tradesCsv(trades) {
  const fr = (v) => (v === null || v === undefined ? "" : String(v).replace(".", ","));
  const cols = ["signal_time", "entry_time", "direction", "entry", "stop", "target", "exit_time", "exit", "result", "r", "bars_held"];
  const head = ["Signal", "Entrée (heure)", "Sens", "Prix d'entrée", "Stop", "Objectif", "Sortie (heure)", "Prix de sortie", "Résultat", "R", "Bougies"];
  const rows = (trades || []).map((t) => cols.map((c) => (typeof t[c] === "number" ? fr(t[c]) : (t[c] ?? ""))).join(";"));
  return "\ufeff" + [head.join(";"), ...rows].join("\r\n");
}

/** Tous les trades de plusieurs backtests dans un seul fichier (une colonne « Test » en tête). */
function allTradesCsv(list) {
  const fr = (v) => (v === null || v === undefined ? "" : String(v).replace(".", ","));
  const cols = ["signal_time", "entry_time", "direction", "entry", "stop", "target", "exit_time", "exit", "result", "r", "bars_held"];
  const head = ["N°", "Test", "Actif", "UT", "Signal", "Entrée (heure)", "Sens", "Prix d'entrée", "Stop", "Objectif",
    "Sortie (heure)", "Prix de sortie", "Résultat", "R", "Bougies"];
  const rows = [];
  list.forEach((b, i) => {
    const nom = String(b.label || b.strategy_name || "").replace(/;/g, ",");
    for (const t of b.trades || []) {
      rows.push([i + 1, nom, b.symbol, b.timeframe,
        ...cols.map((c) => (typeof t[c] === "number" ? fr(t[c]) : (t[c] ?? "")))].join(";"));
    }
  });
  return "\ufeff" + [head.join(";"), ...rows].join("\r\n");
}

/** Tableau comparatif de plusieurs backtests (une ligne par test), Excel français. */
const V4_KEYS = ["atr_max_ratio", "confirm_close_ratio", "entry_mode", "pullback_atr", "limit_bars", "breakeven_r", "max_losses_per_day", "pivot_filter", "pivot_clearance_r"];
// Réglages propres à la stratégie IPA (colonnes vides pour les autres types)
const IPA_KEYS = ["setup", "entry_level", "swing_bars", "min_rr", "max_rr", "fallback_rr", "premium_discount", "session_filter", "htf_filter", "htf_timeframe", "prev_day_liquidity"];
function comparisonCsv(list) {
  const fr = (v) => (v === null || v === undefined ? ""
    : typeof v === "number" || /^-?\d+(\.\d+)?$/.test(String(v)) ? String(Number(v)).replace(".", ",")
      : String(v).replace(/;/g, ","));
  const part = (st) => [st?.trades, st?.win_rate, st?.profit_factor, st?.avg_r, st?.return_pct, st?.max_drawdown_pct, st?.max_consecutive_losses];
  const head = ["Date", "Test", "Actif", "UT", "Bougies", "Spread",
    "Trades", "Réussite %", "PF", "R moyen", "Rendement %", "Drawdown %", "Pertes consécutives max",
    "Vérif. trades", "Vérif. réussite %", "Vérif. PF", "Vérif. R moyen", "Vérif. rendement %", "Vérif. drawdown %", "Vérif. pertes consécutives",
    "Sorties au point d'entrée", "Ordres exécutés", "Ordres expirés", "Ordres annulés", ...V4_KEYS, "Type", ...IPA_KEYS];
  const rows = list.map((b) => {
    const s = b.stats || {};
    const p = b.params || {};
    return [(b.created_at || "").slice(0, 16).replace("T", " "), b.label || b.strategy_name, b.symbol, b.timeframe, s.bars ?? b.bars, b.spread,
      ...part(s), ...part(s.out_of_sample), s.breakevens ?? "", s.orders_filled ?? "", s.orders_expired ?? "", s.orders_cancelled ?? "",
      ...V4_KEYS.map((k) => p[k] ?? ""), b.type ?? "", ...IPA_KEYS.map((k) => (b.type === "ipa" ? p[k] ?? "" : ""))].map(fr).join(";");
  });
  return "\ufeff" + [head.join(";"), ...rows].join("\r\n");
}

// ---------------------------------------------------------------------
// Détail d'un backtest (avec actualisation automatique tant qu'il tourne)
// ---------------------------------------------------------------------
async function showDetail(box, id, onDeleted) {
  clearTimeout(pollTimer);
  const { backtest: b } = await get(`/admin/backtests/${id}`);
  const [label, cls] = STATUS[b.status];
  const s = b.stats || {};

  box.innerHTML = `<div class="card">
    <div class="row"><h2>${esc(b.label || b.strategy_name)}</h2><span class="spacer"></span>
      <span class="badge ${cls}">${label}</span></div>
    <p class="muted">${esc(b.symbol)} · ${esc(b.timeframe)} · ${esc(b.type)} · ${b.bars} bougies demandées${s.bars ? ` (${s.bars} obtenues)` : ""} ·
      risque ${num(b.risk_percent)} % par trade · spread ${num(b.spread, 6)}
      · source : ${b.data_source === "csv_mt5" ? `CSV MT5${b.data_file ? " (" + esc(b.data_file) + ")" : ""}` : "Twelve Data"}
      ${s.period_start ? `<br>Période : ${fmtDate(s.period_start)} → ${fmtDate(s.period_end)}` : ""}</p>
    ${b.status === "error" ? `<p style="color:var(--sell)">${esc(b.error)}</p>` : ""}
    ${b.status === "pending" || b.status === "running"
      ? `<div class="empty">Le moteur traite la demande… (actualisation automatique)<br>
         <small>Le moteur doit être en marche. Compte 20 s à 1 min.</small></div>`
      : ""}
    ${b.status === "done" ? `
      ${statCards(s)}
      <h3 style="margin-top:1rem">Courbe de capital</h3>
      ${equityChart(b.equity, Number(b.initial_capital), s.split_time)}
      ${splitTable(s)}
      ${tradesTable(b.trades)}
      <details style="margin-top:1rem"><summary class="muted">Paramètres testés</summary>
        <pre class="mono" style="white-space:pre-wrap">${esc(JSON.stringify(b.params, null, 2))}</pre></details>
      <p class="muted" style="margin-top:1rem">Hypothèses : entrée à l'ouverture de la bougie suivant le signal,
        stop compté en premier si stop et objectif sont touchés dans la même bougie, une position à la fois,
        spread déduit. Les performances passées ne garantissent pas les résultats futurs.</p>` : ""}
    <div class="row" style="margin-top:1rem">
      ${b.status === "done" ? `
        <button class="btn btn-sm" id="bt-copy">📋 Copier le résumé</button>
        <button class="btn btn-sm" id="bt-txt">📥 Résumé (.txt)</button>
        <button class="btn btn-sm" id="bt-csv">📥 Trades (.csv Excel)</button>
        <button class="btn btn-sm" id="bt-json">📥 Résultat complet (.json)</button>` : ""}
      <span class="spacer"></span>
      <button class="btn btn-danger btn-sm" id="bt-delete">Supprimer ce backtest</button></div>
    ${b.status === "done" && (b.trades || []).length < (s.trades || 0)
      ? `<p class="muted">Ce backtest a été lancé avec une ancienne version (trades limités à ${(b.trades || []).length}).
         Relance-le pour obtenir le fichier complet des ${s.trades} trades.</p>` : ""}
  </div>`;

  if (b.status === "done") {
    box.querySelector("#bt-copy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(summaryText(b));
        toast("Résumé copié : colle-le dans ta discussion", "ok");
      } catch {
        download(`${slug(b)}.txt`, summaryText(b), "text/plain;charset=utf-8");
      }
    });
    box.querySelector("#bt-txt").addEventListener("click", () =>
      download(`${slug(b)}.txt`, summaryText(b), "text/plain;charset=utf-8"));
    box.querySelector("#bt-csv").addEventListener("click", () =>
      download(`${slug(b)}_trades.csv`, tradesCsv(b.trades), "text/csv;charset=utf-8"));
    box.querySelector("#bt-json").addEventListener("click", () =>
      download(`${slug(b)}.json`, JSON.stringify(b, null, 2), "application/json"));
  }

  box.querySelector("#bt-delete").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    if (!confirm("Supprimer ce backtest ?")) return;
    clearTimeout(pollTimer);
    await del(`/admin/backtests/${id}`);
    box.innerHTML = "";
    onDeleted?.();
  }));

  if (b.status === "pending" || b.status === "running") {
    pollTimer = setTimeout(() => {
      if (box.isConnected && !box.closest("[hidden]")) showDetail(box, id, onDeleted).catch(() => {});
    }, 4000);
  }
}

// ---------------------------------------------------------------------
// Onglet complet
// ---------------------------------------------------------------------
export async function renderBacktests(el) {
  clearTimeout(pollTimer);
  const [{ strategies }, { backtests }] = await Promise.all([get("/admin/strategies"), get("/admin/backtests")]);

  el.innerHTML = `
    <div class="card">
      <h2>Nouveau backtest</h2>
      ${strategies.length ? `
      <form id="bt-form" class="grid">
        <div class="grid grid-2">
          <div><label>Stratégie</label><select name="strategy_id">${strategies.map((s) =>
            `<option value="${s.id}">${esc(s.name)} — ${esc(s.symbol)} ${esc(s.timeframe)}</option>`).join("")}</select></div>
          <div><label>Libellé (facultatif)</label><input name="label" maxlength="80" placeholder="ex. EMA 9/21 au lieu de 20/50"></div>
          <div><label>Source des bougies</label><select name="data_source">
            <option value="twelvedata" selected>Twelve Data (API)</option>
            <option value="csv_mt5">Fichier CSV MetaTrader 5 (sur le PC du moteur)</option></select></div>
          <div id="bt-file-wrap" hidden><label>Nom du fichier CSV</label>
            <input name="data_file" maxlength="116" placeholder="ex. XAUUSD_M15_202612180100_202612182245.csv">
            <small class="muted">Nom seul, dans le dossier MT5_CSV_DIR du PC. Vide = CSV le plus récent « SYMBOLE_UT_*.csv ».</small></div>
          <div><label>Durée testée</label><select name="duration">
            <option value="60">2 mois</option><option value="91">3 mois</option><option value="182">6 mois</option>
            <option value="365" selected>1 an</option><option value="730">2 ans</option><option value="0">Personnalisée</option></select></div>
          <div><label>Nombre de bougies (300 à 50 000)</label><input name="bars" type="number" min="300" max="50000" value="5000">
            <small class="muted" id="bt-cost"></small></div>
          <div><label>Spread (en prix, ex. 0.00012 = 1,2 pip EUR/USD)</label><input name="spread" type="number" step="any" min="0" value="0"></div>
          <div><label>Risque par trade (%)</label><input name="risk_percent" type="number" step="0.1" min="0.1" max="10" value="1"></div>
          <div><label>Capital de départ</label><input name="initial_capital" type="number" min="1" value="10000"></div>
          <div><label>Découpage réglage / vérification</label><select name="split_ratio">
            <option value="0">Aucun</option><option value="0.7" selected>70 % / 30 %</option><option value="0.8">80 % / 20 %</option></select></div>
        </div>
        <div><label>Paramètres testés (JSON) — modifiables sans changer la stratégie</label><textarea name="params"></textarea></div>
        <div class="row"><button class="btn btn-primary" type="submit">Lancer le backtest</button>
          <small class="muted" id="bt-note">Coût : 1 crédit Twelve Data. Le moteur doit être en marche.</small></div>
      </form>` : '<div class="empty">Crée d\'abord une stratégie dans l\'onglet Stratégies.</div>'}
    </div>
    <div id="bt-detail"></div>
    <div class="card">
      <h2>Historique des backtests</h2>
      ${backtests.some((b) => b.status === "done") ? `<div class="row" id="bt-multi" style="margin-bottom:.6rem">
        <button class="btn btn-sm" data-sel="all">☑ Tout cocher</button>
        <button class="btn btn-sm" data-sel="none">☐ Tout décocher</button>
        <span class="muted" id="bt-count">0 sélectionné</span>
        <span class="spacer"></span>
        <button class="btn btn-sm" data-exp="copy">📋 Copier les résumés</button>
        <button class="btn btn-sm" data-exp="txt">📥 Résumés (.txt)</button>
        <button class="btn btn-sm" data-exp="csv">📥 Tableau comparatif (.csv Excel)</button>
        <button class="btn btn-sm" data-exp="trades">📥 Tous les trades (.csv Excel)</button>
      </div>` : ""}
      ${backtests.length ? `<div class="table-wrap"><table id="bt-list">
        <tr><th></th><th>Date</th><th>Test</th><th>Statut</th><th>Trades</th><th>Réussite</th><th>PF</th><th>Rendement</th><th>Drawdown</th></tr>
        ${backtests.map((b) => {
          const s = b.stats || {};
          const [label, cls] = STATUS[b.status];
          return `<tr data-id="${b.id}" style="cursor:pointer">
            <td>${b.status === "done" ? `<input type="checkbox" class="bt-pick" value="${b.id}" aria-label="Sélectionner ce backtest" style="width:22px;height:22px">` : ""}</td>
            <td>${fmtDate(b.created_at)}</td>
            <td><b>${esc(b.label || b.strategy_name)}</b><br><small>${esc(b.symbol)} ${esc(b.timeframe)}</small></td>
            <td><span class="badge ${cls}">${label}</span></td>
            <td class="num">${s.trades ?? "—"}</td><td class="num">${s.win_rate !== undefined ? num(s.win_rate, 1) + " %" : "—"}</td>
            <td class="num">${num(s.profit_factor)}</td>
            <td class="num" style="color:${tone(s.return_pct)}">${signed(s.return_pct, 1, " %")}</td>
            <td class="num">${s.max_drawdown_pct !== undefined ? num(s.max_drawdown_pct, 1) + " %" : "—"}</td></tr>`;
        }).join("")}
      </table></div>` : '<div class="empty">Aucun backtest pour le moment.</div>'}
    </div>`;

  const detail = el.querySelector("#bt-detail");
  const refreshList = () => renderBacktests(el).catch((err) => toast(err.message, "err"));

  // Export de plusieurs backtests à la fois (données déjà chargées : aucun appel en plus)
  const picks = () => [...el.querySelectorAll(".bt-pick:checked")].map((c) => backtests.find((b) => b.id === c.value))
    .filter(Boolean).reverse();                       // du plus ancien au plus récent : ordre de lancement
  const count = () => {
    const n = el.querySelectorAll(".bt-pick:checked").length;
    const c = el.querySelector("#bt-count");
    if (c) c.textContent = `${n} sélectionné${n > 1 ? "s" : ""}`;
  };
  el.querySelector("#bt-list")?.addEventListener("change", count);
  el.querySelector("#bt-multi")?.addEventListener("click", async (e) => {
    const sel = e.target.closest("[data-sel]")?.dataset.sel;
    if (sel) {
      el.querySelectorAll(".bt-pick").forEach((c) => { c.checked = sel === "all"; });
      count();
      return;
    }
    const exp = e.target.closest("[data-exp]")?.dataset.exp;
    if (!exp) return;
    const list = picks();
    if (!list.length) { toast("Coche d'abord les backtests à exporter", "err"); return; }
    const stamp = new Date().toLocaleDateString("fr-CA");
    const txt = list.map((b, i) => `===== ${i + 1}/${list.length} =====\n${summaryText(b)}`).join("\n\n");
    if (exp === "trades") {
      // Les trades ne sont pas dans la liste : on charge le détail de chaque backtest, l'un après l'autre
      const btn = e.target.closest("[data-exp]");
      const avant = btn.textContent;
      btn.disabled = true;
      try {
        const complets = [];
        for (const [k, b] of list.entries()) {
          btn.textContent = `Chargement ${k + 1}/${list.length}…`;
          const { backtest } = await get(`/admin/backtests/${b.id}`);
          complets.push(backtest);
        }
        const nb = complets.reduce((n, b) => n + (b.trades || []).length, 0);
        download(`backtests_${list.length}_trades_${stamp}.csv`, allTradesCsv(complets), "text/csv;charset=utf-8");
        const anciens = complets.filter((b) => (b.trades || []).length < (b.stats?.trades || 0)).length;
        toast(`${nb} trades exportés` + (anciens ? ` (${anciens} backtest(s) anciens incomplets : relance-les)` : ""), anciens ? "err" : "ok");
      } catch (err) {
        toast(err.message, "err");
      } finally {
        btn.disabled = false;
        btn.textContent = avant;
      }
      return;
    }
    if (exp === "copy") {
      try {
        await navigator.clipboard.writeText(txt);
        toast(`${list.length} résumés copiés : colle-les dans ta discussion`, "ok");
      } catch {
        download(`backtests_${stamp}.txt`, txt, "text/plain;charset=utf-8");
      }
    } else if (exp === "txt") {
      download(`backtests_${list.length}_resumes_${stamp}.txt`, txt, "text/plain;charset=utf-8");
    } else {
      download(`backtests_${list.length}_comparatif_${stamp}.csv`, comparisonCsv(list), "text/csv;charset=utf-8");
    }
  });

  el.querySelector("#bt-list")?.addEventListener("click", (e) => {
    if (e.target.closest(".bt-pick")) return;        // cocher ne doit pas ouvrir le détail
    const id = e.target.closest("tr[data-id]")?.dataset.id;
    if (id) showDetail(detail, id, refreshList).then(() => detail.scrollIntoView({ behavior: "smooth" })).catch((err) => toast(err.message, "err"));
  });

  const form = el.querySelector("#bt-form");
  if (!form) return;
  const f = (n) => form.elements.namedItem(n);
  const fillParams = () => {
    const s = strategies.find((x) => x.id === f("strategy_id").value);
    f("params").value = JSON.stringify({ ...(DEFAULT_PARAMS[s.type] || {}), ...(s.params || {}) }, null, 2);
  };
  fillParams();
  f("strategy_id").addEventListener("change", () => { fillParams(); fillBars(); });

  // Durée → nombre de bougies (Forex et indices fermés le week-end)
  const TF_SECONDS = { "1min": 60, "5min": 300, "15min": 900, "30min": 1800, "1h": 3600, "4h": 14400, "1day": 86400 };
  const isCsv = () => f("data_source").value === "csv_mt5";
  const showCost = () => {
    const bars = Number(f("bars").value) || 0;
    const credits = Math.max(1, Math.ceil(bars / 5000));
    el.querySelector("#bt-cost").textContent = isCsv()
      ? "Aucun crédit Twelve Data : au plus les dernières bougies du fichier"
      : `≈ ${credits} crédit(s) Twelve Data${credits > 8 ? ", plus de 1 min de téléchargement" : ""}`;
  };
  const showSource = () => {
    el.querySelector("#bt-file-wrap").hidden = !isCsv();
    el.querySelector("#bt-note").textContent = isCsv()
      ? "Lecture locale du CSV, sans crédit. Le moteur doit tourner sur le PC qui contient le fichier."
      : "Coût : 1 crédit Twelve Data. Le moteur doit être en marche.";
    showCost();
  };
  f("data_source").addEventListener("change", showSource);
  const fillBars = () => {
    const days = Number(f("duration").value);
    const s = strategies.find((x) => x.id === f("strategy_id").value);
    if (days > 0 && s) {
      const perDay = 86400 / (TF_SECONDS[s.timeframe] || 3600);
      const ratio = s.market === "crypto" ? 1 : s.market === "index" ? (5 / 7) * (6.5 / 24) : 5 / 7;
      f("bars").value = Math.min(50000, Math.max(300, Math.round(days * perDay * ratio)));
    }
    showCost();
  };
  f("duration").addEventListener("change", fillBars);
  f("bars").addEventListener("input", () => { f("duration").value = "0"; showCost(); });
  fillBars();
  showSource();

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      let params;
      try { params = JSON.parse(f("params").value); } catch { throw new Error("JSON des paramètres invalide"); }
      const { id } = await post("/admin/backtests", {
        strategy_id: f("strategy_id").value,
        label: f("label").value.trim() || null,
        bars: Number(f("bars").value),
        spread: Number(f("spread").value),
        risk_percent: Number(f("risk_percent").value),
        initial_capital: Number(f("initial_capital").value),
        split_ratio: Number(f("split_ratio").value),
        data_source: f("data_source").value,
        data_file: isCsv() ? f("data_file").value.trim() || null : null,
        params,
      });
      toast("Backtest lancé : résultat dans 20 s à 1 min", "ok");
      await showDetail(detail, id, refreshList);
      detail.scrollIntoView({ behavior: "smooth" });
    });
  });
}

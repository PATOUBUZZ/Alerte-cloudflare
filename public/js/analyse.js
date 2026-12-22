/* =====================================================================
   analyse.js — Onglet admin « Analyse technique » (multi-unités de temps).

   • Vue d'ensemble : une jauge TradingView (oscillateurs + moyennes mobiles)
     par actif, pour l'unité de temps choisie (1m … 1W).
   • Détail : graphique TradingView de l'actif avec RSI, MACD, moyennes
     mobiles et points pivots (supports / résistances), plus l'alignement
     des jauges sur TOUTES les unités de temps.
   • Filtres : unité de temps, actif, mode. Symboles personnalisés ajoutables.
   Les choix sont mémorisés dans ce navigateur (rien n'est envoyé au serveur).
   ===================================================================== */
import { esc } from "./ui.js";
import {
  TIMEFRAMES, allMarkets, chartConfig, parseCustomSymbol, sanitizeCustom, sanitizeState, taConfig,
} from "./marketSymbols.js";
import { mountWidget } from "./tvWidget.js";

const KEY_STATE = "ma_analyse";
const KEY_CUSTOM = "ma_analyse_custom";

const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* navigation privée */ } };

let io = null;          // chargement des widgets à l'approche de l'écran
let themeWatch = null;  // le fond du graphique suit le thème

function pageBackground() {
  return getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
}
function browserTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Etc/UTC"; } catch { return "Etc/UTC"; }
}

export function renderAnalyse(el) {
  io?.disconnect();
  themeWatch?.disconnect();

  let custom = sanitizeCustom(read(KEY_CUSTOM));
  let state = sanitizeState(read(KEY_STATE), allMarkets(custom));
  const pending = new WeakMap();

  el.innerHTML = `
    <div class="card">
      <h2>🧭 Analyse technique</h2>
      <p class="muted an-intro">Jauges TradingView : synthèse des oscillateurs (RSI, MACD…) et des moyennes mobiles,
        mises à jour en direct. Le mode <b>Détail</b> affiche le graphique avec RSI, MACD, moyennes mobiles et
        points pivots (supports / résistances) pour lire les niveaux exacts.</p>
      <label>Unité de temps</label>
      <div class="chips" id="an-tf">${TIMEFRAMES.map((t) =>
        `<button type="button" class="chip" data-tf="${t.id}">${t.id}</button>`).join("")}</div>
      <div class="an-filters">
        <div><label for="an-asset">Actif</label><select id="an-asset"></select></div>
        <div><label>Affichage</label>
          <div class="chips">
            <button type="button" class="chip" data-mode="grid">▦ Vue d'ensemble</button>
            <button type="button" class="chip" data-mode="detail">📈 Détail</button>
          </div></div>
      </div>
    </div>
    <div id="an-body"></div>
    <div class="card an-custom">
      <h3>Ajouter un symbole</h3>
      <form id="an-add" class="an-add" autocomplete="off">
        <input id="an-sym" placeholder="BOURSE:SYMBOLE — ex. OANDA:GBPUSD" maxlength="52" aria-label="Symbole TradingView">
        <input id="an-name" placeholder="Nom affiché (facultatif)" maxlength="24" aria-label="Nom affiché">
        <button class="btn" type="submit">+ Ajouter</button>
      </form>
      <div id="an-custom-list" class="chips"></div>
      <small class="muted">Le symbole doit exister sur TradingView. Liste enregistrée dans ce navigateur uniquement.</small>
    </div>
    <p class="muted an-foot"><small>Données TradingView, à titre indicatif. Les marchés fermés (week-end, hors séances) gardent leur dernier signal.</small></p>`;

  const body = el.querySelector("#an-body");
  const select = el.querySelector("#an-asset");
  const markets = () => allMarkets(custom);
  const persist = () => write(KEY_STATE, state);

  io = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        pending.get(e.target)?.();
        pending.delete(e.target);
      }
    }, { rootMargin: "300px 0px" })
    : null;

  /** Charge le widget quand son emplacement approche de l'écran. */
  function lazy(host, kind, config) {
    const go = () => mountWidget(host, kind, config);
    if (!io) return go();
    pending.set(host, go);
    io.observe(host);
  }

  function fillAssetSelect() {
    select.innerHTML = `<option value="all">Tous les actifs</option>` + markets().map((m) =>
      `<option value="${esc(m.symbol)}">${esc(m.name)} — ${esc(m.pair)}</option>`).join("");
    select.value = state.asset;
  }

  function fillCustomList() {
    el.querySelector("#an-custom-list").innerHTML = custom.map((c) =>
      `<span class="chip an-tag">${esc(c.name)} <small>${esc(c.symbol)}</small>
        <button type="button" class="an-x" data-del="${esc(c.symbol)}" aria-label="Retirer ${esc(c.name)}">✕</button></span>`).join("")
      || `<small class="muted">Aucun symbole ajouté.</small>`;
  }

  function paintControls() {
    el.querySelectorAll("[data-tf]").forEach((b) => b.classList.toggle("active", b.dataset.tf === state.tf));
    el.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("active", b.dataset.mode === state.mode));
    select.value = state.asset;
  }

  function gaugeCard(market, tfId, { open = true, active = false, height = 330 } = {}) {
    const card = document.createElement("div");
    card.className = `an-card${active ? " is-active" : ""}`;
    card.innerHTML = `<div class="an-card-head">
        ${open ? `<button type="button" class="an-open" data-open="${esc(market.symbol)}" title="Voir le détail">
          <b>${esc(market.name)}</b> <small>${esc(market.pair)}</small> <span aria-hidden="true">›</span></button>`
      : `<span class="an-open"><b>${esc(tfId)}</b></span>`}
      </div><div class="an-host" style="height:${height}px"></div>`;
    lazy(card.querySelector(".an-host"), "technical-analysis", taConfig(market.symbol, tfId, height));
    return card;
  }

  function draw() {
    persist();
    paintControls();
    body.replaceChildren();
    const list = markets();

    if (state.mode === "grid") {
      const shown = state.asset === "all" ? list : list.filter((m) => m.symbol === state.asset);
      const head = document.createElement("h3");
      head.className = "an-title";
      head.textContent = `Signaux ${state.tf} — ${shown.length} actif${shown.length > 1 ? "s" : ""}`;
      const grid = document.createElement("div");
      grid.className = "an-grid";
      shown.forEach((m) => grid.append(gaugeCard(m, state.tf)));
      body.append(head, grid);
      return;
    }

    // Détail : un seul actif (le premier si « tous » est choisi)
    const market = list.find((m) => m.symbol === state.asset) || list[0];
    if (state.asset === "all") { state.asset = market.symbol; persist(); select.value = state.asset; }
    const chart = document.createElement("div");
    chart.className = "card an-chart-card";
    chart.innerHTML = `<h3>${esc(market.name)} · ${esc(market.pair)} · ${esc(state.tf)}</h3><div class="an-chart-host"></div>
      <small class="muted">RSI, MACD, moyennes mobiles et points pivots sont affichés sur le graphique ; survole une bougie pour lire les valeurs.</small>`;
    body.append(chart);
    lazy(chart.querySelector(".an-chart-host"), "advanced-chart",
      chartConfig(market.symbol, state.tf, { background: pageBackground(), timezone: browserTimezone() }));

    const mtf = document.createElement("div");
    mtf.className = "an-mtf-block";
    mtf.innerHTML = `<h3 class="an-title">Alignement multi-unités de temps</h3>`;
    const grid = document.createElement("div");
    grid.className = "an-grid an-grid-mtf";
    TIMEFRAMES.forEach((t) => {
      const card = gaugeCard(market, t.id, { open: false, active: t.id === state.tf, height: 300 });
      card.addEventListener("click", () => { state.tf = t.id; draw(); });
      grid.append(card);
    });
    mtf.append(grid);
    body.append(mtf);
  }

  // --- Interactions ---------------------------------------------------
  el.querySelector("#an-tf").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tf]");
    if (b) { state.tf = b.dataset.tf; draw(); }
  });
  el.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => {
    state.mode = b.dataset.mode; draw();
  }));
  select.addEventListener("change", () => { state.asset = select.value; draw(); });
  body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-open]");
    if (b) { state.asset = b.dataset.open; state.mode = "detail"; draw(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  });

  el.querySelector("#an-add").addEventListener("submit", (e) => {
    e.preventDefault();
    const symInput = el.querySelector("#an-sym");
    const nameInput = el.querySelector("#an-name");
    const symbol = parseCustomSymbol(symInput.value);
    if (!symbol) {
      symInput.setCustomValidity("Format attendu : BOURSE:SYMBOLE (ex. OANDA:GBPUSD)");
      symInput.reportValidity();
      symInput.setCustomValidity("");
      return;
    }
    const next = sanitizeCustom([...custom, { symbol, name: nameInput.value }]);
    if (next.length === custom.length) {
      symInput.setCustomValidity("Symbole déjà présent ou limite atteinte");
      symInput.reportValidity();
      symInput.setCustomValidity("");
      return;
    }
    custom = next;
    write(KEY_CUSTOM, custom);
    symInput.value = ""; nameInput.value = "";
    fillAssetSelect(); fillCustomList(); draw();
  });
  el.querySelector("#an-custom-list").addEventListener("click", (e) => {
    const b = e.target.closest("[data-del]");
    if (!b) return;
    custom = custom.filter((c) => c.symbol !== b.dataset.del);
    write(KEY_CUSTOM, custom);
    if (state.asset === b.dataset.del) state.asset = "all";
    fillAssetSelect(); fillCustomList(); draw();
  });

  // Fond du graphique : suit le changement de thème
  themeWatch = new MutationObserver(() => { if (state.mode === "detail" && el.isConnected) draw(); });
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  fillAssetSelect();
  fillCustomList();
  draw();
}

/* =====================================================================
   tvWidget.js — Insère un widget TradingView dans un élément de la page.

   Les widgets sont des scripts hébergés par TradingView : le script lit sa
   configuration (JSON) dans son propre contenu puis crée un cadre (iframe).
   Si le script est bloqué (bloqueur de publicités, réseau), mountWidget
   le signale et affiche un message au lieu d'un cadre vide.
   ===================================================================== */
import { WIDGET_BASE } from "./marketSymbols.js";

/** kind : "ticker-tape" | "technical-analysis" | "advanced-chart". Renvoie true si le widget s'est chargé. */
export function mountWidget(host, kind, config, { timeoutMs = 15000 } = {}) {
  host.replaceChildren();
  const box = document.createElement("div");
  box.className = "tradingview-widget-container";
  const inner = document.createElement("div");
  inner.className = "tradingview-widget-container__widget";
  const script = document.createElement("script");
  script.src = `${WIDGET_BASE}${kind}.js`;
  script.async = true;
  script.textContent = JSON.stringify(config);
  box.append(inner, script);
  host.append(box);

  return new Promise((resolve) => {
    let settled = false;
    const end = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ok && host.isConnected) {
        const note = document.createElement("p");
        note.className = "tv-fail muted";
        note.textContent = "Widget TradingView indisponible (bloqueur de publicités ou réseau ?).";
        host.replaceChildren(note);
      }
      resolve(ok);
    };
    const timer = setTimeout(() => end(Boolean(host.querySelector("iframe"))), timeoutMs);
    script.addEventListener("load", () => end(true));
    script.addEventListener("error", () => end(false));
  });
}
